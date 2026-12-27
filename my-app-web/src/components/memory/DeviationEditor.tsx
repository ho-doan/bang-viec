import type { Deviation, DeviationKind } from '@/types/kanban';
import { deviationLabels } from '@/lib/memory';
import { createId } from '@/lib/storage';

const field = 'mt-1 block w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-800 dark:text-slate-100';

export function DeviationEditor({ items, onChange }: {
  items: Deviation[];
  onChange: (items: Deviation[]) => void;
}) {
  const edit = (id: string, patch: Partial<Deviation>) =>
    onChange(items.map((d) => d.id === id ? { ...d, ...patch } : d));
  return (
    <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>Sai lệch và phòng ngừa</strong>
        <button type="button" className="text-xs font-medium text-blue-600 dark:text-blue-400"
          onClick={() => onChange([...items, { id: createId('deviation'), kind: 'coordination', observed: '' }])}>
          + Ghi sai lệch
        </button>
      </div>
      {items.map((d) => (
        <details key={d.id} open={!d.recordedAt} className="min-w-0 rounded-md bg-slate-50 p-2.5 dark:bg-slate-900/70">
          <summary className="cursor-pointer text-xs font-medium break-words">
            {deviationLabels[d.kind]} · {d.verification?.trim() ? 'Đã kiểm tra' : 'Chưa xác minh'} · {d.observed || 'Phát hiện mới'}
          </summary>
          <div className="mt-2 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
            {d.recordedAt ? (
              <div className="col-span-full break-all text-slate-500">
                {[d.runId, d.agentId, d.recordedAt].filter(Boolean).join(' · ')}
              </div>
            ) : (
              <label>Loại sai lệch
                <select className={field} value={d.kind} onChange={(e) => edit(d.id, { kind: e.target.value as DeviationKind })}>
                  {Object.entries(deviationLabels).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
                </select>
              </label>
            )}
            {([
              ['expected', 'Đúng ra cần làm gì'],
              ['observed', 'Thực tế đã xảy ra'],
              ['evidence', 'Dấu hiệu hoặc bằng chứng'],
              ['cause', 'Nguyên nhân đã xác định'],
              ['correction', 'Đã khắc phục thế nào'],
              ['prevention', 'Lần sau cần kiểm tra gì'],
              ['verification', 'Kết quả kiểm tra lại'],
            ] as const).map(([key, title]) => (
              <label key={key}>
                {title}
                <textarea className={field} rows={2} value={d[key] || ''}
                  readOnly={key === 'observed' && Boolean(d.recordedAt)}
                  onChange={(e) => {
                    const value = e.target.value;
                    edit(d.id, key === 'verification'
                      ? { verification: value, reopen: Boolean(d.verifiedAt && !value.trim()) }
                      : { [key]: value });
                  }} />
              </label>
            ))}
            {!d.recordedAt && (
              <button type="button" className="text-left text-red-600"
                onClick={() => onChange(items.filter((item) => item.id !== d.id))}>Bỏ mục chưa lưu</button>
            )}
          </div>
        </details>
      ))}
      {items.length > 0 && <p className="text-xs text-slate-500">Xóa kết quả kiểm tra lại để mở lại mục đã xác minh nhầm. Các mục chưa xác minh sẽ được nhắc ở lượt sau.</p>}
    </div>
  );
}
