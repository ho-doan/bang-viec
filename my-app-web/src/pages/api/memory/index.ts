import type { APIRoute } from 'astro';
import { isAuthorized, unauthorizedResponse } from '@/server/queueStore';
import { listMemories, upsertMemory } from '@/server/memoryStore';
import { withApiTrace } from '@/server/logger';

export const GET: APIRoute = withApiTrace('memory.list', async ({ request, url }) => {
  if (!isAuthorized(request)) return unauthorizedResponse();
  const memories = listMemories({
    q: url.searchParams.get('q') || undefined,
    repo: url.searchParams.get('repo') || undefined,
    label: url.searchParams.get('label') || undefined,
    limit: Number(url.searchParams.get('limit') || '50'),
  });
  return new Response(JSON.stringify({ memories }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});

export const POST: APIRoute = withApiTrace('memory.upsert', async ({ request }) => {
  if (!isAuthorized(request)) return unauthorizedResponse();
  try {
    const body = await request.json();
    const taskId = typeof body?.taskId === 'string' ? body.taskId.trim() : '';
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    if (!taskId || !title) {
      return new Response(JSON.stringify({ error: 'Thiếu taskId hoặc title.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const memory = upsertMemory({
      id: typeof body?.id === 'string' ? body.id : undefined,
      taskId,
      runId: typeof body?.runId === 'string' ? body.runId : null,
      ticketKey: typeof body?.ticketKey === 'string' ? body.ticketKey : null,
      title,
      repoUrl: typeof body?.repoUrl === 'string' ? body.repoUrl : null,
      taskBranch: typeof body?.taskBranch === 'string' ? body.taskBranch : null,
      labels: Array.isArray(body?.labels) ? body.labels.map(String) : undefined,
      agentId: typeof body?.agentId === 'string' ? body.agentId : null,
      approach: typeof body?.approach === 'string' ? body.approach : undefined,
      decisionCriteria:
        typeof body?.decisionCriteria === 'string' ? body.decisionCriteria : undefined,
      flowBefore: typeof body?.flowBefore === 'string' ? body.flowBefore : undefined,
      flowAfter: typeof body?.flowAfter === 'string' ? body.flowAfter : undefined,
      lessons: typeof body?.lessons === 'string' ? body.lessons : undefined,
      evidence:
        body?.evidence && typeof body.evidence === 'object' ? body.evidence : undefined,
      revisionCount:
        typeof body?.revisionCount === 'number' ? body.revisionCount : undefined,
      approvedAt: typeof body?.approvedAt === 'string' ? body.approvedAt : undefined,
    });
    return new Response(JSON.stringify({ ok: true, memory }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Dữ liệu JSON không hợp lệ.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
