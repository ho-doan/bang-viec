import { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, Trash2 } from 'lucide-react';
import type { AppNotification } from '@/types/kanban';
import { formatRelativeTime } from '@/lib/date';

interface NotificationsPopoverProps {
  notifications: AppNotification[];
  unreadCount: number;
  onSelectNotification: (n: AppNotification) => void;
  onMarkAllRead: () => void;
  onClearAll: () => void;
}

const KIND_META: Record<AppNotification['kind'], { label: string; colorClass: string }> = {
  decision: { label: 'Cần quyết định', colorClass: 'text-orange-700 dark:text-orange-400' },
  review: { label: 'Chờ duyệt', colorClass: 'text-emerald-700 dark:text-emerald-400' },
  error: { label: 'Lỗi', colorClass: 'text-red-700 dark:text-red-400' },
  stopped: { label: 'Đã dừng', colorClass: 'text-slate-600 dark:text-slate-300' },
};

export function NotificationsPopover({
  notifications,
  unreadCount,
  onSelectNotification,
  onMarkAllRead,
  onClearAll,
}: NotificationsPopoverProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Thông báo điều phối"
        className="relative p-2 rounded-lg text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-orange-600 text-white text-[10px] font-bold leading-[15px] text-center tabular-nums">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[340px] max-w-[calc(100vw-2rem)] rounded-xl bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-700 shadow-lg z-50 overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-slate-900 dark:text-white">
              Thông báo ({notifications.length})
            </span>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="inline-flex items-center gap-1 text-[11.5px] text-[#2557D6] dark:text-blue-400 hover:underline"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>Đã đọc</span>
                </button>
              )}
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAll}
                  aria-label="Xoá thông báo"
                  className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {notifications.length === 0 ? (
              <p className="px-4 py-6 text-center text-[12.5px] text-slate-500 dark:text-slate-400">
                Chưa có thông báo nào.
              </p>
            ) : (
              notifications.map((n) => {
                const meta = KIND_META[n.kind];
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      onSelectNotification(n);
                      setOpen(false);
                    }}
                    className={`w-full text-left px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors space-y-0.5 ${
                      n.read ? 'opacity-70' : 'bg-blue-50/30 dark:bg-blue-950/15'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className={`font-semibold ${meta.colorClass}`}>
                        {meta.label}
                        {n.ticketKey ? ` · ${n.ticketKey}` : ''}
                      </span>
                      <span className="text-slate-400 tabular-nums whitespace-nowrap">
                        {formatRelativeTime(n.createdAt)}
                      </span>
                    </div>
                    <div className="text-[12.5px] font-medium text-slate-900 dark:text-slate-100 truncate">
                      {n.title}
                    </div>
                    <div className="text-[11.5px] text-slate-500 dark:text-slate-400 line-clamp-2">
                      {n.message}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
