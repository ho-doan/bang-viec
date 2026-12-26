import type { Label } from '@/types/kanban';

interface LabelTagProps {
  label: Label;
  size?: 'xs' | 'sm';
}

export function LabelTag({ label, size = 'sm' }: LabelTagProps) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        className={`${size === 'xs' ? 'w-1.5 h-1.5' : 'w-2 h-2'} rounded-[2px] shrink-0`}
        style={{ backgroundColor: label.color }}
        aria-hidden="true"
      />
      <span>{label.name}</span>
    </span>
  );
}
