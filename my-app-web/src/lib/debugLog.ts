export interface ClientTraceEntry {
  ts: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  event: string;
  traceId?: string;
  taskId?: string | null;
  runId?: string | null;
  agentId?: string | null;
  detail?: Record<string, unknown>;
}

const STORAGE_KEY = 'bangviec_debug';
const MAX_BUFFER = 120;
const buffer: ClientTraceEntry[] = [];

function isDebugEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { __BANGVIEC_DEBUG__?: boolean };
  if (win.__BANGVIEC_DEBUG__ === true) return true;
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function createClientTraceId(): string {
  return `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function traceClient(
  event: string,
  meta: Omit<ClientTraceEntry, 'ts' | 'level' | 'event'> = {},
  level: ClientTraceEntry['level'] = 'info'
): void {
  const entry: ClientTraceEntry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...meta,
  };
  buffer.unshift(entry);
  if (buffer.length > MAX_BUFFER) buffer.length = MAX_BUFFER;

  if (!isDebugEnabled() && level !== 'error') return;

  const tags = [
    '[BảngViệc]',
    entry.traceId ? `[${entry.traceId}]` : '',
    entry.taskId ? `[task:${entry.taskId}]` : '',
    entry.runId ? `[run:${entry.runId}]` : '',
    entry.agentId ? `[agent:${entry.agentId}]` : '',
    event,
  ]
    .filter(Boolean)
    .join(' ');

  if (level === 'error') {
    console.error(tags, entry.detail ?? '');
  } else if (level === 'warn') {
    console.warn(tags, entry.detail ?? '');
  } else {
    console.log(tags, entry.detail ?? '');
  }
}

if (typeof window !== 'undefined') {
  const win = window as unknown as Record<string, unknown>;
  if (!win.__bvDebug) {
    win.__bvDebug = {
      enable() {
        try {
          localStorage.setItem(STORAGE_KEY, '1');
        } catch {
          // ignore
        }
        win.__BANGVIEC_DEBUG__ = true;
        console.log('[BảngViệc] Đã bật debug trace log.');
      },
      disable() {
        try {
          localStorage.removeItem(STORAGE_KEY);
        } catch {
          // ignore
        }
        win.__BANGVIEC_DEBUG__ = false;
        console.log('[BảngViệc] Đã tắt debug trace log.');
      },
      recent(limit = 30) {
        return buffer.slice(0, limit);
      },
      clear() {
        buffer.length = 0;
      },
    };
  }
}
