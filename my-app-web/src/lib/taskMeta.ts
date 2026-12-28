import type {
  Card,
  TaskEvidence,
  TaskGuardrails,
  TaskPermissions,
} from '@/types/kanban';

type CheckoutFields = Pick<Card, 'source' | 'repoUrl' | 'baseBranch'>;

export function requiresCheckoutTarget({ source, repoUrl }: CheckoutFields): boolean {
  return source === 'jira' || Boolean(repoUrl?.trim());
}

export function checkoutReadinessIssue(card: CheckoutFields): string | null {
  if (!requiresCheckoutTarget(card)) return null;
  const missing = [!card.repoUrl?.trim() && 'repository', !card.baseBranch?.trim() && 'nhánh gốc'].filter(Boolean);
  return missing.length ? `Thiếu ${missing.join(' và ')}. Điền trong chi tiết thẻ trước khi giao Agent CLI.` : null;
}

export const DEFAULT_TASK_GUARDRAILS: TaskGuardrails = {
  timeoutMinutes: 30,
  maxCostUsd: 2,
  maxRetries: 2,
  retryCount: 0,
};

export const DEFAULT_TASK_PERMISSIONS: TaskPermissions = {
  autoEdit: true,
  autoRunTest: true,
  askBeforeDelete: true,
  askBeforePush: true,
  askBeforeDeploy: true,
};

export function createEmptyEvidence(): TaskEvidence {
  return {
    prUrl: '',
    diffSummary: '',
    testLog: '',
  };
}

export function createRunId(): string {
  return `run_${Date.now().toString(36).slice(-5)}_${Math.random().toString(36).slice(2, 5)}`;
}

export function slugifyBranchSegment(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

export function buildTaskBranch(
  ticketKey: string | null | undefined,
  title: string,
  cardId: string
): string {
  const prefix = ticketKey ? slugifyBranchSegment(ticketKey) : '';
  const slug = slugifyBranchSegment(title) || slugifyBranchSegment(cardId) || 'task';
  if (prefix) return `task/${prefix}-${slug}`.slice(0, 48);
  return `task/${slug}-${cardId.slice(-4)}`.slice(0, 48);
}

export function findBranchCollisions(
  cards: Record<string, Card>,
  targetCardId: string,
  branch: string | null | undefined
): Card[] {
  const clean = (branch || '').trim().toLowerCase();
  if (!clean) return [];
  return Object.values(cards).filter(
    (c) =>
      c.id !== targetCardId &&
      !c.completed &&
      (c.taskBranch || '').trim().toLowerCase() === clean
  );
}

export function formatPermissionSummary(permissions?: TaskPermissions): {
  autoList: string[];
  askList: string[];
} {
  const p = { ...DEFAULT_TASK_PERMISSIONS, ...(permissions || {}) };
  const autoList: string[] = [];
  const askList: string[] = [];

  if (p.autoEdit) autoList.push('sửa code trên nhánh riêng');
  else askList.push('sửa file mã nguồn');

  if (p.autoRunTest) autoList.push('chạy lint/test/build');
  else askList.push('chạy lệnh kiểm tra');

  if (p.askBeforeDelete) askList.push('xoá file');
  else autoList.push('xoá file');

  if (p.askBeforePush) askList.push('git push');
  else autoList.push('git push');

  if (p.askBeforeDeploy) askList.push('deploy');
  else autoList.push('deploy');

  return { autoList, askList };
}
