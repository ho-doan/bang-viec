import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const workerPath = fileURLToPath(new URL('./agent-worker.mjs', import.meta.url));

for (const [id, binary, expectedFlags, signal] of [
  ['codex', 'codex', ['exec', '--model', 'gpt-6-luna', '--']],
  ['kiro', 'kiro-cli', ['chat', '--no-interactive']],
  ['cursor', 'cursor-agent', ['-p']],
  ['kiro', 'kiro-cli', ['chat', '--no-interactive'], 'SIGTERM'],
]) {
  const name = signal
    ? `worker reports a failed run when ${id} exits on ${signal}`
    : `worker uses project settings when running ${id}`;
  test(name, { timeout: 12000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'bangviec-worker-'));
    const argsFile = join(directory, 'arguments.json');
    await writeFile(join(directory, binary), `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
if (!args.includes('--version')) {
  writeFileSync(process.env.BANGVIEC_TEST_ARGS, JSON.stringify(args));
  console.log('worker test completed');
  const signal = ${JSON.stringify(signal ?? null)};
  if (signal) process.kill(process.pid, signal);
}
`, { mode: 0o755 });

    const completed = Promise.withResolvers();
    const profile = { id, preferredLabels: ['Kiểm thử'], complexityLevels: ['simple'], model: 'gpt-6-luna' };
    const workflowId = signal ? 'wf_bugfix' : { codex: 'wf_code_review', kiro: 'wf_spike', cursor: 'wf_feature' }[id];
    let reads = 0;
    let claimed = false;
    let claims = 0;
    const deliveries = [];
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
      let result = {};
      switch (request.url) {
        case '/api/agents':
          reads += 1;
          result = { settings: { autoDispatch: !(id === 'kiro' && reads === 1), agents: [{ ...profile, paused: id === 'cursor' && reads === 1 }] } };
          break;
        case '/api/memory?taskId=demo&limit=1':
          result = { memories: [{ taskId: 'demo', title: 'Previous', runId: 'first', deviations: [
            { id: 'forgot-proof', kind: 'workflow', observed: 'Missing check', prevention: 'Compare the run IDs' },
          ] }] };
          break;
        case '/api/memory?unresolvedOnly=true&limit=3':
          result = { memories: [{ taskId: 'other', title: 'Other task', deviations: [
            { id: 'other-incident', kind: 'coordination', observed: 'Wrong branch', prevention: 'Validate branch' },
          ] }] };
          break;
        case '/api/queue/claim':
          claims++;
          if (!claimed) {
            claimed = true;
            try {
              if (id === 'kiro') assert(reads > 1, 'worker must not claim when autoDispatch is off');
              if (id === 'cursor') assert(reads > 1, 'worker must not claim while paused');
              assert.ok(body.requestId);
              assert.deepEqual(body, { agentId: id, newOnly: true, requestId: body.requestId, preferredLabels: ['Kiểm thử'], preferredComplexities: ['simple'] });
            } catch (error) {
              completed.reject(error);
            }
            result = { task: { cardId: 'demo', runId: 'run-test', title: 'Kiểm tra adapter CLI',
              workflowId, taskBranch: 'feature/example', permissions: { autoEdit: false, autoRunTest: false }, steps: [{ id: 'check', title: 'Test', stage: 'check' }] } };
          }
          break;
        case '/api/queue/complete':
          deliveries.push(body);
          if (id === 'codex' && deliveries.length <= 3) {
            response.writeHead(503);
            response.end('{}');
            return;
          }
          result = { task: { cardId: body.cardId, runId: body.runId, status: signal ? 'failed' : 'review' }, memory: { taskId: body.cardId, runId: body.runId } };
          completed.resolve(body);
          break;
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(result));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const worker = spawn(process.execPath, [workerPath, '--agent', id, '--interval', '20', '--url', `http://127.0.0.1:${server.address().port}`], {
      env: { ...process.env, PATH: directory + delimiter + process.env.PATH, BANGVIEC_TEST_ARGS: argsFile },
      stdio: 'ignore',
    });
    const exited = once(worker, 'exit');
    let timer;
    try {
      const outcome = await Promise.race([
        completed.promise,
        exited.then(([code]) => { throw new Error(`Worker exited before completing the task (${code})`); }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Worker did not complete the task')), 8000); }),
      ]);
      const args = JSON.parse(await readFile(argsFile, 'utf8'));
      assert.deepEqual(args.slice(0, -1), expectedFlags);
      assert(args.at(-1).includes('Kiểm tra adapter CLI'));
      const { taskId, title, runId, agentId } = JSON.parse(args.at(-1).split('\n').at(-1));
      assert.deepEqual({ taskId, title, runId, agentId }, {
        taskId: 'demo',
        title: 'Kiểm tra adapter CLI',
        runId: 'run-test',
        agentId: id,
      });
      const prompt = args.at(-1);
      for (const field of ['sửa code', 'chạy lint/test/build', '/api/queue/decision', 'handoff']) {
        assert(prompt.includes(field), 'Missing permission or handoff ' + field);
      }
      if (workflowId === 'wf_code_review') {
        assert.match(prompt, /Chỉ đọc/);
        assert.match(prompt, /yêu cầu.*quy ước/);
        assert.doesNotMatch(prompt, /tự tạo nhánh|MỖI TASK MỘT NHÁNH/);
      }
      if (workflowId === 'wf_spike') assert.match(prompt, /giả thuyết.*chưa đủ dữ kiện/);
      if (workflowId === 'wf_bugfix') assert.match(prompt, /tái hiện.*trước sửa.*sau sửa/i);
      if (workflowId === 'wf_feature') assert.match(prompt, /từng tiêu chí/);
      assert.equal(outcome.outcome, signal ? 'failed' : 'done');
      if (signal) assert.match(outcome.summary, new RegExp(signal));
      assert.equal(outcome.runId, 'run-test');
      assert.equal(outcome.evidence, undefined, 'stdout is not a test log');
      assert.equal(claims, 1);
      assert.equal(deliveries.length, id === 'codex' ? 4 : 1);
      assert.deepEqual(deliveries.at(-1), deliveries[0]);
      for (const field of ['workSummary', 'mermaidBefore', 'mermaidAfter', 'commit', 'diff', 'deviations', 'Compare the run IDs', 'Validate branch', 'status running']) {
        assert(args.at(-1).includes(field), 'Missing ' + field);
      }
    } finally {
      clearTimeout(timer);
      worker.kill();
      await exited;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true });
    }
  });
}
