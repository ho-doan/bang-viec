#!/usr/bin/env node
/**
 * Local CLI Agent Worker for BảngViệc
 * Polls /api/queue/claim, executes your real local CLI agent (codex, claude,
 * antigravity, kiro, cursor), reports progress, stops when done, and re-enters
 * the waiting queue automatically.
 *
 * Example:
 *   node scripts/agent-worker.mjs --url http://localhost:3000 --agent codex
 */

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const COMMAND_MAP = {
  codex: (prompt) => ({ cmd: 'codex', args: ['exec', prompt] }),
  claude: (prompt) => ({ cmd: 'claude', args: ['-p', prompt] }),
  antigravity: (prompt) => ({ cmd: 'antigravity', args: ['run', prompt] }),
  kiro: (prompt) => ({ cmd: 'kiro-cli', args: ['chat', '--no-interactive', prompt] }),
  cursor: (prompt) => ({ cmd: 'cursor-agent', args: ['-p', prompt] }),
};

function getArg(name, fallback = '') {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const baseUrl = getArg('url', process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const agentId = getArg('agent', 'codex');
const intervalMs = Number(getArg('interval', '4000')) || 4000;
const labelsRaw = getArg('labels', '');
const preferredLabels = labelsRaw
  ? labelsRaw.split(',').map((s) => s.trim()).filter(Boolean)
  : [];
const complexityRaw = getArg('complexity', '');
const preferredComplexities = complexityRaw
  ? complexityRaw.split(',').map((s) => s.trim()).filter(Boolean)
  : [];
const pushFile = getArg('push', '');
const sourceAgent = getArg('source-agent', agentId);
const targetRole = getArg('target', 'backlog') === 'ready' ? 'ready' : 'backlog';
const token = process.env.AGENT_BRIDGE_TOKEN || '';

const debugEnabled = process.env.DEBUG === '1' || process.env.LOG_LEVEL === 'debug';

const baseHeaders = {
  'Content-Type': 'application/json',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
};

function createTraceId() {
  return `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function logWorker(level, event, meta = {}) {
  if (level === 'debug' && !debugEnabled) return;
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    scope: 'agent-worker',
    agentId,
    event,
    ...meta,
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

async function postJson(path, body, traceId = createTraceId()) {
  const startedAt = Date.now();
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { ...baseHeaders, 'x-trace-id': traceId },
    body: JSON.stringify(body),
  });
  const resTraceId = res.headers.get('x-trace-id') || traceId;
  logWorker(res.ok ? 'debug' : 'warn', 'http.post', {
    path,
    status: res.status,
    durationMs: Date.now() - startedAt,
    traceId: resTraceId,
    taskId: body?.cardId,
    runId: body?.runId,
  });
  return res.json();
}

function buildPrompt(task, memories = []) {
  const header = task.ticketKey ? `[${task.ticketKey}] ${task.title}` : task.title;
  const parts = [`${header}\n(taskId: ${task.taskId || task.cardId} | runId: ${task.runId || 'n/a'})`];

  if (Array.isArray(memories) && memories.length > 0) {
    const memLines = memories.map(
      (m, i) =>
        `  ${i + 1}. [${m.ticketKey || m.taskId}] ${m.title}\n     - Điều kiện sửa: ${m.decisionCriteria || 'n/a'}\n     - Trước → Sau: ${m.flowBefore || 'n/a'} → ${m.flowAfter || 'n/a'}\n     - Bài học: ${m.lessons || 'n/a'}`
    );
    parts.push(`Bộ nhớ dài hạn từ các task liên quan:\n${memLines.join('\n')}`);
  }

  if (task.repoUrl || task.taskBranch) {
    parts.push(
      `Repo & Nhánh làm việc (MỖI TASK MỘT NHÁNH RIÊNG):\n- Repo: ${task.repoUrl || 'local'}\n- Nhánh gốc: ${task.baseBranch || 'main'}\n- Nhánh task: ${task.taskBranch || 'tự tạo nhánh riêng theo mã task'}`
    );
  }

  if (task.description) parts.push(`Mô tả:\n${task.description}`);
  if (task.acceptanceCriteria) {
    parts.push(`Tiêu chí hoàn thành (bắt buộc đạt):\n${task.acceptanceCriteria}`);
  }
  if (task.decisionAnswer) {
    parts.push(`Câu trả lời quyết định từ người điều phối:\n${task.decisionAnswer}`);
  }
  if (task.revisionFeedback) {
    parts.push(`Yêu cầu chỉnh sửa từ vòng duyệt trước:\n${task.revisionFeedback}`);
  }

  const perm = task.permissions;
  if (perm) {
    const ask = [];
    if (perm.askBeforeDelete) ask.push('xoá file');
    if (perm.askBeforePush) ask.push('git push');
    if (perm.askBeforeDeploy) ask.push('deploy');
    if (ask.length > 0) {
      parts.push(
        `Phân quyền Agent: PHẢI HỎI trước khi thực hiện: ${ask.join(', ')}. Gọi POST ${baseUrl}/api/queue/decision với {"cardId":"${task.cardId}","agentId":"${agentId}","runId":"${task.runId || ''}","question":"..."} khi cần người điều phối quyết định.`
      );
    }
  }

  if (Array.isArray(task.steps) && task.steps.length > 0) {
    const stepLines = task.steps.map(
      (s, i) =>
        `  ${i + 1}. [${s.stage}] ${s.title} (id: ${s.id}, tool: ${s.tool || 'auto'}, gate: ${s.doneGate || 'pass'})`
    );
    parts.push(
      `Các bước bắt buộc trong quy trình (code xong CHƯA phải xong task — phải nộp bằng chứng log test/diff/PR):\n${stepLines.join('\n')}`
    );
    parts.push(
      `Cập nhật checkbox kèm bằng chứng bằng:\ncurl -X POST ${baseUrl}/api/queue/step -H "Content-Type: application/json" -d '{"cardId":"${task.cardId}","agentId":"${agentId}","runId":"${task.runId || ''}","stepId":"<id>","status":"done","note":"tóm tắt","evidence":"log test / diff / PR"}'`
    );
  }

  parts.push(
    `Thực hiện đúng nhánh riêng, tôn trọng quyền hạn và khi hoàn tất hãy gửi kèm bằng chứng và đối tượng memory { approach, decisionCriteria, flowBefore, flowAfter, lessons } qua POST ${baseUrl}/api/memory.`
  );
  return parts.join('\n\n').trim();
}

async function fetchRelevantMemories(task) {
  try {
    const params = new URLSearchParams();
    if (task.title) params.set('q', task.title.slice(0, 80));
    if (task.repoUrl) params.set('repo', task.repoUrl);
    params.set('limit', '3');
    const res = await fetch(`${baseUrl}/api/memory?${params.toString()}`, {
      headers: { ...baseHeaders, 'x-trace-id': createTraceId() },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.memories) ? data.memories : [];
  } catch {
    return [];
  }
}

async function checkShouldStop(cardId) {
  try {
    const traceId = createTraceId();
    const res = await fetch(`${baseUrl}/api/queue/stop?cardId=${encodeURIComponent(cardId)}`, {
      headers: { ...baseHeaders, 'x-trace-id': traceId },
    });
    if (!res.ok) return false;
    const data = await res.json();
    if (data?.stop) {
      logWorker('warn', 'stop.signal_received', {
        taskId: cardId,
        traceId: res.headers.get('x-trace-id') || traceId,
      });
    }
    return Boolean(data?.stop);
  } catch {
    return false;
  }
}

async function runCli(task) {
  const factory = COMMAND_MAP[agentId];
  if (!factory) {
    throw new Error(`Không hỗ trợ agent "${agentId}". Chọn: ${Object.keys(COMMAND_MAP).join(', ')}`);
  }
  const memories = await fetchRelevantMemories(task);
  const { cmd, args } = factory(buildPrompt(task, memories));
  const timeoutMs = Math.max(1, Number(task.guardrails?.timeoutMinutes || 30)) * 60_000;

  return new Promise((resolve) => {
    let lastReportAt = 0;
    let outputTail = '';
    let stoppedReason = '';
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });

    const timeoutTimer = setTimeout(() => {
      stoppedReason = `Quá giới hạn thời gian (${task.guardrails?.timeoutMinutes || 30} phút), đã dừng tự động.`;
      child.kill('SIGTERM');
    }, timeoutMs);

    const stopPollTimer = setInterval(async () => {
      if (stoppedReason) return;
      if (await checkShouldStop(task.cardId)) {
        stoppedReason = 'Đã dừng theo yêu cầu từ bảng điều phối.';
        child.kill('SIGTERM');
      }
    }, 2500);

    const cleanup = () => {
      clearTimeout(timeoutTimer);
      clearInterval(stopPollTimer);
    };

    const onChunk = (chunk) => {
      const text = chunk.toString('utf8').trim();
      if (!text) return;
      outputTail = `${outputTail}\n${text}`.slice(-1200);
      const now = Date.now();
      if (now - lastReportAt >= 2500) {
        lastReportAt = now;
        postJson('/api/queue/progress', {
          cardId: task.cardId,
          agentId,
          runId: task.runId,
          message: text.split('\n').slice(-1)[0].slice(0, 280),
        }).catch(() => {});
      }
    };

    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);
    child.on('error', (err) => {
      cleanup();
      resolve({ exitCode: 1, summary: `Không thể chạy ${cmd}: ${err.message}`, testLog: '' });
    });
    child.on('close', (code) => {
      cleanup();
      const summary =
        stoppedReason ||
        outputTail.split('\n').filter(Boolean).slice(-3).join(' · ').slice(0, 400) ||
        `Tiến trình ${cmd} kết thúc với mã ${code ?? 0}.`;
      resolve({
        exitCode: stoppedReason ? 130 : code ?? 0,
        summary,
        testLog: outputTail.slice(-800),
      });
    });
  });
}

async function loop() {
  logWorker('info', 'worker.started', { baseUrl, intervalMs, preferredLabels, preferredComplexities });
  while (true) {
    try {
      const claimTraceId = createTraceId();
      const { task } = await postJson(
        '/api/queue/claim',
        {
          agentId,
          preferredLabels,
          preferredComplexities,
        },
        claimTraceId
      );

      if (task) {
        logWorker('info', 'task.claimed', {
          traceId: claimTraceId,
          taskId: task.taskId || task.cardId,
          ticketKey: task.ticketKey,
          runId: task.runId,
          branch: task.taskBranch || task.branch,
        });
        const result = await runCli(task);
        const doneTraceId = createTraceId();
        await postJson(
          '/api/queue/complete',
          {
            cardId: task.cardId,
            agentId,
            runId: task.runId,
            outcome: result.exitCode === 0 ? 'done' : 'failed',
            exitCode: result.exitCode,
            branch: task.taskBranch || task.branch || null,
            summary: result.summary,
            evidence: {
              testLog: result.testLog,
            },
          },
          doneTraceId
        );
        logWorker(result.exitCode === 0 ? 'info' : 'warn', 'task.finished', {
          traceId: doneTraceId,
          taskId: task.taskId || task.cardId,
          runId: task.runId,
          exitCode: result.exitCode,
        });
      }
    } catch (err) {
      logWorker('error', 'worker.poll_error', {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

async function pushTasksFromFile(filePath) {
  const raw = readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw);
  const tasks = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.tasks)
    ? parsed.tasks
    : Array.isArray(parsed.issues)
    ? parsed.issues
    : [parsed];
  const res = await postJson('/api/queue/ingest', {
    sourceAgent,
    targetRole,
    tasks,
  });
  console.log('[BảngViệc] Kết quả nạp task:', JSON.stringify(res));
}

if (pushFile) {
  pushTasksFromFile(pushFile).catch((err) => {
    console.error('[BảngViệc] Lỗi nạp task:', err.message);
    process.exit(1);
  });
} else {
  loop();
}

