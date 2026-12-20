import React from 'react';
import { FilePenLine } from 'lucide-react';

export interface AmendmentEntry {
  key: string | number;
  /** When the amendment was signed (ISO timestamp). */
  signedAt: string;
  /** Who signed the amendment. */
  signer: string;
  reason: string;
  /** Plain-words lines, one per thing that changed. */
  changes: string[];
  /** Opens the version this amendment replaced, when it was kept. */
  onViewOriginal?: () => void;
}

const stamp = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime())
    ? ''
    : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};

/**
 * The amendment note at the bottom of a signed note or evaluation: for each amendment, when it
 * was signed, by whom, why and what changed, newest last. The same lines print on the PDF.
 */
export default function AmendmentList({ entries, children }: { entries: AmendmentEntry[]; children?: React.ReactNode }) {
  if (entries.length === 0 && !children) return null;
  return (
    <div className="card p-6 mb-6" data-amendments>
      <div className="card-head flex items-center gap-2 mb-3">
        <FilePenLine className="w-5 h-5 text-[var(--color-primary)]" />
        <h2 className="section-title mb-0">Amendments</h2>
      </div>
      {entries.length > 0 && (
        <div className="space-y-3">
          {entries.map((a, i) => (
            <div key={a.key} className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-sm" data-amendment>
              <div className="font-semibold text-amber-900">
                Amended {stamp(a.signedAt)}{a.signer ? ` by ${a.signer}` : ''}
              </div>
              <div className="text-[var(--color-text)] mt-0.5">Reason: {a.reason}</div>
              {a.changes.length > 0 && (
                <>
                  <div className="text-xs font-medium text-[var(--color-text-secondary)] mt-2">What changed</div>
                  <ul className="list-disc pl-5 text-[var(--color-text)]">
                    {a.changes.map((line, n) => <li key={n}>{line}</li>)}
                  </ul>
                </>
              )}
              {a.onViewOriginal && (
                <button type="button" className="mt-1.5 text-xs text-blue-600 hover:underline" onClick={a.onViewOriginal} data-view-original>
                  {i === 0 ? 'View original' : 'View the version before this amendment'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {children}
    </div>
  );
}
