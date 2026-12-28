import type { Board, Card, Complexity, TaskEvidence, WorkflowStepStatus } from '@/types/kanban';
import type { BridgeTask } from './workflowReview';

export interface BridgeEvent {
  id: string;
  cardId: string;
  taskId?: string;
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
  question?: string | null;
  evidence?: Partial<TaskEvidence>;
  stepId?: string;
  stepIndex?: number;
  stepStatus?: WorkflowStepStatus;
  stepNote?: string;
  stepEvidence?: string;
  task?: {
    ticketKey: string | null;
    title: string;
    description: string;
    repoUrl?: string | null;
    baseBranch?: string | null;
    taskBranch?: string | null;
    acceptanceCriteria?: string;
    labels: string[];
    priority: 'low' | 'medium' | 'high' | 'urgent';
    complexity?: Complexity;
    source: string;
    externalUrl: string | null;
    workflowId?: string;
    steps?: Card['workflowSteps'];
    targetRole: 'backlog' | 'ready';
  };
  createdAt: string;
}

export function eventsForBoard(
  board: Board, tasks: BridgeTask[], latestFirst: BridgeEvent[], applied: ReadonlySet<string> = new Set(),
): BridgeEvent[] {
  const events = latestFirst.filter((event) => !applied.has(event.id)).reverse();
  const before: BridgeEvent[] = [];
  const after: BridgeEvent[] = [];
  for (const task of tasks) {
    const { cardId, assignedAgentId: agentId, runId, startedAt } = task;
    const card = board.cards[cardId];
    if (!card || card.completed || !agentId || !runId || !startedAt || task.status === 'ready' ||
        (task.boardId && task.boardId !== board.id)) continue;

    const same = runId === card.currentRunId;
    const waiting = card.agentStatus === 'queued' || board.columns.some((col) => col.role === 'ready' && col.id === card.columnId);
    const missingClaim = !card.currentRunId && ['running', 'review', 'failed', 'stopped', 'needs_decision'].includes(card.agentStatus ?? '');
    if (!waiting && !missingClaim && !(same && card.runSource === 'worker' && ['running', 'needs_decision'].includes(card.agentStatus ?? ''))) continue;
    if (card.runSource === 'manual' && (same || !waiting)) continue;
    const live = events.filter((e) => e.cardId === cardId && e.runId === runId);
    // The event buffer is bounded. Replay only what the authoritative task still
    // proves, never a guessed step or a transition from a different run.
    const base = { cardId, agentId, runId, createdAt: startedAt };
    const prefix = 'snapshot-' + runId;
    const needsClaim = !same || waiting;
    if (!live.some((e) => e.type === 'claimed')) {
      if (needsClaim) {
        before.push({ ...base, id: prefix + '-claim', type: 'claimed', message: 'Khôi phục lượt đã nhận từ hàng đợi.' });
      }
      for (const step of task.steps ?? []) {
        if (step.runId !== runId || !step.updatedAt || step.status === 'pending' ||
            live.some((e) => e.type === 'step' && e.stepId === step.id)) continue;
        const local = card.workflowSteps?.find((item) => item.id === step.id);
        if (!local || (same && local.updatedAt && local.updatedAt >= step.updatedAt)) continue;
        before.push({
          ...base, id: `${prefix}-${step.id}-${step.updatedAt}`, type: 'step', stepId: step.id,
          createdAt: step.updatedAt, stepStatus: step.status, stepNote: step.note, stepEvidence: step.evidence,
          message: `Khôi phục bước ${step.title} · ${step.status}.`,
        });
      }
    }
    const type = { needs_decision: 'decision', review: 'completed', failed: 'failed', stopped: 'stopped' }[task.status] as BridgeEvent['type'] | undefined;
    if (!type || (!needsClaim && card.agentStatus === task.status) || live.some((e) => e.type === type)) continue;
    after.push({
      ...base, id: prefix + '-' + type, type, createdAt: task.finishedAt ?? startedAt,
      branch: task.branch, evidence: task.evidence, summary: task.summary, question: task.decisionQuestion,
      message: task.summary || task.decisionQuestion || 'Khôi phục trạng thái đã lưu trong hàng đợi.',
    });
  }
  return [...before, ...events, ...after];
}
