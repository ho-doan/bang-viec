import { Modal } from './Modal';

interface ConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Huỷ',
  danger = true,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal onClose={onCancel} maxWidthClass="max-w-[400px]" className="p-5 space-y-4">
      <div className="space-y-1">
        <h2 className="text-[16px] font-display font-semibold text-slate-900 dark:text-white">
          {title}
        </h2>
        <p className="text-[13px] text-slate-600 dark:text-slate-400 leading-relaxed">
          {description}
        </p>
      </div>
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 rounded-lg text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className={`px-4 py-2 rounded-lg text-[13px] font-medium text-white ${
            danger
              ? 'bg-red-600 hover:bg-red-700'
              : 'bg-[#2557D6] hover:bg-[#1E46B0]'
          }`}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
