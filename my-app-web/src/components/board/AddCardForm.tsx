import React, { useState } from 'react';
import { X } from 'lucide-react';

interface AddCardFormProps {
  onSubmit: (title: string) => void;
  onCancel: () => void;
}

export function AddCardForm({ onSubmit, onCancel }: AddCardFormProps) {
  const [title, setTitle] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
    setTitle('');
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white dark:bg-[#192234] rounded-lg border border-[#2557D6]/60 p-2.5 space-y-2 shadow-sm"
    >
      <textarea
        autoFocus
        rows={2}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSubmit(e);
          }
          if (e.key === 'Escape') onCancel();
        }}
        placeholder="Nhập tiêu đề công việc..."
        className="w-full resize-none bg-transparent text-[13px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
      />
      <div className="flex items-center gap-2">
        <button
          type="submit"
          className="px-3 py-1.5 rounded-md text-[12px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0] transition-colors whitespace-nowrap"
        >
          Thêm thẻ
        </button>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Huỷ"
          className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </form>
  );
}
