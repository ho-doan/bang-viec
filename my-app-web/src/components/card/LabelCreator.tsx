import React, { useState } from 'react';
import type { Label } from '@/types/kanban';
import { LABEL_SWATCHES } from '@/types/kanban';
import { createId } from '@/lib/storage';

interface LabelCreatorProps {
  onCreate: (label: Label) => void;
}

export function LabelCreator({ onCreate }: LabelCreatorProps) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(LABEL_SWATCHES[0].color);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onCreate({ id: createId('lbl'), name: trimmed, color });
    setName('');
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-2 p-2.5 rounded-lg bg-white dark:bg-[#192234] border border-slate-200 dark:border-slate-700 space-y-2"
    >
      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Tên nhãn mới..."
        className="w-full h-8 px-2 text-[12px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:border-[#2557D6]"
      />
      <div className="flex flex-wrap gap-1.5">
        {LABEL_SWATCHES.map((sw) => (
          <button
            key={sw.color}
            type="button"
            title={sw.name}
            onClick={() => setColor(sw.color)}
            className={`w-5 h-5 rounded-[4px] ${
              color === sw.color
                ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white dark:ring-offset-slate-900'
                : ''
            }`}
            style={{ backgroundColor: sw.color }}
          />
        ))}
      </div>
      <button
        type="submit"
        className="w-full h-7 rounded text-[12px] font-medium bg-[#2557D6] text-white hover:bg-[#1E46B0]"
      >
        Lưu nhãn
      </button>
    </form>
  );
}
