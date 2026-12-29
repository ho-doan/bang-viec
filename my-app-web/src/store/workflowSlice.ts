import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { WorkflowCapabilities, WorkflowStage, WorkflowTemplate, WorkflowTemplateStep } from '@/types/kanban';
import { DEFAULT_WORKFLOWS } from '@/data/workflows';
import { createId } from '@/lib/storage';

const WORKFLOW_STORAGE_KEY = 'bangviec_workflows_v2';
const LEGACY_WORKFLOW_STORAGE_KEY = 'bangviec_workflows_v1';

export interface WorkflowCache {
  workflows: WorkflowTemplate[];
  revision: number | null;
  projectId: string | null;
  pending: boolean;
}

export interface WorkflowCatalog {
  projectId: string;
  revision: number;
  workflows: WorkflowTemplate[];
  defaults: WorkflowTemplate[];
}

export interface WorkflowSliceState extends WorkflowCache {
  defaults: WorkflowTemplate[];
  syncStatus: 'loading' | 'ready' | 'saving' | 'offline' | 'conflict';
}

const defaultCache: WorkflowCache = {
  workflows: DEFAULT_WORKFLOWS,
  revision: null,
  projectId: null,
  pending: false,
};

export function loadWorkflowState(): WorkflowCache {
  if (typeof window === 'undefined') return defaultCache;
  try {
    const raw = window.localStorage.getItem(WORKFLOW_STORAGE_KEY)
      ?? window.localStorage.getItem(LEGACY_WORKFLOW_STORAGE_KEY);
    if (!raw) return defaultCache;

    const saved = JSON.parse(raw);
    if (Array.isArray(saved) && saved.length > 0) {
      return { workflows: saved, revision: null, projectId: null, pending: true };
    }
    if (saved && Array.isArray(saved.workflows) && saved.workflows.length > 0) {
      return {
        workflows: saved.workflows,
        revision: Number.isSafeInteger(saved.revision) && saved.revision >= 0 ? saved.revision : null,
        projectId: typeof saved.projectId === 'string' ? saved.projectId : null,
        pending: saved.pending === true,
      };
    }
  } catch {
    // Fall back to the built-in templates if browser storage is unavailable.
  }
  return defaultCache;
}

export function saveWorkflowState({ workflows, revision, projectId, pending }: WorkflowCache): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WORKFLOW_STORAGE_KEY, JSON.stringify({ workflows, revision, projectId, pending }));
  } catch {
    // Ignore storage quota errors.
  }
}

const initialState: WorkflowSliceState = {
  ...defaultCache,
  defaults: DEFAULT_WORKFLOWS,
  syncStatus: 'loading',
};

export const workflowSlice = createSlice({
  name: 'workflows',
  initialState,
  reducers: {
    hydrateWorkflows(state, action: PayloadAction<WorkflowCache>) {
      state.workflows = action.payload.workflows;
      state.revision = action.payload.revision;
      state.projectId = action.payload.projectId;
      state.pending = action.payload.pending;
      state.syncStatus = 'loading';
    },

    markWorkflowsPending(state) {
      state.pending = true;
    },

    workflowSyncStatusChanged(state, action: PayloadAction<WorkflowSliceState['syncStatus']>) {
      state.syncStatus = action.payload;
    },

    catalogReceived(
      state,
      action: PayloadAction<{ catalog: WorkflowCatalog; draft?: WorkflowTemplate[] }>
    ) {
      const { catalog, draft } = action.payload;
      state.defaults = catalog.defaults;
      state.workflows = draft ?? catalog.workflows;
      state.revision = catalog.revision;
      state.projectId = catalog.projectId;
      state.pending = draft !== undefined;
      state.syncStatus = draft ? 'saving' : 'ready';
    },

    createWorkflow(
      state,
      action: PayloadAction<{ name: string; description: string; accentColor: string }>
    ) {
      state.workflows.push({
        id: createId('wf'),
        name: action.payload.name.trim() || 'Quy trình mới',
        description: action.payload.description.trim(),
        accentColor: action.payload.accentColor || '#2557D6',
        steps: [
          {
            id: createId('st'),
            title: 'Phân tích yêu cầu',
            stage: 'prep',
            tool: 'claude / codex',
            doneGate: 'Rõ phạm vi và điều kiện hoàn thành',
          },
          {
            id: createId('st'),
            title: 'Thực hiện code',
            stage: 'code',
            tool: 'codex / cursor',
            doneGate: 'Hoàn tất thay đổi theo đúng phạm vi',
          },
          {
            id: createId('st'),
            title: 'Kiểm tra lint / test / build',
            stage: 'check',
            tool: 'tsc / test / build',
            doneGate: 'Tất cả kiểm tra pass không lỗi',
          },
          {
            id: createId('st'),
            title: 'Tạo PR & chuyển chờ duyệt',
            stage: 'ship',
            tool: 'git / gh pr',
            doneGate: 'Có tóm tắt thay đổi và bằng chứng kiểm tra',
          },
        ],
      });
    },

    updateWorkflowMeta(
      state,
      action: PayloadAction<{
        workflowId: string;
        name?: string;
        description?: string;
        accentColor?: string;
        capabilities?: WorkflowCapabilities;
      }>
    ) {
      const wf = state.workflows.find((w) => w.id === action.payload.workflowId);
      if (!wf) return;
      if (typeof action.payload.name === 'string') wf.name = action.payload.name;
      if (typeof action.payload.description === 'string')
        wf.description = action.payload.description;
      if (typeof action.payload.accentColor === 'string')
        wf.accentColor = action.payload.accentColor;
      if (action.payload.capabilities) wf.capabilities = action.payload.capabilities;
    },

    deleteWorkflow(state, action: PayloadAction<string>) {
      if (state.workflows.length <= 1) return;
      state.workflows = state.workflows.filter((w) => w.id !== action.payload);
    },

    addWorkflowStep(
      state,
      action: PayloadAction<{
        workflowId: string;
        title: string;
        stage: WorkflowStage;
        tool: string;
        doneGate: string;
      }>
    ) {
      const wf = state.workflows.find((w) => w.id === action.payload.workflowId);
      if (!wf) return;
      wf.steps.push({
        id: createId('st'),
        title: action.payload.title.trim() || 'Bước mới',
        stage: action.payload.stage,
        tool: action.payload.tool.trim(),
        doneGate: action.payload.doneGate.trim(),
      });
    },

    updateWorkflowStep(
      state,
      action: PayloadAction<{
        workflowId: string;
        stepId: string;
        patch: Partial<Omit<WorkflowTemplateStep, 'id'>>;
      }>
    ) {
      const wf = state.workflows.find((w) => w.id === action.payload.workflowId);
      const step = wf?.steps.find((s) => s.id === action.payload.stepId);
      if (!wf || !step) return;
      Object.assign(step, action.payload.patch);
    },

    removeWorkflowStep(
      state,
      action: PayloadAction<{ workflowId: string; stepId: string }>
    ) {
      const wf = state.workflows.find((w) => w.id === action.payload.workflowId);
      if (!wf || wf.steps.length <= 1) return;
      wf.steps = wf.steps.filter((s) => s.id !== action.payload.stepId);
    },

    moveWorkflowStep(
      state,
      action: PayloadAction<{ workflowId: string; stepId: string; direction: 'prev' | 'next' }>
    ) {
      const wf = state.workflows.find((w) => w.id === action.payload.workflowId);
      if (!wf) return;
      const idx = wf.steps.findIndex((s) => s.id === action.payload.stepId);
      if (idx === -1) return;
      const target = action.payload.direction === 'prev' ? idx - 1 : idx + 1;
      if (target < 0 || target >= wf.steps.length) return;
      const [item] = wf.steps.splice(idx, 1);
      wf.steps.splice(target, 0, item);
    },

    resetDefaultWorkflows(state) {
      state.workflows = state.defaults;
    },
  },
});

export const {
  hydrateWorkflows,
  markWorkflowsPending,
  workflowSyncStatusChanged,
  catalogReceived,
  createWorkflow,
  updateWorkflowMeta,
  deleteWorkflow,
  addWorkflowStep,
  updateWorkflowStep,
  removeWorkflowStep,
  moveWorkflowStep,
  resetDefaultWorkflows,
} = workflowSlice.actions;

export default workflowSlice.reducer;
