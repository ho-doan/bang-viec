import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const web = join(root, 'my-app-web');
const rust = join(root, 'my-flow-server');
const destination = resolve(process.argv[2] ?? join(root, 'release'));
const target = process.env.BANGVIEC_CLI_TARGET;
const crossTargets = {
  'x86_64-apple-darwin': ['macos', 'x64'],
  'aarch64-apple-darwin': ['macos', 'arm64'],
  'x86_64-pc-windows-gnu': ['windows', 'x64'],
  'x86_64-pc-windows-msvc': ['windows', 'x64'],
};
const hostOs = { darwin: 'macos', win32: 'windows', linux: 'linux' }[process.platform];
const [os, architecture] = target ? crossTargets[target] ?? [] : [hostOs, process.arch];
if (!os || !['x64', 'arm64'].includes(architecture)) throw new Error('Unsupported release target');
const windows = os === 'windows';
const suffix = windows ? '.exe' : '';
const run = (command, args, cwd, env = process.env) => execFileSync(command, args, { cwd, env, stdio: 'inherit' });

if (process.env.BANGVIEC_REUSE_WEB !== '1') {
  run('bun', ['install', '--frozen-lockfile'], web);
  const astro = join(web, 'node_modules/astro');
  const astroBin = JSON.parse(readFileSync(join(astro, 'package.json'), 'utf8')).bin;
  run(process.execPath, [join(astro, typeof astroBin === 'string' ? astroBin : astroBin.astro), 'build'], web);
}
run('cargo', ['build', '--locked', '--release', '-p', 'bangviec-app-server', '-p', 'bangviec-mcp',
  '--features', 'bangviec-app-server/embedded-web', ...(target ? ['--target', target] : [])], rust);

mkdirSync(destination, { recursive: true });
const archive = join(destination, `bang-viec-${os}-${architecture}.${windows ? 'zip' : 'tar.gz'}`);
const staging = mkdtempSync(join(tmpdir(), 'bang-viec-release-'));
try {
  const workerWeb = join(staging, 'runtime/my-app-web');
  const workerScripts = join(workerWeb, 'scripts');
  mkdirSync(workerScripts, { recursive: true });
  mkdirSync(join(workerWeb, 'node_modules'), { recursive: true });
  mkdirSync(join(staging, 'runtime/my-flow-server'), { recursive: true });
  const binaries = join(rust, 'target', target ?? '', 'release');
  cpSync(join(binaries, `bangviec-app-server${suffix}`), join(staging, `bang-viec-cli${suffix}`));
  cpSync(join(binaries, `bangviec-mcp${suffix}`), join(staging, `bangviec-mcp${suffix}`));
  for (const name of ['agent-worker.mjs', 'worker-checkout.mjs', 'worker-runner.mjs', 'worker-report.mjs', 'worker-toolchain.mjs', 'workflow-capabilities.mjs', 'perplexity', 'gemini']) {
    cpSync(join(web, 'scripts', name), join(workerScripts, name), { recursive: true });
  }
  cpSync(join(web, 'node_modules/playwright-core'), join(workerWeb, 'node_modules/playwright-core'), { recursive: true, dereference: true });
  cpSync(join(rust, 'SERVER-TEST-REVIEW.md'), join(staging, 'runtime/my-flow-server/SERVER-TEST-REVIEW.md'));
  cpSync(join(root, 'INSTALL.md'), join(staging, 'INSTALL.md'));
  if (os === hostOs && architecture === process.arch) {
    run(join(staging, `bang-viec-cli${suffix}`), ['--version'], staging);
  }
  if (windows && process.platform === 'win32') {
    run('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Compress-Archive -Path * -DestinationPath $env:BANGVIEC_ARCHIVE -Force'], staging, { ...process.env, BANGVIEC_ARCHIVE: archive });
  } else if (windows) {
    run('zip', ['-q', '-r', archive, '.'], staging);
  } else {
    run('tar', ['-czf', archive, '-C', staging, '.'], root);
  }
  const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
  writeFileSync(`${archive}.sha256`, `${digest}\n`);
  console.log(archive);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
