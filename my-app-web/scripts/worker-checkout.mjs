import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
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
  if (requested.startsWith('file://')) {
    try { return root === fileURLToPath(requested); } catch { return false; }
  }
  const origin = git(root, ['config', '--local', '--get', 'remote.origin.url'], true);
  const name = remoteName(requested);
  return Boolean(name && origin && !isAbsolute(origin) && remoteName(origin) === name);
}

function branchCommit(root, branch, prefix = 'refs/heads/') {
  if (typeof branch !== 'string' || !branch || branch.startsWith('-') || branch === 'HEAD' || branch.includes('@{')) {
    throw new Error('Tên nhánh không hợp lệ.');
  }
  const ref = prefix + branch;
  git(root, ['check-ref-format', ref]);
  return git(root, ['rev-parse', '--verify', '--quiet', ref + '^{commit}'], true);
}

function ensureOutside(root, runs) {
  const path = relative(root, runs);
  if (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)) {
    throw new Error('Thư mục lưu các lượt phải nằm bên ngoài repo gốc.');
  }
}

function cloneAtCommit(source, destination, commit) {
  git(dirname(destination), ['clone', '--no-local', '--no-checkout', '--no-tags', '--', source, destination]);
  if (!git(destination, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], true)) {
    git(destination, ['fetch', '--no-tags', '--no-write-fetch-head', '--recurse-submodules=no', '--', source, commit]);
  }
  git(destination, ['remote', 'remove', 'origin']);
}

const safeGitPath = (path) => path && !isAbsolute(path) && path.split('/').every((part) =>
  part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git');

function localSubmodule(source, checkout, path, commit, names) {
  if (source.worktree) {
    const local = join(source.worktree, path);
    try {
      if (realpathSync(local) === local && repositoryRoot(local) === local &&
          git(local, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], true) === commit) {
        return { path: local, worktree: local, gitDir: commonGitDir(local) };
      }
    } catch {
      // A checkout without a worktree may still have the pinned object in the local cache.
    }
  }
  const name = names.get(path);
  if (!safeGitPath(name)) return null;
  const cached = join(source.gitDir, 'modules', name);
  try {
    if (realpathSync(cached) === cached &&
        git(checkout, ['--git-dir', cached, 'rev-parse', '--verify', '--quiet', `${commit}^{commit}`], true) === commit) {
      return { path: cached, gitDir: cached };
    }
  } catch {
    // The module is unavailable locally. Never fetch an address from .gitmodules.
  }
  return null;
}

function commonGitDir(worktree) {
  return realpathSync(git(worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir']));
}

function populateSubmodules(source, checkout, fromRoot = '') {
  const missing = [];
  const entries = git(checkout, ['ls-tree', '-r', '-z', '--full-tree', 'HEAD']).split('\0');
  const names = new Map();
  if (entries.some((entry) => entry.startsWith('160000 ')) && existsSync(join(checkout, '.gitmodules'))) {
    const records = git(checkout, ['config', '--blob', 'HEAD:.gitmodules', '--null', '--get-regexp', '^submodule\\..*\\.path$'], true) || '';
    for (const record of records.split('\0')) {
      const separator = record.indexOf('\n');
      if (separator > 0) names.set(record.slice(separator + 1), record.slice('submodule.'.length, separator - '.path'.length));
    }
  }
  for (const entry of entries) {
    const link = /^160000 commit (\w+)\t([\s\S]+)$/.exec(entry);
    if (!link) continue;
    const [, commit, path] = link;
    if (!safeGitPath(path)) throw new Error('Đường dẫn submodule trong checkout không hợp lệ.');
    const name = join(fromRoot, path);
    const local = localSubmodule(source, checkout, path, commit, names);
    if (!local) {
      missing.push(name);
      continue;
    }
    const destination = join(checkout, path);
    cloneAtCommit(local.path, destination, commit);
    git(destination, ['checkout', '--detach', commit, '--']);
    missing.push(...populateSubmodules(local, destination, name));
  }
  return missing;
}

export class CheckoutTargetError extends Error {
  constructor(message, question) {
    super(message);
    this.question = question;
  }
}

export class CheckpointChangedError extends Error {}

export function resolveCheckoutTarget(projectRoot, task) {
  const repo = task.repoUrl;
  if (matchesProject(projectRoot, repo)) return { root: projectRoot, ...checkCheckoutTarget(projectRoot, task) };
  const candidates = new Set();
  for (const path of (process.env.BANGVIEC_CHECKOUT_ROOTS || '').split(delimiter)) {
    if (!isAbsolute(path)) continue;
    try {
      const root = repositoryRoot(path);
      if (root !== projectRoot && matchesProject(root, repo)) candidates.add(root);
    } catch {
      // An unavailable checkout does not prevent another configured route from matching.
    }
  }
  if (candidates.size === 1) {
    const [root] = candidates;
    return { root, ...checkCheckoutTarget(root, task, true) };
  }
  if (candidates.size > 1) {
    throw new Error('Có nhiều checkout đã cấu hình cho repository này. Dùng đường dẫn Git cụ thể trên thẻ để chọn checkout.');
  }
  return { root: projectRoot, ...checkCheckoutTarget(projectRoot, task) };
}

export function checkCheckoutTarget(root, task, preferOrigin = false) {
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
  const base = (preferOrigin && branchCommit(root, baseBranch, 'refs/remotes/origin/')) || branchCommit(root, baseBranch);
  if (!base) throw new CheckoutTargetError('Không tìm thấy nhánh gốc của thẻ trong repo trên máy.',
    `Thẻ ${task.ticketKey ?? task.cardId} yêu cầu nhánh ${baseBranch}, nhưng checkout ${root} không có nhánh local này. ` +
    `Cần nạp nhánh ${baseBranch} vào checkout này, hoặc xác nhận và cập nhật đúng trường Nhánh gốc trên thẻ.`);
  return { baseBranch, base };
}

export function verifiedCheckpoint(projectRoot, task, target, candidates,
  runsDir = process.env.BANGVIEC_RUNS_DIR || join(homedir(), '.bangviec', 'runs')) {
  const checkpoint = task.resumeCheckpoint;
  if (!checkpoint?.steps?.length || !Array.isArray(candidates) || candidates.length !== 1 ||
      checkpoint.steps.length >= task.steps.length ||
      checkpoint.steps.some((step, index) => step.id !== task.steps[index].id || !['done', 'skipped'].includes(step.status))) return null;

  try {
    const { path, runId } = candidates[0];
    const source = realpathSync(path);
    const parts = relative(realpathSync(runsDir), source).split(sep);
    if (path !== source || runId !== checkpoint.runId || parts.length !== 2 ||
        !parts[0].startsWith('run-') || parts[1] !== 'repo') return null;
    const receiptPath = join(dirname(source), 'run.json');
    const info = lstatSync(receiptPath);
    if (!info.isFile() || info.size > 16384) return null;
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
    if (receipt.cardId !== task.cardId || receipt.runId !== checkpoint.runId ||
        receipt.projectRoot !== projectRoot || (receipt.checkoutRoot ?? receipt.projectRoot) !== target.root ||
        receipt.baseBranch !== target.baseBranch || receipt.base !== target.base ||
        repositoryRoot(source) !== source || git(source, ['remote']) || git(source, ['status', '--porcelain']) ||
        git(source, ['branch', '--show-current']) !== receipt.branch) return null;
    const commit = git(source, ['rev-parse', 'HEAD']);
    if (commit !== (checkpoint.commit || receipt.start) ||
        git(source, ['merge-base', target.base, commit], true) !== target.base) return null;
    return { source, commit, steps: checkpoint.steps, runId: checkpoint.runId, missingSubmodules: receipt.missingSubmodules ?? [] };
  } catch {
    return null;
  }
}

export function prepareCheckout(
  projectRoot, task, runsDir = process.env.BANGVIEC_RUNS_DIR || join(homedir(), '.bangviec', 'runs'),
  target = { root: projectRoot, ...checkCheckoutTarget(projectRoot, task) },
  resume,
) {
  const { root, baseBranch, base } = target;
  const branch = task.taskBranch || 'bangviec/' + task.runId;
  const previous = branchCommit(root, branch);
  const canResume = previous && (root === projectRoot || git(root, ['merge-base', base, previous], true) === base);
  const start = resume?.commit ?? (canResume ? previous : base);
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
  // Copy only from the configured checkout. The isolated repositories have no remotes.
  cloneAtCommit(resume?.source ?? root, cwd, start);
  git(cwd, ['checkout', '--no-track', '-B', branch, start, '--']);
  checkout.missingSubmodules = populateSubmodules({ worktree: root, gitDir: commonGitDir(root) }, cwd);
  if (resume && JSON.stringify(checkout.missingSubmodules) !== JSON.stringify(resume.missingSubmodules)) {
    throw new CheckpointChangedError('Các submodule hiện có khác lượt đã lưu.');
  }
  if (git(cwd, ['rev-parse', 'HEAD']) !== start || git(cwd, ['branch', '--show-current']) !== branch ||
      git(cwd, ['remote']) || git(cwd, ['status', '--porcelain'])) {
    throw new Error('Không xác nhận được SHA, nhánh và trạng thái sạch của bản sao.');
  }
  const receipt = join(directory, '.run.json');
  writeFileSync(receipt, JSON.stringify({
    cardId: task.cardId, runId: task.runId, agentId: task.assignedAgentId, projectRoot, checkoutRoot: root, baseBranch, ...checkout,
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
