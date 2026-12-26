import type { APIRoute } from 'astro';
import {
  answerDecision,
  isAuthorized,
  reportDecisionQuestion,
  unauthorizedResponse,
} from '@/server/queueStore';
import { withApiTrace } from '@/server/logger';

export const POST: APIRoute = withApiTrace('queue.decision', async ({ request }) => {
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

    if (typeof body?.answer === 'string' && body.answer.trim()) {
      const task = answerDecision({
        cardId,
        answer: body.answer,
        resumeToReady: Boolean(body?.resumeToReady),
      });
      return new Response(JSON.stringify({ ok: true, task }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const question = typeof body?.question === 'string' ? body.question.trim() : '';
    const agentId = typeof body?.agentId === 'string' ? body.agentId.trim() : 'agent';
    if (!question) {
      return new Response(JSON.stringify({ error: 'Thiếu question hoặc answer' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const event = reportDecisionQuestion({
      cardId,
      agentId,
      runId: typeof body?.runId === 'string' ? body.runId : null,
      question,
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
