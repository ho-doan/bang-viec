import { useState } from 'react';
import { checkoutFromHandoff, RunCheckouts } from '@/components/shared/RunCheckouts';
import type { TaskEvidence, TaskMemory } from '@/types/kanban';
import { WORKFLOW_STEP_STATUS_META } from '@/types/kanban';
import { deviationLabels, downloadMemoryMarkdown, readTaskMemory } from '@/lib/memory';
import { MermaidDiagram } from './MermaidDiagram';

const caption = 'text-[11.5px] font-semibold text-slate-500 dark:text-slate-400';
const panel = 'min-w-0 rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2';
const code = 'mt-2 max-h-72 overflow-auto rounded-md bg-slate-100 dark:bg-slate-900 p-3 text-xs whitespace-pre-wrap break-words';

export function TestResult({ evidence }: { evidence?: TaskEvidence }) {
  if (!evidence) return null;
  const { testCommand, testExitCode, testedCommit, testRecordedAt, testStale } = evidence;
  return (
    <>
      {testStale && <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
        Kết quả kiểm thử đã cũ. Kiểm tra lại thay đổi hiện tại và ghi log mới.
      </p>}
      {(testCommand || testExitCode != null) && (
        <p className="font-mono text-xs [overflow-wrap:anywhere]">
          {testCommand}
          {testExitCode != null && <strong className={testExitCode === 0 ? '' : 'text-red-700 dark:text-red-300'}> · exit {testExitCode}</strong>}
        </p>
      )}
      {(testedCommit || testRecordedAt) && <p className={caption}>
        {[testedCommit && 'Đã ghi cho ' + testedCommit, testRecordedAt].filter(Boolean).join(' · ')}
      </p>}
    </>
  );
}

export function StepHistory({ steps }: { steps: TaskMemory['workflowSteps'] }) {
  if (!steps?.length) return null;
  return (
    <details className={panel}>
      <summary className="cursor-pointer text-[12.5px] font-medium">
        Các bước thực hiện ({steps.length}) · {steps.filter((s) => s.status === 'done').length} hoàn tất
      </summary>
      <ol className="divide-y divide-slate-200 dark:divide-slate-800">
        {steps.map((s, i) => (
          <li key={s.id} className="py-2 space-y-1 text-xs">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <strong>{i + 1}. {s.title}</strong>
              <span>{WORKFLOW_STEP_STATUS_META[s.status]?.label ?? s.status}</span>
            </div>
            <div className={caption}>{[s.tool, s.updatedBy, s.updatedAt, s.runId].filter(Boolean).join(' · ')}</div>
            {s.doneGate && <p>Điều kiện · {s.doneGate}</p>}
            {s.note && <p>{s.note}</p>}
            {s.evidence && <p className="font-mono whitespace-pre-wrap">{s.evidence}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function MemoryDetails({ memory }: { memory: TaskMemory }) {
  const ev = memory.evidence;
  const checkout = checkoutFromHandoff(memory.runId, memory.handoff);
  const unresolved = memory.deviations?.filter((d) => !d.verification?.trim()).length ?? 0;
  return (
    <div className="space-y-3 min-w-0 text-[13px] text-slate-800 dark:text-slate-200 [overflow-wrap:anywhere]">
      {(memory.runStatus || memory.approvedAt) && (
        <p className={caption}>{[memory.runStatus, memory.approvedAt && 'Đã duyệt ' + memory.approvedAt].filter(Boolean).join(' · ')}</p>
      )}
      {memory.resultSummary && memory.resultSummary !== memory.workSummary &&
        <p className={caption}>Kết quả lượt chạy · {memory.resultSummary}</p>}
      {memory.runId && <RunCheckouts cardId={memory.taskId} runId={memory.runId} onlyRun
        fallback={checkout ? [checkout] : []} />}
      {memory.workSummary && <p className="whitespace-pre-line leading-relaxed">{memory.workSummary}</p>}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div><div className={caption}>Cách thực hiện</div>
          <p className="mt-1 whitespace-pre-line leading-relaxed">{memory.approach || '—'}</p>
        </div>
        <div><div className={caption}>Điều kiện / lý do sửa</div>
          <p className="mt-1 whitespace-pre-line leading-relaxed">{memory.decisionCriteria || '—'}</p>
        </div>
      </div>
      <StepHistory steps={memory.workflowSteps} />
      {(memory.deviations?.length ?? 0) > 0 && (
        <details className={panel} open={unresolved > 0}>
          <summary className="cursor-pointer font-semibold">
            Sai lệch và phòng ngừa · {unresolved} chưa xác minh
          </summary>
          {memory.deviations?.map((d) => (
            <div key={d.id} className="space-y-1 border-t border-slate-200 pt-2 dark:border-slate-800 text-xs">
              <div className="flex flex-wrap gap-1.5 items-baseline">
                <strong>{deviationLabels[d.kind]}</strong>
                <span className={caption}>{[d.agentId, d.runId, d.recordedAt].filter(Boolean).join(' · ')}</span>
              </div>
              {d.expected && <p>Dự kiến · {d.expected}</p>}
              <p className="whitespace-pre-wrap">Thực tế · {d.observed}</p>
              {d.evidence && <p>Bằng chứng · {d.evidence}</p>}
              {d.cause && <p>Nguyên nhân · {d.cause}</p>}
              {d.correction && <p>Khắc phục · {d.correction}</p>}
              {d.prevention && <p>Phòng ngừa · {d.prevention}</p>}
              {d.verification?.trim()
                ? <p className="text-emerald-700 dark:text-emerald-400">Đã kiểm tra · {[d.verification, d.verifiedRunId, d.verifiedAt].filter(Boolean).join(' · ')}</p>
                : <p className="text-amber-700 dark:text-amber-400">Chưa có kết quả kiểm tra lại</p>}
            </div>
          ))}
        </details>
      )}
      {(memory.flowBefore || memory.flowAfter || memory.mermaidBefore || memory.mermaidAfter) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {([
            ['Flow trước khi sửa', memory.flowBefore, memory.mermaidBefore],
            ['Flow sau khi sửa', memory.flowAfter, memory.mermaidAfter],
          ] as const).map(([title, explanation, source], i) => (
            <div key={title} className={panel + (i ? ' bg-emerald-50/50 dark:bg-emerald-950/20' : ' bg-slate-50 dark:bg-slate-900/60')}>
              <div className={caption}>{title}</div>
              {source && <MermaidDiagram source={source} label={title} />}
              <p className="whitespace-pre-line leading-relaxed">{explanation || 'Chưa có giải thích.'}</p>
            </div>
          ))}
        </div>
      )}
      {memory.lessons && <div className="whitespace-pre-line rounded-lg bg-amber-50 dark:bg-amber-950/20 p-3"><strong>Bài học</strong> · {memory.lessons}</div>}
      {memory.handoff && <div className={panel}><strong>Bàn giao cho phiên sau</strong><p className="whitespace-pre-wrap">{memory.handoff}</p></div>}
      {ev && Object.values(ev).some(Boolean) && (
        <div className={panel}>
          <div className="flex flex-wrap gap-x-4 gap-y-1 items-center">
            <strong>Bằng chứng</strong>
            {ev.commit && <code>Commit · {ev.commit}</code>}
            {ev.prUrl && /^https?:\/\//i.test(ev.prUrl) && (
              <a href={ev.prUrl} target="_blank" rel="noreferrer" className="text-[#2557D6] dark:text-blue-400 hover:underline">Mở PR</a>
            )}
          </div>
          {ev.diffSummary && <p>{ev.diffSummary}</p>}
          {ev.diff && <details><summary className="cursor-pointer">Xem diff</summary><pre className={code}>{ev.diff}</pre></details>}
          <TestResult evidence={ev} />
          {ev.testLog && <details><summary className="cursor-pointer">Nhật ký kiểm thử</summary><pre className={code}>{ev.testLog}</pre></details>}
        </div>
      )}
    </div>
  );
}

function PastRun({ memory }: { memory: TaskMemory }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="mt-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3"
      onToggle={(event) => {
        if (event.target === event.currentTarget) setExpanded(event.currentTarget.open);
      }}>
      <summary className="cursor-pointer break-all">
        {[memory.runId || 'Chưa gắn lượt', memory.agentId, memory.updatedAt].filter(Boolean).join(' · ')}
      </summary>
      {expanded && (
        <>
          <button type="button" className="py-2 text-blue-600" onClick={() => downloadMemoryMarkdown(memory)}>Tải Markdown lượt này</button>
          <MemoryDetails memory={memory} />
        </>
      )}
    </details>
  );
}

export function RunHistory({ memory }: { memory: TaskMemory }) {
  const [past, setPast] = useState<TaskMemory[]>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true);
    setError(false);
    try {
      const all = await readTaskMemory(memory.taskId, true);
      setPast(all.filter((other) => other.runId !== memory.runId));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };
  return (
    <details className="text-xs text-slate-600 dark:text-slate-300" onToggle={(e) => {
      // React also dispatches toggle for nested details that open on mount.
      if (e.target === e.currentTarget && e.currentTarget.open) void load();
    }}>
      <summary className="cursor-pointer font-medium">Lịch sử lượt chạy</summary>
      {loading ? <p className="py-2">Đang tải…</p> : error ? <p role="alert">Không đọc được lịch sử. Đóng và mở lại để thử lại.</p> :
        past?.length === 0 ? <p className="py-2">Chưa có lượt trước.</p> : past?.map((old) => (
          <PastRun key={old.runId || old.updatedAt} memory={old} />
        ))}
    </details>
  );
}
