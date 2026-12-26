import type { APIRoute } from 'astro';
import { completeTask, isAuthorized, unauthorizedResponse } from '@/server/queueStore';
import { upsertMemory } from '@/server/memoryStore';
import { withApiTrace } from '@/server/logger';

export const POST: APIRoute = withApiTrace('queue.complete', async ({ request }) => {
  if (!isAuthorized(request)) return unauthorizedResponse();
  try {
    const body = await request.json();
    const cardId = typeof body?.cardId === 'string' ? body.cardId.trim() : '';
    const agentId = typeof body?.agentId === 'string' ? body.agentId.trim() : '';
    const outcome = body?.outcome === 'failed' ? 'failed' : 'done';
    if (!cardId || !agentId) {
      return new Response(JSON.stringify({ error: 'Thiếu cardId hoặc agentId' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const task = completeTask({
      cardId,
      agentId,
      runId: typeof body?.runId === 'string' ? body.runId : null,
      outcome,
      summary: typeof body?.summary === 'string' ? body.summary : undefined,
      branch: typeof body?.branch === 'string' ? body.branch : null,
      exitCode: typeof body?.exitCode === 'number' ? body.exitCode : null,
      evidence:
        body?.evidence && typeof body.evidence === 'object' ? body.evidence : undefined,
    });
    if (!task) {
      return new Response(JSON.stringify({ error: 'Không tìm thấy tác vụ' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    let savedMemory = null;
    if (body?.memory && typeof body.memory === 'object' && task.status === 'review') {
      const m = body.memory as Record<string, unknown>;
      savedMemory = upsertMemory({
        taskId: task.taskId,
        runId: task.runId,
        ticketKey: task.ticketKey,
        title: task.title,
        repoUrl: task.repoUrl ?? null,
        taskBranch: task.taskBranch ?? task.branch ?? null,
        labels: task.labels,
        agentId,
        approach: typeof m.approach === 'string' ? m.approach : task.summary || '',
        decisionCriteria:
          typeof m.decisionCriteria === 'string'
            ? m.decisionCriteria
            : task.acceptanceCriteria || '',
        flowBefore: typeof m.flowBefore === 'string' ? m.flowBefore : '',
        flowAfter: typeof m.flowAfter === 'string' ? m.flowAfter : '',
        lessons: typeof m.lessons === 'string' ? m.lessons : '',
        evidence: task.evidence,
      });
    }
    return new Response(JSON.stringify({ task, memory: savedMemory, requeued: true }), {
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
