import { useEffect, useState } from 'react';
import { BookOpen, Check, Copy, Download, Sparkles } from 'lucide-react';
import type { Board, Card, TaskMemory } from '@/types/kanban';
import {
  createMemoryFromCard,
  downloadMemoryMarkdown,
  formatMemoryMarkdown,
} from '@/lib/memory';

interface CardMemorySectionProps {
  board: Board;
  card: Card;
  onSaveMemory: (memory: TaskMemory) => void;
  onCopyNotice: (msg: string) => void;
}

export function CardMemorySection({
  board,
  card,
  onSaveMemory,
  onCopyNotice,
}: CardMemorySectionProps) {
  const [expanded, setExpanded] = useState(Boolean(card.memory || card.completed));
  const [copied, setCopied] = useState(false);

  const labelNames = card.labelIds
    .map((id) => board.labels.find((l) => l.id === id)?.name)
    .filter((n): n is string => Boolean(n));

  const [approach, setApproach] = useState(card.memory?.approach || '');
  const [decisionCriteria, setDecisionCriteria] = useState(card.memory?.decisionCriteria || '');
  const [flowBefore, setFlowBefore] = useState(card.memory?.flowBefore || '');
  const [flowAfter, setFlowAfter] = useState(card.memory?.flowAfter || '');
  const [lessons, setLessons] = useState(card.memory?.lessons || '');

  useEffect(() => {
    setApproach(card.memory?.approach || '');
    setDecisionCriteria(card.memory?.decisionCriteria || '');
    setFlowBefore(card.memory?.flowBefore || '');
    setFlowAfter(card.memory?.flowAfter || '');
    setLessons(card.memory?.lessons || '');
    setExpanded(Boolean(card.memory || card.completed));
  }, [card.id, card.completed, card.memory]);

  const buildCurrentMemory = (): TaskMemory =>
    createMemoryFromCard(card, labelNames, {
      approach: approach.trim(),
      decisionCriteria: decisionCriteria.trim(),
      flowBefore: flowBefore.trim(),
      flowAfter: flowAfter.trim(),
      lessons: lessons.trim(),
    });

  const handlePrefill = () => {
    const auto = createMemoryFromCard({ ...card, memory: null }, labelNames);
    setApproach((prev) => prev || auto.approach);
    setDecisionCriteria((prev) => prev || auto.decisionCriteria);
    setExpanded(true);
    onCopyNotice('Đã gom tóm tắt từ tiêu chí, quyết định và checklist của thẻ.');
  };

  const handleSave = () => {
    const saved = buildCurrentMemory();
    onSaveMemory(saved);
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(formatMemoryMarkdown(buildCurrentMemory()));
      setCopied(true);
      onCopyNotice('Đã chép Markdown ADR vào clipboard.');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onCopyNotice('Không thể sao chép Markdown.');
    }
  };

  const handleDownload = () => {
    downloadMemoryMarkdown(buildCurrentMemory());
    onCopyNotice('Đã tải tệp Markdown quyết định.');
  };

  return (
    <section className="space-y-3 p-4 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#131A29]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-[13px] font-semibold text-slate-800 dark:text-slate-100 hover:text-[#2557D6] dark:hover:text-blue-400"
        >
          <BookOpen className="w-4 h-4 text-slate-500" />
          <span>Bộ nhớ dài hạn</span>
          {card.memory && (
            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
              · Đã lưu
            </span>
          )}
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handlePrefill}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Sparkles className="w-3 h-3" />
            <span>Gom từ task</span>
          </button>
          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {copied ? (
              <Check className="w-3 h-3 text-emerald-600" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
            <span>Chép MD</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            aria-label="Tải Markdown bộ nhớ"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="w-3 h-3" />
            <span>Tải .md</span>
          </button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-3 text-[12.5px]">
          <label className="space-y-1 block">
            <span className="text-[11.5px] font-medium text-slate-600 dark:text-slate-300 block">
              Cách thực hiện
            </span>
            <textarea
              rows={2}
              value={approach}
              onChange={(e) => setApproach(e.target.value)}
              placeholder="Đã sửa ở đâu, dùng pattern/giải pháp gì..."
              className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 text-[12.5px] leading-relaxed text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#2557D6]"
            />
          </label>

          <label className="space-y-1 block">
            <span className="text-[11.5px] font-medium text-slate-600 dark:text-slate-300 block">
              Điều kiện / lý do sửa
            </span>
            <textarea
              rows={2}
              value={decisionCriteria}
              onChange={(e) => setDecisionCriteria(e.target.value)}
              placeholder="Tiêu chí bắt buộc, ràng buộc kỹ thuật hoặc quyết định đã chốt..."
              className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 text-[12.5px] leading-relaxed text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#2557D6]"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-[11.5px] font-medium text-slate-600 dark:text-slate-300 block">
                Flow trước khi sửa
              </span>
              <textarea
                rows={3}
                value={flowBefore}
                onChange={(e) => setFlowBefore(e.target.value)}
                placeholder="Luồng cũ chạy thế nào và kẹt ở bước nào..."
                className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 text-[12px] leading-relaxed text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#2557D6]"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11.5px] font-medium text-emerald-700 dark:text-emerald-400 block">
                Flow sau khi sửa
              </span>
              <textarea
                rows={3}
                value={flowAfter}
                onChange={(e) => setFlowAfter(e.target.value)}
                placeholder="Luồng mới xử lý thế nào sau khi sửa..."
                className="w-full rounded-md border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/30 dark:bg-emerald-950/15 px-2.5 py-2 text-[12px] leading-relaxed text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#2557D6]"
              />
            </label>
          </div>

          <label className="space-y-1 block">
            <span className="text-[11.5px] font-medium text-slate-600 dark:text-slate-300 block">
              Bài học & lưu ý về sau
            </span>
            <textarea
              rows={2}
              value={lessons}
              onChange={(e) => setLessons(e.target.value)}
              placeholder="Rủi ro dễ gặp lại, test nên giữ, quy ước cần nhớ..."
              className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 text-[12.5px] leading-relaxed text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-[#2557D6]"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={handleSave}
              className="h-8 px-3.5 rounded-md bg-[#2557D6] text-white text-[12px] font-medium hover:bg-[#1E46B0]"
            >
              Lưu vào Bộ nhớ
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
