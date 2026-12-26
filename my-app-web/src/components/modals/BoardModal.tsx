import React, { useState } from 'react';
import { Check, X } from 'lucide-react';
import type { Board, BoardTheme } from '@/types/kanban';
import { BOARD_THEMES } from '@/types/kanban';
import { Modal } from '@/components/shared';

interface BoardModalProps {
  mode: 'create' | 'edit';
  initialBoard?: Board;
  onClose: () => void;
  onSubmit: (data: { title: string; description: string; theme: BoardTheme }) => void;
}

const THEME_KEYS: BoardTheme[] = ['neutral', 'slate', 'cobalt', 'emerald', 'amber', 'rose'];

export function BoardModal({ mode, initialBoard, onClose, onSubmit }: BoardModalProps) {
  const [title, setTitle] = useState(initialBoard?.title || '');
  const [description, setDescription] = useState(initialBoard?.description || '');
  const [theme, setTheme] = useState<BoardTheme>(initialBoard?.theme || 'neutral');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    onSubmit({ title: trimmed, description: description.trim(), theme });
  };

  return (
    <Modal onClose={onClose} maxWidthClass="max-w-[460px]">
      <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
        <h2 className="text-[16px] font-display font-semibold text-slate-900 dark:text-white">
          {mode === 'create' ? 'Tạo bảng dự án mới' : 'Chỉnh sửa bảng dự án'}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng"
          className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="board-title-input"
            className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300"
          >
            Tên bảng dự án
          </label>
          <input
            id="board-title-input"
            autoFocus
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ví dụ: Phát triển ứng dụng di động"
            required
            className="w-full h-10 px-3 text-[13.5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#2557D6]"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="board-desc-input"
            className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300"
          >
            Mô tả ngắn
          </label>
          <textarea
            id="board-desc-input"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Mục tiêu hoặc phạm vi công việc của dự án..."
            className="w-full px-3 py-2 text-[13px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#2557D6]"
          />
        </div>

        <div className="space-y-1.5">
          <span className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300">
            Tông nền bảng
          </span>
          <div className="grid grid-cols-3 gap-2">
            {THEME_KEYS.map((key) => {
              const meta = BOARD_THEMES[key];
              const active = theme === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTheme(key)}
                  className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-[12px] transition-colors ${
                    active
                      ? 'border-[#2557D6] bg-[#2557D6]/5 text-slate-900 dark:text-white font-medium'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span
                    className="w-4 h-4 rounded shrink-0 border border-black/10 flex items-center justify-center"
                    style={{ backgroundColor: meta.swatch }}
                  >
                    {active && <Check className="w-2.5 h-2.5 text-slate-900" />}
                  </span>
                  <span className="truncate">{meta.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-2 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Huỷ
          </button>
          <button
            type="submit"
            disabled={!title.trim()}
            className="px-4 py-2 rounded-lg text-[13px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0] disabled:opacity-50"
          >
            {mode === 'create' ? 'Tạo bảng' : 'Lưu thay đổi'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
