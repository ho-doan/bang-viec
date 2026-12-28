import { AGENT_STATUS_META, type Card } from '@/types/kanban';
import type { BridgeTask } from './workflowReview';

export function buildRunBrief(card: Card, boardId: string, task?: BridgeTask, agentName?: string) {
  const current = task?.cardId === card.id && (!task.boardId || task.boardId === boardId) ? task : undefined;
  const waiting = current ? current.status === 'ready' : card.agentStatus === 'queued';
  const run = !waiting && !current?.recoveryPending && current?.runId ? current : undefined;
  const status = waiting ? 'Sẵn sàng · đang chờ worker'
    : run?.preparingApproach && run.status === 'review' ? 'Chờ duyệt approach'
    : run?.preparingApproach && run.status === 'running' ? 'Đang soạn approach'
    : card.completed ? 'Hoàn thành'
    : AGENT_STATUS_META[(run?.status as Card['agentStatus']) || card.agentStatus || 'idle']?.label || 'Chờ xác nhận';
  const step = run?.steps?.find(({ id }) => id === run.currentStepId) ??
    run?.steps?.find((item) => item.status === 'running' && item.runId === run.runId);
  return [
    card.ticketKey ? `[${card.ticketKey}] ${card.title}` : card.title,
    `Thẻ: ${card.id}`,
    `Trạng thái: ${status}`,
    run?.assignedAgentId && `Agent: ${agentName ?? run.assignedAgentId}`,
    run?.runId && `Lượt chạy: ${run.runId}`,
    step && `Bước hiện tại: ${step.title}`,
    run?.branch && `Nhánh: ${run.branch}`,
    run?.runId && /^[a-zA-Z0-9_-]+$/.test(run.runId) && `bang-viec-cli trace ${run.runId}`,
  ].filter(Boolean).join('\n');
}
