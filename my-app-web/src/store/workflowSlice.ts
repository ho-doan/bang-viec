import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { WorkflowStage, WorkflowTemplate, WorkflowTemplateStep } from '@/types/kanban';
import { DEFAULT_WORKFLOWS } from '@/data/workflows';
import { createId } from '@/lib/storage';

const WORKFLOW_STORAGE_KEY = 'bangviec_workflows_v1';

export interface WorkflowSliceState {
  workflows: WorkflowTemplate[];
}

export function loadWorkflowState(): WorkflowTemplate[] {
  if (typeof window === 'undefined') return DEFAULT_WORKFLOWS;
  try {
    const raw = window.localStorage.getItem(WORKFLOW_STORAGE_KEY);
    if (!raw) return DEFAULT_WORKFLOWS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_WORKFLOWS;
    return parsed as WorkflowTemplate[];
  } catch {
    return DEFAULT_WORKFLOWS;
  }
}

export function saveWorkflowState(workflows: WorkflowTemplate[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WORKFLOW_STORAGE_KEY, JSON.stringify(workflows));
  } catch {
    // Ignore storage quota errors
  }
}

const initialState: WorkflowSliceState = {
  workflows: DEFAULT_WORKFLOWS,
};

export const workflowSlice = createSlice({
  name: 'workflows',
  initialState,
  reducers: {
    hydrateWorkflows(state, action: PayloadAction<WorkflowTemplate[]>) {
      if (action.payload.length > 0) {
        state.workflows = action.payload;
      }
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
      }>
    ) {
      const wf = state.workflows.find((w) => w.id === action.payload.workflowId);
      if (!wf) return;
      if (typeof action.payload.name === 'string') wf.name = action.payload.name;
      if (typeof action.payload.description === 'string')
        wf.description = action.payload.description;
      if (typeof action.payload.accentColor === 'string')
        wf.accentColor = action.payload.accentColor;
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
      state.workflows = DEFAULT_WORKFLOWS;
    },
  },
});

export const {
  hydrateWorkflows,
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
