import React, { useEffect, useState } from 'react';
import { X, Printer } from 'lucide-react';
import type { Practice } from '../../shared/types';

interface AbnSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  client: { first_name: string; last_name: string; discipline?: string | null };
  /** Length of the additional session, when known. */
  minutes?: number | null;
  /** Your fee for one additional session, when known. */
  feePerSession?: number | null;
}

const THERAPY_WORDS: Record<string, string> = {
  SLP: 'speech-language therapy',
  OT: 'occupational therapy',
  PT: 'physical therapy',
};

const money = (n: number) => `$${n.toFixed(2).replace(/\.00$/, '')}`;

/**
 * ABN fill-in sheet. The ABN is Medicare's own form (CMS-R-131), filled in by hand; this
 * sheet only tells the clinician what to write in each blank for one patient. The options
 * box and the signature are deliberately left for the patient: per CMS's form instructions,
 * an option chosen by the practice makes the notice invalid.
 */
export default function AbnSheetModal({ isOpen, onClose, client, minutes, feePerSession }: AbnSheetModalProps) {
  const [practice, setPractice] = useState<Practice | null>(null);
  const [idNumber, setIdNumber] = useState('');
  const [service, setService] = useState('');
  const [reason, setReason] = useState('');
  const [cost, setCost] = useState('');

  const first = client.first_name || 'the patient';
  const therapy = THERAPY_WORDS[(client.discipline || '').toUpperCase()] || 'therapy';

  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    window.api.practice.get().then((p: Practice | null) => { if (live) setPractice(p); }).catch(() => { /* sheet still works without it */ });
    setIdNumber('');
    setService(
      `Additional ${therapy} sessions${minutes ? `, ${minutes} minutes each` : ''}, beyond the sessions in your plan of care. `
      + 'How often: ________. From ________ to ________.'
    );
    setReason(
      'Medicare pays for therapy that is medically necessary. Your plan of care calls for ____ sessions a week '
      + 'of ____ minutes. The additional sessions you asked for go beyond that, so Medicare is not expected to pay for them.'
    );
    setCost(feePerSession && feePerSession > 0
      ? `${money(feePerSession)} per session. About $________ for ____ sessions.`
      : '$________ per session. About $________ for ____ sessions.');
    return () => { live = false; };
    // Defaults are set once per opening; later edits belong to the person typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const practiceLines = practice
    ? [
        practice.name,
        practice.address,
        [practice.city, practice.state].filter(Boolean).join(', ') + (practice.zip ? ` ${practice.zip}` : ''),
        practice.phone,
      ].map((l) => (l || '').trim()).filter(Boolean)
    : [];

  const row = (label: string, body: React.ReactNode, hint?: string) => (
    <tr className="align-top border-t border-gray-300">
      <th scope="row" className="text-left font-semibold py-2 pr-3 w-[34%] text-[13px]">
        {label}
        {hint && <div className="font-normal text-[11px] text-gray-500 mt-0.5">{hint}</div>}
      </th>
      <td className="py-2 text-[13px]">{body}</td>
    </tr>
  );

  const area = (value: string, set: (v: string) => void, rows: number, aria: string) => (
    <textarea
      aria-label={aria}
      className="abn-edit w-full rounded border border-dashed border-gray-400 bg-amber-50/40 p-1.5 text-[13px] leading-snug"
      rows={rows}
      value={value}
      onChange={(e) => set(e.target.value)}
    />
  );

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" data-testid="abn-sheet-modal">
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          #abn-sheet-print, #abn-sheet-print * { visibility: visible !important; }
          #abn-sheet-print { position: fixed; left: 0; top: 0; width: 100%; padding: 0.5in; background: #fff; }
          #abn-sheet-print .abn-edit { border: none !important; background: transparent !important; resize: none; padding: 0 !important; }
        }
      `}</style>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[92vh] flex flex-col">
        <div className="card-head modal-head flex items-center justify-between px-5 py-3 border-b border-[var(--color-border)]">
          <h2 className="text-base font-semibold text-[var(--color-text)]">ABN fill-in sheet · {client.first_name} {client.last_name}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded hover:bg-gray-100"><X size={18} /></button>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          <p className="text-xs text-[var(--color-text-secondary)] mb-3">
            The ABN is Medicare's own one-page form (CMS-R-131, from cms.gov). This sheet lists what to write in each
            blank. Change the wording in the shaded boxes to fit {first}, print it, then copy it onto the form by hand.
          </p>

          <div id="abn-sheet-print" className="text-black">
            <div className="text-[15px] font-bold">ABN fill-in sheet</div>
            <div className="text-[12px] text-gray-600 mb-2">
              For {client.first_name} {client.last_name} · Advance Beneficiary Notice of Non-coverage, form CMS-R-131
            </div>
            <table className="w-full border-collapse border-b border-gray-300">
              <tbody>
                {row('Notifier', practiceLines.length
                  ? <div>{practiceLines.map((l, i) => <div key={i}>{l}</div>)}</div>
                  : <span className="text-gray-500">Your practice name, address and phone number (add them in Settings).</span>,
                  'Top of the form')}
                {row('Patient name', <span>{client.first_name} {client.last_name}</span>)}
                {row('Identification number', (
                  <input
                    aria-label="Identification number"
                    className="abn-edit w-full rounded border border-dashed border-gray-400 bg-amber-50/40 p-1.5 text-[13px]"
                    value={idNumber}
                    onChange={(e) => setIdNumber(e.target.value)}
                    placeholder="Leave blank, or a chart number"
                  />
                ), 'Optional. Never the Medicare number or Social Security number.')}
                {row('Item, test, service or care', area(service, setService, 3, 'Item, test, service or care'),
                  'Say how often and for how long.')}
                {row('Reason Medicare may not pay', area(reason, setReason, 4, 'Reason Medicare may not pay'),
                  'Plain words the patient can follow.')}
                {row('Estimated cost', area(cost, setCost, 2, 'Estimated cost'), 'Your honest estimate.')}
                {row('Options', (
                  <span>
                    Leave blank. {first} must tick one of the three boxes. A box ticked by the practice makes the notice invalid.
                  </span>
                ))}
                {row('Signature and date', <span>Leave blank for {first} to sign and date.</span>)}
              </tbody>
            </table>
            <ul className="text-[12px] text-gray-700 mt-3 list-disc pl-4 space-y-0.5">
              <li>Go over the form with {first} and answer questions before the additional session, with time to decide.</li>
              <li>Option 1: {first} wants the session and wants Medicare billed for a decision. Mark the visit Insurance and add the GA modifier.</li>
              <li>Option 2: {first} wants the session and will pay. Medicare is not billed. Mark the visit Private pay.</li>
              <li>Option 3: {first} does not want the session. Do not provide it.</li>
              <li>Give {first} a copy if asked. Keep the signed form for 5 years.</li>
            </ul>
          </div>
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-border)]">
          <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
          <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => window.print()}>
            <Printer size={14} /> Print
          </button>
        </div>
      </div>
    </div>
  );
}
