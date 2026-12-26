import { Star, Trash2 } from 'lucide-react';
import type { Board } from '@/types/kanban';
import { BOARD_THEMES } from '@/types/kanban';

interface SidebarBoardItemProps {
  board: Board;
  isActive: boolean;
  canDelete: boolean;
  onSelect: () => void;
  onToggleStar: () => void;
  onDelete: () => void;
}

export function SidebarBoardItem({
  board,
  isActive,
  canDelete,
  onSelect,
  onToggleStar,
  onDelete,
}: SidebarBoardItemProps) {
  const totalCards = Object.keys(board.cards).length;
  const themeMeta = BOARD_THEMES[board.theme] || BOARD_THEMES.neutral;

  return (
    <div
      onClick={onSelect}
      className={`group flex items-center gap-2 px-2.5 py-2 rounded-lg cursor-pointer transition-colors ${
        isActive
          ? 'bg-[#2557D6]/10 text-[#1E46B0] dark:bg-[#2557D6]/20 dark:text-blue-300 font-medium'
          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
      }`}
    >
      <span
        className="w-2.5 h-2.5 rounded-[3px] shrink-0 border border-black/10 dark:border-white/15"
        style={{ backgroundColor: themeMeta.swatch }}
        aria-hidden="true"
      />
      <span className="flex-1 min-w-0 truncate text-[13px]">{board.title}</span>
      <span className="text-[11px] tabular-nums text-slate-400 dark:text-slate-500 group-hover:hidden shrink-0">
        {totalCards}
      </span>
      <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          title={board.starred ? 'Bỏ đánh dấu sao' : 'Đánh dấu sao'}
          onClick={(e) => {
            e.stopPropagation();
            onToggleStar();
          }}
          className="p-1 rounded hover:bg-slate-300/60 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-amber-500"
        >
          <Star
            className={`w-3.5 h-3.5 ${
              board.starred ? 'fill-amber-400 text-amber-500' : ''
            }`}
          />
        </button>
        {canDelete && (
          <button
            type="button"
            title="Xoá bảng dự án"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-950/60 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
