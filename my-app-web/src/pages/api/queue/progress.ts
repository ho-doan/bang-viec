import type { APIRoute } from 'astro';
import { isAuthorized, reportProgress, unauthorizedResponse } from '@/server/queueStore';
import { withApiTrace } from '@/server/logger';

export const POST: APIRoute = withApiTrace('queue.progress', async ({ request }) => {
  if (!isAuthorized(request)) return unauthorizedResponse();
  try {
    const body = await request.json();
    const cardId = typeof body?.cardId === 'string' ? body.cardId.trim() : '';
    const agentId = typeof body?.agentId === 'string' ? body.agentId.trim() : '';
    const message = typeof body?.message === 'string' ? body.message : '';
    if (!cardId || !agentId || !message.trim()) {
      return new Response(JSON.stringify({ error: 'Thiếu cardId, agentId hoặc message' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const task = reportProgress({
      cardId,
      agentId,
      runId: typeof body?.runId === 'string' ? body.runId : null,
      message,
    });
    if (!task) {
      return new Response(JSON.stringify({ error: 'Không tìm thấy tác vụ đang chạy cho agent này' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ task }), {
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
