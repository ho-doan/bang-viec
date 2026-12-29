#!/usr/bin/env node
/**
 * Read-only BảngViệc install check. Prints FAIL with a repair command.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = (process.env.APP_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const fails = [];
const scripts = fileURLToPath(new URL('.', import.meta.url));

function check(name, ok, repair) {
  console.log(`${ok ? 'OK' : 'FAIL'}  ${name}`);
  if (!ok) fails.push(repair);
}

const node = spawnSync(process.execPath, ['--version'], { encoding: 'utf8' });
check('Node.js', node.status === 0, 'Cài Node.js rồi chạy lại: node scripts/doctor.mjs');

for (const bin of ['codex', 'git']) {
  const probe = spawnSync(bin, ['--version'], { encoding: 'utf8' });
  check(`CLI ${bin}`, probe.status === 0, `Cài ${bin} và đảm bảo lệnh nằm trong PATH.`);
}

check('Worker agent-worker.mjs', existsSync(join(scripts, 'agent-worker.mjs')), 'Chạy doctor từ thư mục my-app-web.');

try {
  const health = await fetch(`${url}/api/runtime`, { redirect: 'error', signal: AbortSignal.timeout(3000) });
  check(`Server ${url}`, health.ok, 'Khởi động server: npm run dev hoặc bang-viec-cli run --port 3000');
  if (health.ok) {
    const brief = await fetch(`${url}/api/brief`, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    check('API brief', brief.ok, 'Cập nhật server để có GET /api/brief.');
  }
} catch {
  check(`Server ${url}`, false, `Khởi động server tại ${url} rồi chạy lại doctor.`);
}

const config = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml');
check('Codex config', existsSync(config), 'Chạy codex một lần để tạo ~/.codex/config.toml.');
if (existsSync(config)) {
  const text = readFileSync(config, 'utf8');
  check('MCP bangviec trong Codex', /\[mcp_servers\.bangviec\]/.test(text), 'bang-viec-cli setup codex --port 3000');
}

const mcp = spawnSync('codex', ['mcp', 'list'], { encoding: 'utf8' });
check('codex mcp list', mcp.status === 0, 'Chạy codex mcp list và sửa MCP lỗi trước khi giao worker native.');

const memoryRoot = process.env.BANGVIEC_MEMORY_FILE
  ? join(process.env.BANGVIEC_MEMORY_FILE, '..')
  : join(homedir(), '.bangviec');
const queueHint = process.env.BANGVIEC_MEMORY_FILE
  ? join(memoryRoot, 'queue.json')
  : join(homedir(), '.bangviec', 'projects');
check('Kho project', existsSync(memoryRoot) || existsSync(queueHint), 'Khởi động server một lần để tạo kho ~/.bangviec/projects.');

const roots = process.env.BANGVIEC_CHECKOUT_ROOTS;
if (roots) {
  for (const root of roots.split(process.platform === 'win32' ? ';' : ':').filter(Boolean)) {
    check(`Checkout ${root}`, existsSync(root), `Sửa BANGVIEC_CHECKOUT_ROOTS: thiếu ${root}`);
  }
}

const runs = process.env.BANGVIEC_RUNS_DIR || join(homedir(), '.bangviec', 'runs');
console.log(`Runs: ${runs}`);

if (fails.length) {
  console.log('\nCách sửa:');
  for (const line of fails.filter(Boolean)) console.log(`- ${line}`);
  process.exit(1);
}
console.log('\nDoctor không sửa gì. Các kiểm tra chỉ đọc đã qua.');
