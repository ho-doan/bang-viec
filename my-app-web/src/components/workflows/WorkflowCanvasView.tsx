import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Board,
  WorkflowStage,
  WorkflowTemplate,
  WorkflowTemplateStep,
} from '@/types/kanban';
import { WORKFLOW_STAGE_META } from '@/types/kanban';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectWorkflowSyncStatus } from '@/store/selectors';
import { retryWorkflowSync, useServerWorkflows } from '@/store/workflowSync';
import { WorkflowCapabilitiesPanel } from './WorkflowCapabilitiesPanel';

interface WorkflowCanvasViewProps {
  board: Board;
  workflows: WorkflowTemplate[];
  onCreateWorkflow: (name: string, description: string, accentColor: string) => void;
  onDeleteWorkflow: (workflowId: string) => void;
  onAddStep: (
    workflowId: string,
    title: string,
    stage: WorkflowStage,
    tool: string,
    doneGate: string
  ) => void;
  onUpdateStep: (
    workflowId: string,
    stepId: string,
    patch: Partial<Omit<WorkflowTemplateStep, 'id'>>
  ) => void;
  onRemoveStep: (workflowId: string, stepId: string) => void;
  onMoveStep: (workflowId: string, stepId: string, direction: 'prev' | 'next') => void;
  onResetDefaults: () => void;
}

const STAGES: WorkflowStage[] = ['prep', 'code', 'check', 'ship'];

export function WorkflowCanvasView({
  board,
  workflows,
  onCreateWorkflow,
  onDeleteWorkflow,
  onAddStep,
  onUpdateStep,
  onRemoveStep,
  onMoveStep,
  onResetDefaults,
}: WorkflowCanvasViewProps) {
  const dispatch = useAppDispatch();
  const syncStatus = useAppSelector(selectWorkflowSyncStatus);
  const [activeId, setActiveId] = useState(workflows[0]?.id || '');
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [creatingWf, setCreatingWf] = useState(false);
  const [newWfName, setNewWfName] = useState('');
  const [newWfDesc, setNewWfDesc] = useState('');

  const [addingNode, setAddingNode] = useState(false);
  const [nodeTitle, setNodeTitle] = useState('');
  const [nodeStage, setNodeStage] = useState<WorkflowStage>('check');
  const [nodeTool, setNodeTool] = useState('');
  const [nodeGate, setNodeGate] = useState('');

  const activeWf = useMemo(
    () => workflows.find((w) => w.id === activeId) || workflows[0],
    [workflows, activeId]
  );

  const cardCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const card of Object.values(board.cards)) {
      if (card.workflowId) {
        map.set(card.workflowId, (map.get(card.workflowId) || 0) + 1);
      }
    }
    return map;
  }, [board.cards]);

  const handleCreateWf = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newWfName.trim();
    if (!name) return;
    onCreateWorkflow(name, newWfDesc.trim(), '#2557D6');
    setNewWfName('');
    setNewWfDesc('');
    setCreatingWf(false);
  };

  const handleAddNode = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWf || !nodeTitle.trim()) return;
    onAddStep(activeWf.id, nodeTitle.trim(), nodeStage, nodeTool.trim(), nodeGate.trim());
    setNodeTitle('');
    setNodeTool('');
    setNodeGate('');
    setAddingNode(false);
  };

  if (!activeWf) return null;

  return (
    <div className="flex-1 overflow-auto board-scroll px-4 sm:px-6 py-5">
      <div className="max-w-[1360px] mx-auto grid grid-cols-1 lg:grid-cols-[276px_1fr] gap-5 items-start">
        {/* Left: Workflow Templates List */}
        <aside className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-[13.5px] font-semibold text-slate-900 dark:text-white">
              Bộ quy trình ({workflows.length})
            </h2>
            <button
              type="button"
              onClick={() => setCreatingWf((v) => !v)}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#2557D6] dark:text-blue-400 hover:underline"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tạo mới</span>
            </button>
          </div>

          {(syncStatus === 'offline' || syncStatus === 'conflict') && (
            <div role="status" className="rounded-lg bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-[12px] text-amber-900 dark:text-amber-200">
              <p>{syncStatus === 'conflict'
                ? 'Quy trình trên server đã thay đổi. Bản của bạn vẫn được giữ trong trình duyệt.'
                : 'Chưa đồng bộ được quy trình với server.'}</p>
              <button
                type="button"
                className="mt-1 font-medium underline"
                onClick={() => {
                  if (syncStatus === 'offline') {
                    dispatch(retryWorkflowSync());
                  } else if (window.confirm('Tải quy trình từ server và bỏ bản chỉnh sửa trong trình duyệt?')) {
                    dispatch(useServerWorkflows());
                  }
                }}
              >
                {syncStatus === 'conflict' ? 'Tải bản trên server' : 'Thử đồng bộ lại'}
              </button>
            </div>
          )}

          {creatingWf && (
            <form onSubmit={handleCreateWf} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 space-y-2">
              <input
                autoFocus
                type="text"
                value={newWfName}
                onChange={(e) => setNewWfName(e.target.value)}
                placeholder="Tên quy trình (vd: Deploy DB)"
                className="w-full h-8 px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12.5px] focus:outline-none focus:border-[#2557D6]"
              />
              <input
                type="text"
                value={newWfDesc}
                onChange={(e) => setNewWfDesc(e.target.value)}
                placeholder="Mô tả ngắn..."
                className="w-full h-8 px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12px] focus:outline-none focus:border-[#2557D6]"
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setCreatingWf(false)}
                  className="px-2 py-1 text-[11.5px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  Huỷ
                </button>
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded bg-[#2557D6] text-white text-[11.5px] font-medium hover:bg-[#1E46B0]"
                >
                  Lưu
                </button>
              </div>
            </form>
          )}

          <div className="space-y-1">
            {workflows.map((wf) => {
              const selected = wf.id === activeWf.id;
              const count = cardCounts.get(wf.id) || 0;
              return (
                <button
                  key={wf.id}
                  type="button"
                  onClick={() => {
                    setActiveId(wf.id);
                    setEditingStepId(null);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors space-y-1 ${
                    selected
                      ? 'bg-[#2557D6]/10 dark:bg-[#2557D6]/20 text-slate-900 dark:text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2 h-2 rounded-[3px] shrink-0"
                      style={{ backgroundColor: wf.accentColor }}
                      aria-hidden="true"
                    />
                    <span className="text-[13px] font-medium truncate flex-1">{wf.name}</span>
                  </div>
                  <div className="pl-4 text-[11.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {wf.steps.length} node · {count} thẻ đang dùng
                  </div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onResetDefaults}
            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg text-[12px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border-t border-slate-100 dark:border-slate-800 pt-3"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Khôi phục các mẫu mặc định</span>
          </button>
        </aside>

        {/* Right: n8n-style Node Flow Canvas */}
        <section className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <h2 className="text-[17px] font-display font-bold tracking-tight text-slate-900 dark:text-white">
                {activeWf.name}
              </h2>
              {activeWf.description && (
                <p className="text-[13px] text-slate-500 dark:text-slate-400 max-w-[70ch]">
                  {activeWf.description}
                </p>
              )}
            </div>

            {workflows.length > 1 && (
              <button
                type="button"
                onClick={() => onDeleteWorkflow(activeWf.id)}
                className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                title="Xoá quy trình này"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>

          <WorkflowCapabilitiesPanel key={activeWf.id} workflow={activeWf} />

          {/* Connected horizontal node canvas */}
          <div className="p-3 sm:p-6 overflow-x-hidden xl:overflow-x-auto board-scroll bg-[#F8FAFC] dark:bg-[#0D1321] bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:18px_18px]">
            <div className="flex min-w-0 flex-col items-stretch gap-0 py-2 xl:min-w-max xl:flex-row">
              {activeWf.steps.map((step, idx) => {
                const stageMeta = WORKFLOW_STAGE_META[step.stage] || WORKFLOW_STAGE_META.code;
                const isEditing = editingStepId === step.id;

                return (
                  <React.Fragment key={step.id}>
                    <div data-workflow-step={step.id} className="w-full min-w-0 rounded-xl bg-white dark:bg-[#192234] border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden flex flex-col xl:w-[248px] xl:shrink-0">
                      <div
                        className="h-1.5 w-full shrink-0"
                        style={{ backgroundColor: stageMeta.accent }}
                        aria-hidden="true"
                      />

                      <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                        {isEditing ? (
                          <div className="min-w-0 space-y-2">
                            <input
                              type="text"
                              value={step.title}
                              onChange={(e) =>
                                onUpdateStep(activeWf.id, step.id, { title: e.target.value })
                              }
                              className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[12.5px] font-medium focus:outline-none focus:border-[#2557D6]"
                            />
                            <select
                              value={step.stage}
                              onChange={(e) =>
                                onUpdateStep(activeWf.id, step.id, {
                                  stage: e.target.value as WorkflowStage,
                                })
                              }
                              className="w-full h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[12px] focus:outline-none"
                            >
                              {STAGES.map((st) => (
                                <option key={st} value={st}>
                                  {WORKFLOW_STAGE_META[st].label}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={step.tool}
                              onChange={(e) =>
                                onUpdateStep(activeWf.id, step.id, { tool: e.target.value })
                              }
                              placeholder="Công cụ (vd: vitest / tsc)"
                              className="w-full h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11.5px] font-mono focus:outline-none"
                            />
                            <textarea
                              rows={2}
                              value={step.doneGate}
                              onChange={(e) =>
                                onUpdateStep(activeWf.id, step.id, { doneGate: e.target.value })
                              }
                              placeholder="Điều kiện pass bước này..."
                              className="w-full p-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11.5px] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setEditingStepId(null)}
                              className="w-full h-7 rounded bg-[#2557D6] text-white text-[12px] font-medium hover:bg-[#1E46B0]"
                            >
                              Xong
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className={`font-semibold ${stageMeta.textClass}`}>
                                  #{idx + 1} · {stageMeta.shortLabel}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setEditingStepId(step.id)}
                                  className="text-slate-400 hover:text-[#2557D6] dark:hover:text-blue-400"
                                >
                                  Sửa
                                </button>
                              </div>
                              <h3 className="break-words [overflow-wrap:anywhere] text-[13.5px] font-semibold leading-snug text-slate-900 dark:text-white">
                                {step.title}
                              </h3>
                              {step.tool && (
                                <div className="break-words [overflow-wrap:anywhere] font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {step.tool}
                                </div>
                              )}
                              {step.doneGate && (
                                <p className="break-words [overflow-wrap:anywhere] text-[12px] leading-relaxed text-slate-600 dark:text-slate-400 pt-1">
                                  Gate: {step.doneGate}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => onMoveStep(activeWf.id, step.id, 'prev')}
                                  aria-label="Chuyển node sang trái"
                                  className="p-1 rounded text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-25"
                                >
                                  <ArrowLeft className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === activeWf.steps.length - 1}
                                  onClick={() => onMoveStep(activeWf.id, step.id, 'next')}
                                  aria-label="Chuyển node sang phải"
                                  className="p-1 rounded text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-25"
                                >
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              {activeWf.steps.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => onRemoveStep(activeWf.id, step.id)}
                                  aria-label="Xoá node"
                                  className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Connector arrow between nodes */}
                    <div className="flex shrink-0 flex-col items-center py-1 xl:flex-row xl:px-1 xl:py-0" aria-hidden="true">
                      <div className="h-5 w-0.5 bg-slate-300 dark:bg-slate-600 xl:h-0.5 xl:w-5" />
                      <ArrowRight className="-mt-1.5 h-4 w-4 rotate-90 text-slate-400 dark:text-slate-500 xl:-ml-1.5 xl:mt-0 xl:rotate-0" />
                    </div>
                  </React.Fragment>
                );
              })}

              {/* Add Node Card */}
              <div className="flex w-full min-w-0 flex-col justify-center xl:w-[232px] xl:shrink-0">
                {addingNode ? (
                  <form
                    onSubmit={handleAddNode}
                    className="min-w-0 rounded-xl bg-white dark:bg-[#192234] border border-[#2557D6] p-3.5 space-y-2 shadow-xs"
                  >
                    <input
                      autoFocus
                      type="text"
                      value={nodeTitle}
                      onChange={(e) => setNodeTitle(e.target.value)}
                      placeholder="Tên node mới..."
                      className="w-full h-8 px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[12.5px] focus:outline-none focus:border-[#2557D6]"
                    />
                    <select
                      value={nodeStage}
                      onChange={(e) => setNodeStage(e.target.value as WorkflowStage)}
                      className="w-full h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[12px] focus:outline-none"
                    >
                      {STAGES.map((st) => (
                        <option key={st} value={st}>
                          {WORKFLOW_STAGE_META[st].label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={nodeTool}
                      onChange={(e) => setNodeTool(e.target.value)}
                      placeholder="Tool (vd: playwright)"
                      className="w-full h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11.5px] font-mono focus:outline-none"
                    />
                    <input
                      type="text"
                      value={nodeGate}
                      onChange={(e) => setNodeGate(e.target.value)}
                      placeholder="Tiêu chí pass..."
                      className="w-full h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11.5px] focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setAddingNode(false)}
                        className="px-2 py-1 text-[11.5px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
                      >
                        Huỷ
                      </button>
                      <button
                        type="submit"
                        className="px-2.5 py-1 rounded bg-[#2557D6] text-white text-[11.5px] font-medium hover:bg-[#1E46B0]"
                      >
                        Thêm node
                      </button>
                    </div>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingNode(true)}
                    className="h-28 rounded-xl border border-dashed border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 hover:border-[#2557D6] hover:text-[#2557D6] dark:hover:text-blue-400 transition-colors flex flex-col items-center justify-center gap-1.5 text-[12.5px] font-medium"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Thêm bước (node)</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
