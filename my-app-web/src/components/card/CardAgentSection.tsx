import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  HelpCircle,
  Play,
  RotateCcw,
  Send,
  Shield,
  Square,
  Terminal,
} from 'lucide-react';
import type {
  AgentCliKey,
  Board,
  Card,
  CliAgent,
  TaskEvidence,
  TaskGuardrails,
  TaskPermissions,
} from '@/types/kanban';
import { cardAgentStatusMeta, isManualAssignment, shouldMergeOnApproval } from '@/lib/workflowReview';
import { buildRunBrief } from '@/lib/runBrief';
import { checkoutFromHandoff, RunCheckouts } from '@/components/shared/RunCheckouts';
import { getAgentMatchScore, getRecommendedAgents } from '@/lib/complexity';
import {
  DEFAULT_TASK_GUARDRAILS,
  DEFAULT_TASK_PERMISSIONS,
} from '@/lib/taskMeta';
import { currentEvidence } from '@/lib/memory';
import { useAppSelector } from '@/store/hooks';
import { selectRunningTasks } from '@/store/selectors';
import { TestResult } from '../memory/MemoryDetails';
import { buildAgentCommand } from '@/lib/jiraParser';
import { formatRelativeTime } from '@/lib/date';
import type { CardPatch } from '@/store/workspaceSlice';

interface CardAgentSectionProps {
  board: Board;
  card: Card;
  agents: CliAgent[];
  onPatchCard: (patch: CardPatch) => void;
  onSendToReady: () => void;
  onDispatchCard: (agentId: AgentCliKey) => void;
  onStopCard: (reason?: string) => void;
  onAskDecision: (question: string) => Promise<boolean>;
  onAnswerDecision: (answer: string, resumeToReady: boolean) => Promise<boolean>;
  onApproveCard: () => void;
  onResolveApproach: (action: 'approve' | 'skip', answers?: string) => Promise<boolean>;
  onRequestRevision: (feedback: string) => Promise<boolean>;
  onCompleteCard: (outcome: 'done' | 'failed', summary?: string) => void;
  onCopyNotice: (msg: string) => void;
}

export function CardAgentSection({
  board,
  card,
  agents,
  onPatchCard,
  onSendToReady,
  onDispatchCard,
  onStopCard,
  onAskDecision,
  onAnswerDecision,
  onApproveCard,
  onResolveApproach,
  onRequestRevision,
  onCompleteCard,
  onCopyNotice,
}: CardAgentSectionProps) {
  const [copied, setCopied] = useState(false);
  const [briefResult, setBriefResult] = useState<'copied' | 'failed' | null>(null);
  const [showPolicy, setShowPolicy] = useState(false);
  const [decisionDraft, setDecisionDraft] = useState('');
  const [questionDraft, setQuestionDraft] = useState('');
  const [showAskInput, setShowAskInput] = useState(false);
  const [revisionDraft, setRevisionDraft] = useState('');
  const [showRevisionInput, setShowRevisionInput] = useState(false);
  const [approachAnswers, setApproachAnswers] = useState('');
  const [resolvingApproach, setResolvingApproach] = useState(false);

  const currentCol = board.columns.find((c) => c.id === card.columnId);
  const confirmed = useAppSelector((state) => selectRunningTasks(state).includes(card));
  const bridgeTask = useAppSelector((state) => state.agents.bridgeTasks?.find((task) => task.cardId === card.id));
  const requestedAgentId = bridgeTask?.status === 'ready' ? bridgeTask.requestedAgentId : null;
  const approach = bridgeTask?.approach;
  const preparing = bridgeTask?.preparingApproach === true;
  const awaitingApproach = preparing && bridgeTask.status === 'review' && approach && !approach.approvedAt;
  const canSkipApproach = !card.completed && !bridgeTask?.skipApproach && !approach?.approvedAt && (
    bridgeTask?.status === 'ready' || preparing && ['review', 'failed', 'stopped'].includes(bridgeTask.status)
  );
  const statusMeta = cardAgentStatusMeta(card, confirmed);
  const manual = isManualAssignment(card);
  const assignedAgent = card.assignedAgentId
    ? agents.find((a) => a.id === card.assignedAgentId)
    : null;
  const idleAgents = agents
    .filter((a) => a.status === 'queued')
    .map((a) => ({ agent: a, ...getAgentMatchScore(a, card, board) }))
    .sort((a, b) => b.score - a.score);
  const recommendedAgents = getRecommendedAgents(card, board, agents);
  const commandAgent = assignedAgent || idleAgents[0]?.agent || agents[0];

  const guardrails: TaskGuardrails = {
    ...DEFAULT_TASK_GUARDRAILS,
    ...(card.guardrails ?? {}),
  };
  const permissions: TaskPermissions = {
    ...DEFAULT_TASK_PERMISSIONS,
    ...(card.permissions ?? {}),
  };
  const latest = useAppSelector((s) => s.memory.records.find((m) => m.taskId === card.id));
  const evidence = currentEvidence(card, latest);

  const cliCommand = commandAgent
    ? buildAgentCommand(
        commandAgent.commandTemplate,
        card.ticketKey,
        card.title,
        card.description
      )
    : '';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(cliCommand);
      setCopied(true);
      onCopyNotice('Đã chép lệnh CLI cho công việc này.');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onCopyNotice('Không thể sao chép lệnh.');
    }
  };

  const copyRunBrief = async () => {
    try {
      const name = agents.find((agent) => agent.id === bridgeTask?.assignedAgentId)?.name;
      await navigator.clipboard.writeText(buildRunBrief(card, board.id, bridgeTask, name));
      setBriefResult('copied');
    } catch {
      setBriefResult('failed');
    }
  };

  const updateGuardrail = (patch: Partial<TaskGuardrails>) => {
    onPatchCard({ guardrails: { ...guardrails, ...patch } });
  };

  const updatePermission = (key: keyof TaskPermissions, value: boolean) => {
    onPatchCard({ permissions: { ...permissions, [key]: value } });
  };

  const updateEvidence = (patch: Partial<TaskEvidence>) => {
    onPatchCard({ evidence: { ...evidence, ...patch }, evidenceEdits: { ...card.evidenceEdits, ...patch } });
  };

  const resolveApproach = async (action: 'approve' | 'skip') => {
    setResolvingApproach(true);
    try {
      if (await onResolveApproach(action, approachAnswers.trim())) setApproachAnswers('');
    } finally {
      setResolvingApproach(false);
    }
  };

  return (
    <section className="space-y-3 p-4 rounded-lg bg-slate-50/80 dark:bg-[#0F1523]/70 border border-slate-200/80 dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-slate-800 dark:text-slate-100">
          <Terminal className="w-4 h-4 text-slate-500" />
          <span>Điều phối Agent CLI</span>
        </div>
        <div className="text-[11.5px] flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-mono text-slate-400">task:{card.id}</span>
          {card.currentRunId && (
            <span className="font-mono text-slate-400">· {card.currentRunId}</span>
          )}
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          <span className={`font-medium ${statusMeta.colorClass}`}>
            {awaitingApproach ? 'Chờ duyệt approach' : preparing && bridgeTask.status === 'running'
              ? 'Đang soạn approach' : statusMeta.label}
          </span>
          {assignedAgent && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span className="text-slate-700 dark:text-slate-300 font-medium">
                {assignedAgent.name}
              </span>
            </>
          )}
        </div>
      </div>

      {requestedAgentId && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Đã xếp hàng cho {agents.find((agent) => agent.id === requestedAgentId)?.name ?? requestedAgentId}. Chờ worker nhận việc.
        </p>
      )}
      {manual && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Đây là phân công cũ trên bảng. Thẻ chưa được gửi tới worker.
        </p>
      )}
      {card.currentRunId && card.runSource === 'worker' && (
        <RunCheckouts cardId={card.id} runId={card.currentRunId} waiting={card.agentStatus === 'running'}
          fallback={(card.agentLogs ?? []).flatMap((event) => {
            const checkout = checkoutFromHandoff(event.runId, event.text);
            return checkout ? [checkout] : [];
          })} />
      )}

      {recommendedAgents.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] text-slate-500 dark:text-slate-400">
          <span>Gợi ý:</span>
          <span className="text-slate-700 dark:text-slate-200 font-medium">
            {recommendedAgents.map((a) => a.name).join(', ')}
          </span>
          {(card.revisionCount ?? 0) > 0 && (
            <span className="text-amber-700 dark:text-amber-400 font-medium tabular-nums">
              · Vòng sửa #{card.revisionCount}
            </span>
          )}
        </div>
      )}

      {/* Needs Decision inline box */}
      {card.agentStatus === 'needs_decision' && (
        <div className="p-3 rounded-lg bg-orange-50/80 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900 space-y-2">
          <div className="text-[12px] font-semibold text-orange-800 dark:text-orange-300 flex items-center gap-1.5">
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Agent đang chờ bạn quyết định</span>
          </div>
          {card.decisionQuestion && (
            <p className="text-[12.5px] leading-relaxed text-slate-800 dark:text-slate-200">
              {card.decisionQuestion}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={decisionDraft}
              onChange={(e) => setDecisionDraft(e.target.value)}
              placeholder="Nhập câu trả lời hoặc quyết định..."
              className="flex-1 min-w-[180px] h-8 px-2.5 rounded-md border border-orange-300 dark:border-orange-800 bg-white dark:bg-[#192234] text-[12px] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2557D6]"
            />
            <button
              type="button"
              onClick={async () => {
                const msg = decisionDraft.trim();
                if (msg && await onAnswerDecision(msg, true)) setDecisionDraft('');
              }}
              className="h-8 px-3 rounded-md bg-[#2557D6] text-white text-[12px] font-medium hover:bg-[#1E46B0] whitespace-nowrap"
            >
              Trả lời & tiếp tục
            </button>
          </div>
        </div>
      )}

      {card.revisionFeedback && card.agentStatus !== 'review' && !card.completed && (
        <p className="text-[12px] text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 border-l-2 border-amber-500 pl-2.5 py-1.5 rounded-r">
          <span className="font-semibold">Góp ý vòng trước:</span> {card.revisionFeedback}
        </p>
      )}

      {/* Action buttons matched to current stage */}
      <div className="flex flex-wrap items-center gap-2">
        {currentCol?.role !== 'ready' &&
          (currentCol?.role !== 'running' || manual) &&
          currentCol?.role !== 'review' && (
            <button
              type="button"
              onClick={onSendToReady}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0]"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Đưa sang Ready</span>
            </button>
          )}

        {currentCol?.role === 'ready' && idleAgents.length > 0 && (
          <select
            defaultValue=""
            onChange={(e) => {
              const aid = e.target.value as AgentCliKey;
              if (aid) onDispatchCard(aid);
              e.target.value = '';
            }}
            className="h-8 px-2.5 rounded-md border border-[#2557D6] bg-white dark:bg-[#192234] text-[12px] font-medium text-[#1E46B0] dark:text-blue-300 focus:outline-none"
          >
            <option value="">Giao cho worker...</option>
            {idleAgents.map(({ agent: a, complexityMatch }) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.cliBin}){complexityMatch ? ' · phù hợp' : ''}
              </option>
            ))}
          </select>
        )}

        {currentCol?.role === 'running' && (
          <>
            {!preparing && (
            <button
              type="button"
              onClick={() => onCompleteCard('done')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium bg-emerald-600 text-white hover:bg-emerald-700"
            >
              <Play className="w-3 h-3" />
              <span>Nộp duyệt</span>
            </button>
            )}
            <button
              type="button"
              onClick={() => onStopCard(manual ? 'Đã hủy giao thủ công.' : 'Đã dừng agent giữa chừng từ chi tiết thẻ.')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium border border-red-300 dark:border-red-900 bg-white dark:bg-[#192234] text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>{manual ? 'Hủy giao thủ công' : 'Dừng giữa chừng'}</span>
            </button>
            {!preparing && <button
              type="button"
              onClick={() => setShowAskInput((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium border border-orange-200 dark:border-orange-900 text-orange-700 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950/30"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>Hỏi quyết định</span>
            </button>}
          </>
        )}

        {(currentCol?.role === 'review' || card.agentStatus === 'review') && !card.completed && !preparing && (
          <>
            <button
              type="button"
              onClick={onApproveCard}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium bg-emerald-600 text-white hover:bg-emerald-700"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{shouldMergeOnApproval(card, evidence?.commit) ? 'Duyệt và merge' : 'Duyệt hoàn tất'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowRevisionInput((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Trả lại sửa</span>
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() => setShowPolicy((v) => !v)}
          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-[12px] text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
        >
          <Shield className="w-3.5 h-3.5" />
          <span>Giới hạn & Quyền</span>
        </button>

        <button
          type="button"
          onClick={copyRunBrief}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1.5 text-[12px] font-medium dark:border-slate-700"
        >
          <Copy className="h-3.5 w-3.5" />
          Chép tóm tắt lượt chạy
        </button>
        {cliCommand && (
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12px] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 ml-auto"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>Chép lệnh {commandAgent?.cliBin}</span>
          </button>
        )}
      </div>
      {briefResult === 'copied' && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">Đã chép tóm tắt lượt chạy.</p>}
      {briefResult === 'failed' && <p role="alert" className="text-xs text-red-700 dark:text-red-400">Không chép được tóm tắt. Kiểm tra quyền clipboard của trình duyệt.</p>}

      {approach && (awaitingApproach || approach.approvedAt) && (
        <div className="rounded-md border border-slate-200 p-3 text-sm dark:border-slate-700 space-y-3">
          <h3 className="font-semibold">{approach.approvedAt ? 'Approach đã duyệt' : 'Approach đề xuất'}</h3>
          <dl className="space-y-2">
            {[
              ['Phạm vi', approach.scope],
              ['Thiết kế và các bước triển khai', approach.design],
              ['Cách kiểm chứng', approach.verification],
              ['Quyết định khi duyệt', approach.answers],
            ].map(([label, value]) => value && (
              <div key={label}>
                <dt className="font-medium">{label}</dt>
                <dd className="whitespace-pre-wrap break-words">{value}</dd>
              </div>
            ))}
          </dl>
          {awaitingApproach && approach.questions.length > 0 && (
            <label className="block space-y-2">
              <span className="font-medium">Câu hỏi cần chốt</span>
              <ul className="list-disc pl-5">{approach.questions.map((question, index) => <li key={index}>{question}</li>)}</ul>
              <textarea
                aria-label="Trả lời câu hỏi về approach"
                value={approachAnswers}
                onChange={(event) => setApproachAnswers(event.target.value)}
                maxLength={8000}
                className="w-full rounded-md border border-slate-300 bg-white p-2 dark:border-slate-700 dark:bg-slate-900"
                rows={3}
              />
            </label>
          )}
          {awaitingApproach && (
            <button
              type="button"
              disabled={resolvingApproach || (approach.questions.length > 0 && !approachAnswers.trim())}
              onClick={() => void resolveApproach('approve')}
              className="rounded-md bg-emerald-600 px-3 py-1.5 font-medium text-white disabled:opacity-50"
            >
              Duyệt approach và chạy
            </button>
          )}
        </div>
      )}
      {canSkipApproach ? (
        <button
          type="button"
          disabled={resolvingApproach}
          onClick={() => void resolveApproach('skip')}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium dark:border-slate-700 disabled:opacity-50"
        >
          Bỏ qua approach và vào việc
        </button>
      ) : !card.completed && (!bridgeTask || bridgeTask.status === 'ready' && bridgeTask.skipApproach) && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={card.skipApproach === true || bridgeTask?.skipApproach === true}
            disabled={bridgeTask?.skipApproach === true}
            onChange={(event) => onPatchCard({ skipApproach: event.target.checked })}
          />
          Bỏ qua soạn approach khi đưa vào Sẵn sàng
        </label>
      )}

      {showAskInput && (
        <div className="flex items-center gap-2 pt-1">
          <input
            autoFocus
            type="text"
            value={questionDraft}
            onChange={(e) => setQuestionDraft(e.target.value)}
            placeholder="Nhập câu hỏi cần người điều phối quyết định..."
            className="flex-1 h-8 px-2.5 rounded-md border border-orange-300 dark:border-orange-800 bg-white dark:bg-[#192234] text-[12px] focus:outline-none focus:border-[#2557D6]"
          />
          <button
            type="button"
            onClick={async () => {
              const q = questionDraft.trim();
              if (!q || !await onAskDecision(q)) return;
              setQuestionDraft('');
              setShowAskInput(false);
            }}
            className="h-8 px-3 rounded-md bg-orange-600 text-white text-[12px] font-medium hover:bg-orange-700 whitespace-nowrap"
          >
            Gửi hỏi
          </button>
        </div>
      )}

      {showRevisionInput && (
        <div className="flex items-center gap-2 pt-1">
          <input
            autoFocus
            type="text"
            value={revisionDraft}
            onChange={(e) => setRevisionDraft(e.target.value)}
            placeholder="Nêu rõ lý do trả lại để Agent sửa vòng tiếp..."
            className="flex-1 h-8 px-2.5 rounded-md border border-amber-300 dark:border-amber-800 bg-white dark:bg-[#192234] text-[12px] focus:outline-none focus:border-[#2557D6]"
          />
          <button
            type="button"
            onClick={async () => {
              const fb = revisionDraft.trim() || 'Cần bổ sung bằng chứng và sửa lại theo tiêu chí.';
              if (!await onRequestRevision(fb)) return;
              setRevisionDraft('');
              setShowRevisionInput(false);
            }}
            className="h-8 px-3 rounded-md bg-amber-600 text-white text-[12px] font-medium hover:bg-amber-700 whitespace-nowrap"
          >
            Trả về Ready
          </button>
        </div>
      )}

      {/* Guardrails & Agent Permissions drawer */}
      {showPolicy && (
        <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4 text-[12px]">
          <div className="space-y-2">
            <div className="font-semibold text-slate-700 dark:text-slate-200">
              Giới hạn thực thi
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 block">Phút tối đa</span>
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={guardrails.timeoutMinutes}
                  onChange={(e) =>
                    updateGuardrail({ timeoutMinutes: Math.max(1, Number(e.target.value) || 30) })
                  }
                  className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 block">Chi phí ($)</span>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  max={100}
                  value={guardrails.maxCostUsd}
                  onChange={(e) =>
                    updateGuardrail({ maxCostUsd: Math.max(0.5, Number(e.target.value) || 2) })
                  }
                  className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 block">
                  Thử lại ({guardrails.retryCount})
                </span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={guardrails.maxRetries}
                  onChange={(e) =>
                    updateGuardrail({ maxRetries: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] tabular-nums"
                />
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-slate-700 dark:text-slate-200">
              Quyền của Agent (tự làm / phải hỏi)
            </div>
            {(
              [
                ['autoEdit', 'Tự sửa code trên nhánh riêng'],
                ['autoRunTest', 'Tự chạy lint / test / build'],
                ['askBeforeDelete', 'Phải hỏi trước khi xoá file'],
                ['askBeforePush', 'Phải hỏi trước khi git push'],
                ['askBeforeDeploy', 'Phải hỏi trước khi deploy'],
              ] as Array<[keyof TaskPermissions, string]>
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={permissions[key]}
                  onChange={(e) => updatePermission(key, e.target.checked)}
                  className="accent-[#2557D6]"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Evidence box */}
      <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 space-y-2">
        <div className="text-[12px] font-semibold text-slate-700 dark:text-slate-200">
          Bằng chứng bàn giao (PR / Diff / Log test)
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="text"
            value={evidence.prUrl}
            onChange={(e) => updateEvidence({ prUrl: e.target.value })}
            placeholder="Link PR (vd: https://github.com/.../pull/48)"
            className="h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12px] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#2557D6]"
          />
          <input
            type="text"
            value={evidence.diffSummary}
            onChange={(e) => updateEvidence({ diffSummary: e.target.value })}
            placeholder="Tóm tắt diff (vd: 3 files +84/-12)"
            className="h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12px] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#2557D6]"
          />
        </div>
        <input
          type="text"
          value={evidence.testLog}
          onChange={(e) => updateEvidence({ testLog: e.target.value })}
          placeholder="Log kiểm thử (vd: tsc 0 lỗi · vitest 14/14 pass · build OK)"
          className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] font-mono text-[11.5px] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#2557D6]"
        />
        <TestResult evidence={evidence} />
      </div>

      {card.agentSummary && (
        <p className="text-[12.5px] leading-relaxed text-slate-700 dark:text-slate-300 border-t border-slate-200/70 dark:border-slate-800 pt-2">
          <span className="font-medium">Kết quả:</span> {card.agentSummary}
        </p>
      )}

      {card.agentLogs && card.agentLogs.length > 0 && (
        <ul className="space-y-1 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-[11.5px] text-slate-500 dark:text-slate-400">
          {card.agentLogs.slice(0, 4).map((log) => (
            <li key={log.id} className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate">
                {log.runId && (
                  <span className="font-mono text-[10.5px] text-slate-400 mr-1.5">
                    [{log.runId}]
                  </span>
                )}
                {log.text}
              </span>
              <span className="tabular-nums text-[11px] text-slate-400 whitespace-nowrap">
                {formatRelativeTime(log.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
