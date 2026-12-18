import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { searchICD10, lookupICD10, type ICD10Entry } from '../../../shared/icd10Data';
import type { SelectOption } from '../../../shared/types/validation';
import { PickButton, fieldClass } from './PickButton';

interface ICD10SearchEditorProps {
  value?: { code: string; description: string };
  /** Codes listed before anything is typed. */
  common?: SelectOption[];
  onChange: (value: { code: string; description: string }) => void;
}

const CODE_SHAPE = /^[A-Z][0-9][0-9A-Z](\.[0-9A-Z]{1,4})?$/;

export function ICD10SearchEditor({ value, common = [], onChange }: ICD10SearchEditorProps) {
  const [query, setQuery] = useState('');
  const [ownDescription, setOwnDescription] = useState('');

  const typed = query.trim().toUpperCase();
  const searching = query.trim().length >= 2;
  const entries: ICD10Entry[] = searching
    ? searchICD10(query, 8)
    : common.map((o) => ({ code: o.value, description: o.label }));
  // A real code that isn't in the built-in list can still be used.
  const ownCode = CODE_SHAPE.test(typed) && !lookupICD10(typed) ? typed : '';

  if (value?.code) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <Check className="w-4 h-4 text-green-600 shrink-0" />
        <span className="font-mono text-xs font-semibold text-blue-700 shrink-0">{value.code}</span>
        <span className="flex-1 text-[var(--color-text)]">{value.description}</span>
        <button
          type="button"
          className="text-xs font-medium text-blue-600 hover:underline shrink-0"
          onClick={() => { setQuery(''); onChange({ code: '', description: '' }); }}
        >
          Change
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <input
        type="text"
        className={`w-full ${fieldClass}`}
        placeholder={'Type a code or words, e.g. "aphasia after stroke"'}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {entries.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
          {entries.map((entry) => (
            <button
              key={entry.code}
              type="button"
              className="text-left px-2.5 py-1.5 rounded-lg border border-[var(--color-border)] bg-white hover:bg-blue-50 flex items-start gap-2"
              onClick={() => onChange({ code: entry.code, description: entry.description })}
            >
              <span className="font-mono text-xs font-semibold text-blue-700 shrink-0 leading-5">{entry.code}</span>
              <span className="text-xs text-[var(--color-text)] leading-5">{entry.description}</span>
            </button>
          ))}
        </div>
      )}
      {ownCode && (
        <div className="flex items-center gap-2">
          <input
            type="text"
            className={`flex-1 ${fieldClass}`}
            placeholder={`Description for ${ownCode}`}
            value={ownDescription}
            onChange={(e) => setOwnDescription(e.target.value)}
          />
          <PickButton active={false} onClick={() => onChange({ code: ownCode, description: ownDescription.trim() })}>
            Use {ownCode}
          </PickButton>
        </div>
      )}
      {searching && entries.length === 0 && !ownCode && (
        <p className="text-xs text-[var(--color-text-secondary)]">
          Nothing in the built-in list matches. You can type the full code.
        </p>
      )}
    </div>
  );
}
