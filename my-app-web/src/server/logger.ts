import type { APIRoute } from 'astro';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_RE = /token|authorization|secret|password|apikey|api_key/i;

function getMinLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL || 'info').trim().toLowerCase();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') {
    return raw;
  }
  return 'info';
}

export function createTraceId(): string {
  return `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function extractTraceId(request: Request): string {
  const incoming = (request.headers.get('x-trace-id') || '').trim();
  if (incoming && /^[a-zA-Z0-9._:-]{4,80}$/.test(incoming)) {
    return incoming;
  }
  return createTraceId();
}

function sanitizeMeta(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (SENSITIVE_KEY_RE.test(key)) {
      out[key] = '[REDACTED]';
      continue;
    }
    if (typeof value === 'string' && value.length > 400) {
      out[key] = `${value.slice(0, 400)}…`;
      continue;
    }
    out[key] = value;
  }
  return out;
}

export function logTrace(
  level: LogLevel,
  event: string,
  meta: Record<string, unknown> = {}
): void {
  if (LEVEL_RANK[level] < LEVEL_RANK[getMinLevel()]) return;

  const entry = {
    ts: new Date().toISOString(),
    level,
    scope: 'bangviec',
    event,
    ...sanitizeMeta(meta),
  };

  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function withTraceHeader(response: Response, traceId: string): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Trace-Id', traceId);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function withApiTrace(routeName: string, handler: APIRoute): APIRoute {
  return async (context) => {
    const startedAt = Date.now();
    const traceId = extractTraceId(context.request);
    const method = context.request.method;
    const path = context.url.pathname;

    logTrace('debug', 'api.start', { route: routeName, method, path, traceId });

    try {
      const res = await handler(context);
      const durationMs = Date.now() - startedAt;
      const level: LogLevel =
        res.status >= 500 ? 'error' : res.status >= 400 ? 'warn' : 'info';

      logTrace(level, 'api.end', {
        route: routeName,
        method,
        path,
        status: res.status,
        durationMs,
        traceId,
      });

      return withTraceHeader(res, traceId);
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      logTrace('error', 'api.error', {
        route: routeName,
        method,
        path,
        durationMs,
        traceId,
        error: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      });

      return new Response(
        JSON.stringify({
          error: 'Lỗi máy chủ nội bộ.',
          traceId,
        }),
        {
          status: 500,
          headers: {
            'Content-Type': 'application/json',
            'X-Trace-Id': traceId,
          },
        }
      );
    }
  };
}
