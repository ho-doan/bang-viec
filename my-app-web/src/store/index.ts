import {
  configureStore,
  createListenerMiddleware,
  isAnyOf,
} from '@reduxjs/toolkit';
import { saveTheme } from '@/lib/storage';
import workspaceReducer, { hydrateWorkspace, rememberBridgeEvents } from './workspaceSlice';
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
  agentSettingsSyncChanged,
  assignAgentToCard,
  getAgentSettings,
  hydrateAgents,
  moveAgentInQueue,
  releaseAgentAndRequeue,
  saveAgentState,
  setAutoDispatch,
  toggleAgentComplexityLevel,
  toggleAgentPaused,
  toggleAgentPreferredLabel,
  updateAgentCommand,
  updateAgentCliMode,
} from './agentSlice';
import { retryAgentSettings, sameAgentSettings, syncAgentSettings, useServerAgentSettings } from './agentSettingsSync';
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

export function pendingWorkspaceWrites() {
  return workspaceSync;
}

persistenceMiddleware.startListening({
  predicate: (action, current, previous) => workspaceSyncRequested(action) || (
    (previous as RootState).workspace.hydrated
    && !(current as RootState).workspaceSync.bridgeBatch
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
      const { dirty, bridgeDraftIds } = getState().workspaceSync;
      const projection = rememberBridgeEvents.match(action) && (!dirty || bridgeDraftIds !== null)
        ? [...new Set([...(bridgeDraftIds ?? []), ...action.payload])]
        : null;
      listenerApi.dispatch(workspaceVersionChanged({ dirty: true, bridgeDraftIds: projection }));
      saveWorkspaceCache(getState());
    }
    workspaceSync = workspaceSync.then(() => syncWorkspace(getState, listenerApi.dispatch, mode));
  },
});

const agentSettingsChanged = isAnyOf(
  setAutoDispatch, releaseAgentAndRequeue, toggleAgentPaused, moveAgentInQueue,
  updateAgentCommand, updateAgentCliMode, toggleAgentPreferredLabel, toggleAgentComplexityLevel
);
let agentSettingsSync = Promise.resolve();

persistenceMiddleware.startListening({
  matcher: isAnyOf(agentSettingsChanged, assignAgentToCard, hydrateAgents, retryAgentSettings, useServerAgentSettings),
  effect: (action, listenerApi) => {
    const getState = () => (listenerApi.getState() as RootState).agents;
    let mode: 'save' | 'load' | 'replace' = 'load';
    if (assignAgentToCard.match(action)) {
      saveAgentState(getState());
      return;
    }
    if (agentSettingsChanged(action)) {
      const before = (listenerApi.getOriginalState() as RootState).agents;
      if (sameAgentSettings(getAgentSettings(before), getAgentSettings(getState()))) {
        saveAgentState(getState());
        return;
      }
      listenerApi.dispatch(agentSettingsSyncChanged({ dirty: true }));
      saveAgentState(getState());
      mode = 'save';
    } else if (useServerAgentSettings.match(action)) {
      mode = 'replace';
    }
    agentSettingsSync = agentSettingsSync.then(() => syncAgentSettings(getState, listenerApi.dispatch, mode));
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
