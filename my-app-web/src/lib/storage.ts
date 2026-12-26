import type { Card, ColumnRole, WorkspaceState } from '@/types/kanban';
import { createSeedWorkspace } from '@/data/seed';
import {
  DEFAULT_WORKFLOWS,
  inferWorkflowIdFromCard,
  instantiateWorkflowSteps,
} from '@/data/workflows';
import { inferComplexityFromCard } from '@/lib/complexity';
import {
  buildTaskBranch,
  createEmptyEvidence,
  DEFAULT_TASK_GUARDRAILS,
  DEFAULT_TASK_PERMISSIONS,
} from '@/lib/taskMeta';

const STORAGE_KEY = 'bangviec_workspace_v2';
const THEME_KEY = 'bangviec_theme_v1';

export function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function inferColumnRole(title: string): ColumnRole {
  const lower = title.toLowerCase();
  if (lower.includes('ready') || lower.includes('sẵn sàng')) return 'ready';
  if (lower.includes('đang chạy') || lower.includes('đang thực hiện') || lower.includes('in progress')) return 'running';
  if (lower.includes('duyệt') || lower.includes('review')) return 'review';
  if (lower.includes('hoàn thành') || lower.includes('done')) return 'done';
  if (lower.includes('backlog') || lower.includes('ý tưởng') || lower.includes('kế hoạch') || lower.includes('cần thực hiện')) return 'backlog';
  return 'custom';
}

function normalizeWorkspace(state: WorkspaceState): WorkspaceState {
  return {
    ...state,
    boards: state.boards.map((b) => {
      const labelMap = new Map(b.labels.map((l) => [l.id, l.name]));
      const cards: Record<string, Card> = {};
      for (const [id, c] of Object.entries(b.cards)) {
        const names = c.labelIds
          .map((lid) => labelMap.get(lid))
          .filter((n): n is string => Boolean(n));
        const complexity = c.complexity ?? inferComplexityFromCard(c.priority, names, c.title);
        const taskBranch =
          c.taskBranch ?? buildTaskBranch(c.ticketKey, c.title, c.id);
        const sharedDefaults: Partial<Card> = {
          complexity,
          repoUrl: c.repoUrl ?? 'github.com/team/bangviec',
          baseBranch: c.baseBranch ?? 'main',
          taskBranch,
          acceptanceCriteria: c.acceptanceCriteria ?? '',
          guardrails: { ...DEFAULT_TASK_GUARDRAILS, ...(c.guardrails ?? {}) },
          permissions: { ...DEFAULT_TASK_PERMISSIONS, ...(c.permissions ?? {}) },
          evidence: { ...createEmptyEvidence(), ...(c.evidence ?? {}) },
          revisionCount: c.revisionCount ?? 0,
        };
        if (!c.workflowSteps || c.workflowSteps.length === 0) {
          const wfId = c.workflowId || inferWorkflowIdFromCard(names, c.title);
          const wf = DEFAULT_WORKFLOWS.find((w) => w.id === wfId) || DEFAULT_WORKFLOWS[0];
          cards[id] = {
            ...c,
            ...sharedDefaults,
            workflowId: wf.id,
            workflowSteps: instantiateWorkflowSteps(wf, c.completed ? 'done' : 'pending'),
          };
        } else {
          cards[id] = { ...c, ...sharedDefaults };
        }
      }
      return {
        ...b,
        columns: b.columns.map((c) => ({
          ...c,
          role: c.role ?? inferColumnRole(c.title),
        })),
        cards,
      };
    }),
  };
}

export function loadWorkspace(): WorkspaceState {
  if (typeof window === 'undefined') {
    return createSeedWorkspace();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createSeedWorkspace();
      saveWorkspace(seed);
      return seed;
    }
    const parsed = JSON.parse(raw) as WorkspaceState;
    if (!parsed || !Array.isArray(parsed.boards) || parsed.boards.length === 0) {
      const seed = createSeedWorkspace();
      saveWorkspace(seed);
      return seed;
    }
    return normalizeWorkspace(parsed);
  } catch {
    return createSeedWorkspace();
  }
}

export function saveWorkspace(state: WorkspaceState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function saveTheme(theme: 'light' | 'dark'): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_KEY, theme);
    document.documentElement.classList.toggle('dark', theme === 'dark');
  } catch {
    // Ignore
  }
}

export function exportWorkspaceJSON(state: WorkspaceState): void {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `bangviec-sao-luu-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function validateImportedWorkspace(data: unknown): WorkspaceState | null {
  if (!data || typeof data !== 'object') return null;
  const candidate = data as Partial<WorkspaceState>;
  if (!Array.isArray(candidate.boards) || candidate.boards.length === 0) return null;
  if (!Array.isArray(candidate.members)) return null;
  const validBoards = candidate.boards.every(
    (b) =>
      b &&
      typeof b.id === 'string' &&
      typeof b.title === 'string' &&
      Array.isArray(b.columns) &&
      b.cards &&
      typeof b.cards === 'object'
  );
  if (!validBoards) return null;
  return normalizeWorkspace({
    version: 2,
    activeBoardId:
      typeof candidate.activeBoardId === 'string' &&
      candidate.boards.some((b) => b.id === candidate.activeBoardId)
        ? candidate.activeBoardId
        : candidate.boards[0].id,
    boards: candidate.boards,
    members: candidate.members,
  });
}
