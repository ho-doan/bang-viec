import type { APIRoute } from 'astro';
import {
  ingestTasksFromAgent,
  isAuthorized,
  unauthorizedResponse,
} from '@/server/queueStore';
import { withApiTrace } from '@/server/logger';

export const POST: APIRoute = withApiTrace('queue.ingest', async ({ request }) => {
  if (!isAuthorized(request)) return unauthorizedResponse();
  try {
    const body = await request.json();

    let rawItems: unknown[] = [];
    let sourceAgent = 'ai-agent';
    let targetRole: 'backlog' | 'ready' = 'backlog';

    if (Array.isArray(body)) {
      rawItems = body;
    } else if (body && typeof body === 'object') {
      if (typeof body.sourceAgent === 'string') sourceAgent = body.sourceAgent;
      else if (typeof body.agentId === 'string') sourceAgent = body.agentId;
      else if (typeof body.source === 'string') sourceAgent = body.source;

      if (body.targetRole === 'ready' || body.status === 'ready') {
        targetRole = 'ready';
      }

      if (Array.isArray(body.tasks)) {
        rawItems = body.tasks;
      } else if (Array.isArray(body.issues)) {
        rawItems = body.issues;
      } else if (body.title || body.summary) {
        rawItems = [body];
      }
    }

    if (rawItems.length === 0) {
      return new Response(
        JSON.stringify({
          error:
            'Không tìm thấy task hợp lệ. Gửi { sourceAgent, tasks: [{ title, ticketKey?, description?, labels?, priority?, targetRole? }] }.',
        }),
        {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    const result = ingestTasksFromAgent(rawItems, sourceAgent, targetRole);
    if (result.ingested.length === 0) {
      return new Response(
        JSON.stringify({ error: 'Mỗi task cần có trường title không rỗng.' }),
        {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    return new Response(
      JSON.stringify({
        ok: true,
        count: result.ingested.length,
        revision: result.revision,
        ingested: result.ingested,
      }),
      {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  } catch {
    return new Response(JSON.stringify({ error: 'Dữ liệu JSON không hợp lệ' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
