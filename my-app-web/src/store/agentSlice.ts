import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { AgentCliKey, CliAgent, Complexity } from '@/types/kanban';

export interface AgentSliceState {
  agents: CliAgent[];
  queueOrder: AgentCliKey[];
  autoDispatch: boolean;
  bridgeRevision: number;
  bridgeConnected: boolean;
  lastSyncAt: string | null;
}

const DEFAULT_AGENTS: CliAgent[] = [
  {
    id: 'codex',
    name: 'Codex CLI',
    cliBin: 'codex',
    commandTemplate: 'codex exec "{{prompt}}"',
    preferredLabels: ['Backend', 'Hiệu năng', 'Lỗi cần sửa'],
    complexityLevels: ['medium', 'complex'],
    roleHint: 'Mạnh về logic sâu, backend, refactor & test',
    status: 'queued',
    currentCardId: null,
    completedCount: 3,
    lastRunAt: null,
    accentColor: '#0F766E',
  },
  {
    id: 'claude',
    name: 'Claude Code',
    cliBin: 'claude',
    commandTemplate: 'claude -p "{{prompt}}"',
    preferredLabels: ['Kiểm thử', 'Tài liệu', 'Backend'],
    complexityLevels: ['simple', 'medium', 'complex'],
    roleHint: 'Mạnh về phân tích kiến trúc, review & bug khó',
    status: 'queued',
    currentCardId: null,
    completedCount: 5,
    lastRunAt: null,
    accentColor: '#B45309',
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    cliBin: 'antigravity',
    commandTemplate: 'antigravity run "{{prompt}}"',
    preferredLabels: ['Giao diện', 'Hiệu năng'],
    complexityLevels: ['simple', 'medium'],
    roleHint: 'Cân bằng cho tính năng full-stack UI nhiều file',
    status: 'queued',
    currentCardId: null,
    completedCount: 2,
    lastRunAt: null,
    accentColor: '#4F46E5',
  },
  {
    id: 'kiro',
    name: 'Kiro CLI',
    cliBin: 'kiro-cli',
    commandTemplate: 'kiro-cli chat --no-interactive "{{prompt}}"',
    preferredLabels: ['Tài liệu', 'Kiểm thử'],
    complexityLevels: ['trivial', 'simple'],
    roleHint: 'Phù hợp task gọn, tài liệu, spec & chỉnh nhỏ',
    status: 'queued',
    currentCardId: null,
    completedCount: 1,
    lastRunAt: null,
    accentColor: '#2557D6',
  },
  {
    id: 'cursor',
    name: 'Cursor Agent',
    cliBin: 'cursor-agent',
    commandTemplate: 'cursor-agent -p "{{prompt}}"',
    preferredLabels: ['Giao diện', 'Lỗi cần sửa'],
    complexityLevels: ['trivial', 'simple', 'medium'],
    roleHint: 'Nhanh cho sửa UI, bug cục bộ & lặp nhanh',
    status: 'queued',
    currentCardId: null,
    completedCount: 4,
    lastRunAt: null,
    accentColor: '#334155',
  },
];

const AGENT_STORAGE_KEY = 'bangviec_agents_v1';

export function loadAgentState(): AgentSliceState {
  const fallback: AgentSliceState = {
    agents: DEFAULT_AGENTS,
    queueOrder: DEFAULT_AGENTS.map((a) => a.id),
    autoDispatch: true,
    bridgeRevision: 0,
    bridgeConnected: false,
    lastSyncAt: null,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(AGENT_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AgentSliceState>;
    if (!Array.isArray(parsed.agents) || parsed.agents.length === 0) return fallback;
    const mergedAgents = parsed.agents.map((a) => {
      const def = DEFAULT_AGENTS.find((d) => d.id === a.id);
      return {
        ...a,
        complexityLevels:
          Array.isArray(a.complexityLevels) && a.complexityLevels.length > 0
            ? a.complexityLevels
            : def?.complexityLevels ?? ['simple', 'medium'],
        roleHint: a.roleHint || def?.roleHint || '',
      };
    });
    return {
      agents: mergedAgents,
      queueOrder: Array.isArray(parsed.queueOrder)
        ? parsed.queueOrder
        : mergedAgents.filter((a) => a.status === 'queued').map((a) => a.id),
      autoDispatch: typeof parsed.autoDispatch === 'boolean' ? parsed.autoDispatch : true,
      bridgeRevision: 0,
      bridgeConnected: false,
      lastSyncAt: null,
    };
  } catch {
    return fallback;
  }
}

export function saveAgentState(state: AgentSliceState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      AGENT_STORAGE_KEY,
      JSON.stringify({
        agents: state.agents,
        queueOrder: state.queueOrder,
        autoDispatch: state.autoDispatch,
      })
    );
  } catch {
    // Ignore storage errors
  }
}

const initialState: AgentSliceState = {
  agents: DEFAULT_AGENTS,
  queueOrder: DEFAULT_AGENTS.map((a) => a.id),
  autoDispatch: true,
  bridgeRevision: 0,
  bridgeConnected: false,
  lastSyncAt: null,
};

export const agentSlice = createSlice({
  name: 'agents',
  initialState,
  reducers: {
    hydrateAgents(state, action: PayloadAction<AgentSliceState>) {
      state.agents = action.payload.agents;
      state.queueOrder = action.payload.queueOrder;
      state.autoDispatch = action.payload.autoDispatch;
    },

    setAutoDispatch(state, action: PayloadAction<boolean>) {
      state.autoDispatch = action.payload;
    },

    assignAgentToCard(
      state,
      action: PayloadAction<{ agentId: AgentCliKey; cardId: string }>
    ) {
      const agent = state.agents.find((a) => a.id === action.payload.agentId);
      if (!agent) return;
      agent.status = 'running';
      agent.currentCardId = action.payload.cardId;
      agent.lastRunAt = new Date().toISOString();
      state.queueOrder = state.queueOrder.filter((id) => id !== agent.id);
    },

    releaseAgentAndRequeue(
      state,
      action: PayloadAction<{ agentId: AgentCliKey; completed: boolean }>
    ) {
      const agent = state.agents.find((a) => a.id === action.payload.agentId);
      if (!agent) return;
      agent.currentCardId = null;
      agent.lastRunAt = new Date().toISOString();
      if (action.payload.completed) {
        agent.completedCount += 1;
      }
      if (agent.status !== 'paused') {
        agent.status = 'queued';
        state.queueOrder = state.queueOrder.filter((id) => id !== agent.id);
        state.queueOrder.push(agent.id);
      }
    },

    toggleAgentPaused(state, action: PayloadAction<AgentCliKey>) {
      const agent = state.agents.find((a) => a.id === action.payload);
      if (!agent) return;
      if (agent.status === 'running') return; // Release current task first
      if (agent.status === 'paused') {
        agent.status = 'queued';
        if (!state.queueOrder.includes(agent.id)) {
          state.queueOrder.push(agent.id);
        }
      } else {
        agent.status = 'paused';
        state.queueOrder = state.queueOrder.filter((id) => id !== agent.id);
      }
    },

    moveAgentInQueue(
      state,
      action: PayloadAction<{ agentId: AgentCliKey; direction: 'up' | 'down' }>
    ) {
      const idx = state.queueOrder.indexOf(action.payload.agentId);
      if (idx === -1) return;
      const targetIdx = action.payload.direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= state.queueOrder.length) return;
      const [item] = state.queueOrder.splice(idx, 1);
      state.queueOrder.splice(targetIdx, 0, item);
    },

    updateAgentCommand(
      state,
      action: PayloadAction<{ agentId: AgentCliKey; commandTemplate: string }>
    ) {
      const agent = state.agents.find((a) => a.id === action.payload.agentId);
      if (!agent) return;
      agent.commandTemplate = action.payload.commandTemplate;
    },

    toggleAgentPreferredLabel(
      state,
      action: PayloadAction<{ agentId: AgentCliKey; label: string }>
    ) {
      const agent = state.agents.find((a) => a.id === action.payload.agentId);
      if (!agent) return;
      const exists = agent.preferredLabels.includes(action.payload.label);
      agent.preferredLabels = exists
        ? agent.preferredLabels.filter((l) => l !== action.payload.label)
        : [...agent.preferredLabels, action.payload.label];
    },

    toggleAgentComplexityLevel(
      state,
      action: PayloadAction<{ agentId: AgentCliKey; level: Complexity }>
    ) {
      const agent = state.agents.find((a) => a.id === action.payload.agentId);
      if (!agent) return;
      const currentLevels = agent.complexityLevels ?? [];
      const exists = currentLevels.includes(action.payload.level);
      if (exists && currentLevels.length <= 1) return; // keep at least one tier
      agent.complexityLevels = exists
        ? currentLevels.filter((lv) => lv !== action.payload.level)
        : [...currentLevels, action.payload.level];
    },

    setBridgeStatus(
      state,
      action: PayloadAction<{ connected: boolean; revision?: number }>
    ) {
      state.bridgeConnected = action.payload.connected;
      if (typeof action.payload.revision === 'number') {
        state.bridgeRevision = action.payload.revision;
      }
      state.lastSyncAt = new Date().toISOString();
    },
  },
});

export const {
  hydrateAgents,
  setAutoDispatch,
  assignAgentToCard,
  releaseAgentAndRequeue,
  toggleAgentPaused,
  moveAgentInQueue,
  updateAgentCommand,
  toggleAgentPreferredLabel,
  toggleAgentComplexityLevel,
  setBridgeStatus,
} = agentSlice.actions;

export default agentSlice.reducer;
