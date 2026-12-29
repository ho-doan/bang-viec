import { useEffect, useState } from 'react';
import { useAppDispatch } from '@/store/hooks';
import { updateWorkflowMeta } from '@/store/workflowSlice';
import type { WorkflowTemplate, WorkflowTool } from '@/types/kanban';

interface Inventory {
  skills: { name: string; description: string }[];
  servers: string[];
}

interface InstalledTool {
  name: string;
  readOnly: boolean;
}

const empty = { skills: [], mcp: [] };
const api = '/api/workflow-capabilities';
const input = 'h-9 min-w-0 rounded-md border border-slate-200 bg-white px-2 text-sm dark:border-slate-700 dark:bg-slate-900';

async function load<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Không tải được công cụ đã cài trên máy chạy.');
  return response.json();
}

export function WorkflowCapabilitiesPanel({ workflow }: { workflow: WorkflowTemplate }) {
  const dispatch = useAppDispatch();
  const [open, setOpen] = useState(false);
  const [inventory, setInventory] = useState<Inventory>();
  const [tools, setTools] = useState<InstalledTool[]>([]);
  const [server, setServer] = useState('');
  const [toolName, setToolName] = useState('');
  const [skill, setSkill] = useState('');
  const [inventError, setInventError] = useState('');
  const [toolsError, setToolsError] = useState('');
  const selected = workflow.capabilities ?? empty;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    load<Inventory>(api, controller.signal).then(setInventory).catch(() => {
      if (!controller.signal.aborted) setInventError('Không tải được danh sách skill và MCP.');
    });
    return () => controller.abort();
  }, [open]);

  useEffect(() => {
    if (!open || !server) return;
    const controller = new AbortController();
    load<{ tools: InstalledTool[] }>(`${api}?${new URLSearchParams({ server })}`, controller.signal)
      .then((result) => setTools(result.tools)).catch(() => {
        if (!controller.signal.aborted) setToolsError('Không đọc được công cụ từ MCP này.');
      });
    return () => controller.abort();
  }, [open, server]);

  const update = (patch: Partial<typeof selected>) =>
    dispatch(updateWorkflowMeta({ workflowId: workflow.id, capabilities: { ...selected, ...patch } }));
  const tool = tools.find((entry) => entry.name === toolName);
  const addTool = () => {
    if (!tool || selected.mcp.some((entry) => entry.server === server && entry.tool === tool.name)) return;
    const binding: WorkflowTool = { server, tool: tool.name, access: tool.readOnly ? 'read' : 'approval' };
    update({ mcp: [...selected.mcp, binding] });
    setToolName('');
  };

  return (
    <details className="border-b border-slate-100 px-4 py-3 dark:border-slate-800 sm:px-5" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium">MCP và skill {selected.skills.length + selected.mcp.length > 0 && `· ${selected.skills.length + selected.mcp.length} đã gắn`}</summary>
      <div className="mt-3 space-y-3 text-sm">
        {!inventory && !inventError && <p className="text-slate-500" role="status">Đang đọc cấu hình Codex trên máy chạy…</p>}
        {inventError && <p className="text-rose-600" role="alert">{inventError}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Skill đã cài" className={input} value={skill} onChange={(event) => setSkill(event.target.value)}>
            <option value="">Chọn skill</option>
            {inventory?.skills.filter(({ name }) => !selected.skills.includes(name)).map(({ name }) => <option key={name}>{name}</option>)}
          </select>
          <button type="button" className="rounded border px-3 py-1.5 disabled:opacity-40" disabled={!skill || selected.skills.length >= 20}
            onClick={() => { update({ skills: [...selected.skills, skill] }); setSkill(''); }}>Gắn skill</button>
        </div>
        <div className="flex flex-wrap gap-2">
          {selected.skills.map((name) => (
            <button key={name} type="button" className="rounded bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800"
              onClick={() => update({ skills: selected.skills.filter((item) => item !== name) })} aria-label={`Gỡ skill ${name}`}>{name} ×</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="MCP đã cài" className={input} value={server} onChange={(event) => { setServer(event.target.value); setToolName(''); setTools([]); setToolsError(''); }}>
            <option value="">Chọn MCP</option>
            {inventory?.servers.map((name) => <option key={name}>{name}</option>)}
          </select>
          <select aria-label="Công cụ MCP" className={input} value={toolName} disabled={!server} onChange={(event) => setToolName(event.target.value)}>
            <option value="">Chọn công cụ</option>
            {tools.filter(({ name }) => !selected.mcp.some((entry) => entry.server === server && entry.tool === name))
              .map((entry) => <option key={entry.name} value={entry.name}>{entry.name} · {entry.readOnly ? 'Chỉ đọc' : 'Chờ duyệt'}</option>)}
          </select>
          <button type="button" className="rounded border px-3 py-1.5 disabled:opacity-40" disabled={!tool || selected.mcp.length >= 30} onClick={addTool}>Gắn công cụ</button>
        </div>
        {toolsError && <p role="alert" className="text-rose-600">{toolsError}</p>}
        {selected.mcp.length > 0 && <ul className="space-y-1">
          {selected.mcp.map((entry) => (
            <li key={`${entry.server}/${entry.tool}`} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="break-all font-mono text-xs">{entry.server}.{entry.tool}</span>
              <span className="text-xs text-slate-500">{entry.access === 'read' ? 'Chỉ đọc' : 'Chờ duyệt'}</span>
              <button type="button" className="text-xs text-slate-600 underline dark:text-slate-300" aria-label={`Gỡ ${entry.server}.${entry.tool}`}
                onClick={() => update({ mcp: selected.mcp.filter((item) => item.server !== entry.server || item.tool !== entry.tool) })}>Gỡ</button>
            </li>
          ))}
        </ul>}
      </div>
    </details>
  );
}
