import React, { useMemo, useState } from 'react';
import type { Board, Card, CliAgent, Column, Member, Priority } from '@/types/kanban';
import { AddColumnForm } from './AddColumnForm';
import { KanbanColumn } from './KanbanColumn';

interface BoardViewProps {
  board: Board;
  members: Member[];
  agents: CliAgent[];
  visibleCardIds: Set<string>;
  hasActiveFilters: boolean;
  onOpenCard: (cardId: string) => void;
  onAddCard: (columnId: string, title: string, priority?: Priority) => void;
  onToggleCardComplete: (cardId: string) => void;
  onSendToReady: (cardId: string) => void;
  onMoveCard: (
    cardId: string,
    fromColumnId: string,
    toColumnId: string,
    targetIndex: number
  ) => void;
  onAddColumn: (title: string) => void;
  onRenameColumn: (columnId: string, title: string) => void;
  onUpdateColumnWip: (columnId: string, wipLimit: number | null) => void;
  onSortColumn: (columnId: string, by: 'priority' | 'dueDate' | 'title') => void;
  onDeleteColumn: (columnId: string) => void;
  onMoveColumn: (fromIndex: number, toIndex: number) => void;
}

export function BoardView({
  board,
  members,
  agents,
  visibleCardIds,
  hasActiveFilters,
  onOpenCard,
  onAddCard,
  onToggleCardComplete,
  onSendToReady,
  onMoveCard,
  onAddColumn,
  onRenameColumn,
  onUpdateColumnWip,
  onSortColumn,
  onDeleteColumn,
  onMoveColumn,
}: BoardViewProps) {
  const [dragCard, setDragCard] = useState<{ cardId: string; fromColumnId: string } | null>(
    null
  );
  const [dropTarget, setDropTarget] = useState<{ columnId: string; index: number } | null>(
    null
  );
  const [dragColIndex, setDragColIndex] = useState<number | null>(null);
  const [dropColIndex, setDropColIndex] = useState<number | null>(null);

  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const labelMap = useMemo(
    () => new Map(board.labels.map((l) => [l.id, l])),
    [board.labels]
  );

  const handleCardDragStart = (
    e: React.DragEvent,
    cardId: string,
    fromColumnId: string
  ) => {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', JSON.stringify({ type: 'card', cardId, fromColumnId }));
    setDragCard({ cardId, fromColumnId });
    setDragColIndex(null);
  };

  const handleCardDragOver = (
    e: React.DragEvent,
    colId: string,
    cardIndexInVisible: number
  ) => {
    if (!dragCard) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const insertIndex =
      e.clientY < rect.top + rect.height / 2 ? cardIndexInVisible : cardIndexInVisible + 1;
    if (
      !dropTarget ||
      dropTarget.columnId !== colId ||
      dropTarget.index !== insertIndex
    ) {
      setDropTarget({ columnId: colId, index: insertIndex });
    }
  };

  const handleDropOnColumn = (
    e: React.DragEvent,
    toColumn: Column,
    filteredIds: string[]
  ) => {
    e.preventDefault();
    if (!dragCard) return;
    const targetVisIdx =
      dropTarget && dropTarget.columnId === toColumn.id
        ? dropTarget.index
        : filteredIds.length;

    let realTargetIndex = toColumn.cardIds.length;
    if (targetVisIdx < filteredIds.length) {
      const anchorRealIdx = toColumn.cardIds.indexOf(filteredIds[targetVisIdx]);
      if (anchorRealIdx !== -1) realTargetIndex = anchorRealIdx;
    }

    onMoveCard(dragCard.cardId, dragCard.fromColumnId, toColumn.id, realTargetIndex);
    setDragCard(null);
    setDropTarget(null);
  };

  return (
    <div className="flex-1 overflow-x-auto overflow-y-hidden board-scroll px-4 sm:px-6 py-5">
      <div className="flex items-start gap-4 h-full min-w-max pb-2">
        {board.columns.map((col, colIdx) => {
          const allCardsInCol = col.cardIds
            .map((id) => board.cards[id])
            .filter((c): c is Card => Boolean(c));
          const visibleCards = hasActiveFilters
            ? allCardsInCol.filter((c) => visibleCardIds.has(c.id))
            : allCardsInCol;
          const visibleIds = visibleCards.map((c) => c.id);

          return (
            <KanbanColumn
              key={col.id}
              column={col}
              visibleCards={visibleCards}
              totalCardsInColumn={allCardsInCol.length}
              hasActiveFilters={hasActiveFilters}
              labelMap={labelMap}
              memberMap={memberMap}
              agentMap={agentMap}
              isColDragging={dragColIndex === colIdx}
              isColDropTarget={dropColIndex === colIdx && dragColIndex !== colIdx}
              draggingCardId={dragCard?.cardId ?? null}
              dropTargetIndex={dropTarget?.columnId === col.id ? dropTarget.index : null}
              onOpenCard={onOpenCard}
              onAddCard={(title, prio) => onAddCard(col.id, title, prio)}
              onToggleCardComplete={onToggleCardComplete}
              onSendToReady={onSendToReady}
              onRename={(title) => onRenameColumn(col.id, title)}
              onUpdateWip={(wip) => onUpdateColumnWip(col.id, wip)}
              onSort={(by) => onSortColumn(col.id, by)}
              onDelete={() => onDeleteColumn(col.id)}
              onColDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', JSON.stringify({ type: 'column', colIdx }));
                setDragColIndex(colIdx);
                setDragCard(null);
              }}
              onColDragOver={(e) => {
                if (dragColIndex !== null) {
                  e.preventDefault();
                  if (dropColIndex !== colIdx) setDropColIndex(colIdx);
                } else if (dragCard) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (!dropTarget || dropTarget.columnId !== col.id) {
                    setDropTarget({ columnId: col.id, index: visibleCards.length });
                  }
                }
              }}
              onColDrop={(e) => {
                if (dragColIndex !== null) {
                  e.preventDefault();
                  if (dragColIndex !== colIdx) onMoveColumn(dragColIndex, colIdx);
                  setDragColIndex(null);
                  setDropColIndex(null);
                } else {
                  handleDropOnColumn(e, col, visibleIds);
                }
              }}
              onColDragEnd={() => {
                setDragColIndex(null);
                setDropColIndex(null);
              }}
              onCardDragStart={(e, cardId) => handleCardDragStart(e, cardId, col.id)}
              onCardDragOver={(e, idx) => handleCardDragOver(e, col.id, idx)}
              onCardDragEnd={() => {
                setDragCard(null);
                setDropTarget(null);
              }}
              onCardsAreaDragOver={(e) => {
                if (!dragCard) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (!dropTarget || dropTarget.columnId !== col.id) {
                  setDropTarget({ columnId: col.id, index: visibleCards.length });
                }
              }}
              onDropCard={(e) => handleDropOnColumn(e, col, visibleIds)}
            />
          );
        })}

        <AddColumnForm onAddColumn={onAddColumn} />
      </div>
    </div>
  );
}
