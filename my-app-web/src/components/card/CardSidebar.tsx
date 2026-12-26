import { useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  Flag,
  Gauge,
  Plus,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { Board, Card, Complexity, Label, Member, Priority } from '@/types/kanban';
import { COMPLEXITY_META, COVER_SWATCHES } from '@/types/kanban';
import { COMPLEXITY_ORDER } from '@/lib/complexity';
import type { CardPatch } from '@/store/workspaceSlice';
import {
  Avatar,
  DueDateText,
  LabelTag,
  PriorityIndicator,
} from '@/components/shared';
import { LabelCreator } from './LabelCreator';

const PRIORITIES: Priority[] = ['low', 'medium', 'high', 'urgent'];

interface CardSidebarProps {
  board: Board;
  card: Card;
  members: Member[];
  onPatch: (patch: CardPatch) => void;
  onCreateLabel: (label: Label) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

export function CardSidebar({
  board,
  card,
  members,
  onPatch,
  onCreateLabel,
  onDuplicate,
  onDelete,
}: CardSidebarProps) {
  const [showNewLabel, setShowNewLabel] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const toggleLabel = (labelId: string) => {
    const exists = card.labelIds.includes(labelId);
    onPatch({
      labelIds: exists
        ? card.labelIds.filter((id) => id !== labelId)
        : [...card.labelIds, labelId],
    });
  };

  const toggleAssignee = (memberId: string) => {
    const exists = card.assigneeIds.includes(memberId);
    onPatch({
      assigneeIds: exists
        ? card.assigneeIds.filter((id) => id !== memberId)
        : [...card.assigneeIds, memberId],
    });
  };

  return (
    <div className="p-5 space-y-5 bg-slate-50/60 dark:bg-[#0F1523]/70 text-[13px]">
      <button
        type="button"
        onClick={() =>
          onPatch({
            completed: !card.completed,
            activityText: card.completed
              ? 'đã mở lại công việc'
              : 'đã đánh dấu hoàn thành công việc',
          })
        }
        className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg font-medium border transition-colors ${
          card.completed
            ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
            : 'bg-white dark:bg-[#192234] border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:border-emerald-500'
        }`}
      >
        <Check className="w-4 h-4" />
        <span>{card.completed ? 'Đã hoàn thành' : 'Đánh dấu hoàn thành'}</span>
      </button>

      <div className="space-y-1.5">
        <div className="text-[12px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <Flag className="w-3.5 h-3.5" />
          <span>Mức ưu tiên</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {PRIORITIES.map((p) => {
            const active = card.priority === p;
            return (
              <button
                key={p}
                type="button"
                onClick={() => onPatch({ priority: p })}
                className={`px-2.5 py-1.5 rounded-md border text-[12px] flex items-center transition-colors ${
                  active
                    ? 'bg-white dark:bg-[#192234] border-[#2557D6] font-medium shadow-xs'
                    : 'bg-transparent border-slate-200 dark:border-slate-800 hover:bg-white/70 dark:hover:bg-slate-800/50'
                }`}
              >
                <PriorityIndicator priority={p} />
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-[12px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <Gauge className="w-3.5 h-3.5" />
          <span>Độ phức tạp</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {COMPLEXITY_ORDER.map((lv: Complexity) => {
            const meta = COMPLEXITY_META[lv];
            const active = (card.complexity ?? 'medium') === lv;
            return (
              <button
                key={lv}
                type="button"
                onClick={() => onPatch({ complexity: lv })}
                className={`px-2.5 py-1.5 rounded-md border text-[12px] flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-white dark:bg-[#192234] border-[#2557D6] font-medium shadow-xs'
                    : 'bg-transparent border-slate-200 dark:border-slate-800 hover:bg-white/70 dark:hover:bg-slate-800/50'
                }`}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: meta.dotColor }}
                  aria-hidden="true"
                />
                <span className={active ? 'text-slate-900 dark:text-white' : meta.textClass}>
                  {meta.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
          {COMPLEXITY_META[card.complexity ?? 'medium'].hint}
        </p>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-[12px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5" />
            <span>Hạn hoàn thành</span>
          </label>
          {card.dueDate && (
            <button
              type="button"
              onClick={() => onPatch({ dueDate: null })}
              className="text-[11px] text-slate-400 hover:text-red-600 dark:hover:text-red-400"
            >
              Gỡ hạn
            </button>
          )}
        </div>
        <input
          type="date"
          value={card.dueDate || ''}
          onChange={(e) => onPatch({ dueDate: e.target.value || null })}
          className="w-full h-9 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-[12.5px] tabular-nums text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#2557D6]"
        />
        {card.dueDate && (
          <div className="text-[11.5px]">
            <DueDateText dueDate={card.dueDate} completed={card.completed} />
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="text-[12px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5" />
          <span>Người phụ trách</span>
        </div>
        <div className="space-y-1">
          {members.map((m) => {
            const selected = card.assigneeIds.includes(m.id);
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => toggleAssignee(m.id)}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md border transition-colors text-left ${
                  selected
                    ? 'bg-white dark:bg-[#192234] border-[#2557D6]/70 text-slate-900 dark:text-white'
                    : 'border-transparent hover:bg-white/60 dark:hover:bg-slate-800/60 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Avatar member={m} size="sm" />
                <div className="flex-1 min-w-0">
                  <div className="text-[12.5px] font-medium truncate">{m.name}</div>
                  <div className="text-[11px] text-slate-400 truncate">{m.role}</div>
                </div>
                {selected && <Check className="w-3.5 h-3.5 text-[#2557D6] shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5" />
            <span>Nhãn phân loại</span>
          </span>
          <button
            type="button"
            onClick={() => setShowNewLabel((v) => !v)}
            className="text-[11px] font-medium text-[#2557D6] dark:text-blue-400 hover:underline inline-flex items-center gap-0.5"
          >
            <Plus className="w-3 h-3" />
            <span>Tạo nhãn</span>
          </button>
        </div>
        <div className="space-y-1">
          {board.labels.map((lbl) => {
            const selected = card.labelIds.includes(lbl.id);
            return (
              <button
                key={lbl.id}
                type="button"
                onClick={() => toggleLabel(lbl.id)}
                className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border text-[12.5px] transition-colors ${
                  selected
                    ? 'bg-white dark:bg-[#192234] border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white font-medium'
                    : 'border-transparent hover:bg-white/60 dark:hover:bg-slate-800/60 text-slate-600 dark:text-slate-300'
                }`}
              >
                <LabelTag label={lbl} />
                {selected && <Check className="w-3.5 h-3.5 text-[#2557D6] shrink-0" />}
              </button>
            );
          })}
        </div>

        {showNewLabel && (
          <LabelCreator
            onCreate={(newLbl) => {
              onCreateLabel(newLbl);
              onPatch({ labelIds: [...card.labelIds, newLbl.id] });
              setShowNewLabel(false);
            }}
          />
        )}
      </div>

      <div className="space-y-1.5">
        <div className="text-[12px] font-medium text-slate-500 dark:text-slate-400">
          Dải màu đầu thẻ
        </div>
        <div className="flex flex-wrap gap-1.5">
          {COVER_SWATCHES.map((sw) => {
            const selected = card.coverColor === sw.color;
            return (
              <button
                key={sw.label}
                type="button"
                title={sw.label}
                onClick={() => onPatch({ coverColor: sw.color })}
                className={`w-6 h-6 rounded-md border flex items-center justify-center ${
                  selected
                    ? 'ring-2 ring-offset-1 ring-[#2557D6] dark:ring-offset-[#0F1523] border-transparent'
                    : 'border-slate-300 dark:border-slate-600'
                }`}
                style={{ backgroundColor: sw.color || 'transparent' }}
              >
                {!sw.color && <X className="w-3 h-3 text-slate-400" />}
              </button>
            );
          })}
        </div>
      </div>

      <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-1.5">
        <button
          type="button"
          onClick={onDuplicate}
          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-[12.5px] text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
        >
          <Copy className="w-3.5 h-3.5" />
          <span>Nhân bản thẻ</span>
        </button>

        {confirmDelete ? (
          <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 space-y-2">
            <p className="text-[12px] text-red-800 dark:text-red-300">
              Xoá vĩnh viễn thẻ công việc này?
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onDelete}
                className="flex-1 py-1.5 rounded text-[12px] font-medium bg-red-600 text-white hover:bg-red-700"
              >
                Xoá
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="flex-1 py-1.5 rounded text-[12px] font-medium bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
              >
                Huỷ
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-[12.5px] text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Xoá công việc</span>
          </button>
        )}
      </div>
    </div>
  );
}
