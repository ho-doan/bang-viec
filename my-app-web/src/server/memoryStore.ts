import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { TaskEvidence, TaskMemory } from '@/types/kanban';
import { logTrace } from './logger';

const DATA_FILE = join(process.cwd(), '.bangviec-data', 'memories.json');

let loaded = false;
let memoryMap: Record<string, TaskMemory> = {};

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  try {
    if (existsSync(DATA_FILE)) {
      const raw = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
      if (raw && typeof raw === 'object' && Array.isArray(raw.memories)) {
        for (const item of raw.memories as TaskMemory[]) {
          if (item && typeof item.taskId === 'string') {
            memoryMap[item.taskId] = item;
          }
        }
      }
    }
  } catch (err) {
    logTrace('warn', 'memory.load_failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function persist() {
  try {
    const dir = dirname(DATA_FILE);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(
      DATA_FILE,
      JSON.stringify({ updatedAt: new Date().toISOString(), memories: Object.values(memoryMap) }, null, 2),
      'utf8'
    );
  } catch (err) {
    logTrace('warn', 'memory.persist_failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function listMemories(filters?: {
  q?: string;
  repo?: string;
  label?: string;
  limit?: number;
}): TaskMemory[] {
  ensureLoaded();
  let items = Object.values(memoryMap).sort((a, b) =>
    (b.updatedAt || b.approvedAt).localeCompare(a.updatedAt || a.approvedAt)
  );

  const q = (filters?.q || '').trim().toLowerCase();
  const repo = (filters?.repo || '').trim().toLowerCase();
  const label = (filters?.label || '').trim().toLowerCase();

  if (repo) {
    items = items.filter((m) => (m.repoUrl || '').toLowerCase().includes(repo));
  }
  if (label) {
    items = items.filter((m) => m.labels.some((l) => l.toLowerCase() === label));
  }
  if (q) {
    const tokens = q.split(/\s+/).filter(Boolean);
    items = items
      .map((m) => {
        const hay = [
          m.ticketKey,
          m.title,
          m.approach,
          m.decisionCriteria,
          m.flowBefore,
          m.flowAfter,
          m.lessons,
          m.labels.join(' '),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        const score = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
        return { m, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.m);
  }

  const limit = Math.max(1, Math.min(100, Number(filters?.limit || 50)));
  return items.slice(0, limit);
}

export function upsertMemory(input: {
  id?: string;
  taskId: string;
  runId?: string | null;
  ticketKey?: string | null;
  title: string;
  repoUrl?: string | null;
  taskBranch?: string | null;
  labels?: string[];
  agentId?: string | null;
  approach?: string;
  decisionCriteria?: string;
  flowBefore?: string;
  flowAfter?: string;
  lessons?: string;
  evidence?: Partial<TaskEvidence>;
  revisionCount?: number;
  approvedAt?: string;
}): TaskMemory {
  ensureLoaded();
  const now = new Date().toISOString();
  const taskId = input.taskId.trim().slice(0, 120);
  const existing = memoryMap[taskId];

  const record: TaskMemory = {
    id: (input.id || existing?.id || `mem_${taskId}`).slice(0, 140),
    taskId,
    runId: input.runId ?? existing?.runId ?? null,
    ticketKey: input.ticketKey !== undefined ? input.ticketKey : existing?.ticketKey ?? null,
    title: (input.title || existing?.title || taskId).trim().slice(0, 300),
    repoUrl: input.repoUrl !== undefined ? input.repoUrl : existing?.repoUrl ?? null,
    taskBranch: input.taskBranch !== undefined ? input.taskBranch : existing?.taskBranch ?? null,
    labels: Array.isArray(input.labels)
      ? input.labels.slice(0, 12).map((l) => String(l).trim()).filter(Boolean)
      : existing?.labels ?? [],
    agentId: input.agentId !== undefined ? input.agentId : existing?.agentId ?? null,
    approach: String(input.approach ?? existing?.approach ?? '').slice(0, 4000),
    decisionCriteria: String(input.decisionCriteria ?? existing?.decisionCriteria ?? '').slice(0, 4000),
    flowBefore: String(input.flowBefore ?? existing?.flowBefore ?? '').slice(0, 4000),
    flowAfter: String(input.flowAfter ?? existing?.flowAfter ?? '').slice(0, 4000),
    lessons: String(input.lessons ?? existing?.lessons ?? '').slice(0, 3000),
    evidence: {
      prUrl: String(input.evidence?.prUrl ?? existing?.evidence?.prUrl ?? '').slice(0, 500),
      diffSummary: String(input.evidence?.diffSummary ?? existing?.evidence?.diffSummary ?? '').slice(0, 1200),
      testLog: String(input.evidence?.testLog ?? existing?.evidence?.testLog ?? '').slice(0, 2000),
    },
    revisionCount:
      typeof input.revisionCount === 'number'
        ? input.revisionCount
        : existing?.revisionCount ?? 0,
    approvedAt: input.approvedAt || existing?.approvedAt || now,
    updatedAt: now,
  };

  memoryMap[taskId] = record;
  persist();
  logTrace('info', 'memory.upserted', {
    taskId: record.taskId,
    ticketKey: record.ticketKey,
    runId: record.runId,
    agentId: record.agentId,
    hasFlows: Boolean(record.flowBefore && record.flowAfter),
  });
  return record;
}
