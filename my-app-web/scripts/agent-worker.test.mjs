import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { repository } from './worker-test-fixture.mjs';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const workerPath = fileURLToPath(new URL('./agent-worker.mjs', import.meta.url));

for (const [id, binary, expectedFlags, signal] of [
  ['codex', 'codex', ['exec', '--json', '--model', 'gpt-6-luna', '--sandbox', 'read-only', '--disable', 'shell_tool', '--']],
  ['kiro', 'kiro-cli', ['chat', '--no-interactive', '--workspace-trust=untrusted', '--trust-tools=', '--wrap', 'never', '--']],
  ['cursor', 'cursor-agent', ['-p', '--trust', '--sandbox', 'enabled', '--mode', 'plan', '--']],
  ['kiro', 'kiro-cli', ['chat', '--no-interactive', '--workspace-trust=untrusted', '--trust-tools=', '--wrap', 'never', '--'], 'SIGTERM'],
]) {
  const name = signal
    ? `worker reports a failed run when ${id} exits on ${signal}`
    : `worker uses project settings when running ${id}`;
  test(name, { timeout: 12000 }, async () => {
    const { directory, repo, runs, sha } = await repository();
    const argsFile = join(directory, 'arguments.json');
    const environmentModule = join(directory, 'worker-environment.mjs');
    await writeFile(environmentModule, `export function prepare({ cwd, setting }) {
      return {
        args: [
          ...setting('mcp_servers.fixture.command', '/bin/true'),
          ...setting('mcp_servers.fixture.cwd', cwd),
          ...setting('mcp_servers.fixture.enabled_tools', ['inspect']),
        ],
      };
    }`);
    await writeFile(join(directory, binary), `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('--version')) process.exit(0);
if (args[0] === 'mcp') { console.log('[]'); process.exit(0); }
if (!args.includes('--version')) {
  writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify({ args, cwd: process.cwd(), token: process.env.AGENT_BRIDGE_TOKEN, other: process.env.TEST_PRIVATE_CREDENTIAL }));
  console.log('BANGVIEC_STEP ' + JSON.stringify({ taskId: 'demo', runId: 'run-test', agentId: ${JSON.stringify(id)}, stepId: 'check', status: 'running' }));
if (${JSON.stringify(id)} === 'kiro') {
  console.log('BANGVIEC_STEP ' + JSON.stringify({ taskId: 'demo', runId: 'run-test', agentId: 'kiro', stepId: 'check', status: 'done', evidence: 'intermediate wording' }));
}
  console.log('BANGVIEC_REPORT ' + JSON.stringify({ taskId: 'demo', agentId: ${JSON.stringify(id)}, runId: 'run-test', summary: 'worker test completed', outcome: 'done', steps: [{stepId: 'check', status: 'done', evidence: 'checked'}], memory: { workSummary: 'reviewed work', evidence: { testExitCode: 0, testLog: 'unverified' } } }));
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
    const steps = [];
    const progress = [];
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
      let result = {};
      if (request.headers.authorization !== 'Bearer local-bridge-secret') completed.reject(new Error('Bridge token missing'));
      switch (request.url.split('?')[0]) {
        case '/api/queue/stop':
          result = { stop: false };
          break;
        case '/api/queue/progress':
          progress.push(body);
          result = { task: { cardId: 'demo', assignedAgentId: id, runId: 'run-test', status: 'running' } };
          break;
        case '/api/queue/step':
          steps.push(body);
          result = { event: { ...body, stepStatus: body.status } };
          break;
        case '/api/workflows':
          result = { workflows: [] };
          break;
        case '/api/agents':
          reads += 1;
          result = { settings: { autoDispatch: !(id === 'kiro' && reads === 1), agents: [{ ...profile, paused: id === 'cursor' && reads === 1 }] } };
          break;
        case '/api/memory':
          if (request.url.includes('taskId=demo')) {
            result = { memories: [{ taskId: 'demo', title: 'Previous', runId: 'first', deviations: [
              { id: 'forgot-proof', kind: 'workflow', observed: 'Missing check', prevention: 'Compare the run IDs' },
            ] }] };
          } else if (request.url.includes('unresolvedOnly=true')) {
            result = { memories: [{ taskId: 'other', title: 'Other task', deviations: [
              { id: 'other-incident', kind: 'coordination', observed: 'Wrong branch', prevention: 'Validate branch' },
            ] }] };
          } else result = { memories: [] };
          break;
        case '/api/queue/claim':
          claims++;
          if (!claimed) {
            claimed = true;
            try {
              if (id === 'kiro') assert(reads > 1, 'worker must not claim when autoDispatch is off');
              if (id === 'cursor') assert(reads > 1, 'worker must not claim while paused');
              assert.ok(body.requestId);
              assert.deepEqual(body, { agentId: id, workerRoot: repo, newOnly: true, requestId: body.requestId, preferredLabels: ['Kiểm thử'], preferredComplexities: ['simple'] });
            } catch (error) {
              completed.reject(error);
            }
            result = { projectMatched: true, task: { cardId: 'demo', runId: 'run-test', assignedAgentId: id, status: 'running', title: 'Kiểm tra adapter CLI',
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
      env: { ...process.env, PATH: directory + delimiter + process.env.PATH, BANGVIEC_CODEX_ENV_MODULE: environmentModule, BANGVIEC_RUNS_DIR: runs, BANGVIEC_PROJECT_ROOT: repo, AGENT_BRIDGE_TOKEN: 'local-bridge-secret', TEST_PRIVATE_CREDENTIAL: 'private' },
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
      const received = JSON.parse(await readFile(argsFile, 'utf8'));
      const { args } = received;
      assert.equal(received.token, undefined);
      assert.equal(received.other, undefined);
      assert(!args.join(' ').includes('local-bridge-secret'));
      assert(received.cwd.startsWith(runs + '/'));
      assert(progress.some(({ message }) => message.includes(sha)));
      assert(outcome.memory.handoff.includes(received.cwd));
      if (id === 'codex') {
        assert.deepEqual(args.slice(0, expectedFlags.length - 1), expectedFlags.slice(0, -1));
        assert.equal(args.at(-2), '--');
        assert(!args.includes('--ignore-user-config'));
        assert(!args.includes('--add-dir'));
        const config = args.slice(expectedFlags.length - 1, -2);
        assert(config.includes('mcp_servers.fixture.command="/bin/true"'));
        assert(config.includes(`mcp_servers.fixture.cwd=${JSON.stringify(received.cwd)}`));
        assert(config.includes('mcp_servers.fixture.enabled_tools=["inspect"]'));
        assert(config.includes('mcp_servers.fixture.default_tools_approval_mode="writes"'));
        assert(args.includes('--disable') && args.includes('apps'));
        assert(config.some((value) => String(value).includes('mcp_servers.bangviec.enabled=false')));
      } else {
        assert.deepEqual(args.slice(0, -1), expectedFlags);
      }
      assert(args.at(-1).includes('Kiểm tra adapter CLI'));
      const { taskId, title, runId, agentId } = JSON.parse(args.at(-1).split('\n').at(-1));
      assert.deepEqual({ taskId, title, runId, agentId }, {
        taskId: 'demo',
        title: 'Kiểm tra adapter CLI',
        runId: 'run-test',
        agentId: id,
      });
      const prompt = args.at(-1);
      for (const field of ['sửa code', 'chạy lint/test/build', 'BANGVIEC_REPORT', 'handoff']) {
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
      assert.equal(outcome.evidence?.testExitCode, undefined, 'stdout is not a test log');
      assert.equal(outcome.memory.evidence, undefined);
      assert.equal(outcome.branch, 'feature/example');
      assert.equal(outcome.evidence?.commit, undefined);
      if (!signal) {
        assert.equal(outcome.memory.workSummary, 'reviewed work');
        assert.deepEqual(steps.map((s) => s.status), id === 'kiro' ? ['done'] : ['running', 'done']);
        assert.equal(steps.at(-1).evidence, 'checked');
        if (id === 'kiro') {
          assert(progress.some((entry) => entry.currentStepId === 'check'));
        }
      }
      assert.equal(claims, 1);
      assert.equal(deliveries.length, id === 'codex' ? 4 : 1);
      assert.deepEqual(deliveries.at(-1), deliveries[0]);
      for (const field of ['workSummary', 'mermaidBefore', 'mermaidAfter', 'commit', 'diff', 'deviations', 'Compare the run IDs', 'Validate branch', 'theo thứ tự']) {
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
