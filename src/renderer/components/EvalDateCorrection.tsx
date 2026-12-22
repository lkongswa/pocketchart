import React, { useState } from 'react';
import { X } from 'lucide-react';
import RecertDateGuide, { useRecertDateInfo } from './RecertDateGuide';

interface EvalDateCorrectionProps {
  evalId: number;
  clientId: number;
  /** Recerts get the cert-period guide under the date. */
  isRecert: boolean;
  /** The date the signed document carries now (YYYY-MM-DD). */
  currentDate: string;
  signedAt: string;
  frequencyDuration?: string;
  recertDays: number;
  /** Called with the updated evaluation row after the correction is saved. */
  onDone: (row: any) => void;
  onClose: () => void;
}

const longDate = (iso: string) =>
  new Date(iso.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
/** The local day a timestamp fell on (not the UTC day its text starts with). */
const stampDay = (stamp: string) => {
  const d = new Date(stamp);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const todayIso = () => {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};

/**
 * Correct the date of a signed evaluation / recert. The document stays signed and its
 * content is not opened for editing: only the date changes, with a required reason, and
 * the old date, new date, reason and time are kept on the document and in the audit log.
 */
export default function EvalDateCorrection({
  evalId, clientId, isRecert, currentDate, signedAt, frequencyDuration, recertDays, onDone, onClose,
}: EvalDateCorrectionProps) {
  const [date, setDate] = useState(currentDate);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const info = useRecertDateInfo(isRecert ? clientId : null, date, frequencyDuration, recertDays, evalId);

  const valid = /^2\d{3}-\d{2}-\d{2}$/.test(date || '');
  const future = valid && date > todayIso();
  const canSave = valid && !future && date !== currentDate && reason.trim().length > 0 && !saving;
  const word = isRecert ? 'recert' : 'evaluation';

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError('');
    try {
      const row = await window.api.evaluations.correctDate(evalId, date, reason.trim());
      onDone(row);
    } catch (err: any) {
      setError(String(err?.message || err || 'Could not save the correction.').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" data-eval-date-correction>
      <div className="bg-[var(--color-surface)] rounded-xl shadow-xl max-w-lg w-full mx-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 pt-5 pb-2">
          <h2 className="text-lg font-semibold text-[var(--color-text)]">Correct the date of this signed {word}</h2>
          <button onClick={onClose} className="p-1 rounded hover:bg-gray-100 text-[var(--color-text-secondary)]" title="Cancel">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="px-6 py-3 space-y-3 text-sm">
          <p className="text-[var(--color-text-secondary)]">
            Dated now: <span className="font-semibold text-[var(--color-text)]">{longDate(currentDate)}</span>
            {' · '}signed {stampDay(signedAt)}
          </p>
          <div>
            <label className="label">Correct date</label>
            <input type="date" className="input max-w-[12rem]" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
            {future && <p className="mt-1 text-xs text-red-600">The date cannot be in the future.</p>}
            <RecertDateGuide info={info} onPickDate={setDate} />
          </div>
          <div>
            <label className="label">Reason for the correction</label>
            <textarea
              className="textarea text-sm"
              rows={2}
              placeholder={isRecert ? 'e.g. Reassessment was done at the Nov 5 visit; written up late.' : 'e.g. Wrong date entered.'}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <ul className="text-xs text-[var(--color-text-secondary)] space-y-1 list-disc pl-4">
            <li>Use the date the {isRecert ? 'reassessment' : 'evaluation'} was actually done.</li>
            <li>The document stays signed. Nothing else in it changes.</li>
            <li>The old date, the new date and your reason stay on the document, its PDF and the audit log.</li>
            <li>Goal due dates that were set from the old date move with it.</li>
          </ul>
          {error && <p className="text-xs text-red-600 font-medium">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-[var(--color-border)]">
          <button onClick={onClose} className="btn-secondary" disabled={saving}>Cancel</button>
          <button onClick={save} className="btn-primary" disabled={!canSave}>
            {saving ? 'Saving...' : 'Save correction'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Asked when "Amend" is clicked on a signed evaluation / recert: the reason comes first,
 * then the document opens for editing and is signed again.
 */
export function EvalAmendStart({ isRecert, isNote, noteKind, signedAt, onStart, onClose }: {
  isRecert: boolean;
  /** A signed visit note instead of an evaluation / recert. */
  isNote?: boolean;
  /** With isNote: the note is a progress report or a discharge summary. */
  noteKind?: 'progress_report' | 'discharge';
  signedAt: string;
  onStart: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const word = isNote
    ? (noteKind === 'progress_report' ? 'progress report' : noteKind === 'discharge' ? 'discharge summary' : 'note')
    : isRecert ? 'recert' : 'evaluation';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" data-eval-amend-start>
      <div className="bg-[var(--color-surface)] rounded-xl shadow-xl max-w-lg w-full mx-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 pt-5 pb-2">
          <h2 className="text-lg font-semibold text-[var(--color-text)]">Amend this signed {word}</h2>
          <button onClick={onClose} className="p-1 rounded hover:bg-gray-100 text-[var(--color-text-secondary)]" title="Cancel">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="px-6 py-3 space-y-3 text-sm">
          <div>
            <label className="label">Reason for the amendment</label>
            <textarea
              className="textarea text-sm"
              rows={2}
              autoFocus
              placeholder={noteKind ? 'e.g. One goal was marked met by mistake.' : isNote ? 'e.g. Wrong CPT code was picked.' : isRecert ? 'e.g. Reassessment was done at the Nov 5 visit; date and goals updated.' : 'e.g. Corrected the plan of care.'}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <ul className="text-xs text-[var(--color-text-secondary)] space-y-1 list-disc pl-4">
            <li>You can change anything in the {isNote ? word : 'document'}, including its date.</li>
            <li>Nothing is saved until you sign the amendment. {isNote ? 'Leaving' : 'Closing'} before that discards your changes.</li>
            <li>A short note at the bottom of the {word}, on screen and in its PDF, will say it was amended, when, by whom, why and what changed.</li>
            <li>The version signed {stampDay(signedAt)} is kept and can still be opened. The amendment also goes in the audit log.</li>
            {noteKind && (
              <li>
                If you change a goal’s result, that goal changes on the chart too, unless it was changed after
                this {word} was signed or a later report covers it. You will be told which goals changed.
              </li>
            )}
            {noteKind === 'discharge' && (
              <li>The client’s status does not change by itself. After you sign, you will be asked whether the client should be active or discharged.</li>
            )}
            {noteKind === 'progress_report' && (
              <li>After you sign, you can fax the amended progress report to the doctor again.</li>
            )}
            {isNote ? (
              <li>An invoice or claim form already made for this visit is not changed by an amendment.</li>
            ) : (
              <>
                <li>After you sign, you can fax the amended {word} to the doctor again.</li>
                <li>A SOAP note created with this {word} is its own signed note and is not changed here.</li>
              </>
            )}
          </ul>
        </div>
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-[var(--color-border)]">
          <button onClick={onClose} className="btn-secondary">Cancel</button>
          <button onClick={() => onStart(reason.trim())} className="btn-primary" disabled={!reason.trim()}>
            Start editing
          </button>
        </div>
      </div>
    </div>
  );
}
