import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const configKey = 'BANGVIEC_CODEX_ENV_MODULE';
const localEnv = new URL('../.env', import.meta.url);
const setting = (key, value) => ['-c', `${key}=${JSON.stringify(value)}`];

function mcpApprovalDefaults(args) {
  const configured = args.filter((_, index) => ['-c', '--config'].includes(args[index - 1]));
  const servers = new Set(configured.flatMap((value) => {
    const match = /^mcp_servers\.([\w-]+)\.(?:command|url)=/.exec(value);
    return match ? [match[1]] : [];
  }));
  return [...servers].flatMap((server) => {
    const key = `mcp_servers.${server}.default_tools_approval_mode`;
    return configured.some((value) => value.startsWith(key + '=')) ? [] : setting(key, 'writes');
  });
}

async function configuredModule() {
  return process.env[configKey] ?? await readFile(localEnv, 'utf8').then(
    (file) => parseEnv(file)[configKey] || '',
    (error) => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    },
  );
}

export async function prepareCodexToolchain({ cwd, env, readOnly, deadline, modulePath }) {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'bangviec-tools-'));
  const dispose = () => rm(directory, { recursive: true, force: true });
  const args = [];
  const notes = [];
  try {
    const shellEnv = {};
    if (!readOnly) {
      const cacheRoot = process.env.BANGVIEC_CACHE_DIR || join(homedir(), '.bangviec', 'cache');
      const cache = join(cacheRoot, 'xdg-cache');
      const state = join(cacheRoot, 'xdg-state');
      await Promise.all([mkdir(cache, { recursive: true }), mkdir(state, { recursive: true })]);
      Object.assign(shellEnv, { XDG_CACHE_HOME: cache, XDG_STATE_HOME: state });
      args.push('--add-dir', directory, '--add-dir', cacheRoot);
    }
    // Only machine configuration can select the preparation module.
    const path = (modulePath ?? await configuredModule()).trim();
    if (path) {
      if (!isAbsolute(path)) throw new Error(`${configKey} cần đường dẫn tuyệt đối.`);
      const { prepare } = await import(pathToFileURL(path));
      const result = await prepare({ cwd, directory, env: { ...env, ...shellEnv }, readOnly, deadline, setting });
      Object.assign(shellEnv, result?.env);
      args.push(...(result?.args ?? []));
      notes.push(...(result?.notes ?? []));
    }
    // Let Codex use the MCP tool's declared read-only annotation to decide when to ask.
    args.push(...mcpApprovalDefaults(args));
    for (const [key, value] of Object.entries(shellEnv)) {
      args.push(...setting(`shell_environment_policy.set.${key}`, value));
    }
    return { args, env: { ...env, ...shellEnv }, notes, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
