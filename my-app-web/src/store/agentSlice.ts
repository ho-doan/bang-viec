import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { BridgeTask } from '@/lib/workflowReview';
import type { AgentCliKey, CliAgent, Complexity } from '@/types/kanban';

export interface AgentSliceState {
  agents: CliAgent[];
  queueOrder: AgentCliKey[];
  autoDispatch: boolean;
  bridgeRevision: number;
  bridgeConnected: boolean;
  bridgeTasks?: BridgeTask[];
  lastSyncAt: string | null;
  settingsSync: AgentSettingsSync;
}

export interface AgentSettings {
  autoDispatch: boolean;
  queueOrder: AgentCliKey[];
  agents: Array<Pick<CliAgent, 'id' | 'commandTemplate' | 'preferredLabels'> & {
    complexityLevels: Complexity[];
    paused: boolean;
    model: string | null;
    cliMode?: 'native' | 'restricted';
  }>;
}

export interface AgentSettingsSync {
  projectId: string | null;
  revision: number | null;
  dirty: boolean;
  importPending: boolean;
  status: 'loading' | 'ready' | 'saving' | 'offline' | 'conflict';
}

const initialSync: AgentSettingsSync = {
  projectId: null, revision: null, dirty: false, importPending: false, status: 'loading',
};

const DEFAULT_AGENTS: CliAgent[] = [
  {
    id: 'codex',
    name: 'Codex CLI',
    cliBin: 'codex',
    commandTemplate: 'codex exec --model gpt-6-luna "{{prompt}}"',
    model: 'gpt-6-luna',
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
    id: 'codex-sol',
    name: 'Codex Sol',
    cliBin: 'codex',
    commandTemplate: 'codex exec --model gpt-6.2-sol "{{prompt}}"',
    model: 'gpt-6.2-sol',
    preferredLabels: ['Backend', 'Hiệu năng', 'Lỗi cần sửa'],
    complexityLevels: ['medium', 'complex'],
    roleHint: 'Chạy gpt-6.2-sol qua Codex CLI',
    status: 'queued',
    currentCardId: null,
    completedCount: 0,
    lastRunAt: null,
    accentColor: '#0369A1',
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

const DEFAULT_ORDER: AgentCliKey[] = ['codex', 'cursor', 'kiro', 'claude', 'antigravity', 'codex-sol'];
const AGENT_STORAGE_KEY = 'bangviec_agents_v2';
const LEGACY_AGENT_STORAGE_KEY = 'bangviec_agents_v1';

export function getAgentSettings(state: AgentSliceState): AgentSettings {
  const agents = state.agents.map((agent) => ({
    id: agent.id,
    commandTemplate: agent.commandTemplate,
    preferredLabels: agent.preferredLabels,
    complexityLevels: agent.complexityLevels ?? ['medium'],
    paused: agent.paused ?? agent.status === 'paused',
    model: agent.model ?? null,
    cliMode: agent.cliMode === 'restricted' ? 'restricted' as const : 'native' as const,
  }));
  const enabled = agents.filter((agent) => !agent.paused).map((agent) => agent.id);
  const queueOrder = [...new Set([...state.queueOrder, ...enabled])].filter((id) => enabled.includes(id));
  return { autoDispatch: state.autoDispatch, queueOrder, agents };
}

export function loadAgentState(): AgentSliceState {
  const fallback: AgentSliceState = {
    agents: DEFAULT_AGENTS,
    queueOrder: DEFAULT_ORDER,
    autoDispatch: true,
    bridgeRevision: 0,
    bridgeConnected: false,
    lastSyncAt: null,
    settingsSync: initialSync,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = window.localStorage.getItem(AGENT_STORAGE_KEY);
    const raw = saved ?? window.localStorage.getItem(LEGACY_AGENT_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AgentSliceState>;
    if (!Array.isArray(parsed.agents) || parsed.agents.length === 0) return fallback;
    const persistedAgents = parsed.agents;
    const mergedAgents = DEFAULT_AGENTS.map((def) => {
      const a = persistedAgents.find((profile) => profile.id === def.id);
      if (!a) return def;
      return {
        ...def,
        ...a,
        commandTemplate: a.id === 'codex' && a.commandTemplate === 'codex exec "{{prompt}}"'
          ? def.commandTemplate : a.commandTemplate,
        paused: a.paused ?? a.status === 'paused',
        complexityLevels:
          Array.isArray(a.complexityLevels) && a.complexityLevels.length > 0
            ? a.complexityLevels
            : def.complexityLevels,
        roleHint: a.roleHint || def.roleHint,
      };
    });
    const queue = parsed.queueOrder?.join(',') === 'codex,claude,antigravity,kiro,cursor' && !saved
      ? DEFAULT_ORDER : parsed.queueOrder;
    return {
      agents: mergedAgents,
      queueOrder: [...new Set([...(Array.isArray(queue) ? queue : DEFAULT_ORDER), ...DEFAULT_ORDER])]
        .filter((id) => mergedAgents.some((agent) => agent.id === id && agent.status === 'queued')),
      autoDispatch: typeof parsed.autoDispatch === 'boolean' ? parsed.autoDispatch : true,
      bridgeRevision: 0,
      bridgeConnected: false,
      lastSyncAt: null,
      settingsSync: { ...initialSync, importPending: !saved, ...parsed.settingsSync, status: 'loading' },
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
        settingsSync: state.settingsSync,
      })
    );
  } catch {
    // Ignore storage errors
  }
}

const initialState: AgentSliceState = {
  agents: DEFAULT_AGENTS,
  queueOrder: DEFAULT_ORDER,
  autoDispatch: true,
  bridgeRevision: 0,
  bridgeConnected: false,
  lastSyncAt: null,
  settingsSync: initialSync,
};

export const agentSlice = createSlice({
  name: 'agents',
  initialState,
  reducers: {
    hydrateAgents(state, action: PayloadAction<AgentSliceState>) {
      state.agents = action.payload.agents;
      state.queueOrder = action.payload.queueOrder;
      state.autoDispatch = action.payload.autoDispatch;
      state.settingsSync = action.payload.settingsSync;
    },

    agentSettingsSyncChanged(state, action: PayloadAction<Partial<AgentSettingsSync>>) {
      Object.assign(state.settingsSync, action.payload);
    },

    agentSettingsReceived(state, action: PayloadAction<AgentSettings>) {
      const { autoDispatch, agents, queueOrder } = action.payload;
      state.autoDispatch = autoDispatch;
      for (const profile of agents) {
        const agent = state.agents.find(({ id }) => id === profile.id);
        if (!agent) continue;
        Object.assign(agent, profile);
        if (agent.status !== 'running') agent.status = profile.paused ? 'paused' : 'queued';
      }
      state.queueOrder = queueOrder.filter((id) => state.agents.some((agent) => agent.id === id && agent.status === 'queued'));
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
      agent.status = agent.paused || agent.status === 'paused' ? 'paused' : 'queued';
      state.queueOrder = state.queueOrder.filter((id) => id !== agent.id);
      if (agent.status === 'queued') state.queueOrder.push(agent.id);
    },

    toggleAgentPaused(state, action: PayloadAction<AgentCliKey>) {
      const agent = state.agents.find((a) => a.id === action.payload);
      if (!agent) return;
      if (agent.status === 'running') return; // Release current task first
      if (agent.status === 'paused') {
        agent.status = 'queued';
        agent.paused = false;
        if (!state.queueOrder.includes(agent.id)) {
          state.queueOrder.push(agent.id);
        }
      } else {
        agent.status = 'paused';
        agent.paused = true;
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

    updateAgentCliMode(
      state,
      action: PayloadAction<{ agentId: AgentCliKey; cliMode: 'native' | 'restricted' }>
    ) {
      const agent = state.agents.find((a) => a.id === action.payload.agentId);
      if (!agent) return;
      agent.cliMode = action.payload.cliMode;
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
      action: PayloadAction<{ connected: boolean; revision?: number; tasks?: BridgeTask[] }>
    ) {
      state.bridgeConnected = action.payload.connected;
      state.bridgeTasks = action.payload.tasks;
      if (typeof action.payload.revision === 'number') {
        state.bridgeRevision = action.payload.revision;
      }
      state.lastSyncAt = new Date().toISOString();
    },
  },
});

export const {
  hydrateAgents,
  agentSettingsSyncChanged,
  agentSettingsReceived,
  setAutoDispatch,
  assignAgentToCard,
  releaseAgentAndRequeue,
  toggleAgentPaused,
  moveAgentInQueue,
  updateAgentCommand,
  updateAgentCliMode,
  toggleAgentPreferredLabel,
  toggleAgentComplexityLevel,
  setBridgeStatus,
} = agentSlice.actions;

export default agentSlice.reducer;
