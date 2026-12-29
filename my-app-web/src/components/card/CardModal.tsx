import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, GitBranch, X } from 'lucide-react';
import type {
  AgentCliKey,
  Board,
  Card,
  CliAgent,
  Label,
  Member,
  TaskMemory,
  WorkflowStage,
  WorkflowStepStatus,
  WorkflowTemplate,
} from '@/types/kanban';
import { buildTaskBranch, checkoutReadinessIssue, findBranchCollisions, requiresCheckoutTarget } from '@/lib/taskMeta';
import type { CardPatch } from '@/store/workspaceSlice';
import { Modal } from '@/components/shared';
import { ChecklistSection } from './ChecklistSection';
import { CommentsSection } from './CommentsSection';
import { ActivitySection } from './ActivitySection';
import { CardSidebar } from './CardSidebar';
import { CardAgentSection } from './CardAgentSection';
import { CardMemorySection } from './CardMemorySection';
import { CardWorkflowSection } from './CardWorkflowSection';
import { CardWorkflowActions } from './CardWorkflowActions';

interface CardModalProps {
  board: Board;
  card: Card;
  members: Member[];
  agents: CliAgent[];
  workflows: WorkflowTemplate[];
  currentMemberId: string;
  onClose: () => void;
  onPatchCard: (patch: CardPatch) => void;
  onMoveColumn: (toColumnId: string) => void;
  onSendToReady: () => void;
  onDispatchCard: (agentId: AgentCliKey) => void;
  onStopCard: (reason?: string) => void;
  onAskDecision: (question: string) => Promise<boolean>;
  onAnswerDecision: (answer: string, resumeToReady: boolean) => Promise<boolean>;
  onApproveCard: () => void;
  onResolveApproach: (action: 'approve' | 'skip', answers?: string) => Promise<boolean>;
  onRequestRevision: (feedback: string) => Promise<boolean>;
  onCompleteCard: (outcome: 'done' | 'failed', summary?: string) => void;
  onSaveMemory: (memory: TaskMemory, expectedUpdatedAt: string) => Promise<TaskMemory | null>;
  onCopyNotice: (msg: string) => void;
  onApplyWorkflow: (workflowId: string) => void;
  onUpdateWorkflowStep: (
    stepId: string,
    patch: {
      status?: WorkflowStepStatus;
      note?: string;
      evidence?: string;
      updatedBy?: string | null;
    }
  ) => void;
  onAddWorkflowStep: (
    title: string,
    stage: WorkflowStage,
    tool: string,
    doneGate: string
  ) => void;
  onRemoveWorkflowStep: (stepId: string) => void;
  onAddChecklistItem: (text: string) => void;
  onToggleChecklistItem: (itemId: string) => void;
  onRemoveChecklistItem: (itemId: string) => void;
  onAddComment: (text: string) => void;
  onDeleteComment: (commentId: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onCreateLabel: (label: Label) => void;
}

export function CardModal({
  board,
  card,
  members,
  agents,
  workflows,
  currentMemberId,
  onClose,
  onPatchCard,
  onMoveColumn,
  onSendToReady,
  onDispatchCard,
  onStopCard,
  onAskDecision,
  onAnswerDecision,
  onApproveCard,
  onResolveApproach,
  onRequestRevision,
  onCompleteCard,
  onSaveMemory,
  onCopyNotice,
  onApplyWorkflow,
  onUpdateWorkflowStep,
  onAddWorkflowStep,
  onRemoveWorkflowStep,
  onAddChecklistItem,
  onToggleChecklistItem,
  onRemoveChecklistItem,
  onAddComment,
  onDeleteComment,
  onDuplicate,
  onDelete,
  onCreateLabel,
}: CardModalProps) {
  const [titleDraft, setTitleDraft] = useState(card.title);
  const [descDraft, setDescDraft] = useState(card.description);
  const [repoDraft, setRepoDraft] = useState(card.repoUrl || '');
  const baseBranchValue = card.baseBranch ?? (requiresCheckoutTarget(card) ? '' : 'main');
  const checkoutIssue = checkoutReadinessIssue(card);
  const [baseBranchDraft, setBaseBranchDraft] = useState(baseBranchValue);
  const [taskBranchDraft, setTaskBranchDraft] = useState(card.taskBranch || '');
  const [criteriaDraft, setCriteriaDraft] = useState(card.acceptanceCriteria || '');

  useEffect(() => {
    setTitleDraft(card.title);
    setDescDraft(card.description);
    setRepoDraft(card.repoUrl || '');
    setBaseBranchDraft(baseBranchValue);
    setTaskBranchDraft(card.taskBranch || '');
    setCriteriaDraft(card.acceptanceCriteria || '');
  }, [
    card.id,
    card.title,
    card.description,
    card.repoUrl,
    baseBranchValue,
    card.taskBranch,
    card.acceptanceCriteria,
  ]);

  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const branchCollisions = useMemo(
    () => findBranchCollisions(board.cards, card.id, taskBranchDraft),
    [board.cards, card.id, taskBranchDraft]
  );

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== card.title) {
      onPatchCard({ title: trimmed });
    } else {
      setTitleDraft(card.title);
    }
  };

  const commitDesc = () => {
    if (descDraft !== card.description) {
      onPatchCard({ description: descDraft });
    }
  };

  return (
    <Modal
      onClose={onClose}
      maxWidthClass="max-w-[920px]"
      labelledBy="card-modal-title"
      className="max-h-[90dvh] flex flex-col"
    >
      {card.coverColor && (
        <div
          className="h-2.5 w-full shrink-0"
          style={{ backgroundColor: card.coverColor }}
        />
      )}

      <div className="px-5 sm:px-6 pt-4 pb-3 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-500 dark:text-slate-400 mb-1.5">
            {card.ticketKey && (
              <>
                <span className="font-mono font-medium text-slate-600 dark:text-slate-300">
                  {card.ticketKey}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>{board.title}</span>
            <span aria-hidden="true">/</span>
            <select
              value={card.columnId}
              onChange={(e) => onMoveColumn(e.target.value)}
              className="bg-transparent font-medium text-slate-800 dark:text-slate-200 hover:text-[#2557D6] dark:hover:text-blue-400 focus:outline-none cursor-pointer"
            >
              {board.columns.map((c) => (
                <option key={c.id} value={c.id} className="bg-white dark:bg-slate-900">
                  {c.title}
                </option>
              ))}
            </select>
          </div>
          <input
            id="card-modal-title"
            type="text"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
            className="w-full text-[19px] sm:text-[21px] font-display font-semibold tracking-tight text-slate-900 dark:text-white bg-transparent border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-[#2557D6] rounded-md px-1 -mx-1 py-0.5 focus:outline-none"
          />
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng chi tiết công việc"
          className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto board-scroll grid grid-cols-1 lg:grid-cols-[1fr_268px]">
        <div className="p-5 sm:p-6 space-y-6 lg:border-r border-slate-100 dark:border-slate-800">
          <section className="space-y-2">
            <h3 className="text-[13px] font-semibold text-slate-800 dark:text-slate-100">
              Mô tả
            </h3>
            <textarea
              rows={4}
              value={descDraft}
              onChange={(e) => setDescDraft(e.target.value)}
              onBlur={commitDesc}
              placeholder="Thêm mô tả chi tiết, yêu cầu hoặc liên kết tài liệu..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2.5 text-[13.5px] leading-relaxed text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#2557D6]"
            />
          </section>

          {/* Task inputs: repo, isolated branch & acceptance criteria */}
          <section className="space-y-3 p-3.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#131A29]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[12.5px] font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5 text-slate-500" />
                <span>Đầu vào của task (Repo, nhánh riêng & tiêu chí hoàn thành)</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  const autoBranch = buildTaskBranch(card.ticketKey, card.title, card.id);
                  setTaskBranchDraft(autoBranch);
                  onPatchCard({ taskBranch: autoBranch });
                }}
                className="text-[11px] font-medium text-[#2557D6] dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Tạo nhánh riêng
              </button>
            </div>

            {checkoutIssue && (
              <p role="status" className="mb-2 rounded-md bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                {checkoutIssue}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[12px]">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 block">Repository</span>
                <input
                  type="text"
                  value={repoDraft}
                  onChange={(e) => setRepoDraft(e.target.value)}
                  onBlur={() => {
                    if (repoDraft.trim() !== (card.repoUrl || '')) {
                      onPatchCard({ repoUrl: repoDraft.trim() || null });
                    }
                  }}
                  placeholder="github.com/org/repo"
                  className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 font-mono text-[11.5px] focus:outline-none focus:border-[#2557D6]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 block">Nhánh gốc</span>
                <input
                  type="text"
                  value={baseBranchDraft}
                  onChange={(e) => setBaseBranchDraft(e.target.value)}
                  onBlur={() => {
                    if (baseBranchDraft.trim() !== baseBranchValue) {
                      onPatchCard({ baseBranch: baseBranchDraft.trim() || null });
                    }
                  }}
                  placeholder={requiresCheckoutTarget(card) ? 'Nhập nhánh đã xác nhận' : 'main'}
                  className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 font-mono text-[11.5px] focus:outline-none focus:border-[#2557D6]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500 block">Nhánh riêng của task</span>
                <input
                  type="text"
                  value={taskBranchDraft}
                  onChange={(e) => setTaskBranchDraft(e.target.value)}
                  onBlur={() => {
                    if (taskBranchDraft.trim() !== (card.taskBranch || '')) {
                      onPatchCard({ taskBranch: taskBranchDraft.trim() || null });
                    }
                  }}
                  placeholder="task/bv-104-..."
                  className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 font-mono text-[11.5px] focus:outline-none focus:border-[#2557D6]"
                />
              </label>
            </div>

            {branchCollisions.length > 0 && (
              <p className="flex items-center gap-1.5 text-[11.5px] text-amber-700 dark:text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Trùng nhánh với task đang mở:{' '}
                  {branchCollisions.map((c) => c.ticketKey || c.title).join(', ')}. Hãy đổi nhánh riêng để tránh giẫm chân.
                </span>
              </p>
            )}

            <label className="space-y-1 block">
              <span className="text-[11px] text-slate-500 block">Tiêu chí hoàn thành</span>
              <textarea
                rows={3}
                value={criteriaDraft}
                onChange={(e) => setCriteriaDraft(e.target.value)}
                onBlur={() => {
                  if (criteriaDraft !== (card.acceptanceCriteria || '')) {
                    onPatchCard({ acceptanceCriteria: criteriaDraft });
                  }
                }}
                placeholder="- Điều kiện đạt 1&#10;- Điều kiện đạt 2&#10;- Build / test pass"
                className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 text-[12.5px] leading-relaxed text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#2557D6]"
              />
            </label>
          </section>

          <CardAgentSection
            key={card.id}
            board={board}
            card={card}
            agents={agents}
            onPatchCard={onPatchCard}
            onSendToReady={onSendToReady}
            onDispatchCard={onDispatchCard}
            onStopCard={onStopCard}
            onAskDecision={onAskDecision}
            onAnswerDecision={onAnswerDecision}
            onApproveCard={onApproveCard}
            onResolveApproach={onResolveApproach}
            onRequestRevision={onRequestRevision}
            onCompleteCard={onCompleteCard}
            onCopyNotice={onCopyNotice}
          />

          <CardWorkflowActions key={card.currentRunId ?? card.id} cardId={card.id} runId={card.currentRunId}
            canApprove={card.agentStatus === 'review' || card.agentStatus === 'needs_decision'} />

          <CardMemorySection
            key={card.id}
            board={board}
            card={card}
            onSaveMemory={onSaveMemory}
            onCopyNotice={onCopyNotice}
          />

          <CardWorkflowSection
            card={card}
            workflows={workflows}
            agents={agents}
            onApplyWorkflow={onApplyWorkflow}
            onUpdateStep={onUpdateWorkflowStep}
            onAddStep={onAddWorkflowStep}
            onRemoveStep={onRemoveWorkflowStep}
          />

          <ChecklistSection
            items={card.checklist}
            onAdd={onAddChecklistItem}
            onToggle={onToggleChecklistItem}
            onRemove={onRemoveChecklistItem}
          />

          <CommentsSection
            comments={card.comments}
            memberMap={memberMap}
            currentMember={memberMap.get(currentMemberId)}
            onAdd={onAddComment}
            onDelete={onDeleteComment}
          />

          <ActivitySection
            taskId={card.id}
            activities={card.activities}
            agentLogs={card.agentLogs}
            memberMap={memberMap}
          />
        </div>

        <CardSidebar
          board={board}
          card={card}
          members={members}
          onPatch={onPatchCard}
          onCreateLabel={onCreateLabel}
          onDuplicate={onDuplicate}
          onDelete={onDelete}
        />
      </div>
    </Modal>
  );
}
