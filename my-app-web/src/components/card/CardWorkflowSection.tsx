import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Plus,
  Workflow,
  X,
} from 'lucide-react';
import type {
  Card,
  CardWorkflowStep,
  CliAgent,
  WorkflowStage,
  WorkflowStepStatus,
  WorkflowTemplate,
} from '@/types/kanban';
import {
  WORKFLOW_STAGE_META,
  WORKFLOW_STEP_STATUS_META,
} from '@/types/kanban';
import { CheckboxButton } from '@/components/shared';

import { isConfirmedWorkerRun, resolvedStep } from '@/lib/workflowReview';
import { useAppSelector } from '@/store/hooks';
import { WorkflowReview } from './WorkflowReview';

interface CardWorkflowSectionProps {
  card: Card;
  workflows: WorkflowTemplate[];
  agents: CliAgent[];
  onApplyWorkflow: (workflowId: string) => void;
  onUpdateStep: (
    stepId: string,
    patch: {
      status?: WorkflowStepStatus;
      note?: string;
      evidence?: string;
      updatedBy?: string | null;
    }
  ) => void;
  onAddStep: (title: string, stage: WorkflowStage, tool: string, doneGate: string) => void;
  onRemoveStep: (stepId: string) => void;
}

const STAGES: WorkflowStage[] = ['prep', 'code', 'check', 'ship'];

export function CardWorkflowSection({
  card,
  workflows,
  agents,
  onApplyWorkflow,
  onUpdateStep,
  onAddStep,
  onRemoveStep,
}: CardWorkflowSectionProps) {
  const steps: CardWorkflowStep[] = card.workflowSteps ?? [];
  const [selectedWfId, setSelectedWfId] = useState(
    card.workflowId || workflows[0]?.id || 'wf_feature'
  );
  useEffect(() => {
    setSelectedWfId(card.workflowId || workflows[0]?.id || 'wf_feature');
  }, [card.id, card.workflowId, workflows]);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [addingStep, setAddingStep] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newStage, setNewStage] = useState<WorkflowStage>('check');
  const [newTool, setNewTool] = useState('');

  const agentMap = new Map(agents.map((a) => [a.id, a.name]));
  const reportedStepId = useAppSelector((state) => {
    const task = state.agents.bridgeTasks?.find((entry) => entry.cardId === card.id);
    return state.agents.bridgeConnected && isConfirmedWorkerRun(card, state.workspace.activeBoardId, task)
      ? task?.currentStepId
      : undefined;
  });
  const currentWf = workflows.find((w) => w.id === card.workflowId);

  const doneCount = steps.filter(resolvedStep).length;
  const totalCount = steps.length;
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  const codeSteps = steps.filter((s) => s.stage === 'code');
  const checkSteps = steps.filter((s) => s.stage === 'check');
  const codeDone =
    codeSteps.length > 0 &&
    codeSteps.every((s) => s.status === 'done' || s.status === 'skipped');
  const pendingCheckCount = checkSteps.filter(
    (s) => s.status !== 'done' && s.status !== 'skipped'
  ).length;

  const handleAddStep = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    onAddStep(trimmed, newStage, newTool.trim(), '');
    setNewTitle('');
    setNewTool('');
    setAddingStep(false);
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-[13px] font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Workflow className="w-4 h-4 text-slate-500" />
            <span>Quy trình & Các bước thực hiện</span>
          </h3>
          {totalCount > 0 && (
            <span className="text-[12px] tabular-nums text-slate-500 dark:text-slate-400">
              {doneCount}/{totalCount} · {progressPct}%
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={selectedWfId}
            onChange={(e) => setSelectedWfId(e.target.value)}
            aria-label="Chọn quy trình"
            className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12px] text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#2557D6]"
          >
            {workflows.map((wf) => (
              <option key={wf.id} value={wf.id}>
                {wf.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onApplyWorkflow(selectedWfId)}
            className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {steps.length === 0 ? 'Áp dụng' : 'Đổi luồng'}
          </button>
        </div>
      </div>

      {totalCount > 0 && (
        <>
          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                progressPct === 100 ? 'bg-emerald-600' : 'bg-[#2557D6]'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Connected mini stage pipeline (n8n-like summary strip) */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-slate-500 dark:text-slate-400">
            {STAGES.map((stage, idx) => {
              const stageSteps = steps.filter((s) => s.stage === stage);
              if (stageSteps.length === 0) return null;
              const stageDone = stageSteps.filter(
                (s) => s.status === 'done' || s.status === 'skipped'
              ).length;
              const meta = WORKFLOW_STAGE_META[stage];
              return (
                <React.Fragment key={stage}>
                  {idx > 0 && (
                    <ArrowRight className="w-3 h-3 text-slate-300 dark:text-slate-600 shrink-0" />
                  )}
                  <span className="inline-flex items-center gap-1 whitespace-nowrap">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: meta.accent }}
                      aria-hidden="true"
                    />
                    <span className={stageDone === stageSteps.length ? 'text-emerald-700 dark:text-emerald-400 font-medium' : ''}>
                      {meta.shortLabel}
                    </span>
                    <span className="tabular-nums text-slate-400">
                      {stageDone}/{stageSteps.length}
                    </span>
                  </span>
                </React.Fragment>
              );
            })}
            {currentWf && (
              <span className="ml-auto text-[11px] text-slate-400 hidden sm:inline">
                {currentWf.name}
              </span>
            )}
          </div>
        </>
      )}

      {codeDone && pendingCheckCount > 0 && (
        <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 text-[12px] text-amber-800 dark:text-amber-300">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Còn <strong className="tabular-nums">{pendingCheckCount}</strong> bước kiểm tra sau code.
          </span>
        </div>
      )}

      <WorkflowReview card={card} />
      {steps.length === 0 ? (
        <p className="text-[12.5px] text-slate-500 dark:text-slate-400 py-2">
          Chưa gắn quy trình. Chọn luồng rồi nhấn <strong>Áp dụng</strong>.
        </p>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-[#131A29]">
          {steps.map((step, idx) => {
            const isChecked = step.status === 'done';
            const isSkipped = step.status === 'skipped';
            const stageMeta = WORKFLOW_STAGE_META[step.stage] || WORKFLOW_STAGE_META.code;
            const displayStatus = step.id === reportedStepId ? 'running' : step.status;
            const statusMeta =
              WORKFLOW_STEP_STATUS_META[displayStatus] || WORKFLOW_STEP_STATUS_META.pending;
            const showNoteInput = editingNoteId === step.id;
            const updatedByName = step.updatedBy
              ? agentMap.get(step.updatedBy as CliAgent['id']) || step.updatedBy
              : null;

            return (
              <div key={step.id} className="group px-3 py-2.5 space-y-1.5">
                <div className="flex items-start gap-2.5">
                  <CheckboxButton
                    checked={isChecked}
                    label={isChecked ? 'Đánh dấu lại chưa xong' : 'Đánh dấu bước hoàn tất'}
                    onClick={() =>
                      onUpdateStep(step.id, {
                        status: isChecked ? 'pending' : 'done',
                        updatedBy: 'Người điều phối',
                      })
                    }
                    className="mt-0.5"
                  />

                  <div className="flex-1 min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {idx + 1}.
                      </span>
                      <span
                        className={`text-[13px] font-medium ${
                          isChecked || isSkipped
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {step.title}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
                      <span className={`font-medium ${stageMeta.textClass}`}>
                        {stageMeta.shortLabel}
                      </span>
                      {step.tool && (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                          <span className="font-mono text-[11px]">{step.tool}</span>
                        </>
                      )}
                      {updatedByName && (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                          <span>bởi {updatedByName}</span>
                        </>
                      )}
                    </div>

                    {step.doneGate && (
                      <p className="text-[11.5px] text-slate-400 dark:text-slate-500">
                        Điều kiện pass: {step.doneGate}
                      </p>
                    )}

                    {step.note && !showNoteInput && (
                      <p
                        onClick={() => setEditingNoteId(step.id)}
                        className="text-[12px] text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/70 rounded px-2 py-1 mt-1 cursor-pointer"
                      >
                        {step.note}
                      </p>
                    )}

                    {step.evidence && !showNoteInput && (
                      <p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 bg-emerald-50/60 dark:bg-emerald-950/30 rounded px-2 py-1 mt-1 break-all">
                        Bằng chứng: {step.evidence}
                      </p>
                    )}

                    {showNoteInput && (
                      <input
                        autoFocus
                        type="text"
                        defaultValue={step.note || ''}
                        placeholder="Ghi kết quả, output test, commit hoặc link PR..."
                        onBlur={(e) => {
                          onUpdateStep(step.id, { note: e.target.value.trim(), updatedBy: 'Người điều phối' });
                          setEditingNoteId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          if (e.key === 'Escape') setEditingNoteId(null);
                        }}
                        className="w-full h-7 px-2 mt-1 rounded border border-[#2557D6] bg-white dark:bg-slate-900 text-[12px] text-slate-900 dark:text-slate-100 focus:outline-none"
                      />
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <select
                      value={step.status}
                      aria-label={`Trạng thái bước ${idx + 1}`}
                      onChange={(e) =>
                        onUpdateStep(step.id, {
                          status: e.target.value as WorkflowStepStatus,
                          updatedBy: 'Người điều phối',
                        })
                      }
                      className={`h-6 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] font-medium focus:outline-none focus:border-[#2557D6] ${statusMeta.textClass}`}
                    >
                      <option value="pending">Chờ</option>
                      <option value="running">Đang làm</option>
                      <option value="done">Xong</option>
                      <option value="skipped">Bỏ qua</option>
                      <option value="failed">Lỗi</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingNoteId(showNoteInput ? null : step.id)
                      }
                      className="text-[11px] text-slate-400 hover:text-[#2557D6] dark:hover:text-blue-400 px-1"
                      title="Ghi chú bằng chứng / kết quả"
                    >
                      Ghi chú
                    </button>
                    <button
                      type="button"
                      aria-label="Xoá bước"
                      onClick={() => onRemoveStep(step.id)}
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-opacity"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {addingStep ? (
        <form onSubmit={handleAddStep} className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 space-y-2">
          <div className="flex flex-wrap gap-2">
            <input
              autoFocus
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Tên bước (vd: Kiểm tra migration trên DB staging)"
              className="flex-1 min-w-[180px] h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12.5px] focus:outline-none focus:border-[#2557D6]"
            />
            <select
              value={newStage}
              onChange={(e) => setNewStage(e.target.value as WorkflowStage)}
              className="h-8 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12px] focus:outline-none"
            >
              {STAGES.map((st) => (
                <option key={st} value={st}>
                  {WORKFLOW_STAGE_META[st].shortLabel}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newTool}
              onChange={(e) => setNewTool(e.target.value)}
              placeholder="Tool (tuỳ chọn)"
              className="w-36 h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12px] font-mono focus:outline-none focus:border-[#2557D6]"
            />
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setAddingStep(false)}
              className="px-2.5 py-1 rounded text-[12px] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              Huỷ
            </button>
            <button
              type="submit"
              className="px-3 py-1 rounded text-[12px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0]"
            >
              Thêm bước
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setAddingStep(true)}
          className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-600 dark:text-slate-400 hover:text-[#2557D6] dark:hover:text-blue-400"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Thêm bước riêng cho thẻ này</span>
        </button>
      )}
    </section>
  );
}
