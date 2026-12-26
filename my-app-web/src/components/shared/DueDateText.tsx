import { Calendar } from 'lucide-react';
import { getDueStatus, getDueStatusLabel, type DueStatus } from '@/lib/date';

const STATUS_CLASSES: Record<DueStatus, string> = {
  none: '',
  completed: 'text-emerald-700 dark:text-emerald-400',
  overdue: 'text-red-700 dark:text-red-400 font-medium',
  today: 'text-amber-700 dark:text-amber-400 font-medium',
  soon: 'text-amber-700 dark:text-amber-400',
  upcoming: 'text-slate-500 dark:text-slate-400',
};

interface DueDateTextProps {
  dueDate: string | null;
  completed: boolean;
  showIcon?: boolean;
  className?: string;
}

export function DueDateText({
  dueDate,
  completed,
  showIcon = false,
  className = '',
}: DueDateTextProps) {
  if (!dueDate) return null;
  const status = getDueStatus(dueDate, completed);
  return (
    <span
      className={`inline-flex items-center gap-1 tabular-nums whitespace-nowrap ${STATUS_CLASSES[status]} ${className}`}
    >
      {showIcon && <Calendar className="w-3 h-3 shrink-0" />}
      <span>{getDueStatusLabel(status, dueDate)}</span>
    </span>
  );
}
