import type { Card, TaskMemory } from '@/types/kanban';
import { createEmptyEvidence } from '@/lib/taskMeta';

export function createMemoryFromCard(
  card: Card,
  labelNames: string[],
  overrides: Partial<TaskMemory> = {}
): TaskMemory {
  const now = new Date().toISOString();
  const stepNotes = (card.workflowSteps ?? [])
    .filter((s) => s.status === 'done' && (s.note || s.evidence))
    .map((s) => `- ${s.title}: ${[s.note, s.evidence].filter(Boolean).join(' · ')}`)
    .join('\n');

  const approachDefault = [card.agentSummary, stepNotes].filter(Boolean).join('\n').trim();
  const criteriaDefault = [
    card.acceptanceCriteria?.trim(),
    card.decisionAnswer ? `Quyết định đã chốt: ${card.decisionAnswer}` : '',
    card.revisionFeedback ? `Đã xử lý góp ý vòng sửa: ${card.revisionFeedback}` : '',
  ]
    .filter(Boolean)
    .join('\n')
    .trim();

  const existing = card.memory;

  return {
    id: overrides.id || existing?.id || `mem_${card.id}`,
    taskId: card.id,
    runId: overrides.runId ?? card.currentRunId ?? existing?.runId ?? null,
    ticketKey: overrides.ticketKey ?? card.ticketKey ?? null,
    title: overrides.title || card.title,
    repoUrl: overrides.repoUrl ?? card.repoUrl ?? null,
    taskBranch: overrides.taskBranch ?? card.taskBranch ?? card.agentBranch ?? null,
    labels: overrides.labels ?? labelNames,
    agentId: overrides.agentId ?? card.assignedAgentId ?? existing?.agentId ?? null,
    approach: overrides.approach ?? existing?.approach ?? approachDefault,
    decisionCriteria:
      overrides.decisionCriteria ?? existing?.decisionCriteria ?? criteriaDefault,
    flowBefore: overrides.flowBefore ?? existing?.flowBefore ?? '',
    flowAfter: overrides.flowAfter ?? existing?.flowAfter ?? '',
    lessons: overrides.lessons ?? existing?.lessons ?? '',
    evidence: {
      ...createEmptyEvidence(),
      ...(card.evidence ?? {}),
      ...(overrides.evidence ?? {}),
    },
    revisionCount: overrides.revisionCount ?? card.revisionCount ?? existing?.revisionCount ?? 0,
    approvedAt: overrides.approvedAt || existing?.approvedAt || now,
    updatedAt: now,
  };
}

export function formatMemoryMarkdown(memory: TaskMemory): string {
  const heading = memory.ticketKey ? `${memory.ticketKey} — ${memory.title}` : memory.title;
  const lines: string[] = [
    `# ${heading}`,
    '',
    `- **Task ID**: \`${memory.taskId}\``,
    memory.runId ? `- **Run ID**: \`${memory.runId}\`` : '',
    memory.repoUrl ? `- **Repository**: \`${memory.repoUrl}\`` : '',
    memory.taskBranch ? `- **Nhánh thực hiện**: \`${memory.taskBranch}\`` : '',
    memory.agentId ? `- **Agent**: \`${memory.agentId}\`` : '',
    memory.labels.length > 0 ? `- **Nhãn**: ${memory.labels.join(', ')}` : '',
    `- **Số vòng sửa**: ${memory.revisionCount ?? 0}`,
    `- **Ngày lưu**: ${memory.approvedAt.slice(0, 10)}`,
    '',
    '## Cách thực hiện',
    memory.approach.trim() || '_Chưa ghi nhận._',
    '',
    '## Dựa vào điều kiện / lý do nào để sửa',
    memory.decisionCriteria.trim() || '_Chưa ghi nhận._',
    '',
    '## Flow trước khi sửa',
    memory.flowBefore.trim() || '_Chưa ghi nhận._',
    '',
    '## Flow sau khi sửa',
    memory.flowAfter.trim() || '_Chưa ghi nhận._',
    '',
    '## Bài học & lưu ý về sau',
    memory.lessons.trim() || '_Chưa ghi nhận._',
  ];

  const ev = memory.evidence;
  if (ev && (ev.prUrl || ev.diffSummary || ev.testLog)) {
    lines.push(
      '',
      '## Bằng chứng kiểm chứng',
      ev.prUrl ? `- **PR**: ${ev.prUrl}` : '',
      ev.diffSummary ? `- **Diff**: ${ev.diffSummary}` : '',
      ev.testLog ? `- **Log test**: \`${ev.testLog}\`` : ''
    );
  }

  return `${lines.filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n')}\n`;
}

export function downloadMemoryMarkdown(memory: TaskMemory): void {
  const md = formatMemoryMarkdown(memory);
  const slug = (memory.ticketKey || memory.taskId)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-');
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `decision-${slug}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
