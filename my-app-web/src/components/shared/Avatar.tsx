import { useState } from 'react';
import type { Member } from '@/types/kanban';

interface AvatarProps {
  member: Member;
  size?: 'xs' | 'sm' | 'md';
  ring?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-5 h-5 text-[10px]',
  sm: 'w-6 h-6 text-[11px]',
  md: 'w-8 h-8 text-xs',
};

export function Avatar({ member, size = 'sm', ring = false }: AvatarProps) {
  const [failed, setFailed] = useState(false);

  return (
    <span
      title={`${member.name} — ${member.role}`}
      className={`inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 font-semibold text-white select-none ${
        SIZE_CLASSES[size]
      } ${ring ? 'ring-2 ring-white dark:ring-[#151B28]' : ''}`}
      style={{ backgroundColor: member.tone }}
    >
      {member.avatarUrl && !failed ? (
        <img
          src={member.avatarUrl}
          alt={member.name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
          loading="lazy"
        />
      ) : (
        member.initials
      )}
    </span>
  );
}

interface AvatarStackProps {
  members: Member[];
  max?: number;
  size?: 'xs' | 'sm';
}

export function AvatarStack({ members, max = 3, size = 'xs' }: AvatarStackProps) {
  if (members.length === 0) return null;
  const shown = members.slice(0, max);
  const rest = members.length - shown.length;

  return (
    <div className="flex items-center -space-x-1.5 shrink-0">
      {shown.map((m) => (
        <Avatar key={m.id} member={m} size={size} ring />
      ))}
      {rest > 0 && (
        <span
          className={`inline-flex items-center justify-center rounded-full font-medium tabular-nums bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 ring-2 ring-white dark:ring-[#151B28] ${
            SIZE_CLASSES[size]
          }`}
        >
          +{rest}
        </span>
      )}
    </div>
  );
}
