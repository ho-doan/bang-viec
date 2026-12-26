import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import type { Board, Card, Member } from '@/types/kanban';
import {
  AvatarStack,
  CheckboxButton,
  DueDateText,
  LabelTag,
  PriorityIndicator,
} from '@/components/shared';

interface ListViewProps {
  board: Board;
  members: Member[];
  visibleCardIds: Set<string>;
  onOpenCard: (cardId: string) => void;
  onToggleCardComplete: (cardId: string) => void;
  onMoveCardColumn: (cardId: string, toColumnId: string) => void;
  onNewCard: () => void;
}

type SortKey = 'title' | 'column' | 'priority' | 'dueDate';

const PRIORITY_WEIGHT = { urgent: 0, high: 1, medium: 2, low: 3 };

export function ListView({
  board,
  members,
  visibleCardIds,
  onOpenCard,
  onToggleCardComplete,
  onMoveCardColumn,
  onNewCard,
}: ListViewProps) {
  const [sortKey, setSortKey] = useState<SortKey>('column');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const labelMap = useMemo(
    () => new Map(board.labels.map((l) => [l.id, l])),
    [board.labels]
  );
  const colIndexMap = useMemo(
    () => new Map(board.columns.map((c, idx) => [c.id, idx])),
    [board.columns]
  );

  const rows = useMemo(() => {
    const items: Card[] = [];
    for (const col of board.columns) {
      for (const cid of col.cardIds) {
        const card = board.cards[cid];
        if (card && visibleCardIds.has(card.id)) items.push(card);
      }
    }
    const dir = sortDir === 'asc' ? 1 : -1;
    return items.sort((a, b) => {
      switch (sortKey) {
        case 'title':
          return a.title.localeCompare(b.title, 'vi') * dir;
        case 'column':
          return ((colIndexMap.get(a.columnId) ?? 0) - (colIndexMap.get(b.columnId) ?? 0)) * dir;
        case 'priority':
          return (PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority]) * dir;
        case 'dueDate': {
          if (!a.dueDate && !b.dueDate) return 0;
          if (!a.dueDate) return 1;
          if (!b.dueDate) return -1;
          return a.dueDate.localeCompare(b.dueDate) * dir;
        }
        default:
          return 0;
      }
    });
  }, [board, visibleCardIds, sortKey, sortDir, colIndexMap]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 inline ml-1" />
    ) : (
      <ArrowDown className="w-3 h-3 inline ml-1" />
    );
  };

  return (
    <div className="flex-1 overflow-auto board-scroll px-4 sm:px-6 py-5">
      <div className="max-w-[1280px] mx-auto bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 text-[12px] font-medium text-slate-500 dark:text-slate-400">
                <th className="py-2.5 pl-4 pr-2 w-10"></th>
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('title')}
                    className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                  >
                    Công việc {renderSortIcon('title')}
                  </button>
                </th>
                <th className="py-2.5 px-3 w-[180px]">
                  <button
                    type="button"
                    onClick={() => toggleSort('column')}
                    className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                  >
                    Danh sách {renderSortIcon('column')}
                  </button>
                </th>
                <th className="py-2.5 px-3 w-[120px]">
                  <button
                    type="button"
                    onClick={() => toggleSort('priority')}
                    className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                  >
                    Ưu tiên {renderSortIcon('priority')}
                  </button>
                </th>
                <th className="py-2.5 px-3 w-[150px]">
                  <button
                    type="button"
                    onClick={() => toggleSort('dueDate')}
                    className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                  >
                    Hạn hoàn thành {renderSortIcon('dueDate')}
                  </button>
                </th>
                <th className="py-2.5 px-3 w-[110px] text-right whitespace-nowrap">
                  Tiến độ
                </th>
                <th className="py-2.5 pl-3 pr-4 w-[110px] text-right whitespace-nowrap">
                  Phụ trách
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-[13px]">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="py-14 px-4 text-center text-slate-500 dark:text-slate-400"
                  >
                    <p className="mb-3">Không có công việc nào khớp với bộ lọc hiện tại.</p>
                    <button
                      type="button"
                      onClick={onNewCard}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-[13px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0]"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Tạo công việc mới</span>
                    </button>
                  </td>
                </tr>
              ) : (
                rows.map((card) => {
                  const doneCount = card.checklist.filter((i) => i.done).length;
                  const totalChecklist = card.checklist.length;
                  const cardLabels = card.labelIds
                    .map((id) => labelMap.get(id))
                    .filter((l): l is NonNullable<typeof l> => Boolean(l));
                  const cardMembers = card.assigneeIds
                    .map((id) => memberMap.get(id))
                    .filter((m): m is Member => Boolean(m));

                  return (
                    <tr
                      key={card.id}
                      onClick={() => onOpenCard(card.id)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 pl-4 pr-2">
                        <CheckboxButton
                          checked={card.completed}
                          label={
                            card.completed
                              ? 'Bỏ đánh dấu hoàn thành'
                              : 'Đánh dấu hoàn thành'
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleCardComplete(card.id);
                          }}
                        />
                      </td>

                      <td className="py-2.5 px-3 min-w-[260px]">
                        <div
                          className={`font-medium ${
                            card.completed
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {card.title}
                        </div>
                        {cardLabels.length > 0 && (
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400">
                            {cardLabels.map((lbl, idx) => (
                              <span key={lbl.id} className="inline-flex items-center gap-1.5">
                                {idx > 0 && <span aria-hidden="true">·</span>}
                                <LabelTag label={lbl} size="xs" />
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3" onClick={(e) => e.stopPropagation()}>
                        <select
                          value={card.columnId}
                          onChange={(e) => onMoveCardColumn(card.id, e.target.value)}
                          className="w-full h-8 px-2 text-[12.5px] rounded-md bg-slate-100/80 dark:bg-slate-800/80 border border-transparent hover:border-slate-300 dark:hover:border-slate-600 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#2557D6]"
                        >
                          {board.columns.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.title}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="py-2.5 px-3 text-[12.5px]">
                        <PriorityIndicator priority={card.priority} />
                      </td>

                      <td className="py-2.5 px-3 text-[12.5px]">
                        {card.dueDate ? (
                          <DueDateText dueDate={card.dueDate} completed={card.completed} />
                        ) : (
                          <span className="text-slate-400 dark:text-slate-600">—</span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-right tabular-nums text-[12.5px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {totalChecklist > 0 ? (
                          <span
                            className={
                              doneCount === totalChecklist
                                ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                : ''
                            }
                          >
                            {doneCount}/{totalChecklist}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-600">—</span>
                        )}
                      </td>

                      <td className="py-2.5 pl-3 pr-4">
                        <div className="flex justify-end">
                          <AvatarStack members={cardMembers} max={3} size="xs" />
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
