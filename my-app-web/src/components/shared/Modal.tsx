import React, { useEffect } from 'react';

interface ModalProps {
  onClose: () => void;
  maxWidthClass?: string;
  labelledBy?: string;
  className?: string;
  children: React.ReactNode;
}

export function Modal({
  onClose,
  maxWidthClass = 'max-w-[460px]',
  labelledBy,
  className = '',
  children,
}: ModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/50 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxWidthClass} bg-white dark:bg-[#131A29] rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden ${className}`}
      >
        {children}
      </div>
    </div>
  );
}
