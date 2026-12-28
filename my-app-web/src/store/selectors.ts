import { createSelector } from '@reduxjs/toolkit';
import { getDueStatus, isDueWithinDays } from '@/lib/date';
import { checkoutReadinessIssue } from '@/lib/taskMeta';
import { isConfirmedWorkerRun, isManualAssignment } from '@/lib/workflowReview';
import type { Board, TaskMemory } from '@/types/kanban';
import type { RootState } from './index';

export const selectBoards = (state: RootState) => state.workspace.boards;
export const selectActiveBoardId = (state: RootState) => state.workspace.activeBoardId;
export const selectMembers = (state: RootState) => state.workspace.members;
export const selectCanUndo = (state: RootState) => state.workspace.past.length > 0;
export const selectCanRedo = (state: RootState) => state.workspace.future.length > 0;

export const selectAgents = (state: RootState) => state.agents.agents;
export const selectAgentQueueOrder = (state: RootState) => state.agents.queueOrder;
export const selectAutoDispatch = (state: RootState) => state.agents.autoDispatch;
export const selectWorkflows = (state: RootState) => state.workflows.workflows;
export const selectWorkflowSyncStatus = (state: RootState) => state.workflows.syncStatus;

export const selectFilters = (state: RootState) => state.ui.filters;
export const selectActiveCardId = (state: RootState) => state.ui.activeCardId;
export const selectConfirmDeleteBoardId = (state: RootState) =>
  state.ui.confirmDeleteBoardId;
export const selectNotifications = (state: RootState) => state.ui.notifications;
export const selectUnreadNotificationCount = createSelector(
  [selectNotifications],
  (items) => items.filter((n) => !n.read).length
);

export const selectActiveBoard = createSelector(
  [selectBoards, selectActiveBoardId],
  (boards, activeBoardId) =>
    boards.find((b) => b.id === activeBoardId) || boards[0]
);

export const selectHasActiveFilters = createSelector([selectFilters], (filters) =>
  Boolean(
    filters.query.trim() ||
      filters.priorities.length > 0 ||
      filters.labelIds.length > 0 ||
      filters.assigneeIds.length > 0 ||
      filters.dueFilter !== 'all'
  )
);

export const selectActiveFilterCount = createSelector(
  [selectFilters],
  (filters) =>
    filters.priorities.length +
    filters.labelIds.length +
    filters.assigneeIds.length +
    (filters.dueFilter !== 'all' ? 1 : 0)
);

export const selectVisibleCardIds = createSelector(
  [selectActiveBoard, selectFilters],
  (board, filters) => {
    const q = filters.query.trim().toLowerCase();
    const ids = new Set<string>();
    for (const card of Object.values(board.cards)) {
      if (q) {
        const hit =
          card.title.toLowerCase().includes(q) ||
          card.description.toLowerCase().includes(q) ||
          (card.ticketKey && card.ticketKey.toLowerCase().includes(q));
        if (!hit) continue;
      }
      if (filters.priorities.length > 0 && !filters.priorities.includes(card.priority)) {
        continue;
      }
      if (
        filters.labelIds.length > 0 &&
        !filters.labelIds.some((lid) => card.labelIds.includes(lid))
      ) {
        continue;
      }
      if (
        filters.assigneeIds.length > 0 &&
        !filters.assigneeIds.some((mid) => card.assigneeIds.includes(mid))
      ) {
        continue;
      }
      if (filters.dueFilter !== 'all') {
        const ds = getDueStatus(card.dueDate, card.completed);
        if (filters.dueFilter === 'overdue' && ds !== 'overdue') continue;
        if (filters.dueFilter === 'today' && ds !== 'today') continue;
        if (
          filters.dueFilter === 'week' &&
          (card.completed || !isDueWithinDays(card.dueDate, 7))
        ) {
          continue;
        }
        if (filters.dueFilter === 'completed' && !card.completed) continue;
      }
      ids.add(card.id);
    }
    return ids;
  }
);

export const selectRunningTasks = createSelector(
  [selectActiveBoard, (state: RootState) => state.agents.bridgeTasks],
  (board, tasks) => (tasks ?? []).flatMap((task) => {
    const card = board.cards[task.cardId];
    return card && isConfirmedWorkerRun(card, board.id, task) ? [card] : [];
  })
);

export const selectReadyTasks = createSelector([selectActiveBoard], (board) => {
  const readyCol = board.columns.find((c) => c.role === 'ready');
  if (!readyCol) return [];
  return readyCol.cardIds
    .map((id) => board.cards[id])
    .filter(
      (c): c is NonNullable<typeof c> =>
        Boolean(
          c &&
            !c.completed &&
            !checkoutReadinessIssue(c) &&
            c.agentStatus !== 'assigned' &&
            c.agentStatus !== 'running' &&
            c.agentStatus !== 'needs_decision' &&
            c.agentStatus !== 'failed' &&
            c.agentStatus !== 'stopped'
        )
    );
});

export const selectBoardStats = createSelector(
  [selectActiveBoard, selectRunningTasks, selectReadyTasks],
  (board, running, ready) => {
    const allCards = Object.values(board.cards);
    const total = allCards.length;
    const done = allCards.filter((c) => c.completed).length;
    const overdue = allCards.filter(
      (c) => getDueStatus(c.dueDate, c.completed) === 'overdue'
    ).length;
    return { total, done, overdue, readyCount: ready.length, runningCount: running.length };
  }
);

const selectUnconfirmedTasks = createSelector([selectActiveBoard, selectRunningTasks], (board, running) => {
  const confirmed = new Set(running.map((card) => card.id));
  return Object.values(board.cards).filter((card) =>
    !card.completed && (isManualAssignment(card) || card.agentStatus === 'running') && !confirmed.has(card.id)
  );
});

export const selectNeedsDecisionTasks = createSelector([selectActiveBoard], (board) =>
  Object.values(board.cards).filter((c) => c.agentStatus === 'needs_decision' && !c.completed)
);

export const selectReviewTasks = createSelector([selectActiveBoard], (board) => {
  const reviewCol = board.columns.find((c) => c.role === 'review');
  const ids = new Set(reviewCol ? reviewCol.cardIds : []);
  return Object.values(board.cards).filter(
    (c) => (ids.has(c.id) || c.agentStatus === 'review') && !c.completed
  );
});

export const selectIssueTasks = createSelector([selectActiveBoard], (board) =>
  Object.values(board.cards).filter(
    (c) => (c.agentStatus === 'failed' || c.agentStatus === 'stopped') && !c.completed
  )
);

export const selectOverview = createSelector(
  [
    selectActiveBoard,
    (state: RootState) => state.workspaceSync,
    (state: RootState) => state.overview.response,
    selectBoardStats,
    selectReadyTasks,
    selectRunningTasks,
    selectUnconfirmedTasks,
    selectNeedsDecisionTasks,
    selectReviewTasks,
    selectIssueTasks,
  ],
  (board, workspace, response, stats, readyTasks, runningTasks, unconfirmedTasks, needsDecisionTasks, reviewTasks, issueTasks) => {
    const server = response?.overview;
    if (response && server?.boardId === board.id && workspace.status === 'ready' && !workspace.dirty
      && response.projectId === workspace.projectId && response.revision === workspace.revision) {
      const cards = (ids: string[]) => ids.map((id) => board.cards[id]).filter(Boolean);
      return {
        boardId: board.id,
        totalCards: server.totalCards,
        doneCards: server.doneCards,
        readyTasks: cards(server.readyCardIds),
        runningTasks,
        unconfirmedTasks,
        needsDecisionTasks: cards(server.needsDecisionCardIds),
        reviewTasks: cards(server.reviewCardIds),
        issueTasks: cards(server.issueCardIds),
      };
    }
    return {
      boardId: board.id,
      totalCards: stats.total,
      doneCards: stats.done,
      readyTasks, runningTasks, unconfirmedTasks, needsDecisionTasks, reviewTasks, issueTasks,
    };
  }
);

export const selectActiveCard = createSelector(
  [selectActiveBoard, selectActiveCardId],
  (board, activeCardId) => (activeCardId ? board.cards[activeCardId] || null : null)
);

export const selectBoardToDelete = createSelector(
  [selectBoards, selectConfirmDeleteBoardId],
  (boards, id) => (id ? boards.find((b) => b.id === id) || null : null)
);

interface MemoryItemRow {
  memory: TaskMemory;
  boardId: string | null;
  boardTitle: string;
}

function memoryDate(memory: TaskMemory) {
  return memory.updatedAt || memory.approvedAt;
}

export const selectMemoryStatus = (state: RootState) => state.memory.status;

export const selectMemories = createSelector(
  [selectBoards, (state: RootState) => state.memory.records],
  (boards, serverMemories) => {
    const rows = new Map<string, MemoryItemRow>();
    const boardByCard = new Map<string, Board>();
    for (const board of boards) {
      for (const card of Object.values(board.cards)) {
        boardByCard.set(card.id, board);
        if (!card.memory) continue;

        const { memory } = card;
        const previous = rows.get(memory.taskId);
        if (!previous || memoryDate(memory) > memoryDate(previous.memory)) {
          rows.set(memory.taskId, { memory, boardId: board.id, boardTitle: board.title });
        }
      }
    }
    for (const memory of serverMemories) {
      const local = rows.get(memory.taskId);
      if (local && memoryDate(local.memory) > memoryDate(memory)) continue;

      const board = boardByCard.get(memory.taskId);
      rows.set(memory.taskId, {
        memory,
        boardId: local?.boardId ?? board?.id ?? null,
        boardTitle: local?.boardTitle ?? board?.title ?? 'Bộ nhớ dự án',
      });
    }
    return Array.from(rows.values()).sort((a, b) =>
      memoryDate(b.memory).localeCompare(memoryDate(a.memory))
    );
  }
);
