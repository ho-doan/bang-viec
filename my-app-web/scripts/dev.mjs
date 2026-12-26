import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const children = new Set();
let stopping = false;

function stop(code, signal = 'SIGTERM') {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill(signal);
}

function start(command, args, options) {
  const child = spawn(command, args, options);
  children.add(child);
  child.once('error', (error) => {
    console.error(error.message);
    children.delete(child);
    stop(1);
  });
  child.once('exit', (code) => {
    children.delete(child);
    stop(code ?? 1);
  });
  return child;
}

process.once('SIGINT', () => stop(130, 'SIGINT'));
process.once('SIGTERM', () => stop(143));

const api = start('cargo', ['run', '--manifest-path', '../my-flow-server/Cargo.toml', '--locked'], {
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: process.env.BANGVIEC_DEV_API_PORT || '0',
    BANGVIEC_DEV_READY: '1',
  },
  stdio: ['inherit', 'pipe', 'inherit'],
});

const output = createInterface({ input: api.stdout });
output.on('line', (line) => {
  const ready = /^BANGVIEC_READY=(\d+)$/.exec(line);
  if (!stopping && ready) {
    output.close();
    start('astro', ['dev', ...process.argv.slice(2)], {
      env: { ...process.env, ASTRO_DEV_BACKGROUND: '0', BANGVIEC_DEV_API_PORT: ready[1] },
      stdio: 'inherit',
    });
  }
});
