import React from 'react';
import { Check } from 'lucide-react';

interface CheckboxButtonProps {
  checked: boolean;
  label: string;
  onClick: (e: React.MouseEvent) => void;
  className?: string;
}

export function CheckboxButton({
  checked,
  label,
  onClick,
  className = '',
}: CheckboxButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={checked}
      onClick={onClick}
      className={`w-4 h-4 rounded shrink-0 border flex items-center justify-center transition-colors ${
        checked
          ? 'bg-emerald-600 border-emerald-600 text-white'
          : 'border-slate-300 dark:border-slate-600 hover:border-[#2557D6] text-transparent'
      } ${className}`}
    >
      <Check className="w-2.5 h-2.5" strokeWidth={3} />
    </button>
  );
}
