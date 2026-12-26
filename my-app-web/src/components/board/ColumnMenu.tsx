import { useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Trash2 } from 'lucide-react';
import type { Column } from '@/types/kanban';

interface ColumnMenuProps {
  column: Column;
  onClose: () => void;
  onSort: (by: 'priority' | 'dueDate' | 'title') => void;
  onUpdateWip: (wipLimit: number | null) => void;
  onDelete: () => void;
}

export function ColumnMenu({
  column,
  onClose,
  onSort,
  onUpdateWip,
  onDelete,
}: ColumnMenuProps) {
  const [wipDraft, setWipDraft] = useState(
    column.wipLimit !== null ? String(column.wipLimit) : ''
  );
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      className="absolute right-2 top-11 z-30 w-56 rounded-lg bg-white dark:bg-[#192234] border border-slate-200 dark:border-slate-700 shadow-lg py-1.5 text-[13px]"
    >
      <div className="px-3 py-1 text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
        <ArrowUpDown className="w-3 h-3" />
        <span>Sắp xếp theo</span>
      </div>
      <button
        type="button"
        onClick={() => {
          onSort('priority');
          onClose();
        }}
        className="w-full text-left px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
      >
        Mức ưu tiên (Cao nhất)
      </button>
      <button
        type="button"
        onClick={() => {
          onSort('dueDate');
          onClose();
        }}
        className="w-full text-left px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
      >
        Hạn hoàn thành (Sớm nhất)
      </button>
      <button
        type="button"
        onClick={() => {
          onSort('title');
          onClose();
        }}
        className="w-full text-left px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
      >
        Tên công việc (A–Z)
      </button>

      <div className="my-1.5 border-t border-slate-100 dark:border-slate-800" />
      <div className="px-3 py-1.5">
        <label className="block text-[11px] font-medium text-slate-400 mb-1">
          Giới hạn thẻ (WIP)
        </label>
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            min="1"
            max="99"
            value={wipDraft}
            onChange={(e) => setWipDraft(e.target.value)}
            placeholder="Không giới hạn"
            className="w-full h-7 px-2 text-[12px] tabular-nums rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2557D6]"
          />
          <button
            type="button"
            onClick={() => {
              const n = parseInt(wipDraft, 10);
              onUpdateWip(Number.isFinite(n) && n > 0 ? n : null);
              onClose();
            }}
            className="h-7 px-2.5 rounded text-[12px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0] whitespace-nowrap"
          >
            Lưu
          </button>
        </div>
      </div>

      <div className="my-1.5 border-t border-slate-100 dark:border-slate-800" />
      <button
        type="button"
        onClick={() => {
          onClose();
          onDelete();
        }}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
      >
        <Trash2 className="w-3.5 h-3.5" />
        <span>Xoá danh sách</span>
      </button>
    </div>
  );
}
