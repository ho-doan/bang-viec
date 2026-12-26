const resources = ['all', 'agents', 'memory', 'queue', 'research', 'workflows', 'workspace'] as const;
type Resource = (typeof resources)[number];
type Listener = (resource: Resource) => void;

const listeners = new Set<Listener>();
let socket: WebSocket | undefined;
let retry: number | undefined;
let retryDelay = 1000;

function connect() {
  if (socket || retry !== undefined || listeners.size === 0) return;
  const url = new URL('/api/events', window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const connection = new WebSocket(url);
  socket = connection;

  connection.addEventListener('open', () => { retryDelay = 1000; });
  connection.addEventListener('message', ({ data }) => {
    if (socket !== connection || typeof data !== 'string') return;
    let resource: Resource;
    try {
      resource = JSON.parse(data)?.resource;
    } catch {
      return;
    }
    if (resources.includes(resource)) {
      for (const listener of listeners) listener(resource);
    }
  });
  connection.addEventListener('close', () => {
    if (socket !== connection) return;
    socket = undefined;
    if (listeners.size === 0) return;
    retry = window.setTimeout(() => {
      retry = undefined;
      connect();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 15000);
  });
}

export function subscribeRealtime(listener: Listener) {
  listeners.add(listener);
  connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.clearTimeout(retry);
    retry = undefined;
    retryDelay = 1000;
    const connection = socket;
    socket = undefined;
    connection?.close();
  };
}
