import {
  configureStore,
  createListenerMiddleware,
  isAnyOf,
} from '@reduxjs/toolkit';
import { saveTheme, saveWorkspace } from '@/lib/storage';
import workspaceReducer, {
  addCard,
  addCardAgentLog,
  addChecklistItem,
  addCardWorkflowStep,
  addColumn,
  addComment,
  applyWorkflowToCard,
  createBoard,
  createLabel,
  deleteBoard,
  deleteCard,
  deleteColumn,
  deleteComment,
  duplicateCard,
  editBoard,
  importJiraTickets,
  moveCard,
  moveColumn,
  redo,
  removeCardWorkflowStep,
  removeChecklistItem,
  renameColumn,
  selectBoard,
  sortColumn,
  toggleCardComplete,
  toggleChecklistItem,
  toggleStarBoard,
  undo,
  updateCard,
  updateCardWorkflowStep,
  updateColumnWip,
} from './workspaceSlice';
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

const persistenceMiddleware = createListenerMiddleware();

persistenceMiddleware.startListening({
  matcher: isAnyOf(
    undo,
    redo,
    selectBoard,
    createBoard,
    editBoard,
    toggleStarBoard,
    deleteBoard,
    addColumn,
    renameColumn,
    updateColumnWip,
    sortColumn,
    deleteColumn,
    moveColumn,
    addCard,
    importJiraTickets,
    updateCard,
    addCardAgentLog,
    toggleCardComplete,
    moveCard,
    duplicateCard,
    deleteCard,
    createLabel,
    addChecklistItem,
    toggleChecklistItem,
    removeChecklistItem,
    addComment,
    deleteComment,
    applyWorkflowToCard,
    updateCardWorkflowStep,
    addCardWorkflowStep,
    removeCardWorkflowStep
  ),
  effect: (_action, listenerApi) => {
    const state = listenerApi.getState() as RootState;
    if (!state.workspace.hydrated) return;
    saveWorkspace({
      version: state.workspace.version,
      activeBoardId: state.workspace.activeBoardId,
      boards: state.workspace.boards,
      members: state.workspace.members,
    });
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
    agents: agentReducer,
    workflows: workflowReducer,
    ui: uiReducer,
    memory: memoryReducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware().prepend(persistenceMiddleware.middleware),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
