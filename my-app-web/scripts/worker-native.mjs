import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const blockedPlugin = /computer-use|chrome|browser|unified-computer-use/i;
const remoteWriteTool = /^(jira_|github_|gitlab_|assignment_|save_|claim_|complete_|ingest_|sync_|stop_|update_|post_|approve_|worklog|mattermost_)/i;

export function cliModeOf(profile) {
  const override = process.env.BANGVIEC_CLI_MODE;
  if (override === 'restricted' || override === 'native') return override;
  return profile?.cliMode === 'restricted' ? 'restricted' : 'native';
}

export function nativeCliEnvironment(base) {
  const extra = [
    'JIRA_API_TOKEN', 'JIRA_BASE_URL', 'JIRA_URL', 'JIRA_USER', 'JIRA_EMAIL',
    'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
    'JAVA_HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'FLUTTER_ROOT',
  ];
  const env = { ...base };
  for (const key of extra) {
    if (process.env[key] && process.env[key] !== process.env.AGENT_BRIDGE_TOKEN) env[key] = process.env[key];
  }
  if (!env.CODEX_HOME) {
    const home = join(homedir(), '.codex');
    env.CODEX_HOME = home;
  }
  for (const name of mcpEnvVars(env.CODEX_HOME)) {
    if (process.env[name] && process.env[name] !== process.env.AGENT_BRIDGE_TOKEN) env[name] = process.env[name];
  }
  delete env.AGENT_BRIDGE_TOKEN;
  delete env.SSH_AUTH_SOCK;
  return env;
}

export function prepareNativeLaunch({ cwd, sourceRoot, readOnly, allowNetwork, env }) {
  const config = readCodexConfig(env.CODEX_HOME);
  const args = [
    '--disable', 'apps',
    ...setting('mcp_servers.bangviec.enabled', false),
  ];
  for (const plugin of pluginNames(config)) {
    if (blockedPlugin.test(plugin)) args.push(...setting(`plugins.${plugin}.enabled`, false));
  }
  if (sourceTrusted(config, sourceRoot) && cwd) {
    args.push(...setting(`projects.${cwd}.trust_level`, 'trusted'));
  }
  if (!readOnly && allowNetwork) {
    args.push(...setting('sandbox_workspace_write.network_access', true));
  }
  const notes = [
    'Lượt native nạp MCP, skill và approval_mode từ cấu hình máy. Worker tắt MCP bangviec, GitHub apps và plugin điều khiển trình duyệt hoặc máy.',
  ];
  if (!readOnly && allowNetwork) {
    notes.push('Mạng sandbox được mở để MCP và lệnh cài đặt hoặc kiểm thử chạy được. Không push, không merge.');
  }
  return { args, notes };
}

export function nativeWorkflowFilter({ servers, catalogs, bindings, readOnly }) {
  const args = [];
  const allowedServers = new Set(bindings.map(({ server }) => server));
  for (const server of servers) {
    if (server === 'bangviec' || (allowedServers.size && !allowedServers.has(server))) {
      args.push(...setting(`mcp_servers.${server}.enabled`, false));
    }
  }
  for (const server of allowedServers.size ? allowedServers : servers) {
    if (server === 'bangviec') continue;
    const tools = catalogs.get(server) ?? [];
    const bound = bindings.filter((binding) => binding.server === server);
    const enabled = tools.filter((tool) => {
      if (readOnly && !tool.readOnly) return false;
      if (remoteWriteTool.test(tool.name) && !tool.readOnly) return false;
      if (!bound.length) return true;
      return bound.some((binding) => binding.tool === tool.name && (binding.access !== 'approval' || tool.readOnly));
    }).map((tool) => tool.name);
    if (enabled.length) args.push(...setting(`mcp_servers.${server}.enabled_tools`, enabled));
    else args.push(...setting(`mcp_servers.${server}.enabled`, false));
  }
  return args;
}

export function isRemoteWriteTool(name) {
  return remoteWriteTool.test(name);
}

function setting(key, value) {
  return ['-c', `${key}=${JSON.stringify(value)}`];
}

function readCodexConfig(codexHome) {
  const file = join(isAbsolute(codexHome || '') ? codexHome : join(homedir(), '.codex'), 'config.toml');
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function mcpEnvVars(codexHome) {
  const text = readCodexConfig(codexHome);
  return [...text.matchAll(/env_vars\s*=\s*\[([^\]]*)\]/g)].flatMap((match) =>
    [...match[1].matchAll(/"([A-Z0-9_]+)"/g)].map((entry) => entry[1]),
  );
}

function pluginNames(config) {
  return [...config.matchAll(/\[plugins\."([^"]+)"\]/g)].map((match) => match[1]);
}

function sourceTrusted(config, sourceRoot) {
  if (!sourceRoot) return false;
  const escaped = sourceRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const block = new RegExp(`\\[projects\\."${escaped}"\\][^\\[]*trust_level\\s*=\\s*"([^"]+)"`);
  const level = block.exec(config)?.[1];
  return level !== 'untrusted';
}
