export type Priority = 'low' | 'medium' | 'high' | 'urgent';

export type Complexity = 'trivial' | 'simple' | 'medium' | 'complex';

export type BoardTheme = 'neutral' | 'slate' | 'cobalt' | 'emerald' | 'amber' | 'rose';

export type ViewMode = 'overview' | 'board' | 'list' | 'calendar' | 'agents' | 'workflows' | 'memory';

export type WorkflowStage = 'prep' | 'code' | 'check' | 'ship';

export type WorkflowStepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'failed';

export interface WorkflowTemplateStep {
  id: string;
  title: string;
  stage: WorkflowStage;
  tool: string;
  doneGate: string;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  accentColor: string;
  steps: WorkflowTemplateStep[];
  capabilities?: WorkflowCapabilities;
}

export interface WorkflowCapabilities {
  skills: string[];
  mcp: WorkflowTool[];
}

export interface WorkflowTool {
  server: string;
  tool: string;
  access: 'read' | 'approval';
}

export interface CardWorkflowStep {
  id: string;
  runId?: string | null;
  title: string;
  stage: WorkflowStage;
  tool: string;
  doneGate: string;
  status: WorkflowStepStatus;
  note?: string;
  evidence?: string;
  updatedBy?: string | null;
  updatedAt?: string | null;
}

export type ColumnRole = 'backlog' | 'ready' | 'running' | 'review' | 'done' | 'custom';

export type CardAgentStatus =
  | 'idle'
  | 'queued'
  | 'assigned'
  | 'running'
  | 'needs_decision'
  | 'review'
  | 'failed'
  | 'stopped';

export type AgentPoolStatus = 'queued' | 'running' | 'paused';

export type AgentCliKey = 'codex' | 'codex-sol' | 'claude' | 'antigravity' | 'kiro' | 'cursor';

export interface TaskGuardrails {
  timeoutMinutes: number;
  maxCostUsd: number;
  maxRetries: number;
  retryCount: number;
}

export interface TaskPermissions {
  autoEdit: boolean;
  autoRunTest: boolean;
  askBeforeDelete: boolean;
  askBeforePush: boolean;
  askBeforeDeploy: boolean;
}

export interface TaskEvidence {
  prUrl: string;
  diffSummary: string;
  testLog: string;
  testCommand?: string;
  testExitCode?: number | null;
  testedCommit?: string;
  testRecordedAt?: string | null;
  testStale?: boolean;
  commit?: string;
  diff?: string;
}

export interface AppNotification {
  id: string;
  cardId: string;
  ticketKey?: string | null;
  title: string;
  message: string;
  kind: 'decision' | 'review' | 'error' | 'stopped';
  read: boolean;
  createdAt: string;
}

export interface AgentLogEntry {
  id: string;
  taskId?: string;
  runId?: string | null;
  text: string;
  createdAt: string;
}

export interface CliAgent {
  id: AgentCliKey;
  name: string;
  cliBin: string;
  commandTemplate: string;
  model?: string | null;
  paused?: boolean;
  cliMode?: 'native' | 'restricted';
  preferredLabels: string[];
  complexityLevels?: Complexity[];
  roleHint?: string;
  status: AgentPoolStatus;
  currentCardId: string | null;
  completedCount: number;
  lastRunAt: string | null;
  accentColor: string;
}

export interface Member {
  id: string;
  name: string;
  role: string;
  avatarUrl: string;
  initials: string;
  tone: string;
}

export interface Label {
  id: string;
  name: string;
  color: string;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface Comment {
  id: string;
  authorId: string;
  text: string;
  createdAt: string;
}

export interface ActivityItem {
  id: string;
  authorId: string;
  text: string;
  createdAt: string;
}

export type DeviationKind = 'coordination' | 'execution' | 'workflow' | 'revision';

export interface Deviation {
  id: string;
  kind: DeviationKind;
  observed: string;
  expected?: string;
  runId?: string | null;
  agentId?: string | null;
  recordedAt?: string;
  evidence?: string;
  cause?: string;
  correction?: string;
  reopen?: boolean;
  prevention?: string;
  verification?: string;
  verifiedAt?: string | null;
  verifiedRunId?: string | null;
}

export interface TaskMemory {
  id: string;
  taskId: string;
  runId?: string | null;
  ticketKey?: string | null;
  title: string;
  repoUrl?: string | null;
  taskBranch?: string | null;
  labels: string[];
  agentId?: string | null;
  workSummary?: string;
  runStatus?: CardAgentStatus | null;
  resultSummary?: string;
  handoff?: string;
  workflowId?: string | null;
  workflowSteps?: CardWorkflowStep[];
  mermaidBefore?: string;
  mermaidAfter?: string;
  deviations?: Deviation[];
  approach: string;
  decisionCriteria: string;
  flowBefore: string;
  flowAfter: string;
  lessons: string;
  evidence?: TaskEvidence;
  revisionCount?: number;
  approvedAt: string;
  updatedAt: string;
}

export interface Card {
  id: string;
  columnId: string;
  ticketKey?: string | null;
  source?: 'manual' | 'jira' | 'agent';
  title: string;
  description: string;
  repoUrl?: string | null;
  baseBranch?: string | null;
  taskBranch?: string | null;
  acceptanceCriteria?: string;
  priority: Priority;
  complexity?: Complexity;
  labelIds: string[];
  assigneeIds: string[];
  dueDate: string | null;
  completed: boolean;
  coverColor: string | null;
  checklist: ChecklistItem[];
  comments: Comment[];
  activities: ActivityItem[];
  agentStatus?: CardAgentStatus;
  assignedAgentId?: string | null;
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
  evidenceRunId?: string | null;
  evidenceEdits?: Partial<TaskEvidence>;
  memory?: TaskMemory | null;
  agentLogs?: AgentLogEntry[];
  workflowId?: string | null;
  workflowSteps?: CardWorkflowStep[];
  createdAt: string;
  updatedAt: string;
}

export interface Column {
  id: string;
  title: string;
  role?: ColumnRole;
  wipLimit: number | null;
  cardIds: string[];
}

export interface Board {
  id: string;
  title: string;
  description: string;
  theme: BoardTheme;
  starred: boolean;
  columns: Column[];
  cards: Record<string, Card>;
  labels: Label[];
  updatedAt: string;
  createdAt: string;
}

export interface WorkspaceState {
  version: number;
  activeBoardId: string;
  boards: Board[];
  members: Member[];
  bridgeEventIds?: string[];
}

export interface FilterState {
  query: string;
  priorities: Priority[];
  labelIds: string[];
  assigneeIds: string[];
  dueFilter: 'all' | 'overdue' | 'today' | 'week' | 'completed';
}

export const PRIORITY_META: Record<
  Priority,
  { label: string; shortLabel: string; dotColor: string; textClass: string }
> = {
  low: {
    label: 'Thấp',
    shortLabel: 'Thấp',
    dotColor: '#64748B',
    textClass: 'text-slate-600 dark:text-slate-400',
  },
  medium: {
    label: 'Trung bình',
    shortLabel: 'Vừa',
    dotColor: '#2557D6',
    textClass: 'text-[#1E46B0] dark:text-blue-400',
  },
  high: {
    label: 'Cao',
    shortLabel: 'Cao',
    dotColor: '#D97706',
    textClass: 'text-amber-700 dark:text-amber-400',
  },
  urgent: {
    label: 'Khẩn cấp',
    shortLabel: 'Khẩn cấp',
    dotColor: '#DC2626',
    textClass: 'text-red-700 dark:text-red-400',
  },
};

export const COMPLEXITY_META: Record<
  Complexity,
  { label: string; shortLabel: string; hint: string; dotColor: string; textClass: string }
> = {
  trivial: {
    label: 'Nhẹ',
    shortLabel: 'Nhẹ',
    hint: '1–2 file, tài liệu, đổi chữ hoặc chỉnh CSS nhỏ',
    dotColor: '#64748B',
    textClass: 'text-slate-600 dark:text-slate-400',
  },
  simple: {
    label: 'Đơn giản',
    shortLabel: 'Đơn giản',
    hint: 'Bug rõ nguyên nhân, component nhỏ, test đơn lẻ',
    dotColor: '#0D9488',
    textClass: 'text-teal-700 dark:text-teal-400',
  },
  medium: {
    label: 'Trung bình',
    shortLabel: 'Vừa',
    hint: 'Tính năng nhiều file, nối API + UI, refactor vừa',
    dotColor: '#2557D6',
    textClass: 'text-[#1E46B0] dark:text-blue-400',
  },
  complex: {
    label: 'Phức tạp',
    shortLabel: 'Phức tạp',
    hint: 'Kiến trúc lớn, race-condition, hiệu năng, bảo mật',
    dotColor: '#B45309',
    textClass: 'text-amber-700 dark:text-amber-400',
  },
};

export const AGENT_STATUS_META: Record<
  CardAgentStatus,
  { label: string; colorClass: string }
> = {
  idle: { label: 'Chưa giao', colorClass: 'text-slate-500 dark:text-slate-400' },
  queued: { label: 'Chờ Agent', colorClass: 'text-amber-700 dark:text-amber-400' },
  assigned: { label: 'Đã giao thủ công', colorClass: 'text-amber-700 dark:text-amber-400' },
  running: { label: 'Agent đang chạy', colorClass: 'text-[#1E46B0] dark:text-blue-400' },
  needs_decision: {
    label: 'Cần bạn quyết định',
    colorClass: 'text-orange-700 dark:text-orange-400',
  },
  review: { label: 'Xong · Chờ duyệt', colorClass: 'text-emerald-700 dark:text-emerald-400' },
  failed: { label: 'Lỗi thực thi', colorClass: 'text-red-700 dark:text-red-400' },
  stopped: { label: 'Đã dừng', colorClass: 'text-slate-600 dark:text-slate-300' },
};

export const COLUMN_ROLE_META: Record<
  ColumnRole,
  { label: string; hint: string }
> = {
  backlog: { label: 'Backlog', hint: 'Nơi AI Agent nạp yêu cầu / ticket vào' },
  ready: { label: 'Ready', hint: 'Kéo vào đây để xếp hàng cho Agent CLI' },
  running: { label: 'Đang xử lý', hint: 'Việc đã giao thủ công hoặc worker đã nhận' },
  review: { label: 'Chờ duyệt', hint: 'Agent đã xong và tự quay lại hàng đợi' },
  done: { label: 'Hoàn thành', hint: 'Đã kiểm duyệt xong' },
  custom: { label: 'Tuỳ chỉnh', hint: 'Danh sách tự tạo' },
};

export const WORKFLOW_STAGE_META: Record<
  WorkflowStage,
  { label: string; shortLabel: string; accent: string; textClass: string }
> = {
  prep: {
    label: 'Chuẩn bị & Phân tích',
    shortLabel: 'Chuẩn bị',
    accent: '#475569',
    textClass: 'text-slate-600 dark:text-slate-400',
  },
  code: {
    label: 'Thực thi code',
    shortLabel: 'Code',
    accent: '#2557D6',
    textClass: 'text-[#1E46B0] dark:text-blue-400',
  },
  check: {
    label: 'Kiểm tra sau code',
    shortLabel: 'Kiểm tra',
    accent: '#D97706',
    textClass: 'text-amber-700 dark:text-amber-400',
  },
  ship: {
    label: 'Bàn giao & Duyệt',
    shortLabel: 'Bàn giao',
    accent: '#059669',
    textClass: 'text-emerald-700 dark:text-emerald-400',
  },
};

export const WORKFLOW_STEP_STATUS_META: Record<
  WorkflowStepStatus,
  { label: string; textClass: string }
> = {
  pending: { label: 'Chờ', textClass: 'text-slate-500 dark:text-slate-400' },
  running: { label: 'Đang làm', textClass: 'text-[#1E46B0] dark:text-blue-400' },
  done: { label: 'Xong', textClass: 'text-emerald-700 dark:text-emerald-400' },
  skipped: { label: 'Bỏ qua', textClass: 'text-slate-400 dark:text-slate-500' },
  failed: { label: 'Lỗi', textClass: 'text-red-700 dark:text-red-400' },
};

export const BOARD_THEMES: Record<
  BoardTheme,
  { label: string; swatch: string; canvasClass: string }
> = {
  neutral: {
    label: 'Xám trung tính',
    swatch: '#E5E7EB',
    canvasClass: 'bg-[#F4F5F7] dark:bg-[#0C111D]',
  },
  slate: {
    label: 'Xanh đá',
    swatch: '#CBD5E1',
    canvasClass: 'bg-[#EDF1F5] dark:bg-[#0E1525]',
  },
  cobalt: {
    label: 'Xanh dương nhạt',
    swatch: '#BFDBFE',
    canvasClass: 'bg-[#EFF4FB] dark:bg-[#0D1629]',
  },
  emerald: {
    label: 'Xanh ngọc nhạt',
    swatch: '#A7F3D0',
    canvasClass: 'bg-[#EEF6F3] dark:bg-[#0B1A16]',
  },
  amber: {
    label: 'Vàng cát nhạt',
    swatch: '#FDE68A',
    canvasClass: 'bg-[#F8F4EC] dark:bg-[#19140B]',
  },
  rose: {
    label: 'Đất nhạt',
    swatch: '#FECDD3',
    canvasClass: 'bg-[#F7F0F1] dark:bg-[#1A1014]',
  },
};

export const LABEL_SWATCHES = [
  { name: 'Xanh dương', color: '#2557D6' },
  { name: 'Xanh lá', color: '#16A34A' },
  { name: 'Hổ phách', color: '#D97706' },
  { name: 'Đỏ trầm', color: '#DC2626' },
  { name: 'Xanh cổ vịt', color: '#0D9488' },
  { name: 'Chàm', color: '#4F46E5' },
  { name: 'Xám đá', color: '#475569' },
  { name: 'Hồng mận', color: '#BE185D' },
];

export const COVER_SWATCHES = [
  { label: 'Không có', color: null },
  { label: 'Xanh lam', color: '#2557D6' },
  { label: 'Xanh ngọc', color: '#0F766E' },
  { label: 'Xanh lá', color: '#15803D' },
  { label: 'Hổ phách', color: '#B45309' },
  { label: 'Đỏ trầm', color: '#B91C1C' },
  { label: 'Xám chì', color: '#334155' },
];
