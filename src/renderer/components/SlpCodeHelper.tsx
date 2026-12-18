import React from 'react';
import { Plus } from 'lucide-react';
import type { CptLine } from '../../shared/types';
import { checkSlp2027Units } from '../../shared/eightMinuteRule';
import {
  SLP_2027_PAIRS,
  retiredSlpCodeNoticeForLines,
  suggestSlpUnits,
  withSlpAddOnUnits,
} from '../../shared/slpCodes2027';

interface SlpCodeHelperProps {
  /** The note's CPT rows */
  lines: CptLine[];
  onChange: (lines: CptLine[]) => void;
  /** Session minutes from time in / time out (0 when not entered yet) */
  totalMinutes: number;
  dateOfService: string;
  clientDob?: string | null;
  className?: string;
}

const AMBER = 'bg-amber-50 border-amber-200 text-amber-800';
const BLUE = 'bg-sky-50 border-sky-200 text-sky-800';
const ROW = 'px-3 py-2 rounded-lg border text-xs flex items-start gap-2';
const ACTION = 'shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border bg-white font-semibold hover:bg-sky-100 border-sky-300 text-sky-800';

/**
 * Help for the 2027 speech-language treatment codes, shown under a note's CPT rows.
 *
 *  - 92507 on a visit dated 2027-01-01 or later → notice naming the replacement codes
 *  - a base code (first 30 min) → one click to add its 15-minute add-on, or to fill
 *    in what the session minutes fit in full blocks
 *  - soft warnings from checkSlp2027Units
 *
 * Nothing here blocks saving or signing. Renders nothing when the note has none
 * of these codes.
 */
export default function SlpCodeHelper({
  lines, onChange, totalMinutes, dateOfService, clientDob, className = '',
}: SlpCodeHelperProps) {
  const retired = retiredSlpCodeNoticeForLines(lines, dateOfService);
  const warnings = checkSlp2027Units(lines, totalMinutes, { dateOfService, clientDob });
  const codes = new Set(lines.map((l) => (l.code || '').trim().toUpperCase()));

  // "45 min fits 92658 ×1 + 92659 ×1" — offered in place of the plain underbilling warning.
  const unused = warnings.find((w) => w.id === 'slp_time_unused');
  const basesOnNote = SLP_2027_PAIRS.filter((p) => codes.has(p.base));
  const suggestion = unused && basesOnNote.length === 1 ? suggestSlpUnits(basesOnNote[0].base, totalMinutes) : null;

  // Base codes with no add-on row yet get a quick "+ add-on" button.
  const addable = basesOnNote.filter((p) => !codes.has(p.addOn) && !(suggestion && suggestion.base === p.base));

  const shown = warnings.filter((w) => !(suggestion && w.id === 'slp_time_unused'));
  if (!retired && shown.length === 0 && !suggestion && addable.length === 0) return null;

  const apply = (base: string, addOnUnits: number) => onChange(withSlpAddOnUnits(lines, base, addOnUnits) as CptLine[]);

  return (
    <div className={`space-y-2 ${className}`} data-testid="slp-code-helper">
      {retired && (
        <div className={`${ROW} ${AMBER}`} role="note">
          <span aria-hidden>⚠️</span>
          <span>
            <span className="font-semibold">{retired.message}</span>{' '}
            <span className="font-normal">{retired.guidance}</span>
          </span>
        </div>
      )}

      {suggestion && (
        <div className={`${ROW} ${BLUE} items-center`}>
          <span className="flex-1">
            <span className="font-semibold">{totalMinutes} min fits {suggestion.text}</span>
            <span className="font-normal"> — counting full 15-minute blocks after the first 30.</span>
          </span>
          <button type="button" className={ACTION} onClick={() => apply(suggestion.base, suggestion.addOnUnits)}>
            Apply
          </button>
        </div>
      )}

      {addable.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-secondary)]">
          <span>Session ran past 30 minutes?</span>
          {addable.map((p) => (
            <button key={p.addOn} type="button" className={ACTION} onClick={() => apply(p.base, 1)}
              title={`${p.label}, each additional 15 minutes — billed together with ${p.base}`}>
              <Plus size={12} /> 15-min add-on {p.addOn}
            </button>
          ))}
        </div>
      )}

      {shown.map((w, i) => (
        <div key={`${w.id}-${i}`} className={`${ROW} ${AMBER} font-medium`} role="note">
          <span aria-hidden>⚠️</span>
          <span>{w.message}</span>
        </div>
      ))}
    </div>
  );
}
