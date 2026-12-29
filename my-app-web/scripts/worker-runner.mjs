import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { nativeCliEnvironment } from './worker-native.mjs';

// No inherited bridge credentials, Git overrides, preload hooks or project secrets.
// Login state stays with each provider's installed CLI.
export function cliEnvironment(agent) {
  const keys = ['HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'LOGNAME', 'USER', 'TMPDIR', 'TEMP', 'TMP', 'SHELL',
    'SystemRoot', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ComSpec', 'PATHEXT', 'HOMEDRIVE', 'HOMEPATH'];
  const auth = { codex: ['CODEX_API_KEY', 'OPENAI_API_KEY'], claude: ['ANTHROPIC_API_KEY'], cursor: ['CURSOR_API_KEY'] };
  const env = Object.fromEntries([...keys, ...(auth[agent] ?? [])]
    .filter((key) => process.env[key] && process.env[key] !== process.env.AGENT_BRIDGE_TOKEN)
    .map((key) => [key, process.env[key]]));
  if (agent === 'codex' && isAbsolute(process.env.CODEX_HOME || '')) env.CODEX_HOME = process.env.CODEX_HOME;
  env.PATH = [...new Set([
    ...(process.env.PATH || '').split(delimiter).filter(isAbsolute),
    join(homedir(), '.local', 'bin'), join(homedir(), '.cursor', 'bin'),
  ])].join(delimiter);
  const prepared = { ...env, NO_COLOR: '1', TERM: 'dumb' };
  return agent === 'codex' ? nativeCliEnvironment(prepared) : prepared;
}

export const commands = {
  codex: (prompt, model, readOnly, noShell, toolchainArgs = [], _preparing, cliMode = 'native') => ({
    cmd: 'codex', stdoutFormat: 'codex-jsonl', args: ['exec', '--json', '--model', model, '--sandbox', readOnly ? 'read-only' : 'workspace-write',
      ...(cliMode === 'restricted' ? ['--no-subagents', '--ignore-user-config'] : []),
      ...(noShell ? ['--disable', 'shell_tool'] : []), ...toolchainArgs, '--', prompt],
  }),
  claude: (prompt, _, readOnly, noShell) => ({
    cmd: 'claude', args: ['-p', '--strict-mcp-config', '--setting-sources', 'user',
      '--permission-mode', readOnly ? 'plan' : 'default', '--tools',
      ['Read', 'Grep', 'Glob', ...(readOnly ? [] : ['Edit', 'Write']), ...(readOnly || noShell ? [] : ['Bash'])].join(','), '--', prompt],
  }),
  antigravity: (prompt, _, readOnly) => {
    if (readOnly) throw new Error('Chưa có chế độ chỉ đọc đã xác minh cho Antigravity.');
    return { cmd: 'antigravity', args: ['run', prompt] };
  },
  kiro: (prompt) => ({
    cmd: 'kiro-cli', args: ['chat', '--no-interactive', '--workspace-trust=untrusted', '--trust-tools=', '--wrap', 'never', '--', prompt],
  }),
  cursor: (prompt, _model, readOnly, _noShell, _toolchainArgs, preparingApproach) => ({
    cmd: 'cursor-agent', stdoutFormat: preparingApproach ? 'cursor-json' : undefined,
    args: ['-p', '--trust', '--sandbox', 'enabled',
      ...(preparingApproach ? ['--mode', 'ask', '--output-format', 'json'] : readOnly ? ['--mode', 'plan'] : []),
      '--', prompt],
  }),
};

function signalGroup(child, signal) {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') child.kill(signal);
  }
}

function exitSummary(cmd, code, stderr, stdout) {
  const errorLines = stripVTControlCharacters(stdout).split(/\r?\n/).filter((line) =>
    /^\s*(?:error\b|fatal\b|(?:you are )?not logged in\b|(?:⚠\s*)?workspace trust required|connection lost, reconnecting)/i.test(line)
  );
  const diagnostic = stripVTControlCharacters(stderr) + '\n' + errorLines.join('\n');
  const knownErrors = [
    [/not logged in|not authenticated|authentication (?:failed|required)|invalid api key|\b(?:http|status(?: code)?)\s*[:=]?\s*401\b/i,
      'CLI báo lỗi xác thực. Kiểm tra phiên hoặc API key của CLI.'],
    [/rate limit|quota exceeded|insufficient.quota|\b(?:http|status(?: code)?)\s*[:=]?\s*429\b/i,
      'Nhà cung cấp báo hết hạn mức hoặc giới hạn tần suất.'],
    [/permission denied|operation not permitted|sandbox (?:denied|error)/i,
      'CLI báo thiếu quyền hoặc bị sandbox chặn.'],
    [/workspace trust required/i,
      'Cursor yêu cầu xác nhận thư mục checkout trước khi chạy.'],
    [/\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT)\b|failed to connect|network error|connection lost, reconnecting/i,
      'CLI báo lỗi kết nối mạng.'],
  ];
  const reason = knownErrors.find(([pattern]) => pattern.test(diagnostic))?.[1];
  const exit = `Tiến trình ${cmd} kết thúc với mã ${code}.`;
  return code === 0 ? exit : `${exit} ${reason || 'Worker chưa xác định được nguyên nhân từ thông báo CLI.'}`;
}

// The worker owns the CLI's process group on POSIX. Bound both the stop poll
// and shutdown, including descendants that keep a pipe open or ignore TERM.
function codexMessage(event) {
  if (event?.type === 'item.completed' && event.item?.type === 'agent_message') {
    return typeof event.item.text === 'string' ? event.item.text : '';
  }
  if (event?.type === 'error' || event?.type === 'turn.failed') {
    return `Error: ${event.message || event.error?.message || 'Codex'}`;
  }
  return '';
}

function trackCodexApproval(event, approvals) {
  const item = event?.item;
  const cancelled = typeof item?.error?.message === 'string' &&
    /interactive approval is unavailable in exec mode/i.test(item.error.message);
  if (event?.type !== 'item.completed' || !cancelled) {
    if (event?.type === 'item.completed' && item?.type === 'mcp_tool_call' && item.status === 'completed') {
      approvals.delete(JSON.stringify([item.server, item.tool, item.arguments]));
    }
    return;
  }
  if (item?.type === 'mcp_tool_call' &&
      typeof item.server === 'string' && typeof item.tool === 'string' &&
      /^[\w.-]{1,120}$/.test(item.server) && /^[\w.-]{1,120}$/.test(item.tool)) {
    const key = JSON.stringify([item.server, item.tool, item.arguments]);
    if (approvals.size >= 20) approvals.delete(approvals.keys().next().value);
    approvals.set(key, { server: item.server, tool: item.tool });
    return;
  }
  const command = typeof item?.command === 'string' ? item.command.slice(0, 200) : 'shell';
  const key = JSON.stringify(['shell', command]);
  if (approvals.size >= 20) approvals.delete(approvals.keys().next().value);
  approvals.set(key, { server: 'shell', tool: command });
}

export function runProcess({ cmd, args, cwd, env, timeoutMs, poll, heartbeat, onOutput, onSpawn, stdoutFormat, pollMs = 2500, graceMs = 1500 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (onSpawn) child.once('spawn', () => onSpawn(child.pid));
    let stopping = '';
    let checking = false;
    let failures = 0;
    let escalation;
    let closed = false;
    let output = '';
    let stderr = '';
    let fragment = '';
    const approvals = new Map();
    let lastBeat = Date.now();
    const stop = (reason) => {
      if (stopping || closed) return;
      stopping = reason;
      signalGroup(child, 'SIGTERM');
      escalation = setTimeout(() => signalGroup(child, 'SIGKILL'), graceMs);
    };
    const shutdown = () => stop('Worker nhận lệnh kết thúc.');
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    const timeout = setTimeout(() => stop('Đã dừng vì hết thời gian thực thi.'), timeoutMs);
    const timer = setInterval(async () => {
      if (checking || stopping || closed) return;
      checking = true;
      try {
        const requested = await poll();
        if (closed || stopping) return;
        if (requested === true) return stop('Đã nhận lệnh dừng hoặc lượt này đã bị thay thế.');
        if (requested !== false) throw new Error('Chưa xác nhận trạng thái.');
        if (heartbeat && Date.now() - lastBeat >= 15_000) {
          await heartbeat();
          lastBeat = Date.now();
        }
        failures = 0;
      } catch {
        if (++failures >= 2) stop('Đã dừng vì mất liên lạc với hàng đợi hai lần liên tiếp.');
      } finally {
        checking = false;
      }
    }, pollMs);
    const cleanup = () => {
      closed = true;
      clearTimeout(timeout);
      clearTimeout(escalation);
      clearInterval(timer);
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
    };
    child.stdout.setEncoding('utf8');
    const record = (chunk) => {
      output = (output + chunk).slice(-256_000);
      if (!stopping && !closed) onOutput?.(chunk, stop);
    };
    const codexLine = (line) => {
      let event;
      try { event = JSON.parse(line); } catch { return record(line + '\n'); }
      trackCodexApproval(event, approvals);
      const message = codexMessage(event);
      if (message) record(message + '\n');
    };
    child.stdout.on('data', (chunk) => {
      if (stdoutFormat !== 'codex-jsonl') return record(chunk);
      const lines = (fragment + chunk).split(/\r?\n/);
      fragment = lines.pop().slice(-256_000);
      for (const line of lines) codexLine(line);
    });
    // Classify a bounded diagnostic locally without returning raw stderr.
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-12_000); });
    child.once('error', (error) => {
      cleanup();
      reject(new Error(`Không thể chạy ${cmd} (${error.code || 'CLI'}).`));
    });
    child.once('close', (code, signal) => {
      if (closed) return;
      if (fragment) codexLine(fragment);
      cleanup();
      if (stopping) signalGroup(child, 'SIGKILL');
      if (!stopping && code === 0 && stdoutFormat === 'cursor-json') {
        try {
          const response = JSON.parse(stripVTControlCharacters(output));
          if (response.type === 'result' && response.subtype === 'success' && typeof response.result === 'string') {
            return resolve({ exitCode: 0, output: cursorApproachReport(response.result), summary: '' });
          }
        } catch { /* Only a successful final result is accepted. */ }
        return resolve({ exitCode: 1, output: '', summary: 'Cursor CLI không trả kết quả JSON thành công cho lượt soạn approach.' });
      }
      resolve({
        exitCode: stopping ? 130 : code ?? 1, output,
        approval: !stopping && !signal ? [...approvals.values()].at(-1) : undefined,
        summary: stopping || (signal ? `Tiến trình ${cmd} bị dừng bởi tín hiệu ${signal}.` : exitSummary(cmd, code ?? 1, stderr, output)),
      });
    });
  });
}

function cursorApproachReport(result) {
  // Cursor can concatenate an update and the final answer without a newline.
  // Accept only a complete trailing JSON report. The worker validates its run identity and fields.
  for (const marker of result.matchAll(/BANGVIEC_REPORT[ \t]+(?=\{)/g)) {
    const json = result.slice(marker.index + marker[0].length);
    try {
      JSON.parse(json);
      return `BANGVIEC_REPORT ${json}`;
    } catch { /* Keep looking for the terminal report. */ }
  }
  return result;
}
