import React from 'react';
import { AlertTriangle, Printer } from 'lucide-react';
import type { PayerChoice } from '../../shared/billingOptions';

/** True when the payer on file is Medicare. The ABN is a Medicare form; other plans have their own rules. */
export function isMedicarePayer(payerName: string | null | undefined): boolean {
  return /medicare/i.test(payerName || '');
}

/** Small tag for the one case worth marking: an insured patient's visit that is private pay. */
export function PrivatePayTag({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-100 text-indigo-700 whitespace-nowrap ${className}`}>
      Private pay
    </span>
  );
}

interface WhoPaysFieldProps {
  /** The patient's insurance as written on their chart, e.g. "Medicare Part B". */
  payerName: string;
  firstName: string;
  value: PayerChoice;
  onChange: (next: PayerChoice) => void;
  abnOnFile: boolean;
  abnDate: string;
  onAbnChange: (onFile: boolean, date: string) => void;
  /** Where the field sits: the wording differs a little between the visit and its note. */
  context: 'appointment' | 'note';
  /** The ABN date was filled in from an earlier visit rather than typed here. */
  abnCarriedOver?: boolean;
  /** Set when the answer can no longer change (for example a claim form already exists). */
  lockedReason?: string;
  onPrintAbnSheet?: () => void;
  /** Extra line under the Insurance explanation (the appointment form's "add a session after" link). */
  insuranceExtra?: React.ReactNode;
}

/**
 * "Who pays for this visit?" Only shown for a patient with insurance on file: a patient
 * with none is private pay already. Wording follows CMS guidance and stays factual:
 * medically necessary therapy is billed to Medicare; extra therapy the patient chooses
 * needs a signed ABN before they can be charged.
 */
export default function WhoPaysField({
  payerName, firstName, value, onChange, abnOnFile, abnDate, onAbnChange,
  context, abnCarriedOver, lockedReason, onPrintAbnSheet, insuranceExtra,
}: WhoPaysFieldProps) {
  const medicare = isMedicarePayer(payerName);
  const name = firstName || 'the patient';
  const locked = !!lockedReason;

  const option = (key: PayerChoice, label: string) => {
    const on = value === key;
    const onCls = key === 'private'
      ? 'bg-indigo-600 text-white border-indigo-600'
      : 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]';
    return (
      <button
        type="button"
        role="radio"
        aria-checked={on}
        disabled={locked}
        onClick={() => { if (!on) onChange(key); }}
        className={`flex-1 px-3 py-1.5 rounded-md text-xs font-semibold border transition-colors ${
          on ? onCls : 'bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-primary)]'
        } ${locked ? 'opacity-60 cursor-not-allowed' : ''}`}
      >
        {label}
      </button>
    );
  };

  return (
    <div data-testid="who-pays">
      <label className="label">Who pays for this visit?</label>
      <div className="flex gap-1.5" role="radiogroup" aria-label="Who pays for this visit?">
        {option('insurance', `Insurance · ${payerName}`)}
        {option('private', 'Private pay')}
      </div>
      {locked && <p className="text-xs text-[var(--color-text-tertiary)] mt-1">{lockedReason}</p>}

      {value === 'insurance' && (
        <div className="mt-1.5 text-xs text-[var(--color-text-secondary)]">
          <p>
            {context === 'appointment'
              ? 'Goes on the insurance claim once the note is signed.'
              : 'Goes on the insurance claim once signed.'}
          </p>
          {insuranceExtra}
        </div>
      )}

      {value === 'private' && (
        <div className="mt-2 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 text-xs text-[var(--color-text)] space-y-2">
          <p>
            <span className="font-semibold">Not sent to {medicare ? 'Medicare' : 'insurance'}.</span>{' '}
            {context === 'appointment'
              ? `This visit goes on ${name}'s invoice at your own fee.`
              : `This note will not appear in the claim list. It goes on ${name}'s invoice.`}
          </p>
          {medicare ? (
            <p className="text-[var(--color-text-secondary)]">
              For a session Medicare would not pay for. Therapy that is medically necessary is billed to Medicare.
            </p>
          ) : (
            <p className="text-[var(--color-text-secondary)]">
              For a session the plan does not cover. Check your contract with the plan before charging a patient
              privately for a service it covers.
            </p>
          )}

          {medicare && (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1 border-t border-indigo-200">
                <label className="inline-flex items-center gap-1.5 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    className="rounded border-[var(--color-border)]"
                    checked={abnOnFile}
                    onChange={(e) => onAbnChange(e.target.checked, abnDate)}
                  />
                  ABN signed and on file
                </label>
                {abnOnFile && (
                  <label className="inline-flex items-center gap-1.5">
                    Signed on
                    <input
                      type="date"
                      className="input !py-0.5 !px-1.5 !text-xs !w-auto"
                      value={abnDate}
                      onChange={(e) => onAbnChange(true, e.target.value)}
                    />
                  </label>
                )}
                {abnOnFile && abnCarriedOver && (
                  <span className="text-[var(--color-text-tertiary)]">
                    carried over from {name}'s last private-pay visit
                  </span>
                )}
              </div>
              {abnOnFile && !abnDate && (
                <p className="text-amber-700">Add the date {name} signed it.</p>
              )}
              {!abnOnFile && (
                <div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900" data-testid="abn-warning">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <p>
                    <span className="font-semibold">No ABN on file.</span> Medicare requires a signed ABN (form
                    CMS-R-131) before extra therapy the patient is choosing to pay for. Without one, the patient
                    cannot be charged. An ABN is not needed for a service Medicare never covers.
                  </p>
                </div>
              )}
              {onPrintAbnSheet && (
                <button
                  type="button"
                  onClick={onPrintAbnSheet}
                  className="inline-flex items-center gap-1 text-indigo-700 font-medium hover:underline"
                >
                  <Printer size={12} /> Print the ABN fill-in sheet for {name}
                </button>
              )}
              {context === 'note' && (
                <p className="text-[var(--color-text-secondary)]">
                  If {name} ticked Option 1 on the ABN (asking Medicare to decide), choose Insurance instead and add
                  the GA modifier. Medicare then gets the claim.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
