import assert from 'node:assert/strict';
import test from 'node:test';
import { cliModeOf, nativeCliEnvironment, nativeWorkflowFilter, prepareNativeLaunch } from './worker-native.mjs';

test('native mode is the default and restricted stays explicit', () => {
  assert.equal(cliModeOf({}), 'native');
  assert.equal(cliModeOf({ cliMode: 'restricted' }), 'restricted');
});

test('native environment keeps Jira tokens and strips the bridge token', () => {
  const previous = process.env.JIRA_API_TOKEN;
  process.env.JIRA_API_TOKEN = 'jira-secret';
  process.env.AGENT_BRIDGE_TOKEN = 'bridge-secret';
  try {
    const env = nativeCliEnvironment({ HOME: '/tmp', AGENT_BRIDGE_TOKEN: 'bridge-secret' });
    assert.equal(env.JIRA_API_TOKEN, 'jira-secret');
    assert.equal(env.AGENT_BRIDGE_TOKEN, undefined);
    assert.equal(env.SSH_AUTH_SOCK, undefined);
  } finally {
    if (previous === undefined) delete process.env.JIRA_API_TOKEN;
    else process.env.JIRA_API_TOKEN = previous;
  }
});

test('native launch disables bangviec MCP and GitHub apps', () => {
  const launch = prepareNativeLaunch({
    cwd: '/tmp/clone', sourceRoot: '/tmp/source', readOnly: false, allowNetwork: true, env: {},
  });
  assert(launch.args.includes('--disable') && launch.args.includes('apps'));
  assert(launch.args.some((value) => String(value).includes('mcp_servers.bangviec.enabled=false')));
  assert(launch.args.some((value) => String(value).includes('sandbox_workspace_write.network_access=true')));
});

test('native workflow filter drops remote writes and unread tools', () => {
  const catalogs = new Map([['jira', [
    { name: 'jira_get', readOnly: true },
    { name: 'jira_transition', readOnly: false },
  ]]]);
  const args = nativeWorkflowFilter({
    servers: ['jira', 'bangviec'], catalogs, bindings: [], readOnly: true,
  });
  assert(args.some((value) => String(value).includes('mcp_servers.bangviec.enabled=false')));
  assert(args.some((value) => String(value).includes('mcp_servers.jira.enabled_tools=["jira_get"]')));
});
