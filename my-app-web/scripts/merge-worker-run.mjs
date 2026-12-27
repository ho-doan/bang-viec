import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { repositoryRoot } from './worker-checkout.mjs';

const [cardId, runId, destination, ...extra] = process.argv.slice(2);
const fullHash = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const git = (cwd, ...args) => execFileSync('git', args, {
  cwd, encoding: 'utf8', timeout: 90_000, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0' },
}).trim();

function requireState(condition, message) {
  if (!condition) throw Error(message);
}

async function merge() {
  requireState(cardId && runId && destination && !extra.length,
    'Dùng npm run merge:run -- <cardId> <runId> <nhánh đích>.');
  const api = new URL(process.env.APP_URL || 'http://127.0.0.1:3000');
  requireState(['http:', 'https:'].includes(api.protocol) &&
    ['localhost', '127.0.0.1', '[::1]'].includes(api.hostname) &&
    !api.username && !api.password && api.pathname === '/' && !api.search && !api.hash,
  'Chọn API loopback của project để xác nhận duyệt lượt trước khi nhập mã.');
  const root = repositoryRoot(process.env.BANGVIEC_PROJECT_ROOT || '');
  const headers = process.env.AGENT_BRIDGE_TOKEN
    ? { Authorization: 'Bearer ' + process.env.AGENT_BRIDGE_TOKEN }
    : {};
  const get = async (path) => {
    const response = await fetch(new URL(path, api), {
      headers, redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    requireState(response.ok, `API ${path} trả HTTP ${response.status}.`);
    return response.json();
  };

  const params = new URLSearchParams({ taskId: cardId, runId });
  const [workspace, queue, history] = await Promise.all([
    get('/api/workspace'), get('/api/queue'), get('/api/memory?' + params),
  ]);
  const task = queue.tasks.find((entry) => entry.cardId === cardId && entry.runId === runId);
  const card = workspace.workspace?.boards.find((board) => board.id === task?.boardId)?.cards[cardId];
  const note = history.memories.find((entry) => entry.taskId === cardId && entry.runId === runId);
  requireState(card?.currentRunId === runId && card.completed && task?.status === 'review' &&
    note?.runStatus === 'review' && note.approvedAt && note.approvedAt.trim(),
  'Chỉ nhập đúng lượt hiện tại đã được duyệt và có kết quả Chờ duyệt trong hàng đợi.');
  const commit = note.evidence?.commit;
  requireState(fullHash.test(commit || ''), 'Bộ nhớ chưa có SHA đầy đủ của commit được duyệt.');
  const archive = realpathSync(process.env.BANGVIEC_RUNS_DIR || join(homedir(), '.bangviec', 'runs'));
  const receipts = readdirSync(archive, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory() || !entry.name.startsWith('run-')) return [];
    const dir = join(archive, entry.name);
    try {
      const receipt = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
      return receipt.cardId === cardId && receipt.runId === runId && receipt.projectRoot === root
        ? [{ receipt, path: join(dir, 'repo') }]
        : [];
    } catch {
      return [];
    }
  });
  requireState(receipts.length === 1, 'Không tìm thấy đúng một bản sao đã xác nhận thuộc project này.');
  const { receipt, path } = receipts[0];
  requireState(realpathSync(path) === path && fullHash.test(receipt.start || '') &&
    fullHash.test(receipt.base || '') &&
    receipt.branch === (task.taskBranch || task.branch) &&
    realpathSync(git(path, 'rev-parse', '--show-toplevel')) === path &&
    git(path, 'branch', '--show-current') === receipt.branch &&
    git(path, 'rev-parse', 'HEAD') === commit && commit !== receipt.start &&
    !git(path, 'status', '--porcelain') && !git(path, 'remote'),
  'Bản sao đã đổi nhánh, commit hoặc còn thay đổi chưa được duyệt.');

  const cleanBranch = () =>
    git(root, 'branch', '--show-current') === destination && !git(root, 'status', '--porcelain');
  requireState(cleanBranch(), 'Mở đúng nhánh đích và lưu các thay đổi trong repo chính trước khi nhập mã.');
  const base = git(root, 'rev-parse', 'HEAD');
  git(path, 'merge-base', '--is-ancestor', receipt.base, receipt.start);
  git(path, 'merge-base', '--is-ancestor', receipt.start, commit);
  git(root, 'merge-base', '--is-ancestor', receipt.base, base);
  git(root, 'fetch', '--no-tags', '--no-write-fetch-head', '--', path, commit);
  if (git(root, 'merge-base', commit, base) === commit) {
    console.log(JSON.stringify({ cardId, runId, destination, commit, mergedAt: base, alreadyMerged: true }));
    return;
  }

  let tree;
  try {
    tree = git(root, 'merge-tree', '--write-tree', '--no-messages', base, commit);
  } catch (error) {
    if (error.status !== 1) throw error;
    throw Error('Nhánh đích bị xung đột với commit đã duyệt.');
  }
  const mergedAt = git(root, 'commit-tree', tree, '-p', base, '-p', commit,
    '-m', `Merge ${card.ticketKey || cardId}: ${card.title}`);
  requireState(cleanBranch() && git(root, 'rev-parse', 'HEAD') === base,
    'Nhánh đích đã đổi trong lúc đối chiếu merge.');
  git(root, 'merge', '--ff-only', mergedAt);
  console.log(JSON.stringify({ cardId, runId, destination, commit, mergedAt }));
}

merge().catch((error) => {
  if (error.status === undefined) console.error(error.message);
  else console.error(`Git ${error.spawnargs?.[1] || ''} thoát mã ${error.status}.`);
  process.exitCode = 1;
});
