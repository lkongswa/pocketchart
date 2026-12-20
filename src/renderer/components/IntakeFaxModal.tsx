// Fax a blank intake packet to a client (some patients ask for their paperwork by fax).
// Same packet as print/email: the practice's forms, with the client's name and DOB on them.
// Two steps: fill in, then a confirm screen that says exactly what goes where. Nothing is
// sent until "Yes, send fax".
//
// Optional, per client: Medicare's ABN (CMS-R-131), filled in by the practice and added after
// the forms. Only when there's a real reason to expect Medicare won't pay for specific care: a
// routine or blanket ABN is not valid (Claims Processing Manual ch. 30, §40.3.6). The patient
// picks the option and signs; the practice never does.

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Printer, FileText, AlertTriangle, CheckCircle, Eye } from 'lucide-react';
import type { AbnInput, IntakeFormTemplate } from '../../shared/types';
import { openPdf } from './pdf/openPdf';

interface IntakeFaxModalProps {
  isOpen: boolean;
  onClose: () => void;
  clientId: number;
  clientName: string;
  /** The client's fax number on file, if any. */
  clientFax?: string;
  /** Forms to pre-tick. Defaults to the forms switched on in Intake Forms. */
  initialTemplateIds?: number[];
  onSent?: () => void;
}

const NOTE_MAX = 600;

const THERAPY_WORDS: Record<string, string> = {
  SLP: 'speech-language therapy',
  OT: 'occupational therapy',
  PT: 'physical therapy',
};

/** Starting wording for the ABN boxes. The ____ blanks must be filled before it can be sent. */
function abnDefaults(discipline?: string | null): AbnInput {
  const therapy = THERAPY_WORDS[String(discipline || '').toUpperCase()] || 'therapy';
  return {
    service: `Additional ${therapy} sessions, ____ minutes each, beyond the sessions in your plan of care. How often: ____. From ____ to ____.`,
    reason: 'Medicare pays for therapy that is medically necessary. Your plan of care calls for ____ sessions a week '
      + 'of ____ minutes. The additional sessions you asked for go beyond that, so Medicare is not expected to pay for them.',
    cost: '$____ per session. About $____ for ____ sessions.',
    idNumber: '',
    additionalInfo: '',
  };
}

const cleanErr = (err: any, fallback: string) =>
  String(err?.message || fallback).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function digitsOf(fax: string) {
  return fax.replace(/\D/g, '');
}

function prettyFax(fax: string) {
  const d = digitsOf(fax).replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : fax;
}

export default function IntakeFaxModal({ isOpen, onClose, clientId, clientName, clientFax, initialTemplateIds, onSent }: IntakeFaxModalProps) {
  const navigate = useNavigate();
  const [templates, setTemplates] = useState<IntakeFormTemplate[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [faxNumber, setFaxNumber] = useState('');
  const [saveToClient, setSaveToClient] = useState(true);
  const [note, setNote] = useState('');
  const [provider, setProvider] = useState<{ configured: boolean; faxNumber?: string } | null>(null);
  const [step, setStep] = useState<'edit' | 'confirm' | 'sent'>('edit');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [abnOn, setAbnOn] = useState(false);
  const [abn, setAbn] = useState<AbnInput>(abnDefaults());
  const [abnIssues, setAbnIssues] = useState<string[]>([]);
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setStep('edit');
    setSending(false);
    setError(null);
    setFaxNumber(clientFax || '');
    setSaveToClient(true);
    setAbnOn(false);
    setAbn(abnDefaults());
    setAbnIssues([]);
    Promise.all([
      window.api.intakeForms.listTemplates().catch(() => [] as IntakeFormTemplate[]),
      window.api.fax.getProviderStatus().catch(() => ({ configured: false })),
      window.api.clients.get(clientId).catch(() => null),
    ]).then(([tmpls, status, client]: [IntakeFormTemplate[], any, any]) => {
      setAbn(abnDefaults(client?.discipline));
      const sorted = [...(tmpls || [])].sort((a, b) => a.sort_order - b.sort_order);
      setTemplates(sorted);
      setSelectedIds(initialTemplateIds?.length ? initialTemplateIds : sorted.filter(t => t.is_active).map(t => t.id));
      setProvider(status);
      const returnTo = status?.faxNumber ? ` or fax them back to ${prettyFax(status.faxNumber)}` : '';
      setNote(`Here are your new patient forms. Please fill them in and sign them, then bring them to your first visit${returnTo}. Call us with any questions.`);
    });
    // Only when the dialog opens: a parent re-render must not wipe what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const selected = useMemo(() => templates.filter(t => selectedIds.includes(t.id)), [templates, selectedIds]);
  const faxOk = digitsOf(faxNumber).length === 10 || (digitsOf(faxNumber).length === 11 && digitsOf(faxNumber).startsWith('1'));
  const differsFromFile = digitsOf(faxNumber) !== digitsOf(clientFax || '');
  const first = clientName.split(' ')[0] || clientName;

  // Re-check the ABN wording as it's typed (blanks left, missing cost, an SSN as ID…).
  useEffect(() => {
    if (!isOpen || !abnOn) { setAbnIssues([]); return; }
    let live = true;
    const t = window.setTimeout(() => {
      window.api.intakeForms.checkAbn(abn).then((issues) => { if (live) setAbnIssues(issues || []); }).catch(() => {});
    }, 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [isOpen, abnOn, abn]);

  if (!isOpen) return null;

  const previewAbn = async () => {
    setPreviewing(true);
    setError(null);
    try {
      const pdf = await window.api.intakeForms.buildAbnPdf({ clientId, abn });
      openPdf({ base64: pdf.base64Pdf, name: 'Medicare ABN (preview).pdf' });
    } catch (err: any) {
      setError(cleanErr(err, 'Could not open the ABN'));
    } finally {
      setPreviewing(false);
    }
  };
  const setAbnField = (k: keyof AbnInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const v = e.target.value;
    setAbn(prev => ({ ...prev, [k]: v }));
  };
  const nothingChosen = selected.length === 0 && !abnOn;
  const abnBlocked = abnOn && abnIssues.length > 0;

  const toggle = (id: number) => setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      await window.api.intakeForms.fax({
        templateIds: selected.map(t => t.id),
        clientId,
        faxNumber: faxNumber.trim(),
        recipientName: clientName,
        coverNote: note.trim() || undefined,
        saveFaxToClient: saveToClient && differsFromFile,
        abn: abnOn ? abn : null,
      });
      setStep('sent');
      onSent?.();
    } catch (err: any) {
      setError(cleanErr(err, 'The fax could not be sent'));
      setStep('edit');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" data-testid="intake-fax-modal">
      <div className="absolute inset-0 bg-black/40" onClick={() => !sending && onClose()} />
      <div className="relative bg-white rounded-xl shadow-xl w-full max-w-lg mx-4 max-h-[88vh] flex flex-col">
        <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b">
          <h2 className="text-lg font-semibold text-[var(--color-text)] flex items-center gap-2">
            <Printer size={18} className="text-violet-600" /> {selected.length === 0 && abnOn ? 'Fax Medicare ABN' : 'Fax intake packet'}
          </h2>
          <button onClick={onClose} disabled={sending} className="p-2 hover:bg-gray-100 rounded-lg"><X size={18} /></button>
        </div>

        {provider && !provider.configured ? (
          <div className="px-6 py-8 text-center">
            <Printer size={32} className="mx-auto text-gray-400 mb-3 opacity-60" />
            <p className="text-sm font-medium text-[var(--color-text)] mb-1">Fax isn't set up yet</p>
            <p className="text-sm text-[var(--color-text-secondary)] mb-5">Connect your fax service in <strong>Settings → Fax</strong> first.</p>
            <div className="flex justify-center gap-2">
              <button className="btn-secondary" onClick={onClose}>Close</button>
              <button className="btn-primary" onClick={() => { onClose(); navigate('/settings?section=fax'); }}>Go to Settings</button>
            </div>
          </div>
        ) : step === 'sent' ? (
          <div className="px-6 py-8 text-center" data-testid="intake-fax-sent">
            <CheckCircle size={32} className="mx-auto text-teal-600 mb-3" />
            <p className="text-sm font-medium text-[var(--color-text)] mb-1">Fax queued to {prettyFax(faxNumber)}</p>
            <p className="text-sm text-[var(--color-text-secondary)] mb-5">
              Follow it under Faxes out on the Dashboard. It shows as waiting until the signed copy comes back.
              A copy of what was sent is in {clientName}'s documents.
            </p>
            <button className="btn-primary" onClick={onClose}>Done</button>
          </div>
        ) : step === 'confirm' ? (
          <>
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-3" data-testid="intake-fax-confirm">
              <p className="text-sm text-[var(--color-text)]">Send this fax now?</p>
              <dl className="text-sm grid grid-cols-[90px_1fr] gap-y-1.5">
                <dt className="text-[var(--color-text-secondary)]">To</dt>
                <dd className="font-semibold">{clientName} · {prettyFax(faxNumber)}</dd>
                {selected.length > 0 && (<>
                  <dt className="text-[var(--color-text-secondary)]">Forms</dt>
                  <dd>{selected.map(t => t.name).join(', ')}</dd>
                </>)}
                {abnOn && (<>
                  <dt className="text-[var(--color-text-secondary)]">ABN</dt>
                  <dd>Medicare ABN (CMS-R-131), filled in for {first}. The three options, signature and date are left blank for {first}.</dd>
                </>)}
                <dt className="text-[var(--color-text-secondary)]">Also</dt>
                <dd>A cover sheet{note.trim() ? ' with your note' : ''}.{selected.length > 0 ? ` ${clientName}'s name and date of birth are printed on the forms.` : ''}</dd>
              </dl>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Check the number with the client. A fax to the wrong number sends their name and date of birth to a stranger.
              </p>
              {error && <p className="text-sm text-red-600">{error}</p>}
            </div>
            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t">
              <button className="btn-secondary" onClick={() => setStep('edit')} disabled={sending}>Back</button>
              <button className="btn-primary flex items-center gap-1.5" onClick={send} disabled={sending} data-testid="intake-fax-send">
                <Printer size={14} /> {sending ? 'Sending…' : 'Yes, send fax'}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              <div>
                <h3 className="text-sm font-medium text-[var(--color-text)] mb-2">Forms</h3>
                {templates.length === 0 ? (
                  <p className="text-sm text-[var(--color-text-secondary)]">No intake forms yet. Add them under Intake Forms.</p>
                ) : (
                  <div className="space-y-1">
                    {templates.map(t => (
                      <label key={t.id} className={`flex items-center gap-3 px-3 py-1.5 rounded-lg cursor-pointer border ${selectedIds.includes(t.id) ? 'bg-teal-50 border-teal-200' : 'border-transparent hover:bg-gray-50'}`}>
                        <input type="checkbox" className="rounded border-gray-300 text-teal-600" checked={selectedIds.includes(t.id)} onChange={() => toggle(t.id)} />
                        <FileText size={14} className={t.pdf_filename ? 'text-violet-600 shrink-0' : 'text-teal-600 shrink-0'} />
                        <span className="text-sm flex-1 min-w-0 truncate">{t.name}</span>
                        <span className="text-[11px] text-[var(--color-text-secondary)] whitespace-nowrap">
                          {t.pdf_filename ? `Your PDF · ${t.pdf_page_count || '?'} p.` : 'Built-in'}{!t.is_active ? ' · off' : ''}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-[var(--color-border)]" data-testid="intake-fax-abn">
                <label className="flex items-start gap-3 px-3 py-2 cursor-pointer">
                  <input type="checkbox" className="mt-0.5 rounded border-gray-300 text-teal-600" checked={abnOn} onChange={(e) => setAbnOn(e.target.checked)} data-testid="intake-fax-abn-toggle" />
                  <span className="text-sm">
                    <span className="font-medium">Add for {first}: Medicare ABN</span>
                    <span className="block text-xs text-[var(--color-text-secondary)]">
                      Only when you expect Medicare won't pay for specific care, like sessions beyond the plan of care. Never for every patient.
                    </span>
                  </span>
                </label>
                {abnOn && (
                  <div className="px-3 pb-3 space-y-2.5 border-t border-[var(--color-border)] pt-2.5">
                    <div>
                      <label className="label" htmlFor="abn-service">Item, test, service or care</label>
                      <textarea id="abn-service" className="textarea text-sm w-full" rows={3} maxLength={260} value={abn.service} onChange={setAbnField('service')} />
                    </div>
                    <div>
                      <label className="label" htmlFor="abn-reason">Reason Medicare may not pay</label>
                      <textarea id="abn-reason" className="textarea text-sm w-full" rows={3} maxLength={300} value={abn.reason} onChange={setAbnField('reason')} />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="label" htmlFor="abn-cost">Estimated cost</label>
                        <textarea id="abn-cost" className="textarea text-sm w-full" rows={2} maxLength={120} value={abn.cost} onChange={setAbnField('cost')} />
                      </div>
                      <div>
                        <label className="label" htmlFor="abn-id">ID number (optional)</label>
                        <input id="abn-id" className="input w-full" value={abn.idNumber || ''} onChange={setAbnField('idNumber')} placeholder="Chart number" maxLength={30} />
                        <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">Never the Medicare or Social Security number.</p>
                      </div>
                    </div>
                    <div>
                      <label className="label" htmlFor="abn-extra">Additional information (optional)</label>
                      <input id="abn-extra" className="input w-full" value={abn.additionalInfo || ''} onChange={setAbnField('additionalInfo')} maxLength={160} />
                    </div>
                    {abnIssues.length > 0 && (
                      <ul className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 list-disc pl-6" data-testid="intake-fax-abn-issues">
                        {abnIssues.map((m) => <li key={m}>{m}</li>)}
                      </ul>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-[var(--color-text-secondary)]">
                        {first} picks the option and signs. Keep the signed copy for 5 years.
                      </p>
                      <button type="button" className="btn-secondary btn-sm flex items-center gap-1 whitespace-nowrap" onClick={previewAbn} disabled={previewing || abnBlocked} data-testid="intake-fax-abn-preview">
                        <Eye size={13} /> {previewing ? 'Opening…' : 'Preview'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="label" htmlFor="intake-fax-number">Client's fax number</label>
                <input
                  id="intake-fax-number"
                  className="input w-full"
                  type="tel"
                  value={faxNumber}
                  onChange={(e) => setFaxNumber(e.target.value)}
                  placeholder="(555) 123-4567"
                />
                {!clientFax && !faxNumber && (
                  <p className="text-xs text-amber-700 mt-1">No fax number on file for {clientName}.</p>
                )}
                {faxNumber && differsFromFile && (
                  <label className="flex items-center gap-2 mt-1.5 text-xs text-[var(--color-text-secondary)] cursor-pointer">
                    <input type="checkbox" className="rounded border-gray-300 text-teal-600" checked={saveToClient} onChange={(e) => setSaveToClient(e.target.checked)} />
                    Save as {clientName}'s fax number
                  </label>
                )}
              </div>

              <div>
                <label className="label" htmlFor="intake-fax-note">Note on the cover sheet</label>
                <textarea id="intake-fax-note" className="textarea text-sm w-full" rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>

              {error && (
                <p className="text-sm text-red-600 flex items-start gap-1.5"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {error}</p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t">
              <button className="btn-secondary" onClick={onClose}>Cancel</button>
              <button
                className="btn-primary flex items-center gap-1.5"
                onClick={() => { setError(null); setStep('confirm'); }}
                disabled={!provider || nothingChosen || !faxOk || abnBlocked}
                title={!faxOk ? 'Enter a 10-digit fax number' : nothingChosen ? 'Choose at least one form' : abnBlocked ? 'Finish the ABN first' : undefined}
                data-testid="intake-fax-review"
              >
                Review and send
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
