import type { Board, Deviation } from '@/types/kanban';
import { readTaskMemory } from './memory';
import { assignmentDrift, type BridgeTask } from './workflowReview';

// Publish only the new observations. Sending a cached note here can undo an MCP edit.
async function saveFindings(task: BridgeTask, findings: Deviation[]) {
  const [current] = await readTaskMemory(task.cardId);
  const missing = findings.filter((d) => !current?.deviations?.some((s) => s.id === d.id));
  if (!missing.length) return;
  const response = await fetch('/api/memory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      taskId: task.cardId, runId: task.runId, agentId: task.assignedAgentId,
      title: current?.runId === task.runId ? current.title : task.title,
      deviations: missing, expectedUpdatedAt: current?.updatedAt ?? '',
    }),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const { memory } = await response.json();
  if (memory?.taskId !== task.cardId || memory.runId !== task.runId ||
      !missing.every((d) => memory.deviations?.some((saved: Deviation) => saved.id === d.id))) {
    throw new Error('Chưa xác nhận được sai lệch.');
  }
}

// Two consecutive matching snapshots avoid treating a delayed claim event as a scope change.
export function createAssignmentMonitor() {
  let previous = new Map<string, string>();
  const recorded = new Set<string>();
  const saving = new Set<string>();
  return async (board: Board, tasks: BridgeTask[]) => {
    const current = new Map<string, string>();
    const writes: Promise<void>[] = [];
    for (const task of tasks) {
      const card = board.cards[task.cardId];
      if (!card || !task.runId) continue;
      const findings = assignmentDrift(card, board.id, task).filter((d) => {
        const signature = JSON.stringify([d.expected, d.evidence]);
        current.set(d.id, signature);
        return previous.get(d.id) === signature && !recorded.has(d.id);
      });
      const run = task.runId;
      if (!findings.length || saving.has(run)) continue;
      saving.add(run);
      writes.push(saveFindings(task, findings).then(() => {
        for (const d of findings) recorded.add(d.id);
      }).finally(() => saving.delete(run)));
    }
    previous = current;
    for (const id of recorded) if (!current.has(id)) recorded.delete(id);
    await Promise.all(writes);
  };
}
