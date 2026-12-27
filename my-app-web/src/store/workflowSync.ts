import { createAction } from '@reduxjs/toolkit';
import type { WorkflowTemplate } from '@/types/kanban';
import {
  catalogReceived,
  saveWorkflowState,
  workflowSyncStatusChanged,
} from './workflowSlice';
import type { WorkflowCatalog, WorkflowSliceState } from './workflowSlice';

export const retryWorkflowSync = createAction('workflows/retrySync');
export const useServerWorkflows = createAction('workflows/useServerCatalog');

const endpoint = '/api/workflows';
// The v1 browser cache only shipped these four templates.
const originalDefaultIds = new Set(['wf_feature', 'wf_bugfix', 'wf_refactor', 'wf_hotfix']);

class WorkflowConflict extends Error {}

function sameWorkflows(a: WorkflowTemplate[], b: WorkflowTemplate[]) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function importLegacy(cached: WorkflowTemplate[], catalog: WorkflowCatalog) {
  const known = new Set(cached.map(({ id }) => id));
  if (catalog.revision === 0) {
    // Keep local edits and deletions of the original templates, and install the new BE templates.
    return [...cached, ...catalog.workflows.filter(({ id }) => !known.has(id) && !originalDefaultIds.has(id))];
  }
  const serverIds = new Set(catalog.workflows.map(({ id }) => id));
  const templateIds = new Set(catalog.defaults.map(({ id }) => id));
  return [...catalog.workflows, ...cached.filter(({ id }) => !serverIds.has(id) && !templateIds.has(id))];
}

async function requestCatalog(init?: RequestInit): Promise<WorkflowCatalog> {
  const response = await fetch(endpoint, { cache: 'no-store', ...init });
  if (response.status === 409) throw new WorkflowConflict();
  if (!response.ok) throw new Error(`Workflow API returned HTTP ${response.status}`);
  return response.json() as Promise<WorkflowCatalog>;
}

export type WorkflowSyncAction =
  | ReturnType<typeof catalogReceived>
  | ReturnType<typeof workflowSyncStatusChanged>;

export async function syncWorkflowCatalog(
  getState: () => WorkflowSliceState,
  dispatch: (action: WorkflowSyncAction) => unknown,
  mode: 'load' | 'save' | 'replace'
): Promise<void> {
  if (mode === 'save' && (!getState().pending || getState().syncStatus === 'conflict')) return;
  dispatch(workflowSyncStatusChanged('saving'));

  try {
    if (mode !== 'save' || getState().revision === null) {
      const beforeRequest = getState().workflows;
      const catalog = await requestCatalog();
      const state = getState();
      if (mode === 'replace' && state.workflows !== beforeRequest) throw new WorkflowConflict();
      let draft: WorkflowTemplate[] | undefined;
      if (mode !== 'replace' && state.pending) {
        if (state.projectId && state.projectId !== catalog.projectId) throw new WorkflowConflict();
        if (state.revision === null) {
          draft = importLegacy(state.workflows, catalog);
        } else if (state.revision === catalog.revision) {
          draft = state.workflows;
        } else if (!sameWorkflows(state.workflows, catalog.workflows)) {
          throw new WorkflowConflict();
        }
      }
      if (draft && sameWorkflows(draft, catalog.workflows)) draft = undefined;
      dispatch(catalogReceived({ catalog, draft }));
      saveWorkflowState(getState());
    }

    while (getState().pending) {
      const { revision, projectId, workflows } = getState();
      const catalog = await requestCatalog({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, revision, workflows }),
      });
      const pending = getState().workflows;
      dispatch(catalogReceived({ catalog, draft: pending !== workflows ? pending : undefined }));
      saveWorkflowState(getState());
    }
  } catch (error) {
    dispatch(workflowSyncStatusChanged(error instanceof WorkflowConflict ? 'conflict' : 'offline'));
  }
}
