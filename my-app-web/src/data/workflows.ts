import type { CardWorkflowStep, WorkflowTemplate } from '@/types/kanban';

import templates from '../../../my-flow-server/app-server/src/workflows/defaults.json';

export const DEFAULT_WORKFLOWS = templates as WorkflowTemplate[];

// Apply safe steps to new cards even if the catalog predates reviews and spikes.
export function workflowForNewCard(id: string, workflows = DEFAULT_WORKFLOWS) {
  const configured = getWorkflowById(workflows, id);
  if (configured || (id !== 'wf_code_review' && id !== 'wf_spike')) return configured;
  return getWorkflowById(DEFAULT_WORKFLOWS, id);
}

export function instantiateWorkflowSteps(
  template: WorkflowTemplate,
  initialStatus: CardWorkflowStep['status'] = 'pending'
): CardWorkflowStep[] {
  return template.steps.map((s) => ({
    id: s.id,
    title: s.title,
    stage: s.stage,
    tool: s.tool,
    doneGate: s.doneGate,
    status: initialStatus,
    note: '',
    updatedBy: null,
    updatedAt: null,
  }));
}

export function getWorkflowById(
  workflows: WorkflowTemplate[],
  workflowId?: string | null
): WorkflowTemplate | undefined {
  if (!workflowId) return undefined;
  return workflows.find((w) => w.id === workflowId);
}

export function inferWorkflowIdFromCard(labelNames: string[], title: string): string {
  const hay = `${labelNames.join(' ')} ${title}`.toLowerCase();
  const words = hay.split(/[^\p{L}\p{N}]+/u);
  if (words.includes('spike') || hay.includes('thử nghiệm khả thi')) return 'wf_spike';
  if (words.some((word, i) => word === 'code' && words[i + 1] === 'review') ||
      /rà soát (?:mã|thay đổi)/.test(hay)) return 'wf_code_review';
  if (hay.includes('hotfix') || hay.includes('khẩn cấp') || hay.includes('production')) {
    return 'wf_hotfix';
  }
  if (
    hay.includes('bug') ||
    hay.includes('lỗi') ||
    hay.includes('fix') ||
    hay.includes('sửa')
  ) {
    return 'wf_bugfix';
  }
  if (hay.includes('refactor') || hay.includes('tối ưu') || hay.includes('hiệu năng')) {
    return 'wf_refactor';
  }
  return 'wf_feature';
}
