import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { prepareCheckout, inspectCheckout, repositoryRoot } from './worker-checkout.mjs';
import { git, repository } from './worker-test-fixture.mjs';

const task = { cardId: 'demo', runId: 'run-a', baseBranch: 'main', taskBranch: 'feature/work' };

async function fixture(t) {
  const result = await repository();
  t.after(() => rm(result.directory, { recursive: true, force: true }));
  return result;
}

test('two runs on the same task get independent snapshots without source drafts or push remotes', async (t) => {
  const { repo, sha, runs } = await fixture(t);
  await writeFile(join(repo, 'tracked.txt'), 'my draft');
  await writeFile(join(repo, '.env'), 'never clone this');
  const a = prepareCheckout(repo, { ...task, repoUrl: pathToFileURL(repo).href }, runs);
  const b = prepareCheckout(repo, { ...task, repoUrl: repo, runId: 'run-b' }, runs);
  assert.notEqual(a.cwd, b.cwd);
  assert.equal(repositoryRoot(a.cwd), a.cwd);
  assert.equal(a.start, sha);
  assert.equal(git(a.cwd, 'remote'), '');
  assert.equal(git(a.cwd, 'branch', '--show-current'), task.taskBranch);
  assert.equal((await readdir(a.cwd)).includes('.env'), false);
  await writeFile(join(a.cwd, 'tracked.txt'), 'changed');
  assert.equal(await readFile(join(b.cwd, 'tracked.txt'), 'utf8'), 'base\n');
  assert.equal(await readFile(join(repo, 'tracked.txt'), 'utf8'), 'my draft');
  assert.equal(git(repo, 'branch', '--list', task.taskBranch), '');
  assert.throws(() => inspectCheckout(a, true), /chỉ đọc/);
  assert.equal(inspectCheckout(a, false).commit, undefined);
  git(a.cwd, 'add', 'tracked.txt');
  git(a.cwd, '-c', 'user.name=Test', '-c', 'user.email=worker@example.test', 'commit', '-m', 'Fix');
  const after = inspectCheckout(a, false);
  assert.equal(after.commit, git(a.cwd, 'rev-parse', 'HEAD'));
  assert.match(after.diffSummary, /1 file/);
  assert.throws(() => inspectCheckout(a, true), /chỉ đọc/);
  git(a.cwd, 'checkout', '-b', 'unexpected');
  assert.throws(() => inspectCheckout(a, false), /nhánh/);
});

test('refuse a different origin, invalid refs, missing base and an output directory inside the source', async (t) => {
  const { repo, runs } = await fixture(t);
  for (const change of [
    { repoUrl: 'https://example.test/other' }, { repoUrl: 'file:///unrelated' },
    { baseBranch: 'missing' }, { baseBranch: '--help' }, { taskBranch: '@{-1}' },
    { taskBranch: 'wrong..name' }, { baseBranch: 'main^{}' }, { taskBranch: 'HEAD' },
  ]) {
    assert.throws(() => prepareCheckout(repo, { ...task, ...change }, runs));
  }
  assert.throws(() => prepareCheckout(repo, task, join(repo, 'runs')), /bên ngoài/);
  assert.equal(git(repo, 'status', '--porcelain'), '');
  git(repo, 'remote', 'add', 'origin', 'git@example.test:team/project.git');
  const checkout = prepareCheckout(repo, { ...task, repoUrl: 'https://example.test/team/project' }, runs);
  assert.equal(git(checkout.cwd, 'remote'), '');
  assert.throws(() => prepareCheckout(repo, { ...task, repoUrl: 'example.test/team/other' }, runs), /repo/);
});

test('a review of an existing task branch uses that exact commit, never the current working branch', async (t) => {
  const { repo, runs, sha } = await fixture(t);
  git(repo, 'checkout', '-b', task.taskBranch);
  await writeFile(join(repo, 'work'), 'reviewed');
  git(repo, 'add', 'work');
  git(repo, 'commit', '-m', 'Work');
  const branch = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'checkout', 'main');
  const checkout = prepareCheckout(repo, task, runs);
  assert.equal(checkout.base, sha);
  assert.equal(checkout.start, branch);
  assert.equal(git(checkout.cwd, 'rev-parse', 'HEAD'), branch);
  assert.equal(inspectCheckout(checkout, true).commit, undefined);
  assert.equal(inspectCheckout(checkout, false).commit, branch);
  assert.match(inspectCheckout(checkout, false).diffSummary, /1 file changed/);
  assert.equal(git(repo, 'branch', '--show-current'), 'main');
});
