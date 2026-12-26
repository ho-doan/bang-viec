import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';

interface AddColumnFormProps {
  onAddColumn: (title: string) => void;
}

export function AddColumnForm({ onAddColumn }: AddColumnFormProps) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    onAddColumn(trimmed);
    setTitle('');
    setOpen(false);
  };

  if (!open) {
    return (
      <div className="w-[276px] shrink-0">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-full h-11 flex items-center gap-2 px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-[13px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:border-slate-400 dark:hover:border-slate-500 hover:bg-white/60 dark:hover:bg-slate-900/40 transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>Thêm danh sách mới</span>
        </button>
      </div>
    );
  }

  return (
    <div className="w-[276px] shrink-0">
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-[#131A29] rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2.5 shadow-sm"
      >
        <input
          autoFocus
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              setTitle('');
            }
          }}
          placeholder="Tên danh sách mới..."
          className="w-full h-9 px-2.5 text-[13px] rounded-md bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#2557D6]"
        />
        <div className="flex items-center gap-2">
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-md text-[12.5px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0] transition-colors whitespace-nowrap"
          >
            Thêm danh sách
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setTitle('');
            }}
            aria-label="Huỷ"
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
