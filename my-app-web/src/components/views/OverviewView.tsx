import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  GitBranch,
  HelpCircle,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import type { CliAgent } from '@/types/kanban';
import { COMPLEXITY_META } from '@/types/kanban';
import { currentEvidence } from '@/lib/memory';
import { TestResult } from '../memory/MemoryDetails';
import { WorkflowReview } from '../card/WorkflowReview';
import { cardAgentStatusMeta, inspectWorkflow, isManualAssignment, resolvedStep, shouldMergeOnApproval } from '@/lib/workflowReview';
import { formatRelativeTime } from '@/lib/date';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { fetchOverview } from '@/store/overviewSlice';
import { selectOverview } from '@/store/selectors';

interface OverviewViewProps {
  agents: CliAgent[];
  onOpenCard: (cardId: string) => void;
  onAnswerDecision: (cardId: string, answer: string, resumeToReady: boolean) => Promise<boolean>;
  onApproveCard: (cardId: string) => void;
  onRequestRevision: (cardId: string, feedback: string) => Promise<boolean>;
  onStopCard: (cardId: string) => void;
  onRetryCard: (cardId: string) => void;
  onSwitchView: (mode: 'board' | 'agents') => void;
}

export function OverviewView({
  agents,
  onOpenCard,
  onAnswerDecision,
  onApproveCard,
  onRequestRevision,
  onStopCard,
  onRetryCard,
  onSwitchView,
}: OverviewViewProps) {
  const dispatch = useAppDispatch();
  const { boardId, totalCards, doneCards, readyTasks, runningTasks, unconfirmedTasks, needsDecisionTasks, reviewTasks, issueTasks } = useAppSelector(selectOverview);
  const records = useAppSelector((s) => s.memory.records);
  const { projectId, revision, dirty, status } = useAppSelector((state) => state.workspaceSync);
  const bridge = useAppSelector((state) => state.agents);
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [revisionOpenId, setRevisionOpenId] = useState<string | null>(null);
  const [revisionDraft, setRevisionDraft] = useState('');
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (status !== 'ready' || dirty || revision === null) return;
    const request = dispatch(fetchOverview(boardId));
    return () => request.abort();
  }, [boardId, dirty, dispatch, projectId, revision, status]);

  const agentMap = new Map<string, CliAgent>(agents.map((a) => [a.id, a]));

  const getElapsedMinutes = (iso?: string | null) => {
    if (!mounted || !iso) return 0;
    const ms = Date.now() - new Date(iso).getTime();
    return Math.max(0, Math.round(ms / 60000));
  };

  return (
    <div className="flex-1 overflow-auto board-scroll px-4 sm:px-6 py-5">
      <div className="max-w-[1220px] mx-auto space-y-6">
        {/* Top summary header */}
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-[20px] font-display font-bold tracking-tight text-slate-900 dark:text-white">
            Tổng quan điều phối
          </h2>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] tabular-nums">
            <div>
              <span className="text-orange-700 dark:text-orange-400 font-bold text-[18px] mr-1.5">
                {needsDecisionTasks.length}
              </span>
              <span className="text-slate-500 dark:text-slate-400">cần quyết định</span>
            </div>
            <div>
              <span className="text-emerald-700 dark:text-emerald-400 font-bold text-[18px] mr-1.5">
                {reviewTasks.length}
              </span>
              <span className="text-slate-500 dark:text-slate-400">chờ duyệt</span>
            </div>
            <div>
              <span className="text-[#1E46B0] dark:text-blue-400 font-bold text-[18px] mr-1.5">
                {runningTasks.length}
              </span>
              <span className="text-slate-500 dark:text-slate-400">đang chạy</span>
            </div>
            <div>
              <span className="text-red-700 dark:text-red-400 font-bold text-[18px] mr-1.5">
                {issueTasks.length}
              </span>
              <span className="text-slate-500 dark:text-slate-400">lỗi / dừng</span>
            </div>
            <div>
              <span className="text-slate-900 dark:text-white font-bold text-[18px] mr-1.5">
                {doneCards}/{totalCards}
              </span>
              <span className="text-slate-500 dark:text-slate-400">hoàn thành</span>
            </div>
          </div>
        </div>

        {/* 1. Needs decision (highest priority for coordinator) */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <HelpCircle className="w-4 h-4 text-orange-600 dark:text-orange-400" />
              <span>Cần bạn quyết định ({needsDecisionTasks.length})</span>
            </h3>
          </div>

          {needsDecisionTasks.length === 0 ? (
            <p className="text-[13px] text-slate-500 dark:text-slate-400 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3">
              Không có việc cần quyết định.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {needsDecisionTasks.map((card) => {
                const agent = card.assignedAgentId
                  ? agentMap.get(card.assignedAgentId as CliAgent['id'])
                  : null;
                return (
                  <div
                    key={card.id}
                    className="bg-white dark:bg-[#131A29] border border-orange-200 dark:border-orange-900/70 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenCard(card.id)}
                        className="text-left space-y-1 min-w-0 flex-1 group"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-500 dark:text-slate-400">
                          {card.ticketKey && (
                            <span className="font-mono text-slate-700 dark:text-slate-300">
                              {card.ticketKey}
                            </span>
                          )}
                          {agent && <span>· {agent.name}</span>}
                          {card.currentRunId && (
                            <span className="font-mono text-[11px] text-slate-400">
                              · {card.currentRunId}
                            </span>
                          )}
                        </div>
                        <div className="text-[15px] font-semibold text-slate-900 dark:text-white group-hover:text-[#2557D6] dark:group-hover:text-blue-400">
                          {card.title}
                        </div>
                      </button>
                      <span className="text-[11.5px] text-slate-400 tabular-nums whitespace-nowrap">
                        {mounted ? formatRelativeTime(card.updatedAt) : ''}
                      </span>
                    </div>

                    {card.decisionQuestion && (
                      <p className="text-[13px] leading-relaxed text-slate-800 dark:text-slate-200 bg-orange-50/50 dark:bg-orange-950/20 border border-orange-200/70 dark:border-orange-900/60 px-3 py-2 rounded-lg">
                        {card.decisionQuestion}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={answerDrafts[card.id] || ''}
                        onChange={(e) =>
                          setAnswerDrafts((prev) => ({ ...prev, [card.id]: e.target.value }))
                        }
                        placeholder="Nhập quyết định để Agent tiếp tục thực hiện..."
                        className="flex-1 min-w-[220px] h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[13px] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2557D6]"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const msg = (answerDrafts[card.id] || '').trim();
                          if (!msg || !await onAnswerDecision(card.id, msg, true)) return;
                          setAnswerDrafts((prev) => ({ ...prev, [card.id]: '' }));
                        }}
                        className="h-9 px-3.5 rounded-lg bg-[#2557D6] text-white text-[12.5px] font-medium hover:bg-[#1E46B0] whitespace-nowrap"
                      >
                        Trả lời & đưa lại Ready
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* 2. Waiting for Review */}
          <section className="space-y-3">
            <h3 className="text-[14px] font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Chờ duyệt & bằng chứng ({reviewTasks.length})</span>
            </h3>

            {reviewTasks.length === 0 ? (
              <p className="text-[13px] text-slate-500 dark:text-slate-400 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3">
                Không có việc chờ duyệt.
              </p>
            ) : (
              <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                {reviewTasks.map((card) => {
                  if (bridge.bridgeTasks?.some((task) => task.cardId === card.id && task.preparingApproach)) {
                    return (
                      <div key={card.id} className="p-4 space-y-2">
                        <div className="text-[14px] font-semibold text-slate-900 dark:text-white">{card.title}</div>
                        <button
                          type="button"
                          onClick={() => onOpenCard(card.id)}
                          className="rounded-md border border-slate-200 px-3 py-1.5 text-sm dark:border-slate-700"
                        >
                          Xem approach chờ duyệt
                        </button>
                      </div>
                    );
                  }
                  const agent = card.assignedAgentId
                    ? agentMap.get(card.assignedAgentId as CliAgent['id'])
                    : null;
                  const steps = card.workflowSteps ?? [];
                  const doneSteps = steps.filter(resolvedStep).length;
                  const memory = records.find((m) => m.taskId === card.id);
                  const evidence = currentEvidence(card, memory);
                  const hasEvidence = Boolean(
                    Object.values(evidence ?? {}).some(Boolean) || steps.some((s) => s.evidence?.trim())
                  );
                  const isRevising = revisionOpenId === card.id;

                  return (
                    <div key={card.id} className="p-4 space-y-2.5">
                      <button
                        type="button"
                        onClick={() => onOpenCard(card.id)}
                        className="text-left w-full group space-y-1"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
                          {card.ticketKey && (
                            <span className="font-mono text-slate-700 dark:text-slate-300">
                              {card.ticketKey}
                            </span>
                          )}
                          {agent && <span>· {agent.name}</span>}
                          {steps.length > 0 && <span className="tabular-nums">
                            · Checklist {doneSteps}/{steps.length}
                          </span>}
                          {(card.revisionCount ?? 0) > 0 && (
                            <span className="text-amber-700 dark:text-amber-400 tabular-nums">
                              · Vòng sửa #{card.revisionCount}
                            </span>
                          )}
                        </div>
                        <div className="text-[14px] font-semibold text-slate-900 dark:text-white group-hover:text-[#2557D6] dark:group-hover:text-blue-400">
                          {card.title}
                        </div>
                      </button>

                      <div className="text-[12px] text-slate-600 dark:text-slate-400 space-y-1">
                        {hasEvidence ? (
                          <>
                            {evidence?.commit && <div className="font-mono truncate">Commit · {evidence.commit}</div>}
                            <TestResult evidence={evidence} />
                            {evidence?.testLog && (
                              <div className="font-mono text-[11.5px] truncate">
                                Test: {evidence.testLog}
                              </div>
                            )}
                            {evidence?.diffSummary && (
                              <div className="truncate">Diff: {evidence.diffSummary}</div>
                            )}
                            {evidence?.prUrl && (
                              <div className="truncate text-[#1E46B0] dark:text-blue-400">
                                PR: {evidence.prUrl}
                              </div>
                            )}
                          </>
                        ) : (
                          <div className="text-amber-700 dark:text-amber-400">
                            Chưa có bằng chứng.
                          </div>
                        )}
                      </div>

                      <WorkflowReview card={{ ...card, evidence }} />
                      {isRevising ? (
                        <div className="flex items-center gap-2 pt-1">
                          <input
                            autoFocus
                            type="text"
                            value={revisionDraft}
                            onChange={(e) => setRevisionDraft(e.target.value)}
                            placeholder="Nêu rõ điểm cần Agent sửa lại..."
                            className="flex-1 h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[12px] focus:outline-none focus:border-[#2557D6]"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              const fb = revisionDraft.trim() || 'Cần bổ sung bằng chứng và sửa lại theo tiêu chí.';
                              if (!await onRequestRevision(card.id, fb)) return;
                              setRevisionDraft('');
                              setRevisionOpenId(null);
                            }}
                            className="h-8 px-3 rounded-md bg-amber-600 text-white text-[12px] font-medium hover:bg-amber-700 whitespace-nowrap"
                          >
                            Gửi trả lại
                          </button>
                          <button
                            type="button"
                            onClick={() => setRevisionOpenId(null)}
                            className="h-8 px-2 text-[12px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                          >
                            Huỷ
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => onApproveCard(card.id)}
                            className="h-8 px-3 rounded-md bg-emerald-600 text-white text-[12px] font-medium hover:bg-emerald-700 whitespace-nowrap"
                          >
                            {shouldMergeOnApproval(card, evidence?.commit) ? 'Duyệt và merge' : 'Duyệt hoàn tất'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRevisionOpenId(card.id);
                              const task = bridge.bridgeTasks?.find((t) => t.cardId === card.id);
                              setRevisionDraft(inspectWorkflow(card, boardId, task, bridge.bridgeConnected).warnings.join(' '));
                            }}
                            className="h-8 px-3 rounded-md border border-slate-200 dark:border-slate-700 text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Trả lại sửa</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 3. Running + Issues */}
          <div className="space-y-6">
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[14px] font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Play className="w-4 h-4 text-[#2557D6] dark:text-blue-400" />
                  <span>Đang chạy ({runningTasks.length})</span>
                </h3>
                <button
                  type="button"
                  onClick={() => onSwitchView('agents')}
                  className="text-[12px] text-[#2557D6] dark:text-blue-400 hover:underline"
                >
                  Hàng đợi Ready ({readyTasks.length})
                </button>
              </div>

              {runningTasks.length === 0 ? (
                <p className="text-[13px] text-slate-500 dark:text-slate-400 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3">
                  Không có Agent đang chạy.
                </p>
              ) : (
                <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                  {runningTasks.map((card) => {
                    const preparing = bridge.bridgeTasks?.some((task) => task.cardId === card.id && task.preparingApproach);
                    const agent = card.assignedAgentId
                      ? agentMap.get(card.assignedAgentId as CliAgent['id'])
                      : null;
                    const elapsed = getElapsedMinutes(card.runStartedAt);
                    const limitMin = card.guardrails?.timeoutMinutes ?? 30;
                    const overTime = elapsed >= limitMin;
                    return (
                      <div key={card.id} className="p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenCard(card.id)}
                            className="text-left min-w-0 flex-1 group"
                          >
                            <div className="text-[13.5px] font-semibold text-slate-900 dark:text-white group-hover:text-[#2557D6] dark:group-hover:text-blue-400 truncate">
                              {card.ticketKey && (
                                <span className="font-mono text-slate-500 mr-1.5">
                                  {card.ticketKey}
                                </span>
                              )}
                              {card.title}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {agent && <span>{agent.name}</span>}
                              {preparing && <span>· Đang soạn approach</span>}
                              {card.currentRunId && (
                                <span className="font-mono text-[11px]">· {card.currentRunId}</span>
                              )}
                              <span
                                className={`tabular-nums ${
                                  overTime ? 'text-red-600 dark:text-red-400 font-medium' : ''
                                }`}
                              >
                                · {elapsed}/{limitMin} phút
                              </span>
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => onStopCard(card.id)}
                            className="h-7 px-2.5 rounded-md border border-red-200 dark:border-red-900 text-[11.5px] font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                          >
                            <Square className="w-3 h-3 fill-current" />
                            <span>Dừng</span>
                          </button>
                        </div>

                        <WorkflowReview card={card} />
                        {card.taskBranch && (
                          <div className="flex items-center gap-1.5 text-[11.5px] font-mono text-slate-500 dark:text-slate-400">
                            <GitBranch className="w-3 h-3 shrink-0" />
                            <span className="truncate">{card.taskBranch}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {unconfirmedTasks.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-[14px] font-semibold text-slate-900 dark:text-white">
                  Chưa xác nhận thực thi ({unconfirmedTasks.length})
                </h3>
                <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                  {unconfirmedTasks.map((card) => {
                    const status = cardAgentStatusMeta(card, false);
                    const agent = card.assignedAgentId ? agentMap.get(card.assignedAgentId) : undefined;
                    return (
                      <div key={card.id} className="p-4 space-y-1">
                        <button type="button" onClick={() => onOpenCard(card.id)}
                          className="text-left text-[13.5px] font-semibold text-slate-900 dark:text-white hover:underline">
                          {card.ticketKey && <span className="font-mono text-slate-500 mr-1.5">{card.ticketKey}</span>}
                          {card.title}
                        </button>
                        <p className={`text-[11.5px] ${status.colorClass}`}>
                          {agent ? `${agent.name} · ` : ''}{status.label}
                          {isManualAssignment(card) && ' · Chưa có worker nhận việc'}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {issueTasks.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-[14px] font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400" />
                  <span>Bị lỗi / Đã dừng ({issueTasks.length})</span>
                </h3>
                <div className="bg-white dark:bg-[#131A29] border border-red-200/80 dark:border-red-900/60 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                  {issueTasks.map((card) => {
                    const retry = card.guardrails?.retryCount ?? 0;
                    const maxRetry = card.guardrails?.maxRetries ?? 2;
                    return (
                      <div key={card.id} className="p-4 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => onOpenCard(card.id)}
                          className="text-left min-w-0 flex-1"
                        >
                          <div className="text-[13.5px] font-semibold text-slate-900 dark:text-white truncate">
                            {card.ticketKey && (
                              <span className="font-mono text-slate-500 mr-1.5">
                                {card.ticketKey}
                              </span>
                            )}
                            {card.title}
                          </div>
                          <div className="text-[11.5px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                            {card.agentStatus === 'stopped' ? 'Đã dừng giữa chừng' : 'Lỗi thực thi'} · Thử lại {retry}/{maxRetry}
                            {card.complexity ? ` · ${COMPLEXITY_META[card.complexity].shortLabel}` : ''}
                          </div>
                          {card.agentSummary && (
                            <p className="mt-1 text-xs text-slate-700 dark:text-slate-200 break-words">
                              {card.agentSummary}
                            </p>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRetryCard(card.id)}
                          className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                        >
                          Thử lại
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
