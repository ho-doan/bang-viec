import React, { useState } from 'react';
import { MoreHorizontal, Plus } from 'lucide-react';
import type { Card, CliAgent, Column, Label, Member, Priority } from '@/types/kanban';
import { AddCardForm } from './AddCardForm';
import { ColumnMenu } from './ColumnMenu';
import { KanbanCard } from './KanbanCard';

interface KanbanColumnProps {
  column: Column;
  visibleCards: Card[];
  totalCardsInColumn: number;
  hasActiveFilters: boolean;
  labelMap: Map<string, Label>;
  memberMap: Map<string, Member>;
  agentMap: Map<string, CliAgent>;
  isColDragging: boolean;
  isColDropTarget: boolean;
  draggingCardId: string | null;
  dropTargetIndex: number | null;
  onOpenCard: (cardId: string) => void;
  onAddCard: (title: string, priority?: Priority) => void;
  onToggleCardComplete: (cardId: string) => void;
  onSendToReady: (cardId: string) => void;
  onRename: (title: string) => void;
  onUpdateWip: (wipLimit: number | null) => void;
  onSort: (by: 'priority' | 'dueDate' | 'title') => void;
  onDelete: () => void;
  onColDragStart: (e: React.DragEvent) => void;
  onColDragOver: (e: React.DragEvent) => void;
  onColDrop: (e: React.DragEvent) => void;
  onColDragEnd: () => void;
  onCardDragStart: (e: React.DragEvent, cardId: string) => void;
  onCardDragOver: (e: React.DragEvent, index: number) => void;
  onCardDragEnd: () => void;
  onCardsAreaDragOver: (e: React.DragEvent) => void;
  onDropCard: (e: React.DragEvent) => void;
}

export function KanbanColumn({
  column,
  visibleCards,
  totalCardsInColumn,
  hasActiveFilters,
  labelMap,
  memberMap,
  agentMap,
  isColDragging,
  isColDropTarget,
  draggingCardId,
  dropTargetIndex,
  onOpenCard,
  onAddCard,
  onToggleCardComplete,
  onSendToReady,
  onRename,
  onUpdateWip,
  onSort,
  onDelete,
  onColDragStart,
  onColDragOver,
  onColDrop,
  onColDragEnd,
  onCardDragStart,
  onCardDragOver,
  onCardDragEnd,
  onCardsAreaDragOver,
  onDropCard,
}: KanbanColumnProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(column.title);
  const [menuOpen, setMenuOpen] = useState(false);
  const [addingCard, setAddingCard] = useState(false);

  const isOverWip = column.wipLimit !== null && totalCardsInColumn > column.wipLimit;

  const commitRename = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== column.title) {
      onRename(trimmed);
    }
    setEditingTitle(false);
  };

  return (
    <section
      draggable={!editingTitle && !addingCard}
      onDragStart={onColDragStart}
      onDragOver={onColDragOver}
      onDrop={onColDrop}
      onDragEnd={onColDragEnd}
      className={`w-[292px] shrink-0 max-h-full flex flex-col rounded-xl bg-[#EBEEF2]/90 dark:bg-[#131A29] border transition-colors ${
        isColDropTarget
          ? 'border-[#2557D6] ring-2 ring-[#2557D6]/20'
          : 'border-slate-200/80 dark:border-slate-800/80'
      } ${isColDragging ? 'opacity-50' : ''}`}
    >
      <div className="px-3 pt-3 pb-2 flex items-center justify-between gap-2 shrink-0 relative">
        {editingTitle ? (
          <input
            autoFocus
            type="text"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
              if (e.key === 'Escape') setEditingTitle(false);
            }}
            className="flex-1 min-w-0 h-7 px-2 text-[13px] font-semibold rounded bg-white dark:bg-slate-900 border border-[#2557D6] text-slate-900 dark:text-white focus:outline-none"
          />
        ) : (
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <h2
              onClick={() => {
                setTitleDraft(column.title);
                setEditingTitle(true);
              }}
              title="Nhấn để đổi tên danh sách"
              className="text-[13px] font-semibold text-slate-800 dark:text-slate-100 truncate cursor-pointer hover:text-[#2557D6] dark:hover:text-blue-400"
            >
              {column.title}
            </h2>
            <span
              className={`text-[12px] tabular-nums shrink-0 ${
                isOverWip
                  ? 'text-red-700 dark:text-red-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
              title={
                column.wipLimit ? `Giới hạn WIP: ${column.wipLimit} thẻ` : 'Số lượng thẻ'
              }
            >
              {visibleCards.length}
              {column.wipLimit !== null ? `/${column.wipLimit}` : ''}
            </span>
          </div>
        )}

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            aria-label={`Thêm thẻ vào ${column.title}`}
            onClick={() => setAddingCard(true)}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/80 dark:hover:bg-slate-800"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label={`Tuỳ chọn danh sách ${column.title}`}
            onClick={() => setMenuOpen((v) => !v)}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/80 dark:hover:bg-slate-800"
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
        </div>

        {menuOpen && (
          <ColumnMenu
            column={column}
            onClose={() => setMenuOpen(false)}
            onSort={onSort}
            onUpdateWip={onUpdateWip}
            onDelete={onDelete}
          />
        )}
      </div>

      <div
        className="flex-1 overflow-y-auto board-scroll px-2.5 pb-2 space-y-2 min-h-[44px]"
        onDragOver={onCardsAreaDragOver}
      >
        {visibleCards.length === 0 && !draggingCardId && !addingCard && (
          <div className="py-6 px-3 text-center text-[12px] text-slate-400 dark:text-slate-500 border border-dashed border-slate-300/70 dark:border-slate-700/70 rounded-lg">
            {hasActiveFilters ? 'Không khớp bộ lọc' : 'Chưa có việc'}
          </div>
        )}

        {visibleCards.map((card, cardIdx) => {
          const cardLabels = card.labelIds
            .map((id) => labelMap.get(id))
            .filter((l): l is Label => Boolean(l));
          const cardMembers = card.assigneeIds
            .map((id) => memberMap.get(id))
            .filter((m): m is Member => Boolean(m));
          const showDropBefore =
            dropTargetIndex === cardIdx && draggingCardId !== card.id;

          return (
            <React.Fragment key={card.id}>
              {showDropBefore && (
                <div className="h-0.5 rounded-full bg-[#2557D6] mx-1" />
              )}
              <KanbanCard
                card={card}
                columnRole={column.role}
                labels={cardLabels}
                members={cardMembers}
                assignedAgent={
                  card.assignedAgentId ? agentMap.get(card.assignedAgentId) || null : null
                }
                isDragging={draggingCardId === card.id}
                onOpen={() => onOpenCard(card.id)}
                onToggleComplete={() => onToggleCardComplete(card.id)}
                onSendToReady={() => onSendToReady(card.id)}
                onDragStart={(e) => onCardDragStart(e, card.id)}
                onDragOver={(e) => onCardDragOver(e, cardIdx)}
                onDrop={(e) => {
                  e.stopPropagation();
                  onDropCard(e);
                }}
                onDragEnd={onCardDragEnd}
              />
            </React.Fragment>
          );
        })}

        {dropTargetIndex !== null &&
          dropTargetIndex >= visibleCards.length &&
          draggingCardId && (
            <div className="h-0.5 rounded-full bg-[#2557D6] mx-1 mt-1" />
          )}

        {addingCard && (
          <AddCardForm
            onSubmit={(title) => onAddCard(title)}
            onCancel={() => setAddingCard(false)}
          />
        )}
      </div>

      {!addingCard && (
        <div className="px-2.5 pb-2.5 pt-1 shrink-0">
          <button
            type="button"
            onClick={() => setAddingCard(true)}
            className="w-full flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-[12.5px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800/70 transition-colors"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">Thêm công việc</span>
          </button>
        </div>
      )}
    </section>
  );
}
