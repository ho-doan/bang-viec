import { useEffect, useRef, useState } from 'react';

type Status = 'pending' | 'executing' | 'succeeded' | 'rejected' | 'unknown';

interface WorkflowAction {
  id: string;
  runId: string;
  server: string;
  tool: string;
  title: string;
  arguments: Record<string, unknown>;
  status: Status;
  receiptUrl?: string;
}

const statuses: Record<Status, string> = {
  pending: 'Chờ duyệt',
  executing: 'Đang thực hiện',
  succeeded: 'MCP đã xác nhận',
  rejected: 'Đã từ chối',
  unknown: 'Chưa xác nhận kết quả',
};

export function CardWorkflowActions({ cardId, runId, canApprove }: { cardId: string; runId?: string | null; canApprove: boolean }) {
  const [actions, setActions] = useState<WorkflowAction[]>([]);
  const [deciding, setDeciding] = useState<string>();
  const [error, setError] = useState('');
  const busy = useRef(false);
  useEffect(() => {
    if (!runId) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ cardId });
    const refresh = async () => {
      try {
        const response = await fetch(`/api/workflow-actions?${query}`, { signal: controller.signal });
        if (!response.ok) return;
        const { actions: current } = await response.json() as { actions: WorkflowAction[] };
        if (!busy.current) setActions(current.filter((action) => action.runId === runId));
      } catch { /* Keep the last available receipt while the server reconnects. */ }
    };
    void refresh();
    const timer = window.setInterval(refresh, 2500);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [cardId, runId]);

  const decide = async (id: string, decision: 'approve' | 'reject') => {
    if (busy.current) return;
    busy.current = true;
    setDeciding(id);
    setError('');
    try {
      const response = await fetch(`/api/workflow-actions/${encodeURIComponent(id)}/decision`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Không xác nhận được thao tác.');
      setActions((list) => list.map((item) => item.id === id ? result.action : item));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không xác nhận được thao tác.');
    } finally {
      busy.current = false;
      setDeciding(undefined);
    }
  };

  if (!actions.length) return null;
  return (
    <section className="space-y-2" aria-label="Thao tác từ xa">
      <h3 className="text-sm font-semibold">Thao tác từ xa</h3>
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      {actions.map((action) => (
        <article key={action.id} className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="min-w-0">
              <p className="break-words text-sm font-medium">{action.title}</p>
              <p className="break-all font-mono text-xs text-slate-500">{action.server}.{action.tool}</p>
            </div>
            <span className="text-xs text-slate-600 dark:text-slate-300" role="status">{statuses[action.status]}</span>
          </div>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-slate-50 p-2 text-xs dark:bg-slate-900" aria-label="Đích và nội dung gửi">
            {JSON.stringify(action.arguments, null, 2)}
          </pre>
          {action.status === 'pending' && <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!canApprove || !!deciding} onClick={() => void decide(action.id, 'approve')}
              className="rounded bg-[#2557D6] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40">Duyệt và chạy</button>
            <button type="button" disabled={!!deciding} onClick={() => void decide(action.id, 'reject')}
              className="rounded border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700">Từ chối</button>
          </div>}
          {action.status === 'unknown' && <p className="text-xs text-amber-700 dark:text-amber-300">Kiểm tra trực tiếp ở dịch vụ đích trước khi tạo thao tác khác.</p>}
          {action.status === 'succeeded' && action.receiptUrl?.startsWith('https://') &&
            <a className="text-xs text-[#2557D6] underline" href={action.receiptUrl} target="_blank" rel="noreferrer">Mở kết quả tại dịch vụ đích</a>}
        </article>
      ))}
    </section>
  );
}
