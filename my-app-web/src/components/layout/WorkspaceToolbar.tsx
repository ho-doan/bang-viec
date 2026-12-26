import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  Columns3,
  Filter,
  LayoutDashboard,
  List,
  Redo2,
  Search,
  Terminal,
  Undo2,
  Workflow,
  X,
} from 'lucide-react';
import type { Board, FilterState, Member, Priority, ViewMode } from '@/types/kanban';
import { FilterPopover } from './FilterPopover';

interface WorkspaceToolbarProps {
  board: Board;
  members: Member[];
  viewMode: ViewMode;
  filters: FilterState;
  hasActiveFilters: boolean;
  activeFilterCount: number;
  stats: {
    total: number;
    done: number;
    overdue: number;
    readyCount: number;
    runningCount: number;
  };
  canUndo: boolean;
  canRedo: boolean;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onChangeView: (mode: ViewMode) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSearchChange: (q: string) => void;
  onDueFilterChange: (value: FilterState['dueFilter']) => void;
  onTogglePriority: (p: Priority) => void;
  onToggleLabel: (labelId: string) => void;
  onToggleAssignee: (memberId: string) => void;
  onResetFilters: () => void;
}

const VIEW_TABS: { mode: ViewMode; label: string; Icon: typeof Columns3 }[] = [
  { mode: 'overview', label: 'Tổng quan', Icon: LayoutDashboard },
  { mode: 'board', label: 'Bảng', Icon: Columns3 },
  { mode: 'list', label: 'Danh sách', Icon: List },
  { mode: 'calendar', label: 'Lịch', Icon: CalendarDays },
  { mode: 'agents', label: 'Agent CLI', Icon: Terminal },
  { mode: 'workflows', label: 'Quy trình', Icon: Workflow },
  { mode: 'memory', label: 'Bộ nhớ', Icon: BookOpen },
];

export function WorkspaceToolbar({
  board,
  members,
  viewMode,
  filters,
  hasActiveFilters,
  activeFilterCount,
  stats,
  canUndo,
  canRedo,
  searchInputRef,
  onChangeView,
  onUndo,
  onRedo,
  onSearchChange,
  onDueFilterChange,
  onTogglePriority,
  onToggleLabel,
  onToggleAssignee,
  onResetFilters,
}: WorkspaceToolbarProps) {
  const [showFilterPanel, setShowFilterPanel] = useState(false);
  const [mounted, setMounted] = useState(false);
  const filterPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!showFilterPanel) return;
    const handler = (e: MouseEvent) => {
      if (filterPopoverRef.current && !filterPopoverRef.current.contains(e.target as Node)) {
        setShowFilterPanel(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showFilterPanel]);

  return (
    <div className="px-4 sm:px-6 py-2.5 bg-white/50 dark:bg-[#101624]/50 border-b border-slate-200/70 dark:border-slate-800/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
      <div className="flex flex-wrap items-center gap-4 min-w-0">
        <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 border border-slate-200/60 dark:border-slate-700/60">
          {VIEW_TABS.map(({ mode, label, Icon }) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChangeView(mode)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                viewMode === mode
                  ? 'bg-white dark:bg-[#192234] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="inline-flex items-center gap-0.5">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Hoàn tác (Ctrl+Z)"
            aria-label="Hoàn tác"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35 disabled:hover:bg-transparent transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="Làm lại (Ctrl+Shift+Z)"
            aria-label="Làm lại"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35 disabled:hover:bg-transparent transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="hidden md:flex items-center gap-2 text-[12.5px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
          <span>{stats.total} việc</span>
          <span aria-hidden="true">·</span>
          <span>{stats.done} xong</span>
          {viewMode !== 'overview' && (stats.readyCount > 0 || stats.runningCount > 0) && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => onChangeView('agents')}
                className="hover:text-[#2557D6] dark:hover:text-blue-400 transition-colors"
              >
                {stats.readyCount} chờ · {stats.runningCount} đang chạy
              </button>
            </>
          )}
          {mounted && stats.overdue > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() =>
                  onDueFilterChange(filters.dueFilter === 'overdue' ? 'all' : 'overdue')
                }
                className="text-red-700 dark:text-red-400 font-medium hover:underline"
              >
                {stats.overdue} quá hạn
              </button>
            </>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={filters.query}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Tìm công việc... (/)"
            className="w-40 sm:w-52 h-8 pl-8 pr-7 text-[12.5px] rounded-md bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2557D6] focus:ring-2 focus:ring-[#2557D6]/20"
          />
          {filters.query && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Xoá tìm kiếm"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="relative" ref={filterPopoverRef}>
          <button
            type="button"
            onClick={() => setShowFilterPanel((v) => !v)}
            className={`h-8 px-3 rounded-md border text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              activeFilterCount > 0 || showFilterPanel
                ? 'border-[#2557D6] bg-[#2557D6]/10 text-[#1E46B0] dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Filter className="w-3.5 h-3.5 shrink-0" />
            <span>Bộ lọc</span>
            {activeFilterCount > 0 && (
              <span className="tabular-nums text-[11px] font-semibold">
                ({activeFilterCount})
              </span>
            )}
          </button>

          {showFilterPanel && (
            <FilterPopover
              board={board}
              members={members}
              filters={filters}
              hasActiveFilters={hasActiveFilters}
              onReset={onResetFilters}
              onDueFilterChange={onDueFilterChange}
              onTogglePriority={onTogglePriority}
              onToggleLabel={onToggleLabel}
              onToggleAssignee={onToggleAssignee}
            />
          )}
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetFilters}
            className="text-[12px] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white whitespace-nowrap"
          >
            Xoá lọc
          </button>
        )}
      </div>
    </div>
  );
}
