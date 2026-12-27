import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { Board, Card } from '@/types/kanban';
import { PRIORITY_META } from '@/types/kanban';
import { toISODate } from '@/lib/date';

interface CalendarViewProps {
  board: Board;
  visibleCardIds: Set<string>;
  onOpenCard: (cardId: string) => void;
  onAddCardWithDate: (dueDate: string) => void;
  onSetCompletedCardsDueDate: (cardIds: string[], dueDate: string) => void;
}

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

export function CalendarView({
  board,
  visibleCardIds,
  onOpenCard,
  onAddCardWithDate,
  onSetCompletedCardsDueDate,
}: CalendarViewProps) {
  const [bulkDialogOpen, setBulkDialogOpen] = useState(false);
  const [bulkDueDate, setBulkDueDate] = useState(() => toISODate(new Date()));
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const todayISO = toISODate(new Date());

  const cardsByDate = useMemo(() => {
    const map = new Map<string, Card[]>();
    for (const card of Object.values(board.cards)) {
      if (!visibleCardIds.has(card.id) || !card.dueDate) continue;
      const list = map.get(card.dueDate) || [];
      list.push(card);
      map.set(card.dueDate, list);
    }
    return map;
  }, [board.cards, visibleCardIds]);

  const unscheduledCards = useMemo(
    () =>
      Object.values(board.cards).filter(
        (c) => visibleCardIds.has(c.id) && !c.dueDate
      ),
    [board.cards, visibleCardIds]
  );
  const eligibleUnscheduledCards = useMemo(
    () => unscheduledCards.filter((card) => card.completed),
    [unscheduledCards]
  );

  const cells = useMemo(() => {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const firstDay = new Date(year, month, 1);
    const startWeekday = (firstDay.getDay() + 6) % 7;
    const gridStart = new Date(year, month, 1 - startWeekday);
    const arr: { date: Date; iso: string; inMonth: boolean }[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      arr.push({
        date: d,
        iso: toISODate(d),
        inMonth: d.getMonth() === month,
      });
    }
    return arr;
  }, [cursor]);

  const monthLabel = `Tháng ${cursor.getMonth() + 1}, ${cursor.getFullYear()}`;

  return (
    <div className="flex-1 overflow-auto board-scroll px-4 sm:px-6 py-5">
      <div className="max-w-[1280px] mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[17px] font-display font-semibold text-slate-900 dark:text-white tabular-nums">
              {monthLabel}
            </h2>
            <div className="flex items-center gap-1 ml-2">
              <button
                type="button"
                aria-label="Tháng trước"
                onClick={() =>
                  setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))
                }
                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  setCursor(new Date(now.getFullYear(), now.getMonth(), 1));
                }}
                className="px-3 py-1.5 text-[12.5px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Hôm nay
              </button>
              <button
                type="button"
                aria-label="Tháng sau"
                onClick={() =>
                  setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))
                }
                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
          {unscheduledCards.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-slate-500 dark:text-slate-400 tabular-nums">
              <span>{unscheduledCards.length} công việc chưa đặt hạn</span>
              {eligibleUnscheduledCards.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBulkDialogOpen(true)}
                  className="px-3 py-1.5 rounded-md border border-[#2557D6]/30 bg-[#2557D6]/5 text-[#2557D6] dark:text-blue-300 hover:bg-[#2557D6]/10 font-medium"
                >
                  Đặt hạn hàng loạt
                </button>
              )}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="py-2 px-3 text-[12px] font-medium text-slate-500 dark:text-slate-400 text-center"
              >
                {day}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-slate-100 dark:divide-slate-800/80">
            {cells.map((cell) => {
              const items = cardsByDate.get(cell.iso) || [];
              const isToday = cell.iso === todayISO;
              return (
                <div
                  key={cell.iso}
                  className={`group min-h-[112px] p-2 flex flex-col gap-1 transition-colors ${
                    cell.inMonth
                      ? 'bg-white dark:bg-[#131A29]'
                      : 'bg-slate-50/70 dark:bg-[#0F1523]/70'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-[12px] tabular-nums inline-flex items-center justify-center ${
                        isToday
                          ? 'w-6 h-6 rounded-full bg-[#2557D6] text-white font-semibold'
                          : cell.inMonth
                          ? 'text-slate-700 dark:text-slate-300 font-medium px-1'
                          : 'text-slate-400 dark:text-slate-600 px-1'
                      }`}
                    >
                      {cell.date.getDate()}
                    </span>
                    <button
                      type="button"
                      title={`Thêm công việc hạn ${cell.iso}`}
                      onClick={() => onAddCardWithDate(cell.iso)}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 rounded text-slate-400 hover:text-[#2557D6] hover:bg-slate-100 dark:hover:bg-slate-800 transition-opacity"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="space-y-1">
                    {items.map((card) => {
                      const prio = PRIORITY_META[card.priority];
                      return (
                        <button
                          key={card.id}
                          type="button"
                          onClick={() => onOpenCard(card.id)}
                          className={`w-full text-left px-2 py-1 rounded text-[11.5px] leading-snug border transition-colors truncate flex items-center gap-1.5 ${
                            card.completed
                              ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200/70 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-300 line-through'
                              : 'bg-slate-50 dark:bg-[#192234] border-slate-200/80 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 hover:border-[#2557D6]/60'
                          }`}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: prio.dotColor }}
                          />
                          <span className="truncate">{card.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        {bulkDialogOpen && eligibleUnscheduledCards.length > 0 && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="calendar-bulk-due-date-title"
              className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131A29] p-5 shadow-xl space-y-4"
            >
              <div className="space-y-1">
                <h3 id="calendar-bulk-due-date-title" className="text-base font-semibold text-slate-900 dark:text-white">
                  Đặt hạn hàng loạt
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Sẽ cập nhật {eligibleUnscheduledCards.length} công việc đã hoàn thành chưa có hạn trong bảng này.
                </p>
              </div>
              <label className="block space-y-1.5 text-sm font-medium text-slate-700 dark:text-slate-200">
                Ngày hạn
                <input
                  autoFocus
                  type="date"
                  value={bulkDueDate}
                  onChange={(event) => setBulkDueDate(event.target.value)}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2"
                />
              </label>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBulkDialogOpen(false)}
                  className="px-3 py-2 rounded-md border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={!/^\d{4}-\d{2}-\d{2}$/.test(bulkDueDate)}
                  onClick={() => {
                    onSetCompletedCardsDueDate(eligibleUnscheduledCards.map((card) => card.id), bulkDueDate);
                    setBulkDialogOpen(false);
                  }}
                  className="px-3 py-2 rounded-md bg-[#2557D6] text-white disabled:opacity-50"
                >
                  Áp dụng
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
