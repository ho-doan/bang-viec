import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Card fields are data, never the location to clone or a shell command.
function git(cwd, args, optional = false) {
  const result = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd, encoding: 'utf8', timeout: 90_000, killSignal: 'SIGKILL',
    env: {
      PATH: process.env.PATH, HOME: homedir(), LC_ALL: 'C',
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'file', GIT_OPTIONAL_LOCKS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.status === 0) return result.stdout.trim();
  if (optional && result.status === 1) return undefined;
  // stderr can contain a credential-bearing URL or private file names.
  throw new Error(`Không xác nhận được repo bằng git ${args[0]}.${result.error ? ' ' + result.error.code : ''}`);
}

export function repositoryRoot(location) {
  const directory = realpathSync(location || process.cwd());
  const root = realpathSync(git(directory, ['rev-parse', '--show-toplevel']));
  if (location && root !== directory) throw new Error('Cần chọn đúng thư mục gốc của repo Git.');
  return root;
}

function remoteName(raw) {
  const scp = /^git@([^/:]+):(.+)$/.exec(raw);
  const value = scp ? `ssh://git@${scp[1]}/${scp[2]}` : raw;
  try {
    const url = new URL(value.includes('://') ? value : 'https://' + value);
    if (!['https:', 'ssh:', 'git:', 'http:'].includes(url.protocol) || url.search || url.hash || url.password) return;
    if (url.username && !(url.protocol === 'ssh:' && url.username === 'git')) return;
    return url.host + url.pathname.replace(/\/+$/, '').replace(/\.git$/, '');
  } catch {
    return undefined;
  }
}

function matchesProject(root, requested) {
  if (!requested) return true;
  if (typeof requested !== 'string' || !requested.trim()) return false;
  if (isAbsolute(requested)) return root === requested;
  if (requested.startsWith('file://')) return root === fileURLToPath(requested);
  const origin = git(root, ['config', '--local', '--get', 'remote.origin.url'], true);
  const name = remoteName(requested);
  return Boolean(name && origin && !isAbsolute(origin) && remoteName(origin) === name);
}

function branchCommit(root, branch) {
  if (typeof branch !== 'string' || !branch || branch.startsWith('-') || branch === 'HEAD' || branch.includes('@{')) {
    throw new Error('Tên nhánh không hợp lệ.');
  }
  const ref = 'refs/heads/' + branch;
  git(root, ['check-ref-format', ref]);
  return git(root, ['rev-parse', '--verify', '--quiet', ref + '^{commit}'], true);
}

function ensureOutside(root, runs) {
  const path = relative(root, runs);
  if (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)) {
    throw new Error('Thư mục lưu các lượt phải nằm bên ngoài repo gốc.');
  }
}

export class CheckoutTargetError extends Error {
  constructor(message, question) {
    super(message);
    this.question = question;
  }
}

export function checkCheckoutTarget(root, task) {
  if (!matchesProject(root, task.repoUrl)) {
    const repo = typeof task.repoUrl === 'string' ? task.repoUrl : '';
    const requested = isAbsolute(repo) ? repo : remoteName(repo);
    const target = requested ?? 'repository khai báo trên thẻ';
    const branch = task.baseBranch || 'chưa khai báo';
    throw new CheckoutTargetError('Địa chỉ repo trên thẻ không khớp với project của worker.',
      `Thẻ ${task.ticketKey ?? task.cardId} yêu cầu ${target}, nhánh ${branch}. ` +
      `Worker đang mở ${root}. Hãy giao thẻ từ workspace chạy checkout của ${target}. ` +
      'Nếu repo trên thẻ sai, sửa trường Repository trước khi giao lại.');
  }
  const baseBranch = task.baseBranch || 'main';
  const base = branchCommit(root, baseBranch);
  if (!base) throw new CheckoutTargetError('Không tìm thấy nhánh gốc của thẻ trong repo trên máy.',
    `Thẻ ${task.ticketKey ?? task.cardId} yêu cầu nhánh ${baseBranch}, nhưng checkout ${root} không có nhánh local này. ` +
    `Cần nạp nhánh ${baseBranch} vào checkout này, hoặc xác nhận và cập nhật đúng trường Nhánh gốc trên thẻ.`);
  return { baseBranch, base };
}

export function prepareCheckout(root, task, runsDir = process.env.BANGVIEC_RUNS_DIR || join(homedir(), '.bangviec', 'runs')) {
  const { baseBranch, base } = checkCheckoutTarget(root, task);
  const branch = task.taskBranch || 'bangviec/' + task.runId;
  const start = branchCommit(root, branch) || base;
  const runs = resolve(runsDir);
  let ancestor = runs;
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  ensureOutside(root, resolve(realpathSync(ancestor), relative(ancestor, runs)));
  mkdirSync(runs, { recursive: true, mode: 0o700 });
  const parent = realpathSync(runs);
  ensureOutside(root, parent);
  const directory = mkdtempSync(join(parent, 'run-'));
  const cwd = join(directory, 'repo');
  const checkout = { cwd, base, start, branch };
  // A private copy without shared refs, object alternates, fetch or push targets.
  git(directory, ['clone', '--no-local', '--no-checkout', '--no-tags', '--', root, cwd]);
  git(cwd, ['remote', 'remove', 'origin']);
  git(cwd, ['checkout', '--no-track', '-B', branch, start, '--']);
  if (git(cwd, ['rev-parse', 'HEAD']) !== start || git(cwd, ['branch', '--show-current']) !== branch ||
      git(cwd, ['remote']) || git(cwd, ['status', '--porcelain'])) {
    throw new Error('Không xác nhận được SHA, nhánh và trạng thái sạch của bản sao.');
  }
  const receipt = join(directory, '.run.json');
  writeFileSync(receipt, JSON.stringify({
    cardId: task.cardId, runId: task.runId, agentId: task.assignedAgentId, projectRoot: root, baseBranch, ...checkout,
  }, null, 2), { mode: 0o600 });
  renameSync(receipt, join(directory, 'run.json'));
  return checkout;
}

export function inspectCheckout({ cwd, start, branch, base }, readOnly) {
  if (repositoryRoot(cwd) !== cwd || git(cwd, ['branch', '--show-current']) !== branch) {
    throw new Error('CLI đã đổi thư mục hoặc nhánh ngoài phạm vi được giao.');
  }
  const head = git(cwd, ['rev-parse', 'HEAD']);
  const dirty = Boolean(git(cwd, ['status', '--porcelain', '--untracked-files=normal']));
  if (readOnly && (dirty || head !== start)) throw new Error('CLI đã thay đổi mã trong lượt chỉ đọc.');
  if (head !== start) git(cwd, ['merge-base', '--is-ancestor', start, head]);
  const fork = !readOnly && base ? git(cwd, ['merge-base', base, head]) : start;
  const diffSummary = git(cwd, ['diff', '--no-ext-diff', '--shortstat', fork, '--']);
  return {
    commit: head !== fork && !dirty ? head : undefined,
    diffSummary: [diffSummary, dirty && 'Còn thay đổi chưa commit trong bản sao.'].filter(Boolean).join(' · '),
    dirty,
  };
}
