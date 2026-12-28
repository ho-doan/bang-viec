import { createSlice, current, type PayloadAction } from '@reduxjs/toolkit';
import type {
  AgentCliKey,
  Board,
  BoardTheme,
  Card,
  CardAgentStatus,
  CardWorkflowStep,
  ColumnRole,
  Complexity,
  Label,
  Priority,
  TaskEvidence,
  TaskGuardrails,
  TaskMemory,
  TaskPermissions,
  WorkflowStage,
  WorkflowTemplate,
  WorkflowStepStatus,
  WorkspaceState,
} from '@/types/kanban';
import { createSeedWorkspace } from '@/data/seed';
import {
  workflowForNewCard,
  inferWorkflowIdFromCard,
  instantiateWorkflowSteps,
} from '@/data/workflows';
import { inferComplexityFromCard } from '@/lib/complexity';
import {
  buildTaskBranch,
  checkoutReadinessIssue,
  requiresCheckoutTarget,
  createEmptyEvidence,
  DEFAULT_TASK_GUARDRAILS,
  DEFAULT_TASK_PERMISSIONS,
} from '@/lib/taskMeta';
import { createId } from '@/lib/storage';
import type { ParsedJiraTicket } from '@/lib/jiraParser';

const MAX_HISTORY = 25;

const PRIORITY_WEIGHT: Record<Priority, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
};

interface HistorySnapshot {
  boards: Board[];
  activeBoardId: string;
}

export interface WorkspaceSliceState extends WorkspaceState {
  hydrated: boolean;
  past: HistorySnapshot[];
  future: HistorySnapshot[];
}

const seed = createSeedWorkspace();

const initialState: WorkspaceSliceState = {
  ...seed,
  hydrated: false,
  past: [],
  future: [],
};

function pushHistory(state: WorkspaceSliceState) {
  const snapshot: HistorySnapshot = {
    boards: structuredClone(current(state.boards)),
    activeBoardId: state.activeBoardId,
  };
  state.past.push(snapshot);
  if (state.past.length > MAX_HISTORY) {
    state.past.shift();
  }
  state.future = [];
}

function getActiveBoard(state: WorkspaceSliceState): Board | undefined {
  return state.boards.find((b) => b.id === state.activeBoardId) || state.boards[0];
}

function getCurrentMemberId(state: WorkspaceSliceState): string {
  return state.members[0]?.id || 'm_ha';
}

function appendAgentLog(
  card: Card,
  text: string,
  now: string,
  runId?: string | null
) {
  if (!card.agentLogs) card.agentLogs = [];
  card.agentLogs.unshift({
    id: createId('log'),
    taskId: card.id,
    runId: runId !== undefined ? runId : card.currentRunId ?? null,
    text,
    createdAt: now,
  });
  card.agentLogs = card.agentLogs.slice(0, 60);
}

export interface CardPatch {
  title?: string;
  description?: string;
  ticketKey?: string | null;
  repoUrl?: string | null;
  baseBranch?: string | null;
  taskBranch?: string | null;
  acceptanceCriteria?: string;
  priority?: Priority;
  complexity?: Complexity;
  dueDate?: string | null;
  completed?: boolean;
  coverColor?: string | null;
  labelIds?: string[];
  assigneeIds?: string[];
  agentStatus?: CardAgentStatus;
  assignedAgentId?: AgentCliKey | null;
  agentBranch?: string | null;
  agentSummary?: string | null;
  currentRunId?: string | null;
  runSource?: 'worker' | 'manual';
  runStartedAt?: string | null;
  skipApproach?: boolean;
  guardrails?: TaskGuardrails;
  permissions?: TaskPermissions;
  decisionQuestion?: string | null;
  decisionAnswer?: string | null;
  revisionCount?: number;
  revisionFeedback?: string | null;
  evidence?: TaskEvidence;
  evidenceEdits?: Partial<TaskEvidence>;
  memory?: TaskMemory | null;
  workflowSteps?: CardWorkflowStep[];
  activityText?: string;
}

export const workspaceSlice = createSlice({
  name: 'workspace',
  initialState,
  reducers: {
    hydrateWorkspace(state, action: PayloadAction<WorkspaceState>) {
      state.version = action.payload.version;
      state.activeBoardId = action.payload.activeBoardId;
      state.boards = action.payload.boards;
      state.members = action.payload.members;
      state.bridgeEventIds = action.payload.bridgeEventIds;
      state.hydrated = true;
      state.past = [];
      state.future = [];
    },

    rememberBridgeEvents(state, action: PayloadAction<string[]>) {
      const ids = new Set([...(state.bridgeEventIds ?? []), ...action.payload]);
      state.bridgeEventIds = [...ids].slice(-300);
    },

    undo(state) {
      const previous = state.past.pop();
      if (!previous) return;
      state.future.push({
        boards: structuredClone(current(state.boards)),
        activeBoardId: state.activeBoardId,
      });
      state.boards = previous.boards;
      state.activeBoardId = previous.activeBoardId;
    },

    redo(state) {
      const next = state.future.pop();
      if (!next) return;
      state.past.push({
        boards: structuredClone(current(state.boards)),
        activeBoardId: state.activeBoardId,
      });
      state.boards = next.boards;
      state.activeBoardId = next.activeBoardId;
    },

    selectBoard(state, action: PayloadAction<string>) {
      if (state.boards.some((b) => b.id === action.payload)) {
        state.activeBoardId = action.payload;
      }
    },

    createBoard(
      state,
      action: PayloadAction<{ title: string; description: string; theme: BoardTheme }>
    ) {
      pushHistory(state);
      const now = new Date().toISOString();
      const newBoardId = createId('b');
      const newBoard: Board = {
        id: newBoardId,
        title: action.payload.title,
        description: action.payload.description,
        theme: action.payload.theme,
        starred: false,
        createdAt: now,
        updatedAt: now,
        labels: [
          { id: createId('l'), name: 'Giao diện', color: '#2557D6' },
          { id: createId('l'), name: 'Backend', color: '#0D9488' },
          { id: createId('l'), name: 'Kiểm thử', color: '#D97706' },
          { id: createId('l'), name: 'Lỗi cần sửa', color: '#DC2626' },
          { id: createId('l'), name: 'Tài liệu', color: '#475569' },
        ],
        columns: [
          { id: createId('c'), title: 'Backlog', role: 'backlog', wipLimit: null, cardIds: [] },
          { id: createId('c'), title: 'Sẵn sàng (Ready)', role: 'ready', wipLimit: null, cardIds: [] },
          { id: createId('c'), title: 'Đang xử lý', role: 'running', wipLimit: 3, cardIds: [] },
          { id: createId('c'), title: 'Chờ duyệt', role: 'review', wipLimit: null, cardIds: [] },
          { id: createId('c'), title: 'Hoàn thành', role: 'done', wipLimit: null, cardIds: [] },
        ],
        cards: {},
      };
      state.boards.push(newBoard);
      state.activeBoardId = newBoardId;
    },

    editBoard(
      state,
      action: PayloadAction<{ title: string; description: string; theme: BoardTheme }>
    ) {
      const board = getActiveBoard(state);
      if (!board) return;
      pushHistory(state);
      board.title = action.payload.title;
      board.description = action.payload.description;
      board.theme = action.payload.theme;
      board.updatedAt = new Date().toISOString();
    },

    toggleStarBoard(state, action: PayloadAction<string>) {
      const board = state.boards.find((b) => b.id === action.payload);
      if (!board) return;
      board.starred = !board.starred;
      board.updatedAt = new Date().toISOString();
    },

    deleteBoard(state, action: PayloadAction<string>) {
      if (state.boards.length <= 1) return;
      pushHistory(state);
      const remaining = state.boards.filter((b) => b.id !== action.payload);
      state.boards = remaining;
      if (state.activeBoardId === action.payload) {
        state.activeBoardId = remaining[0].id;
      }
    },

    addColumn(state, action: PayloadAction<{ title: string; role?: ColumnRole }>) {
      const board = getActiveBoard(state);
      if (!board) return;
      pushHistory(state);
      board.columns.push({
        id: createId('col'),
        title: action.payload.title,
        role: action.payload.role ?? 'custom',
        wipLimit: null,
        cardIds: [],
      });
      board.updatedAt = new Date().toISOString();
    },

    renameColumn(state, action: PayloadAction<{ columnId: string; title: string }>) {
      const board = getActiveBoard(state);
      const col = board?.columns.find((c) => c.id === action.payload.columnId);
      if (!board || !col) return;
      pushHistory(state);
      col.title = action.payload.title;
      board.updatedAt = new Date().toISOString();
    },

    updateColumnWip(
      state,
      action: PayloadAction<{ columnId: string; wipLimit: number | null }>
    ) {
      const board = getActiveBoard(state);
      const col = board?.columns.find((c) => c.id === action.payload.columnId);
      if (!board || !col) return;
      col.wipLimit = action.payload.wipLimit;
      board.updatedAt = new Date().toISOString();
    },

    sortColumn(
      state,
      action: PayloadAction<{ columnId: string; by: 'priority' | 'dueDate' | 'title' }>
    ) {
      const board = getActiveBoard(state);
      const col = board?.columns.find((c) => c.id === action.payload.columnId);
      if (!board || !col) return;
      pushHistory(state);
      const { by } = action.payload;
      col.cardIds.sort((idA, idB) => {
        const a = board.cards[idA];
        const b = board.cards[idB];
        if (!a || !b) return 0;
        if (by === 'priority') return PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
        if (by === 'dueDate') {
          if (!a.dueDate && !b.dueDate) return 0;
          if (!a.dueDate) return 1;
          if (!b.dueDate) return -1;
          return a.dueDate.localeCompare(b.dueDate);
        }
        return a.title.localeCompare(b.title, 'vi');
      });
      board.updatedAt = new Date().toISOString();
    },

    deleteColumn(state, action: PayloadAction<string>) {
      const board = getActiveBoard(state);
      if (!board) return;
      const target = board.columns.find((c) => c.id === action.payload);
      if (!target) return;
      pushHistory(state);
      for (const cid of target.cardIds) {
        delete board.cards[cid];
      }
      board.columns = board.columns.filter((c) => c.id !== action.payload);
      board.updatedAt = new Date().toISOString();
    },

    moveColumn(state, action: PayloadAction<{ fromIndex: number; toIndex: number }>) {
      const board = getActiveBoard(state);
      if (!board) return;
      const { fromIndex, toIndex } = action.payload;
      if (fromIndex === toIndex) return;
      pushHistory(state);
      const [moved] = board.columns.splice(fromIndex, 1);
      if (!moved) return;
      board.columns.splice(toIndex, 0, moved);
      board.updatedAt = new Date().toISOString();
    },

    addCard(
      state,
      action: PayloadAction<{
        id: string;
        columnId: string;
        title: string;
        priority?: Priority;
        dueDate?: string | null;
        ticketKey?: string | null;
        source?: 'manual' | 'jira';
        workflows?: WorkflowTemplate[];
      }>
    ) {
      const board = getActiveBoard(state);
      const col = board?.columns.find((c) => c.id === action.payload.columnId);
      if (!board || !col) return;
      pushHistory(state);
      const now = new Date().toISOString();
      const defaultWfId = inferWorkflowIdFromCard([], action.payload.title);
      const defaultWf = workflowForNewCard(defaultWfId, action.payload.workflows);
      const newCard: Card = {
        id: action.payload.id,
        columnId: action.payload.columnId,
        ticketKey: action.payload.ticketKey ?? null,
        source: action.payload.source ?? 'manual',
        title: action.payload.title,
        description: '',
        repoUrl: null,
        baseBranch: 'main',
        taskBranch: buildTaskBranch(
          action.payload.ticketKey,
          action.payload.title,
          action.payload.id
        ),
        acceptanceCriteria: '',
        priority: action.payload.priority ?? 'medium',
        complexity: inferComplexityFromCard(
          action.payload.priority ?? 'medium',
          [],
          action.payload.title
        ),
        labelIds: [],
        assigneeIds: [],
        dueDate: action.payload.dueDate ?? null,
        completed: false,
        coverColor: null,
        checklist: [],
        comments: [],
        activities: [
          {
            id: createId('ac'),
            authorId: getCurrentMemberId(state),
            text: `đã thêm thẻ vào ${col.title}`,
            createdAt: now,
          },
        ],
        agentStatus: col.role === 'ready' ? 'queued' : 'idle',
        assignedAgentId: null,
        agentBranch: null,
        agentSummary: null,
        currentRunId: null,
        runStartedAt: null,
        guardrails: { ...DEFAULT_TASK_GUARDRAILS },
        permissions: { ...DEFAULT_TASK_PERMISSIONS },
        decisionQuestion: null,
        decisionAnswer: null,
        revisionCount: 0,
        revisionFeedback: null,
        evidence: createEmptyEvidence(),
        agentLogs: [],
        workflowId: defaultWf?.id ?? null,
        workflowSteps: defaultWf ? instantiateWorkflowSteps(defaultWf) : [],
        createdAt: now,
        updatedAt: now,
      };
      board.cards[newCard.id] = newCard;
      col.cardIds.push(newCard.id);
      board.updatedAt = now;
    },

    importJiraTickets(
      state,
      action: PayloadAction<{
        tickets: Array<
          ParsedJiraTicket & {
            cardId?: string;
            source?: 'jira' | 'agent';
            workflowId?: string;
            steps?: CardWorkflowStep[];
            complexity?: Complexity;
            repoUrl?: string | null;
            baseBranch?: string | null;
            taskBranch?: string | null;
            acceptanceCriteria?: string;
          }
        >;
        targetColumnId: string;
        sourceAgent?: string;
        workflows?: WorkflowTemplate[];
      }>
    ) {
      const board = getActiveBoard(state);
      const target = board?.columns.find((c) => c.id === action.payload.targetColumnId);
      if (!board || !target || action.payload.tickets.length === 0) return;
      const backlog = board.columns.find((c) => c.role === 'backlog');
      const addedAny = action.payload.tickets.some((t) => !t.cardId || !board.cards[t.cardId]);
      if (!addedAny) return;
      pushHistory(state);
      const now = new Date().toISOString();
      const sourceLabel = action.payload.sourceAgent?.trim();

      for (const t of action.payload.tickets) {
        if (t.cardId && board.cards[t.cardId]) continue;
        const source: Card['source'] = t.source ?? (t.ticketKey ? 'jira' : sourceLabel ? 'agent' : 'manual');
        const checkout = { source, repoUrl: t.repoUrl, baseBranch: t.baseBranch };
        const col = target.role === 'ready' && checkoutReadinessIssue(checkout) ? backlog : target;
        if (!col) continue;

        const labelIds: string[] = [];
        for (const rawName of t.labels) {
          const found = board.labels.find(
            (l) => l.name.toLowerCase() === rawName.toLowerCase()
          );
          if (found) {
            labelIds.push(found.id);
          } else {
            const newLbl: Label = {
              id: createId('l'),
              name: rawName,
              color: '#475569',
            };
            board.labels.push(newLbl);
            labelIds.push(newLbl.id);
          }
        }

        const cardId = t.cardId || createId('ag');
        const activityText = sourceLabel
          ? `được nạp bởi ${sourceLabel} vào ${col.title}`
          : `đã nạp từ danh sách bên ngoài vào ${col.title}`;

        const inferredWfId = t.workflowId ?? inferWorkflowIdFromCard(t.labels, t.title);
        const inferredWf = workflowForNewCard(inferredWfId, action.payload.workflows);

        board.cards[cardId] = {
          id: cardId,
          columnId: col.id,
          ticketKey: t.ticketKey,
          source,
          title: t.title,
          description: t.description,
          repoUrl: t.repoUrl ?? null,
          baseBranch: t.baseBranch ?? (requiresCheckoutTarget(checkout) ? null : 'main'),
          taskBranch:
            t.taskBranch || buildTaskBranch(t.ticketKey, t.title, cardId),
          acceptanceCriteria: t.acceptanceCriteria ?? '',
          priority: t.priority,
          complexity:
            t.complexity ?? inferComplexityFromCard(t.priority, t.labels, t.title),
          labelIds,
          assigneeIds: [],
          dueDate: null,
          completed: false,
          coverColor: null,
          checklist: [],
          comments: [],
          activities: [
            {
              id: createId('ac'),
              authorId: getCurrentMemberId(state),
              text: activityText,
              createdAt: now,
            },
          ],
          agentStatus: col.role === 'ready' ? 'queued' : 'idle',
          assignedAgentId: null,
          agentBranch: null,
          agentSummary: null,
          currentRunId: null,
          runStartedAt: null,
          guardrails: { ...DEFAULT_TASK_GUARDRAILS },
          permissions: { ...DEFAULT_TASK_PERMISSIONS },
          decisionQuestion: null,
          decisionAnswer: null,
          revisionCount: 0,
          revisionFeedback: null,
          evidence: createEmptyEvidence(),
          agentLogs: sourceLabel
            ? [
                {
                  id: createId('log'),
                  taskId: cardId,
                  runId: null,
                  text: `Nạp vào bảng từ nguồn ${sourceLabel}.`,
                  createdAt: now,
                },
              ]
            : [],
          workflowId: t.workflowId ?? inferredWf?.id ?? null,
          workflowSteps: t.steps ?? (inferredWf ? instantiateWorkflowSteps(inferredWf) : []),
          createdAt: now,
          updatedAt: now,
        };
        col.cardIds.push(cardId);
      }
      board.updatedAt = now;
    },

    updateCard(state, action: PayloadAction<{ cardId: string; patch: CardPatch }>) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload.cardId];
      if (!board || !card) return;
      const { activityText, ...fields } = action.payload.patch;
      const now = new Date().toISOString();
      Object.assign(card, fields);
      if ('evidence' in fields) card.evidenceRunId = card.currentRunId ?? null;
      card.updatedAt = now;
      if (activityText) {
        card.activities.unshift({
          id: createId('ac'),
          authorId: getCurrentMemberId(state),
          text: activityText,
          createdAt: now,
        });
      }
      board.updatedAt = now;
    },

    setCompletedCardsDueDate(
      state,
      action: PayloadAction<{ boardId: string; cardIds: string[]; dueDate: string }>
    ) {
      if (state.activeBoardId !== action.payload.boardId) return;
      const board = state.boards.find((item) => item.id === action.payload.boardId);
      if (!board) return;
      const eligibleCards = action.payload.cardIds
        .map((cardId) => board.cards[cardId])
        .filter((card) => card?.completed && !card.dueDate);
      if (eligibleCards.length === 0) return;
      pushHistory(state);
      const now = new Date().toISOString();
      for (const card of eligibleCards) {
        card.dueDate = action.payload.dueDate;
        card.updatedAt = now;
      }
      board.updatedAt = now;
    },

    addCardAgentLog(
      state,
      action: PayloadAction<{
        cardId: string;
        text: string;
        status?: CardAgentStatus;
        runId?: string | null;
      }>
    ) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload.cardId];
      if (!board || !card) return;
      const now = new Date().toISOString();
      appendAgentLog(card, action.payload.text, now, action.payload.runId);
      if (action.payload.status) {
        card.agentStatus = action.payload.status;
      }
      card.updatedAt = now;
      board.updatedAt = now;
    },

    toggleCardComplete(state, action: PayloadAction<string>) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload];
      if (!board || !card) return;
      pushHistory(state);
      card.completed = !card.completed;
      card.updatedAt = new Date().toISOString();
      board.updatedAt = card.updatedAt;
    },

    moveCard(
      state,
      action: PayloadAction<{
        cardId: string;
        fromColumnId: string;
        toColumnId: string;
        targetIndex: number;
        skipHistory?: boolean;
      }>
    ) {
      const board = getActiveBoard(state);
      if (!board) return;
      const { cardId, fromColumnId, toColumnId, targetIndex, skipHistory } = action.payload;
      const card = board.cards[cardId];
      const fromCol = board.columns.find((c) => c.id === fromColumnId);
      const toCol = board.columns.find((c) => c.id === toColumnId);
      if (!card || !fromCol || !toCol) return;
      if (toCol.role === 'ready' && checkoutReadinessIssue(card)) return;

      if (!skipHistory) pushHistory(state);
      if (fromColumnId === toColumnId) {
        const currentIdx = fromCol.cardIds.indexOf(cardId);
        if (currentIdx === -1) return;
        const nextIds = fromCol.cardIds.filter((id) => id !== cardId);
        const adjustedIdx =
          currentIdx < targetIndex ? Math.max(0, targetIndex - 1) : targetIndex;
        nextIds.splice(Math.min(adjustedIdx, nextIds.length), 0, cardId);
        fromCol.cardIds = nextIds;
      } else {
        fromCol.cardIds = fromCol.cardIds.filter((id) => id !== cardId);
        const nextIds = toCol.cardIds.filter((id) => id !== cardId);
        nextIds.splice(Math.min(targetIndex, nextIds.length), 0, cardId);
        toCol.cardIds = nextIds;
        card.columnId = toColumnId;

        const now = new Date().toISOString();
        if (toCol.role === 'ready') {
          card.completed = false;
          card.agentStatus = 'queued';
          card.assignedAgentId = null;
          appendAgentLog(card, 'Đã đưa vào hàng đợi Sẵn sàng (Ready) chờ Agent nhận việc.', now);
        } else if (toCol.role === 'backlog') {
          card.completed = false;
          card.agentStatus = 'idle';
          card.assignedAgentId = null;
        } else if (toCol.role === 'done') {
          card.completed = true;
          card.agentStatus = 'review';
        } else if (fromCol.role === 'done') {
          card.completed = false;
        }

        card.activities.unshift({
          id: createId('ac'),
          authorId: getCurrentMemberId(state),
          text: `đã chuyển từ ${fromCol.title} sang ${toCol.title}`,
          createdAt: now,
        });
        card.updatedAt = now;
      }
      board.updatedAt = new Date().toISOString();
    },

    duplicateCard(
      state,
      action: PayloadAction<{ sourceCardId: string; newCardId: string }>
    ) {
      const board = getActiveBoard(state);
      const src = board?.cards[action.payload.sourceCardId];
      if (!board || !src) return;
      const col = board.columns.find((c) => c.id === src.columnId);
      if (!col) return;
      pushHistory(state);
      const now = new Date().toISOString();
      const copy: Card = {
        ...structuredClone(current(src)),
        id: action.payload.newCardId,
        title: `${src.title} (Bản sao)`,
        checklist: src.checklist.map((i) => ({ ...i, id: createId('ck') })),
        comments: [],
        agentLogs: [],
        assignedAgentId: null,
        agentStatus: col.role === 'ready' ? 'queued' : 'idle',
        activities: [
          {
            id: createId('ac'),
            authorId: getCurrentMemberId(state),
            text: 'đã nhân bản thẻ công việc',
            createdAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };
      board.cards[copy.id] = copy;
      const idx = col.cardIds.indexOf(src.id);
      col.cardIds.splice(idx + 1, 0, copy.id);
      board.updatedAt = now;
    },

    deleteCard(state, action: PayloadAction<string>) {
      const board = getActiveBoard(state);
      if (!board || !board.cards[action.payload]) return;
      pushHistory(state);
      delete board.cards[action.payload];
      for (const col of board.columns) {
        col.cardIds = col.cardIds.filter((id) => id !== action.payload);
      }
      board.updatedAt = new Date().toISOString();
    },

    createLabel(state, action: PayloadAction<Label>) {
      const board = getActiveBoard(state);
      if (!board) return;
      board.labels.push(action.payload);
      board.updatedAt = new Date().toISOString();
    },

    addChecklistItem(state, action: PayloadAction<{ cardId: string; text: string }>) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload.cardId];
      if (!board || !card) return;
      card.checklist.push({ id: createId('ck'), text: action.payload.text, done: false });
      card.updatedAt = new Date().toISOString();
      board.updatedAt = card.updatedAt;
    },

    toggleChecklistItem(
      state,
      action: PayloadAction<{ cardId: string; itemId: string }>
    ) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload.cardId];
      const item = card?.checklist.find((i) => i.id === action.payload.itemId);
      if (!board || !card || !item) return;
      item.done = !item.done;
      card.updatedAt = new Date().toISOString();
      board.updatedAt = card.updatedAt;
    },

    removeChecklistItem(
      state,
      action: PayloadAction<{ cardId: string; itemId: string }>
    ) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload.cardId];
      if (!board || !card) return;
      card.checklist = card.checklist.filter((i) => i.id !== action.payload.itemId);
      card.updatedAt = new Date().toISOString();
      board.updatedAt = card.updatedAt;
    },

    addComment(state, action: PayloadAction<{ cardId: string; text: string }>) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload.cardId];
      if (!board || !card) return;
      const now = new Date().toISOString();
      card.comments.unshift({
        id: createId('cm'),
        authorId: getCurrentMemberId(state),
        text: action.payload.text,
        createdAt: now,
      });
      card.updatedAt = now;
      board.updatedAt = now;
    },

    deleteComment(
      state,
      action: PayloadAction<{ cardId: string; commentId: string }>
    ) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload.cardId];
      if (!board || !card) return;
      card.comments = card.comments.filter((c) => c.id !== action.payload.commentId);
      card.updatedAt = new Date().toISOString();
      board.updatedAt = card.updatedAt;
    },

    applyWorkflowToCard(
      state,
      action: PayloadAction<{
        cardId: string;
        workflowId: string;
        steps: CardWorkflowStep[];
        workflowName?: string;
      }>
    ) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload.cardId];
      if (!board || !card) return;
      const now = new Date().toISOString();
      card.workflowId = action.payload.workflowId;
      card.workflowSteps = action.payload.steps;
      appendAgentLog(
        card,
        `Đã áp dụng quy trình "${action.payload.workflowName || action.payload.workflowId}" (${action.payload.steps.length} bước).`,
        now
      );
      card.updatedAt = now;
      board.updatedAt = now;
    },

    updateCardWorkflowStep(
      state,
      action: PayloadAction<{
        cardId: string;
        stepId?: string;
        stepIndex?: number;
        status?: WorkflowStepStatus;
        note?: string;
        evidence?: string;
        updatedBy?: string | null;
        runId?: string | null;
        updatedAt?: string;
      }>
    ) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload.cardId];
      if (!board || !card || !Array.isArray(card.workflowSteps)) return;
      const step = action.payload.stepId
        ? card.workflowSteps.find((s) => s.id === action.payload.stepId)
        : typeof action.payload.stepIndex === 'number' ? card.workflowSteps[action.payload.stepIndex] : undefined;
      if (!step) return;
      const now = new Date().toISOString();
      if (action.payload.runId && card.currentRunId && action.payload.runId !== card.currentRunId) return;
      if (action.payload.status) {
        if (action.payload.runId || action.payload.status === 'pending' || action.payload.status === 'running') {
          step.note = '';
          step.evidence = '';
        }
        step.status = action.payload.status;
      }
      step.runId = action.payload.runId ?? card.currentRunId ?? null;
      if (typeof action.payload.note === 'string') step.note = action.payload.note;
      if (typeof action.payload.evidence === 'string') step.evidence = action.payload.evidence;
      if (action.payload.updatedBy !== undefined) step.updatedBy = action.payload.updatedBy;
      step.updatedAt = action.payload.updatedAt ?? now;
      card.updatedAt = now;
      board.updatedAt = now;
    },

    addCardWorkflowStep(
      state,
      action: PayloadAction<{
        cardId: string;
        title: string;
        stage: WorkflowStage;
        tool?: string;
        doneGate?: string;
      }>
    ) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload.cardId];
      if (!board || !card) return;
      if (!card.workflowSteps) card.workflowSteps = [];
      card.workflowSteps.push({
        id: createId('cst'),
        title: action.payload.title.trim(),
        stage: action.payload.stage,
        tool: action.payload.tool?.trim() || '',
        doneGate: action.payload.doneGate?.trim() || '',
        status: 'pending',
        note: '',
        updatedBy: null,
        updatedAt: null,
      });
      card.updatedAt = new Date().toISOString();
      board.updatedAt = card.updatedAt;
    },

    removeCardWorkflowStep(
      state,
      action: PayloadAction<{ cardId: string; stepId: string }>
    ) {
      const board = getActiveBoard(state);
      const card = board?.cards[action.payload.cardId];
      if (!board || !card || !card.workflowSteps) return;
      card.workflowSteps = card.workflowSteps.filter((s) => s.id !== action.payload.stepId);
      card.updatedAt = new Date().toISOString();
      board.updatedAt = card.updatedAt;
    },
  },
});

export const {
  hydrateWorkspace,
  rememberBridgeEvents,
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
  setCompletedCardsDueDate,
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
  removeCardWorkflowStep,
} = workspaceSlice.actions;

export default workspaceSlice.reducer;
