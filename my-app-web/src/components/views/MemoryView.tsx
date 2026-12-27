import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Download,
  RefreshCw,
  Search,
} from 'lucide-react';
import { MemoryDetails, RunHistory } from '../memory/MemoryDetails';
import type { TaskMemory } from '@/types/kanban';
import { downloadMemoryMarkdown, formatMemoryMarkdown } from '@/lib/memory';

import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { fetchProjectMemories } from '@/store/memorySlice';
import { selectMemories, selectMemoryStatus } from '@/store/selectors';

interface MemoryViewProps {
  onOpenCard: (boardId: string, cardId: string) => void;
  onCopyNotice: (msg: string) => void;
}

export function MemoryView({ onOpenCard, onCopyNotice }: MemoryViewProps) {
  const dispatch = useAppDispatch();
  const memories = useAppSelector(selectMemories);
  const status = useAppSelector(selectMemoryStatus);
  const loading = status === 'idle' || status === 'loading';
  const [unresolvedOnly, setUnresolvedOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [repoFilter, setRepoFilter] = useState('all');
  const [labelFilter, setLabelFilter] = useState('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const request = dispatch(fetchProjectMemories());
    return () => request.abort();
  }, [dispatch]);

  const repos = useMemo(() => {
    const set = new Set<string>();
    for (const row of memories) {
      if (row.memory.repoUrl) set.add(row.memory.repoUrl);
    }
    return Array.from(set).sort();
  }, [memories]);

  const labels = useMemo(() => {
    const set = new Set<string>();
    for (const row of memories) {
      for (const l of row.memory.labels) set.add(l);
    }
    return Array.from(set).sort();
  }, [memories]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return memories.filter(({ memory }) => {
      if (repoFilter !== 'all' && memory.repoUrl !== repoFilter) return false;
      if (labelFilter !== 'all' && !memory.labels.includes(labelFilter)) return false;
      if (unresolvedOnly && !memory.deviations?.some((d) => !d.verification?.trim())) return false;
      if (!q) return true;
      const hay = [
        memory.ticketKey,
        memory.title,
        memory.taskId,
        memory.runId,
        memory.workSummary,
        memory.handoff,
        memory.resultSummary,
        memory.mermaidBefore,
        memory.mermaidAfter,
        JSON.stringify(memory.workflowSteps),
        JSON.stringify(memory.evidence),
        JSON.stringify(memory.deviations),
        memory.approach,
        memory.decisionCriteria,
        memory.flowBefore,
        memory.flowAfter,
        memory.lessons,
        memory.labels.join(' '),
        memory.repoUrl,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [memories, query, repoFilter, labelFilter, unresolvedOnly]);

  const withFlowsCount = memories.filter(
    (r) => r.memory.flowBefore.trim() || r.memory.flowAfter.trim() || r.memory.mermaidBefore || r.memory.mermaidAfter
  ).length;

  const handleCopy = async (memory: TaskMemory) => {
    try {
      await navigator.clipboard.writeText(formatMemoryMarkdown(memory));
      setCopiedId(memory.id);
      onCopyNotice('Đã chép bản ghi Markdown ADR.');
      window.setTimeout(() => setCopiedId((prev) => (prev === memory.id ? null : prev)), 1800);
    } catch {
      onCopyNotice('Không thể sao chép Markdown.');
    }
  };

  return (
    <div className="flex-1 overflow-auto board-scroll px-4 sm:px-6 py-5">
      <div className="max-w-[1160px] mx-auto space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-[20px] font-display font-bold tracking-tight text-slate-900 dark:text-white">
            Bộ nhớ dài hạn
          </h2>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] tabular-nums">
            <div>
              <span className="text-slate-900 dark:text-white font-bold text-[18px] mr-1.5">
                {memories.length}
              </span>
              <span className="text-slate-500 dark:text-slate-400">bản ghi</span>
            </div>
            <div>
              <span className="text-emerald-700 dark:text-emerald-400 font-bold text-[18px] mr-1.5">
                {withFlowsCount}
              </span>
              <span className="text-slate-500 dark:text-slate-400">có so sánh flow</span>
            </div>
            <div>
              <span className="text-[#1E46B0] dark:text-blue-400 font-bold text-[18px] mr-1.5">
                {repos.length}
              </span>
              <span className="text-slate-500 dark:text-slate-400">repo</span>
            </div>
          </div>
        </div>

        {/* Search & filters */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px] max-w-[420px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm theo mã task, điều kiện, flow hoặc bài học..."
              className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131A29] text-[13px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2557D6]"
            />
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void dispatch(fetchProjectMemories())}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-[12.5px] text-slate-700 dark:text-slate-200 disabled:opacity-60"
          >
            <RefreshCw className="size-3.5" aria-hidden />
            {loading ? 'Đang tải bộ nhớ…' : 'Tải lại bộ nhớ'}
          </button>

          <label className="flex items-center gap-1.5 text-[12.5px] text-slate-700 dark:text-slate-300">
            <input type="checkbox" checked={unresolvedOnly} onChange={(event) => setUnresolvedOnly(event.target.checked)} />
            Sai lệch chưa xác minh
          </label>
          {repos.length > 0 && (
            <select
              value={repoFilter}
              onChange={(e) => setRepoFilter(e.target.value)}
              aria-label="Lọc theo repository"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131A29] text-[12.5px] text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#2557D6]"
            >
              <option value="all">Tất cả repo</option>
              {repos.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          )}

          {labels.length > 0 && (
            <select
              value={labelFilter}
              onChange={(e) => setLabelFilter(e.target.value)}
              aria-label="Lọc theo nhãn"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131A29] text-[12.5px] text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#2557D6]"
            >
              <option value="all">Tất cả nhãn</option>
              {labels.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          )}
        </div>

        {status === 'failed' && (
          <p role="alert" className="text-[13px] text-red-700 dark:text-red-300">Không tải được bộ nhớ từ server.</p>
        )}

        {filtered.length === 0 ? (
          <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl px-6 py-10 text-center space-y-2">
            <BookOpen className="w-6 h-6 text-slate-400 mx-auto" />
            <p className="text-[13.5px] font-medium text-slate-700 dark:text-slate-200">
              {loading ? 'Đang đọc bản ghi dự án…' : 'Chưa có bản ghi phù hợp.'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {filtered.map(({ memory, boardId, boardTitle }) => (
              <article
                key={memory.taskId}
                className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 [overflow-wrap:anywhere]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-slate-500 dark:text-slate-400">
                      {memory.ticketKey && (
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                          {memory.ticketKey}
                        </span>
                      )}
                      <span>· {boardTitle}</span>
                      {memory.agentId && <span>· {memory.agentId}</span>}
                      {memory.runId && <span className="font-mono">· {memory.runId}</span>}
                      <span className="tabular-nums">· {(memory.updatedAt || memory.approvedAt).slice(0, 10)}</span>
                      {(memory.revisionCount ?? 0) > 0 && (
                        <span className="text-amber-700 dark:text-amber-400 tabular-nums">
                          · {memory.revisionCount} vòng sửa
                        </span>
                      )}
                    </div>
                    <h3 className="text-[16px] font-semibold text-slate-900 dark:text-white">
                      {memory.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-slate-500 dark:text-slate-400">
                      {memory.repoUrl && <span className="font-mono">{memory.repoUrl}</span>}
                      {memory.taskBranch && <span className="font-mono">↳ {memory.taskBranch}</span>}
                      {memory.labels.length > 0 && <span>· {memory.labels.join(', ')}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {boardId && (
                      <button
                        type="button"
                        onClick={() => onOpenCard(boardId, memory.taskId)}
                        className="h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-[12px] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        Mở thẻ
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleCopy(memory)}
                      className="h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-[12px] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      {copiedId === memory.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>Chép MD</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        downloadMemoryMarkdown(memory);
                        onCopyNotice('Đã tải tệp Markdown quyết định.');
                      }}
                      aria-label="Tải Markdown"
                      className="h-8 w-8 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <MemoryDetails memory={memory} />
                <RunHistory key={memory.runId || memory.id} memory={memory} />
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
