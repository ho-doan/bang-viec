import type { APIRoute } from 'astro';
import {
  isAuthorized,
  reportStepUpdate,
  unauthorizedResponse,
} from '@/server/queueStore';
import { withApiTrace } from '@/server/logger';

export const POST: APIRoute = withApiTrace('queue.step', async ({ request }) => {
  if (!isAuthorized(request)) return unauthorizedResponse();
  try {
    const body = await request.json();
    const cardId = typeof body?.cardId === 'string' ? body.cardId.trim() : '';
    const agentId = typeof body?.agentId === 'string' ? body.agentId.trim() : '';
    const stepId = typeof body?.stepId === 'string' ? body.stepId.trim() : undefined;
    const stepIndex =
      typeof body?.stepIndex === 'number' && Number.isFinite(body.stepIndex)
        ? body.stepIndex
        : undefined;
    const status = body?.status;
    const note = typeof body?.note === 'string' ? body.note : undefined;
    const evidence = typeof body?.evidence === 'string' ? body.evidence : undefined;
    const runId = typeof body?.runId === 'string' ? body.runId : null;

    if (!cardId || !agentId || (!stepId && stepIndex === undefined)) {
      return new Response(
        JSON.stringify({
          error: 'Thiếu cardId, agentId hoặc stepId/stepIndex.',
        }),
        {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    const allowed = new Set(['pending', 'running', 'done', 'skipped', 'failed']);
    const normalizedStatus = allowed.has(status) ? status : 'done';

    const event = reportStepUpdate({
      cardId,
      agentId,
      runId,
      stepId,
      stepIndex,
      status: normalizedStatus,
      note,
      evidence,
    });

    return new Response(JSON.stringify({ ok: true, event }), {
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
