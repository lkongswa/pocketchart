import React, { useState, useEffect } from 'react';
import { X, Plus } from 'lucide-react';
import type { ContractedEntity, BillingCycle, InvoiceColumnKey } from '@shared/types';
import {
  INVOICE_COLUMNS,
  ENTITY_INVOICE_DEFAULT_COLUMNS,
  parseInvoiceColumns,
  parseClientEmails,
} from '@shared/types';
import { exampleSlpTreatmentCode } from '@shared/slpCodes2027';

interface EntityFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: () => void;
  entity?: ContractedEntity | null;
}

const US_STATES = [
  'AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN',
  'IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH',
  'NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT',
  'VT','VA','WA','WV','WI','WY',
];

export default function EntityFormModal({ isOpen, onClose, onSave, entity }: EntityFormModalProps) {
  const [name, setName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactLastName, setContactLastName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  // Extra addresses CC'd on every invoice email to this agency (AP inbox, a second coordinator, …).
  const [ccEmails, setCcEmails] = useState<string[]>([]);
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [zip, setZip] = useState('');
  const [defaultNoteType, setDefaultNoteType] = useState('soap');
  const [notes, setNotes] = useState('');
  const [requiresNotes, setRequiresNotes] = useState(false);
  // W-2 job: the agency pays through payroll, so nothing is invoiced.
  const [isW2, setIsW2] = useState(false);
  // Visits that were waiting for an invoice, told to the user before an agency is switched to W-2.
  const [waiting, setWaiting] = useState<number | null>(null);
  const [goalsEveryNote, setGoalsEveryNote] = useState(false);
  const [defaultCpt, setDefaultCpt] = useState('');
  const [baaOnFile, setBaaOnFile] = useState(false);
  const [baaSignedDate, setBaaSignedDate] = useState('');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [billingDay, setBillingDay] = useState(1);
  // Flat fees for cancelled / no-show visits ('' = not billable → $0).
  const [cancellationFee, setCancellationFee] = useState('');
  const [noShowFee, setNoShowFee] = useState('');
  const [invoiceCols, setInvoiceCols] = useState<InvoiceColumnKey[]>(ENTITY_INVOICE_DEFAULT_COLUMNS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (entity) {
      setName(entity.name || '');
      setContactName(entity.contact_name || '');
      setContactLastName(entity.contact_last_name || '');
      setContactEmail(entity.contact_email || '');
      setContactPhone(entity.contact_phone || '');
      setCcEmails(parseClientEmails(entity.additional_emails).map((e) => e.email));
      setStreet(entity.billing_address_street || '');
      setCity(entity.billing_address_city || '');
      setState(entity.billing_address_state || '');
      setZip(entity.billing_address_zip || '');
      setDefaultNoteType(entity.default_note_type || 'soap');
      setNotes(entity.notes || '');
      setRequiresNotes(Boolean(entity.requires_notes));
      setIsW2(Boolean(entity.is_w2));
      setGoalsEveryNote(Boolean(entity.goals_on_every_note));
      setDefaultCpt(entity.default_cpt_code || '');
      setBaaOnFile(Boolean(entity.baa_on_file));
      setBaaSignedDate(entity.baa_signed_date || '');
      setBillingCycle((entity.billing_cycle as BillingCycle) || 'monthly');
      setBillingDay(entity.billing_day || 1);
      setCancellationFee(entity.cancellation_fee != null ? String(entity.cancellation_fee) : '');
      setNoShowFee(entity.no_show_fee != null ? String(entity.no_show_fee) : '');
      setInvoiceCols(parseInvoiceColumns(entity.invoice_columns, ENTITY_INVOICE_DEFAULT_COLUMNS));
    } else {
      setName('');
      setContactName('');
      setContactLastName('');
      setContactEmail('');
      setContactPhone('');
      setCcEmails([]);
      setStreet('');
      setCity('');
      setState('');
      setZip('');
      setDefaultNoteType('soap');
      setNotes('');
      setRequiresNotes(false);
      setIsW2(false);
      setGoalsEveryNote(false);
      setDefaultCpt('');
      setBaaOnFile(false);
      setBaaSignedDate('');
      setBillingCycle('monthly');
      setBillingDay(1);
      setCancellationFee('');
      setNoShowFee('');
      setInvoiceCols(ENTITY_INVOICE_DEFAULT_COLUMNS);
    }
    setError('');
  }, [entity, isOpen]);

  useEffect(() => {
    setWaiting(null);
    if (!isOpen || !entity || entity.is_w2 || !isW2) return;
    let stale = false;
    window.api.billing.getOverview()
      .then((o) => { if (!stale) setWaiting(o.items.filter((i) => i.entity_id === entity.id && i.lane === 'con' && i.stage === 'bill').reduce((t, i) => t + (i.sessions || 1), 0)); })
      .catch(() => { /* the count is only a courtesy */ });
    return () => { stale = true; };
  }, [isOpen, entity, isW2]);

  const toggleCol = (key: InvoiceColumnKey) => {
    setInvoiceCols((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  if (!isOpen) return null;

  const handleSave = async () => {
    if (!name.trim()) {
      setError('Agency name is required');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const data = {
        name: name.trim(),
        contact_name: contactName.trim(),
        contact_last_name: contactLastName.trim(),
        contact_email: contactEmail.trim(),
        contact_phone: contactPhone.trim(),
        additional_emails: JSON.stringify(
          ccEmails.map((e) => e.trim()).filter(Boolean).map((email) => ({ email, reminders: false, receipts: true }))
        ),
        billing_address_street: street.trim(),
        billing_address_city: city.trim(),
        billing_address_state: state,
        billing_address_zip: zip.trim(),
        default_note_type: defaultNoteType as ContractedEntity['default_note_type'],
        notes: notes.trim(),
        requires_notes: requiresNotes ? 1 : 0,
        is_w2: isW2 ? 1 : 0,
        goals_on_every_note: goalsEveryNote ? 1 : 0,
        default_cpt_code: defaultCpt.trim(),
        baa_on_file: baaOnFile ? 1 : 0,
        baa_signed_date: baaSignedDate || null,
        billing_cycle: billingCycle,
        billing_day: billingDay,
        cancellation_fee: cancellationFee.trim() === '' ? null : (parseFloat(cancellationFee) || 0),
        no_show_fee: noShowFee.trim() === '' ? null : (parseFloat(noShowFee) || 0),
        invoice_columns: JSON.stringify(invoiceCols),
      };

      if (entity) {
        await window.api.contractedEntities.update(entity.id, data);
      } else {
        await window.api.contractedEntities.create(data);
      }
      onSave();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save agency');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-[var(--color-surface)] rounded-xl shadow-xl w-full max-w-lg mx-4 max-h-[90vh] overflow-y-auto">
        <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b border-[var(--color-border)]">
          <h2 className="text-lg font-semibold text-[var(--color-text)]">
            {entity ? 'Edit Contracted Agency' : 'Add Contracted Agency'}
          </h2>
          <button onClick={onClose} className="text-[var(--color-text-secondary)] hover:text-[var(--color-text)]">
            <X size={20} />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div className="text-sm text-red-600 bg-red-50 px-3 py-2 rounded-lg">{error}</div>
          )}

          <div>
            <label className="label">Agency Name *</label>
            <input className="input w-full" value={name} onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Lake Forest Hospice" autoFocus />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Contact First Name</label>
              <input className="input w-full" value={contactName} onChange={(e) => setContactName(e.target.value)}
                placeholder="e.g., Sarah" />
            </div>
            <div>
              <label className="label">Contact Last Name</label>
              <input className="input w-full" value={contactLastName} onChange={(e) => setContactLastName(e.target.value)}
                placeholder="e.g., Johnson" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Contact Phone</label>
              <input className="input w-full" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)}
                placeholder="(555) 123-4567" />
            </div>
            <div>
              <label className="label">Contact Email</label>
              <input className="input w-full" type="email" value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)} placeholder="billing@example.com" />
            </div>
          </div>

          {!isW2 && <div>
            <label className="label">Additional emails (CC on invoices)</label>
            <p className="text-xs text-[var(--color-text-secondary)] -mt-1 mb-2">
              Extra addresses copied on every invoice email to this agency (e.g. accounts payable or a second coordinator).
            </p>
            <div className="space-y-2">
              {ccEmails.map((email, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="email"
                    className="input flex-1"
                    placeholder="ap@agency.com"
                    value={email}
                    onChange={(e) => setCcEmails((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))}
                  />
                  <button type="button" className="p-1.5 text-gray-400 hover:text-red-600" title="Remove"
                    onClick={() => setCcEmails((prev) => prev.filter((_, i) => i !== idx))}>
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
            <button type="button" className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] hover:opacity-80"
              onClick={() => setCcEmails((prev) => [...prev, ''])}>
              <Plus size={14} /> Add email
            </button>
          </div>}

          <div className="border-t border-[var(--color-border)] pt-4">
            <p className="text-xs font-medium text-[var(--color-text-secondary)] mb-3 uppercase tracking-wide">
              Compliance
            </p>
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-[var(--color-text)]">BAA on file</div>
                <div className="text-xs text-[var(--color-text-secondary)]">
                  Business Associate Agreement signed with this agency — required before emailing clinical documentation
                </div>
              </div>
              <button
                type="button"
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none flex-shrink-0 ${baaOnFile ? 'bg-purple-500' : 'bg-gray-300'}`}
                onClick={() => setBaaOnFile(!baaOnFile)}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${baaOnFile ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
            {baaOnFile && (
              <div className="mt-3">
                <label className="label">BAA Signed Date (optional)</label>
                <input className="input w-full" type="date" value={baaSignedDate}
                  onChange={(e) => setBaaSignedDate(e.target.value)} />
              </div>
            )}
          </div>

          <div className="border-t border-[var(--color-border)] pt-4">
            <p className="text-xs font-medium text-[var(--color-text-secondary)] mb-3 uppercase tracking-wide">
              Billing Address
            </p>
            <div className="space-y-3">
              <div>
                <label className="label">Street</label>
                <input className="input w-full" value={street} onChange={(e) => setStreet(e.target.value)} />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="label">City</label>
                  <input className="input w-full" value={city} onChange={(e) => setCity(e.target.value)} />
                </div>
                <div>
                  <label className="label">State</label>
                  <select className="select w-full" value={state} onChange={(e) => setState(e.target.value)}>
                    <option value="">--</option>
                    {US_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label">ZIP</label>
                  <input className="input w-full" value={zip} onChange={(e) => setZip(e.target.value)} maxLength={10} />
                </div>
              </div>
            </div>
          </div>

          <div>
            <label className="label">Default Note Type</label>
            <select className="select w-full" value={defaultNoteType} onChange={(e) => setDefaultNoteType(e.target.value)}>
              <option value="soap">SOAP Note</option>
              <option value="evaluation">Evaluation</option>
              <option value="progress_report">Progress Report</option>
            </select>
          </div>

          <div className="border-t border-[var(--color-border)] pt-4">
            <p className="text-xs font-medium text-[var(--color-text-secondary)] mb-3 uppercase tracking-wide">
              Billing Settings
            </p>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4" data-testid="entity-w2">
                <div>
                  <div className="text-sm font-medium text-[var(--color-text)]">W-2 job (no invoices)</div>
                  <div className="text-xs text-[var(--color-text-secondary)]">
                    You are this agency's employee and they pay you through payroll. Visits are scheduled, documented and counted, but never invoiced.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isW2}
                  aria-label="W-2 job (no invoices)"
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none flex-shrink-0 ${isW2 ? 'bg-purple-500' : 'bg-gray-300'}`}
                  onClick={() => setIsW2(!isW2)}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${isW2 ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
              {isW2 && (
                <div className="text-xs rounded-lg px-3 py-2 bg-purple-50 text-purple-800">
                  The rate on each visit (or in this agency's fee schedule) is your expected pay. It counts in your Billing totals once the visit's paperwork is done.
                  {entity && !entity.is_w2 && (
                    <>
                      {' '}
                      {waiting === null ? '' : waiting > 0
                        ? `${waiting} visit${waiting === 1 ? '' : 's'} waiting for an invoice will stop asking for one.`
                        : 'No visits are waiting for an invoice.'}
                      {' '}Invoices already made stay as they are.
                    </>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-[var(--color-text)]">Document in PocketChart</div>
                  <div className="text-xs text-[var(--color-text-secondary)]">Therapists write SOAP notes in this app for this agency</div>
                </div>
                <button
                  type="button"
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${requiresNotes ? 'bg-purple-500' : 'bg-gray-300'}`}
                  onClick={() => setRequiresNotes(!requiresNotes)}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${requiresNotes ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-[var(--color-text)]">Default CPT code</div>
                  <div className="text-xs text-[var(--color-text-secondary)]">{isW2 ? 'If this job requires a specific code, it fills in on every note (still editable)' : 'If this contract requires a specific code, it fills in on every note and invoice line (still editable)'}</div>
                </div>
                <input
                  type="text"
                  className="input w-28 text-sm font-mono text-center"
                  placeholder={`e.g. ${exampleSlpTreatmentCode(new Date().toISOString().slice(0, 10))}`}
                  value={defaultCpt}
                  onChange={(e) => setDefaultCpt(e.target.value.toUpperCase())}
                  maxLength={12}
                />
              </div>

              {requiresNotes && (
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-medium text-[var(--color-text)]">Every eval goal on every note</div>
                    <div className="text-xs text-[var(--color-text-secondary)]">Session notes list all goals from the eval, marked "not addressed" when skipped</div>
                  </div>
                  <button
                    type="button"
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${goalsEveryNote ? 'bg-purple-500' : 'bg-gray-300'}`}
                    onClick={() => setGoalsEveryNote(!goalsEveryNote)}
                  >
                    <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${goalsEveryNote ? 'translate-x-6' : 'translate-x-1'}`} />
                  </button>
                </div>
              )}

              {!isW2 && <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Invoice Cycle</label>
                  <select className="select w-full" value={billingCycle} onChange={(e) => setBillingCycle(e.target.value as BillingCycle)}>
                    <option value="weekly">Weekly</option>
                    <option value="biweekly">Bi-weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="custom">Custom</option>
                  </select>
                </div>
                {(billingCycle === 'monthly') && (
                  <div>
                    <label className="label">Invoice Day of Month</label>
                    <input className="input w-full" type="number" min={1} max={28} value={billingDay}
                      onChange={(e) => setBillingDay(parseInt(e.target.value, 10) || 1)} />
                  </div>
                )}
                {(billingCycle === 'weekly' || billingCycle === 'biweekly') && (
                  <div>
                    <label className="label">Invoice Day of Week</label>
                    <select className="select w-full" value={billingDay} onChange={(e) => setBillingDay(parseInt(e.target.value, 10))}>
                      {['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((d, i) => (
                        <option key={i} value={i}>{d}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>}

              {/* Cancellation / no-show fees — blank means those visits bill $0 */}
              {!isW2 && <div className="grid grid-cols-2 gap-3 mt-3">
                <div>
                  <label className="label">Cancellation Fee</label>
                  <div className="relative">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-[var(--color-text-secondary)]">$</span>
                    <input className="input w-full pl-6" type="number" min={0} step="0.01" placeholder="0.00"
                      value={cancellationFee} onChange={(e) => setCancellationFee(e.target.value)} />
                  </div>
                </div>
                <div>
                  <label className="label">No-Show Fee</label>
                  <div className="relative">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-[var(--color-text-secondary)]">$</span>
                    <input className="input w-full pl-6" type="number" min={0} step="0.01" placeholder="0.00"
                      value={noShowFee} onChange={(e) => setNoShowFee(e.target.value)} />
                  </div>
                </div>
                <p className="col-span-2 text-[11px] text-[var(--color-text-secondary)] -mt-1">
                  Leave blank to bill nothing for cancelled / no-show visits.
                </p>
              </div>}
            </div>
          </div>

          {!isW2 && <div className="border-t border-[var(--color-border)] pt-4">
            <p className="text-xs font-medium text-[var(--color-text-secondary)] mb-1 uppercase tracking-wide">
              Invoice Template
            </p>
            <p className="text-xs text-[var(--color-text-secondary)] mb-3">
              Pick which columns show on this contract's invoices (editor + PDF). Amount is always shown.
            </p>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(INVOICE_COLUMNS) as InvoiceColumnKey[]).map((key) => {
                const col = INVOICE_COLUMNS[key];
                const checked = invoiceCols.includes(key);
                return (
                  <label
                    key={key}
                    className={`flex items-start gap-2 px-3 py-2 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-purple-50 border-purple-200'
                        : 'bg-[var(--color-surface)] border-[var(--color-border)] hover:bg-gray-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCol(key)}
                      className="mt-0.5"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[var(--color-text)]">{col.label}</div>
                      {col.helpText && (
                        <div className="text-[11px] text-[var(--color-text-secondary)] leading-tight">
                          {col.helpText}
                        </div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>}

          <div>
            <label className="label">Internal Notes</label>
            <textarea className="textarea w-full" rows={3} value={notes}
              onChange={(e) => setNotes(e.target.value)} placeholder="Private notes about this agency..." />
          </div>
        </div>

        <div className="flex justify-end gap-3 px-6 py-4 border-t border-[var(--color-border)]">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={handleSave} disabled={saving || !name.trim()}>
            {saving ? 'Saving...' : entity ? 'Save Changes' : 'Add Contracted Agency'}
          </button>
        </div>
      </div>
    </div>
  );
}
