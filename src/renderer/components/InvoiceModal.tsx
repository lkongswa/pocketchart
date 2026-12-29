import React, { useState, useEffect, useMemo } from 'react';
import { X, Plus, Trash2, Calculator, Building2, User, CheckSquare, Square, CalendarCheck } from 'lucide-react';
import type { Client, ClientDiscount, ContractedEntity, Invoice, InvoiceItem, FeeScheduleEntry, Note, InvoiceColumnKey, UnbilledSession } from '../../shared/types';
import {
  INVOICE_COLUMNS,
  ENTITY_INVOICE_DEFAULT_COLUMNS,
  CLIENT_INVOICE_DEFAULT_COLUMNS,
  parseInvoiceColumns,
  entityInvoiceColumns,
} from '../../shared/types';
import ClientDiscountBadge from './ClientDiscountBadge';
import { retiredSlpCodeNotice } from '../../shared/slpCodes2027';
import { PrivatePayTag } from './WhoPaysField';
import { effectivePayer, hasInsuranceOnFile } from '../../shared/billingOptions';

interface InvoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (invoice: Invoice) => void;
  clients: Client[];
  entities?: ContractedEntity[];
  feeSchedule: FeeScheduleEntry[];
  invoice?: Invoice & { items: InvoiceItem[] };
  preSelectedClientId?: number;
}

type BillToType = 'client' | 'entity';

/** Per-session choices in the "Sessions to bill" panel. `extra` = additional CPTs from the note. */
interface ApptLine { selected: boolean; cpt: string; units: number; extra?: Array<{ code: string; units: number }> }

const SOURCE_TAG: Record<UnbilledSession['source'], { label: string; cls: string; title: string }> = {
  signed:   { label: 'Note',          cls: 'bg-emerald-100 text-emerald-700', title: 'Signed note' },
  draft:    { label: 'Draft note',    cls: 'bg-amber-100 text-amber-700',     title: 'Note not signed yet' },
  calendar: { label: 'Calendar only', cls: 'bg-gray-100 text-gray-600',       title: 'Appointment with no note' },
};

const formatApptDate = (d: string) => {
  const dt = new Date(d + 'T12:00:00');
  return Number.isNaN(dt.getTime()) ? d : dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
};
const formatApptTime = (t: string | null) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h)) return t;
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

export default function InvoiceModal({
  isOpen,
  onClose,
  onSave,
  clients,
  entities = [],
  feeSchedule,
  invoice,
  preSelectedClientId,
}: InvoiceModalProps) {
  const [billToType, setBillToType] = useState<BillToType>('client');
  const [clientId, setClientId] = useState<number | ''>(invoice?.client_id || preSelectedClientId || '');
  const [showInsuranceSessions, setShowInsuranceSessions] = useState(false);
  const [entityId, setEntityId] = useState<number | ''>(invoice?.entity_id || '');
  const [invoiceDate, setInvoiceDate] = useState(
    invoice?.invoice_date || new Date().toISOString().slice(0, 10)
  );
  const [dueDate, setDueDate] = useState(invoice?.due_date || '');
  const [notes, setNotes] = useState(invoice?.notes || '');
  const [status, setStatus] = useState(invoice?.status || 'draft');
  const [items, setItems] = useState<Partial<InvoiceItem>[]>(
    invoice?.items || [{ description: '', cpt_code: '', units: 1, unit_price: 0, amount: 0 }]
  );
  const [discountPercent, setDiscountPercent] = useState(0);
  const [unbilledNotes, setUnbilledNotes] = useState<Note[]>([]);
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<number>>(new Set());
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activeDiscounts, setActiveDiscounts] = useState<ClientDiscount[]>([]);
  // Every unbilled session (signed note / draft note / calendar-only) — bill in bulk, CPT per session.
  const [sessions, setSessions] = useState<UnbilledSession[]>([]);
  const [sessLines, setSessLines] = useState<Record<string, ApptLine>>({});
  const [bulkCpt, setBulkCpt] = useState('');

  // Load default discount from settings + active client discount
  useEffect(() => {
    if (isOpen && !invoice) {
      window.api.settings.get('prompt_pay_discount').then((val) => {
        const pct = parseFloat(val || '0');
        setDiscountPercent(isNaN(pct) ? 0 : pct);
      }).catch(() => setDiscountPercent(0));
    }
  }, [isOpen, invoice]);

  // Load active discounts when client changes
  useEffect(() => {
    if (isOpen && clientId && billToType === 'client') {
      window.api.clientDiscounts.getActive(clientId as number).then((discounts) => {
        const list = discounts || [];
        setActiveDiscounts(list);
        // For persistent percent discounts, apply the first one found
        const persistentPct = list.find(d => d.discount_type === 'persistent' && d.discount_percent);
        if (persistentPct) {
          setDiscountPercent(persistentPct.discount_percent!);
        }
      }).catch(() => setActiveDiscounts([]));
    } else {
      setActiveDiscounts([]);
    }
  }, [isOpen, clientId, billToType]);

  // Sync state when invoice prop changes
  useEffect(() => {
    if (invoice) {
      const isEntity = !!invoice.entity_id;
      setBillToType(isEntity ? 'entity' : 'client');
      setClientId(invoice.client_id || '');
      setEntityId(invoice.entity_id || '');
      setInvoiceDate(invoice.invoice_date || new Date().toISOString().slice(0, 10));
      setDueDate(invoice.due_date || '');
      setNotes(invoice.notes || '');
      setStatus(invoice.status || 'draft');
      setItems(invoice.items?.length ? invoice.items : [{ description: '', cpt_code: '', units: 1, unit_price: 0, amount: 0 }]);
      setSelectedNoteIds(new Set());
      // Back-calculate discount % from existing invoice
      const subtotal = (invoice.items || []).reduce((sum: number, it: InvoiceItem) => sum + (it.amount || 0), 0);
      if (subtotal > 0 && invoice.discount_amount > 0) {
        setDiscountPercent(Math.round((invoice.discount_amount / subtotal) * 100 * 100) / 100);
      } else {
        setDiscountPercent(0);
      }
    } else {
      setBillToType('client');
      setClientId(preSelectedClientId || '');
      setEntityId('');
      setInvoiceDate(new Date().toISOString().slice(0, 10));
      setDueDate('');
      setNotes('');
      setStatus('draft');
      setItems([{ description: '', cpt_code: '', units: 1, unit_price: 0, amount: 0 }]);
      setUnbilledNotes([]);
      setSelectedNoteIds(new Set());
    }
  }, [invoice, preSelectedClientId]);

  // Load unbilled notes when client/entity changes
  useEffect(() => {
    const loadNotes = async () => {
      if (billToType === 'client' && !clientId) { setUnbilledNotes([]); return; }
      if (billToType === 'entity' && !entityId) { setUnbilledNotes([]); return; }

      setLoadingNotes(true);
      try {
        let allNotes: Note[];
        if (billToType === 'client') {
          allNotes = await window.api.notes.listByClient(clientId as number);
        } else {
          // For entities, get notes linked to this entity
          allNotes = await window.api.notes.list({ entityId: entityId as number });
        }
        // Filter to signed notes only
        const signed = allNotes.filter((n) => n.signed_at);

        // Exclude notes that are already on an invoice
        const billedMap = await window.api.invoices.noteStatuses();
        const unbilled = signed.filter((n) => !billedMap[n.id]);

        setUnbilledNotes(unbilled);
        // Pre-select all unbilled
        setSelectedNoteIds(new Set(unbilled.map(n => n.id)));
      } catch (err) {
        console.error('Failed to load notes:', err);
      } finally {
        setLoadingNotes(false);
      }
    };
    loadNotes();
  }, [clientId, entityId, billToType]);

  /** Current fee row for a CPT — newest effective_date wins (matches note fee lookup). */
  const feeFor = (code: string): FeeScheduleEntry | undefined => {
    if (!code) return undefined;
    return feeSchedule
      .filter((f) => f.cpt_code === code)
      .sort((a, b) => (b.effective_date || '').localeCompare(a.effective_date || ''))[0];
  };
  const cptOptions = useMemo(
    () => Array.from(new Set(feeSchedule.map((f) => f.cpt_code).filter(Boolean))).sort(),
    [feeSchedule]
  );

  // Load every unbilled past session — signed notes, draft notes, calendar-only visits — as one
  // list (private-pay clients only; new invoices only). Note CPTs pre-fill; calendar visits get
  // the client's default / last-billed CPT.
  useEffect(() => {
    if (!isOpen || invoice || billToType !== 'client' || !clientId) {
      setSessions([]);
      setSessLines({});
      return;
    }
    setShowInsuranceSessions(false);
    const insured = hasInsuranceOnFile(clients.find((c) => c.id === clientId));
    window.api.billing.unbilledSessions(clientId as number).then(({ sessions: list, suggestedCpt }) => {
      setSessions(list || []);
      setBulkCpt(suggestedCpt || '');
      const lines: Record<string, ApptLine> = {};
      for (const s of list || []) {
        const first = s.cpt_lines[0];
        const cpt = first?.code || suggestedCpt || '';
        lines[s.key] = {
          // Sessions headed for the insurance claim start unticked.
          selected: !(insured && effectivePayer(s.payer_type, true) === 'insurance'),
          cpt,
          units: first?.units || feeFor(cpt)?.default_units || 1,
          extra: s.cpt_lines.slice(1),
        };
      }
      setSessLines(lines);
    }).catch(() => { setSessions([]); setSessLines({}); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, invoice, billToType, clientId]);

  // Sessions already pulled into the line items drop out of the panel (and come back if removed).
  const noteIdsOnInvoice = new Set(items.map((it) => it.note_id).filter((x): x is number => typeof x === 'number'));
  const apptIdsOnInvoice = new Set(items.map((it) => it.appointment_id).filter((x): x is number => typeof x === 'number'));
  const openSessions = sessions.filter((s) =>
    !(s.note_id && noteIdsOnInvoice.has(s.note_id)) && !(s.appointment_id && apptIdsOnInvoice.has(s.appointment_id))
  );
  // A patient with insurance on file: sessions that go on the insurance claim are left off the
  // invoice (hidden, unticked) unless asked for. A patient without insurance sees every session as before.
  const invoiceClient = clients.find((c) => c.id === clientId) || null;
  const invoiceClientInsured = hasInsuranceOnFile(invoiceClient);
  const isInsuranceSession = (s: UnbilledSession) => invoiceClientInsured && effectivePayer(s.payer_type, true) === 'insurance';
  const insuranceSessions = openSessions.filter(isInsuranceSession);
  const visibleSessions = showInsuranceSessions ? openSessions : openSessions.filter((s) => !isInsuranceSession(s));
  const selectedSessions = visibleSessions.filter((s) => sessLines[s.key]?.selected);
  const selectedMissingCpt = selectedSessions.some((s) => !sessLines[s.key]?.cpt);

  const updateSessLine = (key: string, patch: Partial<ApptLine>) => {
    setSessLines((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  };
  const setSessCpt = (key: string, cpt: string) => {
    updateSessLine(key, { cpt, units: feeFor(cpt)?.default_units || 1 });
  };
  const applyBulkCpt = (cpt: string) => {
    setBulkCpt(cpt);
    setSessLines((prev) => {
      const next = { ...prev };
      for (const s of selectedSessions) next[s.key] = { ...next[s.key], cpt, units: feeFor(cpt)?.default_units || 1 };
      return next;
    });
  };
  const toggleAllSessions = () => {
    const allOn = selectedSessions.length === visibleSessions.length;
    setSessLines((prev) => {
      const next = { ...prev };
      for (const s of visibleSessions) next[s.key] = { ...next[s.key], selected: !allOn };
      return next;
    });
  };

  const handleAddSessions = () => {
    const newItems: Partial<InvoiceItem>[] = [];
    for (const s of selectedSessions) {
      const line = sessLines[s.key];
      // Main CPT (editable) + any extra CPTs the note carries (e.g. 92507 + 92526, or 92658 + its add-on 92659).
      for (const c of [{ code: line.cpt, units: line.units || 1 }, ...(line.extra || [])]) {
        const fee = feeFor(c.code);
        const unitPrice = fee?.amount || 0;
        newItems.push({
          appointment_id: s.appointment_id,
          note_id: s.note_id,
          cpt_code: c.code,
          description: fee?.description || 'Therapy session',
          service_date: s.date,
          units: c.units,
          unit_price: unitPrice,
          amount: Math.round(unitPrice * c.units * 100) / 100,
        });
      }
    }
    // Drop the untouched blank starter row so the invoice is just the sessions.
    const kept = items.filter((it) => it.appointment_id || it.note_id || it.description || it.cpt_code || (it.amount || 0) > 0);
    setItems([...kept, ...newItems].sort((x, y) => (x.service_date || '').localeCompare(y.service_date || '')));
  };

  const selectedBillToId = billToType === 'client' ? clientId : entityId;

  // Resolve which line-item columns are active for this invoice.
  // Entity invoices honor the per-contract template; client invoices use the fixed default.
  const activeEntity: ContractedEntity | undefined = useMemo(() => {
    if (billToType !== 'entity' || !entityId) return undefined;
    return entities.find((e) => e.id === entityId);
  }, [billToType, entityId, entities]);

  const activeColumns: InvoiceColumnKey[] = useMemo(() => {
    if (billToType === 'entity') {
      return entityInvoiceColumns(activeEntity);
    }
    return CLIENT_INVOICE_DEFAULT_COLUMNS;
  }, [billToType, activeEntity]);

  const calculateSubtotal = () => {
    return items.reduce((sum, item) => sum + (item.amount || 0), 0);
  };

  const calculateDiscountAmount = () => {
    if (discountPercent <= 0) return 0;
    return calculateSubtotal() * (discountPercent / 100);
  };

  const calculateTotal = () => {
    return calculateSubtotal() - calculateDiscountAmount();
  };

  const handleItemChange = (index: number, field: keyof InvoiceItem, value: any) => {
    const updated = [...items];
    updated[index] = { ...updated[index], [field]: value };
    if (field === 'units' || field === 'unit_price') {
      const units = field === 'units' ? value : updated[index].units || 1;
      const unitPrice = field === 'unit_price' ? value : updated[index].unit_price || 0;
      updated[index].amount = units * unitPrice;
    }
    setItems(updated);
  };

  const handleCptSelect = (index: number, cptCode: string) => {
    const fee = feeSchedule.find((f) => f.cpt_code === cptCode);
    if (fee) {
      const updated = [...items];
      updated[index] = {
        ...updated[index],
        cpt_code: cptCode,
        description: fee.description,
        units: fee.default_units,
        unit_price: fee.amount,
        amount: fee.default_units * fee.amount,
      };
      setItems(updated);
    }
  };

  const addItem = () => {
    setItems([...items, { description: '', cpt_code: '', units: 1, unit_price: 0, amount: 0 }]);
  };

  const removeItem = (index: number) => {
    if (items.length > 1) {
      setItems(items.filter((_, i) => i !== index));
    } else if (items[0]?.appointment_id || items[0]?.note_id) {
      // Last row was a session — swap it for a blank row so the session goes back to the panel.
      setItems([{ description: '', cpt_code: '', units: 1, unit_price: 0, amount: 0 }]);
    }
  };

  const toggleNoteSelection = (noteId: number) => {
    setSelectedNoteIds(prev => {
      const next = new Set(prev);
      if (next.has(noteId)) next.delete(noteId);
      else next.add(noteId);
      return next;
    });
  };

  const toggleAllNotes = () => {
    if (selectedNoteIds.size === unbilledNotes.length) {
      setSelectedNoteIds(new Set());
    } else {
      setSelectedNoteIds(new Set(unbilledNotes.map(n => n.id)));
    }
  };

  const handleGenerateFromNotes = async () => {
    if (selectedNoteIds.size === 0) return;

    try {
      setSaving(true);
      const noteIds = Array.from(selectedNoteIds);
      const cId = billToType === 'client' ? (clientId as number) : 0;
      const eId = billToType === 'entity' ? (entityId as number) : undefined;
      const generated = await window.api.invoices.generateFromNotes(cId, noteIds, eId);
      const full = await window.api.invoices.get(generated.id);
      onSave(full);
      onClose();
    } catch (err) {
      console.error('Failed to generate invoice:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (!selectedBillToId) return;

    setSaving(true);
    try {
      const subtotal = calculateSubtotal();
      const discountAmt = calculateDiscountAmount();
      const total = subtotal - discountAmt;
      const data = {
        client_id: billToType === 'client' ? (clientId as number) : 0,
        entity_id: billToType === 'entity' ? (entityId as number) : undefined,
        invoice_date: invoiceDate,
        due_date: dueDate || undefined,
        subtotal,
        discount_amount: discountAmt,
        total_amount: total,
        status,
        notes,
      };

      if (invoice) {
        await window.api.invoices.update(invoice.id, data);
        await window.api.invoices.replaceItems(
          invoice.id,
          items.map((it) => ({
            appointment_id: (it as any).appointment_id ?? null,
            description: it.description ?? '',
            cpt_code: it.cpt_code ?? '',
            dx_code: it.dx_code ?? '',
            service_date: it.service_date,
            units: it.units,
            unit_price: it.unit_price,
            amount: it.amount,
          }))
        );
        const updated = await window.api.invoices.get(invoice.id);
        onSave(updated);
      } else {
        const created = await window.api.invoices.create(data, items as InvoiceItem[]);
        onSave(created);
      }
      onClose();
    } catch (err) {
      console.error('Failed to save invoice:', err);
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white rounded-xl shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b border-[var(--color-border)]">
          <h2 className="text-lg font-semibold text-[var(--color-text)]">
            {invoice ? 'Edit Invoice' : 'New Invoice'}
          </h2>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-gray-100 text-[var(--color-text-secondary)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Bill To & Dates */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="label">Bill To</label>
              {/* Type toggle */}
              {!invoice && entities.some((e) => !e.is_w2) && (
                <div className="flex gap-1 mb-2">
                  <button
                    type="button"
                    onClick={() => { setBillToType('client'); setEntityId(''); }}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                      billToType === 'client' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                    }`}
                  >
                    <User className="w-3 h-3" /> Client
                  </button>
                  <button
                    type="button"
                    onClick={() => { setBillToType('entity'); setClientId(''); }}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                      billToType === 'entity' ? 'bg-purple-100 text-purple-700' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                    }`}
                  >
                    <Building2 className="w-3 h-3" /> Agency
                  </button>
                </div>
              )}
              {billToType === 'client' ? (
                <select
                  className="select"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value ? Number(e.target.value) : '')}
                  disabled={!!invoice}
                >
                  <option value="">Select client...</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.first_name} {c.last_name}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  className="select"
                  value={entityId}
                  onChange={(e) => setEntityId(e.target.value ? Number(e.target.value) : '')}
                  disabled={!!invoice}
                >
                  <option value="">Select agency...</option>
                  {entities.filter((e) => !e.is_w2 || e.id === entityId).map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <label className="label">Invoice Date</label>
              <input
                type="date"
                className="input"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Due Date</label>
              <input
                type="date"
                className="input"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
          </div>

          {/* Active Discount Banners */}
          {activeDiscounts.length > 0 && billToType === 'client' && (
            <div className="space-y-2">
              {activeDiscounts.map((disc) => (
                <div key={disc.id} className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ClientDiscountBadge discount={disc} />
                    {(disc.discount_type === 'package' || disc.discount_type === 'flat_rate') && (() => {
                      const total = disc.discount_type === 'package'
                        ? disc.total_sessions || 0
                        : disc.flat_rate_sessions || 0;
                      const used = disc.discount_type === 'package'
                        ? disc.sessions_used || 0
                        : disc.flat_rate_sessions_used || 0;
                      return (
                        <span className="text-xs text-emerald-700">
                          {total - used} session{total - used !== 1 ? 's' : ''} remaining
                        </span>
                      );
                    })()}
                  </div>
                  <span className="text-xs text-emerald-600">
                    Auto-applied on generate
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Quick Generate from Notes */}
          {/* Generate from Notes — kept for agency invoices and for package / flat-rate deals,
              whose discount only applies through this path. Private-pay sessions use the panel above. */}
          {!invoice && selectedBillToId && unbilledNotes.length > 0 && (billToType === 'entity' || activeDiscounts.some((d) => d.discount_type === 'package' || d.discount_type === 'flat_rate')) && (
            <div className="p-4 bg-blue-50 rounded-lg">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <p className="font-medium text-blue-800">Generate from Notes</p>
                  <p className="text-sm text-blue-600">
                    {unbilledNotes.length} signed note{unbilledNotes.length !== 1 ? 's' : ''} available
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={toggleAllNotes}
                    className="text-xs text-blue-700 hover:underline"
                  >
                    {selectedNoteIds.size === unbilledNotes.length ? 'Deselect All' : 'Select All'}
                  </button>
                  <button
                    onClick={handleGenerateFromNotes}
                    disabled={saving || selectedNoteIds.size === 0}
                    className="btn-primary gap-2 text-sm"
                  >
                    <Calculator className="w-4 h-4" />
                    Generate ({selectedNoteIds.size})
                  </button>
                </div>
              </div>
              <div className="max-h-40 overflow-y-auto space-y-1">
                {unbilledNotes.map((note) => (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => toggleNoteSelection(note.id)}
                    className={`w-full text-left px-3 py-2 rounded flex items-center gap-2 text-sm transition-colors ${
                      selectedNoteIds.has(note.id) ? 'bg-blue-100 text-blue-800' : 'bg-white text-gray-600 hover:bg-blue-50'
                    }`}
                  >
                    {selectedNoteIds.has(note.id) ? (
                      <CheckSquare className="w-4 h-4 flex-shrink-0 text-blue-600" />
                    ) : (
                      <Square className="w-4 h-4 flex-shrink-0 text-gray-400" />
                    )}
                    <span className="font-medium">{note.date_of_service}</span>
                    {note.cpt_code && (
                      <span className="text-xs font-mono bg-white px-1.5 py-0.5 rounded">{note.cpt_code}</span>
                    )}
                    {note.charge_amount > 0 && (
                      <span className="ml-auto text-xs">${note.charge_amount.toFixed(2)}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Sessions to bill — signed notes, draft notes and calendar-only visits in one list */}
          {!invoice && billToType === 'client' && !!clientId && openSessions.length > 0 && (
            <div className="p-4 bg-teal-50 rounded-lg">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <p className="font-medium text-teal-800 flex items-center gap-1.5">
                    <CalendarCheck className="w-4 h-4" /> Sessions to bill
                  </p>
                  <p className="text-sm text-teal-700">
                    {visibleSessions.length} past session{visibleSessions.length !== 1 ? 's' : ''} not yet invoiced
                    {(() => {
                      const n = { signed: 0, draft: 0, calendar: 0 } as Record<string, number>;
                      for (const s of visibleSessions) n[s.source]++;
                      const parts = [n.signed && `${n.signed} with notes`, n.draft && `${n.draft} draft`, n.calendar && `${n.calendar} calendar only`].filter(Boolean);
                      return parts.length ? ` (${parts.join(', ')})` : '';
                    })()}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <button onClick={toggleAllSessions} className="text-xs text-teal-700 hover:underline">
                    {selectedSessions.length === visibleSessions.length ? 'Deselect All' : 'Select All'}
                  </button>
                  <button
                    onClick={handleAddSessions}
                    disabled={selectedSessions.length === 0 || selectedMissingCpt}
                    className="btn-primary gap-2 text-sm"
                    title={selectedMissingCpt ? 'Pick a CPT code for every checked session' : 'Add the checked sessions as line items below'}
                  >
                    <Plus className="w-4 h-4" />
                    Add to invoice ({selectedSessions.length})
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 mb-2 text-xs text-teal-800">
                <span>CPT for all checked:</span>
                <select
                  className="select text-xs py-1 w-28"
                  value={bulkCpt}
                  onChange={(e) => applyBulkCpt(e.target.value)}
                >
                  <option value="">—</option>
                  {cptOptions.map((code) => <option key={code} value={code}>{code}</option>)}
                </select>
                <span className="text-teal-600">then change any single session below</span>
              </div>

              <div className="max-h-64 overflow-y-auto space-y-1">
                {visibleSessions.map((s) => {
                  const line = sessLines[s.key] || { selected: false, cpt: '', units: 1 };
                  const fee = feeFor(line.cpt);
                  const extraAmt = (line.extra || []).reduce((sum, c) => sum + (feeFor(c.code)?.amount || 0) * c.units, 0);
                  const amount = (fee?.amount || 0) * (line.units || 1) + extraAmt;
                  const tag = SOURCE_TAG[s.source];
                  return (
                    <div
                      key={s.key}
                      className={`px-3 py-1.5 rounded flex items-center gap-2 text-sm ${
                        line.selected ? 'bg-teal-100 text-teal-900' : 'bg-white text-gray-500'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => updateSessLine(s.key, { selected: !line.selected })}
                        className="flex-1 flex items-center gap-2 text-left min-w-0"
                      >
                        {line.selected
                          ? <CheckSquare className="w-4 h-4 flex-shrink-0 text-teal-600" />
                          : <Square className="w-4 h-4 flex-shrink-0 text-gray-400" />}
                        <span className="font-medium truncate">{formatApptDate(s.date)}</span>
                        {s.time && <span className="text-xs opacity-75">{formatApptTime(s.time)}</span>}
                        <span className={`text-[10px] px-1.5 py-0.5 rounded whitespace-nowrap ${tag.cls}`} title={tag.title}>{tag.label}</span>
                        {invoiceClientInsured && (isInsuranceSession(s)
                          ? <span className="text-[10px] px-1.5 py-0.5 rounded whitespace-nowrap bg-slate-100 text-slate-600" title="This session goes on the insurance claim">Insurance claim</span>
                          : <PrivatePayTag />)}
                        {(s.appt_status === 'scheduled' || s.appt_status === 'confirmed') && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 whitespace-nowrap"
                            title="Appointment not marked Completed yet. It will be marked Completed when you create the invoice."
                          >
                            not marked done
                          </span>
                        )}
                      </button>
                      {(line.extra || []).length > 0 && (
                        <span className="text-[10px] text-[var(--color-text-secondary)] whitespace-nowrap" title="Also billed from this note">
                          + {(line.extra || []).map((c) => c.code).join(', ')}
                        </span>
                      )}
                      <select
                        className="select text-xs py-1 w-24"
                        value={line.cpt}
                        onChange={(e) => setSessCpt(s.key, e.target.value)}
                        title="CPT code for this session"
                      >
                        <option value="">CPT…</option>
                        {cptOptions.map((code) => <option key={code} value={code}>{code}</option>)}
                        {line.cpt && !cptOptions.includes(line.cpt) && <option value={line.cpt}>{line.cpt}</option>}
                      </select>
                      <input
                        type="number"
                        min="1"
                        className="input text-xs py-1 w-14 text-center"
                        value={line.units || 1}
                        onChange={(e) => updateSessLine(s.key, { units: Math.max(1, Number(e.target.value) || 1) })}
                        title="Units"
                      />
                      <span className="w-20 text-right text-xs tabular-nums">
                        {line.cpt ? (fee ? `$${amount.toFixed(2)}` : 'no fee set') : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
              {insuranceSessions.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-teal-800" data-testid="insurance-sessions-note">
                  <span>
                    {insuranceSessions.length} session{insuranceSessions.length !== 1 ? 's' : ''} billed to{' '}
                    {(invoiceClient?.insurance_payer || 'insurance').trim()} {insuranceSessions.length !== 1 ? 'are' : 'is'} left off this invoice.
                  </span>
                  <button type="button" className="font-medium underline" onClick={() => setShowInsuranceSessions((v) => !v)}>
                    {showInsuranceSessions ? 'Hide' : `Show ${insuranceSessions.length}`}
                  </button>
                  {showInsuranceSessions && (
                    <span className="text-teal-600">Tick one only to bill a copay or deductible by hand.</span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Line Items */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <div>
                <label className="label mb-0">Line Items</label>
                {billToType === 'entity' && activeEntity && (
                  <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                    Columns: {activeColumns.map((k) => INVOICE_COLUMNS[k].label).join(' · ')} · Amount
                    {' '}<span className="text-[var(--color-text-tertiary)]">(edit in agency settings)</span>
                  </p>
                )}
              </div>
              <button
                onClick={addItem}
                className="text-sm text-[var(--color-primary)] hover:underline flex items-center gap-1"
              >
                <Plus className="w-4 h-4" /> Add Item
              </button>
            </div>

            {/* 92507 on a 2027+ date of service — notice only, the invoice still saves */}
            {(() => {
              const retired =
                items.map((it) => retiredSlpCodeNotice(it.cpt_code, it.service_date)).find(Boolean) ||
                selectedSessions.map((s) => retiredSlpCodeNotice(sessLines[s.key]?.cpt, s.date)).find(Boolean);
              if (!retired) return null;
              return (
                <div className="mb-3 px-3 py-2 rounded-lg border text-xs bg-amber-50 border-amber-200 text-amber-800" role="note">
                  <span className="font-semibold">{retired.message}</span> {retired.guidance}
                </div>
              );
            })()}

            <div className="space-y-3">
              {items.map((item, index) => (
                <div
                  key={index}
                  className="flex flex-wrap gap-2 items-end p-3 bg-gray-50 rounded-lg"
                >
                  {activeColumns.map((key) => {
                    const col = INVOICE_COLUMNS[key];
                    const baseLabel = (
                      <label className="text-xs text-[var(--color-text-secondary)] block">{col.label}</label>
                    );
                    if (key === 'cpt_code') {
                      return (
                        <div key={key} className="flex-1 min-w-[90px]">
                          {baseLabel}
                          <select
                            className="select text-sm"
                            value={item.cpt_code || ''}
                            onChange={(e) => handleCptSelect(index, e.target.value)}
                          >
                            <option value="">-</option>
                            {feeSchedule.map((fee) => (
                              <option key={fee.id} value={fee.cpt_code}>{fee.cpt_code}</option>
                            ))}
                            {/* Contract-specific codes may not be in the fee schedule — still show them */}
                            {item.cpt_code && !feeSchedule.some((f) => f.cpt_code === item.cpt_code) && (
                              <option value={item.cpt_code}>{item.cpt_code}</option>
                            )}
                          </select>
                        </div>
                      );
                    }
                    if (key === 'description') {
                      return (
                        <div key={key} className="flex-[2] min-w-[160px]">
                          {baseLabel}
                          <input
                            type="text"
                            className="input text-sm"
                            value={item.description || ''}
                            onChange={(e) => handleItemChange(index, 'description', e.target.value)}
                            placeholder="Service description"
                          />
                        </div>
                      );
                    }
                    if (key === 'dx_code') {
                      return (
                        <div key={key} className="flex-1 min-w-[90px]">
                          {baseLabel}
                          <input
                            type="text"
                            className="input text-sm"
                            value={item.dx_code || ''}
                            onChange={(e) => handleItemChange(index, 'dx_code', e.target.value)}
                            placeholder="ICD-10"
                          />
                        </div>
                      );
                    }
                    if (key === 'units') {
                      return (
                        <div key={key} className="w-16">
                          {baseLabel}
                          <input
                            type="number"
                            min="1"
                            className="input text-sm text-center"
                            value={item.units || 1}
                            onChange={(e) => handleItemChange(index, 'units', Number(e.target.value))}
                          />
                        </div>
                      );
                    }
                    if (key === 'rate') {
                      return (
                        <div key={key} className="w-24">
                          {baseLabel}
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            className="input text-sm text-right"
                            value={item.unit_price || 0}
                            onChange={(e) => handleItemChange(index, 'unit_price', Number(e.target.value))}
                          />
                        </div>
                      );
                    }
                    if (key === 'service_date') {
                      return (
                        <div key={key} className="w-40">
                          {baseLabel}
                          <input
                            type="date"
                            className="input text-sm"
                            value={item.service_date || ''}
                            onChange={(e) => handleItemChange(index, 'service_date', e.target.value)}
                          />
                        </div>
                      );
                    }
                    // Derived columns (patient_name, mrn, service_time, service_type):
                    // Always read-only here — they're filled from the linked appointment/patient.
                    return (
                      <div key={key} className="flex-1 min-w-[100px]">
                        {baseLabel}
                        <div className="input text-sm bg-gray-100 text-[var(--color-text-secondary)] italic">
                          {col.helpText || 'from appointment'}
                        </div>
                      </div>
                    );
                  })}

                  {/* Amount (always shown) */}
                  <div className="w-24">
                    <label className="text-xs text-[var(--color-text-secondary)] block">Amount</label>
                    <div className="input text-sm text-right bg-gray-100 font-medium">
                      ${(item.amount || 0).toFixed(2)}
                    </div>
                  </div>

                  {/* Remove */}
                  <div className="flex items-end pb-1">
                    <button
                      onClick={() => removeItem(index)}
                      disabled={items.length === 1}
                      className="p-1.5 rounded hover:bg-red-50 text-red-500 disabled:opacity-30"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Discount */}
          <div className="flex items-center gap-4 p-3 bg-gray-50 rounded-lg">
            <div className="flex-1">
              <label className="text-xs text-[var(--color-text-secondary)]">Discount (%)</label>
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                className="input text-sm w-32"
                value={discountPercent || ''}
                onChange={(e) => setDiscountPercent(Number(e.target.value) || 0)}
                placeholder="0"
              />
            </div>
            <div className="text-right space-y-1">
              <p className="text-xs text-[var(--color-text-secondary)]">
                Subtotal: ${calculateSubtotal().toFixed(2)}
              </p>
              {discountPercent > 0 && (
                <p className="text-xs text-emerald-600 font-medium">
                  Discount ({discountPercent}%): -${calculateDiscountAmount().toFixed(2)}
                </p>
              )}
              <p className="text-sm font-semibold text-[var(--color-text)]">
                Total: ${calculateTotal().toFixed(2)}
              </p>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="label">Notes</label>
            <textarea
              className="input"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes for this invoice..."
            />
          </div>

          {/* Status (for editing) */}
          {invoice && (
            <div>
              <label className="label">Status</label>
              <select
                className="select"
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
              >
                <option value="draft">Draft</option>
                <option value="sent">Sent</option>
                <option value="paid">Paid</option>
                <option value="partial">Partial</option>
                <option value="overdue">Overdue</option>
                <option value="void">Void</option>
              </select>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-[var(--color-border)] bg-gray-50">
          <div className="text-lg font-semibold text-[var(--color-text)]">
            Total: ${calculateTotal().toFixed(2)}
          </div>
          <div className="flex gap-3">
            <button className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              className="btn-primary"
              onClick={handleSave}
              disabled={!selectedBillToId || saving}
            >
              {saving ? 'Saving...' : invoice ? 'Update Invoice' : 'Create Invoice'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
