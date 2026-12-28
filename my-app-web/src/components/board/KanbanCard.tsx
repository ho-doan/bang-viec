import React from 'react';
import { ArrowRight, CheckSquare, MessageSquare, Workflow } from 'lucide-react';
import type { Card, CliAgent, ColumnRole, Label, Member } from '@/types/kanban';
import { COMPLEXITY_META } from '@/types/kanban';
import { cardAgentStatusMeta } from '@/lib/workflowReview';
import { checkoutReadinessIssue } from '@/lib/taskMeta';
import { useAppSelector } from '@/store/hooks';
import { selectRunningTasks } from '@/store/selectors';
import {
  AvatarStack,
  CheckboxButton,
  DueDateText,
  LabelTag,
  PriorityIndicator,
} from '@/components/shared';

interface KanbanCardProps {
  card: Card;
  columnRole?: ColumnRole;
  labels: Label[];
  members: Member[];
  assignedAgent?: CliAgent | null;
  isDragging: boolean;
  onOpen: () => void;
  onToggleComplete: () => void;
  onSendToReady?: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onDragEnd: () => void;
}

export function KanbanCard({
  card,
  columnRole,
  labels,
  members,
  assignedAgent,
  isDragging,
  onOpen,
  onToggleComplete,
  onSendToReady,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: KanbanCardProps) {
  const doneCount = card.checklist.filter((i) => i.done).length;
  const totalChecklist = card.checklist.length;
  const wfSteps = card.workflowSteps ?? [];
  const wfDoneCount = wfSteps.filter(
    (s) => s.status === 'done' || s.status === 'skipped'
  ).length;
  const wfTotal = wfSteps.length;
  const confirmed = useAppSelector((state) => selectRunningTasks(state).includes(card));
  const agentStatus = card.agentStatus && card.agentStatus !== 'idle'
    ? cardAgentStatusMeta(card, confirmed)
    : null;
  const showSendToReady = columnRole === 'backlog' && Boolean(onSendToReady);
  const checkoutIssue = !card.completed && (columnRole === 'backlog' || columnRole === 'ready')
    ? checkoutReadinessIssue(card)
    : null;

  return (
    <article
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      className={`kanban-card group bg-white dark:bg-[#192234] rounded-lg border border-slate-200/90 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600 hover:shadow-sm cursor-pointer overflow-hidden ${
        isDragging ? 'kanban-card-dragging' : ''
      }`}
    >
      {card.coverColor && (
        <div
          className="h-1.5 w-full"
          style={{ backgroundColor: card.coverColor }}
          aria-hidden="true"
        />
      )}

      <div className="p-3 space-y-2">
        {(card.ticketKey || labels.length > 0 || showSendToReady) && (
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 min-w-0">
              {card.ticketKey && (
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  {card.ticketKey}
                </span>
              )}
              {card.ticketKey && labels.length > 0 && (
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
              )}
              {labels.map((lbl) => (
                <LabelTag key={lbl.id} label={lbl} />
              ))}
            </div>

            {showSendToReady && !checkoutIssue && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSendToReady?.();
                }}
                title="Đưa sang cột Ready để Agent CLI nhận việc"
                className="opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity inline-flex items-center gap-0.5 text-[11px] font-medium text-[#2557D6] dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
              >
                <span>Ready</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
        {checkoutIssue && (
          <p className="rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {checkoutIssue}
          </p>
        )}

        <div className="flex items-start gap-2">
          <CheckboxButton
            checked={card.completed}
            label={
              card.completed ? 'Bỏ đánh dấu hoàn thành' : 'Đánh dấu hoàn thành'
            }
            onClick={(e) => {
              e.stopPropagation();
              onToggleComplete();
            }}
            className="mt-0.5"
          />
          <h3
            className={`text-[13.5px] leading-[1.4] font-medium flex-1 min-w-0 ${
              card.completed
                ? 'line-through text-slate-400 dark:text-slate-500'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {card.title}
          </h3>
        </div>

        {(agentStatus || assignedAgent) && (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {assignedAgent && (
              <span className="font-medium text-slate-700 dark:text-slate-300 truncate">
                {assignedAgent.name}
              </span>
            )}
            {assignedAgent && agentStatus && (
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                ·
              </span>
            )}
            {agentStatus && (
              <span className={`font-medium whitespace-nowrap ${agentStatus.colorClass}`}>
                {agentStatus.label}
              </span>
            )}
          </div>
        )}

        <div className="pt-0.5 flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
            <PriorityIndicator priority={card.priority} compact />

            {card.complexity && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span
                  title={`Độ phức tạp: ${COMPLEXITY_META[card.complexity].label}`}
                  className={`font-medium whitespace-nowrap ${COMPLEXITY_META[card.complexity].textClass}`}
                >
                  {COMPLEXITY_META[card.complexity].shortLabel}
                </span>
              </>
            )}

            {card.dueDate && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <DueDateText
                  dueDate={card.dueDate}
                  completed={card.completed}
                  showIcon
                />
              </>
            )}

            {wfTotal > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span
                  title="Tiến độ bước trong quy trình"
                  className={`inline-flex items-center gap-1 tabular-nums whitespace-nowrap ${
                    wfDoneCount === wfTotal
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : ''
                  }`}
                >
                  <Workflow className="w-3 h-3 shrink-0" />
                  <span>
                    {wfDoneCount}/{wfTotal}
                  </span>
                </span>
              </>
            )}

            {totalChecklist > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span
                  className={`inline-flex items-center gap-1 tabular-nums whitespace-nowrap ${
                    doneCount === totalChecklist
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : ''
                  }`}
                >
                  <CheckSquare className="w-3 h-3 shrink-0" />
                  <span>
                    {doneCount}/{totalChecklist}
                  </span>
                </span>
              </>
            )}

            {card.comments.length > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 tabular-nums whitespace-nowrap">
                  <MessageSquare className="w-3 h-3 shrink-0" />
                  <span>{card.comments.length}</span>
                </span>
              </>
            )}
          </div>

          {members.length > 0 && <AvatarStack members={members} max={2} size="xs" />}
        </div>
      </div>
    </article>
  );
}
