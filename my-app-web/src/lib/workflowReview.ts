import type { Card, CardWorkflowStep, Deviation, TaskEvidence } from '@/types/kanban';
import { AGENT_STATUS_META } from '@/types/kanban';

export function shouldMergeOnApproval(card: Card, commit?: string) {
  return card.runSource === 'worker' && Boolean(card.currentRunId) &&
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit || '');
}

export function artifactEvidence(value?: string) {
  const text = value?.trim() ?? '';
  if (!text) return false;
  if (/^[a-f0-9]{7,64}$/i.test(text)) return true;
  if (/^https?:\/\/\S+$/i.test(text) && text.length <= 2048) return true;
  if ((text.includes('/') || text.includes('\\') || text.includes('.')) && !/\s/.test(text) && text.length <= 500) {
    return true;
  }
  return text.split(/[^A-Za-z0-9/._:-]+/).some((token) =>
    /^[a-f0-9]{7,64}$/i.test(token) || /^https?:\/\//i.test(token) || ((token.includes('/') || token.includes('.')) && token.length >= 3)
  );
}

export interface BridgeTask {
  cardId: string;
  boardId?: string;
  assignedAgentId?: string | null;
  requestedAgentId?: string | null;
  currentStepId?: string | null;
  runId?: string | null;
  status: string;
  preparingApproach?: boolean;
  skipApproach?: boolean;
  approach?: {
    runId: string;
    scope: string;
    design: string;
    verification: string;
    questions: string[];
    approvedAt: string | null;
    answers: string | null;
  };
  recoveryPending?: boolean;
  startedAt?: string | null;
  finishedAt?: string | null;
  summary?: string | null;
  branch?: string | null;
  decisionQuestion?: string | null;
  evidence?: Partial<TaskEvidence>;
  title: string;
  acceptanceCriteria?: string;
  taskBranch?: string | null;
  workflowId?: string | null;
  steps?: CardWorkflowStep[];
}

export function isManualAssignment(card: Card) {
  return !card.completed && (card.agentStatus === 'assigned' ||
    (card.agentStatus === 'running' && card.runSource === 'manual'));
}

export function isConfirmedWorkerRun(card: Card, boardId: string, task?: BridgeTask) {
  return !card.completed && card.agentStatus === 'running' && card.runSource !== 'manual' &&
    task?.status === 'running' && !task.recoveryPending && task.cardId === card.id &&
    (!task.boardId || task.boardId === boardId) && Boolean(task.runId) && task.runId === card.currentRunId &&
    Boolean(task.assignedAgentId) && task.assignedAgentId === card.assignedAgentId;
}

export function cardAgentStatusMeta(card: Card, confirmed: boolean) {
  if (isManualAssignment(card)) return AGENT_STATUS_META.assigned;
  if (card.agentStatus === 'running' && !confirmed) {
    return { ...AGENT_STATUS_META.queued, label: 'Chờ xác nhận lượt chạy' };
  }
  return AGENT_STATUS_META[card.agentStatus || 'idle'];
}

export function resolvedStep(step: CardWorkflowStep) {
  return step.status === 'done' || (step.status === 'skipped' && Boolean(step.note?.trim()));
}

export function freshSteps(steps: CardWorkflowStep[] = []): CardWorkflowStep[] {
  return steps.map(({ id, title, tool, stage, doneGate }) => ({
    id, title, tool, stage, doneGate, status: 'pending',
  }));
}

// Only compare a confirmed run in the same board. A delayed event is not an incident.
export function assignmentDrift(card: Card, boardId: string, task?: BridgeTask): Deviation[] {
  if (!task?.runId || task.runId !== card.currentRunId || card.id !== task.cardId || card.completed ||
      (task.boardId && task.boardId !== boardId) || card.runSource === 'manual' ||
      !['running', 'review'].includes(task.status) || task.status !== card.agentStatus) return [];
  const findings: Deviation[] = [];
  const add = (field: string, observed: string, expected: string, actual?: string | null) => {
    findings.push({
      id: `scope-${task.runId}-${field}`, kind: 'coordination', observed,
      expected: expected || '(trống)', evidence: 'Trên thẻ · ' + (actual || '(trống)'),
      prevention: 'Đối chiếu thông tin khi nhận việc với phiên bản thẻ hiện tại. Xác nhận thay đổi trước khi tiếp tục.',
    });
  };
  if (task.assignedAgentId && task.assignedAgentId !== card.assignedAgentId) {
    add('agent', 'Agent nhận việc khác với agent trên thẻ.', task.assignedAgentId, card.assignedAgentId);
  }
  if (task.title !== card.title) add('title', 'Tên việc trên thẻ đã đổi sau khi giao.', task.title, card.title);
  if ((task.acceptanceCriteria ?? '') !== (card.acceptanceCriteria ?? '')) {
    add('criteria', 'Tiêu chí trên thẻ đã đổi sau khi giao.', task.acceptanceCriteria ?? '', card.acceptanceCriteria);
  }
  if (task.taskBranch && task.taskBranch !== card.taskBranch) {
    add('branch', 'Tên nhánh trên thẻ đã đổi sau khi giao.', task.taskBranch, card.taskBranch);
  }
  const steps = card.workflowSteps ?? [];
  const describe = (id?: string | null, list: CardWorkflowStep[] = []) =>
    [id, ...list.map((s) => [s.id, s.title, s.doneGate].filter(Boolean).join(' · '))].join('\n');
  if (task.workflowId !== undefined && (task.workflowId ?? null) !== (card.workflowId ?? null) ||
      task.steps && (task.steps.length !== steps.length || task.steps.some((s, i) =>
        s.id !== steps[i]?.id || s.title !== steps[i]?.title || (s.doneGate ?? '') !== (steps[i]?.doneGate ?? '')))) {
    add('steps', 'Các bước trên thẻ khác với quy trình worker đã nhận.',
      describe(task.workflowId, task.steps), describe(card.workflowId, steps));
  }
  return findings;
}

export function inspectWorkflow(card: Card, boardId: string, task?: BridgeTask, connected = false) {
  const warnings: string[] = [];
  const running = card.agentStatus === 'running';
  const review = card.agentStatus === 'review' && !card.completed;
  const steps = card.workflowSteps ?? [];
  const pending = steps.findIndex((step) => !resolvedStep(step));
  const recovering = running && connected && task?.recoveryPending && task.status === 'running' &&
    task.runId && task.runId === card.currentRunId && task.cardId === card.id && (!task.boardId || task.boardId === boardId);
  if (recovering) {
    warnings.push('Máy chủ đã khởi động lại. Chờ worker cũ báo tiến độ hoặc kiểm tra và dừng lượt trước khi giao lại.');
  }
  const reported = connected && isConfirmedWorkerRun(card, boardId, task)
    ? steps.find((step) => step.id === task?.currentStepId)
    : undefined;
  const active = reported ? { ...reported, status: 'running' as const }
    : steps.find((step) => step.status === 'running');
  if (running && !connected) warnings.push('Chưa kết nối được hàng đợi để xác nhận lượt chạy.');
  if (running && connected && (!task || !task.runId || task.status === 'ready')) {
    warnings.push('Chưa có xác nhận nhận việc từ worker.');
  }
  if (connected && task?.runId && (running || review)) {
    if (task.boardId && task.boardId !== boardId) warnings.push('Hàng đợi đang ghi nhận thẻ ở bảng khác.');
    if (task.runId !== card.currentRunId) warnings.push('Mã lượt chạy khác với hàng đợi.');
    warnings.push(...assignmentDrift(card, boardId, task).map((d) => d.observed));
    if (running && task.status !== 'running' && task.status !== 'ready') {
      warnings.push('Hàng đợi đã đổi trạng thái. Cần đối chiếu trước khi tiếp tục.');
    }
  }
  if (!steps.length) warnings.push('Chưa gắn quy trình cho thẻ.');
  for (const [i, s] of steps.entries()) {
    const name = `Bước ${i + 1} · ${s.title}`;
    if (s.runId && card.currentRunId && s.runId !== card.currentRunId) {
      warnings.push(`${name} có dữ liệu của lượt khác.`);
    } else if (s.status === 'failed') {
      warnings.push(`${name} đang lỗi.`);
    } else if (s.status === 'skipped' && !s.note?.trim()) {
      warnings.push(`${name} chưa ghi lý do bỏ qua.`);
    } else if (s.status === 'done' && s.doneGate && !s.evidence?.trim()) {
      warnings.push(`${name} chưa có bằng chứng.`);
    } else if (s.status === 'done' && s.doneGate && !artifactEvidence(s.evidence)) {
      warnings.push(`${name} cần bằng chứng dạng SHA, đường dẫn hoặc URL.`);
    }
  }
  if (pending >= 0 && steps.slice(pending + 1).some((s) => s.status === 'done' || s.status === 'running')) {
    warnings.push(`Đã làm bước sau khi bước ${pending + 1} chưa xong.`);
  }
  if (review && pending >= 0) warnings.push(`Chưa hoàn tất quy trình. Kiểm tra bước ${pending + 1}.`);
  if (review && !Object.values(card.evidence ?? {}).some((value) => typeof value === 'string' && value.trim()) &&
      !steps.some((step) => step.evidence?.trim())) warnings.push('Chưa có bằng chứng bàn giao.');
  return { warnings, next: running && !recovering ? active || steps[pending] : undefined };
}
