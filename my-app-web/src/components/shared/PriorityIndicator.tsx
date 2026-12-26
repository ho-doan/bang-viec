import type { Priority } from '@/types/kanban';
import { PRIORITY_META } from '@/types/kanban';

interface PriorityIndicatorProps {
  priority: Priority;
  compact?: boolean;
  className?: string;
}

export function PriorityIndicator({
  priority,
  compact = false,
  className = '',
}: PriorityIndicatorProps) {
  const meta = PRIORITY_META[priority];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap ${meta.textClass} ${className}`}
    >
      <span
        className={`${compact ? 'w-1.5 h-1.5' : 'w-2 h-2'} rounded-full shrink-0`}
        style={{ backgroundColor: meta.dotColor }}
        aria-hidden="true"
      />
      <span>{compact ? meta.shortLabel : meta.label}</span>
    </span>
  );
}
