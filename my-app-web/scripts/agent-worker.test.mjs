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
    let reads = 0;
    let claimed = false;
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
      let result = {};
      switch (request.url) {
        case '/api/agents':
          reads += 1;
          result = { settings: { agents: [{ ...profile, paused: id === 'cursor' && reads === 1 }] } };
          break;
        case '/api/queue/claim':
          if (!claimed) {
            claimed = true;
            try {
              if (id === 'cursor') assert(reads > 1, 'worker must not claim while paused');
              assert.deepEqual(body, { agentId: id, preferredLabels: ['Kiểm thử'], preferredComplexities: ['simple'] });
            } catch (error) {
              completed.reject(error);
            }
            result = { task: { cardId: 'demo', runId: 'run-test', title: 'Kiểm tra adapter CLI' } };
          }
          break;
        case '/api/queue/complete':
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
      assert.equal(outcome.outcome, signal ? 'failed' : 'done');
      if (signal) assert.match(outcome.summary, new RegExp(signal));
      assert.equal(outcome.runId, 'run-test');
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
