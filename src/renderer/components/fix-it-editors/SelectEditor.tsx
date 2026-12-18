import React from 'react';
import type { SelectOption } from '../../../shared/types/validation';
import { PickButton } from './PickButton';

interface SelectEditorProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
}

export function SelectEditor({ value, options, onChange }: SelectEditorProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((opt) => (
        <PickButton key={opt.value} active={value === opt.value} onClick={() => onChange(opt.value)}>
          {opt.label}
        </PickButton>
      ))}
    </div>
  );
}
