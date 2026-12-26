export function toISODate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function offsetDateISO(offsetDays: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return toISODate(d);
}

export function parseLocalDate(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function formatShortDate(isoDate: string | null): string {
  if (!isoDate) return '';
  const date = parseLocalDate(isoDate);
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  const day = date.getDate();
  const month = date.getMonth() + 1;
  return sameYear ? `${day} thg ${month}` : `${day}/${month}/${date.getFullYear()}`;
}

export function formatRelativeTime(isoTimestamp: string): string {
  const diffMs = Date.now() - new Date(isoTimestamp).getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Vừa xong';
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} giờ trước`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays} ngày trước`;
  const d = new Date(isoTimestamp);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}

export type DueStatus = 'none' | 'completed' | 'overdue' | 'today' | 'soon' | 'upcoming';

export function getDueStatus(dueDate: string | null, completed: boolean): DueStatus {
  if (!dueDate) return 'none';
  if (completed) return 'completed';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = parseLocalDate(dueDate);
  due.setHours(0, 0, 0, 0);
  const diffDays = Math.round((due.getTime() - today.getTime()) / 86400000);
  if (diffDays < 0) return 'overdue';
  if (diffDays === 0) return 'today';
  if (diffDays <= 2) return 'soon';
  return 'upcoming';
}

export function getDueStatusLabel(status: DueStatus, dueDate: string | null): string {
  if (!dueDate) return '';
  const short = formatShortDate(dueDate);
  switch (status) {
    case 'completed':
      return `Xong · ${short}`;
    case 'overdue':
      return `Quá hạn · ${short}`;
    case 'today':
      return 'Hôm nay';
    case 'soon':
      return short;
    case 'upcoming':
      return short;
    default:
      return '';
  }
}

export function isDueWithinDays(dueDate: string | null, days: number): boolean {
  if (!dueDate) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = parseLocalDate(dueDate);
  due.setHours(0, 0, 0, 0);
  const diffDays = Math.round((due.getTime() - today.getTime()) / 86400000);
  return diffDays >= 0 && diffDays <= days;
}
