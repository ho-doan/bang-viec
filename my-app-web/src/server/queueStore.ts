import { logTrace } from './logger';

export type QueueTaskStatus =
  | 'ready'
  | 'claimed'
  | 'running'
  | 'needs_decision'
  | 'review'
  | 'failed'
  | 'stopped';

export interface QueueTaskStep {
  id: string;
  title: string;
  stage: 'prep' | 'code' | 'check' | 'ship';
  tool: string;
  doneGate: string;
  status: 'pending' | 'running' | 'done' | 'skipped' | 'failed';
  note?: string;
  evidence?: string;
}

export interface QueueTaskEvidence {
  prUrl?: string;
  diffSummary?: string;
  testLog?: string;
}

export interface QueueTaskGuardrails {
  timeoutMinutes: number;
  maxCostUsd: number;
  maxRetries: number;
  retryCount: number;
}

export interface QueueTaskPermissions {
  autoEdit: boolean;
  autoRunTest: boolean;
  askBeforeDelete: boolean;
  askBeforePush: boolean;
  askBeforeDeploy: boolean;
}

export interface QueueTask {
  cardId: string;
  taskId: string;
  runId: string | null;
  boardId: string;
  ticketKey: string | null;
  title: string;
  description: string;
  repoUrl?: string | null;
  baseBranch?: string | null;
  taskBranch?: string | null;
  acceptanceCriteria?: string;
  labels: string[];
  priority: 'low' | 'medium' | 'high' | 'urgent';
  complexity?: 'trivial' | 'simple' | 'medium' | 'complex';
  status: QueueTaskStatus;
  assignedAgentId: string | null;
  workflowId?: string | null;
  steps?: QueueTaskStep[];
  guardrails?: QueueTaskGuardrails;
  permissions?: QueueTaskPermissions;
  decisionQuestion?: string | null;
  decisionAnswer?: string | null;
  revisionFeedback?: string | null;
  evidence?: QueueTaskEvidence;
  stopRequested?: boolean;
  pendingClientAck?: boolean;
  protectedUntil?: number;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  lastLog: string | null;
  branch: string | null;
  summary: string | null;
  exitCode: number | null;
}

export interface IngestedTaskPayload {
  ticketKey: string | null;
  title: string;
  description: string;
  repoUrl?: string | null;
  baseBranch?: string | null;
  taskBranch?: string | null;
  acceptanceCriteria?: string;
  labels: string[];
  priority: 'low' | 'medium' | 'high' | 'urgent';
  complexity?: 'trivial' | 'simple' | 'medium' | 'complex';
  source: string;
  externalUrl: string | null;
  targetRole: 'backlog' | 'ready';
  workflowId?: string | null;
  steps?: QueueTaskStep[];
}

export interface QueueEvent {
  id: string;
  cardId: string;
  taskId: string;
  runId?: string | null;
  agentId: string;
  type:
    | 'ingested'
    | 'claimed'
    | 'progress'
    | 'step'
    | 'decision'
    | 'stopped'
    | 'completed'
    | 'failed';
  message: string;
  branch?: string | null;
  summary?: string | null;
  exitCode?: number | null;
  question?: string | null;
  evidence?: QueueTaskEvidence;
  stepId?: string;
  stepIndex?: number;
  stepStatus?: 'pending' | 'running' | 'done' | 'skipped' | 'failed';
  stepNote?: string;
  stepEvidence?: string;
  task?: IngestedTaskPayload;
  createdAt: string;
}

interface BridgeState {
  revision: number;
  tasks: Record<string, QueueTask>;
  events: QueueEvent[];
  agentQueueOrder: string[];
  agentStatus: Record<string, 'queued' | 'running' | 'paused'>;
  agentCurrentTask: Record<string, string | null>;
}

const MAX_EVENTS = 200;

const state: BridgeState = {
  revision: 0,
  tasks: {},
  events: [],
  agentQueueOrder: ['codex', 'claude', 'antigravity', 'kiro', 'cursor'],
  agentStatus: {
    codex: 'queued',
    claude: 'queued',
    antigravity: 'queued',
    kiro: 'queued',
    cursor: 'queued',
  },
  agentCurrentTask: {},
};

function makeEventId(): string {
  return `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function makeRunId(): string {
  return `run_${Date.now().toString(36).slice(-5)}_${Math.random().toString(36).slice(2, 5)}`;
}

export function isAuthorized(request: Request): boolean {
  const expected = process.env.AGENT_BRIDGE_TOKEN?.trim();
  if (!expected) return true;
  const auth = request.headers.get('authorization') || '';
  return auth === `Bearer ${expected}`;
}

export function unauthorizedResponse(): Response {
  return new Response(JSON.stringify({ error: 'Unauthorized agent bridge token' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function getSnapshot(sinceRevision = 0) {
  return {
    revision: state.revision,
    hasUpdates: state.revision > sinceRevision,
    tasks: Object.values(state.tasks).sort((a, b) =>
      a.queuedAt.localeCompare(b.queuedAt)
    ),
    agentQueueOrder: state.agentQueueOrder,
    agentStatus: state.agentStatus,
    agentCurrentTask: state.agentCurrentTask,
    events: state.events.slice(0, 60),
  };
}

export function syncReadyTasksFromClient(
  incomingTasks: Array<{
    cardId: string;
    boardId: string;
    ticketKey: string | null;
    title: string;
    description: string;
    repoUrl?: string | null;
    baseBranch?: string | null;
    taskBranch?: string | null;
    acceptanceCriteria?: string;
    labels: string[];
    priority: 'low' | 'medium' | 'high' | 'urgent';
    complexity?: 'trivial' | 'simple' | 'medium' | 'complex';
    workflowId?: string | null;
    steps?: QueueTaskStep[];
    guardrails?: QueueTaskGuardrails;
    permissions?: QueueTaskPermissions;
    decisionAnswer?: string | null;
    revisionFeedback?: string | null;
    queuedAt: string;
  }>,
  agentIds?: string[],
  sinceRevision = 0
) {
  const incomingIds = new Set<string>();

  for (const t of incomingTasks) {
    if (!t || typeof t.cardId !== 'string' || typeof t.title !== 'string') continue;
    incomingIds.add(t.cardId);
    const existing = state.tasks[t.cardId];
    if (!existing) {
      const cleanId = t.cardId.slice(0, 120);
      state.tasks[t.cardId] = {
        cardId: cleanId,
        taskId: cleanId,
        runId: null,
        boardId: String(t.boardId || '').slice(0, 120),
        ticketKey: t.ticketKey ? String(t.ticketKey).slice(0, 64) : null,
        title: t.title.slice(0, 300),
        description: String(t.description || '').slice(0, 8000),
        repoUrl: t.repoUrl ? String(t.repoUrl).slice(0, 300) : null,
        baseBranch: t.baseBranch ? String(t.baseBranch).slice(0, 120) : 'main',
        taskBranch: t.taskBranch ? String(t.taskBranch).slice(0, 160) : null,
        acceptanceCriteria: t.acceptanceCriteria
          ? String(t.acceptanceCriteria).slice(0, 4000)
          : '',
        labels: Array.isArray(t.labels)
          ? t.labels.slice(0, 12).map((l) => String(l).slice(0, 64))
          : [],
        priority: ['low', 'medium', 'high', 'urgent'].includes(t.priority)
          ? t.priority
          : 'medium',
        complexity: ['trivial', 'simple', 'medium', 'complex'].includes(t.complexity || '')
          ? t.complexity
          : 'medium',
        status: 'ready',
        assignedAgentId: null,
        workflowId: t.workflowId ? String(t.workflowId).slice(0, 64) : null,
        steps: Array.isArray(t.steps) ? t.steps.slice(0, 30) : [],
        guardrails: t.guardrails,
        permissions: t.permissions,
        decisionAnswer: t.decisionAnswer || null,
        revisionFeedback: t.revisionFeedback || null,
        stopRequested: false,
        queuedAt: t.queuedAt || new Date().toISOString(),
        startedAt: null,
        finishedAt: null,
        lastLog: null,
        branch: t.taskBranch ? String(t.taskBranch).slice(0, 160) : null,
        summary: null,
        exitCode: null,
      };
      state.revision += 1;
    } else if (existing.status === 'ready') {
      existing.pendingClientAck = false;
      existing.protectedUntil = undefined;
      existing.title = t.title.slice(0, 300);
      existing.description = String(t.description || '').slice(0, 8000);
      existing.repoUrl = t.repoUrl ? String(t.repoUrl).slice(0, 300) : existing.repoUrl;
      existing.baseBranch = t.baseBranch ? String(t.baseBranch).slice(0, 120) : existing.baseBranch;
      existing.taskBranch = t.taskBranch ? String(t.taskBranch).slice(0, 160) : existing.taskBranch;
      existing.acceptanceCriteria = t.acceptanceCriteria
        ? String(t.acceptanceCriteria).slice(0, 4000)
        : existing.acceptanceCriteria;
      if (Array.isArray(t.labels) && t.labels.length > 0) {
        existing.labels = t.labels.slice(0, 12).map((l) => String(l).slice(0, 64));
      }
      existing.priority = ['low', 'medium', 'high', 'urgent'].includes(t.priority)
        ? t.priority
        : 'medium';
      if (['trivial', 'simple', 'medium', 'complex'].includes(t.complexity || '')) {
        existing.complexity = t.complexity;
      }
      if (t.guardrails) existing.guardrails = t.guardrails;
      if (t.permissions) existing.permissions = t.permissions;
      existing.decisionAnswer = t.decisionAnswer || existing.decisionAnswer;
      existing.revisionFeedback = t.revisionFeedback || existing.revisionFeedback;
      existing.workflowId = t.workflowId ? String(t.workflowId).slice(0, 64) : existing.workflowId;
      if (Array.isArray(t.steps)) {
        existing.steps = t.steps.slice(0, 30);
      }
    } else if (
      existing.status === 'stopped' ||
      existing.status === 'failed' ||
      existing.status === 'review' ||
      existing.status === 'needs_decision'
    ) {
      // Task was retried, answered, or sent back for revision on the coordinator client
      existing.status = 'ready';
      existing.stopRequested = false;
      existing.pendingClientAck = false;
      existing.assignedAgentId = null;
      existing.title = t.title.slice(0, 300);
      existing.description = String(t.description || '').slice(0, 8000);
      existing.repoUrl = t.repoUrl ? String(t.repoUrl).slice(0, 300) : existing.repoUrl;
      existing.baseBranch = t.baseBranch ? String(t.baseBranch).slice(0, 120) : existing.baseBranch;
      existing.taskBranch = t.taskBranch ? String(t.taskBranch).slice(0, 160) : existing.taskBranch;
      existing.acceptanceCriteria = t.acceptanceCriteria
        ? String(t.acceptanceCriteria).slice(0, 4000)
        : existing.acceptanceCriteria;
      if (Array.isArray(t.labels) && t.labels.length > 0) {
        existing.labels = t.labels.slice(0, 12).map((l) => String(l).slice(0, 64));
      }
      existing.priority = ['low', 'medium', 'high', 'urgent'].includes(t.priority)
        ? t.priority
        : 'medium';
      if (['trivial', 'simple', 'medium', 'complex'].includes(t.complexity || '')) {
        existing.complexity = t.complexity;
      }
      if (t.guardrails) existing.guardrails = t.guardrails;
      if (t.permissions) existing.permissions = t.permissions;
      existing.decisionAnswer = t.decisionAnswer || existing.decisionAnswer;
      existing.revisionFeedback = t.revisionFeedback || existing.revisionFeedback;
      existing.queuedAt = t.queuedAt || new Date().toISOString();
      state.revision += 1;
      logTrace('info', 'task.requeued', {
        taskId: existing.taskId,
        cardId: existing.cardId,
        runId: existing.runId,
        ticketKey: existing.ticketKey,
      });
    }
  }

  // Remove ready tasks that were dragged out of Ready on the client (never drop freshly ingested/resumed ones from stale in-flight syncs)
  const nowMs = Date.now();
  for (const [id, task] of Object.entries(state.tasks)) {
    const isProtected =
      Boolean(task.pendingClientAck) ||
      Boolean(task.protectedUntil && task.protectedUntil > nowMs);
    if (task.status === 'ready' && !isProtected && !incomingIds.has(id)) {
      logTrace('info', 'task.evicted', {
        taskId: task.taskId,
        cardId: task.cardId,
        ticketKey: task.ticketKey,
        reason: 'not_in_client_ready_sync',
      });
      delete state.tasks[id];
      state.revision += 1;
    }
  }

  if (Array.isArray(agentIds)) {
    for (const id of agentIds) {
      const clean = String(id).slice(0, 64);
      if (!state.agentQueueOrder.includes(clean)) {
        state.agentQueueOrder.push(clean);
      }
      if (!state.agentStatus[clean]) {
        state.agentStatus[clean] = 'queued';
      }
    }
  }

  return getSnapshot(sinceRevision);
}

export function claimNextTask(
  agentId: string,
  preferredLabels: string[] = [],
  preferredComplexities: string[] = []
): QueueTask | null {
  const cleanAgentId = agentId.trim().slice(0, 64);
  if (!cleanAgentId) return null;

  // Don't double-assign if agent already holds a running task
  const activeTaskId = state.agentCurrentTask[cleanAgentId];
  if (activeTaskId && state.tasks[activeTaskId]) {
    const t = state.tasks[activeTaskId];
    if (t.status === 'claimed' || t.status === 'running') {
      return t;
    }
  }

  const readyTasks = Object.values(state.tasks)
    .filter((t) => t.status === 'ready')
    .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));

  if (readyTasks.length === 0) return null;

  const prefSet = new Set(preferredLabels.map((l) => l.toLowerCase()));
  const compSet = new Set(preferredComplexities.map((c) => c.toLowerCase()));

  let chosen = readyTasks[0];
  let bestScore = -1;
  for (const t of readyTasks) {
    const compMatch =
      compSet.size === 0 || compSet.has((t.complexity || 'medium').toLowerCase());
    const labelMatch =
      prefSet.size > 0 && t.labels.some((l) => prefSet.has(l.toLowerCase()));
    const score = (compMatch ? 2 : 0) + (labelMatch ? 1 : 0);
    if (score > bestScore) {
      bestScore = score;
      chosen = t;
    }
  }

  const now = new Date().toISOString();
  const runId = makeRunId();
  chosen.status = 'running';
  chosen.runId = runId;
  chosen.stopRequested = false;
  chosen.assignedAgentId = cleanAgentId;
  chosen.startedAt = now;
  chosen.lastLog = `Agent ${cleanAgentId} đã nhận việc (${runId}) và bắt đầu xử lý.`;

  state.agentStatus[cleanAgentId] = 'running';
  state.agentCurrentTask[cleanAgentId] = chosen.cardId;
  state.agentQueueOrder = state.agentQueueOrder.filter((id) => id !== cleanAgentId);

  state.events.unshift({
    id: makeEventId(),
    cardId: chosen.cardId,
    taskId: chosen.taskId,
    runId,
    agentId: cleanAgentId,
    type: 'claimed',
    message: `đã nhận việc "${chosen.ticketKey ? `${chosen.ticketKey} · ` : ''}${chosen.title}"`,
    branch: chosen.taskBranch || chosen.branch,
    createdAt: now,
  });
  state.events = state.events.slice(0, MAX_EVENTS);
  state.revision += 1;

  logTrace('info', 'task.claimed', {
    taskId: chosen.taskId,
    cardId: chosen.cardId,
    ticketKey: chosen.ticketKey,
    runId,
    agentId: cleanAgentId,
    complexity: chosen.complexity,
    branch: chosen.taskBranch || chosen.branch,
  });

  return chosen;
}

export function reportProgress(params: {
  cardId: string;
  agentId: string;
  runId?: string | null;
  message: string;
}): QueueTask | null {
  const task = state.tasks[params.cardId];
  if (!task || task.assignedAgentId !== params.agentId) return null;

  const now = new Date().toISOString();
  const cleanMsg = params.message.trim().slice(0, 1000);
  if (!cleanMsg) return task;

  task.status = 'running';
  task.lastLog = cleanMsg;

  state.events.unshift({
    id: makeEventId(),
    cardId: task.cardId,
    taskId: task.taskId,
    runId: params.runId || task.runId,
    agentId: params.agentId,
    type: 'progress',
    message: cleanMsg,
    createdAt: now,
  });
  state.events = state.events.slice(0, MAX_EVENTS);
  state.revision += 1;

  logTrace('debug', 'task.progress', {
    taskId: task.taskId,
    cardId: task.cardId,
    runId: params.runId || task.runId,
    agentId: params.agentId,
    message: cleanMsg,
  });

  return task;
}

export function completeTask(params: {
  cardId: string;
  agentId: string;
  runId?: string | null;
  outcome: 'done' | 'failed';
  summary?: string;
  branch?: string | null;
  exitCode?: number | null;
  evidence?: QueueTaskEvidence;
}): QueueTask | null {
  const task = state.tasks[params.cardId];
  if (!task) return null;

  const now = new Date().toISOString();
  const cleanAgentId = params.agentId.trim().slice(0, 64);
  const summaryText = params.summary?.trim().slice(0, 1500) || null;
  const branchText = params.branch?.trim().slice(0, 200) || task.taskBranch || null;
  const finalRunId = params.runId || task.runId;

  task.status = task.stopRequested
    ? 'stopped'
    : params.outcome === 'done'
    ? 'review'
    : 'failed';
  task.finishedAt = now;
  task.summary = summaryText;
  task.branch = branchText;
  task.exitCode = typeof params.exitCode === 'number' ? params.exitCode : null;
  if (params.evidence) {
    task.evidence = {
      prUrl: params.evidence.prUrl?.trim().slice(0, 500) || task.evidence?.prUrl || '',
      diffSummary:
        params.evidence.diffSummary?.trim().slice(0, 1200) || task.evidence?.diffSummary || '',
      testLog: params.evidence.testLog?.trim().slice(0, 2000) || task.evidence?.testLog || '',
    };
  }
  task.lastLog =
    summaryText ||
    (task.status === 'stopped'
      ? 'Đã dừng theo yêu cầu của người điều phối.'
      : params.outcome === 'done'
      ? 'Đã hoàn tất, chuyển sang Chờ duyệt và xếp lại hàng.'
      : 'Gặp lỗi khi thực thi, chờ kiểm tra lại.');

  state.agentCurrentTask[cleanAgentId] = null;
  state.agentStatus[cleanAgentId] = 'queued';
  state.agentQueueOrder = state.agentQueueOrder.filter((id) => id !== cleanAgentId);
  state.agentQueueOrder.push(cleanAgentId);

  state.events.unshift({
    id: makeEventId(),
    cardId: task.cardId,
    taskId: task.taskId,
    runId: finalRunId,
    agentId: cleanAgentId,
    type:
      task.status === 'stopped'
        ? 'stopped'
        : params.outcome === 'done'
        ? 'completed'
        : 'failed',
    message:
      summaryText ||
      (task.status === 'stopped'
        ? 'đã dừng giữa chừng theo lệnh điều phối'
        : params.outcome === 'done'
        ? 'đã hoàn tất công việc, nộp bằng chứng và xếp hàng chờ việc tiếp theo'
        : 'gặp lỗi trong quá trình xử lý và đã quay lại hàng đợi'),
    branch: branchText,
    summary: summaryText,
    evidence: task.evidence,
    exitCode: task.exitCode,
    createdAt: now,
  });
  state.events = state.events.slice(0, MAX_EVENTS);
  state.revision += 1;

  logTrace(task.status === 'failed' ? 'warn' : 'info', `task.${task.status}`, {
    taskId: task.taskId,
    cardId: task.cardId,
    ticketKey: task.ticketKey,
    runId: finalRunId,
    agentId: cleanAgentId,
    exitCode: task.exitCode,
    branch: branchText,
    hasEvidence: Boolean(
      task.evidence?.prUrl || task.evidence?.diffSummary || task.evidence?.testLog
    ),
  });

  return task;
}

export function requestStopTask(params: {
  cardId: string;
  agentId?: string;
  reason?: string;
}): QueueTask | null {
  const now = new Date().toISOString();
  const cleanId = params.cardId.trim().slice(0, 120);
  const task = state.tasks[cleanId];
  const reason = params.reason?.trim().slice(0, 500) || 'Đã dừng agent giữa chừng theo yêu cầu.';
  const agentId = task?.assignedAgentId || params.agentId || 'coordinator';

  if (task) {
    task.stopRequested = true;
    task.status = 'stopped';
    task.finishedAt = now;
    task.summary = reason;
    task.lastLog = reason;
    if (task.assignedAgentId) {
      state.agentCurrentTask[task.assignedAgentId] = null;
      state.agentStatus[task.assignedAgentId] = 'queued';
      state.agentQueueOrder = state.agentQueueOrder.filter((id) => id !== task.assignedAgentId);
      state.agentQueueOrder.push(task.assignedAgentId);
    }
  }

  state.events.unshift({
    id: makeEventId(),
    cardId: cleanId,
    taskId: task?.taskId || cleanId,
    runId: task?.runId || null,
    agentId,
    type: 'stopped',
    message: reason,
    summary: reason,
    createdAt: now,
  });
  state.events = state.events.slice(0, MAX_EVENTS);
  state.revision += 1;
  logTrace('warn', 'task.stop_requested', {
    taskId: task?.taskId || cleanId,
    cardId: cleanId,
    runId: task?.runId || null,
    agentId,
    reason,
  });
  return task || null;
}

export function isStopRequested(cardId: string): boolean {
  return Boolean(state.tasks[cardId]?.stopRequested);
}

export function reportDecisionQuestion(params: {
  cardId: string;
  agentId: string;
  runId?: string | null;
  question: string;
}): QueueEvent {
  const now = new Date().toISOString();
  const cleanId = params.cardId.trim().slice(0, 120);
  const cleanAgentId = params.agentId.trim().slice(0, 64);
  const cleanQuestion = params.question.trim().slice(0, 1200);
  const task = state.tasks[cleanId];

  if (task) {
    task.status = 'needs_decision';
    task.decisionQuestion = cleanQuestion;
    task.lastLog = `Cần quyết định: ${cleanQuestion}`;
  }

  const event: QueueEvent = {
    id: makeEventId(),
    cardId: cleanId,
    taskId: task?.taskId || cleanId,
    runId: params.runId || task?.runId || null,
    agentId: cleanAgentId,
    type: 'decision',
    message: cleanQuestion,
    question: cleanQuestion,
    createdAt: now,
  };
  state.events.unshift(event);
  state.events = state.events.slice(0, MAX_EVENTS);
  state.revision += 1;
  logTrace('warn', 'task.decision_asked', {
    taskId: task?.taskId || cleanId,
    cardId: cleanId,
    runId: event.runId,
    agentId: cleanAgentId,
    question: cleanQuestion,
  });
  return event;
}

export function answerDecision(params: {
  cardId: string;
  answer: string;
  resumeToReady?: boolean;
}): QueueTask | null {
  const cleanId = params.cardId.trim().slice(0, 120);
  const task = state.tasks[cleanId];
  if (!task) return null;
  task.decisionAnswer = params.answer.trim().slice(0, 1200);
  task.decisionQuestion = null;
  if (params.resumeToReady) {
    task.status = 'ready';
    task.stopRequested = false;
    task.protectedUntil = Date.now() + 8000;
    task.lastLog = `Đã trả lời quyết định, đưa lại hàng đợi Ready.`;
  }
  state.revision += 1;
  logTrace('info', 'task.decision_answered', {
    taskId: task.taskId,
    cardId: task.cardId,
    runId: task.runId,
    resumeToReady: Boolean(params.resumeToReady),
  });
  return task;
}

const VALID_PRIORITIES = new Set(['low', 'medium', 'high', 'urgent']);

function normalizePriority(raw: unknown): 'low' | 'medium' | 'high' | 'urgent' {
  const s = String(raw || '').toLowerCase();
  if (VALID_PRIORITIES.has(s)) return s as 'low' | 'medium' | 'high' | 'urgent';
  if (s.includes('highest') || s.includes('blocker') || s.includes('critical')) return 'urgent';
  if (s.includes('high')) return 'high';
  if (s.includes('low')) return 'low';
  return 'medium';
}

function safeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 500);
    }
    return null;
  } catch {
    return null;
  }
}

export function ingestTasksFromAgent(
  rawItems: unknown[],
  sourceAgentRaw?: string,
  defaultTargetRole: 'backlog' | 'ready' = 'backlog'
): { ingested: Array<{ cardId: string; task: IngestedTaskPayload }>; revision: number } {
  const now = new Date().toISOString();
  const sourceAgent = String(sourceAgentRaw || 'ai-agent').trim().slice(0, 64) || 'ai-agent';
  const ingested: Array<{ cardId: string; task: IngestedTaskPayload }> = [];

  for (const item of rawItems.slice(0, 50)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawTitle = String(obj.title || obj.summary || '').trim();
    if (!rawTitle) continue;

    const cardId = `ing_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const ticketKey =
      typeof obj.ticketKey === 'string' && obj.ticketKey.trim()
        ? obj.ticketKey.trim().slice(0, 64)
        : typeof obj.key === 'string' && obj.key.trim()
        ? obj.key.trim().slice(0, 64)
        : null;
    const description = String(obj.description || '').trim().slice(0, 8000);
    const labels = Array.isArray(obj.labels)
      ? obj.labels
          .map((l) => String(l || '').trim().slice(0, 48))
          .filter(Boolean)
          .slice(0, 10)
      : [];
    const priority = normalizePriority(obj.priority);
    const source = String(obj.source || sourceAgent).trim().slice(0, 64) || sourceAgent;
    const externalUrl = safeExternalUrl(obj.externalUrl || obj.url);
    const targetRole: 'backlog' | 'ready' =
      obj.targetRole === 'ready' || obj.status === 'ready'
        ? 'ready'
        : defaultTargetRole;

    const rawComp = String(obj.complexity || '').toLowerCase();
    const complexity: IngestedTaskPayload['complexity'] =
      rawComp === 'trivial' || rawComp === 'simple' || rawComp === 'medium' || rawComp === 'complex'
        ? rawComp
        : undefined;

    const repoUrl =
      typeof obj.repoUrl === 'string' && obj.repoUrl.trim()
        ? obj.repoUrl.trim().slice(0, 300)
        : null;
    const baseBranch =
      typeof obj.baseBranch === 'string' && obj.baseBranch.trim()
        ? obj.baseBranch.trim().slice(0, 120)
        : 'main';
    const taskBranch =
      typeof obj.taskBranch === 'string' && obj.taskBranch.trim()
        ? obj.taskBranch.trim().slice(0, 160)
        : null;
    const acceptanceCriteria =
      typeof obj.acceptanceCriteria === 'string'
        ? obj.acceptanceCriteria.trim().slice(0, 4000)
        : '';

    const task: IngestedTaskPayload = {
      ticketKey,
      title: rawTitle.slice(0, 300),
      description,
      repoUrl,
      baseBranch,
      taskBranch,
      acceptanceCriteria,
      labels,
      priority,
      complexity,
      source,
      externalUrl,
      targetRole,
    };

    if (targetRole === 'ready') {
      state.tasks[cardId] = {
        cardId,
        taskId: cardId,
        runId: null,
        boardId: '',
        ticketKey,
        title: task.title,
        description,
        repoUrl,
        baseBranch,
        taskBranch,
        acceptanceCriteria,
        labels,
        priority,
        complexity: complexity ?? 'medium',
        status: 'ready',
        pendingClientAck: true,
        protectedUntil: Date.now() + 8000,
        assignedAgentId: null,
        queuedAt: now,
        startedAt: null,
        finishedAt: null,
        lastLog: `Được nạp từ ${sourceAgent} trực tiếp vào Ready.`,
        branch: taskBranch,
        summary: null,
        exitCode: null,
      };
    }

    state.events.unshift({
      id: makeEventId(),
      cardId,
      taskId: cardId,
      runId: null,
      agentId: sourceAgent,
      type: 'ingested',
      message: `đã nạp "${ticketKey ? `${ticketKey} · ` : ''}${task.title}"`,
      task,
      createdAt: now,
    });
    ingested.push({ cardId, task });
    logTrace('info', 'task.ingested', {
      taskId: cardId,
      cardId,
      ticketKey,
      agentId: sourceAgent,
      targetRole,
      complexity: complexity ?? 'medium',
    });
  }

  if (ingested.length > 0) {
    state.events = state.events.slice(0, MAX_EVENTS);
    state.revision += 1;
  }

  return { ingested, revision: state.revision };
}

export function reportStepUpdate(params: {
  cardId: string;
  agentId: string;
  runId?: string | null;
  stepId?: string;
  stepIndex?: number;
  status: 'pending' | 'running' | 'done' | 'skipped' | 'failed';
  note?: string;
  evidence?: string;
}): QueueEvent {
  const now = new Date().toISOString();
  const cleanId = params.cardId.trim().slice(0, 120);
  const cleanAgentId = params.agentId.trim().slice(0, 64);
  const cleanNote = params.note ? params.note.trim().slice(0, 500) : undefined;
  const cleanEvidence = params.evidence ? params.evidence.trim().slice(0, 1200) : undefined;
  const task = state.tasks[cleanId];

  let stepLabel = params.stepId || `Bước ${(params.stepIndex ?? 0) + 1}`;
  if (task && Array.isArray(task.steps)) {
    const target =
      (params.stepId ? task.steps.find((s) => s.id === params.stepId) : undefined) ||
      (typeof params.stepIndex === 'number' ? task.steps[params.stepIndex] : undefined);
    if (target) {
      target.status = params.status;
      if (cleanNote !== undefined) target.note = cleanNote;
      if (cleanEvidence !== undefined) target.evidence = cleanEvidence;
      stepLabel = target.title;
    }
    task.lastLog = `Bước "${stepLabel}" → ${params.status}`;
  }

  const event: QueueEvent = {
    id: makeEventId(),
    cardId: cleanId,
    taskId: task?.taskId || cleanId,
    runId: params.runId || task?.runId || null,
    agentId: cleanAgentId,
    type: 'step',
    message: `cập nhật bước "${stepLabel}" → ${params.status}${cleanNote ? ` (${cleanNote})` : ''}`,
    stepId: params.stepId,
    stepIndex: params.stepIndex,
    stepStatus: params.status,
    stepNote: cleanNote,
    stepEvidence: cleanEvidence,
    createdAt: now,
  };

  state.events.unshift(event);
  state.events = state.events.slice(0, MAX_EVENTS);
  state.revision += 1;
  logTrace('info', 'task.step_updated', {
    taskId: event.taskId,
    cardId: cleanId,
    runId: event.runId,
    agentId: cleanAgentId,
    stepId: params.stepId,
    stepIndex: params.stepIndex,
    stepStatus: params.status,
    hasEvidence: Boolean(cleanEvidence),
  });
  return event;
}


