import React from 'react';
import type { ChipOption } from '../../../shared/types/validation';
import { PickButton, fieldClass } from './PickButton';

interface TextareaEditorProps {
  value: string;
  placeholder?: string;
  /** Tap-to-add phrases; picked ones are joined with "; ", the same as on the form. */
  chips?: ChipOption[];
  autoFocus?: boolean;
  onChange: (value: string) => void;
}

export function TextareaEditor({ value, placeholder, chips = [], autoFocus, onChange }: TextareaEditorProps) {
  const parts = value.split(';').map((s) => s.trim()).filter(Boolean);
  const has = (chip: string) => parts.some((p) => p.toLowerCase() === chip.toLowerCase());
  const toggle = (chip: string) =>
    onChange((has(chip) ? parts.filter((p) => p.toLowerCase() !== chip.toLowerCase()) : [...parts, chip]).join('; '));

  return (
    <div className="space-y-2">
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <PickButton key={chip.value} small active={has(chip.value)} onClick={() => toggle(chip.value)}>
              {chip.label}
            </PickButton>
          ))}
        </div>
      )}
      <textarea
        className={`w-full resize-y ${fieldClass}`}
        rows={chips.length > 0 ? 2 : 3}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoFocus={autoFocus}
      />
    </div>
  );
}
