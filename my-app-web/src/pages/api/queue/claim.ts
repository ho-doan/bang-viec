import type { APIRoute } from 'astro';
import { claimNextTask, isAuthorized, unauthorizedResponse } from '@/server/queueStore';
import { withApiTrace } from '@/server/logger';

export const POST: APIRoute = withApiTrace('queue.claim', async ({ request }) => {
  if (!isAuthorized(request)) return unauthorizedResponse();
  try {
    const body = await request.json();
    const agentId = typeof body?.agentId === 'string' ? body.agentId.trim() : '';
    if (!agentId) {
      return new Response(JSON.stringify({ error: 'Thiếu agentId' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const preferredLabels = Array.isArray(body?.preferredLabels)
      ? body.preferredLabels.map(String)
      : [];
    const preferredComplexities = Array.isArray(body?.preferredComplexities)
      ? body.preferredComplexities.map(String)
      : [];
    const task = claimNextTask(agentId, preferredLabels, preferredComplexities);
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
