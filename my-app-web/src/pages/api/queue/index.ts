import type { APIRoute } from 'astro';
import { getSnapshot, isAuthorized, unauthorizedResponse } from '@/server/queueStore';
import { withApiTrace } from '@/server/logger';

export const GET: APIRoute = withApiTrace('queue.snapshot', async ({ request, url }) => {
  if (!isAuthorized(request)) return unauthorizedResponse();
  const since = Number(url.searchParams.get('since') || '0');
  const snapshot = getSnapshot(Number.isFinite(since) ? since : 0);
  return new Response(JSON.stringify(snapshot), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
