import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { AppNotification, FilterState, Priority, ViewMode } from '@/types/kanban';

export const EMPTY_FILTERS: FilterState = {
  query: '',
  priorities: [],
  labelIds: [],
  assigneeIds: [],
  dueFilter: 'all',
};

export interface UiState {
  sidebarOpen: boolean;
  theme: 'light' | 'dark';
  viewMode: ViewMode;
  filters: FilterState;
  activeCardId: string | null;
  boardModal: 'create' | 'edit' | null;
  jiraModalOpen: boolean;
  confirmDeleteBoardId: string | null;
  toast: string | null;
  notifications: AppNotification[];
}

const initialState: UiState = {
  sidebarOpen: true,
  theme: 'light',
  viewMode: 'overview',
  filters: EMPTY_FILTERS,
  activeCardId: null,
  boardModal: null,
  jiraModalOpen: false,
  confirmDeleteBoardId: null,
  toast: null,
  notifications: [],
};

export const uiSlice = createSlice({
  name: 'ui',
  initialState,
  reducers: {
    setSidebarOpen(state, action: PayloadAction<boolean>) {
      state.sidebarOpen = action.payload;
    },
    toggleSidebar(state) {
      state.sidebarOpen = !state.sidebarOpen;
    },
    setTheme(state, action: PayloadAction<'light' | 'dark'>) {
      state.theme = action.payload;
    },
    toggleTheme(state) {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
    },
    setViewMode(state, action: PayloadAction<ViewMode>) {
      state.viewMode = action.payload;
    },
    setSearchQuery(state, action: PayloadAction<string>) {
      state.filters.query = action.payload;
    },
    setDueFilter(state, action: PayloadAction<FilterState['dueFilter']>) {
      state.filters.dueFilter = action.payload;
    },
    togglePriorityFilter(state, action: PayloadAction<Priority>) {
      const p = action.payload;
      const idx = state.filters.priorities.indexOf(p);
      if (idx === -1) state.filters.priorities.push(p);
      else state.filters.priorities.splice(idx, 1);
    },
    toggleLabelFilter(state, action: PayloadAction<string>) {
      const id = action.payload;
      const idx = state.filters.labelIds.indexOf(id);
      if (idx === -1) state.filters.labelIds.push(id);
      else state.filters.labelIds.splice(idx, 1);
    },
    toggleAssigneeFilter(state, action: PayloadAction<string>) {
      const id = action.payload;
      const idx = state.filters.assigneeIds.indexOf(id);
      if (idx === -1) state.filters.assigneeIds.push(id);
      else state.filters.assigneeIds.splice(idx, 1);
    },
    resetFilters(state) {
      state.filters = {
        query: '',
        priorities: [],
        labelIds: [],
        assigneeIds: [],
        dueFilter: 'all',
      };
    },
    setActiveCardId(state, action: PayloadAction<string | null>) {
      state.activeCardId = action.payload;
    },
    setBoardModal(state, action: PayloadAction<'create' | 'edit' | null>) {
      state.boardModal = action.payload;
    },
    setJiraModalOpen(state, action: PayloadAction<boolean>) {
      state.jiraModalOpen = action.payload;
    },
    setConfirmDeleteBoardId(state, action: PayloadAction<string | null>) {
      state.confirmDeleteBoardId = action.payload;
    },
    setToast(state, action: PayloadAction<string | null>) {
      state.toast = action.payload;
    },
    addNotification(state, action: PayloadAction<AppNotification>) {
      const exists = state.notifications.some(
        (n) =>
          n.cardId === action.payload.cardId &&
          n.kind === action.payload.kind &&
          n.message === action.payload.message &&
          !n.read
      );
      if (exists) return;
      state.notifications.unshift(action.payload);
      state.notifications = state.notifications.slice(0, 40);
    },
    hydrateNotifications(state, action: PayloadAction<AppNotification[]>) {
      state.notifications = action.payload.slice(0, 40);
    },
    markNotificationRead(state, action: PayloadAction<string>) {
      const found = state.notifications.find((n) => n.id === action.payload);
      if (found) found.read = true;
    },
    markAllNotificationsRead(state) {
      for (const n of state.notifications) {
        n.read = true;
      }
    },
    clearNotifications(state) {
      state.notifications = [];
    },
  },
});

export const {
  setSidebarOpen,
  toggleSidebar,
  setTheme,
  toggleTheme,
  setViewMode,
  setSearchQuery,
  setDueFilter,
  togglePriorityFilter,
  toggleLabelFilter,
  toggleAssigneeFilter,
  resetFilters,
  setActiveCardId,
  setBoardModal,
  setJiraModalOpen,
  setConfirmDeleteBoardId,
  setToast,
  addNotification,
  hydrateNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  clearNotifications,
} = uiSlice.actions;

export default uiSlice.reducer;
