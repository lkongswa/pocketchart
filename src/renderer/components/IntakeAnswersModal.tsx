import React, { useState } from 'react';
import { X, ClipboardCheck, AlertTriangle } from 'lucide-react';
import type { IntakeAnswer, IntakeColumn } from '../../shared/documentSort';

interface Props {
  /** The file the answers were read from. */
  fileName: string;
  clientName: string;
  answers: IntakeAnswer[];
  /** Save the ticked answers to the chart. Throws with a message if it can't. */
  onSave: (picked: IntakeAnswer[]) => Promise<void>;
  onClose: () => void;
}

/** Extra caution when a ticked answer would replace something the chart already has. */
function replaceNote(a: IntakeAnswer): string {
  if (!a.current) return '';
  if (a.column === 'insurance_payer') return 'Replaces the insurance on file. Pick the payer again in Edit Client before sending a claim.';
  if (a.column === 'referring_physician') return 'Replaces the physician on file and clears their NPI and fax.';
  return '';
}

/**
 * What a filled-in intake form says that the chart doesn't. Nothing is saved until the practice
 * ticks it: blanks in the chart start ticked, anything that would replace what is there doesn't.
 */
export default function IntakeAnswersModal({ fileName, clientName, answers, onSave, onClose }: Props) {
  const [picked, setPicked] = useState<Set<IntakeColumn>>(() => new Set(answers.filter((a) => a.preselected).map((a) => a.column)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const toggle = (column: IntakeColumn) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(column)) next.delete(column); else next.add(column);
    return next;
  });

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await onSave(answers.filter((a) => picked.has(a.column)));
    } catch (err: any) {
      setError(String(err?.message || 'Could not save. Please try again.').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" data-testid="intake-answers-modal">
      <div className="absolute inset-0 bg-black/50" onClick={saving ? undefined : onClose} />
      <div className="relative bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
        <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b border-[var(--color-border)]">
          <h2 className="text-lg font-semibold text-[var(--color-text)] flex items-center gap-2">
            <ClipboardCheck size={18} /> Add intake answers to the chart
          </h2>
          <button onClick={onClose} className="btn-ghost btn-sm" disabled={saving} aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          <p className="text-sm text-[var(--color-text-secondary)]">
            <span className="font-medium text-[var(--color-text)]">{fileName}</span> is filed under Intake / Consent Forms.
            These answers on it differ from {clientName}&rsquo;s chart. Tick the ones to save.
          </p>

          <div className="border border-[var(--color-border)] rounded-lg divide-y divide-[var(--color-border)]">
            {answers.map((a) => {
              const note = [a.note, picked.has(a.column) ? replaceNote(a) : ''].filter(Boolean).join(' ');
              return (
                <label key={a.column} className="flex items-start gap-3 px-4 py-3 cursor-pointer hover:bg-gray-50">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={picked.has(a.column)}
                    onChange={() => toggle(a.column)}
                    disabled={saving}
                    data-testid={`intake-answer-${a.column}`}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-[var(--color-text-secondary)]">{a.label}</p>
                    <p className="text-sm font-medium text-[var(--color-text)] break-words">{a.shown}</p>
                    <p className="text-xs text-[var(--color-text-secondary)] break-words">
                      {a.current ? <>Chart has: <span className="font-medium">{a.current}</span></> : 'Chart is blank'}
                    </p>
                    {note && (
                      <p className="mt-1 text-xs text-amber-700 flex items-start gap-1">
                        <AlertTriangle size={12} className="mt-0.5 shrink-0" /> {note}
                      </p>
                    )}
                  </div>
                </label>
              );
            })}
          </div>

          {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-[var(--color-border)]">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Not now</button>
          <button type="button" className="btn-primary" onClick={save} disabled={saving || picked.size === 0} data-testid="intake-answers-save">
            {saving ? 'Saving…' : picked.size === 0 ? 'Nothing ticked' : `Save ${picked.size} to chart`}
          </button>
        </div>
      </div>
    </div>
  );
}
