import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeedWorkspace } from '../src/data/seed.ts';
import { inferWorkflowIdFromCard, DEFAULT_WORKFLOWS } from '../src/data/workflows.ts';
import { eventsForBoard } from '../src/lib/bridgeEvents.ts';
import { createAssignmentMonitor } from '../src/lib/assignmentMonitor.ts';
import { validateImportedWorkspace } from '../src/lib/storage.ts';
import { freshSteps, inspectWorkflow, resolvedStep } from '../src/lib/workflowReview.ts';
import { buildRunBrief } from '../src/lib/runBrief.ts';
import { createMemoryFromCard, formatMemoryMarkdown } from '../src/lib/memory.ts';
import reducer, { addCard, updateCardWorkflowStep } from '../src/store/workspaceSlice.ts';

const sample = () => createSeedWorkspace().boards[0].cards.t_108;

test('run brief for Ready hides the prior run, agent, and branch after retry', () => {
  const card = sample();
  const brief = buildRunBrief(card, 'board', {
    cardId: card.id, title: card.title, boardId: 'board', status: 'ready',
    runId: 'run_previous', assignedAgentId: 'codex', branch: 'prior/branch',
  });
  assert.match(brief, /đang chờ worker/);
  assert.doesNotMatch(brief, /run_previous|codex|prior\/branch|bang-viec-cli trace/);
});

test('run brief uses the confirmed run, current step, and branch from the queue', () => {
  const card = sample();
  const brief = buildRunBrief(card, 'board', {
    cardId: card.id, title: card.title, boardId: 'board', status: 'running',
    runId: 'run_current', assignedAgentId: 'codex', currentStepId: 'verify', branch: 'work/current',
    steps: [{ id: 'verify', title: 'Kiểm chứng', status: 'running', stage: 'check', tool: 'auto', doneGate: '' }],
  }, 'Codex Luna');
  assert.match(brief, /Agent: Codex Luna/);
  assert.match(brief, /Bước hiện tại: Kiểm chứng/);
  assert.match(brief, /Nhánh: work\/current/);
  assert.match(brief, /bang-viec-cli trace run_current/);
});

test('switching runs keeps prevention attributed to its author without copying proof or decisions', () => {
  const card = sample();
  const oldRun = card.currentRunId;
  card.memory = createMemoryFromCard(card, [], {
    deviations: [{ id: 'wrong', runId: oldRun, kind: 'coordination', observed: 'Wrong branch' }],
    evidence: { prUrl: 'old', diffSummary: '', testLog: 'old', commit: 'abcde123', diff: 'old patch' },
    handoff: 'old instructions',
    approvedAt: '2026-12-01',
  });
  card.evidence = card.memory.evidence;
  card.evidenceRunId = oldRun;
  card.evidenceEdits = { testLog: 'stale edit' };
  card.currentRunId = 'run-new';
  card.workflowSteps = freshSteps(card.workflowSteps);
  card.agentSummary = null;
  const note = createMemoryFromCard(card, []);
  assert.equal(note.runId, 'run-new');
  assert.equal(note.deviations?.[0].runId, oldRun);
  assert.ok(!Object.values(note.evidence!).some(Boolean));
  assert.ok(!note.approvedAt && !note.handoff);
  assert.ok(note.workflowSteps?.every((s) => s.status === 'pending' && !s.evidence && !s.runId));
});

test('server redaction wins over cached evidence, except for individual explicit user edits', () => {
  const card = sample();
  card.memory = createMemoryFromCard(card, [], {
    evidence: { prUrl: '', diffSummary: 'new proof', testLog: 'server' },
    decisionCriteria: 'reviewed at a specific ref',
    workflowId: 'claimed-workflow',
    workflowSteps: [{ id: 'claimed', title: 'Original', status: 'done', evidence: 'actual' }],
  });
  card.evidence = { ...card.evidence!, diff: 'redacted', commit: '0000000' };
  card.evidenceEdits = { testLog: 'user edit' };
  const note = createMemoryFromCard(card, []);
  assert.equal(note.evidence?.testLog, 'user edit');
  assert.equal(note.evidence?.diffSummary, 'new proof');
  assert.ok(!note.evidence?.prUrl && !note.evidence?.commit && !note.evidence?.diff);
  assert.equal(note.workflowId, 'claimed-workflow');
  assert.equal(note.workflowSteps?.[0].id, 'claimed');
  assert.equal(note.decisionCriteria, 'reviewed at a specific ref');
});

test('workflow checks distinguish manual assignment, drift, order and missing step proof', () => {
  const card = sample();
  card.agentStatus = 'running';
  card.workflowSteps = freshSteps(card.workflowSteps);
  const steps = card.workflowSteps;
  assert.match(inspectWorkflow(card, 'board').warnings.join(' '), /Chưa kết nối/);
  assert.match(inspectWorkflow(card, 'board', undefined, true).warnings.join(' '), /Chưa có xác nhận/);
  const task = { cardId: card.id, boardId: 'board', title: card.title, assignedAgentId: card.assignedAgentId,
    workflowId: card.workflowId, runId: card.currentRunId, taskBranch: card.taskBranch, acceptanceCriteria: card.acceptanceCriteria,
    steps: structuredClone(steps), status: 'running' };
  assert.deepEqual(inspectWorkflow(card, 'board', task, true).warnings, []);
  const recovering = inspectWorkflow(card, 'board', { ...task, recoveryPending: true }, true);
  assert.equal(recovering.next, undefined);
  assert.match(recovering.warnings[0], /khởi động lại.*worker cũ/);
  steps[1].status = 'running';
  steps[2].status = 'done';
  steps[3].status = 'skipped';
  const review = inspectWorkflow(card, 'board', { ...task, assignedAgentId: 'kiro', taskBranch: 'wrong' }, true);
  assert.equal(review.next?.id, steps[1].id);
  for (const pattern of [/chưa có bằng chứng/i, /chưa ghi lý do/, /Đã làm bước sau/, /Agent nhận việc khác/, /nhánh/]) {
    assert.match(review.warnings.join(' '), pattern);
  }
  assert.equal(resolvedStep(steps[3]), false);
  assert.equal(resolvedStep({ ...steps[3], note: 'irrelevant' }), true);
  assert.match(inspectWorkflow(card, 'board', { ...task, runId: 'old' }, true).warnings.join(' '), /Mã lượt/);
});

test('Markdown contains the exact workflow, diff, decisions, flow explanations and run lineage', () => {
  const card = sample();
  const md = formatMemoryMarkdown(createMemoryFromCard(card, [], {
    handoff: 'confirm active ref',
    mermaidBefore: 'flowchart LR\nA-->B',
    mermaidAfter: 'flowchart LR\nA-->C',
    flowBefore: 'old explanation', flowAfter: 'new explanation',
    evidence: { ...card.evidence!, commit: '1212121', diff: '+```\n+patch' },
    deviations: [{ id: 'earlier', observed: 'Wrong checkout', kind: 'execution', runId: 'old', verification: 'new branch tested', verifiedRunId: 'new' }],
  }));
  assert.equal(md.match(/```mermaid/g)?.length, 2);
  for (const text of [card.workflowSteps![0].id, '1212121', '````diff', 'old explanation', 'new explanation',
    'new branch tested · new', 'confirm active ref', 'Wrong checkout']) assert.ok(md.includes(text), text);
});

test('workflow selection respects word boundaries, configured steps and step identity', () => {
  for (const [title, expected] of [['Spike - Cache', 'wf_spike'], ['code-review: race', 'wf_code_review'],
    ['decode reviewer', 'wf_feature'], ['Mãspike', 'wf_feature'], ['Rà soát mã mới', 'wf_code_review'], ['Lỗi lưu', 'wf_bugfix']]) {
    assert.equal(inferWorkflowIdFromCard([], title), expected, title);
  }
  const template = structuredClone(DEFAULT_WORKFLOWS.find((w) => w.id === 'wf_bugfix')!);
  template.steps[0].title = 'Custom gate';
  const initial = reducer(undefined, { type: 'init' });
  const state = reducer(initial, addCard({ id: 'c1', title: 'Bug', columnId: initial.boards[0].columns[0].id, workflows: [template] }));
  const next = reducer(state, updateCardWorkflowStep({
    cardId: 'c1', stepId: 'removed', stepIndex: 0, status: 'done', updatedBy: 'wrong',
  }));
  const first = next.boards[0].cards.c1.workflowSteps![0];
  assert.equal(first.title, 'Custom gate');
  assert.equal(first.status, 'pending');
});

test('only persistent drift on the same board and run is saved, without overwriting unrelated fields', async (t) => {
  const board = createSeedWorkspace().boards[0];
  const card = board.cards.t_108;
  const queue = { cardId: card.id, boardId: board.id, runId: card.currentRunId, status: 'review',
    title: card.title, acceptanceCriteria: 'previous criteria', assignedAgentId: card.assignedAgentId,
    workflowId: card.workflowId, steps: structuredClone(card.workflowSteps), taskBranch: card.taskBranch };
  const monitor = createAssignmentMonitor();
  let posts = 0;
  const existing = { taskId: card.id, runId: card.currentRunId, updatedAt: 'first', title: 'Server edit', evidence: { commit: '123abcd' } };
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (_url, init) => {
    if (init?.method !== 'POST') return Response.json({ memories: [existing] });
    const patch = JSON.parse(String(init.body));
    posts++;
    assert.equal(patch.expectedUpdatedAt, 'first');
    assert.equal(patch.title, 'Server edit');
    assert.equal(patch.evidence, undefined);
    assert.equal(patch.deviations.length, 1);
    assert.equal(patch.deviations[0].kind, 'coordination');
    assert.equal(patch.deviations[0].expected, 'previous criteria');
    assert.ok(patch.deviations[0].evidence.includes(card.acceptanceCriteria));
    if (posts === 1) return Response.json({}, { status: 409 });
    return Response.json({ memory: { ...existing, ...patch } });
  };
  await monitor(board, [queue]);
  await monitor(board, [{ ...queue, boardId: 'unrelated' }]);
  await monitor(board, [{ ...queue, runId: 'stale' }]);
  await monitor(board, [queue]);
  assert.equal(posts, 0);
  await assert.rejects(monitor(board, [queue]), /409/);
  await monitor(board, [queue]);
  await monitor(board, [queue]);
  assert.equal(posts, 2, 'one conflict, one retry, no recurring writes after confirmation');
});

test('old completed cards and explicit empty workflows do not acquire invented step proof on import', () => {
  const old = createSeedWorkspace();
  const card = old.boards[0].cards.t_108;
  delete card.workflowSteps;
  card.completed = true;
  const restored = validateImportedWorkspace(old);
  assert.equal(restored?.boards[0].cards.t_108.workflowSteps, undefined);
  card.completed = false;
  card.workflowSteps = [];
  const empty = validateImportedWorkspace(old);
  assert.deepEqual(empty?.boards[0].cards.t_108.workflowSteps, []);
});


test('approving a run preserves its reported branch even when the requested branch differs', () => {
  const card = sample();
  card.taskBranch = 'expected/branch';
  card.agentBranch = 'reported/branch';
  assert.equal(createMemoryFromCard(card, []).taskBranch, 'reported/branch');
  card.memory = createMemoryFromCard(card, [], { taskBranch: 'recorded/branch' });
  assert.equal(createMemoryFromCard(card, []).taskBranch, 'recorded/branch');
});


test('new review and spike cards get safe steps with an older catalog, without changing it', () => {
  const workflows = DEFAULT_WORKFLOWS.filter((w) => !['wf_code_review', 'wf_spike'].includes(w.id));
  const initial = reducer(undefined, { type: 'init' });
  const columnId = initial.boards[0].columns[0].id;
  for (const [title, id] of [['Code review storage', 'wf_code_review'], ['Spike DB', 'wf_spike']]) {
    const state = reducer(initial, addCard({ id, title, columnId, workflows }));
    const card = state.boards[0].cards[id];
    assert.equal(card.workflowId, id);
    assert.equal(card.workflowSteps?.[0].status, 'pending');
  }
  assert.equal(workflows.length, 8);
});

test('after prolonged offline time, queue snapshots restore only confirmed runs on this board', () => {
  const board = createSeedWorkspace().boards[0];
  const card = board.cards.t_108;
  card.completed = false;
  card.agentStatus = 'queued';
  card.currentRunId = 'old';
  const time = '2026-12-27T01:03:00.000Z';
  const step = { ...card.workflowSteps![0], status: 'done' as const, updatedAt: time, runId: 'new', evidence: 'proof' };
  const task = { cardId: card.id, boardId: board.id, assignedAgentId: 'kiro', runId: 'new', status: 'review', title: card.title,
    startedAt: time, finishedAt: time, steps: [step], summary: 'confirmed result' };
  const events = eventsForBoard(board, [task], []);
  assert.deepEqual(events.map((e) => e.type), ['claimed', 'step', 'completed']);
  assert.equal(events[1].stepEvidence, 'proof');
  assert.equal(events[2].summary, 'confirmed result');
  assert.deepEqual(eventsForBoard(board, [{ ...task, status: 'ready' }], []), []);
  assert.deepEqual(eventsForBoard(board, [{ ...task, boardId: 'elsewhere' }], []), []);
  assert.deepEqual(eventsForBoard(board, [task], events.slice().reverse()), events);
  card.currentRunId = task.runId;
  card.runSource = 'manual';
  card.agentStatus = 'running';
  assert.deepEqual(eventsForBoard(board, [task], []), []);
  card.runSource = 'worker';
  card.workflowSteps = [step];
  assert.deepEqual(eventsForBoard(board, [{ ...task, status: 'stopped' }], []).map((e) => e.type), ['stopped']);
  card.completed = true;
  assert.deepEqual(eventsForBoard(board, [task], []), []);
});

test('a card with an acknowledged claim but no run is restored from the current queue snapshot', () => {
  const board = createSeedWorkspace().boards[0];
  const card = board.cards.t_108;
  card.agentStatus = 'review';
  card.completed = false;
  card.currentRunId = null;
  card.runSource = undefined;
  const now = '2026-12-28T00:00:00Z';
  const base = { cardId: card.id, runId: 'run_partial_projection', agentId: 'codex-sol', message: '', createdAt: now };
  const task = { cardId: card.id, boardId: board.id, runId: base.runId, assignedAgentId: base.agentId,
    title: card.title, status: 'review', startedAt: now, finishedAt: now };
  const events = eventsForBoard(board, [task], [
    { ...base, id: 'completed-on-server', type: 'completed' },
    { ...base, id: 'claimed-on-server', type: 'claimed' },
  ], new Set(['completed-on-server', 'claimed-on-server']));
  assert.equal(events[0].id, 'snapshot-run_partial_projection-claim');
  assert.equal(events.at(-1)?.id, 'snapshot-run_partial_projection-completed');
  assert.equal(events[0].agentId, 'codex-sol');
});
