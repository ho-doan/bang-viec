import { Inbox, PanelLeft, Pencil, Plus, Star } from 'lucide-react';
import type { AppNotification, Board } from '@/types/kanban';
import { NotificationsPopover } from './NotificationsPopover';

interface WorkspaceHeaderProps {
  board: Board;
  sidebarOpen: boolean;
  notifications: AppNotification[];
  unreadCount: number;
  onSelectNotification: (n: AppNotification) => void;
  onMarkAllRead: () => void;
  onClearNotifications: () => void;
  onToggleSidebar: () => void;
  onToggleStar: () => void;
  onEditBoard: () => void;
  onOpenJiraImport: () => void;
  onNewCard: () => void;
}

export function WorkspaceHeader({
  board,
  sidebarOpen,
  notifications,
  unreadCount,
  onSelectNotification,
  onMarkAllRead,
  onClearNotifications,
  onToggleSidebar,
  onToggleStar,
  onEditBoard,
  onOpenJiraImport,
  onNewCard,
}: WorkspaceHeaderProps) {
  return (
    <header className="h-14 px-4 sm:px-6 bg-white/85 dark:bg-[#101624]/90 backdrop-blur-sm border-b border-slate-200/90 dark:border-slate-800/90 flex items-center justify-between gap-4 shrink-0">
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? 'Ẩn thanh bên' : 'Hiện thanh bên'}
          className="p-1.5 -ml-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-1.5 min-w-0">
          <h1 className="text-[16px] sm:text-[17px] font-display font-bold tracking-tight text-slate-900 dark:text-white truncate">
            {board.title}
          </h1>
          <button
            type="button"
            aria-label={board.starred ? 'Bỏ đánh dấu sao' : 'Đánh dấu sao bảng'}
            onClick={onToggleStar}
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-amber-500 shrink-0"
          >
            <Star
              className={`w-3.5 h-3.5 ${
                board.starred ? 'fill-amber-400 text-amber-500' : ''
              }`}
            />
          </button>
          <button
            type="button"
            aria-label="Chỉnh sửa thông tin bảng"
            onClick={onEditBoard}
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 shrink-0"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <NotificationsPopover
          notifications={notifications}
          unreadCount={unreadCount}
          onSelectNotification={onSelectNotification}
          onMarkAllRead={onMarkAllRead}
          onClearAll={onClearNotifications}
        />

        <button
          type="button"
          onClick={onOpenJiraImport}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-[13px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192234] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
        >
          <Inbox className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">Nạp task</span>
        </button>

        <button
          type="button"
          onClick={onNewCard}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[13px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0] transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>Thêm công việc</span>
        </button>
      </div>
    </header>
  );
}
