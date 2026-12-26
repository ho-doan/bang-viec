import type { APIRoute } from 'astro';
import {
  isAuthorized,
  syncReadyTasksFromClient,
  unauthorizedResponse,
} from '@/server/queueStore';
import { withApiTrace } from '@/server/logger';

export const POST: APIRoute = withApiTrace('queue.sync', async ({ request }) => {
  if (!isAuthorized(request)) return unauthorizedResponse();
  try {
    const body = await request.json();
    const tasks = Array.isArray(body?.tasks) ? body.tasks : [];
    const agentIds = Array.isArray(body?.agentIds) ? body.agentIds : undefined;
    const since = Number(body?.sinceRevision || 0);
    const snapshot = syncReadyTasksFromClient(
      tasks,
      agentIds,
      Number.isFinite(since) ? since : 0
    );
    return new Response(JSON.stringify(snapshot), {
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
