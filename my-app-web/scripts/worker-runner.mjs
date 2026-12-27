import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

// No inherited bridge credentials, Git overrides, preload hooks or project secrets.
// Login state stays with each provider's installed CLI.
export function cliEnvironment(agent) {
  const keys = ['HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'LOGNAME', 'USER', 'TMPDIR', 'TEMP', 'TMP', 'SHELL', 'SystemRoot'];
  const auth = { codex: ['CODEX_API_KEY', 'OPENAI_API_KEY'], claude: ['ANTHROPIC_API_KEY'], cursor: ['CURSOR_API_KEY'] };
  const env = Object.fromEntries([...keys, ...(auth[agent] ?? [])]
    .filter((key) => process.env[key] && process.env[key] !== process.env.AGENT_BRIDGE_TOKEN)
    .map((key) => [key, process.env[key]]));
  env.PATH = [...new Set([
    ...(process.env.PATH || '').split(delimiter).filter(isAbsolute),
    join(homedir(), '.local', 'bin'), join(homedir(), '.cursor', 'bin'),
  ])].join(delimiter);
  return { ...env, NO_COLOR: '1', TERM: 'dumb' };
}

export const commands = {
  codex: (prompt, model, readOnly, noShell) => ({
    cmd: 'codex', args: ['exec', '--model', model, '--sandbox', readOnly ? 'read-only' : 'workspace-write',
      '--no-subagents', '--ignore-user-config', ...(noShell ? ['--disable', 'shell_tool'] : []), '--', prompt],
  }),
  claude: (prompt, _, readOnly, noShell) => ({
    cmd: 'claude', args: ['-p', '--strict-mcp-config', '--setting-sources', 'user',
      '--permission-mode', readOnly ? 'plan' : 'default', '--tools',
      ['Read', 'Grep', 'Glob', ...(readOnly ? [] : ['Edit', 'Write']), ...(readOnly || noShell ? [] : ['Bash'])].join(','), '--', prompt],
  }),
  antigravity: (prompt, _, readOnly) => {
    if (readOnly) throw new Error('Chưa có chế độ chỉ đọc đã xác minh cho Antigravity.');
    return { cmd: 'antigravity', args: ['run', prompt] };
  },
  kiro: (prompt) => ({
    cmd: 'kiro-cli', args: ['chat', '--no-interactive', '--workspace-trust=untrusted', '--trust-tools=', '--wrap', 'never', '--', prompt],
  }),
  cursor: (prompt, _, readOnly) => ({
    cmd: 'cursor-agent', args: ['-p', '--sandbox', 'enabled', ...(readOnly ? ['--mode', 'plan'] : []), '--', prompt],
  }),
};

function signalGroup(child, signal) {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') child.kill(signal);
  }
}

// The worker owns the CLI's process group on POSIX. Bound both the stop poll
// and shutdown, including descendants that keep a pipe open or ignore TERM.
export function runProcess({ cmd, args, cwd, env, timeoutMs, poll, heartbeat, onOutput, pollMs = 2500, graceMs = 1500 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stopping = '';
    let checking = false;
    let failures = 0;
    let escalation;
    let closed = false;
    let output = '';
    let lastBeat = Date.now();
    const stop = (reason) => {
      if (stopping || closed) return;
      stopping = reason;
      signalGroup(child, 'SIGTERM');
      escalation = setTimeout(() => signalGroup(child, 'SIGKILL'), graceMs);
    };
    const shutdown = () => stop('Worker nhận lệnh kết thúc.');
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    const timeout = setTimeout(() => stop('Đã dừng vì hết thời gian thực thi.'), timeoutMs);
    const timer = setInterval(async () => {
      if (checking || stopping || closed) return;
      checking = true;
      try {
        const requested = await poll();
        if (closed || stopping) return;
        if (requested === true) return stop('Đã nhận lệnh dừng hoặc lượt này đã bị thay thế.');
        if (requested !== false) throw new Error('Chưa xác nhận trạng thái.');
        if (heartbeat && Date.now() - lastBeat >= 15_000) {
          await heartbeat();
          lastBeat = Date.now();
        }
        failures = 0;
      } catch {
        if (++failures >= 2) stop('Đã dừng vì mất liên lạc với hàng đợi hai lần liên tiếp.');
      } finally {
        checking = false;
      }
    }, pollMs);
    const cleanup = () => {
      closed = true;
      clearTimeout(timeout);
      clearTimeout(escalation);
      clearInterval(timer);
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      output = (output + chunk).slice(-256_000);
      if (!stopping && !closed) onOutput?.(chunk, stop);
    });
    // Never send an untrusted stderr stream to the board.
    child.stderr.resume();
    child.once('error', (error) => {
      cleanup();
      reject(new Error(`Không thể chạy ${cmd} (${error.code || 'CLI'}).`));
    });
    child.once('close', (code, signal) => {
      if (closed) return;
      cleanup();
      if (stopping) signalGroup(child, 'SIGKILL');
      resolve({
        exitCode: stopping ? 130 : code ?? 1, output,
        summary: stopping || (signal ? `Tiến trình ${cmd} bị dừng bởi tín hiệu ${signal}.` : `Tiến trình ${cmd} kết thúc với mã ${code}.`),
      });
    });
  });
}
