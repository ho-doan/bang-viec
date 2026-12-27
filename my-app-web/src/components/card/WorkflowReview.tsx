import type { Card } from '@/types/kanban';
import { useAppSelector } from '@/store/hooks';
import { inspectWorkflow } from '@/lib/workflowReview';

export function WorkflowReview({ card }: { card: Card }) {
  const boardId = useAppSelector((s) => s.workspace.activeBoardId);
  const task = useAppSelector((s) => s.agents.bridgeTasks?.find((t) => t.cardId === card.id));
  const connected = useAppSelector((s) => s.agents.bridgeConnected);
  const checkedAt = useAppSelector((s) => s.agents.lastSyncAt);
  const memory = useAppSelector((s) => s.memory.records.find((m) => m.taskId === card.id)) ?? card.memory;
  if (card.completed || !['assigned', 'running', 'review'].includes(card.agentStatus ?? '')) return null;
  const { warnings, next } = inspectWorkflow(card, boardId, task, connected);
  const unresolved = memory?.deviations?.filter((d) => !d.verification?.trim()) ?? [];
  if (!warnings.length && !next && !unresolved.length) return null;
  return (
    <div className="space-y-1 text-xs leading-relaxed [overflow-wrap:anywhere]">
      {next && <p className="text-slate-700 dark:text-slate-300">
        <strong>{next.status === 'running' ? 'Đang làm' : 'Bước tiếp theo'}</strong> · {next.title}
        {connected && checkedAt && <span className="ml-2 text-[11px] text-slate-500">
          Đối chiếu lúc {new Date(checkedAt).toLocaleTimeString('vi-VN')}
        </span>}
      </p>}
      {unresolved.length > 0 && (
        <details className="rounded-md bg-amber-50 px-2.5 py-2 text-amber-900 dark:bg-amber-950/20 dark:text-amber-300">
          <summary className="cursor-pointer">Bộ nhớ · {unresolved.length} sai lệch cần kiểm tra lại</summary>
          {unresolved.map((item) => (
            <div className="mt-1" key={item.id}><p>{item.observed}</p>
              {item.prevention && <p className="font-medium">{item.prevention}</p>}
            </div>
          ))}
        </details>
      )}
      {warnings.length > 0 && (
        <details className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-300">
          <summary className="cursor-pointer">{warnings[0]} {warnings.length > 1 && <strong>+{warnings.length - 1}</strong>}</summary>
          <ul className="mt-1 list-disc space-y-1 pl-4">{warnings.slice(1).map((w) => <li key={w}>{w}</li>)}</ul>
          <p className="mt-1">Đối chiếu với bằng chứng và ghi sai lệch trong Bộ nhớ trước khi duyệt.</p>
        </details>
      )}
    </div>
  );
}
