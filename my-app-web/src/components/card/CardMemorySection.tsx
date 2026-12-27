import { useEffect, useRef, useState } from 'react';
import { BookOpen, Copy, Download, Sparkles } from 'lucide-react';
import type { Board, Card, TaskMemory } from '@/types/kanban';
import { createMemoryFromCard, downloadMemoryMarkdown, formatMemoryMarkdown, readTaskMemory } from '@/lib/memory';
import { useAppSelector } from '@/store/hooks';
import { DeviationEditor } from '../memory/DeviationEditor';
import { StepHistory, TestResult } from '../memory/MemoryDetails';
import { MermaidDiagram } from '../memory/MermaidDiagram';

interface CardMemorySectionProps {
  board: Board;
  card: Card;
  onSaveMemory: (memory: TaskMemory, expectedUpdatedAt: string) => Promise<TaskMemory | null>;
  onCopyNotice: (msg: string) => void;
}

const input = 'mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-2.5 py-2 text-[12.5px] leading-relaxed text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2557D6]';
const label = 'block min-w-0 text-[11.5px] font-medium text-slate-600 dark:text-slate-300';
const button = 'inline-flex items-center gap-1 rounded px-2 py-1 text-[11.5px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800';

export function CardMemorySection({ board, card, onSaveMemory, onCopyNotice }: CardMemorySectionProps) {
  const [expanded, setExpanded] = useState(Boolean(card.memory || card.completed));
  const latest = useAppSelector((state) => state.memory.records.find((m) => m.taskId === card.id));
  const generation = useRef(0);
  const [saved, setSaved] = useState<TaskMemory | undefined>();
  const [drafts, setDrafts] = useState<Record<string, { fields: Partial<TaskMemory>; copy: TaskMemory }>>({});
  const run = card.currentRunId || 'manual';
  const draft = drafts[run]?.fields ?? {};
  const clearDraft = (id: string) => setDrafts((prev) => {
    const next = { ...prev };
    delete next[id];
    return next;
  });
  const [status, setStatus] = useState<'loading' | 'failed' | 'ready' | 'saving'>('loading');
  const [reload, setReload] = useState(0);
  const discardOnRead = useRef<string | null>(null);
  const [saveError, setSaveError] = useState(false);
  const labelNames = board.labels.filter((l) => card.labelIds.includes(l.id)).map((l) => l.name);

  useEffect(() => {
    let active = true;
    generation.current++;
    setSaveError(false);
    setSaved(undefined);
    setStatus('loading');
    readTaskMemory(card.id).then(([record]) => {
      if (!active) return;
      setSaved(record);
      setStatus('ready');
      if (record) setExpanded(true);
      if (discardOnRead.current === run) {
        discardOnRead.current = null;
        clearDraft(run);
      }
    }).catch(() => { if (active) setStatus('failed'); });
    return () => { active = false; };
  }, [card.id, run, reload]);

  const newer = status === 'ready' && latest && (!saved || latest.updatedAt > saved.updatedAt);
  useEffect(() => {
    if (newer && !drafts[run]) setSaved(latest);
  }, [newer, latest, drafts, run]);
  const discardAndLoad = () => {
    discardOnRead.current = run;
    setReload((v) => v + 1);
  };

  const memory = createMemoryFromCard({ ...card, memory: saved ?? card.memory }, labelNames, draft);
  const edit = (patch: Partial<TaskMemory>) => setDrafts((prev) => {
    const fields = { ...prev[run]?.fields, ...patch };
    return { ...prev, [run]: { fields, copy: { ...memory, ...fields } } };
  });
  const updateProof = (key: 'commit' | 'diff' | 'diffSummary' | 'testCommand' | 'testLog' | 'prUrl', value: string) => {
    edit({ evidence: { ...memory.evidence!, [key]: value } });
  };
  const prefill = () => {
    const auto = createMemoryFromCard({ ...card, memory: null }, labelNames);
    edit({ workSummary: memory.workSummary || auto.workSummary, approach: memory.approach || auto.approach,
      decisionCriteria: memory.decisionCriteria || auto.decisionCriteria });
    setExpanded(true);
    onCopyNotice('Đã gom tóm tắt từ tiêu chí, quyết định và checklist của thẻ.');
  };
  const save = async () => {
    if (memory.deviations?.some((d) => !d.observed.trim())) {
      onCopyNotice('Hãy mô tả điều đã xảy ra hoặc bỏ mục chưa lưu.');
      return;
    }
    const saving = generation.current;
    setStatus('saving');
    const record = await onSaveMemory(memory, saved?.updatedAt ?? '');
    if (generation.current !== saving) return;
    if (record) {
      setSaved(record);
      clearDraft(run);
    }
    setSaveError(!record);
    setStatus('ready');
  };

  return (
    <section className="min-w-0 space-y-3 rounded-lg border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#131A29]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-[13px] font-semibold text-slate-800 dark:text-slate-100">
          <BookOpen className="size-4 text-slate-500" />
          Bộ nhớ dài hạn
          {drafts[run] ? <span className="text-[11px] text-amber-700 dark:text-amber-300">· Bản nháp</span> : saved && (!card.currentRunId || saved.runId === card.currentRunId) &&
            <span className="text-[11px] text-emerald-700 dark:text-emerald-400">· Đã lưu</span>}
        </button>
        <div className="flex items-center gap-1">
          <button type="button" className={button} onClick={prefill}><Sparkles className="size-3" />Gom từ task</button>
          <button type="button" className={button} onClick={async () => {
            try {
              await navigator.clipboard.writeText(formatMemoryMarkdown(memory));
              onCopyNotice('Đã chép Markdown ADR vào clipboard.');
            } catch { onCopyNotice('Không thể sao chép Markdown.'); }
          }}><Copy className="size-3" />Chép MD</button>
          <button type="button" className={button} aria-label="Tải Markdown bộ nhớ"
            onClick={() => downloadMemoryMarkdown(memory)}><Download className="size-3" />Tải .md</button>
        </div>
      </div>
      {expanded && (
        <fieldset disabled={status === 'saving'} className="min-w-0 space-y-3 text-[12.5px] text-slate-800 dark:text-slate-200 [overflow-wrap:anywhere]">
          {status === 'loading' && <p>Đang đọc ghi chú của thẻ…</p>}
          {newer && drafts[run] && !saveError && (
            <p role="status" className="text-amber-700 dark:text-amber-300">
              Có ghi chú mới trên máy chủ. Bạn có thể tải bản nháp trước khi tải lại.{' '}
              <button type="button" className="underline" onClick={discardAndLoad}>Bỏ bản nháp và tải lại</button>
            </p>
          )}
          {Object.entries(drafts).filter(([id]) => id !== run).map(([id, { copy }]) => (
            <div key={id} className="rounded-md bg-amber-50 p-2 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              Bản nháp của lượt {id} vẫn được giữ đến khi đóng thẻ.
              <button type="button" className={button} onClick={() => downloadMemoryMarkdown(copy)}>Tải bản nháp cũ</button>
              <button type="button" className={button} onClick={() => clearDraft(id)}>Bỏ bản nháp cũ</button>
            </div>
          ))}
          {([
            ['workSummary', 'Công việc đã làm', 'Mục tiêu, phạm vi thay đổi, phần còn lại…'],
            ['approach', 'Cách thực hiện', 'Đã sửa ở đâu, dùng giải pháp gì…'],
            ['decisionCriteria', 'Điều kiện / lý do sửa', 'Tiêu chí và quyết định đã chốt…'],
          ] as const).map(([key, title, hint]) => (
            <label className={label} key={key}>{title}
              <textarea rows={2} className={input} maxLength={16000} value={memory[key] ?? ''}
                onChange={(e) => edit({ [key]: e.target.value })} placeholder={hint} />
            </label>
          ))}
          <StepHistory steps={memory.workflowSteps} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {([
              ['flowBefore', 'mermaidBefore', 'trước khi sửa', 'Luồng cũ chạy thế nào và kẹt ở bước nào…'],
              ['flowAfter', 'mermaidAfter', 'sau khi sửa', 'Luồng mới xử lý thế nào sau khi sửa…'],
            ] as const).map(([key, diagram, title, hint]) => (
              <div key={key} className="min-w-0 space-y-1">
                <label className={label}>Flow {title}
                  <textarea className={input} rows={3} value={memory[key]} maxLength={16000}
                    placeholder={hint} onChange={(e) => edit({ [key]: e.target.value })} />
                </label>
                <label className={label}>Mermaid {title}
                  <textarea rows={4} spellCheck={false} className={input + ' font-mono'} maxLength={12000}
                    placeholder={'flowchart TD\n  A --> B'} value={memory[diagram] || ''}
                    onChange={(e) => edit({ [diagram]: e.target.value })} />
                </label>
                {memory[diagram] && <MermaidDiagram source={memory[diagram]} label={'Flow ' + title} />}
              </div>
            ))}
          </div>
          <details className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <summary className="cursor-pointer font-medium">Diff, commit và kiểm thử</summary>
            <div className="mt-2 space-y-2">
              {([
                ['commit', 'Commit SHA', 64, 1], ['prUrl', 'Liên kết PR', 500, 1],
                ['diffSummary', 'Tóm tắt thay đổi', 1200, 2], ['diff', 'Trích đoạn git diff', 65536, 6],
                ['testCommand', 'Lệnh kiểm thử', 1200, 1],
                ['testLog', 'Nhật ký kiểm thử', 16000, 3],
              ] as const).map(([key, title, limit, rows]) => (
                <label className={label} key={key}>{title}
                  <textarea rows={rows} maxLength={limit} aria-label={title} className={input + ' font-mono'} value={memory.evidence?.[key] ?? ''}
                    onChange={(e) => updateProof(key, e.target.value)} />
                </label>
              ))}
              <label className={label}>Mã thoát kiểm thử
                <input type="number" step={1} className={input} value={memory.evidence?.testExitCode ?? ''}
                  onChange={(e) => edit({ evidence: { ...memory.evidence!, testExitCode: e.target.value === '' ? null : e.target.valueAsNumber } })} />
              </label>
              <TestResult evidence={memory.evidence} />
              <p className="text-xs text-slate-500">Chỉ lưu phần diff liên quan, đã loại bỏ bí mật. Để trống SHA nếu chưa commit.</p>
            </div>
          </details>
          <DeviationEditor items={memory.deviations ?? []} onChange={(deviations) => edit({ deviations })} />
          <label className={label}>Bài học &amp; lưu ý về sau
            <textarea className={input} rows={2} value={memory.lessons} maxLength={16000}
              placeholder="Rủi ro dễ gặp lại, test nên giữ, quy ước cần nhớ…" onChange={(e) => edit({ lessons: e.target.value })} />
          </label>
          <label className={label}>Bàn giao cho phiên sau
            <textarea className={input} rows={2} value={memory.handoff || ''} maxLength={16000}
              placeholder="Việc còn lại, rủi ro, lệnh kiểm tra và tài liệu liên quan…" onChange={(e) => edit({ handoff: e.target.value })} />
          </label>
          {(status === 'failed' || saveError) && (
            <p role="alert" className="text-red-700 dark:text-red-300">
              {saveError ? 'Chưa lưu được. Bản nháp vẫn còn.' : 'Không đọc được ghi chú.'}{' '}
              <button type="button" className="underline" onClick={discardAndLoad}>Bỏ bản nháp và tải lại</button>
            </p>
          )}
          <div className="flex justify-end">
            <button type="button" disabled={status !== 'ready'} onClick={() => void save()}
              className="h-8 rounded-md bg-[#2557D6] px-3.5 text-xs font-medium text-white hover:bg-[#1E46B0] disabled:opacity-60">
              {status === 'saving' ? 'Đang lưu…' : 'Lưu vào Bộ nhớ'}
            </button>
          </div>
        </fieldset>
      )}
    </section>
  );
}
