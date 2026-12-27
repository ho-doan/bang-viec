import type { Card, DeviationKind, TaskEvidence, TaskMemory } from '@/types/kanban';
import { createEmptyEvidence } from '@/lib/taskMeta';

export const deviationLabels: Record<DeviationKind, string> = {
  coordination: 'Điều phối',
  execution: 'Thực thi',
  workflow: 'Quy trình',
  revision: 'Làm lại',
};

export async function readTaskMemory(taskId: string, includeHistory = false): Promise<TaskMemory[]> {
  const params = new URLSearchParams({ taskId, includeHistory: String(includeHistory), limit: includeHistory ? '100' : '1' });
  const response = await fetch('/api/memory?' + params, { cache: 'no-store' });
  if (!response.ok) throw new Error('Không đọc được Bộ nhớ.');
  const { memories } = await response.json();
  if (!Array.isArray(memories)) throw new Error('Phản hồi Bộ nhớ không hợp lệ.');
  return memories.filter((m) => m.taskId === taskId);
}

export function currentEvidence(card: Card, memory = card.memory): TaskEvidence {
  const existing = !card.currentRunId || memory?.runId === card.currentRunId ? memory : null;
  const proofRun = card.evidenceRunId ?? card.memory?.runId;
  const current = !proofRun || proofRun === card.currentRunId;
  return {
    ...createEmptyEvidence(),
    ...(existing?.evidence ?? (current ? card.evidence : undefined)),
    ...(current ? card.evidenceEdits : undefined),
  };
}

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

  const existing = !card.currentRunId || card.memory?.runId === card.currentRunId ? card.memory : null;
  const recordedWorkflow = existing?.runId && existing.workflowSteps?.length ? existing : undefined;
  const steps = recordedWorkflow?.workflowSteps ?? (card.workflowSteps?.length ? card.workflowSteps : existing?.workflowSteps);
  const evidence = currentEvidence(card);

  return {
    id: overrides.id || existing?.id || `mem_${card.id}`,
    taskId: card.id,
    runId: overrides.runId ?? card.currentRunId ?? existing?.runId ?? null,
    ticketKey: overrides.ticketKey ?? card.ticketKey ?? null,
    title: overrides.title || card.title,
    repoUrl: overrides.repoUrl ?? card.repoUrl ?? null,
    taskBranch: overrides.taskBranch ?? existing?.taskBranch ?? card.agentBranch ?? card.taskBranch ?? null,
    labels: overrides.labels ?? labelNames,
    agentId: overrides.agentId ?? existing?.agentId ?? card.assignedAgentId ?? null,
    workSummary: overrides.workSummary ?? (existing?.workSummary || card.agentSummary || card.description || card.title),
    runStatus: existing?.runStatus,
    resultSummary: existing?.resultSummary,
    handoff: overrides.handoff ?? existing?.handoff ?? '',
    workflowId: overrides.workflowId ?? recordedWorkflow?.workflowId ?? card.workflowId ?? existing?.workflowId ?? null,
    workflowSteps: overrides.workflowSteps ?? steps?.map((step) => {
      const local = card.workflowSteps?.find((item) => item.id === step.id);
      if (recordedWorkflow && recordedWorkflow.workflowId === card.workflowId &&
          local?.runId === card.currentRunId && local?.updatedAt && local.updatedAt > (step.updatedAt || '')) {
        return { ...local };
      }
      return { ...step };
    }) ?? [],
    deviations: overrides.deviations ?? card.memory?.deviations ?? [],
    mermaidBefore: overrides.mermaidBefore ?? existing?.mermaidBefore ?? '',
    mermaidAfter: overrides.mermaidAfter ?? existing?.mermaidAfter ?? '',
    approach: overrides.approach ?? existing?.approach ?? approachDefault,
    decisionCriteria:
      overrides.decisionCriteria ?? existing?.decisionCriteria ?? criteriaDefault,
    flowBefore: overrides.flowBefore ?? existing?.flowBefore ?? '',
    flowAfter: overrides.flowAfter ?? existing?.flowAfter ?? '',
    lessons: overrides.lessons ?? existing?.lessons ?? '',
    evidence: {
      ...evidence,
      ...(overrides.evidence ?? {}),
    },
    revisionCount: overrides.revisionCount ?? card.revisionCount ?? existing?.revisionCount ?? 0,
    approvedAt: overrides.approvedAt ?? existing?.approvedAt ?? '',
    updatedAt: existing?.updatedAt || now,
  };
}

function fenced(language: string, text: string) {
  const ticks = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((s) => s.length + 1)));
  return `${ticks}${language}\n${text}\n${ticks}`;
}

export function formatMemoryMarkdown(memory: TaskMemory): string {
  const heading = memory.ticketKey ? `${memory.ticketKey} — ${memory.title}` : memory.title;
  const lines = [`# ${heading}`, ''];
  const add = (label: string, value?: string | null, indent = '') => {
    if (value) lines.push(`${indent}- **${label}** · ${value}`);
  };
  add('Task ID', memory.taskId);
  add('Run ID', memory.runId);
  add('Trạng thái lượt chạy', memory.runStatus);
  add('Kết quả', memory.resultSummary);
  add('Repository', memory.repoUrl);
  add('Nhánh thực hiện', memory.taskBranch);
  add('Agent', memory.agentId);
  add('Nhãn', memory.labels.join(', '));
  add('Số vòng sửa', String(memory.revisionCount ?? 0));
  add('Cập nhật', memory.updatedAt || memory.approvedAt);
  add('Đã duyệt', memory.approvedAt);
  lines.push(
    '', '## Công việc đã làm', memory.workSummary || memory.title,
    '', '## Cách thực hiện', memory.approach.trim() || '_Chưa ghi nhận._',
    '', '## Dựa vào điều kiện / lý do nào để sửa', memory.decisionCriteria.trim() || '_Chưa ghi nhận._',
  );
  if (memory.workflowSteps?.length) {
    lines.push('', '## Các bước thực hiện');
    add('Quy trình', memory.workflowId);
    memory.workflowSteps.forEach((s, i) => {
      lines.push('', `${i + 1}. **${s.title}** · ${s.status} · ${s.id}`);
      add('Công cụ', s.tool, '   ');
      add('Điều kiện', s.doneGate, '   ');
      add('Ghi chú', s.note, '   ');
      add('Bằng chứng', s.evidence, '   ');
      add('Ghi nhận', [s.updatedBy, s.updatedAt, s.runId].filter(Boolean).join(' · '), '   ');
    });
  }
  for (const [label, source, explanation] of [
    ['Flow trước khi sửa', memory.mermaidBefore, memory.flowBefore],
    ['Flow sau khi sửa', memory.mermaidAfter, memory.flowAfter],
  ]) {
    lines.push('', '## ' + label);
    if (source) lines.push('', fenced('mermaid', source.trim().replace(/^```mermaid\s*\n([\s\S]*?)\n```$/i, '$1')), '');
    lines.push(explanation?.trim() || '_Chưa ghi nhận._');
  }
  lines.push('', '## Bài học & lưu ý về sau', memory.lessons.trim() || '_Chưa ghi nhận._');
  if (memory.deviations?.length) {
    lines.push('', '## Sai lệch và phòng ngừa');
    for (const d of memory.deviations) {
      lines.push('', `### ${deviationLabels[d.kind]} · ${d.id}`);
      add('Ghi nhận', [d.runId, d.agentId, d.recordedAt].filter(Boolean).join(' · '));
      add('Dự kiến', d.expected);
      add('Thực tế', d.observed);
      add('Bằng chứng', d.evidence);
      add('Nguyên nhân', d.cause);
      add('Khắc phục', d.correction);
      add('Phòng ngừa', d.prevention);
      add('Kiểm tra lại', [d.verification || 'Chưa xác minh', d.verifiedRunId, d.verifiedAt].filter(Boolean).join(' · '));
    }
  }
  lines.push('', '## Bàn giao', memory.handoff || 'Kiểm tra lại trạng thái thẻ, nhánh, commit và các sai lệch chưa xác minh trước khi tiếp tục.');
  const ev = memory.evidence;
  if (ev && Object.values(ev).some(Boolean)) {
    lines.push('', '## Bằng chứng kiểm chứng');
    add('PR', ev.prUrl);
    add('Commit', ev.commit);
    add('Diff', ev.diffSummary);
    if (ev.diff) lines.push('', fenced('diff', ev.diff));
    add('Lệnh kiểm thử', ev.testCommand);
    if (ev.testExitCode != null) add('Mã thoát kiểm thử', String(ev.testExitCode));
    add('Commit khi ghi kết quả', ev.testedCommit);
    add('Ghi kết quả lúc', ev.testRecordedAt);
    if (ev.testStale) lines.push('', '**Kết quả kiểm thử đã cũ. Cần kiểm tra lại thay đổi hiện tại.**');
    if (ev.testLog) lines.push('', '### Log test', fenced('text', ev.testLog));
  }
  return lines.join('\n') + '\n';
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
