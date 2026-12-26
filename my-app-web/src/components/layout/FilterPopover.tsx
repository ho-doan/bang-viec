import type { Board, FilterState, Member, Priority } from '@/types/kanban';
import { Avatar, LabelTag, PriorityIndicator } from '@/components/shared';

const DUE_FILTER_OPTIONS: { value: FilterState['dueFilter']; label: string }[] = [
  { value: 'all', label: 'Mọi hạn' },
  { value: 'overdue', label: 'Quá hạn' },
  { value: 'today', label: 'Hôm nay' },
  { value: 'week', label: '7 ngày tới' },
  { value: 'completed', label: 'Đã xong' },
];

const PRIORITIES: Priority[] = ['urgent', 'high', 'medium', 'low'];

interface FilterPopoverProps {
  board: Board;
  members: Member[];
  filters: FilterState;
  hasActiveFilters: boolean;
  onReset: () => void;
  onDueFilterChange: (value: FilterState['dueFilter']) => void;
  onTogglePriority: (p: Priority) => void;
  onToggleLabel: (labelId: string) => void;
  onToggleAssignee: (memberId: string) => void;
}

export function FilterPopover({
  board,
  members,
  filters,
  hasActiveFilters,
  onReset,
  onDueFilterChange,
  onTogglePriority,
  onToggleLabel,
  onToggleAssignee,
}: FilterPopoverProps) {
  return (
    <div className="absolute right-0 mt-2 z-40 w-[300px] rounded-xl bg-white dark:bg-[#192234] border border-slate-200 dark:border-slate-700 shadow-xl p-4 space-y-4 text-[12.5px]">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-slate-900 dark:text-white">
          Lọc công việc
        </span>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={onReset}
            className="text-[12px] text-[#2557D6] dark:text-blue-400 hover:underline"
          >
            Đặt lại
          </button>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400">
          Hạn hoàn thành
        </div>
        <div className="flex flex-wrap gap-1.5">
          {DUE_FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onDueFilterChange(opt.value)}
              className={`px-2.5 py-1 rounded-md border text-[12px] ${
                filters.dueFilter === opt.value
                  ? 'border-[#2557D6] bg-[#2557D6]/10 text-[#1E46B0] dark:text-blue-300 font-medium'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400">
          Mức ưu tiên
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {PRIORITIES.map((p) => {
            const active = filters.priorities.includes(p);
            return (
              <button
                key={p}
                type="button"
                onClick={() => onTogglePriority(p)}
                className={`flex items-center px-2.5 py-1.5 rounded-md border text-[12px] ${
                  active
                    ? 'border-[#2557D6] bg-[#2557D6]/10 text-slate-900 dark:text-white font-medium'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <PriorityIndicator priority={p} />
              </button>
            );
          })}
        </div>
      </div>

      {board.labels.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400">
            Nhãn phân loại
          </div>
          <div className="flex flex-wrap gap-1.5">
            {board.labels.map((lbl) => {
              const active = filters.labelIds.includes(lbl.id);
              return (
                <button
                  key={lbl.id}
                  type="button"
                  onClick={() => onToggleLabel(lbl.id)}
                  className={`inline-flex items-center px-2.5 py-1 rounded-md border text-[12px] ${
                    active
                      ? 'border-[#2557D6] bg-[#2557D6]/10 text-slate-900 dark:text-white font-medium'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <LabelTag label={lbl} />
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400">
          Người phụ trách
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {members.map((m) => {
            const active = filters.assigneeIds.includes(m.id);
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onToggleAssignee(m.id)}
                className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[12px] ${
                  active
                    ? 'border-[#2557D6] bg-[#2557D6]/10 text-slate-900 dark:text-white font-medium'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Avatar member={m} size="xs" />
                <span className="truncate">{m.name.split(' ').slice(-2).join(' ')}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
