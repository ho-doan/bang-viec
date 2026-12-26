import { useRef, useState } from 'react';
import {
  BookOpen,
  Download,
  FolderKanban,
  Moon,
  Plus,
  Search,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import type { Board } from '@/types/kanban';
import { SidebarBoardItem } from './SidebarBoardItem';

interface SidebarProps {
  boards: Board[];
  activeBoardId: string;
  open: boolean;
  theme: 'light' | 'dark';
  onCloseMobile: () => void;
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: () => void;
  onToggleStar: (boardId: string) => void;
  onDeleteBoard: (boardId: string) => void;
  onToggleTheme: () => void;
  onExport: () => void;
  onImport: (file: File) => void;
}

export function Sidebar({
  boards,
  activeBoardId,
  open,
  theme,
  onCloseMobile,
  onSelectBoard,
  onCreateBoard,
  onToggleStar,
  onDeleteBoard,
  onToggleTheme,
  onExport,
  onImport,
}: SidebarProps) {
  const [boardSearch, setBoardSearch] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const query = boardSearch.trim().toLowerCase();
  const filteredBoards = query
    ? boards.filter(
        (b) =>
          b.title.toLowerCase().includes(query) ||
          b.description.toLowerCase().includes(query)
      )
    : boards;

  const starredBoards = filteredBoards.filter((b) => b.starred);
  const otherBoards = filteredBoards.filter((b) => !b.starred);

  const renderItem = (board: Board) => (
    <SidebarBoardItem
      key={board.id}
      board={board}
      isActive={board.id === activeBoardId}
      canDelete={boards.length > 1}
      onSelect={() => {
        onSelectBoard(board.id);
        onCloseMobile();
      }}
      onToggleStar={() => onToggleStar(board.id)}
      onDelete={() => onDeleteBoard(board.id)}
    />
  );

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/40 backdrop-blur-[1px] lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-[264px] shrink-0 bg-[#ECEEF2] dark:bg-[#101624] border-r border-slate-200/90 dark:border-slate-800/90 flex flex-col transition-transform duration-200 ease-out ${
          open ? 'translate-x-0' : '-translate-x-full lg:hidden'
        }`}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200/80 dark:border-slate-800/80 shrink-0">
          <a
            href="/"
            className="flex items-center gap-2.5 text-slate-900 dark:text-white font-display font-bold tracking-tight text-[17px] whitespace-nowrap shrink-0"
          >
            <span className="w-7 h-7 rounded-md bg-[#2557D6] text-white inline-flex items-center justify-center shrink-0">
              <FolderKanban className="w-4 h-4" strokeWidth={2.2} />
            </span>
            <span>BảngViệc</span>
          </a>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Đóng thanh bên"
            className="lg:hidden p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-3 pt-3 pb-2 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={boardSearch}
              onChange={(e) => setBoardSearch(e.target.value)}
              placeholder="Tìm bảng dự án..."
              className="w-full h-8 pl-8 pr-7 text-[13px] rounded-md bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2557D6]/30 focus:border-[#2557D6]"
            />
            {boardSearch && (
              <button
                type="button"
                onClick={() => setBoardSearch('')}
                aria-label="Xoá từ khoá tìm kiếm bảng"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto board-scroll px-3 py-2 space-y-5">
          {starredBoards.length > 0 && (
            <div>
              <div className="px-2.5 mb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Đánh dấu sao
              </div>
              <div className="space-y-0.5">{starredBoards.map(renderItem)}</div>
            </div>
          )}

          <div>
            <div className="px-2.5 mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Bảng dự án · <span className="tabular-nums">{filteredBoards.length}</span>
              </span>
              <button
                type="button"
                onClick={onCreateBoard}
                title="Tạo bảng dự án mới"
                className="p-0.5 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/80 dark:hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            {otherBoards.length === 0 && starredBoards.length === 0 ? (
              <p className="px-2.5 py-3 text-[12px] text-slate-500 dark:text-slate-400">
                Không tìm thấy bảng phù hợp.
              </p>
            ) : (
              <div className="space-y-0.5">{otherBoards.map(renderItem)}</div>
            )}

            <button
              type="button"
              onClick={onCreateBoard}
              className="mt-2 w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span className="whitespace-nowrap">Tạo bảng mới</span>
            </button>
          </div>
        </div>

        <div className="p-3 border-t border-slate-200/80 dark:border-slate-800/80 space-y-1 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/70 transition-colors"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 shrink-0 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 shrink-0" />
            )}
            <span className="whitespace-nowrap">
              {theme === 'dark' ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối'}
            </span>
          </button>

          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={onExport}
              className="flex items-center justify-center gap-1.5 px-2 py-2 rounded-md text-[12px] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/70 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Sao lưu</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center justify-center gap-1.5 px-2 py-2 rounded-md text-[12px] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/70 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span>Khôi phục</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImport(file);
                e.target.value = '';
              }}
            />
          </div>

          <a
            href="/about"
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/70 transition-colors"
          >
            <BookOpen className="w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">Hướng dẫn & phím tắt</span>
          </a>
        </div>
      </aside>
    </>
  );
}
