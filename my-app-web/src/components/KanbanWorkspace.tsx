import { useCallback, useEffect, useRef, useState } from 'react';
import { Provider } from 'react-redux';
import type {
  AgentCliKey,
  AppNotification,
  BoardTheme,
  Card,
  CliAgent,
  Label,
  TaskMemory,
} from '@/types/kanban';
import { BOARD_THEMES } from '@/types/kanban';
import { instantiateWorkflowSteps } from '@/data/workflows';
import { pickBestAgentByComplexity } from '@/lib/complexity';
import { createMemoryFromCard, readTaskMemory } from '@/lib/memory';
import { createAssignmentMonitor } from '@/lib/assignmentMonitor';
import { eventsForBoard } from '@/lib/bridgeEvents';
import { type BridgeTask, assignmentDrift, freshSteps, resolvedStep, shouldMergeOnApproval } from '@/lib/workflowReview';
import { createClientTraceId, traceClient } from '@/lib/debugLog';
import type { ParsedJiraTicket } from '@/lib/jiraParser';
import { checkoutReadinessIssue } from '@/lib/taskMeta';
import {
  createId,
  exportWorkspaceJSON,
  loadTheme,
  validateImportedWorkspace,
} from '@/lib/storage';
import { pendingWorkspaceWrites, store } from '@/store';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { retryAgentSettings } from '@/store/agentSettingsSync';
import { fetchProjectMemories } from '@/store/memorySlice';
import { retryWorkflowSync } from '@/store/workflowSync';
import { subscribeRealtime } from '@/lib/realtime';
import { bridgeBatchEnded, bridgeBatchStarted, refreshWorkspace, retryWorkspaceSync, saveWorkspaceDraft, startWorkspaceSync, useServerWorkspace } from '@/store/workspaceSync';
import {
  addCard,
  addCardAgentLog,
  addCardWorkflowStep,
  addChecklistItem,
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
  hydrateWorkspace,
  rememberBridgeEvents,
  importJiraTickets,
  moveCard,
  moveColumn,
  redo,
  removeCardWorkflowStep,
  removeChecklistItem,
  renameColumn,
  selectBoard,
  setCompletedCardsDueDate,
  sortColumn,
  toggleCardComplete,
  toggleChecklistItem,
  toggleStarBoard,
  undo,
  updateCard,
  updateCardWorkflowStep,
  updateColumnWip,
} from '@/store/workspaceSlice';
import {
  assignAgentToCard,
  hydrateAgents,
  loadAgentState,
  moveAgentInQueue,
  releaseAgentAndRequeue,
  setAutoDispatch,
  setBridgeStatus,
  toggleAgentComplexityLevel,
  toggleAgentPaused,
  toggleAgentPreferredLabel,
  updateAgentCommand,
} from '@/store/agentSlice';
import {
  addWorkflowStep,
  createWorkflow,
  deleteWorkflow,
  hydrateWorkflows,
  loadWorkflowState,
  moveWorkflowStep,
  removeWorkflowStep,
  resetDefaultWorkflows,
  updateWorkflowStep,
} from '@/store/workflowSlice';
import {
  addNotification,
  clearNotifications,
  hydrateNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  resetFilters,
  setActiveCardId,
  setBoardModal,
  setConfirmDeleteBoardId,
  setDueFilter,
  setJiraModalOpen,
  setSearchQuery,
  setSidebarOpen,
  setTheme,
  setToast,
  setViewMode,
  toggleAssigneeFilter,
  toggleLabelFilter,
  togglePriorityFilter,
  toggleSidebar,
  toggleTheme,
} from '@/store/uiSlice';
import {
  selectActiveBoard,
  selectActiveCard,
  selectActiveFilterCount,
  selectAgentQueueOrder,
  selectAgents,
  selectAutoDispatch,
  selectBoards,
  selectBoardStats,
  selectBoardToDelete,
  selectCanRedo,
  selectCanUndo,
  selectFilters,
  selectHasActiveFilters,
  selectMembers,
  selectNotifications,
  selectReadyTasks,
  selectRunningTasks,
  selectUnreadNotificationCount,
  selectVisibleCardIds,
  selectWorkflows,
} from '@/store/selectors';
import { ConfirmDialog, Toast } from './shared';
import { Sidebar, WorkspaceHeader, WorkspaceToolbar } from './layout';
import { BoardView } from './board';
import { CalendarView, ListView, MemoryView, OverviewView } from './views';
import { AgentPoolView } from './agents';
import { WorkflowCanvasView } from './workflows';
import { CardModal } from './card';
import { BoardModal, JiraImportModal } from './modals';

function isKnownAgentId(id: string, agents: CliAgent[]): id is AgentCliKey {
  return agents.some((a) => a.id === id);
}

function KanbanWorkspaceInner() {
  const dispatch = useAppDispatch();

  const workspace = useAppSelector((s) => s.workspace);
  const workspaceStatus = useAppSelector((s) => s.workspaceSync.status);
  const canSyncBridge = workspaceStatus !== 'loading' && workspaceStatus !== 'conflict';
  const boards = useAppSelector(selectBoards);
  const members = useAppSelector(selectMembers);
  const activeBoard = useAppSelector(selectActiveBoard);
  const visibleCardIds = useAppSelector(selectVisibleCardIds);
  const hasActiveFilters = useAppSelector(selectHasActiveFilters);
  const activeFilterCount = useAppSelector(selectActiveFilterCount);
  const boardStats = useAppSelector(selectBoardStats);
  const activeCard = useAppSelector(selectActiveCard);
  const boardToDelete = useAppSelector(selectBoardToDelete);
  const canUndo = useAppSelector(selectCanUndo);
  const canRedo = useAppSelector(selectCanRedo);

  const agents = useAppSelector(selectAgents);
  const workflows = useAppSelector(selectWorkflows);
  const queueOrder = useAppSelector(selectAgentQueueOrder);
  const autoDispatch = useAppSelector(selectAutoDispatch);
  const bridgeConnected = useAppSelector((s) => s.agents.bridgeConnected);
  const [managedWorkers, setManagedWorkers] = useState(false);

  useEffect(() => {
    let active = true;
    const refreshRuntime = async () => {
      try {
        const response = await fetch('/api/runtime');
        if (!response.ok) throw new Error('Runtime status unavailable');
        const runtime: unknown = await response.json();
        const confirmed = typeof runtime === 'object' && runtime !== null &&
          'managedWorkers' in runtime && runtime.managedWorkers === true;
        if (active) setManagedWorkers(confirmed);
      } catch {
        if (active) setManagedWorkers(false);
      }
    };
    void refreshRuntime();
    const interval = window.setInterval(() => void refreshRuntime(), 6000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);
  const readyTasks = useAppSelector(selectReadyTasks);
  const runningTasks = useAppSelector(selectRunningTasks);
  const notifications = useAppSelector(selectNotifications);
  const unreadNotificationCount = useAppSelector(selectUnreadNotificationCount);

  const sidebarOpen = useAppSelector((s) => s.ui.sidebarOpen);
  const theme = useAppSelector((s) => s.ui.theme);
  const viewMode = useAppSelector((s) => s.ui.viewMode);
  const filters = useAppSelector(selectFilters);
  const boardModal = useAppSelector((s) => s.ui.boardModal);
  const jiraModalOpen = useAppSelector((s) => s.ui.jiraModalOpen);
  const toast = useAppSelector((s) => s.ui.toast);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const processedEventIdsRef = useRef<Set<string>>(new Set());
  const monitor = useRef<ReturnType<typeof createAssignmentMonitor> | null>(null);
  const initializedWorkspaceRef = useRef(false);

  const showToast = useCallback(
    (msg: string) => {
      dispatch(setToast(msg));
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => dispatch(setToast(null)), 2800);
    },
    [dispatch]
  );

  const pushCardNotification = useCallback(
    (card: Card, kind: AppNotification['kind'], message: string) => {
      dispatch(
        addNotification({
          id: createId('ntf'),
          cardId: card.id,
          ticketKey: card.ticketKey ?? null,
          title: card.title,
          message,
          kind,
          read: false,
          createdAt: new Date().toISOString(),
        })
      );
    },
    [dispatch]
  );

  useEffect(() => {
    dispatch(startWorkspaceSync());
    dispatch(hydrateAgents(loadAgentState()));
    dispatch(hydrateWorkflows(loadWorkflowState()));
    dispatch(setTheme(loadTheme()));

    const syncSidebarViewport = () => {
      if (window.innerWidth < 1024) {
        dispatch(setSidebarOpen(false));
      }
    };
    const reconnectWorkspace = () => dispatch(retryWorkspaceSync());
    syncSidebarViewport();
    window.addEventListener('resize', syncSidebarViewport);
    window.addEventListener('online', reconnectWorkspace);
    return () => {
      window.removeEventListener('resize', syncSidebarViewport);
      window.removeEventListener('online', reconnectWorkspace);
    };
  }, [dispatch]);

  useEffect(() => {
    if (workspaceStatus === 'loading' || initializedWorkspaceRef.current) return;
    initializedWorkspaceRef.current = true;
    const loaded = store.getState().workspace;
    const active =
      loaded.boards.find((b) => b.id === loaded.activeBoardId) || loaded.boards[0];
    if (active) {
      const initialAlerts: AppNotification[] = [];
      for (const c of Object.values(active.cards)) {
        if (c.completed) continue;
        if (c.agentStatus === 'needs_decision') {
          initialAlerts.push({
            id: createId('ntf'),
            cardId: c.id,
            ticketKey: c.ticketKey ?? null,
            title: c.title,
            message: c.decisionQuestion || 'Agent đang chờ bạn quyết định.',
            kind: 'decision',
            read: false,
            createdAt: c.updatedAt,
          });
        } else if (c.agentStatus === 'review') {
          initialAlerts.push({
            id: createId('ntf'),
            cardId: c.id,
            ticketKey: c.ticketKey ?? null,
            title: c.title,
            message: c.agentSummary || 'Đã nộp kết quả, chờ bạn duyệt.',
            kind: 'review',
            read: false,
            createdAt: c.updatedAt,
          });
        } else if (c.agentStatus === 'failed' || c.agentStatus === 'stopped') {
          initialAlerts.push({
            id: createId('ntf'),
            cardId: c.id,
            ticketKey: c.ticketKey ?? null,
            title: c.title,
            message: c.agentSummary || 'Tác vụ gặp lỗi hoặc đã bị dừng.',
            kind: c.agentStatus === 'stopped' ? 'stopped' : 'error',
            read: false,
            createdAt: c.updatedAt,
          });
        }
      }
      dispatch(hydrateNotifications(initialAlerts));
    }

    // Seed any existing card memories into the server memory store so CLI workers can query them
    for (const b of loaded.boards) {
      for (const c of Object.values(b.cards)) {
        if (c.memory) {
          void fetch('/api/memory', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-trace-id': createClientTraceId() },
            body: JSON.stringify({ ...c.memory, ifMissing: true }),
          }).catch(() => {});
        }
      }
    }

  }, [dispatch, workspaceStatus]);

  const currentMemberId = members[0]?.id || 'm_ha';

  const getCurrentBoard = () => {
    const s = store.getState();
    return s.workspace.boards.find((b) => b.id === s.workspace.activeBoardId) || s.workspace.boards[0];
  };

  const dispatchCardToAgent = useCallback(
    (
      cardId: string,
      agentId: string,
      runId: string,
      startedAt: string,
    ) => {
      const state = store.getState();
      const board =
        state.workspace.boards.find((b) => b.id === state.workspace.activeBoardId) ||
        state.workspace.boards[0];
      const card = board?.cards[cardId];
      const agent = state.agents.agents.find((a) => a.id === agentId);
      if (!board || !card || !runId) return false;

      const replacesRun = card.currentRunId !== runId;
      const runningCol = board.columns.find((c) => c.role === 'running');
      if (agent) dispatch(assignAgentToCard({ agentId: agent.id, cardId }));

      if (runningCol && card.columnId !== runningCol.id) {
        dispatch(
          moveCard({
            cardId,
            fromColumnId: card.columnId,
            toColumnId: runningCol.id,
            targetIndex: 0,
            skipHistory: true,
          })
        );
      }

      dispatch(
        updateCard({
          cardId,
          patch: {
            assignedAgentId: agentId,
            agentStatus: 'running',
            agentSummary: null,
            ...(replacesRun ? {
              agentBranch: null, evidence: undefined, evidenceEdits: undefined, workflowSteps: freshSteps(card.workflowSteps),
            } : {}),
            currentRunId: runId,
            runSource: 'worker',
            runStartedAt: startedAt,
            decisionQuestion: null,
          },
        })
      );

      const label = card.ticketKey ? `${card.ticketKey} · ${card.title}` : card.title;
      dispatch(
        addCardAgentLog({
          cardId,
          runId,
          text: `Worker CLI ${agent?.name ?? agentId} đã nhận việc trên nhánh ${card.taskBranch || 'riêng'}.`,
        })
      );
      showToast(`${agent?.name ?? agentId} đã nhận việc "${label}" (${runId}).`);
      return true;
    },
    [dispatch, showToast]
  );

  // Automatic assignments stay in Ready until a worker actually claims them.
  const syncWithBridge = useCallback(
    async (manual = false, assignment?: { cardId: string; agentId: AgentCliKey }) => {
      try {
        const state = store.getState();
        if (state.workspaceSync.status === 'loading' || state.workspaceSync.status === 'conflict') {
          if (assignment) showToast('Hãy chờ workspace đồng bộ trước khi giao việc.');
          return;
        }
        const board =
          state.workspace.boards.find((b) => b.id === state.workspace.activeBoardId) ||
          state.workspace.boards[0];
        if (!board) return;

        const labelMap = new Map(board.labels.map((l) => [l.id, l.name]));
        const readyPayload = selectReadyTasks(state).map((c) => ({
          cardId: c.id,
          boardId: board.id,
          previousRunId: c.currentRunId ?? null,
          preferredAgentId: state.agents.autoDispatch
            ? pickBestAgentByComplexity(c, board, state.agents.agents, state.agents.queueOrder)?.id
            : null,
          ticketKey: c.ticketKey ?? null,
          source: c.source,
          title: c.title,
          description: c.description,
          repoUrl: c.repoUrl ?? null,
          baseBranch: c.baseBranch ?? 'main',
          taskBranch: c.taskBranch ?? null,
          acceptanceCriteria: c.acceptanceCriteria ?? '',
          labels: c.labelIds
            .map((lid) => labelMap.get(lid))
            .filter((n): n is string => Boolean(n)),
          priority: c.priority,
          complexity: c.complexity ?? 'medium',
          workflowId: c.workflowId ?? null,
          skipApproach: c.skipApproach,
          guardrails: c.guardrails,
          permissions: c.permissions,
          decisionAnswer: c.decisionAnswer ?? null,
          revisionFeedback: c.revisionFeedback ?? null,
          steps: (c.workflowSteps ?? []).map((st) => ({
            id: st.id,
            title: st.title,
            stage: st.stage,
            tool: st.tool,
            doneGate: st.doneGate,
            status: st.status,
            note: st.note,
            evidence: st.evidence,
          })),
          queuedAt: c.updatedAt,
        }));

        const traceId = createClientTraceId();
        const res = await fetch('/api/queue/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-trace-id': traceId },
          body: JSON.stringify({
            tasks: readyPayload,
            boardId: board.id,
            agentIds: state.agents.agents.map((a) => a.id),
            sinceRevision: state.agents.bridgeRevision,
            ...(assignment ? { dispatch: { ...assignment, boardId: board.id } } : {}),
          }),
        });
        const resTraceId = res.headers.get('x-trace-id') || traceId;
        if (!res.ok) {
          traceClient('bridge.sync.failed', { traceId: resTraceId, detail: { status: res.status } }, 'warn');
          if (assignment) {
            const error = await res.json().catch(() => null);
            showToast(error?.error || 'API chưa xác nhận yêu cầu giao việc.');
          } else {
            dispatch(setBridgeStatus({ connected: false }));
            if (manual) showToast('Không thể đồng bộ với API /api/queue/sync.');
          }
          return;
        }
        const data = await res.json();
        const tasks: BridgeTask[] = Array.isArray(data.tasks) ? data.tasks : [];
        dispatch(setBridgeStatus({ connected: true, revision: data?.revision, tasks }));
        if (assignment && data.dispatchTask?.cardId === assignment.cardId &&
            data.dispatchTask.requestedAgentId === assignment.agentId) {
          const agent = state.agents.agents.find(({ id }) => id === assignment.agentId);
          showToast(`Đã xếp hàng cho ${agent?.name ?? assignment.agentId}. Chờ worker nhận việc.`);
        }
        if (manual || (Array.isArray(data?.events) && data.events.length > 0)) {
          traceClient('bridge.sync.ok', {
            traceId: resTraceId,
            detail: {
              readyCount: readyPayload.length,
              revision: data?.revision,
              eventCount: Array.isArray(data?.events) ? data.events.length : 0,
            },
          });
        }

        const current = getCurrentBoard();
        if (!current || current.id !== board.id) return;
        const persistedIds = new Set(store.getState().workspace.bridgeEventIds);
        const applied = new Set([...persistedIds, ...processedEventIdsRef.current]);
        const events = eventsForBoard(current, tasks, Array.isArray(data?.events) ? data.events : [], applied);
        const appliedIds: string[] = [];
        if (events.length) {
          dispatch(bridgeBatchStarted());
          try {
            for (const ev of events) {
              if (!ev?.id || persistedIds.has(ev.id) || processedEventIdsRef.current.has(ev.id)) continue;

              const latest = store.getState();
              const curBoard =
                latest.workspace.boards.find((b) => b.id === latest.workspace.activeBoardId) ||
                latest.workspace.boards[0];
              const card = curBoard?.cards[ev.cardId];
              if (!curBoard) continue;
              if (ev.type === 'ingested' && ev.task) {
                const targetCol =
                  curBoard.columns.find((c) => c.role === ev.task!.targetRole) ||
                  curBoard.columns.find((c) => c.role === 'backlog') ||
                  curBoard.columns[0];
                if (targetCol && !curBoard.cards[ev.cardId]) {
                  dispatch(
                    importJiraTickets({
                      targetColumnId: targetCol.id,
                      workflows: latest.workflows.workflows,
                      sourceAgent: ev.agentId,
                      tickets: [
                        {
                          cardId: ev.cardId,
                          workflowId: ev.task.workflowId,
                          steps: ev.task.steps,
                          ticketKey: ev.task.ticketKey,
                          title: ev.task.title,
                          description: ev.task.externalUrl
                            ? `${ev.task.description}\n\nNguồn: ${ev.task.externalUrl}`.trim()
                            : ev.task.description,
                          repoUrl: ev.task.repoUrl ?? null,
                          baseBranch: ev.task.baseBranch?.trim() || null,
                          taskBranch: ev.task.taskBranch ?? null,
                          acceptanceCriteria: ev.task.acceptanceCriteria ?? '',
                          labels: ev.task.labels,
                          priority: ev.task.priority,
                          complexity: ev.task.complexity,
                          source: ev.task.ticketKey || ev.task.source?.toLowerCase() === 'jira' ? 'jira' : 'agent',
                        },
                      ],
                    })
                  );
                  appliedIds.push(ev.id);
                }
                continue;
              }

              if (!card || card.completed) continue;
              const task = tasks.find((item) => item.cardId === card.id);
              if (task?.status === 'ready' || (task?.boardId && task.boardId !== curBoard.id)) continue;
              if (ev.runId && task?.runId && ev.runId !== task.runId) continue;
              if (ev.type !== 'claimed' && ev.runId && ev.runId !== card.currentRunId) continue;
              if (ev.type !== 'stopped' && task?.assignedAgentId && ev.agentId !== task.assignedAgentId) continue;

              const validAgentId = isKnownAgentId(ev.agentId, latest.agents.agents)
                ? ev.agentId
                : null;
              const agentName =
                latest.agents.agents.find((a) => a.id === ev.agentId)?.name || ev.agentId;

              if (ev.type === 'claimed') {
                const confirmedAgent = validAgentId || (task?.runId === ev.runId && task?.assignedAgentId === ev.agentId);
                if (confirmedAgent && ev.runId && dispatchCardToAgent(ev.cardId, ev.agentId, ev.runId, ev.createdAt)) {
                  appliedIds.push(ev.id);
                }
              } else if (ev.type === 'progress') {
                dispatch(
                  addCardAgentLog({
                    cardId: ev.cardId,
                    runId: ev.runId ?? card.currentRunId ?? null,
                    status: 'running',
                    text: `${agentName}: ${ev.message}`,
                  })
                );
                appliedIds.push(ev.id);
              } else if (ev.type === 'step') {
                dispatch(
                  updateCardWorkflowStep({
                    cardId: ev.cardId,
                    stepId: ev.stepId,
                    stepIndex: ev.stepIndex,
                    status: ev.stepStatus,
                    note: ev.stepNote,
                    evidence: ev.stepEvidence,
                    updatedBy: ev.agentId,
                    updatedAt: ev.createdAt,
                    runId: ev.runId,
                  })
                );
                dispatch(
                  addCardAgentLog({
                    cardId: ev.cardId,
                    runId: ev.runId ?? card.currentRunId ?? null,
                    status: 'running',
                    text: `${agentName}: ${ev.message}`,
                  })
                );
                appliedIds.push(ev.id);
              } else if (ev.type === 'decision') {
                const q = ev.question || ev.message;
                dispatch(
                  updateCard({
                    cardId: ev.cardId,
                    patch: {
                      agentStatus: 'needs_decision',
                      decisionQuestion: q,
                    },
                  })
                );
                dispatch(
                  addCardAgentLog({
                    cardId: ev.cardId,
                    runId: ev.runId ?? card.currentRunId ?? null,
                    status: 'needs_decision',
                    text: `${agentName} cần quyết định: ${q}`,
                  })
                );
                pushCardNotification(card, 'decision', q);
                appliedIds.push(ev.id);
              } else if (ev.type === 'stopped') {
                const msg = ev.summary || ev.message || 'Đã dừng giữa chừng.';
                dispatch(
                  updateCard({
                    cardId: ev.cardId,
                    patch: {
                      agentStatus: 'stopped',
                      agentSummary: msg,
                    },
                  })
                );
                dispatch(
                  addCardAgentLog({
                    cardId: ev.cardId,
                    runId: ev.runId ?? card.currentRunId ?? null,
                    status: 'stopped',
                    text: msg,
                  })
                );
                if (validAgentId) {
                  dispatch(releaseAgentAndRequeue({ agentId: validAgentId, completed: false }));
                }
                pushCardNotification(card, 'stopped', msg);
                appliedIds.push(ev.id);
              } else if (ev.type === 'completed') {
                const reviewCol =
                  curBoard.columns.find((c) => c.role === 'review') ||
                  curBoard.columns.find((c) => c.role === 'done');
                if (reviewCol && card.columnId !== reviewCol.id) {
                  dispatch(
                    moveCard({
                      cardId: ev.cardId,
                      fromColumnId: card.columnId,
                      toColumnId: reviewCol.id,
                      targetIndex: 0,
                      skipHistory: true,
                    })
                  );
                }
                const nextEvidence = {
                  ...card.evidence,
                  ...ev.evidence,
                  prUrl: ev.evidence?.prUrl || card.evidence?.prUrl || '',
                  diffSummary: ev.evidence?.diffSummary || card.evidence?.diffSummary || '',
                  testLog: ev.evidence?.testLog || card.evidence?.testLog || '',
                };
                dispatch(
                  updateCard({
                    cardId: ev.cardId,
                    patch: {
                      agentStatus: 'review',
                      agentSummary: ev.summary || ev.message,
                      agentBranch: ev.branch ?? card.agentBranch ?? null,
                      evidence: nextEvidence,
                    },
                  })
                );
                dispatch(
                  addCardAgentLog({
                    cardId: ev.cardId,
                    runId: ev.runId ?? card.currentRunId ?? null,
                    status: 'review',
                    text: `${agentName}: ${ev.summary || ev.message}`,
                  })
                );
                if (validAgentId) {
                  dispatch(releaseAgentAndRequeue({ agentId: validAgentId, completed: !task?.preparingApproach }));
                }
                pushCardNotification(card, 'review', ev.summary || 'Đã nộp bằng chứng, chờ duyệt.');
                appliedIds.push(ev.id);
              } else if (ev.type === 'failed') {
                const backlog = curBoard.columns.find((c) => c.role === 'backlog');
                if (backlog && card.columnId !== backlog.id) {
                  dispatch(
                    moveCard({
                      cardId: ev.cardId,
                      fromColumnId: card.columnId,
                      toColumnId: backlog.id,
                      targetIndex: backlog.cardIds.length,
                      skipHistory: true,
                    })
                  );
                }
                const nextRetry = (card.guardrails?.retryCount ?? 0) + 1;
                dispatch(
                  updateCard({
                    cardId: ev.cardId,
                    patch: {
                      agentStatus: 'failed',
                      assignedAgentId: null,
                      agentSummary: ev.summary || ev.message,
                      guardrails: {
                        timeoutMinutes: card.guardrails?.timeoutMinutes ?? 30,
                        maxCostUsd: card.guardrails?.maxCostUsd ?? 2,
                        maxRetries: card.guardrails?.maxRetries ?? 2,
                        retryCount: nextRetry,
                      },
                    },
                  })
                );
                dispatch(
                  addCardAgentLog({
                    cardId: ev.cardId,
                    runId: ev.runId ?? card.currentRunId ?? null,
                    status: 'failed',
                    text: `${agentName}: ${ev.summary || ev.message}`,
                  })
                );
                if (validAgentId) {
                  dispatch(releaseAgentAndRequeue({ agentId: validAgentId, completed: false }));
                }
                pushCardNotification(card, 'error', ev.summary || ev.message);
                appliedIds.push(ev.id);
              }
            }
          } finally {
            dispatch(bridgeBatchEnded());
            if (appliedIds.length) {
              appliedIds.forEach((id) => processedEventIdsRef.current.add(id));
              dispatch(rememberBridgeEvents(appliedIds));
            }
          }
        }
        const latestBoard = getCurrentBoard();
        if (latestBoard?.id === board.id) {
          monitor.current ??= createAssignmentMonitor();
          void monitor.current(latestBoard, tasks).catch(() => {
            traceClient('workflow.audit.failed', { traceId: resTraceId }, 'warn');
            showToast('Chưa lưu được sai lệch. Sẽ đối chiếu lại khi đồng bộ.');
          });
        }
        if (manual) {
          showToast(
            appliedIds.length > 0
              ? `Đã đồng bộ ${appliedIds.length} cập nhật mới từ Agent CLI.`
              : 'Đã đồng bộ hàng đợi với API /api/queue.'
          );
        }
      } catch {
        dispatch(setBridgeStatus({ connected: false }));
        if (manual || assignment) showToast('Không thể kết nối tới API server.');
      }
    },
    [dispatch, dispatchCardToAgent, pushCardNotification, showToast]
  );

  // Refresh the board before publishing Ready tasks from it.
  useEffect(() => {
    if (!canSyncBridge) return;
    let active = true;
    let polling = false;
    let refreshRequested = false;
    let queueRequested = false;
    const poll = async (syncQueue: boolean) => {
      refreshRequested = true;
      queueRequested ||= syncQueue;
      if (polling) return;
      polling = true;
      try {
        while (active && refreshRequested) {
          const sync = queueRequested;
          refreshRequested = false;
          queueRequested = false;
          if (await dispatch(refreshWorkspace()) && active && sync) await syncWithBridge(false);
        }
      } finally {
        polling = false;
      }
    };
    const pollQueue = () => void poll(true);
    pollQueue();
    const id = window.setInterval(pollQueue, 6000);
    window.addEventListener('focus', pollQueue);
    const unsubscribe = subscribeRealtime((resource) => {
      if (resource === 'queue' || resource === 'all') pollQueue();
      if (resource === 'workspace') void poll(false);
    });
    return () => {
      active = false;
      window.clearInterval(id);
      window.removeEventListener('focus', pollQueue);
      unsubscribe();
    };
  }, [canSyncBridge, dispatch, syncWithBridge]);

  useEffect(() => {
    if (viewMode === 'overview') void dispatch(fetchProjectMemories());
  }, [viewMode, dispatch]);

  useEffect(() => subscribeRealtime((resource) => {
    const { agents, workflows, ui } = store.getState();
    if ((resource === 'agents' || resource === 'all') && agents.settingsSync.status === 'ready' && !agents.settingsSync.dirty) {
      dispatch(retryAgentSettings());
    }
    if ((resource === 'workflows' || resource === 'all') && workflows.syncStatus === 'ready' && !workflows.pending) {
      dispatch(retryWorkflowSync());
    }
    if ((resource === 'memory' || resource === 'all') &&
        (ui.viewMode === 'memory' || ui.viewMode === 'overview' || ui.activeCardId)) {
      dispatch(fetchProjectMemories());
    }
  }), [dispatch]);

  const handleOpenNewCardModal = (dueDate: string | null = null) => {
    const firstCol = activeBoard.columns[0];
    if (!firstCol) {
      showToast('Hãy tạo ít nhất một danh sách trước.');
      return;
    }
    const id = createId('t');
    dispatch(
      addCard({
        id,
        columnId: firstCol.id,
        workflows,
        title: 'Công việc mới',
        priority: 'medium',
        dueDate,
      })
    );
    dispatch(setActiveCardId(id));
  };

  const checkReadyCheckout = (card: Card) => {
    const issue = checkoutReadinessIssue(card);
    if (issue) showToast(issue);
    return !issue;
  };

  const handleMoveCard = (
    cardId: string,
    fromColumnId: string,
    toColumnId: string,
    targetIndex: number
  ) => {
    const board = getCurrentBoard();
    const destCol = board?.columns.find((c) => c.id === toColumnId);
    const prevCard = board?.cards[cardId];
    if (!board || !destCol || !prevCard) return;
    const liveTask = store.getState().agents.bridgeTasks?.find((task) => task.cardId === cardId);
    if (fromColumnId !== toColumnId && liveTask?.preparingApproach && ['running', 'review'].includes(liveTask.status)) {
      showToast('Mở thẻ để xử lý lượt soạn approach.');
      return;
    }
    if (destCol.role === 'ready' && !checkReadyCheckout(prevCard)) return;

    const prevAgentId =
      prevCard.assignedAgentId && isKnownAgentId(prevCard.assignedAgentId, store.getState().agents.agents)
        ? prevCard.assignedAgentId
        : null;

    dispatch(moveCard({ cardId, fromColumnId, toColumnId, targetIndex }));

    const hasAssignment = prevCard.agentStatus === 'running' || prevCard.agentStatus === 'assigned';
    if (fromColumnId !== toColumnId && destCol.role === 'ready') {
      if (prevAgentId && hasAssignment) {
        dispatch(releaseAgentAndRequeue({ agentId: prevAgentId, completed: false }));
      }
      showToast('Đã đưa thẻ vào Ready chờ Agent CLI xác nhận.');
      void syncWithBridge(false);
    } else if (
      fromColumnId !== toColumnId &&
      hasAssignment &&
      prevAgentId &&
      (destCol.role === 'review' || destCol.role === 'done' || destCol.role === 'backlog')
    ) {
      dispatch(
        releaseAgentAndRequeue({
          agentId: prevAgentId,
          completed: destCol.role === 'review' || destCol.role === 'done',
        })
      );
      if (destCol.role === 'review' || destCol.role === 'done') {
        dispatch(updateCard({ cardId, patch: { agentStatus: 'review' } }));
      }
      void syncWithBridge(false);
    }
  };

  const handleMoveCardToColumn = (cardId: string, toColumnId: string) => {
    const card = activeBoard.cards[cardId];
    if (!card || card.columnId === toColumnId) return;
    const destCol = activeBoard.columns.find((c) => c.id === toColumnId);
    if (!destCol) return;
    handleMoveCard(cardId, card.columnId, toColumnId, destCol.cardIds.length);
  };

  const handleSendToReady = (cardId: string) => {
    const readyCol = activeBoard.columns.find((c) => c.role === 'ready');
    if (!readyCol) {
      showToast('Chưa có cột vai trò Ready trên bảng này.');
      return;
    }
    const card = activeBoard.cards[cardId];
    if (!card) return;
    if (card.columnId === readyCol.id) {
      if (checkReadyCheckout(card)) void syncWithBridge(true);
      return;
    }
    handleMoveCard(cardId, card.columnId, readyCol.id, readyCol.cardIds.length);
  };

  const handleCompleteAgentTask = (
    cardId: string,
    agentId: AgentCliKey,
    outcome: 'done' | 'failed',
    summary?: string
  ) => {
    const board = getCurrentBoard();
    const card = board?.cards[cardId];
    const agent = store.getState().agents.agents.find((a) => a.id === agentId);
    if (!board || !card) return;

    if (card.runSource === 'worker' || store.getState().agents.bridgeTasks?.some((t) =>
      t.cardId === cardId && t.status === 'running')) {
      showToast('Worker đang quản lý lượt này. Chờ bàn giao qua API hoặc dừng đúng lượt.');
      return;
    }
    const agentName = agent?.name || agentId;

    if (outcome === 'done') {
      const targetCol =
        board.columns.find((c) => c.role === 'review') ||
        board.columns.find((c) => c.role === 'done');
      if (targetCol && card.columnId !== targetCol.id) {
        dispatch(
          moveCard({
            cardId,
            fromColumnId: card.columnId,
            toColumnId: targetCol.id,
            targetIndex: 0,
            skipHistory: true,
          })
        );
      }
      dispatch(
        updateCard({
          cardId,
          patch: {
            agentStatus: 'review',
            agentSummary: summary || card.agentSummary || 'Đã hoàn tất, chờ duyệt.',
          },
        })
      );
      dispatch(
        addCardAgentLog({
          cardId,
          status: 'review',
          text: `${agentName} đã xong việc, tự dừng và quay lại cuối hàng đợi.`,
        })
      );
      dispatch(releaseAgentAndRequeue({ agentId, completed: true }));
      showToast(`${agentName} đã xong và xếp lại hàng chờ việc tiếp theo.`);
    } else {
      const backlog = board.columns.find((c) => c.role === 'backlog');
      if (backlog && card.columnId !== backlog.id) {
        dispatch(
          moveCard({
            cardId,
            fromColumnId: card.columnId,
            toColumnId: backlog.id,
            targetIndex: backlog.cardIds.length,
            skipHistory: true,
          })
        );
      }
      dispatch(
        updateCard({
          cardId,
          patch: {
            agentStatus: 'failed',
            assignedAgentId: null,
            agentSummary: summary || 'Đã trả lại hàng đợi Ready để xử lý lại.',
          },
        })
      );
      dispatch(
        addCardAgentLog({
          cardId,
          status: 'failed',
          text: `${agentName} đã dừng và trả thẻ về Ready.`,
        })
      );
      dispatch(releaseAgentAndRequeue({ agentId, completed: false }));
      showToast(`Đã trả thẻ về Ready và xếp lại ${agentName} vào hàng đợi.`);
    }

    void syncWithBridge(false);
  };

  const handleDispatchNext = () => {
    const state = store.getState();
    const board = getCurrentBoard();
    const readyCol = board?.columns.find((c) => c.role === 'ready');
    if (!board || !readyCol || readyCol.cardIds.length === 0) {
      showToast('Không có ticket nào chờ ở cột Ready.');
      return;
    }

    for (const cid of readyCol.cardIds) {
      const card = board.cards[cid];
      if (
        !card ||
        card.completed ||
        card.agentStatus === 'assigned' ||
        card.agentStatus === 'running' ||
        card.agentStatus === 'failed' ||
        card.agentStatus === 'stopped' ||
        card.agentStatus === 'needs_decision'
      ) {
        continue;
      }
      const best = pickBestAgentByComplexity(
        card,
        board,
        state.agents.agents,
        state.agents.queueOrder
      );
      if (best) {
        void syncWithBridge(false, { cardId: cid, agentId: best.id });
        return;
      }
    }
    showToast('Hiện không có Agent CLI rảnh trong hàng đợi.');
  };

  const handleImportJiraTickets = (tickets: ParsedJiraTicket[], targetColumnId: string) => {
    const board = getCurrentBoard();
    const col = board?.columns.find((c) => c.id === targetColumnId);
    const held = col?.role === 'ready' ? tickets.filter((ticket) => checkoutReadinessIssue({
      ...ticket, source: ticket.ticketKey ? 'jira' : 'agent',
    })).length : 0;
    if (held && !board?.columns.some((column) => column.role === 'backlog')) {
      showToast('Thiếu repository hoặc nhánh gốc. Hãy nạp vào cột Backlog trước.');
      return;
    }
    dispatch(importJiraTickets({ tickets, targetColumnId, workflows, sourceAgent: 'danh sách dán vào' }));
    showToast(held
      ? `Đã nạp ${tickets.length} task. Giữ ${held} thẻ ở Backlog vì thiếu repository hoặc nhánh gốc.`
      : `Đã nạp ${tickets.length} task vào ${col?.title || 'bảng'}.`);

    if (col?.role === 'ready') {
      void syncWithBridge(false);
    }
  };

  const handleCreateOrEditBoard = (data: {
    title: string;
    description: string;
    theme: BoardTheme;
  }) => {
    if (boardModal === 'create') {
      dispatch(createBoard(data));
      dispatch(resetFilters());
      showToast(`Đã tạo bảng "${data.title}".`);
    } else if (boardModal === 'edit') {
      dispatch(editBoard(data));
      showToast('Đã cập nhật thông tin bảng.');
    }
    dispatch(setBoardModal(null));
  };

  const handleImportFile = async (file: File) => {
    try {
      const validated = validateImportedWorkspace(JSON.parse(await file.text()));
      if (!validated) {
        showToast('Tệp sao lưu không hợp lệ.');
        return;
      }
      dispatch(hydrateWorkspace(validated));
      dispatch(saveWorkspaceDraft());
      dispatch(resetFilters());
      showToast('Đã khôi phục dữ liệu thành công.');
    } catch {
      showToast('Không thể đọc tệp JSON.');
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !isTyping) {
        e.preventDefault();
        if (e.shiftKey) {
          if (canRedo) {
            dispatch(redo());
            showToast('Đã làm lại thao tác.');
          }
        } else if (canUndo) {
          dispatch(undo());
          showToast('Đã hoàn tác thao tác.');
        }
        return;
      }

      if (isTyping || activeCard || boardModal || jiraModalOpen) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        handleOpenNewCardModal();
      } else if (e.key === '0') {
        dispatch(setViewMode('overview'));
      } else if (e.key === '1') {
        dispatch(setViewMode('board'));
      } else if (e.key === '2') {
        dispatch(setViewMode('list'));
      } else if (e.key === '3') {
        dispatch(setViewMode('calendar'));
      } else if (e.key === '4') {
        dispatch(setViewMode('agents'));
      } else if (e.key === '5') {
        dispatch(setViewMode('workflows'));
      } else if (e.key === '6') {
        dispatch(setViewMode('memory'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const sendCoordinatorAction = async (
    card: Card, action: 'stop' | 'decision', payload: Record<string, unknown>,
  ) => {
    const boardId = getCurrentBoard()?.id;
    const task = store.getState().agents.bridgeTasks?.find((t) => t.cardId === card.id);
    if (card.runSource !== 'worker' && !task?.runId) return 'manual';
    const traceId = createClientTraceId();
    try {
      const response = await fetch('/api/queue/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-trace-id': traceId },
        body: JSON.stringify({ cardId: card.id, runId: card.currentRunId, agentId: card.assignedAgentId, ...payload }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Hàng đợi chưa xác nhận thao tác.');
      const received = data.task ?? data.event;
      const latest = getCurrentBoard();
      if (!received || received.runId !== card.currentRunId || received.cardId !== card.id ||
          boardId !== latest?.id || latest?.cards[card.id]?.currentRunId !== card.currentRunId) {
        throw new Error('Chưa xác nhận được đúng lượt. Vui lòng đối chiếu lại hàng đợi.');
      }
      traceClient('coordinator.' + action, { traceId, taskId: card.id, runId: card.currentRunId });
      if (action === 'stop' && (data.memorySaved === false || data.queueSaved === false)) return 'stop-pending-save';
      return 'worker';
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Không thể gửi lệnh điều phối.');
      void syncWithBridge(false);
      return null;
    }
  };

  const handleStopCard = async (cardId: string, reason?: string) => {
    const board = getCurrentBoard();
    const card = board?.cards[cardId];
    if (!card) return;
    const stopMsg = reason || 'Đã dừng agent giữa chừng theo lệnh điều phối.';
    const result = await sendCoordinatorAction(card, 'stop', { reason: stopMsg });
    if (!result) return;
    if (result === 'worker' || result === 'stop-pending-save') {
      await syncWithBridge(false);
      showToast(result === 'worker'
        ? 'Hàng đợi đã xác nhận lệnh dừng.'
        : 'Đã dừng lượt. Chưa lưu đủ dữ liệu hàng đợi hoặc Bộ nhớ. Gửi lại lệnh dừng đúng lượt sau khi khôi phục kho.');
      return;
    }
    const validAgentId =
      card.assignedAgentId && isKnownAgentId(card.assignedAgentId, store.getState().agents.agents)
        ? card.assignedAgentId
        : null;
    dispatch(
      updateCard({
        cardId,
        patch: {
          agentStatus: 'stopped',
          agentSummary: stopMsg,
          activityText: 'đã dừng agent giữa chừng',
        },
      })
    );
    dispatch(
      addCardAgentLog({
        cardId,
        runId: card.currentRunId ?? null,
        status: 'stopped',
        text: stopMsg,
      })
    );
    if (validAgentId) {
      dispatch(releaseAgentAndRequeue({ agentId: validAgentId, completed: false }));
    }
    pushCardNotification(card, 'stopped', stopMsg);
    showToast('Đã dừng lượt điều phối thủ công trên bảng.');
  };

  const handleAskDecision = async (cardId: string, question: string) => {
    const card = getCurrentBoard()?.cards[cardId];
    if (!card) return false;
    const result = await sendCoordinatorAction(card, 'decision', { question });
    if (!result) return false;
    if (result === 'worker') {
      await syncWithBridge(false);
      return true;
    }
    dispatch(
      updateCard({
        cardId,
        patch: {
          agentStatus: 'needs_decision',
          decisionQuestion: question,
        },
      })
    );
    dispatch(
      addCardAgentLog({
        cardId,
        runId: card.currentRunId ?? null,
        status: 'needs_decision',
        text: `Cần bạn quyết định: ${question}`,
      })
    );
    pushCardNotification(card, 'decision', question);
    showToast('Đã chuyển thẻ sang trạng thái Cần bạn quyết định.');
    return true;
  };

  const handleAnswerDecision = async (cardId: string, answer: string, resumeToReady: boolean) => {
    const board = getCurrentBoard();
    const card = board?.cards[cardId];
    if (!board || !card || card.agentStatus !== 'needs_decision') return false;
    if (resumeToReady && !checkReadyCheckout(card)) return false;
    if (!await sendCoordinatorAction(card, 'decision', { answer, resumeToReady })) return false;
    const readyCol = board.columns.find((c) => c.role === 'ready');
    if (resumeToReady && readyCol && card.columnId !== readyCol.id) {
      dispatch(
        moveCard({
          cardId,
          fromColumnId: card.columnId,
          toColumnId: readyCol.id,
          targetIndex: 0,
          skipHistory: true,
        })
      );
    }
    dispatch(
      updateCard({
        cardId,
        patch: {
          decisionAnswer: answer,
          decisionQuestion: null,
          agentStatus: resumeToReady ? 'queued' : card.agentStatus,
          activityText: `đã trả lời quyết định: "${answer}"`,
        },
      })
    );
    dispatch(
      addCardAgentLog({
        cardId,
        runId: card.currentRunId ?? null,
        status: resumeToReady ? 'queued' : card.agentStatus,
        text: `Đã quyết định: ${answer}`,
      })
    );
    showToast('Đã lưu quyết định và đưa task tiếp tục.');
    void syncWithBridge(false);
    return true;
  };

  const writingMemory = useRef(new Set<string>());
  const persistMemoryToServer = async (
    card: Card,
    action: 'save' | 'approve' | 'revision' | 'retry',
    options: { draft?: TaskMemory; expectedUpdatedAt?: string; feedback?: string } = {}
  ): Promise<TaskMemory | null> => {
    const board = getCurrentBoard();
    if (!board) return null;
    if (writingMemory.current.has(card.id)) {
      showToast('Đang lưu Bộ nhớ của thẻ này. Vui lòng chờ xác nhận.');
      return null;
    }
    writingMemory.current.add(card.id);
    const traceId = createClientTraceId();
    const checkCard = () => {
      const current = getCurrentBoard();
      const latest = current?.cards[card.id];
      if (current?.id !== board.id || !latest || latest.currentRunId !== card.currentRunId ||
          latest.columnId !== card.columnId || latest.agentStatus !== card.agentStatus) {
        throw new Error('Thẻ đã đổi trạng thái. Hãy kiểm tra lại lượt chạy.');
      }
    };
    try {
      const [server] = options.draft ? [] : await readTaskMemory(card.id);
      checkCard();
      if (server?.runId && server.runId !== card.currentRunId && !card.currentRunId) {
        throw new Error('Thẻ chưa đồng bộ lượt chạy từ Bộ nhớ.');
      }
      const labels = board.labels.filter((l) => card.labelIds.includes(l.id)).map((l) => l.name);
      const note = options.draft ?? createMemoryFromCard({ ...card, memory: server ?? card.memory }, labels);
      const queue = store.getState().agents;
      const task = queue.bridgeConnected ? queue.bridgeTasks?.find((t) => t.cardId === card.id) : undefined;
      const newFindings = assignmentDrift(card, board.id, task)
        .filter((d) => !note.deviations?.some((saved) => saved.id === d.id));
      if (newFindings.length) note.deviations = [...(note.deviations ?? []), ...newFindings];
      if (action === 'approve') note.approvedAt = new Date().toISOString();
      if (action === 'revision' || action === 'retry') {
        const next = action === 'revision' ? (card.revisionCount ?? 0) + 1 : card.guardrails?.retryCount ?? 0;
        if (action === 'revision') note.revisionCount = next;
        note.deviations = [...(note.deviations ?? []), {
          id: `${action}-${card.currentRunId || card.id}-${next}`,
          kind: 'revision',
          observed: options.feedback || card.agentSummary || 'Người điều phối yêu cầu chạy lại.',
          expected: card.acceptanceCriteria,
          correction: action === 'revision' ? 'Trả lại chỉnh sửa theo phản hồi.' : 'Yêu cầu chạy lại.',
          prevention: 'Kiểm tra lại nguyên nhân và nộp bằng chứng mới cho bước liên quan.',
        }];
      }
      const response = await fetch('/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-trace-id': traceId },
        body: JSON.stringify({ ...note, expectedUpdatedAt: options.expectedUpdatedAt ?? server?.updatedAt ?? '' }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Lỗi Bộ nhớ HTTP ${response.status}.`);
      const saved: TaskMemory = data.memory;
      if (saved?.taskId !== card.id || (note.runId && saved.runId !== note.runId)) {
        throw new Error('Máy chủ chưa xác nhận đúng thẻ và lượt chạy.');
      }
      checkCard();
      traceClient('memory.saved', { traceId, taskId: card.id, runId: saved.runId ?? null });
      return saved;
    } catch (error) {
      traceClient('memory.save.failed', { traceId, taskId: card.id, runId: card.currentRunId }, 'warn');
      showToast(error instanceof Error ? error.message : 'Chưa lưu được Bộ nhớ.');
      return null;
    } finally {
      writingMemory.current.delete(card.id);
    }
  };

  const handleSaveMemory = async (cardId: string, draft: TaskMemory, expectedUpdatedAt: string) => {
    const card = getCurrentBoard()?.cards[cardId];
    if (!card) return null;
    const memory = await persistMemoryToServer(card, 'save', { draft, expectedUpdatedAt });
    if (!memory) return null;
    dispatch(updateCard({ cardId, patch: { memory, evidence: memory.evidence, evidenceEdits: undefined, activityText: 'đã lưu vào Bộ nhớ dài hạn' } }));
    showToast('Đã lưu vào Bộ nhớ dài hạn.');
    return memory;
  };

  const handleResolveApproach = async (cardId: string, action: 'approve' | 'skip', answers?: string) => {
    try {
      await pendingWorkspaceWrites();
      const { agents, workspaceSync } = store.getState();
      if (workspaceSync.dirty || workspaceSync.status === 'conflict') {
        throw new Error('Hãy đồng bộ các thay đổi của thẻ trước khi xử lý approach.');
      }
      const task = agents.bridgeTasks?.find((task) => task.cardId === cardId);
      const card = getCurrentBoard()?.cards[cardId];
      if (!task || !card || !checkReadyCheckout(card)) return false;
      const response = await fetch('/api/queue/approach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardId, runId: task.runId ?? null, action, answers }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Approach lỗi HTTP ${response.status}.`);
      await dispatch(refreshWorkspace());
      await syncWithBridge(false);
      showToast(action === 'skip' ? 'Đã bỏ qua approach. Worker sẽ nhận việc.' : result.task?.approach?.approvedAt
        ? 'Đã duyệt approach. Worker sẽ nhận việc.' : 'Phạm vi đã thay đổi. Worker sẽ soạn lại approach.');
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Chưa cập nhật được approach.');
      return false;
    }
  };

  const handleApproveCard = async (cardId: string) => {
    const board = getCurrentBoard();
    const card = board?.cards[cardId];
    const doneCol = board?.columns.find((c) => c.role === 'done');
    if (!board || !card) return;
    if (card.runSource === 'worker') {
      try {
        const response = await fetch('/api/queue', { cache: 'no-store' });
        if (!response.ok) throw new Error('Chưa xác nhận được lượt đang chờ duyệt.');
        const { tasks }: { tasks: BridgeTask[] } = await response.json();
        const task = tasks.find((item) => item.cardId === cardId && (!item.boardId || item.boardId === board.id));
        if (task?.runId === card.currentRunId && task?.preparingApproach) {
          dispatch(setBridgeStatus({ connected: true, tasks }));
          dispatch(setActiveCardId(cardId));
          return;
        }
        if (!task || task.runId !== card.currentRunId || task.status !== 'review') {
          throw new Error('Lượt triển khai hiện tại chưa ở Chờ duyệt.');
        }
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Chưa xác nhận được lượt đang chờ duyệt.');
        return;
      }
    }
    const memory = await persistMemoryToServer(card, 'approve');
    if (!memory) return;
    if (card.currentRunId && shouldMergeOnApproval(card, memory.evidence?.commit)) {
      try {
        const response = await fetch('/api/queue/merge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cardId, runId: card.currentRunId }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Merge lỗi HTTP ${response.status}.`);
        if (!result.mergeCommit || !result.destination) throw new Error('Máy chủ chưa xác nhận merge.');
        await dispatch(refreshWorkspace());
        showToast(`Đã merge ${result.mergeCommit} vào ${result.destination}.`);
      } catch (error) {
        const text = error instanceof Error ? error.message : 'Chưa xác nhận được kết quả merge.';
        dispatch(addCardAgentLog({ cardId, runId: card.currentRunId, status: 'review', text }));
        showToast(text);
      }
      return;
    }
    if (doneCol && card.columnId !== doneCol.id) {
      dispatch(
        moveCard({
          cardId,
          fromColumnId: card.columnId,
          toColumnId: doneCol.id,
          targetIndex: 0,
          skipHistory: true,
        })
      );
    }
    dispatch(
      updateCard({
        cardId,
        patch: {
          completed: true,
          agentStatus: 'review',
          memory,
          evidence: memory.evidence,
          evidenceEdits: undefined,
          activityText: 'đã duyệt hoàn tất và lưu Bộ nhớ dài hạn',
        },
      })
    );
    showToast(`Đã duyệt hoàn tất "${card.ticketKey || card.title}" và lưu vào Bộ nhớ.`);
  };

  const handleRequestRevision = async (cardId: string, feedback: string) => {
    const board = getCurrentBoard();
    const card = board?.cards[cardId];
    const readyCol = board?.columns.find((c) => c.role === 'ready');
    if (!board || !card) return false;
    if (!checkReadyCheckout(card)) return false;
    const memory = await persistMemoryToServer(card, 'revision', { feedback });
    if (!memory) return false;
    if (readyCol && card.columnId !== readyCol.id) {
      dispatch(
        moveCard({
          cardId,
          fromColumnId: card.columnId,
          toColumnId: readyCol.id,
          targetIndex: 0,
          skipHistory: true,
        })
      );
    }
    const nextRev = (card.revisionCount ?? 0) + 1;
    dispatch(
      updateCard({
        cardId,
        patch: {
          completed: false,
          agentStatus: 'queued',
          assignedAgentId: null,
          revisionCount: nextRev,
          revisionFeedback: feedback,
          memory,
          evidence: memory.evidence,
          evidenceEdits: undefined,
          activityText: `đã trả lại vòng sửa #${nextRev}: "${feedback}"`,
        },
      })
    );
    dispatch(
      addCardAgentLog({
        cardId,
        runId: card.currentRunId ?? null,
        status: 'queued',
        text: `Trả lại sửa vòng #${nextRev}: ${feedback}`,
      })
    );
    showToast(`Đã trả task về Ready (vòng sửa #${nextRev}).`);
    void syncWithBridge(false);
    return true;
  };

  const handleRetryCard = async (cardId: string) => {
    const board = getCurrentBoard();
    const card = board?.cards[cardId];
    const readyCol = board?.columns.find((c) => c.role === 'ready');
    if (!board || !card) return;
    if (!checkReadyCheckout(card)) return;
    const memory = await persistMemoryToServer(card, 'retry');
    if (!memory) return;
    if (readyCol && card.columnId !== readyCol.id) {
      dispatch(
        moveCard({
          cardId,
          fromColumnId: card.columnId,
          toColumnId: readyCol.id,
          targetIndex: 0,
          skipHistory: true,
        })
      );
    }
    dispatch(
      updateCard({
        cardId,
        patch: {
          agentStatus: 'queued',
          assignedAgentId: null,
          memory,
        },
      })
    );
    dispatch(
      addCardAgentLog({
        cardId,
        runId: card.currentRunId ?? null,
        status: 'queued',
        text: 'Đưa lại Ready để worker kiểm tra checkpoint của lượt trước.',
      })
    );
    showToast('Đã đưa vào Ready. Worker sẽ tiếp tục từ checkpoint còn hợp lệ.');
    void syncWithBridge(false);
  };

  const themeMeta = BOARD_THEMES[activeBoard.theme] || BOARD_THEMES.neutral;

  return (
    <div className="h-[100dvh] w-full flex overflow-hidden bg-[#F4F5F7] dark:bg-[#0C111D] text-slate-900 dark:text-slate-100">
      <Sidebar
        boards={boards}
        activeBoardId={activeBoard.id}
        open={sidebarOpen}
        theme={theme}
        onCloseMobile={() => {
          if (window.innerWidth < 1024) dispatch(setSidebarOpen(false));
        }}
        onSelectBoard={(id) => {
          dispatch(selectBoard(id));
          dispatch(resetFilters());
        }}
        onCreateBoard={() => dispatch(setBoardModal('create'))}
        onToggleStar={(id) => dispatch(toggleStarBoard(id))}
        onDeleteBoard={(id) => dispatch(setConfirmDeleteBoardId(id))}
        onToggleTheme={() => dispatch(toggleTheme())}
        onExport={() => {
          exportWorkspaceJSON({
            version: workspace.version,
            activeBoardId: workspace.activeBoardId,
            boards: workspace.boards,
            members: workspace.members,
            bridgeEventIds: workspace.bridgeEventIds,
          });
          showToast('Đã tải tệp sao lưu JSON.');
        }}
        onImport={handleImportFile}
      />

      <div className={`flex-1 min-w-0 flex flex-col overflow-hidden ${themeMeta.canvasClass}`}>
        <WorkspaceHeader
          board={activeBoard}
          sidebarOpen={sidebarOpen}
          notifications={notifications}
          unreadCount={unreadNotificationCount}
          onSelectNotification={(n) => {
            dispatch(markNotificationRead(n.id));
            dispatch(setActiveCardId(n.cardId));
          }}
          onMarkAllRead={() => dispatch(markAllNotificationsRead())}
          onClearNotifications={() => dispatch(clearNotifications())}
          onToggleSidebar={() => dispatch(toggleSidebar())}
          onToggleStar={() => dispatch(toggleStarBoard(activeBoard.id))}
          onEditBoard={() => dispatch(setBoardModal('edit'))}
          onOpenJiraImport={() => dispatch(setJiraModalOpen(true))}
          onNewCard={() => handleOpenNewCardModal()}
        />

        {(workspaceStatus === 'offline' || workspaceStatus === 'conflict' || workspaceStatus === 'invalid') && (
          <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <span>{workspaceStatus === 'conflict'
              ? 'Workspace trên server đã thay đổi. Bạn có thể sao lưu bản đang xem trước khi tải lại.'
              : workspaceStatus === 'invalid'
                ? 'Server từ chối dữ liệu workspace. Kiểm tra cổng bằng chứng, dữ liệu thẻ hoặc kích thước tệp sao lưu. Mỗi bước có doneGate cần SHA, đường dẫn hoặc URL trước khi sang Chờ duyệt hoặc Xong.'
                : 'Chưa đồng bộ được bảng, danh sách và lịch với server.'}</span>
            <button
              type="button"
              className="font-medium underline"
              onClick={() => {
                if (workspaceStatus !== 'conflict') {
                  dispatch(retryWorkspaceSync());
                } else if (window.confirm('Tải workspace từ server và bỏ bản chỉnh sửa chưa đồng bộ?')) {
                  dispatch(useServerWorkspace());
                }
              }}
            >
              {workspaceStatus === 'conflict' ? 'Tải bản trên server' : 'Thử đồng bộ lại'}
            </button>
          </div>
        )}

        <WorkspaceToolbar
          board={activeBoard}
          members={members}
          viewMode={viewMode}
          filters={filters}
          hasActiveFilters={hasActiveFilters}
          activeFilterCount={activeFilterCount}
          stats={boardStats}
          canUndo={canUndo}
          canRedo={canRedo}
          searchInputRef={searchInputRef}
          onChangeView={(mode) => dispatch(setViewMode(mode))}
          onUndo={() => {
            dispatch(undo());
            showToast('Đã hoàn tác thao tác.');
          }}
          onRedo={() => {
            dispatch(redo());
            showToast('Đã làm lại thao tác.');
          }}
          onSearchChange={(q) => dispatch(setSearchQuery(q))}
          onDueFilterChange={(val) => dispatch(setDueFilter(val))}
          onTogglePriority={(p) => dispatch(togglePriorityFilter(p))}
          onToggleLabel={(lid) => dispatch(toggleLabelFilter(lid))}
          onToggleAssignee={(mid) => dispatch(toggleAssigneeFilter(mid))}
          onResetFilters={() => dispatch(resetFilters())}
        />

        {viewMode === 'overview' && (
          <OverviewView
            agents={agents}
            onOpenCard={(cardId) => dispatch(setActiveCardId(cardId))}
            onAnswerDecision={handleAnswerDecision}
            onApproveCard={handleApproveCard}
            onRequestRevision={handleRequestRevision}
            onStopCard={(cardId) => handleStopCard(cardId)}
            onRetryCard={handleRetryCard}
            onSwitchView={(mode) => dispatch(setViewMode(mode))}
          />
        )}

        {viewMode === 'board' && (
          <BoardView
            board={activeBoard}
            members={members}
            agents={agents}
            visibleCardIds={visibleCardIds}
            hasActiveFilters={hasActiveFilters}
            onOpenCard={(cardId) => dispatch(setActiveCardId(cardId))}
            onAddCard={(colId, title, prio) =>
              dispatch(addCard({ id: createId('t'), columnId: colId, title, priority: prio, workflows }))
            }
            onToggleCardComplete={(cardId) => dispatch(toggleCardComplete(cardId))}
            onSendToReady={handleSendToReady}
            onMoveCard={handleMoveCard}
            onAddColumn={(title) => dispatch(addColumn({ title }))}
            onRenameColumn={(columnId, title) =>
              dispatch(renameColumn({ columnId, title }))
            }
            onUpdateColumnWip={(columnId, wipLimit) =>
              dispatch(updateColumnWip({ columnId, wipLimit }))
            }
            onSortColumn={(columnId, by) => {
              dispatch(sortColumn({ columnId, by }));
              showToast('Đã sắp xếp danh sách.');
            }}
            onDeleteColumn={(columnId) => {
              dispatch(deleteColumn(columnId));
              showToast('Đã xoá danh sách.');
            }}
            onMoveColumn={(fromIndex, toIndex) =>
              dispatch(moveColumn({ fromIndex, toIndex }))
            }
          />
        )}

        {viewMode === 'list' && (
          <ListView
            board={activeBoard}
            members={members}
            visibleCardIds={visibleCardIds}
            onOpenCard={(cardId) => dispatch(setActiveCardId(cardId))}
            onToggleCardComplete={(cardId) => dispatch(toggleCardComplete(cardId))}
            onMoveCardColumn={handleMoveCardToColumn}
            onNewCard={() => handleOpenNewCardModal()}
          />
        )}

        {viewMode === 'calendar' && (
          <CalendarView
            board={activeBoard}
            visibleCardIds={visibleCardIds}
            onOpenCard={(cardId) => dispatch(setActiveCardId(cardId))}
            onAddCardWithDate={(iso) => handleOpenNewCardModal(iso)}
            onSetCompletedCardsDueDate={(cardIds, dueDate) =>
              dispatch(setCompletedCardsDueDate({ boardId: activeBoard.id, cardIds, dueDate }))
            }
          />
        )}

        {viewMode === 'agents' && (
          <AgentPoolView
            board={activeBoard}
            agents={agents}
            queueOrder={queueOrder}
            autoDispatch={autoDispatch}
            readyTasks={readyTasks}
            runningTasks={runningTasks}
            bridgeConnected={bridgeConnected}
            managedWorkers={managedWorkers}
            onToggleAutoDispatch={(enabled) => {
              dispatch(setAutoDispatch(enabled));
              showToast(
                enabled
                  ? 'Đã bật tự động giao việc khi sang Ready.'
                  : 'Đã tắt tự động nhận việc. Worker sẽ không nhận thẻ mới sau khi đồng bộ.'
              );
            }}
            onDispatchNext={handleDispatchNext}
            onDispatchSpecific={(cardId, agentId) => {
              void syncWithBridge(false, { cardId, agentId });
            }}
            onCompleteAgentTask={handleCompleteAgentTask}
            onLogAgentProgress={(cardId, text) => {
              dispatch(addCardAgentLog({ cardId, text }));
              showToast('Đã ghi log tiến độ.');
            }}
            onTogglePauseAgent={(agentId) => dispatch(toggleAgentPaused(agentId))}
            onMoveAgentQueue={(agentId, direction) =>
              dispatch(moveAgentInQueue({ agentId, direction }))
            }
            onUpdateCommand={(agentId, template) =>
              dispatch(updateAgentCommand({ agentId, commandTemplate: template }))
            }
            onTogglePreferredLabel={(agentId, label) =>
              dispatch(toggleAgentPreferredLabel({ agentId, label }))
            }
            onToggleComplexityLevel={(agentId, level) =>
              dispatch(toggleAgentComplexityLevel({ agentId, level }))
            }
            onOpenCard={(cardId) => dispatch(setActiveCardId(cardId))}
            onSyncBridge={() => {
              dispatch(retryAgentSettings());
              void syncWithBridge(true);
            }}
            onCopyNotice={showToast}
          />
        )}

        {viewMode === 'workflows' && (
          <WorkflowCanvasView
            board={activeBoard}
            workflows={workflows}
            onCreateWorkflow={(name, description, accentColor) => {
              dispatch(createWorkflow({ name, description, accentColor }));
              showToast(`Đã tạo quy trình "${name}".`);
            }}
            onDeleteWorkflow={(workflowId) => {
              dispatch(deleteWorkflow(workflowId));
              showToast('Đã xoá quy trình.');
            }}
            onAddStep={(workflowId, title, stage, tool, doneGate) =>
              dispatch(addWorkflowStep({ workflowId, title, stage, tool, doneGate }))
            }
            onUpdateStep={(workflowId, stepId, patch) =>
              dispatch(updateWorkflowStep({ workflowId, stepId, patch }))
            }
            onRemoveStep={(workflowId, stepId) =>
              dispatch(removeWorkflowStep({ workflowId, stepId }))
            }
            onMoveStep={(workflowId, stepId, direction) =>
              dispatch(moveWorkflowStep({ workflowId, stepId, direction }))
            }
            onResetDefaults={() => {
              dispatch(resetDefaultWorkflows());
              showToast('Đã khôi phục các mẫu quy trình mặc định.');
            }}
          />
        )}

        {viewMode === 'memory' && (
          <MemoryView
            onOpenCard={(boardId, cardId) => {
              if (boardId !== activeBoard.id) {
                dispatch(selectBoard(boardId));
              }
              dispatch(setActiveCardId(cardId));
            }}
            onCopyNotice={showToast}
          />
        )}
      </div>

      {activeCard && (
        <CardModal
          board={activeBoard}
          card={activeCard}
          members={members}
          agents={agents}
          workflows={workflows}
          currentMemberId={currentMemberId}
          onClose={() => dispatch(setActiveCardId(null))}
          onPatchCard={(patch) => dispatch(updateCard({ cardId: activeCard.id, patch }))}
          onMoveColumn={(toColId) => handleMoveCardToColumn(activeCard.id, toColId)}
          onSendToReady={() => handleSendToReady(activeCard.id)}
          onDispatchCard={(agentId) => {
            void syncWithBridge(false, { cardId: activeCard.id, agentId });
          }}
          onStopCard={(reason) => handleStopCard(activeCard.id, reason)}
          onAskDecision={(question) => handleAskDecision(activeCard.id, question)}
          onAnswerDecision={(answer, resume) =>
            handleAnswerDecision(activeCard.id, answer, resume)
          }
          onApproveCard={() => handleApproveCard(activeCard.id)}
          onResolveApproach={(action, answers) => handleResolveApproach(activeCard.id, action, answers)}
          onRequestRevision={(feedback) => handleRequestRevision(activeCard.id, feedback)}
          onCompleteCard={(outcome, summary) => {
            const assigned =
              activeCard.assignedAgentId && isKnownAgentId(activeCard.assignedAgentId, agents)
                ? activeCard.assignedAgentId
                : queueOrder[0] || agents[0]?.id || 'codex';
            const uncheckedChecks = (activeCard.workflowSteps ?? []).filter(
              (s) => s.stage === 'check' && !resolvedStep(s)
            ).length;
            handleCompleteAgentTask(activeCard.id, assigned, outcome, summary);
            if (outcome === 'done' && uncheckedChecks > 0) {
              showToast(
                `Lưu ý: còn ${uncheckedChecks} bước kiểm tra sau code chưa được đánh dấu hoàn tất.`
              );
            }
          }}
          onSaveMemory={(memory, version) => handleSaveMemory(activeCard.id, memory, version)}
          onCopyNotice={showToast}
          onApplyWorkflow={(workflowId) => {
            const wf = workflows.find((w) => w.id === workflowId);
            if (!wf) return;
            dispatch(
              applyWorkflowToCard({
                cardId: activeCard.id,
                workflowId: wf.id,
                workflowName: wf.name,
                steps: instantiateWorkflowSteps(wf),
              })
            );
            showToast(`Đã áp dụng quy trình "${wf.name}".`);
          }}
          onUpdateWorkflowStep={(stepId, patch) =>
            dispatch(
              updateCardWorkflowStep({
                cardId: activeCard.id,
                stepId,
                ...patch,
              })
            )
          }
          onAddWorkflowStep={(title, stage, tool, doneGate) =>
            dispatch(
              addCardWorkflowStep({
                cardId: activeCard.id,
                title,
                stage,
                tool,
                doneGate,
              })
            )
          }
          onRemoveWorkflowStep={(stepId) =>
            dispatch(removeCardWorkflowStep({ cardId: activeCard.id, stepId }))
          }
          onAddChecklistItem={(text) =>
            dispatch(addChecklistItem({ cardId: activeCard.id, text }))
          }
          onToggleChecklistItem={(itemId) =>
            dispatch(toggleChecklistItem({ cardId: activeCard.id, itemId }))
          }
          onRemoveChecklistItem={(itemId) =>
            dispatch(removeChecklistItem({ cardId: activeCard.id, itemId }))
          }
          onAddComment={(text) => dispatch(addComment({ cardId: activeCard.id, text }))}
          onDeleteComment={(commentId) =>
            dispatch(deleteComment({ cardId: activeCard.id, commentId }))
          }
          onDuplicate={() => {
            const newCardId = createId('t');
            dispatch(duplicateCard({ sourceCardId: activeCard.id, newCardId }));
            dispatch(setActiveCardId(newCardId));
            showToast('Đã nhân bản thẻ công việc.');
          }}
          onDelete={() => {
            dispatch(deleteCard(activeCard.id));
            dispatch(setActiveCardId(null));
            showToast('Đã xoá công việc.');
          }}
          onCreateLabel={(label: Label) => dispatch(createLabel(label))}
        />
      )}

      {boardModal && (
        <BoardModal
          mode={boardModal}
          initialBoard={boardModal === 'edit' ? activeBoard : undefined}
          onClose={() => dispatch(setBoardModal(null))}
          onSubmit={handleCreateOrEditBoard}
        />
      )}

      {jiraModalOpen && (
        <JiraImportModal
          board={activeBoard}
          onClose={() => dispatch(setJiraModalOpen(false))}
          onImport={handleImportJiraTickets}
          onSyncBridge={() => void syncWithBridge(true)}
          onCopyNotice={showToast}
        />
      )}

      {boardToDelete && (
        <ConfirmDialog
          title={`Xoá bảng "${boardToDelete.title}"?`}
          description={`Toàn bộ danh sách và ${Object.keys(boardToDelete.cards).length} công việc bên trong sẽ bị xoá khỏi trình duyệt này.`}
          confirmLabel="Xoá bảng"
          onCancel={() => dispatch(setConfirmDeleteBoardId(null))}
          onConfirm={() => {
            dispatch(deleteBoard(boardToDelete.id));
            dispatch(setConfirmDeleteBoardId(null));
            showToast('Đã xoá bảng dự án.');
          }}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}

export default function KanbanWorkspace() {
  return (
    <Provider store={store}>
      <KanbanWorkspaceInner />
    </Provider>
  );
}
