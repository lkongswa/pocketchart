import React from 'react';
import { PickButton, fieldClass } from './PickButton';

interface DateEditorProps {
  value: string;
  /** One-tap dates shown beside the field, e.g. Today. */
  quickPicks?: Array<{ label: string; date: string }>;
  max?: string;
  onChange: (value: string) => void;
}

export function DateEditor({ value, quickPicks = [], max, onChange }: DateEditorProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {quickPicks.map((p) => (
        <PickButton key={p.label} active={value === p.date} onClick={() => onChange(p.date)}>
          {p.label}
        </PickButton>
      ))}
      <input
        type="date"
        className={`w-44 ${fieldClass}`}
        value={value}
        max={max}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
