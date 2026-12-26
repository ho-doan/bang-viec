import {
  configureStore,
  createListenerMiddleware,
  isAnyOf,
} from '@reduxjs/toolkit';
import { saveTheme } from '@/lib/storage';
import workspaceReducer, { hydrateWorkspace } from './workspaceSlice';
import workspaceSyncReducer, {
  loadWorkspaceCache,
  retryWorkspaceSync,
  saveWorkspaceCache,
  saveWorkspaceDraft,
  startWorkspaceSync,
  syncWorkspace,
  useServerWorkspace,
  workspaceChanged,
  workspaceVersionChanged,
} from './workspaceSync';
import agentReducer, {
  assignAgentToCard,
  moveAgentInQueue,
  releaseAgentAndRequeue,
  saveAgentState,
  setAutoDispatch,
  toggleAgentComplexityLevel,
  toggleAgentPaused,
  toggleAgentPreferredLabel,
  updateAgentCommand,
} from './agentSlice';
import workflowReducer, {
  addWorkflowStep,
  createWorkflow,
  deleteWorkflow,
  moveWorkflowStep,
  markWorkflowsPending,
  hydrateWorkflows,
  removeWorkflowStep,
  resetDefaultWorkflows,
  saveWorkflowState,
  updateWorkflowMeta,
  updateWorkflowStep,
} from './workflowSlice';
import { retryWorkflowSync, syncWorkflowCatalog, useServerWorkflows } from './workflowSync';
import uiReducer, { setTheme, toggleTheme } from './uiSlice';
import memoryReducer from './memorySlice';
import overviewReducer from './overviewSlice';

const persistenceMiddleware = createListenerMiddleware();

const workspaceSyncRequested = isAnyOf(startWorkspaceSync, saveWorkspaceDraft, retryWorkspaceSync, useServerWorkspace);
let workspaceSync = Promise.resolve();

persistenceMiddleware.startListening({
  predicate: (action, current, previous) => workspaceSyncRequested(action) || (
    (previous as RootState).workspace.hydrated
    && !hydrateWorkspace.match(action)
    && workspaceChanged((previous as RootState).workspace, (current as RootState).workspace)
  ),
  effect: (action, listenerApi) => {
    const getState = () => listenerApi.getState() as RootState;
    if (startWorkspaceSync.match(action)) {
      if (getState().workspace.hydrated) return;
      const { workspace, ...version } = loadWorkspaceCache();
      listenerApi.dispatch(hydrateWorkspace(workspace));
      listenerApi.dispatch(workspaceVersionChanged(version));
    }
    const mode = useServerWorkspace.match(action) ? 'replace'
      : startWorkspaceSync.match(action) || retryWorkspaceSync.match(action) ? 'load' : 'save';
    if (mode === 'save') {
      listenerApi.dispatch(workspaceVersionChanged({ dirty: true }));
      saveWorkspaceCache(getState());
    }
    workspaceSync = workspaceSync.then(() => syncWorkspace(getState, listenerApi.dispatch, mode));
  },
});

persistenceMiddleware.startListening({
  matcher: isAnyOf(
    setAutoDispatch,
    assignAgentToCard,
    releaseAgentAndRequeue,
    toggleAgentPaused,
    moveAgentInQueue,
    updateAgentCommand,
    toggleAgentPreferredLabel,
    toggleAgentComplexityLevel
  ),
  effect: (_action, listenerApi) => {
    const state = listenerApi.getState() as RootState;
    saveAgentState(state.agents);
  },
});

const changesWorkflow = isAnyOf(
  createWorkflow,
  updateWorkflowMeta,
  deleteWorkflow,
  addWorkflowStep,
  updateWorkflowStep,
  removeWorkflowStep,
  moveWorkflowStep,
  resetDefaultWorkflows
);
let workflowSync = Promise.resolve();

persistenceMiddleware.startListening({
  matcher: isAnyOf(changesWorkflow, hydrateWorkflows, retryWorkflowSync, useServerWorkflows),
  effect: (action, listenerApi) => {
    const getState = () => (listenerApi.getState() as RootState).workflows;
    const isEdit = changesWorkflow(action);
    if (isEdit) {
      if (getState().workflows === (listenerApi.getOriginalState() as RootState).workflows.workflows) return;
      listenerApi.dispatch(markWorkflowsPending());
      saveWorkflowState(getState());
    }
    const mode = useServerWorkflows.match(action) ? 'replace' : isEdit ? 'save' : 'load';
    workflowSync = workflowSync.then(() => syncWorkflowCatalog(getState, listenerApi.dispatch, mode));
  },
});

persistenceMiddleware.startListening({
  matcher: isAnyOf(setTheme, toggleTheme),
  effect: (_action, listenerApi) => {
    const state = listenerApi.getState() as RootState;
    saveTheme(state.ui.theme);
  },
});

export const store = configureStore({
  reducer: {
    workspace: workspaceReducer,
    workspaceSync: workspaceSyncReducer,
    agents: agentReducer,
    workflows: workflowReducer,
    ui: uiReducer,
    memory: memoryReducer,
    overview: overviewReducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware().prepend(persistenceMiddleware.middleware),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
