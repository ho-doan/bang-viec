import type { APIRoute } from 'astro';
import {
  isAuthorized,
  isStopRequested,
  requestStopTask,
  unauthorizedResponse,
} from '@/server/queueStore';
import { withApiTrace } from '@/server/logger';

export const GET: APIRoute = withApiTrace('queue.stop.poll', async ({ request, url }) => {
  if (!isAuthorized(request)) return unauthorizedResponse();
  const cardId = (url.searchParams.get('cardId') || '').trim();
  if (!cardId) {
    return new Response(JSON.stringify({ error: 'Thiếu cardId' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return new Response(JSON.stringify({ stop: isStopRequested(cardId) }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});

export const POST: APIRoute = withApiTrace('queue.stop.request', async ({ request }) => {
  if (!isAuthorized(request)) return unauthorizedResponse();
  try {
    const body = await request.json();
    const cardId = typeof body?.cardId === 'string' ? body.cardId.trim() : '';
    if (!cardId) {
      return new Response(JSON.stringify({ error: 'Thiếu cardId' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const task = requestStopTask({
      cardId,
      agentId: typeof body?.agentId === 'string' ? body.agentId : undefined,
      reason: typeof body?.reason === 'string' ? body.reason : undefined,
    });
    return new Response(JSON.stringify({ ok: true, stopped: true, task }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Dữ liệu JSON không hợp lệ' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
