import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSeedWorkspace } from '../src/data/seed.ts';
import reducer, { hydrateWorkspace, setCompletedCardsDueDate } from '../src/store/workspaceSlice.ts';

test('bulk due date changes only eligible cards on the active board', () => {
  const workspace = createSeedWorkspace();
  const board = workspace.boards[0];
  const otherBoard = structuredClone(board);
  otherBoard.id = 'other-board';
  const eligible = structuredClone(Object.values(board.cards)[0]);
  eligible.id = 'eligible';
  eligible.completed = true;
  eligible.dueDate = null;
  const alreadyScheduled = { ...eligible, id: 'already-scheduled', dueDate: '2026-01-02' };
  const incomplete = { ...eligible, id: 'incomplete', completed: false };
  board.cards = { eligible, alreadyScheduled, incomplete };
  otherBoard.cards = { ...board.cards, eligible: { ...eligible, dueDate: null } };
  workspace.boards.push(otherBoard);
  let state = reducer(undefined, { type: 'test/init' });
  state = reducer(state, hydrateWorkspace(workspace));

  const result = reducer(state, setCompletedCardsDueDate({
    boardId: board.id,
    cardIds: ['eligible', 'already-scheduled', 'incomplete'],
    dueDate: '2026-12-31',
  }));

  assert.equal(result.boards[0].cards.eligible.dueDate, '2026-12-31');
  assert.equal(result.boards[0].cards.alreadyScheduled.dueDate, '2026-01-02');
  assert.equal(result.boards[0].cards.incomplete.dueDate, null);
  assert.equal(result.boards.find((item) => item.id === 'other-board')?.cards.eligible.dueDate, null);
});

test('bulk due date ignores a stale board selection', () => {
  const workspace = createSeedWorkspace();
  const board = workspace.boards[0];
  const card = structuredClone(Object.values(board.cards)[0]);
  card.id = 'eligible';
  card.completed = true;
  card.dueDate = null;
  board.cards = { eligible: card };
  let state = reducer(undefined, { type: 'test/init' });
  state = reducer(state, hydrateWorkspace(workspace));
  const result = reducer(state, setCompletedCardsDueDate({
    boardId: 'different-board', cardIds: ['eligible'], dueDate: '2026-12-31',
  }));
  assert.equal(result.boards[0].cards.eligible.dueDate, null);
});

test('bulk due dates survive a temporary workspace save and reload', () => {
  const workspace = createSeedWorkspace();
  const board = workspace.boards[0];
  const source = structuredClone(Object.values(board.cards)[0]);
  const eligible = { ...source, id: 'eligible', completed: true, dueDate: null };
  const scheduled = { ...source, id: 'scheduled', completed: true, dueDate: '2026-01-02' };
  const incomplete = { ...source, id: 'incomplete', completed: false, dueDate: null };
  board.cards = { eligible, scheduled, incomplete };
  let state = reducer(undefined, { type: 'test/init' });
  state = reducer(state, hydrateWorkspace(workspace));
  state = reducer(state, setCompletedCardsDueDate({
    boardId: board.id,
    cardIds: ['eligible', 'scheduled', 'incomplete'],
    dueDate: '2026-12-31',
  }));

  const tempStore = join(mkdtempSync(join(tmpdir(), 'bv-calendar-bulk-')), 'workspace.json');
  writeFileSync(tempStore, JSON.stringify({
    version: state.version,
    activeBoardId: state.activeBoardId,
    boards: state.boards,
    members: state.members,
    bridgeEventIds: state.bridgeEventIds,
  }));
  const reloaded = reducer(undefined, hydrateWorkspace(JSON.parse(readFileSync(tempStore, 'utf8'))));
  const savedBoard = reloaded.boards.find((item) => item.id === board.id)!;

  assert.equal(savedBoard.cards.eligible.dueDate, '2026-12-31');
  assert.equal(savedBoard.cards.scheduled.dueDate, '2026-01-02');
  assert.equal(savedBoard.cards.incomplete.dueDate, null);
});
