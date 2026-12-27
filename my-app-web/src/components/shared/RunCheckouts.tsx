import { useEffect, useState } from 'react';

interface Checkout {
  runId: string;
  path: string;
  branch: string;
  startCommit: string;
}

export function checkoutFromHandoff(runId: string | null | undefined, handoff?: string) {
  if (!runId || !handoff) return undefined;
  const match = /(?:^|\. )Bản sao (\/[^\r\n]+)\r?\nNhánh ([^\r\n]+) · Gốc [a-f0-9]{40,64} · Bắt đầu ([a-f0-9]{40,64})(?:\r?\n|$)/m.exec(handoff);
  if (!match) return undefined;
  const [, path, branch, startCommit] = match;
  return { runId, path, branch, startCommit };
}

export function RunCheckouts({
  cardId, runId, onlyRun = false, waiting = false, fallback = [],
}: {
  cardId: string;
  runId: string;
  onlyRun?: boolean;
  waiting?: boolean;
  fallback?: Checkout[];
}) {
  const [checkouts, setCheckouts] = useState<Checkout[]>([]);
  const [copied, setCopied] = useState('');
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    setCheckouts([]);
    setCopied('');
    setUnavailable(false);
    const params = new URLSearchParams({ cardId, ...(onlyRun ? { runId } : {}) });
    const load = async () => {
      let found = false;
      try {
        const response = await fetch('/api/queue/checkouts?' + params, {
          cache: 'no-store', signal: controller.signal,
        });
        if (!response.ok) throw new Error('Checkout lookup failed');
        const data = await response.json() as { checkouts: Checkout[] };
        if (controller.signal.aborted) return;
        found = data.checkouts.some((checkout) => checkout.runId === runId);
        setCheckouts(data.checkouts);
        setUnavailable(false);
      } catch {
        if (!controller.signal.aborted) setUnavailable(true);
      }
      if (!controller.signal.aborted && waiting && !found) timer = window.setTimeout(load, 3000);
    };
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [cardId, runId, onlyRun, waiting]);

  const entries = [...new Map([...fallback, ...checkouts].map((item) => [item.runId, item])).values()]
    .sort((left, right) => Number(right.runId === runId) - Number(left.runId === runId));
  if (!entries.length && !waiting && !unavailable) return null;
  return (
    <section className="space-y-2 rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
      <h4 className="font-semibold">Bản sao Git</h4>
      {unavailable && !entries.length && <p>Chưa đọc được vị trí bản sao.</p>}
      {waiting && !unavailable && !entries.some((item) => item.runId === runId) && (
        <p>Đang chờ tạo bản sao cho lượt này.</p>
      )}
      {entries.map((item) => (
        <div key={item.runId} className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">{item.runId === runId ? 'Lượt này' : 'Lượt trước'}</span>
            <code className="break-all">{item.runId}</code>
            <button type="button" className="font-medium underline" onClick={async () => {
              try {
                await navigator.clipboard.writeText(item.path);
                setCopied(item.runId);
              } catch {
                setCopied('unavailable');
              }
            }}>Chép đường dẫn bản sao</button>
          </div>
          <code className="block break-all">{item.path}</code>
          <p className="break-all">{item.branch} · Bắt đầu tại <code>{item.startCommit.slice(0, 12)}</code></p>
          {copied === item.runId && <p role="status">Đã chép đường dẫn.</p>}
          {copied === 'unavailable' && <p role="status">Hãy chọn và sao chép đường dẫn ở trên.</p>}
        </div>
      ))}
    </section>
  );
}
