import React, { useState } from 'react';
import { Check, ChevronDown, ChevronUp, History, Plus } from 'lucide-react';
import type { LookBackSource } from '../utils/lookBack';

interface Props {
  /** Earlier entries for this section, most recent first. Renders nothing when empty. */
  sources: LookBackSource[];
  /** Called with the earlier text to put into the field. */
  onAdd: (text: string) => void;
  /** Current text of the field — used to show when an entry is already in it. */
  current?: string;
  /** Signed / locked documents can still look back, but not add. */
  disabled?: boolean;
  className?: string;
}

const SHOWN = 4;

/**
 * Sits above a section's text box on progress reports and re-evals / recerts.
 *  - "Look back" opens what earlier documents said in this section.
 *  - "Add from last" drops the most recent entry into the box in one click
 *    (fills an empty box, otherwise adds it on a new line).
 */
export default function LookBack({ sources, onAdd, current = '', disabled, className = '' }: Props) {
  const [open, setOpen] = useState(false);
  const [justAdded, setJustAdded] = useState<string | null>(null);

  if (sources.length === 0) return null;
  const last = sources[0];
  const has = (s: LookBackSource) => current.includes(s.text);

  const add = (s: LookBackSource) => {
    onAdd(s.text);
    setJustAdded(s.key);
    window.setTimeout(() => setJustAdded((k) => (k === s.key ? null : k)), 2000);
  };

  const pill = 'inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium transition-colors';
  const quiet = 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:text-[var(--color-primary)] hover:border-[var(--color-primary)]';

  return (
    <div className={`mb-2 ${className}`} data-lookback>
      <div className="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          className={`${pill} ${open ? 'border-[var(--color-primary)] text-[var(--color-primary)] bg-[var(--color-surface)]' : quiet}`}
          aria-expanded={open}
          title="See what earlier documents said in this section"
          onClick={() => setOpen(!open)}
        >
          <History size={12} />
          Look back
          {open ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
        </button>
        {!disabled && (
          <button
            type="button"
            className={`${pill} ${quiet} disabled:opacity-60 disabled:cursor-default disabled:hover:text-[var(--color-text-secondary)] disabled:hover:border-[var(--color-border)]`}
            disabled={has(last)}
            title={`Add the text from ${last.label}${last.section ? ` (${last.section})` : ''}`}
            onClick={() => add(last)}
          >
            {has(last) ? <Check size={12} /> : <Plus size={12} />}
            {justAdded === last.key ? 'Added' : has(last) ? 'Added from last' : 'Add from last'}
          </button>
        )}
        <span className="text-[11px] text-[var(--color-text-secondary)] truncate">
          Last: {last.label}{last.section ? ` · ${last.section}` : ''}
        </span>
      </div>

      {open && (
        <div className="mt-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] divide-y divide-[var(--color-border)]">
          {sources.slice(0, SHOWN).map((s) => (
            <div key={s.key} className="p-2.5">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-[11px] font-semibold text-[var(--color-text)]">{s.label}</span>
                {s.section && <span className="text-[11px] text-[var(--color-text-secondary)]">{s.section}</span>}
                <span className="flex-1" />
                {!disabled && (
                  <button
                    type="button"
                    className={`${pill} ${quiet} disabled:opacity-60 disabled:cursor-default`}
                    disabled={has(s)}
                    onClick={() => add(s)}
                  >
                    {has(s) ? <Check size={12} /> : <Plus size={12} />}
                    {has(s) ? 'Added' : 'Add this'}
                  </button>
                )}
              </div>
              <p className="text-xs text-[var(--color-text)] whitespace-pre-wrap leading-relaxed max-h-36 overflow-y-auto">{s.text}</p>
            </div>
          ))}
          {sources.length > SHOWN && (
            <div className="px-2.5 py-1.5 text-[11px] text-[var(--color-text-secondary)]">
              {sources.length - SHOWN} older {sources.length - SHOWN === 1 ? 'entry is' : 'entries are'} in the chart.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
