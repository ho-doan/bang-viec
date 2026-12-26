import { History } from 'lucide-react';
import type { ActivityItem, AgentLogEntry, Member } from '@/types/kanban';
import { formatRelativeTime } from '@/lib/date';

interface ActivitySectionProps {
  taskId: string;
  activities: ActivityItem[];
  agentLogs?: AgentLogEntry[];
  memberMap: Map<string, Member>;
}

interface TimelineRow {
  id: string;
  kind: 'activity' | 'log';
  actor: string;
  text: string;
  runId?: string | null;
  createdAt: string;
}

export function ActivitySection({
  taskId,
  activities,
  agentLogs = [],
  memberMap,
}: ActivitySectionProps) {
  const rows: TimelineRow[] = [
    ...activities.map((act) => ({
      id: act.id,
      kind: 'activity' as const,
      actor: memberMap.get(act.authorId)?.name || 'Thành viên',
      text: act.text,
      createdAt: act.createdAt,
    })),
    ...agentLogs.map((log) => ({
      id: log.id,
      kind: 'log' as const,
      actor: 'Agent Log',
      text: log.text,
      runId: log.runId,
      createdAt: log.createdAt,
    })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  if (rows.length === 0) return null;

  return (
    <section className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[12.5px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
          <History className="w-3.5 h-3.5" />
          <span>Timeline công việc & Log kỹ thuật</span>
        </h3>
        <span className="font-mono text-[11px] text-slate-400">taskId: {taskId}</span>
      </div>
      <ul className="space-y-2 border-l border-slate-200 dark:border-slate-800 pl-3 text-[12px] text-slate-600 dark:text-slate-400">
        {rows.slice(0, 14).map((row) => (
          <li key={row.id} className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <span
              className={`font-medium ${
                row.kind === 'log'
                  ? 'text-[#1E46B0] dark:text-blue-400'
                  : 'text-slate-800 dark:text-slate-200'
              }`}
            >
              {row.actor}
            </span>
            {row.runId && (
              <span className="font-mono text-[10.5px] text-slate-400">
                [{row.runId}]
              </span>
            )}
            <span className="flex-1 min-w-[160px]">{row.text}</span>
            <span className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
              {formatRelativeTime(row.createdAt)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
