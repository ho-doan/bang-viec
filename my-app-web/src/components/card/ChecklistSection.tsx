import React, { useState } from 'react';
import { CheckSquare, X } from 'lucide-react';
import type { ChecklistItem } from '@/types/kanban';
import { CheckboxButton } from '@/components/shared';

interface ChecklistSectionProps {
  items: ChecklistItem[];
  onAdd: (text: string) => void;
  onToggle: (itemId: string) => void;
  onRemove: (itemId: string) => void;
}

export function ChecklistSection({
  items,
  onAdd,
  onToggle,
  onRemove,
}: ChecklistSectionProps) {
  const [draft, setDraft] = useState('');

  const doneCount = items.filter((i) => i.done).length;
  const totalCount = items.length;
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onAdd(trimmed);
    setDraft('');
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2">
          <CheckSquare className="w-4 h-4 text-slate-500" />
          <span>Danh sách kiểm tra</span>
        </h3>
        {totalCount > 0 && (
          <span className="text-[12px] tabular-nums text-slate-500 dark:text-slate-400">
            {doneCount}/{totalCount} · {progressPct}%
          </span>
        )}
      </div>

      {totalCount > 0 && (
        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <div
            className={`h-full transition-all duration-200 ${
              progressPct === 100 ? 'bg-emerald-600' : 'bg-[#2557D6]'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}

      <div className="space-y-1.5">
        {items.map((item) => (
          <div
            key={item.id}
            className="group flex items-start gap-2.5 py-1 px-1.5 -mx-1.5 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800/50"
          >
            <CheckboxButton
              checked={item.done}
              label={item.done ? 'Bỏ đánh dấu mục' : 'Đánh dấu hoàn thành mục'}
              onClick={() => onToggle(item.id)}
              className="mt-0.5"
            />
            <span
              onClick={() => onToggle(item.id)}
              className={`flex-1 min-w-0 text-[13px] cursor-pointer ${
                item.done
                  ? 'line-through text-slate-400 dark:text-slate-500'
                  : 'text-slate-800 dark:text-slate-200'
              }`}
            >
              {item.text}
            </span>
            <button
              type="button"
              aria-label="Xoá mục kiểm tra"
              onClick={() => onRemove(item.id)}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-opacity"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Thêm mục công việc con..."
          className="flex-1 h-9 px-3 text-[13px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2557D6]"
        />
        <button
          type="submit"
          className="h-9 px-3.5 rounded-md text-[12.5px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
        >
          Thêm mục
        </button>
      </form>
    </section>
  );
}
