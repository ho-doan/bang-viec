import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Terminal,
} from 'lucide-react';
import type { AgentCliKey, Board, Card, CliAgent, Complexity } from '@/types/kanban';
import { COMPLEXITY_META } from '@/types/kanban';
import { COMPLEXITY_ORDER, getAgentMatchScore } from '@/lib/complexity';
import { buildAgentCommand } from '@/lib/jiraParser';
import { isManualAssignment } from '@/lib/workflowReview';
import { updateAgentCliMode } from '@/store/agentSlice';
import { retryAgentSettings, useServerAgentSettings } from '@/store/agentSettingsSync';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { PriorityIndicator } from '@/components/shared';
import { ResearchReviewPanel } from './ResearchReviewPanel';

interface AgentPoolViewProps {
  board: Board;
  agents: CliAgent[];
  queueOrder: AgentCliKey[];
  autoDispatch: boolean;
  readyTasks: Card[];
  runningTasks: Card[];
  bridgeConnected: boolean;
  managedWorkers: boolean;
  onToggleAutoDispatch: (enabled: boolean) => void;
  onDispatchNext: () => void;
  onDispatchSpecific: (cardId: string, agentId: AgentCliKey) => void;
  onCompleteAgentTask: (cardId: string, agentId: AgentCliKey, outcome: 'done' | 'failed', summary?: string) => void;
  onLogAgentProgress: (cardId: string, text: string) => void;
  onTogglePauseAgent: (agentId: AgentCliKey) => void;
  onMoveAgentQueue: (agentId: AgentCliKey, direction: 'up' | 'down') => void;
  onUpdateCommand: (agentId: AgentCliKey, template: string) => void;
  onTogglePreferredLabel: (agentId: AgentCliKey, label: string) => void;
  onToggleComplexityLevel: (agentId: AgentCliKey, level: Complexity) => void;
  onOpenCard: (cardId: string) => void;
  onSyncBridge: () => void;
  onCopyNotice: (msg: string) => void;
}

export function AgentPoolView({
  board,
  agents,
  queueOrder,
  autoDispatch,
  readyTasks,
  runningTasks,
  bridgeConnected,
  managedWorkers,
  onToggleAutoDispatch,
  onDispatchNext,
  onDispatchSpecific,
  onCompleteAgentTask,
  onLogAgentProgress,
  onTogglePauseAgent,
  onMoveAgentQueue,
  onUpdateCommand,
  onTogglePreferredLabel,
  onToggleComplexityLevel,
  onOpenCard,
  onSyncBridge,
  onCopyNotice,
}: AgentPoolViewProps) {
  const dispatch = useAppDispatch();
  const settingsStatus = useAppSelector((state) => state.agents.settingsSync.status);
  const queueTasks = useAppSelector((state) => state.agents.bridgeTasks);
  const [editingAgentId, setEditingAgentId] = useState<AgentCliKey | null>(null);
  const [progressDrafts, setProgressDrafts] = useState<Record<string, string>>({});
  const [summaryDrafts, setSummaryDrafts] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const copyText = async (id: string, text: string, notice: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onCopyNotice(notice);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      onCopyNotice('Không thể sao chép tự động.');
    }
  };

  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const queuedAgents = queueOrder
    .map((id) => agentMap.get(id))
    .filter((a): a is CliAgent => Boolean(a && a.status === 'queued'));
  const activeAgents = agents.filter((a) => a.status === 'running');
  const runningAgentIds = new Set(runningTasks.map((card) => card.assignedAgentId));
  const pausedAgents = agents.filter((a) => a.status === 'paused');

  const orderedAgents = [...activeAgents, ...queuedAgents, ...pausedAgents];

  return (
    <div className="flex-1 overflow-auto board-scroll px-4 sm:px-6 py-5">
      <div className="max-w-[1280px] mx-auto space-y-6">
        {/* Top Orchestration Bar */}
        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <h2 className="text-[17px] font-display font-bold tracking-tight text-slate-900 dark:text-white">
              Điều phối hàng đợi CLI Agent
            </h2>
            <p className="text-[13px] text-slate-500 dark:text-slate-400 tabular-nums">
              {queuedAgents.length} chờ việc · {runningAgentIds.size} đang chạy ·{' '}
              {readyTasks.length} Ready · {bridgeConnected ? 'API đã nối' : 'Chưa nối API'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[12.5px] text-slate-700 dark:text-slate-200 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={autoDispatch}
                onChange={(e) => onToggleAutoDispatch(e.target.checked)}
                className="accent-[#2557D6] w-3.5 h-3.5"
              />
              <span>Tự động nhận việc khi sang Ready</span>
            </label>

            <button
              type="button"
              onClick={onSyncBridge}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Đồng bộ API</span>
            </button>

            <button
              type="button"
              disabled={readyTasks.length === 0 || queuedAgents.length === 0}
              onClick={onDispatchNext}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12.5px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0] disabled:opacity-45 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Giao việc tiếp theo</span>
            </button>
          </div>
        </div>

        {(settingsStatus === 'offline' || settingsStatus === 'conflict') && (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <span>{settingsStatus === 'conflict'
              ? 'Cấu hình Agent trên server đã thay đổi. Bản chỉnh sửa của bạn vẫn nằm trong trình duyệt.'
              : 'Chưa đồng bộ được cấu hình Agent với server.'}</span>
            <button type="button" className="font-medium underline" onClick={() => {
              if (settingsStatus === 'offline') {
                dispatch(retryAgentSettings());
              } else if (window.confirm('Tải cấu hình Agent từ server và bỏ bản chỉnh sửa chưa lưu?')) {
                dispatch(useServerAgentSettings());
              }
            }}>
              {settingsStatus === 'conflict' ? 'Tải cấu hình trên server' : 'Thử lưu lại'}
            </button>
          </div>
        )}

        <ResearchReviewPanel />

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6 items-start">
          {/* Left: CLI Agent Pool & Queue */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-[13.5px] font-semibold text-slate-800 dark:text-slate-100">
                Danh sách Agent CLI ({agents.length})
              </h3>
            </div>

            <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
              {orderedAgents.map((agent) => {
                const queueIdx = queueOrder.indexOf(agent.id);
                const currentCard = agent.currentCardId
                  ? board.cards[agent.currentCardId]
                  : null;
                const isEditing = editingAgentId === agent.id;
                const complexityFlag =
                  agent.complexityLevels && agent.complexityLevels.length > 0
                    ? ` --complexity ${agent.complexityLevels.join(',')}`
                    : '';
                const modelFlag = agent.model ? ` --model ${agent.model}` : '';
                const workerCmd = `node scripts/agent-worker.mjs --url ${origin} --agent ${agent.id}${modelFlag}${complexityFlag}`;
                const cmdForCard = currentCard
                  ? buildAgentCommand(
                      agent.commandTemplate,
                      currentCard.ticketKey,
                      currentCard.title,
                      currentCard.description
                    )
                  : workerCmd;

                return (
                  <div key={agent.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                            style={{ backgroundColor: agent.accentColor }}
                            aria-hidden="true"
                          />
                          <span className="text-[14.5px] font-semibold text-slate-900 dark:text-white">
                            {agent.name}
                          </span>
                          <span className="text-[12px] font-mono text-slate-400">
                            {agent.cliBin}{agent.model ? ` · ${agent.model}` : ''}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                          <span
                            className={`text-[12px] font-medium tabular-nums ${
                              agent.status === 'running'
                                ? 'text-[#1E46B0] dark:text-blue-400'
                                : agent.status === 'queued'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {agent.status === 'running'
                              ? runningAgentIds.has(agent.id)
                                ? 'Worker đã nhận việc'
                                : currentCard && isManualAssignment(currentCard)
                                  ? 'Đã giao thủ công'
                                  : 'Chờ xác nhận lượt chạy'
                              : agent.status === 'queued'
                              ? `Chờ việc (#${queueIdx + 1})`
                              : 'Tạm dừng'}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                          <span className="text-[12px] text-slate-500 dark:text-slate-400 tabular-nums">
                            Đã xong {agent.completedCount}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-slate-500 dark:text-slate-400">
                          <span>Độ phức tạp:</span>
                          {COMPLEXITY_ORDER.map((lv) => {
                            const selected = (agent.complexityLevels ?? []).includes(lv);
                            return (
                              <button
                                key={lv}
                                type="button"
                                title={COMPLEXITY_META[lv].hint}
                                onClick={() => onToggleComplexityLevel(agent.id, lv)}
                                className={`transition-colors ${
                                  selected
                                    ? 'text-slate-900 dark:text-white font-medium underline decoration-[#2557D6] underline-offset-2'
                                    : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                                }`}
                              >
                                {COMPLEXITY_META[lv].shortLabel}
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-slate-500 dark:text-slate-400">
                          <span>Ưu tiên nhãn:</span>
                          {board.labels.slice(0, 6).map((lbl) => {
                            const selected = agent.preferredLabels.includes(lbl.name);
                            return (
                              <button
                                key={lbl.id}
                                type="button"
                                onClick={() => onTogglePreferredLabel(agent.id, lbl.name)}
                                className={`transition-colors ${
                                  selected
                                    ? 'text-slate-900 dark:text-white font-medium underline decoration-[#2557D6] underline-offset-2'
                                    : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                                }`}
                              >
                                {lbl.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {agent.status === 'queued' && (
                          <>
                            <button
                              type="button"
                              disabled={queueIdx <= 0}
                              onClick={() => onMoveAgentQueue(agent.id, 'up')}
                              title="Đưa lên trước trong hàng đợi"
                              className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={queueIdx >= queueOrder.length - 1}
                              onClick={() => onMoveAgentQueue(agent.id, 'down')}
                              title="Đưa xuống sau trong hàng đợi"
                              className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingAgentId(isEditing ? null : agent.id)}
                          className="px-2 py-1 rounded-md text-[12px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Lệnh CLI
                        </button>
                        {agent.status !== 'running' && (
                          <button
                            type="button"
                            onClick={() => onTogglePauseAgent(agent.id)}
                            title={agent.status === 'paused' ? 'Đưa lại vào hàng đợi' : 'Tạm dừng nhận việc'}
                            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {agent.status === 'paused' ? (
                              <Play className="w-3.5 h-3.5" />
                            ) : (
                              <Pause className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {isEditing && (
                      <div className="pt-1 space-y-2">
                        <input
                          type="text"
                          value={agent.commandTemplate}
                          onChange={(e) => onUpdateCommand(agent.id, e.target.value)}
                          className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[12px] font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#2557D6]"
                        />
                        {(agent.id === 'codex' || agent.id === 'codex-sol') && (
                          <label className="flex items-center gap-2 text-[12px] text-slate-600 dark:text-slate-300">
                            Hồ sơ CLI
                            <select
                              value={agent.cliMode === 'restricted' ? 'restricted' : 'native'}
                              onChange={(event) => dispatch(updateAgentCliMode({
                                agentId: agent.id,
                                cliMode: event.target.value === 'restricted' ? 'restricted' : 'native',
                              }))}
                              className="h-8 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                            >
                              <option value="native">Native: MCP và quyền máy</option>
                              <option value="restricted">Restricted: như worker cũ</option>
                            </select>
                          </label>
                        )}
                        <div className="flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
                          <span>Biến hỗ trợ: <code className="font-mono">{'{{prompt}}'}</code></span>
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                `worker_${agent.id}`,
                                workerCmd,
                                `Đã chép lệnh chạy worker cho ${agent.name}.`
                              )
                            }
                            className="inline-flex items-center gap-1 text-[#2557D6] dark:text-blue-400 hover:underline"
                          >
                            {copiedId === `worker_${agent.id}` ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>Chép lệnh worker</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Active execution card controls */}
                    {currentCard && agent.status === 'running' && (
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0F1523] border border-slate-200/80 dark:border-slate-800 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenCard(currentCard.id)}
                            className="text-left min-w-0 flex-1 hover:text-[#2557D6] dark:hover:text-blue-400"
                          >
                            <div className="text-[12.5px] font-medium text-slate-900 dark:text-white truncate">
                              {currentCard.ticketKey && (
                                <span className="font-mono text-slate-500 mr-1.5">
                                  {currentCard.ticketKey}
                                </span>
                              )}
                              {currentCard.title}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                `cmd_${agent.id}`,
                                cmdForCard,
                                `Đã chép lệnh ${agent.cliBin} cho ${currentCard.ticketKey || 'thẻ này'}.`
                              )
                            }
                            className="inline-flex items-center gap-1 text-[11.5px] text-[#2557D6] dark:text-blue-400 hover:underline whitespace-nowrap"
                          >
                            {copiedId === `cmd_${agent.id}` ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>Chép lệnh CLI</span>
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={progressDrafts[agent.id] || ''}
                            onChange={(e) =>
                              setProgressDrafts((prev) => ({
                                ...prev,
                                [agent.id]: e.target.value,
                              }))
                            }
                            placeholder="Ghi cập nhật tiến độ từ CLI..."
                            className="flex-1 h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12px] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2557D6]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const msg = (progressDrafts[agent.id] || '').trim();
                              if (!msg) return;
                              onLogAgentProgress(currentCard.id, `${agent.name}: ${msg}`);
                              setProgressDrafts((prev) => ({ ...prev, [agent.id]: '' }));
                            }}
                            className="h-8 px-3 rounded-md border border-slate-200 dark:border-slate-700 text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            Ghi log
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={summaryDrafts[agent.id] || ''}
                            onChange={(e) =>
                              setSummaryDrafts((prev) => ({
                                ...prev,
                                [agent.id]: e.target.value,
                              }))
                            }
                            placeholder="Tóm tắt kết quả khi xong (tuỳ chọn)..."
                            className="flex-1 min-w-[180px] h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12px] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2557D6]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              onCompleteAgentTask(
                                currentCard.id,
                                agent.id,
                                'done',
                                summaryDrafts[agent.id]?.trim() || undefined
                              );
                              setSummaryDrafts((prev) => ({ ...prev, [agent.id]: '' }));
                            }}
                            className="h-8 px-3 rounded-md bg-emerald-600 text-white text-[12px] font-medium hover:bg-emerald-700 whitespace-nowrap"
                          >
                            Xong & xếp lại hàng
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onCompleteAgentTask(
                                currentCard.id,
                                agent.id,
                                'failed',
                                summaryDrafts[agent.id]?.trim() || 'Đã dừng và trả lại hàng đợi Ready.'
                              )
                            }
                            className="h-8 px-2.5 rounded-md border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 text-[12px] font-medium hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Trả về Ready</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Ready Queue & Local CLI Bridge */}
          <div className="space-y-4">
            <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[13.5px] font-semibold text-slate-900 dark:text-white">
                  Hàng đợi Ready ({readyTasks.length})
                </h3>
                {runningTasks.length > 0 && (
                  <span className="text-[11.5px] text-slate-500 tabular-nums">
                    {runningTasks.length} đang xử lý
                  </span>
                )}
              </div>

              {readyTasks.length === 0 ? (
                <p className="text-[12.5px] text-slate-500 dark:text-slate-400 py-3">
                  Không có task nào ở Ready.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {readyTasks.map((task, idx) => (
                    <div key={task.id} className="py-2.5 space-y-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenCard(task.id)}
                        className="w-full text-left text-[13px] font-medium text-slate-900 dark:text-slate-100 hover:text-[#2557D6] dark:hover:text-blue-400"
                      >
                        <span className="font-mono text-[11.5px] text-slate-400 mr-1.5">
                          #{idx + 1}
                        </span>
                        {task.ticketKey && (
                          <span className="font-mono text-[11.5px] text-slate-500 mr-1.5">
                            {task.ticketKey}
                          </span>
                        )}
                        {task.title}
                      </button>
                      <div className="flex items-center justify-between gap-2 text-[11.5px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <PriorityIndicator priority={task.priority} compact />
                          {task.complexity && (
                            <>
                              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                ·
                              </span>
                              <span
                                className={`font-medium whitespace-nowrap ${COMPLEXITY_META[task.complexity].textClass}`}
                              >
                                {COMPLEXITY_META[task.complexity].shortLabel}
                              </span>
                            </>
                          )}
                        </div>
                        {queuedAgents.length > 0 && (
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              const aid = e.target.value as AgentCliKey;
                              if (aid) onDispatchSpecific(task.id, aid);
                              e.target.value = '';
                            }}
                            className="h-6 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11.5px] text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#2557D6]"
                          >
                            <option value="">Giao cho worker...</option>
                            {queuedAgents
                              .map((a) => ({ agent: a, ...getAgentMatchScore(a, task, board) }))
                              .sort((a, b) => b.score - a.score)
                              .map(({ agent: a, complexityMatch }) => (
                                <option key={a.id} value={a.id}>
                                  {a.name}{complexityMatch ? ' (phù hợp)' : ''}
                                </option>
                              ))}
                          </select>
                        )}
                      </div>
                      {queueTasks?.find((queued) => queued.cardId === task.id && queued.status === 'ready')
                        ?.requestedAgentId && (
                        <p className="text-[11.5px] text-amber-700 dark:text-amber-400">
                          Đã xếp hàng, chờ worker nhận việc
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              {!managedWorkers && (
                <>
                  <div className="flex items-center gap-2 text-[13.5px] font-semibold text-slate-900 dark:text-white">
                    <Terminal className="w-4 h-4 text-slate-500" />
                    <span>Chạy CLI Agent cục bộ</span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11.5px] leading-relaxed break-all">
                    node scripts/agent-worker.mjs --url {origin} --agent codex
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'bridge_cmd',
                        `node scripts/agent-worker.mjs --url ${origin} --agent codex`,
                        'Đã chép lệnh khởi chạy worker cục bộ.'
                      )
                    }
                    className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-[12.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                  >
                    {copiedId === 'bridge_cmd' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>Chép lệnh chạy worker</span>
                  </button>
                </>
              )}
              <div className={managedWorkers ? "space-y-1.5" : "space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800"}>
                <div className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                  Endpoint nạp task
                </div>
                <div className="p-2.5 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11.5px] leading-relaxed break-all">
                  POST {origin}/api/queue/ingest
                </div>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'ingest_api',
                      `${origin}/api/queue/ingest`,
                      'Đã chép URL nạp task cho AI Agent.'
                    )
                  }
                  className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-[12.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                >
                  {copiedId === 'ingest_api' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Chép URL nạp task</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
