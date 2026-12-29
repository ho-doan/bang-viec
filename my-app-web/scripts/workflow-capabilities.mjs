import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isRemoteWriteTool, nativeWorkflowFilter } from './worker-native.mjs';

const exec = promisify(execFile);
const script = fileURLToPath(import.meta.url);
const rpcTimeout = 30_000;
const validName = (name) => typeof name === 'string' && /^[\w.-]{1,120}$/.test(name);

async function withCodex(cwd, env, work) {
  const child = spawn('codex', ['app-server', '--stdio'], {
    cwd, env, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  let sequence = 0;
  let closed = false;
  const fail = () => {
    closed = true;
    for (const entry of pending.values()) entry.finish(new Error('Codex app-server đã ngắt kết nối.'));
  };
  child.on('error', fail);
  child.on('exit', fail);
  child.stdin.on('error', fail);
  const send = (data) => child.stdin.write(JSON.stringify(data) + '\n');
  lines.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.id == null) return;
    if (message.method) {
      if (!closed) send({ id: message.id, error: { code: -32601, message: 'BảngViệc không trả lời yêu cầu tương tác của MCP.' } });
      return;
    }
    const entry = pending.get(message.id);
    if (message.error) entry?.finish(new Error('Codex từ chối thao tác MCP.'));
    else entry?.finish(null, message.result);
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    if (closed) return reject(new Error('Codex app-server đã ngắt kết nối.'));
    const id = ++sequence;
    const finish = (error, value) => {
      clearTimeout(timer);
      pending.delete(id);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error('Hết thời gian chờ Codex app-server.')), rpcTimeout);
    pending.set(id, { finish });
    send({ id, method, params });
  });
  try {
    await request('initialize', { clientInfo: { name: 'bangviec-workflow', version: '1' }, capabilities: { experimentalApi: true } });
    send({ method: 'initialized' });
    return await work(request);
  } finally {
    fail();
    lines.close();
    child.stdin.destroy();
    child.kill();
  }
}

async function installedServers(cwd, env) {
  const { stdout } = await exec('codex', ['mcp', 'list', '--json'], { cwd, env, timeout: 8000, maxBuffer: 2_000_000 });
  return JSON.parse(stdout).filter((server) => server.enabled && validName(server.name)).map((server) => server.name);
}

async function toolsFor(request, serverName) {
  const result = await request('mcpServerStatus/list', { serverName, detail: 'toolsAndAuthOnly' });
  const server = result?.data?.find((item) => item.name === serverName);
  if (!server || server.toolsError) throw new Error('Không đọc được danh sách công cụ MCP đã chọn.');
  return Object.values(server.tools ?? {}).filter((tool) => validName(tool.name)).map((tool) => ({
    name: tool.name,
    description: (tool.description ?? '').slice(0, 600),
    readOnly: tool.annotations?.readOnlyHint === true,
    inputSchema: tool.inputSchema ?? { type: 'object' },
  }));
}

async function skillsFor(request, cwd) {
  const result = await request('skills/list', { cwds: [cwd] });
  return (result?.data ?? []).flatMap((entry) => entry.skills ?? []).filter((skill) => skill.enabled && validName(skill.name));
}

export async function prepareWorkflowCapabilities(capabilities, cwd, env, preparing, options = {}) {
  const skills = capabilities?.skills ?? [];
  const bindings = capabilities?.mcp ?? [];
  if (!skills.length && !bindings.length) {
    if (!options.native) return { args: [], notes: [] };
    return nativeMachineScope(cwd, env, options.readOnly === true);
  }
  return withCodex(cwd, env, async (request) => {
    const installed = skills.length ? await skillsFor(request, cwd) : [];
    const notes = [];
    let skillSize = 0;
    for (const name of skills) {
      const skill = installed.find((entry) => entry.name === name);
      if (!skill) throw new Error(`Không tìm thấy skill đã gắn: ${name}.`);
      const instructions = await readFile(skill.path, 'utf8').catch(() => null);
      if (!instructions) throw new Error(`Không đọc được skill đã gắn: ${name}.`);
      skillSize += instructions.length;
      if (skillSize > 48_000) throw new Error('Nội dung các skill đã gắn vượt dung lượng của một lượt.');
      notes.push(`Áp dụng skill $${skill.name} trong phạm vi đã cấp cho lượt chạy.\n${instructions}`);
    }
    const names = [...new Set(bindings.map(({ server }) => server))];
    const catalogs = new Map(await Promise.all(names.map(async (server) => [server, await toolsFor(request, server)])));
    const read = [];
    const actions = [];
    for (const binding of bindings) {
      const tool = catalogs.get(binding.server)?.find((item) => item.name === binding.tool);
      if (!tool) throw new Error(`Không tìm thấy công cụ MCP đã gắn: ${binding.server}.${binding.tool}.`);
      if (binding.access === 'approval' || (options.native && isRemoteWriteTool(binding.tool) && !tool.readOnly)) {
        actions.push({ ...binding, access: 'approval', description: tool.description, inputSchema: tool.inputSchema });
      } else if (options.native) {
        read.push({ server: binding.server, tool: binding.tool });
      } else {
        if (!tool.readOnly) throw new Error(`MCP chưa xác nhận công cụ chỉ đọc: ${binding.server}.${binding.tool}.`);
        read.push({ server: binding.server, tool: binding.tool });
      }
    }
    const args = options.native ? [] : ['--disable', 'apps', '--disable', 'plugins'];
    if (options.native) {
      const installed = await installedServers(cwd, env).catch(() => names);
      const servers = [...new Set([...installed, ...names])];
      const allCatalogs = new Map(catalogs);
      await Promise.all(servers.filter((server) => !allCatalogs.has(server)).map(async (server) => {
        try {
          allCatalogs.set(server, await toolsFor(request, server));
        } catch {
          allCatalogs.set(server, []);
        }
      }));
      args.push(...nativeWorkflowFilter({
        servers, catalogs: allCatalogs, bindings, readOnly: options.readOnly === true,
      }));
      notes.push('Quy trình lọc MCP trên CLI native. Tool đọc và tool ghi cục bộ đã gắn chạy trong lượt. Tool đổi ticket, tạo PR hoặc ghi bảng vẫn chờ duyệt.');
    } else if (read.length) {
      const config = (name, value) => ['-c', `mcp_servers.bangviec_workflow.${name}=${JSON.stringify(value)}`];
      args.push(...config('command', process.execPath),
        ...config('args', [script, 'proxy', JSON.stringify(read)]),
        ...config('default_tools_approval_mode', 'writes'),
        ...config('startup_timeout_sec', 30),
        ...config('tool_timeout_sec', 60));
      notes.push('Dùng MCP bangviec_workflow cho các công cụ chỉ đọc mà quy trình đã gắn.');
    }
    if (actions.length && !preparing) {
      notes.push('Ghi thao tác từ xa cần người dùng duyệt trong mảng actions của BANGVIEC_REPORT. Mỗi phần tử gồm server, tool, title và arguments. Dùng đúng công cụ và schema bên dưới, ghi đúng đối tượng và nội dung cần gửi. Dùng mảng rỗng khi không có thao tác. Worker chuyển bản nháp cho người duyệt.\n' +
        JSON.stringify(actions));
    }
    return { args, notes, actions: preparing ? [] : actions };
  });
}

async function nativeMachineScope(cwd, env, readOnly) {
  const servers = await installedServers(cwd, env).catch(() => []);
  if (!servers.length) {
    return {
      args: [],
      notes: ['Lượt native dùng MCP máy. Worker vẫn tắt MCP bangviec và tool ghi từ xa khi đọc được danh mục.'],
    };
  }
  return withCodex(cwd, env, async (request) => {
    const catalogs = new Map(await Promise.all(servers.map(async (server) => {
      try {
        return [server, await toolsFor(request, server)];
      } catch {
        return [server, []];
      }
    })));
    return {
      args: nativeWorkflowFilter({ servers, catalogs, bindings: [], readOnly }),
      notes: ['Lượt native lọc MCP máy: giữ tool đọc, tắt bangviec và tool đổi ticket, tạo PR hoặc ghi bảng.'],
    };
  });
}

async function threadFor(request, cwd) {
  const { thread } = await request('thread/start', { cwd, ephemeral: true, sandbox: 'read-only' });
  return thread.id;
}

async function inventory(input, cwd, env) {
  const servers = await installedServers(cwd, env);
  if (input.server && !servers.includes(input.server)) throw new Error('MCP chưa được bật trên máy chạy.');
  return withCodex(cwd, env, async (request) => {
    if (input.server) return { tools: await toolsFor(request, input.server) };
    const skills = (await skillsFor(request, cwd)).map(({ name, description }) => ({ name, description: description.slice(0, 300) }));
    return { servers, skills: [...new Map(skills.map((skill) => [skill.name, skill])).values()] };
  });
}

async function execute(input, cwd, env) {
  if (!validName(input.server) || !validName(input.tool)) throw new Error('Công cụ MCP không hợp lệ.');
  return withCodex(cwd, env, async (request) => {
    const tool = (await toolsFor(request, input.server)).find(({ name }) => name === input.tool);
    if (!tool) throw new Error('Công cụ MCP không còn khả dụng.');
    const threadId = await threadFor(request, cwd);
    const result = await request('mcpServer/tool/call', {
      threadId, server: input.server, tool: input.tool, arguments: input.arguments,
    });
    const ok = Boolean(result && !result.isError && Array.isArray(result.content));
    return { ok, receiptUrl: ok ? receiptUrl(result) : undefined };
  });
}

function receiptUrl(result) {
  const values = [result.structuredContent, ...result.content.flatMap((entry) => {
    if (entry?.type !== 'text' || typeof entry.text !== 'string') return [];
    try { return [JSON.parse(entry.text)]; } catch { return []; }
  })];
  for (const value of values) {
    for (const entry of [value, value?.comment, value?.review]) {
      for (const candidate of [entry?.htmlUrl, entry?.html_url, entry?.url]) {
        if (typeof candidate !== 'string' || candidate.length > 2048) continue;
        try {
          const url = new URL(candidate);
          if (url.protocol !== 'https:' || url.username || url.password) continue;
          url.search = '';
          return url.href;
        } catch { /* Ignore values that are not external URLs. */ }
      }
    }
  }
}

async function proxy(bindings, cwd, env) {
  return withCodex(cwd, env, async (request) => {
    const names = [...new Set(bindings.map(({ server }) => server))];
    const catalogs = new Map(await Promise.all(names.map(async (server) => [server, await toolsFor(request, server)])));
    const tools = new Map(bindings.flatMap(({ server, tool }, index) => {
      const item = catalogs.get(server)?.find(({ name, readOnly }) => name === tool && readOnly);
      return item ? [[`read_${index + 1}`, { server, tool, item }]] : [];
    }));
    let thread;
    const handlers = {
      initialize: (params) => ({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'bangviec-workflow', version: '1' } }),
      ping: () => ({}),
      'tools/list': () => ({ tools: [...tools].map(([name, entry]) => ({
        name, description: `${entry.server}.${entry.tool}. ${entry.item.description}`,
        inputSchema: entry.item.inputSchema, annotations: { readOnlyHint: true },
      })) }),
      async 'tools/call'(params) {
        const entry = tools.get(params.name);
        if (!entry) throw new Error('Công cụ không thuộc phạm vi đọc của quy trình.');
        thread ??= threadFor(request, cwd);
        return request('mcpServer/tool/call', {
          threadId: await thread, server: entry.server, tool: entry.tool, arguments: params.arguments ?? {},
        });
      },
    };
    for await (const line of createInterface({ input: process.stdin })) {
      let call;
      try { call = JSON.parse(line); } catch { continue; }
      if (call.id == null) continue;
      try {
        if (!Object.hasOwn(handlers, call.method)) throw new Error('MCP method không được hỗ trợ.');
        const result = await handlers[call.method](call.params ?? {});
        console.log(JSON.stringify({ jsonrpc: '2.0', id: call.id, result }));
      } catch {
        console.log(JSON.stringify({ jsonrpc: '2.0', id: call.id, error: { code: -32603, message: 'Không thực hiện được yêu cầu đọc MCP.' } }));
      }
    }
  });
}

if (process.argv[1] === script) {
  const mode = process.argv[2];
  try {
    if (mode === 'proxy') {
      await proxy(JSON.parse(process.argv[3]), process.cwd(), process.env);
    } else if (mode === 'inventory' || mode === 'execute') {
      process.stdin.setEncoding('utf8');
      let input = '';
      for await (const chunk of process.stdin) {
        input += chunk;
        if (input.length > 64_000) throw new Error('Yêu cầu công cụ quá dài.');
      }
      const operation = mode === 'inventory' ? inventory : execute;
      console.log(JSON.stringify(await operation(JSON.parse(input), process.cwd(), process.env)));
    } else {
      throw new Error('Chế độ công cụ không hợp lệ.');
    }
  } catch {
    process.exitCode = 1;
  }
}
