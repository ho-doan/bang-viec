import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { liveSteps, parseReport } from './worker-report.mjs';
import { cliEnvironment, commands, runProcess } from './worker-runner.mjs';

test('a stop kills the whole POSIX group even when a child ignores TERM', {
  timeout: 5000, skip: process.platform === 'win32',
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'bangviec-group-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const child = "process.on('SIGTERM', () => {}); require('fs').writeFileSync('ready', String(process.pid)); setInterval(() => {}, 100);";
  const parent = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(child)}], {stdio:'inherit'}); setInterval(() => {}, 100);`;
  const result = await runProcess({
    cmd: process.execPath, args: ['-e', parent], cwd: directory, env: cliEnvironment('codex'),
    timeoutMs: 3500, graceMs: 100, pollMs: 50, poll: () => existsSync(join(directory, 'ready')),
  });
  assert.equal(result.exitCode, 130);
  assert.match(result.summary, /lệnh dừng/);
  const pid = Number(await readFile(join(directory, 'ready'), 'utf8'));
  await wait(100);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('loss of the bridge is bounded and a single failed check does not cancel a healthy CLI', async () => {
  let reads = 0;
  const result = await runProcess({
    cmd: process.execPath, args: ['-e', 'setInterval(() => {}, 500)'], env: cliEnvironment('kiro'),
    timeoutMs: 3000, graceMs: 100, pollMs: 40,
    poll: async () => {
      reads++;
      if (reads === 2) return false;
      if (reads === 3) throw new Error('disconnected');
      return null;
    },
  });
  assert.equal(reads, 4);
  assert.equal(result.exitCode, 130);
  assert.match(result.summary, /mất liên lạc/);
});

test('CLI timeout and unsupported read-only profiles fail closed', async () => {
  const result = await runProcess({
    cmd: process.execPath, args: ['-e', 'setInterval(() => {}, 500)'], env: cliEnvironment('codex'),
    timeoutMs: 120, graceMs: 100, poll: async () => false,
  });
  assert.equal(result.exitCode, 130);
  assert.match(result.summary, /hết thời gian/);
  assert.throws(() => commands.antigravity('review', undefined, true), /chỉ đọc/);
  assert(commands.claude('review', undefined, true).args.includes('Read,Grep,Glob'));
});

const task = { cardId: 't1', runId: 'run-test', assignedAgentId: 'codex', steps: [
  { id: 'first', doneGate: 'tested' }, { id: 'last' },
] };
const report = {
  taskId: 't1', agentId: 'codex', runId: 'run-test', summary: 'review', outcome: 'done',
  steps: [{ stepId: 'first', status: 'done', evidence: 'log' }, { stepId: 'last', status: 'skipped', note: 'no PR' }],
  memory: { workSummary: 'real change', approvedAt: 'now', evidence: { testLog: 'made up' } },
};
const parse = (overrides = {}) => parseReport('BANGVIEC_REPORT ' + JSON.stringify({ ...report, ...overrides }), task);

test('reject missing, out-of-order or mismatched reports, ignore approval and proof supplied by a CLI', () => {
  assert.throws(() => parseReport('I finished!\nall tests passed', task));
  assert.equal(parseReport('BANGVIEC_REPORT\n' + JSON.stringify(report, null, 2), task).outcome, 'done');
  assert.throws(() => parseReport('BANGVIEC_REPORT ' + JSON.stringify(report) + '\nBANGVIEC_REPORT ' + JSON.stringify(report), task));
  assert.throws(() => parse({ taskId: undefined }));
  assert.throws(() => parse({ runId: 'other' }));
  assert.throws(() => parse({ agentId: 'kiro' }));
  assert.throws(() => parse({ steps: [] }));
  assert.throws(() => parse({ steps: [...report.steps].reverse() }));
  assert.throws(() => parse({ steps: [{ ...report.steps[0], evidence: '' }, report.steps[1]] }));
  assert.throws(() => parse({ steps: [report.steps[0], { ...report.steps[1], note: '' }] }));
  assert.throws(() => parse({ outcome: 'needs_decision', steps: [], question: '' }));
  assert.equal(parse({ outcome: 'needs_decision', steps: [], question: 'Scope?' }).question, 'Scope?');
  assert.deepEqual(parse().memory, { workSummary: 'real change' });
  assert.throws(() => parse({ memory: { deviations: [{ id: 'anything', kind: 'invalid' }] } }));
});

test('a failed step at the decision point stays open and the question is preserved', () => {
  const question = 'Which repository and branch should this task use?';
  const firstStep = { stepId: report.steps[0].stepId, status: 'failed' };
  const secondStep = { stepId: report.steps[1].stepId, status: 'failed' };
  const waiting = { outcome: 'needs_decision', question };
  const blockedAtStart = parse({ ...waiting, steps: [firstStep] });
  assert.equal(blockedAtStart.outcome, 'needs_decision');
  assert.equal(blockedAtStart.question, question);
  assert.deepEqual(blockedAtStart.steps, []);
  assert.deepEqual(parse({ ...waiting, steps: [report.steps[0], secondStep] }).steps, [parse().steps[0]]);
  assert.throws(() => parse({ ...waiting, steps: [secondStep] }));
  assert.throws(() => parse({ ...waiting, steps: [firstStep, report.steps[1]] }));
});

test('a failed report keeps its execution prefix and preserves the handoff', () => {
  const failed = { stepId: report.steps[0].stepId, status: 'failed', note: 'A dependency needs a change.' };
  const summary = 'Identified the dependency that blocks implementation.';
  const handoff = 'Update the shared dependency before resuming implementation.';
  const result = parse({ outcome: 'failed', summary, steps: [failed, report.steps[1]], memory: { handoff } });
  assert.equal(result.summary, summary);
  assert.deepEqual(result.steps, [failed]);
  assert.equal(result.memory.handoff, handoff);
  assert.throws(() => parse({ outcome: 'failed', steps: [report.steps[1], failed] }));
});

test('streamed steps must match the current run and the final proof without duplicate writes', async () => {
  const sent = [];
  const feed = liveSteps(task, (step) => sent.push(step));
  const line = (step) => 'BANGVIEC_STEP ' + JSON.stringify({ taskId: 't1', agentId: 'codex', runId: 'run-test', ...step }) + '\n';
  const message = line({ stepId: 'first', status: 'running' }) + line(report.steps[0]);
  feed.push(message.slice(0, 12), assert.fail);
  feed.push(message.slice(12), assert.fail);
  await feed.finish();
  assert.deepEqual(sent.map((s) => s.status), ['running', 'done']);
  assert.deepEqual(feed.remaining(parse()), [report.steps[1]]);
  assert.throws(() => feed.remaining(parse({ steps: [{ ...report.steps[0], evidence: 'replaced' }, report.steps[1]] })));
  const invalid = liveSteps(task, assert.fail);
  let cancelled = false;
  invalid.push(line({ ...report.steps[0], runId: 'other' }), () => { cancelled = true; });
  assert(cancelled);
  await assert.rejects(invalid.finish(), /không khớp/);
});
test('worker classifies authentication failure without exposing raw CLI stderr', async () => {
  const result = await runProcess({
    cmd: process.execPath,
    args: ['-e', "console.error('Error: authentication failed, private-diagnostic-value'); process.exit(1);"],
    cwd: process.cwd(), env: {}, timeoutMs: 3000, poll: async () => false,
  });
  assert.equal(result.exitCode, 1);
  assert.match(result.summary, /lỗi xác thực/);
  assert.doesNotMatch(result.summary, /private-diagnostic-value/);
});
