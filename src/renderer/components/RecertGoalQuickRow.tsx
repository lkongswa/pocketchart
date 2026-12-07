import React from 'react';
import { Check, CornerDownRight, X } from 'lucide-react';
import type { RecertGoalStatus } from '../../shared/types';

interface Props {
  status: RecertGoalStatus;
  onStatus: (status: RecertGoalStatus) => void;
  targetDate: string;
  onTargetDate: (date: string) => void;
  /** Due date before this recert, shown when it was moved. */
  priorDate?: string;
}

function shortDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return m && d ? `${parseInt(m, 10)}/${parseInt(d, 10)}/${y.slice(2)}` : iso;
}

const OPTIONS: Array<{ value: RecertGoalStatus; label: string; icon: React.ReactNode; on: string }> = [
  { value: 'carryover', label: 'Carryover', icon: <CornerDownRight size={11} />, on: 'bg-indigo-600 text-white border-indigo-600' },
  { value: 'met', label: 'Goal met', icon: <Check size={11} />, on: 'bg-emerald-600 text-white border-emerald-600' },
  { value: 'discontinued', label: 'D/C', icon: <X size={11} />, on: 'bg-gray-600 text-white border-gray-600' },
];

/**
 * One-line controls under a carried-over goal on a re-eval / recert, so the
 * goal never has to be opened: Carryover / Goal met / D/C, and the due date.
 */
export default function RecertGoalQuickRow({ status, onStatus, targetDate, onTargetDate, priorDate }: Props) {
  return (
    <div className="flex items-center gap-3 flex-wrap" data-recert-quick>
      <div className="inline-flex rounded-md overflow-hidden" role="radiogroup" aria-label="Goal status on this recert">
        {OPTIONS.map((o, i) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={status === o.value}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border transition-colors
              ${i > 0 ? '-ml-px' : ''} ${i === 0 ? 'rounded-l-md' : ''} ${i === OPTIONS.length - 1 ? 'rounded-r-md' : ''}
              ${status === o.value
                ? `${o.on} relative z-[1]`
                : 'bg-[var(--color-surface)] text-[var(--color-text-secondary)] border-[var(--color-border)] hover:text-[var(--color-text)]'}`}
            onClick={() => onStatus(o.value)}
          >
            {o.icon}
            {o.label}
          </button>
        ))}
      </div>

      {status === 'carryover' && (
        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--color-text-secondary)]">
          Due
          <input
            type="date"
            className="input !py-0.5 !px-1.5 !text-[11px] !w-auto"
            value={targetDate || ''}
            onChange={(e) => onTargetDate(e.target.value)}
            aria-label="Goal due date"
          />
          {priorDate && priorDate !== targetDate && (
            <span className="opacity-80">was {shortDate(priorDate)}</span>
          )}
        </label>
      )}
    </div>
  );
}
