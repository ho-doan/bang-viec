import { stripVTControlCharacters } from 'node:util';

const text = (value) => typeof value === 'string' && Boolean(value.trim());

function select(input, keys, limit = 16_000) {
  return Object.fromEntries(keys.filter((key) => text(input?.[key])).map((key) => [key, input[key].trim().slice(0, limit)]));
}

function memoryFields(input) {
  const memory = {
    ...select(input, ['workSummary', 'approach', 'decisionCriteria', 'flowBefore', 'flowAfter', 'lessons', 'handoff']),
    ...select(input, ['mermaidBefore', 'mermaidAfter'], 12_000),
  };
  if (input?.deviations !== undefined) {
    if (!Array.isArray(input.deviations) || input.deviations.length > 30) throw new Error('Danh sách sai lệch không hợp lệ.');
    memory.deviations = input.deviations.map((item) => {
      const update = select(item, ['id', 'kind', 'expected', 'observed', 'cause', 'evidence', 'correction', 'prevention', 'verification'], 2000);
      if (!update.id || Buffer.byteLength(update.id) > 200 ||
          (!update.verification && !update.observed) ||
          (update.observed && !['coordination', 'execution', 'revision', 'workflow'].includes(update.kind))) {
        throw new Error('Báo cáo sai lệch thiếu mã, loại hoặc nội dung.');
      }
      return update;
    });
  }
  return memory;
}

function checkedStep(step, index, expected, outcome, count) {
  const label = `Bước ${index + 1}`;
  if (!text(expected.id) || step?.stepId !== expected.id) {
    throw new Error(`${label}: báo cáo trả sai mã hoặc thứ tự bước.`);
  }
  if (!['done', 'skipped', 'failed'].includes(step.status) ||
      (step.status === 'failed' && (outcome !== 'failed' || index !== count - 1))) {
    throw new Error(`${label}: trạng thái bước không hợp lệ với kết quả lượt.`);
  }
  if (step.status === 'done' && expected.doneGate && !text(step.evidence)) {
    throw new Error(`${label}: agent đánh dấu hoàn thành nhưng chưa gửi bằng chứng.`);
  }
  if (step.status === 'skipped' && !text(step.note)) {
    throw new Error(`${label}: agent bỏ qua bước mà chưa gửi lý do.`);
  }
  return { stepId: expected.id, status: step.status, ...select(step, ['note'], 500), ...select(step, ['evidence'], 1200) };
}

// Interpret only a deliberately marked result. Logs, prompt echoes and process
// exit status alone never authorize completion or create test evidence.
export function parseReport(output, task) {
  const stdout = stripVTControlCharacters(output).trim();
  const markers = [...stdout.matchAll(/^[ \t]*(?:[>›●][ \t]*)?BANGVIEC_REPORT\s+/gm)];
  if (markers.length !== 1) throw new Error('Cần đúng một BANGVIEC_REPORT trên stdout của CLI.');
  let report;
  try {
    const marker = markers[0];
    report = JSON.parse(stdout.slice(marker.index + marker[0].length));
  } catch {
    throw new Error('BANGVIEC_REPORT không phải JSON hợp lệ. Trả JSON đầy đủ, không kèm văn bản phía sau.');
  }
  if (report?.runId !== task.runId || report?.taskId !== task.cardId || report?.agentId !== task.assignedAgentId) {
    throw new Error('BANGVIEC_REPORT không khớp thẻ, agent hoặc lượt chạy.');
  }
  if (!text(report.summary) || !['done', 'failed', 'needs_decision'].includes(report.outcome)) {
    throw new Error('BANGVIEC_REPORT thiếu tóm tắt hoặc có kết quả không hợp lệ.');
  }
  const { outcome } = report;
  if (task.preparingApproach) {
    if (!Array.isArray(report.steps) || report.steps.length || outcome === 'needs_decision') {
      throw new Error('Lượt approach phải để steps rỗng và đưa câu hỏi vào approach.questions.');
    }
    const summary = report.summary.trim().slice(0, 1300);
    if (outcome === 'failed') return { outcome, summary };
    const approach = select(report.approach, ['scope', 'design', 'verification'], 6000);
    const questions = report.approach?.questions ?? [];
    if (!approach.scope || !approach.design || !approach.verification || !Array.isArray(questions) ||
        questions.length > 12 || questions.some((question) => !text(question))) {
      throw new Error('Approach cần đủ phạm vi, thiết kế, cách kiểm chứng và danh sách câu hỏi hợp lệ.');
    }
    return { outcome, summary, approach: { ...approach, questions: questions.map((question) => question.trim().slice(0, 1000)) } };
  }
  if (outcome === 'needs_decision' && !text(report.question)) {
    throw new Error('Agent báo cần quyết định nhưng không gửi câu hỏi. Lượt chưa có yêu cầu để người dùng trả lời.');
  }
  const template = task.steps || [];
  if (!Array.isArray(report.steps) || report.steps.length > template.length ||
      (outcome === 'done' && (!template.length || report.steps.length !== template.length))) {
    throw new Error('Báo cáo chưa đủ các bước trong quy trình.');
  }
  // The step that needs a decision remains open, even if the CLI calls it failed.
  const lastStep = report.steps.at(-1);
  const waitingAtLastStep = outcome === 'needs_decision' && lastStep?.status === 'failed';
  // Keep the execution prefix when the CLI describes handoff after a failed step.
  const failedIndex = outcome === 'failed' ? report.steps.findIndex((step) => step?.status === 'failed') : -1;
  const execution = failedIndex < 0 ? report.steps : report.steps.slice(0, failedIndex + 1);
  const checkedSteps = execution.map((step, index) =>
    checkedStep(step, index, template[index], waitingAtLastStep ? 'failed' : outcome, execution.length)
  );
  const steps = waitingAtLastStep ? checkedSteps.slice(0, -1) : checkedSteps;
  const decisionAction = ['local_read', 'local_edit', 'local_test', 'isolated_submodule_edit', 'delete_source',
    'task_scope', 'product_choice', 'external_approval', 'missing_prerequisite'].includes(report.decisionAction)
    ? report.decisionAction : undefined;
  const actions = report.actions ?? [];
  if (!Array.isArray(actions) || actions.length > 10 || actions.some((item) =>
    !text(item?.server) || !text(item?.tool) || !text(item?.title) ||
    !item.arguments || typeof item.arguments !== 'object' || Array.isArray(item.arguments))) {
    throw new Error('BANGVIEC_REPORT có bản nháp thao tác MCP không hợp lệ.');
  }
  let blocker;
  if (report.blocker != null) {
    const detail = select(report.blocker, ['command', 'error'], 500);
    if (outcome !== 'failed' || report.blocker.stage !== 'commit' || !detail.command || !detail.error) {
      throw new Error('Báo cáo bị chặn phải ghi đúng bước commit, lệnh đã thử và lỗi quan sát được.');
    }
    blocker = { stage: 'commit', ...detail };
  }
  return {
    outcome, summary: report.summary.trim().slice(0, 1300), steps, memory: memoryFields(report.memory),
    question: outcome === 'needs_decision' ? report.question.trim().slice(0, 1200) : undefined,
    decisionAction: outcome === 'needs_decision' ? decisionAction : undefined,
    ...(actions.length && { actions: actions.map(({ server, tool, title, arguments: args }) => ({ server, tool, title, arguments: args })) }),
    ...(blocker && { blocker }),
  };
}

// Some CLIs stream their response, others provide only the final report.
// Never fabricate an in-progress event for a batch-only provider.
export function liveSteps(task, send, { progressOnly = false } = {}) {
  let fragment = '';
  let running = false;
  let writes = Promise.resolve();
  let error;
  const finished = [];
  let lastProgress = -1;
  const handle = (line) => {
    const match = /^(?:[>›●]\s*)?BANGVIEC_STEP\s+(.+)$/.exec(stripVTControlCharacters(line).trim());
    if (!match) return;
    let data;
    try { data = JSON.parse(match[1]); } catch {
      if (progressOnly) return;
      throw new Error('BANGVIEC_STEP không phải JSON hợp lệ.');
    }
    if (progressOnly) {
      if (data?.status !== 'running' || data.runId !== task.runId ||
          data.taskId !== task.cardId || data.agentId !== task.assignedAgentId) return;
      const index = task.steps.findIndex((step) => step.id === data.stepId);
      if (index <= lastProgress) return;
      lastProgress = index;
      return { stepId: task.steps[index].id, status: 'running' };
    }
    const index = finished.length;
    const expected = task.steps[index];
    if (!expected || data?.runId !== task.runId || data.taskId !== task.cardId ||
        data.agentId !== task.assignedAgentId || data.stepId !== expected.id) {
      throw new Error('BANGVIEC_STEP không khớp thẻ, agent, lượt hoặc thứ tự bước.');
    }
    if (data.status === 'running') {
      if (running) return;
      running = true;
      return { stepId: expected.id, status: 'running', ...select(data, ['note'], 500) };
    }
    const step = checkedStep(data, index, expected, 'done', index + 1);
    finished.push(step);
    running = false;
    return step;
  };
  return {
    push(chunk, stop) {
      if (error) return;
      const lines = (fragment + chunk).split(/\r?\n/);
      fragment = lines.pop().slice(-12_000);
      for (const line of lines) {
        try {
          const step = handle(line);
          if (!step) continue;
          writes = writes.then(() => !error && send(step)).catch((cause) => {
            error = cause;
            stop('Không lưu được bước của CLI.');
          });
        } catch (cause) {
          error = cause;
          stop(cause.message);
          break;
        }
      }
    },
    async finish() {
      await writes;
      if (error) throw error;
    },
    completed() {
      return [...finished];
    },
    remaining(report) {
      if (finished.some((step, i) => JSON.stringify(report.steps[i]) !== JSON.stringify(step))) {
        throw new Error('Báo cáo cuối không khớp bằng chứng đã ghi ở các bước trước.');
      }
      return report.steps.slice(finished.length);
    },
  };
}
