import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, Building2, Plus, Trash2, DollarSign, FileText, FolderOpen,
  Upload, Eye, Edit, Mail, Calendar, CheckSquare, Square, Settings, X,
  FileCheck, RefreshCw, Receipt, ChevronDown, ChevronRight, Download, Send,
  UserPlus, Pencil, Paperclip, ShieldAlert,
} from 'lucide-react';
import { isPlanned, isUnmarked } from '@shared/appointmentStatus';
import type { ContractedEntity, EntityFeeSchedule, EntityDocument, EntityDocumentCategory, Appointment, AppointmentStatus, Invoice, InvoiceItem, InvoiceStatus, ContractorPatient } from '@shared/types';
import EntityFormModal from '../components/EntityFormModal';
import AppointmentModal from '../components/AppointmentModal';
import ContractorPatientEditModal from '../components/ContractorPatientEditModal';
import EmailComposeModal from '../components/EmailComposeModal';
import ContractInvoiceViewModal from '../components/ContractInvoiceViewModal';
import { useSectionColor } from '../hooks/useSectionColor';
import { openStoredFile } from '../components/pdf/openPdf';

type Tab = 'appointments' | 'invoices';

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);

const BILLING_CYCLE_LABELS: Record<string, string> = {
  weekly: 'Weekly', biweekly: 'Bi-weekly', monthly: 'Monthly', custom: 'Custom',
};

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  draft:    { bg: 'bg-gray-100',    text: 'text-gray-700' },
  sent:     { bg: 'bg-blue-100',    text: 'text-blue-700' },
  paid:     { bg: 'bg-emerald-100', text: 'text-emerald-700' },
  partial:  { bg: 'bg-amber-100',   text: 'text-amber-700' },
  void:     { bg: 'bg-red-100',     text: 'text-red-700' },
  overdue:  { bg: 'bg-red-100',     text: 'text-red-700' },
};

type ApptTimeFilter = 'all' | 'this_month' | 'last_month' | 'custom';

// Client-side date filtering for the appointments list, keyed on scheduled_date (YYYY-MM-DD).
// "this_month" / "last_month" are relative to today; "custom" honors an optional start/end.
function filterApptsByTime(list: Appointment[], mode: ApptTimeFilter, start: string, end: string): Appointment[] {
  if (mode === 'this_month' || mode === 'last_month') {
    const d = new Date();
    d.setDate(1);
    if (mode === 'last_month') d.setMonth(d.getMonth() - 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    return list.filter((a) => (a.scheduled_date || '').startsWith(key));
  }
  if (mode === 'custom') {
    return list.filter((a) => {
      const ds = a.scheduled_date || '';
      if (start && ds < start) return false;
      if (end && ds > end) return false;
      return true;
    });
  }
  return list;
}

const EntityDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const sectionColor = useSectionColor();
  const entityId = Number(id);

  const [entity, setEntity] = useState<ContractedEntity | null>(null);
  const [tab, setTab] = useState<Tab>('appointments');
  const [loading, setLoading] = useState(true);
  const [editModalOpen, setEditModalOpen] = useState(false);

  // Fee schedule state
  const [feeSchedule, setFeeSchedule] = useState<EntityFeeSchedule[]>([]);
  const [showFeeForm, setShowFeeForm] = useState(false);
  const [feeServiceType, setFeeServiceType] = useState('');
  const [feeCptCode, setFeeCptCode] = useState('');
  const [feeDescription, setFeeDescription] = useState('');
  const [feeRate, setFeeRate] = useState('');
  const [feeUnit, setFeeUnit] = useState('per_visit');

  // Documents state
  const [documents, setDocuments] = useState<EntityDocument[]>([]);

  // Appointments tab state
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [apptLoading, setApptLoading] = useState(false);
  const [contractorPatients, setContractorPatients] = useState<ContractorPatient[]>([]);
  const [selectedApptIds, setSelectedApptIds] = useState<Set<number>>(new Set());
  const [bulkStatus, setBulkStatus] = useState<AppointmentStatus | ''>('');
  const [applyingBulk, setApplyingBulk] = useState(false);
  const [apptFilter, setApptFilter] = useState<'unbilled' | 'all'>('unbilled');
  const [apptTimeFilter, setApptTimeFilter] = useState<ApptTimeFilter>('all');
  const [apptRangeStart, setApptRangeStart] = useState('');
  const [apptRangeEnd, setApptRangeEnd] = useState('');
  const [generatingInvoice, setGeneratingInvoice] = useState(false);
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [toast, setToast] = useState<string | null>(null);

  // Edit-appointment modal state — clicking a row in the appointments table opens this
  // so the user can fix patient/date/time/modality/rate without bouncing to the calendar.
  const [editingAppt, setEditingAppt] = useState<Appointment | null>(null);

  // Invoices tab state
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoicesLoading, setInvoicesLoading] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [editInvoiceStatus, setEditInvoiceStatus] = useState('');
  const [editInvoiceDate, setEditInvoiceDate] = useState('');
  const [editInvoiceDue, setEditInvoiceDue] = useState('');
  const [editInvoiceNotes, setEditInvoiceNotes] = useState('');
  const [editPeriodStart, setEditPeriodStart] = useState('');
  const [editPeriodEnd, setEditPeriodEnd] = useState('');
  const [editInvoiceItems, setEditInvoiceItems] = useState<(InvoiceItem & { _kept: boolean })[]>([]);
  const [deletingInvoiceId, setDeletingInvoiceId] = useState<number | null>(null);
  const [invoiceSaving, setInvoiceSaving] = useState(false);
  const [statusUpdatingId, setStatusUpdatingId] = useState<number | null>(null);

  // Email-invoice dialog state
  const [emailingInvoice, setEmailingInvoice] = useState<Invoice | null>(null);
  const [emailPrep, setEmailPrep] = useState<{
    emailConfigured: boolean; fromAddress: string; filename: string;
    alreadyEmailedAt: string | null; alreadyEmailedTo: string | null;
  } | null>(null);
  const [emailTo, setEmailTo] = useState('');
  const [emailCc, setEmailCc] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [emailLoading, setEmailLoading] = useState(false);
  const [emailSending, setEmailSending] = useState(false);

  // Every visit for this agency (loaded on mount) — finds patients with nothing scheduled.
  const [overviewAppts, setOverviewAppts] = useState<Appointment[]>([]);
  // The invoice just created from the visit list — offered for sending right there.
  const [createdInvoice, setCreatedInvoice] = useState<Invoice | null>(null);
  // The invoice being looked at (read-only pop-up listing its visits).
  const [viewingInvoiceId, setViewingInvoiceId] = useState<number | null>(null);
  // Month to bring into view on arrival (Contracts page → a "Not invoiced" cell).
  const [searchParams] = useSearchParams();
  const focusMonth = searchParams.get('month') || '';
  const [showUnscheduled, setShowUnscheduled] = useState(false);

  // Modal state
  const [showFeeModal, setShowFeeModal] = useState(false);
  const [showDocsModal, setShowDocsModal] = useState(false);
  const [editingPatient, setEditingPatient] = useState<ContractorPatient | null>(null);

  // Email-note/eval dialog state — noteIds.length === 1 emails a single note PDF,
  // more than one emails a bulk packet (same backend as the download buttons).
  const [practiceName, setPracticeName] = useState('');
  const [docEmailModal, setDocEmailModal] = useState<{
    noteIds: number[]; apptIds: number[]; heading: string; label: string; to: string; subject: string; body: string;
  } | null>(null);

  // BAA gate — emailing clinical docs to an agency requires a BAA on file.
  // Holds the action to run once the user confirms the BAA exists.
  const [baaPrompt, setBaaPrompt] = useState<{ proceed: () => void } | null>(null);

  const loadEntity = useCallback(async () => {
    setLoading(true);
    try {
      const data = await window.api.contractedEntities.get(entityId);
      setEntity(data);
    } catch (err) {
      console.error('Failed to load entity:', err);
    } finally {
      setLoading(false);
    }
  }, [entityId]);

  const loadFeeSchedule = useCallback(async () => {
    try {
      const data = await window.api.contractedEntities.listFeeSchedule(entityId);
      setFeeSchedule(data);
    } catch (err) {
      console.error('Failed to load fee schedule:', err);
    }
  }, [entityId]);

  const loadDocuments = useCallback(async () => {
    try {
      const data = await window.api.entityDocuments.list(entityId);
      setDocuments(data);
    } catch (err) {
      console.error('Failed to load documents:', err);
    }
  }, [entityId]);

  const loadAppointments = useCallback(async () => {
    setApptLoading(true);
    try {
      const filterArg = apptFilter === 'unbilled' ? { invoiced: false } : undefined;
      const data = await window.api.contractedEntities.listAppointments(entityId, filterArg);
      setAppointments(data);
      setSelectedApptIds(new Set());
    } catch (err) {
      console.error('Failed to load appointments:', err);
    } finally {
      setApptLoading(false);
    }
  }, [entityId, apptFilter]);

  const loadContractorPatients = useCallback(async () => {
    try {
      const data = await window.api.contractorPatients.list(entityId);
      setContractorPatients(data || []);
    } catch {
      setContractorPatients([]);
    }
  }, [entityId]);

  const loadInvoices = useCallback(async () => {
    setInvoicesLoading(true);
    try {
      const data = await window.api.invoices.list({ entityId });
      setInvoices(data);
    } catch (err) {
      console.error('Failed to load invoices:', err);
    } finally {
      setInvoicesLoading(false);
    }
  }, [entityId]);

  const loadOverviewAppts = useCallback(async () => {
    try {
      const data = await window.api.contractedEntities.listAppointments(entityId);
      setOverviewAppts(data);
    } catch { /* non-critical */ }
  }, [entityId]);

  useEffect(() => {
    loadEntity();
    loadFeeSchedule();
    loadDocuments();
    loadOverviewAppts();
    loadInvoices();
    window.api.practice.get().then((p: any) => setPracticeName(p?.name || '')).catch(() => {});
  }, [loadEntity, loadFeeSchedule, loadDocuments, loadOverviewAppts, loadInvoices]);

  useEffect(() => {
    if (tab === 'appointments') {
      loadAppointments();
      loadContractorPatients();
    }
  }, [tab, loadAppointments, loadContractorPatients]);

  // A W-2 job has nothing waiting for an invoice, so its list always shows every visit.
  const isW2 = !!entity?.is_w2;
  useEffect(() => { if (isW2) setApptFilter('all'); }, [isW2]);

  // Clear selection when the time filter changes — selected rows may scroll out of view,
  // and we don't want a hidden selection silently rolled into a generated invoice.
  useEffect(() => {
    setSelectedApptIds(new Set());
  }, [apptTimeFilter, apptRangeStart, apptRangeEnd]);

  useEffect(() => {
    if (tab === 'invoices') loadInvoices();
  }, [tab, loadInvoices]);

  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(null), 3000);
      return () => clearTimeout(t);
    }
  }, [toast]);

  // Arriving from a "Not invoiced" month on the Contracts page: bring that month into view (once).
  const scrolledToMonth = useRef(false);
  useEffect(() => {
    if (!focusMonth || scrolledToMonth.current || apptLoading || appointments.length === 0) return;
    const row = document.querySelector(`[data-month="${focusMonth.replace(/[^0-9-]/g, '')}"]`);
    if (row) {
      scrolledToMonth.current = true;
      row.scrollIntoView({ block: 'center' });
    }
  }, [focusMonth, apptLoading, appointments]);

  const handleAddFeeEntry = async () => {
    if (!feeServiceType.trim() || !feeRate) return;
    try {
      await window.api.contractedEntities.createFeeScheduleEntry({
        entity_id: entityId,
        service_type: feeServiceType.trim(),
        cpt_code: feeCptCode.trim(),
        description: feeDescription.trim(),
        default_rate: parseFloat(feeRate),
        unit: feeUnit,
      } as any);
      setFeeServiceType(''); setFeeCptCode(''); setFeeDescription(''); setFeeRate(''); setFeeUnit('per_visit');
      setShowFeeForm(false);
      loadFeeSchedule();
    } catch (err) {
      console.error('Failed to add fee entry:', err);
    }
  };

  const handleDeleteFeeEntry = async (feeId: number) => {
    try {
      await window.api.contractedEntities.deleteFeeScheduleEntry(feeId);
      loadFeeSchedule();
    } catch (err) {
      console.error('Failed to delete fee entry:', err);
    }
  };

  const handleUploadDocument = async (category?: EntityDocumentCategory) => {
    try {
      await window.api.entityDocuments.upload({ entityId, category });
      loadDocuments();
    } catch (err) {
      console.error('Failed to upload document:', err);
    }
  };

  const handleOpenDocument = async (docId: number) => {
    const doc = documents.find((d) => d.id === docId);
    try { await openStoredFile({ kind: 'entity', id: docId }, doc?.original_name || doc?.filename, () => window.api.entityDocuments.open(docId), () => loadDocuments()); } catch (err) { console.error(err); }
  };

  const handleDeleteDocument = async (docId: number) => {
    try { await window.api.entityDocuments.delete(docId); loadDocuments(); } catch (err) { console.error(err); }
  };

  const handleDeleteEntity = async () => {
    if (!entity) return;
    const confirmed = window.confirm(`Are you sure you want to delete "${entity.name}"? This will archive the agency.`);
    if (!confirmed) return;
    try {
      await window.api.contractedEntities.delete(entityId);
      navigate('/entities');
    } catch (err) {
      console.error('Failed to delete entity:', err);
    }
  };

  const toggleAppt = (apptId: number) => {
    setSelectedApptIds((prev) => {
      const next = new Set(prev);
      if (next.has(apptId)) next.delete(apptId); else next.add(apptId);
      return next;
    });
  };

  const toggleAllAppts = () => {
    // Only rows that are on screen — never roll a hidden visit into an invoice.
    const uninvoiced = visibleAppointments.filter((a) => !a.contract_invoice_id);
    if (selectedApptIds.size === uninvoiced.length) {
      setSelectedApptIds(new Set());
    } else {
      setSelectedApptIds(new Set(uninvoiced.map((a) => a.id)));
    }
  };

  // Apply a status to every selected appointment in one shot.
  const handleBulkApplyStatus = async () => {
    if (!bulkStatus || selectedApptIds.size === 0) return;
    setApplyingBulk(true);
    try {
      const byId = new Map(appointments.map((a) => [a.id, a]));
      let changed = 0;
      for (const id of selectedApptIds) {
        const appt = byId.get(id);
        if (appt && appt.status !== bulkStatus) {
          await window.api.appointments.update(id, { ...appt, status: bulkStatus });
          changed++;
        }
      }
      setToast(`Updated ${changed} appointment${changed === 1 ? '' : 's'} → ${bulkStatus}`);
      setBulkStatus('');
      await loadAppointments();
      loadOverviewAppts();
    } catch (err) {
      console.error('Bulk status update failed:', err);
      setToast('Failed to apply status to some appointments');
    } finally {
      setApplyingBulk(false);
    }
  };

  const handleDownloadInvoice = async (invoiceId: number) => {
    try {
      const { base64Pdf, filename } = await window.api.invoices.generatePdf(invoiceId);
      await window.api.invoices.savePdf({ base64Pdf, filename });
    } catch (err) {
      console.error('Failed to generate invoice PDF:', err);
    }
  };

  const handleDownloadNote = async (noteId: number) => {
    try {
      const { base64Pdf, filename } = await window.api.notes.generatePdf(noteId);
      await window.api.notes.savePdf({ base64Pdf, filename });
    } catch (err: any) {
      console.error('Failed to generate note PDF:', err);
      setToast(err?.message || 'Failed to download note PDF');
    }
  };

  // Build a packet of all signed notes for the selected appointments.
  // Requires all selected notes to belong to the same patient (the backend enforces this);
  // for entity work the natural use case is "give me everything for kid X" so we group by
  // contractor_patient_id and bail with a clear message if the selection spans patients.
  const handleDownloadNotesPacket = async () => {
    const selected = appointments.filter(a => selectedApptIds.has(a.id) && a.note_id);
    if (selected.length === 0) {
      setToast('Selected appointments have no notes attached');
      return;
    }
    const patientKeys = new Set(selected.map(a => `${(a as any).contractor_patient_id || ''}|${a.client_id || ''}`));
    if (patientKeys.size > 1) {
      setToast('Bulk PDF only works for one patient at a time — narrow your selection');
      return;
    }
    try {
      const noteIds = selected.map(a => a.note_id as number);
      const { base64Pdf, filename } = await window.api.notes.generateBulkPdf(noteIds);
      await window.api.notes.savePdf({ base64Pdf, filename });
    } catch (err: any) {
      console.error('Failed to generate notes packet:', err);
      setToast(err?.message || 'Failed to download notes packet');
    }
  };

  // --- Route sheets: per-visit uploads (entity_documents with category 'route_sheet') ---

  const routeSheetsByAppt = useMemo(() => {
    const m = new Map<number, EntityDocument[]>();
    for (const d of documents) {
      if (d.category === 'route_sheet' && d.appointment_id) {
        const list = m.get(d.appointment_id) || [];
        list.push(d);
        m.set(d.appointment_id, list);
      }
    }
    return m;
  }, [documents]);

  const handleUploadRouteSheet = async (appt: Appointment) => {
    try {
      const doc = await window.api.entityDocuments.upload({ entityId, category: 'route_sheet', appointmentId: appt.id });
      if (doc) {
        setToast(`Route sheet attached to ${appt.scheduled_date}`);
        loadDocuments();
      }
    } catch (err: any) {
      setToast(err?.message || 'Failed to upload route sheet');
    }
  };

  // --- Email-to-entity handlers (note / eval / packet) ---
  // Same PDFs as the download buttons, sent to the agency contact via the
  // configured email provider (mirrors ClientDetailPage's email-to-client flow).
  // Route sheets attached to the visit(s) ride along automatically.

  // Emailing clinical documentation to an agency requires a BAA on file — if the
  // entity isn't marked, ask for an explicit acknowledgement before composing.
  const requireBaa = (proceed: () => void) => {
    if (entity?.baa_on_file) { proceed(); return; }
    setBaaPrompt({ proceed });
  };

  const confirmBaaOnFile = async () => {
    if (!entity || !baaPrompt) return;
    try {
      const updated = await window.api.contractedEntities.update(entity.id, { baa_on_file: 1 });
      setEntity(updated);
      const go = baaPrompt.proceed;
      setBaaPrompt(null);
      go();
    } catch (err: any) {
      setToast(err?.message || 'Failed to update BAA status');
    }
  };

  const NOTE_TYPE_LABELS: Record<string, string> = {
    evaluation: 'Evaluation', progress_report: 'Progress report',
    recertification: 'Recertification', discharge: 'Discharge summary',
  };

  const emailSignature = () => `Best regards,\n${practiceName}`.trimEnd();

  const openNoteEmail = async (appt: Appointment) => {
    if (!entity || !appt.note_id) return;
    let label = 'Session note';
    try {
      const note = await window.api.notes.get(appt.note_id);
      label = NOTE_TYPE_LABELS[note?.note_type || ''] || 'Session note';
    } catch { /* fall back to generic label */ }
    const patient = appt.patient_name?.trim() || 'patient';
    const greeting = entity.contact_name ? `Hi ${entity.contact_name},` : 'Hi,';
    const sheets = routeSheetsByAppt.get(appt.id) || [];
    setDocEmailModal({
      noteIds: [appt.note_id],
      apptIds: [appt.id],
      heading: `Email ${label.toLowerCase()} to ${entity.name}`,
      label: `${label} — ${patient} (${appt.scheduled_date}).pdf${sheets.length ? ` + ${sheets.length} route sheet${sheets.length === 1 ? '' : 's'}` : ''}`,
      to: entity.contact_email || '',
      subject: `${label} — ${patient} (${appt.scheduled_date})`,
      body: `${greeting}\n\nPlease find attached the ${label.toLowerCase()} for ${patient}, dated ${appt.scheduled_date}.${sheets.length ? ' The route sheet for the visit is attached as well.' : ''}\n\n${emailSignature()}`,
    });
  };

  const openNotesPacketEmail = () => {
    if (!entity) return;
    const selected = appointments.filter(a => selectedApptIds.has(a.id) && a.note_id);
    if (selected.length === 0) {
      setToast('Selected appointments have no notes attached');
      return;
    }
    const patientKeys = new Set(selected.map(a => `${(a as any).contractor_patient_id || ''}|${a.client_id || ''}`));
    if (patientKeys.size > 1) {
      setToast('Notes packet only works for one patient at a time — narrow your selection');
      return;
    }
    const patient = selected[0].patient_name?.trim() || 'patient';
    const dates = selected.map(a => a.scheduled_date).sort();
    const range = dates.length > 1 ? `${dates[0]} – ${dates[dates.length - 1]}` : dates[0];
    const greeting = entity.contact_name ? `Hi ${entity.contact_name},` : 'Hi,';
    const sheetCount = selected.reduce((n, a) => n + (routeSheetsByAppt.get(a.id)?.length || 0), 0);
    setDocEmailModal({
      noteIds: selected.map(a => a.note_id as number),
      apptIds: selected.map(a => a.id),
      heading: `Email notes packet to ${entity.name}`,
      label: `Notes packet — ${patient} (${selected.length} session${selected.length === 1 ? '' : 's'}).pdf${sheetCount ? ` + ${sheetCount} route sheet${sheetCount === 1 ? '' : 's'}` : ''}`,
      to: entity.contact_email || '',
      subject: `Session notes — ${patient} (${range})`,
      body: `${greeting}\n\nPlease find attached the session notes for ${patient} (${selected.length} session${selected.length === 1 ? '' : 's'}, ${range}).${sheetCount ? ' Route sheets for the visits are attached as well.' : ''}\n\n${emailSignature()}`,
    });
  };

  const handleSendDocEmail = async (to: string, subject: string, body: string) => {
    if (!docEmailModal) return;
    const gen = docEmailModal.noteIds.length === 1
      ? await window.api.notes.generatePdf(docEmailModal.noteIds[0])
      : await window.api.notes.generateBulkPdf(docEmailModal.noteIds);
    const attachments = [{ fileName: gen.filename, contentBase64: gen.base64Pdf, contentType: 'application/pdf' }];
    // Attach any route sheets uploaded against the visit(s).
    for (const apptId of docEmailModal.apptIds) {
      for (const sheet of routeSheetsByAppt.get(apptId) || []) {
        attachments.push(await window.api.entityDocuments.readAsAttachment(sheet.id));
      }
    }
    await window.api.email.send({ to, subject, bodyText: body, attachments });
    setToast(`Emailed to ${to}`);
  };

  const openEditInvoice = async (inv: Invoice) => {
    setEditingInvoice(inv);
    setEditInvoiceStatus(inv.status);
    setEditInvoiceDate(inv.invoice_date || '');
    setEditInvoiceDue((inv as any).due_date || '');
    setEditInvoiceNotes((inv as any).notes || '');
    setEditPeriodStart((inv as any).service_period_start || '');
    setEditPeriodEnd((inv as any).service_period_end || '');
    try {
      const full = await window.api.invoices.get(inv.id);
      setEditInvoiceItems((full.items || []).map((it) => ({ ...it, _kept: true })));
    } catch (err) {
      console.error('Failed to load invoice items:', err);
      setEditInvoiceItems([]);
    }
  };

  const handleEditItemChange = (itemId: number, field: 'service_date' | 'amount' | '_kept', value: any) => {
    setEditInvoiceItems((prev) => prev.map((it) => {
      if (it.id !== itemId) return it;
      if (field === 'amount') {
        const amount = typeof value === 'number' ? value : parseFloat(value) || 0;
        return { ...it, amount, unit_price: amount, units: 1 };
      }
      return { ...it, [field]: value };
    }));
  };

  const editInvoiceSubtotal = editInvoiceItems
    .filter((it) => it._kept)
    .reduce((s, it) => s + (it.amount || 0), 0);

  const handleSaveInvoice = async () => {
    if (!editingInvoice) return;
    setInvoiceSaving(true);
    try {
      // 1) Replace items first (updates appt links + recomputes totals)
      const itemsPayload = editInvoiceItems
        .filter((it) => it._kept)
        .map((it) => ({
          appointment_id: it.appointment_id ?? null,
          description: it.description,
          service_date: it.service_date,
          units: it.units ?? 1,
          unit_price: it.unit_price ?? it.amount ?? 0,
          amount: it.amount ?? 0,
        }));
      await window.api.invoices.replaceItems(editingInvoice.id, itemsPayload);

      // 2) Update invoice fields (status, dates, notes). Don't pass totals — replaceItems set them.
      await window.api.invoices.update(editingInvoice.id, {
        status: editInvoiceStatus as any,
        invoice_date: editInvoiceDate,
        due_date: editInvoiceDue,
        notes: editInvoiceNotes,
        service_period_start: editPeriodStart || null,
        service_period_end: editPeriodEnd || null,
      });
      setEditingInvoice(null);
      loadInvoices();
      loadAppointments();
    } catch (err) {
      console.error('Failed to update invoice:', err);
    } finally {
      setInvoiceSaving(false);
    }
  };

  const handleInlineStatusChange = async (inv: Invoice, newStatus: InvoiceStatus) => {
    if (newStatus === inv.status) return;
    setStatusUpdatingId(inv.id);
    try {
      await window.api.invoices.update(inv.id, { status: newStatus });
      setInvoices((prev) => prev.map((i) => i.id === inv.id ? { ...i, status: newStatus } : i));
      setToast(`Invoice ${inv.invoice_number} → ${newStatus}`);
    } catch (err: any) {
      setToast(err?.message || 'Failed to update status');
    } finally {
      setStatusUpdatingId(null);
    }
  };

  const handleFinalizeInvoice = async (inv: Invoice) => {
    try {
      await window.api.invoices.update(inv.id, { ...inv, status: 'sent' });
      setToast(`Invoice ${inv.invoice_number} marked as sent — nothing was emailed`);
      loadInvoices();
    } catch (err: any) {
      setToast(err?.message || 'Failed to mark the invoice as sent');
    }
  };

  // Open the email dialog: ask the backend to merge the template with this invoice's
  // fields and prefill the recipient (entity billing contact), subject, and body.
  const openEmailInvoice = async (inv: Invoice) => {
    setEmailingInvoice(inv);
    setEmailPrep(null);
    setEmailTo('');
    setEmailCc('');
    setEmailSubject('');
    setEmailBody('');
    setEmailLoading(true);
    try {
      const prep = await window.api.invoices.prepareEmail(inv.id);
      setEmailPrep({
        emailConfigured: prep.emailConfigured,
        fromAddress: prep.fromAddress,
        filename: prep.filename,
        alreadyEmailedAt: prep.alreadyEmailedAt,
        alreadyEmailedTo: prep.alreadyEmailedTo,
      });
      setEmailTo(prep.to || '');
      setEmailCc(prep.cc || '');
      setEmailSubject(prep.subject || '');
      setEmailBody(prep.bodyText || '');
    } catch (err: any) {
      setToast(err?.message || 'Failed to prepare invoice email');
      setEmailingInvoice(null);
    } finally {
      setEmailLoading(false);
    }
  };

  const handleSendInvoiceEmail = async () => {
    if (!emailingInvoice) return;
    const to = emailTo.trim();
    if (!to) { setToast('Enter a recipient email address'); return; }
    setEmailSending(true);
    try {
      const res = await window.api.invoices.email({
        invoiceId: emailingInvoice.id,
        to,
        cc: emailCc.trim() || undefined,
        subject: emailSubject,
        bodyText: emailBody,
      });
      if (res.success) {
        setToast(`Invoice ${emailingInvoice.invoice_number} emailed to ${to}`);
        // Reflect new status + emailed stamp in the row without a full reload.
        setInvoices((prev) => prev.map((i) => i.id === emailingInvoice.id
          ? { ...i, status: res.status, emailed_at: res.emailedAt, emailed_to: res.emailedTo }
          : i));
        setEmailingInvoice(null);
      } else {
        setToast(res.error || 'Failed to send email');
      }
    } catch (err: any) {
      setToast(err?.message || 'Failed to send email');
    } finally {
      setEmailSending(false);
    }
  };

  const handleDeleteInvoice = async (invoiceId: number) => {
    try {
      await window.api.invoices.delete(invoiceId);
      setDeletingInvoiceId(null);
      setCreatedInvoice((c) => (c?.id === invoiceId ? null : c));
      loadOverviewAppts();
      loadInvoices();
      // Refresh appointments so they show as uninvoiced again
      loadAppointments();
      setOverviewAppts(prev => prev.map(a => a.contract_invoice_id === invoiceId ? { ...a, contract_invoice_id: undefined } as any : a));
    } catch (err) {
      console.error('Failed to delete invoice:', err);
    }
  };

  const createInvoiceFor = async (apptIds: number[]) => {
    if (!apptIds.length) return;
    setGeneratingInvoice(true);
    try {
      const inv = await window.api.contractedEntities.createInvoiceFromAppointments(
        entityId, apptIds, invoiceDate
      );
      setToast(`Invoice created for ${apptIds.length} visit${apptIds.length > 1 ? 's' : ''}`);
      setCreatedInvoice((inv as Invoice) || null);
      loadAppointments();
      loadInvoices();
      loadOverviewAppts();
    } catch (err: any) {
      setToast(err?.message || 'Failed to create invoice');
    } finally {
      setGeneratingInvoice(false);
    }
  };
  const handleGenerateInvoice = () => createInvoiceFor(Array.from(selectedApptIds));

  if (loading) {
    return (
      <div className="p-6">
        <div className="card p-12 text-center text-[var(--color-text-secondary)]">Loading agency...</div>
      </div>
    );
  }

  if (!entity) {
    return (
      <div className="p-6">
        <div className="card p-12 text-center">
          <h3 className="text-lg font-semibold text-[var(--color-text)] mb-2">Agency not found</h3>
          <button className="btn-primary" onClick={() => navigate('/entities')}>Back to Contracted Agencies</button>
        </div>
      </div>
    );
  }

  const tabs: { key: Tab; label: string; icon: React.ElementType }[] = [
    { key: 'appointments', label: 'Appointments',  icon: Calendar },
    { key: 'invoices',     label: 'Invoices',      icon: Receipt },
  ];

  // Billable rate for an appt: cancelled/no-show bill $0 unless the contract sets a flat fee.
  const effectiveRate = (a: Appointment): number => {
    if (a.status === 'cancelled') return entity?.cancellation_fee ?? 0;
    if (a.status === 'no-show') return entity?.no_show_fee ?? 0;
    return a.entity_rate || 0;
  };

  // "Not invoiced" is the to-do list for billing, so visits that haven't happened yet stay out of it
  // (they're under "All visits"), and neither do cancelled / no-show visits this contract doesn't
  // charge for. A past visit still marked scheduled stays in — it needs a status.
  const todayIso = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  const isUpcoming = (a: Appointment): boolean => isUnmarked(a.status) && (a.scheduled_date || '') > todayIso;
  // A pencilled-in hold whose day has passed: nothing to invoice until it gets another status.
  const isPastHold = (a: Appointment): boolean => a.status === 'tentative' && !isUpcoming(a);
  const isNoCharge = (a: Appointment): boolean =>
    (a.status === 'cancelled' || a.status === 'no-show') && effectiveRate(a) === 0;
  const inDateRange = filterApptsByTime(appointments, apptTimeFilter, apptRangeStart, apptRangeEnd);
  const visibleAppointments = inDateRange
    .filter((a) => apptFilter !== 'unbilled' || !(isUpcoming(a) || isNoCharge(a) || isPastHold(a)));
  const uninvoicedAppts = visibleAppointments.filter((a) => !a.contract_invoice_id);
  const selectedTotal = visibleAppointments
    .filter((a) => selectedApptIds.has(a.id))
    .reduce((sum, a) => sum + effectiveRate(a), 0);

  // A visit that can go on an invoice now: done (or a cancelled / no-show visit this
  // contract charges a fee for) and not on an invoice yet. Scheduled visits are not.
  const isBillable = (a: Appointment): boolean =>
    !a.contract_invoice_id &&
    (a.status === 'completed' || ((a.status === 'cancelled' || a.status === 'no-show') && effectiveRate(a) > 0));

  // Which invoices already cover visits in each month — shown on the month's heading so the
  // visits left over can be compared with what was billed. month → invoice id → visits on it.
  const invoicesByMonth = (() => {
    const map = new Map<string, Map<number, number>>();
    const bump = (month: string, invId: number, n: number) => {
      if (!month) return;
      const inner = map.get(month) || new Map<number, number>();
      inner.set(invId, (inner.get(invId) || 0) + n);
      map.set(month, inner);
    };
    const linked = new Set<number>();
    for (const a of overviewAppts) {
      if (!a.contract_invoice_id) continue;
      linked.add(a.contract_invoice_id);
      bump((a.scheduled_date || '').slice(0, 7), a.contract_invoice_id, 1);
    }
    // Invoices with no visit linked to them: place them by the dates on their lines.
    for (const inv of invoices) {
      if (linked.has(inv.id)) continue;
      const first = (inv.first_service_date || inv.invoice_date || '').slice(0, 7);
      const last = (inv.last_service_date || inv.first_service_date || inv.invoice_date || '').slice(0, 7);
      let cur = first;
      for (let i = 0; cur && cur <= last && i < 24; i++) {
        bump(cur, inv.id, 0);
        const [y, m] = cur.split('-').map(Number);
        cur = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
      }
    }
    return map;
  })();

  // The visit list, grouped by month: newest month first, visits in date order inside it.
  const monthGroups = (() => {
    const byMonth = new Map<string, Appointment[]>();
    for (const a of visibleAppointments) {
      const key = (a.scheduled_date || '').slice(0, 7) || 'undated';
      const list = byMonth.get(key);
      if (list) list.push(a); else byMonth.set(key, [a]);
    }
    return Array.from(byMonth.entries())
      .sort((x, y) => y[0].localeCompare(x[0]))
      .map(([key, list]) => {
        const appts = list.slice().sort((x, y) =>
          `${x.scheduled_date} ${x.scheduled_time || ''}`.localeCompare(`${y.scheduled_date} ${y.scheduled_time || ''}`));
        const [y, m] = key.split('-').map(Number);
        const first = y && m ? new Date(y, m - 1, 1) : null;
        const billable = appts.filter(isBillable);
        const parts: string[] = [];
        const invoicedCount = appts.filter((a) => a.contract_invoice_id).length;
        const upcomingCount = appts.filter(isUpcoming).length;
        const notMarkedCount = appts.filter((a) => isPlanned(a.status) && !isUpcoming(a)).length;
        const skippedCount = appts.filter((a) =>
          !a.contract_invoice_id && (a.status === 'cancelled' || a.status === 'no-show') && effectiveRate(a) === 0).length;
        if (billable.length) parts.push(`${billable.length} to invoice`);
        if (invoicedCount) parts.push(`${invoicedCount} invoiced`);
        if (notMarkedCount) parts.push(`${notMarkedCount} not marked done yet`);
        if (upcomingCount) parts.push(`${upcomingCount} upcoming`);
        if (skippedCount) parts.push(`${skippedCount} cancelled or no-show`);
        return {
          key,
          appts,
          billable,
          // Past visits still marked scheduled — they need a status before they can be invoiced.
          notMarked: appts.filter((a) => isPlanned(a.status) && !isUpcoming(a)),
          // Invoices that already hold visits from this month.
          invoicesHere: Array.from((invoicesByMonth.get(key) || new Map<number, number>()).entries())
            .map(([invId, count]) => ({ inv: invoices.find((i) => i.id === invId), count }))
            .filter((x): x is { inv: Invoice; count: number } => Boolean(x.inv))
            .sort((x, y) => (x.inv.invoice_date || '').localeCompare(y.inv.invoice_date || '')),
          label: first ? first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : 'No date',
          monthName: first ? first.toLocaleDateString('en-US', { month: 'long' }) : 'these',
          billableTotal: billable.reduce((sum, a) => sum + effectiveRate(a), 0),
          summary: parts.join(' · '),
        };
      });
  })();

  // Mark a month's past, still-scheduled visits as completed in one go, so the month can be invoiced.
  const markVisitsDone = async (list: Appointment[], monthName: string) => {
    if (!list.length) return;
    setApplyingBulk(true);
    try {
      for (const appt of list) {
        await window.api.appointments.update(appt.id, { ...appt, status: 'completed' });
      }
      setToast(`Marked ${list.length} ${monthName} visit${list.length === 1 ? '' : 's'} as completed`);
      await loadAppointments();
      loadOverviewAppts();
    } catch (err) {
      console.error('Marking visits completed failed:', err);
      setToast('Could not mark some visits as completed');
      loadAppointments();
    } finally {
      setApplyingBulk(false);
    }
  };

  const toggleMonth = (ids: number[]) => {
    setSelectedApptIds((prev) => {
      const next = new Set(prev);
      const allIn = ids.every((id) => next.has(id));
      for (const id of ids) { if (allIn) next.delete(id); else next.add(id); }
      return next;
    });
  };

  const invoiceNumberById = new Map(invoices.map((i) => [i.id, i.invoice_number]));
  // The invoice just created, with whatever has happened to it since (emailed, status).
  const bannerInvoice = createdInvoice
    ? (invoices.find((i) => i.id === createdInvoice.id) || createdInvoice)
    : null;

  const formatVisitDate = (iso: string): string => {
    const [y, m, d] = (iso || '').split('-').map(Number);
    if (!y || !m || !d) return iso || '—';
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  };

  return (
    <div className="p-6">
      {toast && (
        <div className="fixed top-4 right-4 z-50 flex items-center gap-2 bg-emerald-600 text-white px-4 py-3 rounded-lg shadow-lg">
          <FileCheck size={16} />
          <span className="text-sm font-medium">{toast}</span>
        </div>
      )}

      <button className="btn-ghost btn-sm gap-1.5 mb-4" onClick={() => navigate('/entities')}>
        <ArrowLeft size={16} />
        Back to Contracted Agencies
      </button>

      <div className="flex items-start justify-between mb-6">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-xl bg-[var(--color-primary)]/10 flex items-center justify-center flex-shrink-0">
            <Building2 size={26} style={{ color: sectionColor.color }} />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[var(--color-text)]">{entity.name}</h1>
            {entity.contact_name && (
              <p className="text-sm text-[var(--color-text-secondary)] mt-0.5">{entity.contact_name}</p>
            )}
            <div className="flex items-center flex-wrap gap-2 mt-2">
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-purple-100 text-purple-700" data-entity={entity.is_w2 ? 'w2' : undefined}>
                {entity.is_w2 ? 'W-2 job · no invoices' : `${BILLING_CYCLE_LABELS[entity.billing_cycle] || 'Monthly'} billing`}
              </span>
              <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium ${entity.requires_notes ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                {entity.requires_notes ? 'Docs in PocketChart' : 'External docs'}
              </span>
              <button
                onClick={() => setEditModalOpen(true)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${entity.baa_on_file ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'bg-amber-50 text-amber-700 hover:bg-amber-100'}`}
                title={entity.baa_on_file
                  ? `Business Associate Agreement on file${entity.baa_signed_date ? ` (signed ${entity.baa_signed_date})` : ''}`
                  : 'No BAA on file — emailing clinical docs to this agency is gated. Click to edit.'}
              >
                <ShieldAlert size={11} />
                {entity.baa_on_file ? `BAA ✓${entity.baa_signed_date ? ` ${entity.baa_signed_date}` : ''}` : 'No BAA'}
              </button>
              <button
                onClick={() => setShowFeeModal(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors"
              >
                <DollarSign size={11} />
                {feeSchedule.length === 0 ? 'No rates' : `${feeSchedule.length} rate${feeSchedule.length !== 1 ? 's' : ''}`}
                {feeSchedule.length > 0 && ` · ${formatCurrency(Math.min(...feeSchedule.map(f => f.default_rate)))}${feeSchedule.length > 1 ? `–${formatCurrency(Math.max(...feeSchedule.map(f => f.default_rate)))}` : ''}`}
              </button>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button className="btn-ghost btn-sm" onClick={() => setShowDocsModal(true)} title="Documents">
            <FolderOpen size={16} />
          </button>
          <button
            className="btn-secondary btn-sm gap-1.5"
            onClick={() => setEditModalOpen(true)}
            title="Agency settings: contact, billing address, invoice cycle, documentation"
            aria-label="Agency settings"
          >
            <Settings size={14} /> Settings
          </button>
          <button className="btn-danger btn-sm gap-1.5" onClick={handleDeleteEntity}>
            <Trash2 size={14} /> Archive
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 border-b border-[var(--color-border)]">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                tab === t.key
                  ? 'border-[var(--color-primary)] text-[var(--color-primary)]'
                  : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
              }`}
              onClick={() => setTab(t.key)}
            >
              <Icon size={16} />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* ── Appointments Tab ── */}
      {tab === 'appointments' && (() => {
        const todayStr = new Date().toISOString().slice(0, 10);
        const patientsWithFutureAppts = new Set(
          overviewAppts
            .filter((a) => isUnmarked(a.status) && a.scheduled_date >= todayStr && a.contractor_patient_id != null)
            .map((a) => a.contractor_patient_id as number)
        );
        const unscheduledPatients = contractorPatients.filter((p) => !patientsWithFutureAppts.has(p.id));

        const handleSchedulePatient = (p: ContractorPatient) => {
          navigate('/calendar', {
            state: {
              prefillAppt: {
                entity_id: entityId,
                contractor_patient_id: p.id,
                contractor_patient_name: p.name,
              },
            },
          });
        };

        return (
        <div>
          {/* Header + controls */}
          <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <h3 className="section-title">Appointments</h3>
              {!isW2 && <div className="inline-flex items-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg)] p-0.5">
                {(['unbilled', 'all'] as const).map((opt) => (
                  <button
                    key={opt}
                    className={`text-xs px-2.5 py-1 rounded-full transition-colors capitalize ${
                      apptFilter === opt
                        ? opt === 'all'
                          ? 'bg-white text-[var(--color-text)] shadow-sm'
                          : 'bg-amber-100 text-amber-700'
                        : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                    }`}
                    onClick={() => setApptFilter(opt)}
                    title={opt === 'unbilled' ? 'Visits that have happened and are not on an invoice yet' : 'Every visit, including upcoming and already invoiced'}
                  >
                    {opt === 'unbilled' ? 'Not invoiced' : 'All visits'}
                  </button>
                ))}
              </div>}
              {/* Time-range filter — narrow to a month (e.g. last month, to invoice it) or a custom range */}
              <div className="inline-flex items-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg)] p-0.5">
                {([['all', 'All time'], ['this_month', 'This month'], ['last_month', 'Last month'], ['custom', 'Custom']] as const).map(([key, label]) => (
                  <button
                    key={key}
                    className={`text-xs px-2.5 py-1 rounded-full transition-colors ${
                      apptTimeFilter === key
                        ? 'bg-white text-[var(--color-text)] shadow-sm'
                        : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                    }`}
                    onClick={() => setApptTimeFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {apptTimeFilter === 'custom' && (
                <div className="inline-flex items-center gap-1.5">
                  <input type="date" className="input text-xs w-36" value={apptRangeStart} onChange={(e) => setApptRangeStart(e.target.value)} aria-label="Start date" />
                  <span className="text-xs text-[var(--color-text-secondary)]">to</span>
                  <input type="date" className="input text-xs w-36" value={apptRangeEnd} onChange={(e) => setApptRangeEnd(e.target.value)} aria-label="End date" />
                </div>
              )}
              <button className="btn-ghost btn-sm" onClick={loadAppointments} title="Refresh">
                <RefreshCw size={13} />
              </button>
            </div>

            {selectedApptIds.size > 0 && (() => {
              const notesInSelection = appointments
                .filter(a => selectedApptIds.has(a.id) && a.note_id)
                .length;
              return (
              <div className="flex items-center gap-3">
                {notesInSelection > 0 && (
                  <>
                    <button
                      className="btn-secondary btn-sm gap-1.5"
                      onClick={handleDownloadNotesPacket}
                      title="Download a single PDF packet of notes for this patient"
                    >
                      <Download size={14} />
                      Notes Packet ({notesInSelection})
                    </button>
                    <button
                      className="btn-secondary btn-sm gap-1.5"
                      onClick={() => requireBaa(openNotesPacketEmail)}
                      title={`Email the notes packet to ${entity?.contact_email || 'the agency contact'}`}
                    >
                      <Mail size={14} />
                      Email Packet
                    </button>
                  </>
                )}
                {/* Bulk status update for the selected rows */}
                <div className="inline-flex items-center gap-1.5 pr-1">
                  <span className="text-xs text-[var(--color-text-secondary)] whitespace-nowrap">{selectedApptIds.size} selected</span>
                  <select
                    className="select text-xs py-1"
                    value={bulkStatus}
                    onChange={(e) => setBulkStatus(e.target.value as AppointmentStatus | '')}
                    title="Set a status for the selected appointments"
                  >
                    <option value="">Set status…</option>
                    <option value="tentative">Tentative</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                    <option value="no-show">No-Show</option>
                  </select>
                  <button
                    className="btn-secondary btn-sm"
                    disabled={!bulkStatus || applyingBulk}
                    onClick={handleBulkApplyStatus}
                  >
                    {applyingBulk ? 'Applying…' : 'Apply'}
                  </button>
                </div>
                {!isW2 && <input
                  type="date"
                  className="input text-sm"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                />}
                {!isW2 && <button
                  className="btn-primary btn-sm gap-1.5"
                  onClick={handleGenerateInvoice}
                  disabled={generatingInvoice}
                >
                  <Receipt size={14} />
                  {generatingInvoice ? 'Generating…' : `Generate Invoice (${formatCurrency(selectedTotal)})`}
                </button>}
              </div>
              );
            })()}
          </div>

          {bannerInvoice && (() => {
            const emailedAt = (bannerInvoice as any).emailed_at as string | undefined;
            const emailedTo = (bannerInvoice as any).emailed_to as string | undefined;
            return (
              <div className="card mb-4 px-4 py-3 flex items-center gap-3 flex-wrap border-emerald-200 bg-emerald-50/60" data-entity="invoice-created">
                <FileCheck size={16} className="text-emerald-600 flex-shrink-0" />
                <div className="text-sm text-[var(--color-text)]">
                  <span className="font-semibold">Invoice {bannerInvoice.invoice_number} created</span>
                  {' · '}{formatCurrency(bannerInvoice.total_amount)}
                  {' · '}
                  {emailedAt
                    ? <span className="text-emerald-700">Emailed{emailedTo ? ` to ${emailedTo}` : ''}</span>
                    : <span className="text-[var(--color-text-secondary)]">Not sent yet</span>}
                </div>
                <div className="ml-auto flex items-center gap-2">
                  <button className={`${emailedAt ? 'btn-secondary' : 'btn-primary'} btn-sm gap-1.5`} onClick={() => openEmailInvoice(bannerInvoice)}>
                    <Mail size={13} /> {emailedAt ? 'Email again' : 'Email to agency'}
                  </button>
                  <button className="btn-secondary btn-sm gap-1.5" onClick={() => handleDownloadInvoice(bannerInvoice.id)}>
                    <Download size={13} /> PDF
                  </button>
                  <button className="btn-ghost btn-sm" onClick={() => setViewingInvoiceId(bannerInvoice.id)}>View</button>
                  <button className="btn-ghost btn-sm" onClick={() => setTab('invoices')}>See in Invoices</button>
                  <button className="btn-ghost btn-sm p-1" onClick={() => setCreatedInvoice(null)} aria-label="Dismiss" title="Dismiss">
                    <X size={14} />
                  </button>
                </div>
              </div>
            );
          })()}

          {apptLoading ? (
            <div className="card p-8 text-center text-[var(--color-text-secondary)]">Loading appointments…</div>
          ) : visibleAppointments.length === 0 ? (
            <div className="card p-8 text-center">
              <Calendar size={32} className="mx-auto text-[var(--color-text-secondary)] mb-3 opacity-40" />
              <p className="text-sm text-[var(--color-text-secondary)]">
                {appointments.length > 0 && inDateRange.length === 0
                  ? 'No appointments in this date range. Try a different month or "All time".'
                  : apptFilter === 'unbilled' ? 'Nothing waiting to be invoiced. All caught up! Upcoming and no-charge visits are under "All visits".'
                  : 'No appointments found.'}
              </p>
            </div>
          ) : (
            <div className="card overflow-hidden">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-[var(--color-border)]">
                    <th className="table-header w-10">
                      <button onClick={toggleAllAppts}>
                        {selectedApptIds.size === uninvoicedAppts.length && uninvoicedAppts.length > 0
                          ? <CheckSquare size={15} className="text-[var(--color-primary)]" />
                          : <Square size={15} className="text-[var(--color-text-secondary)]" />}
                      </button>
                    </th>
                    <th className="table-header">Date</th>
                    <th className="table-header">Time</th>
                    <th className="table-header">Patient</th>
                    <th className="table-header">Status</th>
                    <th className="table-header text-right">Rate</th>
                    <th className="table-header">Invoice</th>
                    <th className="table-header w-24 text-center">Docs</th>
                  </tr>
                </thead>
                <tbody>
                  {monthGroups.map((group) => {
                    const billableIds = group.billable.map((a) => a.id);
                    const monthChecked = billableIds.length > 0 && billableIds.every((bid) => selectedApptIds.has(bid));
                    return (
                    <React.Fragment key={group.key}>
                      <tr
                        data-month={group.key}
                        className={`border-b border-[var(--color-border)] bg-[var(--color-bg)] ${focusMonth === group.key ? 'outline outline-2 -outline-offset-2 outline-purple-300' : ''}`}
                      >
                        <td className="table-cell">
                          {billableIds.length > 0 && (
                            <button
                              onClick={() => toggleMonth(billableIds)}
                              title={monthChecked ? `Uncheck ${group.monthName}'s visits` : `Check every visit in ${group.monthName} that's ready to invoice`}
                              aria-label={`Select ${group.label} visits that are ready to invoice`}
                            >
                              {monthChecked
                                ? <CheckSquare size={15} className="text-[var(--color-primary)]" />
                                : <Square size={15} className="text-[var(--color-text-secondary)]" />}
                            </button>
                          )}
                        </td>
                        <td className="table-cell" colSpan={7}>
                          <div className="flex items-center gap-3 flex-wrap">
                            <span className="text-sm font-semibold text-[var(--color-text)]">{group.label}</span>
                            <span className="text-xs text-[var(--color-text-secondary)]">{group.summary}</span>
                            {group.invoicesHere.length > 0 && (
                              <span className="inline-flex items-center gap-1.5 flex-wrap text-xs text-[var(--color-text-secondary)]" data-entity="month-invoices">
                                Already invoiced:
                                {group.invoicesHere.map(({ inv, count }) => (
                                  <button
                                    key={inv.id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] text-xs font-medium text-[var(--color-primary)] hover:underline"
                                    onClick={() => setViewingInvoiceId(inv.id)}
                                    title={`See every visit on invoice ${inv.invoice_number}`}
                                  >
                                    {inv.invoice_number}
                                    {count > 0 ? ` · ${count} visit${count === 1 ? '' : 's'}` : ''}
                                    <span className="capitalize font-normal text-[var(--color-text-secondary)]">· {inv.status}</span>
                                  </button>
                                ))}
                              </span>
                            )}
                            {group.notMarked.length > 0 && (
                              <button
                                className="btn-secondary btn-sm gap-1.5 ml-auto whitespace-nowrap"
                                onClick={() => markVisitsDone(group.notMarked, group.monthName)}
                                disabled={applyingBulk}
                                title={`Mark the ${group.notMarked.length} past visit${group.notMarked.length === 1 ? '' : 's'} in ${group.monthName} still showing "scheduled" as completed. For a cancelled or no-show visit, check its box and use Set status instead.`}
                              >
                                <FileCheck size={13} />
                                {applyingBulk ? 'Marking…' : `Mark ${group.notMarked.length} as completed`}
                              </button>
                            )}
                            {isW2 ? null : billableIds.length > 0 ? (
                              <button
                                className={`btn-primary btn-sm gap-1.5 whitespace-nowrap ${group.notMarked.length > 0 ? '' : 'ml-auto'}`}
                                onClick={() => createInvoiceFor(billableIds)}
                                disabled={generatingInvoice}
                                title={`Create one invoice for the ${billableIds.length} visit${billableIds.length === 1 ? '' : 's'} in ${group.monthName} that ${billableIds.length === 1 ? 'is' : 'are'} done and not invoiced yet`}
                              >
                                <Receipt size={13} />
                                Invoice {group.monthName} · {formatCurrency(group.billableTotal)}
                              </button>
                            ) : group.appts.some((a) => a.contract_invoice_id) && !group.appts.some((a) => isPlanned(a.status)) ? (
                              <span className="ml-auto text-xs font-medium text-emerald-600">All invoiced</span>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                  {group.appts.map((appt) => {
                    const isInvoiced = Boolean(appt.contract_invoice_id);
                    const isSelected = selectedApptIds.has(appt.id);
                    return (
                      <tr
                        key={appt.id}
                        className={`border-b border-[var(--color-border)] last:border-b-0 transition-colors cursor-pointer ${
                          isSelected ? 'bg-purple-50/60' : 'hover:bg-[var(--color-bg)]/50'
                        }`}
                        onClick={() => setEditingAppt(appt)}
                        title="Click to edit appointment"
                      >
                        <td className="table-cell" onClick={(e) => e.stopPropagation()}>
                          {!isInvoiced && (
                            <button onClick={() => toggleAppt(appt.id)}>
                              {isSelected
                                ? <CheckSquare size={15} className="text-[var(--color-primary)]" />
                                : <Square size={15} className="text-[var(--color-text-secondary)]" />}
                            </button>
                          )}
                        </td>
                        <td className="table-cell font-medium whitespace-nowrap" title={appt.scheduled_date}>{formatVisitDate(appt.scheduled_date)}</td>
                        <td className="table-cell text-[var(--color-text-secondary)] text-sm">
                          {(() => {
                            const [h, m] = appt.scheduled_time.split(':').map(Number);
                            const suffix = h >= 12 ? 'PM' : 'AM';
                            const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
                            return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
                          })()}
                        </td>
                        <td className="table-cell">
                          {appt.patient_name?.trim() || <span className="text-[var(--color-text-secondary)] italic">—</span>}
                        </td>
                        <td className="table-cell">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium capitalize ${
                            appt.status === 'completed' ? 'bg-emerald-100 text-emerald-700' :
                            appt.status === 'cancelled' ? 'bg-gray-100 text-gray-500' :
                            appt.status === 'tentative' ? 'bg-white text-slate-600 border border-dashed border-slate-400' :
                            'bg-blue-100 text-blue-700'
                          }`}>
                            {appt.status}
                          </span>
                        </td>
                        <td className="table-cell text-right font-medium">
                          {(() => {
                            const eff = effectiveRate(appt);
                            const zeroedByStatus = (appt.status === 'cancelled' || appt.status === 'no-show') && eff === 0;
                            if (zeroedByStatus) {
                              return (
                                <span className="text-[var(--color-text-secondary)]" title="Cancelled/no-show — not billable (no fee set on this contract)">
                                  {appt.entity_rate ? <span className="line-through opacity-50 mr-1">{formatCurrency(appt.entity_rate)}</span> : null}
                                  $0
                                </span>
                              );
                            }
                            return eff ? formatCurrency(eff) : '—';
                          })()}
                        </td>
                        <td className="table-cell">
                          {isInvoiced ? (
                            <button
                              className="text-xs text-emerald-600 font-medium hover:underline"
                              onClick={(e) => { e.stopPropagation(); setViewingInvoiceId(appt.contract_invoice_id as number); }}
                              title="See every visit on this invoice"
                            >
                              {invoiceNumberById.get(appt.contract_invoice_id as number) || 'Invoiced'}
                            </button>
                          ) : (
                            <span className="text-xs text-[var(--color-text-secondary)]">Not invoiced</span>
                          )}
                        </td>
                        <td className="table-cell text-center" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center">
                            {appt.note_id ? (
                              <>
                                <button
                                  className="btn-ghost btn-sm p-1 text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
                                  onClick={() => handleDownloadNote(appt.note_id as number)}
                                  title="Download note as PDF"
                                >
                                  <Download size={13} />
                                </button>
                                <button
                                  className="btn-ghost btn-sm p-1 text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
                                  onClick={() => requireBaa(() => { void openNoteEmail(appt); })}
                                  title={`Email note to ${entity?.contact_email || 'the agency contact'}`}
                                >
                                  <Mail size={13} />
                                </button>
                              </>
                            ) : (
                              <span className="text-[var(--color-text-secondary)]/40 text-xs px-1">—</span>
                            )}
                            {(() => {
                              const sheets = routeSheetsByAppt.get(appt.id) || [];
                              return sheets.length > 0 ? (
                                <button
                                  className="btn-ghost btn-sm p-1 text-teal-600 hover:text-teal-700"
                                  onClick={() => openStoredFile({ kind: 'entity', id: sheets[0].id }, sheets[0].original_name || sheets[0].filename, () => window.api.entityDocuments.open(sheets[0].id), () => loadDocuments())}
                                  title={`Route sheet attached (${sheets[0].original_name}) — click to open. It rides along when the note is emailed.`}
                                >
                                  <Paperclip size={13} />
                                </button>
                              ) : (
                                <button
                                  className="btn-ghost btn-sm p-1 text-[var(--color-text-secondary)]/40 hover:text-[var(--color-primary)]"
                                  onClick={() => handleUploadRouteSheet(appt)}
                                  title="Attach a route sheet to this visit"
                                >
                                  <Paperclip size={13} />
                                </button>
                              );
                            })()}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                    </React.Fragment>
                    );
                  })}
                </tbody>
                {selectedApptIds.size > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-[var(--color-border)] bg-purple-50/40">
                      <td colSpan={5} className="table-cell text-sm font-medium text-purple-700">
                        {selectedApptIds.size} selected
                      </td>
                      <td className="table-cell text-right text-sm font-bold text-purple-700">
                        {formatCurrency(selectedTotal)}
                      </td>
                      <td />
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}

          {/* Unscheduled patients — below the visits, folded shut until asked for */}
          {unscheduledPatients.length > 0 && (
            <div className="card mt-4 p-4" data-entity="unscheduled">
              <button
                type="button"
                className={`card-head ${showUnscheduled ? '' : 'is-closed'}`}
                onClick={() => setShowUnscheduled((v) => !v)}
                aria-expanded={showUnscheduled}
              >
                {showUnscheduled ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <UserPlus size={14} />
                <span>Unscheduled Patients</span>
                <span className="n">({unscheduledPatients.length})</span>
                <span className="n ml-auto">{showUnscheduled ? 'Hide' : 'Show'}</span>
              </button>
              {showUnscheduled && (
              <>
              <p className="text-xs text-[var(--color-text-secondary)] mt-2 mb-2">
                Added (e.g., from waitlist) but not yet on the calendar.
              </p>
              <div className="space-y-0.5">
                {unscheduledPatients.map((p) => (
                  <div key={p.id} className="flex items-center justify-between px-2 py-1.5 rounded hover:bg-[var(--color-bg)] transition-colors">
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate flex items-center gap-2">
                        {p.name}
                        {!p.dob && (
                          <span className="text-[10px] uppercase tracking-wide text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded" title="No DOB on file — click the pencil to add one (shows on PDF notes)">
                            No DOB
                          </span>
                        )}
                      </div>
                      {(p.phone || p.notes) && (
                        <div className="text-xs text-[var(--color-text-secondary)] truncate">
                          {p.phone ? p.phone : ''}
                          {p.phone && p.notes ? ' · ' : ''}
                          {p.notes}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        className="btn-ghost btn-sm p-1.5 text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
                        onClick={() => setEditingPatient(p)}
                        title={`Edit ${p.name} (DOB, MRN, phone, notes)`}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        className="btn-ghost btn-sm gap-1.5 text-purple-700 hover:bg-purple-50"
                        onClick={() => handleSchedulePatient(p)}
                        title={`Schedule appointment for ${p.name}`}
                      >
                        <Calendar size={13} /> Schedule
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              </>
              )}
            </div>
          )}
        </div>
        );
      })()}

      {/* ── Invoices Tab ── */}
      {tab === 'invoices' && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <h3 className="section-title">Invoices</h3>
            <button className="btn-ghost btn-sm" onClick={loadInvoices} title="Refresh">
              <RefreshCw size={13} />
            </button>
          </div>

          {invoicesLoading ? (
            <div className="card p-8 text-center text-[var(--color-text-secondary)]">Loading invoices…</div>
          ) : invoices.length === 0 ? (
            <div className="card p-8 text-center">
              <Receipt size={32} className="mx-auto text-[var(--color-text-secondary)] mb-3 opacity-40" />
              <p className="text-sm text-[var(--color-text-secondary)]">
                No invoices yet. Go to Appointments to generate one.
              </p>
            </div>
          ) : (
            <div className="card overflow-hidden">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-[var(--color-border)]">
                    <th className="table-header">Invoice #</th>
                    <th className="table-header">Date</th>
                    <th className="table-header">Status</th>
                    <th className="table-header text-right">Amount</th>
                    <th className="table-header w-10" />
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => {
                    const sc = STATUS_COLORS[inv.status] || STATUS_COLORS.draft;
                    return (
                      <tr
                        key={inv.id}
                        className="border-b border-[var(--color-border)] last:border-b-0 hover:bg-[var(--color-bg)]/50 cursor-pointer"
                        onClick={() => setViewingInvoiceId(inv.id)}
                        title="Click to see what's on this invoice"
                      >
                        <td className="table-cell font-mono text-sm font-medium">{inv.invoice_number}</td>
                        <td className="table-cell text-[var(--color-text-secondary)]">{inv.invoice_date}</td>
                        <td className="table-cell">
                          <select
                            value={inv.status}
                            onChange={(e) => handleInlineStatusChange(inv, e.target.value as InvoiceStatus)}
                            onClick={(e) => e.stopPropagation()}
                            disabled={statusUpdatingId === inv.id}
                            className={`inline-flex items-center pl-2 pr-6 py-0.5 rounded-full text-xs font-medium capitalize border-0 cursor-pointer focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)] ${sc.bg} ${sc.text} appearance-none bg-no-repeat bg-right`}
                            style={{
                              backgroundImage: `url("data:image/svg+xml;charset=US-ASCII,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='8' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='3'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E")`,
                              backgroundPosition: 'right 0.4rem center',
                              backgroundSize: '0.6em',
                            }}
                            title="Change status"
                          >
                            <option value="draft">Draft</option>
                            <option value="sent">Sent</option>
                            <option value="paid">Paid</option>
                            <option value="partial">Partial</option>
                            <option value="void">Void</option>
                            <option value="overdue">Overdue</option>
                          </select>
                          {inv.status !== 'draft' && inv.status !== 'void' && (
                            <div
                              className={`text-[10px] mt-0.5 ${(inv as any).emailed_at ? 'text-[var(--color-text-secondary)]' : 'text-amber-700'}`}
                              data-entity="invoice-emailed-note"
                            >
                              {(inv as any).emailed_at
                                ? `Emailed ${new Date((inv as any).emailed_at).toLocaleDateString()}`
                                : 'Not emailed from here'}
                            </div>
                          )}
                        </td>
                        <td className="table-cell text-right font-medium">{formatCurrency(inv.total_amount)}</td>
                        <td className="table-cell" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center gap-0.5 justify-end">
                            {inv.status === 'draft' && (
                              <>
                                <button
                                  className="btn-primary btn-sm gap-1 mr-1"
                                  onClick={() => openEmailInvoice(inv)}
                                  title="Opens the email to the agency with this invoice attached. Sending it also marks the invoice as sent."
                                >
                                  <Send size={12} />
                                  Email to agency
                                </button>
                                <button
                                  className="btn-ghost btn-sm gap-1 mr-1 text-[var(--color-text-secondary)]"
                                  onClick={() => handleFinalizeInvoice(inv)}
                                  title="Only changes the status to Sent — it does not email anything. Use this if you sent the invoice some other way."
                                >
                                  <FileCheck size={12} />
                                  Mark as sent
                                </button>
                              </>
                            )}
                            <button
                              className={`btn-ghost btn-sm hover:text-[var(--color-primary)] ${(inv as any).emailed_at ? 'text-emerald-600' : 'text-[var(--color-text-secondary)]'}`}
                              onClick={() => openEmailInvoice(inv)}
                              title={(inv as any).emailed_at
                                ? `Emailed ${new Date((inv as any).emailed_at).toLocaleDateString()}${(inv as any).emailed_to ? ' to ' + (inv as any).emailed_to : ''} — click to resend`
                                : 'Email invoice'}
                            >
                              <Mail size={14} />
                            </button>
                            <button
                              className="btn-ghost btn-sm text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
                              onClick={() => handleDownloadInvoice(inv.id)}
                              title="Download PDF"
                            >
                              <Download size={14} />
                            </button>
                            <button
                              className="btn-ghost btn-sm text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
                              onClick={() => openEditInvoice(inv)}
                              title="Edit invoice"
                            >
                              <Edit size={14} />
                            </button>
                            <button
                              className="btn-ghost btn-sm text-[var(--color-text-secondary)] hover:text-red-500"
                              onClick={() => setDeletingInvoiceId(inv.id)}
                              title="Delete invoice"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── View Invoice (read-only: what's on it) ── */}
      {viewingInvoiceId !== null && (
        <ContractInvoiceViewModal
          invoiceId={viewingInvoiceId}
          agencyName={entity.name}
          onClose={() => setViewingInvoiceId(null)}
          onEmail={(inv) => { setViewingInvoiceId(null); openEmailInvoice(inv); }}
          onEdit={(inv) => { setViewingInvoiceId(null); openEditInvoice(inv); }}
        />
      )}

      {/* ── Edit Invoice Modal ── */}
      {editingInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={() => setEditingInvoice(null)}>
          <div className="absolute inset-0 bg-black/40 pointer-events-none" />
          <div className="relative z-10 bg-[var(--color-surface)] rounded-xl shadow-xl w-full max-w-2xl mx-4 max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="px-6 py-4 border-b border-[var(--color-border)]">
              <h3 className="text-base font-semibold text-[var(--color-text)]">Edit Invoice {editingInvoice.invoice_number}</h3>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
              {/* Top row: status, dates */}
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="label">Status</label>
                  <select className="select w-full" value={editInvoiceStatus} onChange={e => setEditInvoiceStatus(e.target.value)}>
                    <option value="draft">Draft</option>
                    <option value="sent">Sent</option>
                    <option value="paid">Paid</option>
                    <option value="partial">Partial</option>
                    <option value="void">Void</option>
                    <option value="overdue">Overdue</option>
                  </select>
                </div>
                <div>
                  <label className="label">Invoice Date</label>
                  <input type="date" className="input" value={editInvoiceDate} onChange={e => setEditInvoiceDate(e.target.value)} />
                </div>
                <div>
                  <label className="label">Due Date</label>
                  <input type="date" className="input" value={editInvoiceDue} onChange={e => setEditInvoiceDue(e.target.value)} />
                </div>
              </div>

              {/* Service Period — printed on the invoice; defaults to the billed month, editable for off-schedule runs */}
              <div>
                <label className="label">
                  Service Period{' '}
                  <span className="font-normal text-[var(--color-text-secondary)]">— shown on the invoice; defaults to the billed month</span>
                </label>
                <div className="flex items-center gap-2">
                  <input type="date" className="input" value={editPeriodStart} onChange={e => setEditPeriodStart(e.target.value)} />
                  <span className="text-sm text-[var(--color-text-secondary)]">to</span>
                  <input type="date" className="input" value={editPeriodEnd} onChange={e => setEditPeriodEnd(e.target.value)} />
                </div>
              </div>

              {/* Line items */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="label mb-0">Line Items</label>
                  <span className="text-xs text-[var(--color-text-secondary)]">
                    Uncheck to remove (visits return to uninvoiced)
                  </span>
                </div>
                {editInvoiceItems.length === 0 ? (
                  <div className="card p-6 text-center text-sm text-[var(--color-text-secondary)]">
                    No line items.
                  </div>
                ) : (
                  <div className="card overflow-hidden">
                    <table className="w-full">
                      <thead>
                        <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg)]/40">
                          <th className="table-header w-8"></th>
                          <th className="table-header">Patient / Description</th>
                          <th className="table-header w-36">Service Date</th>
                          <th className="table-header w-28 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {editInvoiceItems.map((it) => (
                          <tr
                            key={it.id}
                            className={`border-b border-[var(--color-border)] last:border-b-0 ${!it._kept ? 'opacity-40 line-through' : ''}`}
                          >
                            <td className="table-cell">
                              <button
                                type="button"
                                onClick={() => handleEditItemChange(it.id, '_kept', !it._kept)}
                                className="text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
                                title={it._kept ? 'Remove from invoice' : 'Restore to invoice'}
                              >
                                {it._kept ? <CheckSquare size={16} /> : <Square size={16} />}
                              </button>
                            </td>
                            <td className="table-cell text-sm">{it.description || '—'}</td>
                            <td className="table-cell">
                              <input
                                type="date"
                                className="input text-sm py-1"
                                value={it.service_date || ''}
                                disabled={!it._kept}
                                onChange={(e) => handleEditItemChange(it.id, 'service_date', e.target.value)}
                              />
                            </td>
                            <td className="table-cell">
                              <input
                                type="number"
                                step="0.01"
                                className="input text-sm py-1 text-right"
                                value={it.amount ?? 0}
                                disabled={!it._kept}
                                onChange={(e) => handleEditItemChange(it.id, 'amount', e.target.value)}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-[var(--color-border)] bg-[var(--color-bg)]/30">
                          <td className="table-cell" colSpan={3}>
                            <span className="text-sm font-semibold text-[var(--color-text)]">New Total</span>
                          </td>
                          <td className="table-cell text-right text-sm font-bold text-purple-700">
                            {formatCurrency(editInvoiceSubtotal)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <label className="label">Notes</label>
                <textarea className="input min-h-[70px] resize-y" value={editInvoiceNotes} onChange={e => setEditInvoiceNotes(e.target.value)} placeholder="Internal notes…" />
              </div>
            </div>

            <div className="px-6 py-3 border-t border-[var(--color-border)] flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setEditingInvoice(null)}>Cancel</button>
              <button className="btn-primary" onClick={handleSaveInvoice} disabled={invoiceSaving}>
                {invoiceSaving ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Invoice Confirmation ── */}
      {deletingInvoiceId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={() => setDeletingInvoiceId(null)}>
          <div className="absolute inset-0 bg-black/40 pointer-events-none" />
          <div className="relative z-10 bg-[var(--color-surface)] rounded-xl shadow-xl w-full max-w-sm mx-4 p-6" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-semibold text-[var(--color-text)] mb-2">Delete Invoice?</h3>
            <p className="text-sm text-[var(--color-text-secondary)] mb-5">
              This will permanently delete the invoice and return all linked visits to uninvoiced status.
            </p>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setDeletingInvoiceId(null)}>Cancel</button>
              <button
                className="btn-primary bg-red-500 hover:bg-red-600 border-red-500 hover:border-red-600"
                onClick={() => handleDeleteInvoice(deletingInvoiceId)}
              >
                Delete Invoice
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Email Invoice Dialog ── */}
      {emailingInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={() => !emailSending && setEmailingInvoice(null)}>
          <div className="absolute inset-0 bg-black/40 pointer-events-none" />
          <div className="relative z-10 bg-[var(--color-surface)] rounded-xl shadow-xl w-full max-w-lg mx-4 max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2 px-6 py-4 border-b border-[var(--color-border)]">
              <Mail size={18} className="text-[var(--color-primary)]" />
              <h3 className="text-base font-semibold text-[var(--color-text)]">Email Invoice {emailingInvoice.invoice_number}</h3>
            </div>

            {emailLoading || !emailPrep ? (
              <div className="px-6 py-10 text-center text-sm text-[var(--color-text-secondary)]">Preparing email…</div>
            ) : !emailPrep.emailConfigured ? (
              <div className="px-6 py-8 text-center">
                <Mail size={32} className="mx-auto text-[var(--color-text-secondary)] mb-3 opacity-40" />
                <p className="text-sm text-[var(--color-text)] font-medium mb-1">Email isn't set up yet</p>
                <p className="text-sm text-[var(--color-text-secondary)] mb-5">
                  Connect your email account in <strong>Settings → Email</strong> to send invoices from your own address.
                </p>
                <div className="flex justify-center gap-2">
                  <button className="btn-secondary" onClick={() => setEmailingInvoice(null)}>Close</button>
                  <button className="btn-primary" onClick={() => navigate('/settings?section=email')}>Go to Settings</button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
                  {emailPrep.alreadyEmailedAt && (
                    <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                      <RefreshCw size={14} className="mt-0.5 flex-shrink-0" />
                      <span>
                        Already emailed on {new Date(emailPrep.alreadyEmailedAt).toLocaleDateString()}
                        {emailPrep.alreadyEmailedTo ? ` to ${emailPrep.alreadyEmailedTo}` : ''}. Sending again will resend it.
                      </span>
                    </div>
                  )}

                  <div>
                    <label className="label">To</label>
                    <input
                      type="email"
                      className="input w-full"
                      value={emailTo}
                      onChange={(e) => setEmailTo(e.target.value)}
                      placeholder="billing@agency.com"
                    />
                    {!emailTo.trim() && (
                      <p className="text-xs text-amber-600 mt-1">No billing email on file for this agency — enter one above.</p>
                    )}
                    {emailPrep.fromAddress && (
                      <p className="text-xs text-[var(--color-text-secondary)] mt-1">Sending from {emailPrep.fromAddress}</p>
                    )}
                  </div>

                  <div>
                    <label className="label">Cc <span className="text-xs text-[var(--color-text-secondary)] font-normal">(optional)</span></label>
                    <input
                      type="text"
                      className="input w-full"
                      value={emailCc}
                      onChange={(e) => setEmailCc(e.target.value)}
                      placeholder="ap@agency.com, coordinator@agency.com"
                    />
                  </div>

                  <div>
                    <label className="label">Subject</label>
                    <input className="input w-full" value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} />
                  </div>

                  <div>
                    <label className="label">Message</label>
                    <textarea
                      className="input w-full text-sm"
                      rows={6}
                      value={emailBody}
                      onChange={(e) => setEmailBody(e.target.value)}
                    />
                  </div>

                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--color-bg)] border border-[var(--color-border)] text-sm">
                    <FileText size={15} className="text-[var(--color-primary)] flex-shrink-0" />
                    <span className="text-[var(--color-text)] truncate">{emailPrep.filename}</span>
                    <span className="ml-auto text-xs text-[var(--color-text-secondary)] whitespace-nowrap">PDF attached</span>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-[var(--color-border)]">
                  <button className="btn-secondary" onClick={() => setEmailingInvoice(null)} disabled={emailSending}>Cancel</button>
                  <button
                    className="btn-primary gap-1.5"
                    onClick={handleSendInvoiceEmail}
                    disabled={emailSending || !/^\S+@\S+\.\S+$/.test(emailTo.trim())}
                  >
                    <Send size={14} />
                    {emailSending ? 'Sending…' : 'Send Invoice'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Fee Schedule Modal ── */}
      {showFeeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => { setShowFeeModal(false); setShowFeeForm(false); }} />
          <div className="relative bg-[var(--color-surface)] rounded-2xl shadow-2xl w-full max-w-2xl mx-4 overflow-hidden">
            <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b border-[var(--color-border)]">
              <div className="flex items-center gap-2">
                <DollarSign size={18} className="text-emerald-600" />
                <h3 className="text-base font-semibold text-[var(--color-text)]">Fee Schedule — {entity.name}</h3>
              </div>
              <button className="btn-primary btn-sm gap-1.5" onClick={() => setShowFeeForm(v => !v)}>
                <Plus size={14} /> Add Rate
              </button>
            </div>

            {showFeeForm && (
              <div className="px-6 py-4 border-b border-[var(--color-border)] bg-[var(--color-bg)]/50 space-y-3">
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="label">Service Type *</label>
                    <select className="select w-full" value={feeServiceType} onChange={(e) => setFeeServiceType(e.target.value)}>
                      <option value="">Select...</option>
                      <option value="eval">Evaluation</option>
                      <option value="treatment">Treatment</option>
                      <option value="reassessment">Reassessment</option>
                      <option value="discharge">Discharge</option>
                    </select>
                  </div>
                  <div>
                    <label className="label">CPT Code</label>
                    <input className="input w-full" value={feeCptCode} onChange={(e) => setFeeCptCode(e.target.value)} placeholder="e.g. 97110" />
                  </div>
                  <div>
                    <label className="label">Rate *</label>
                    <input className="input w-full" type="number" step="0.01" placeholder="130.00" value={feeRate} onChange={(e) => setFeeRate(e.target.value)} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="label">Description</label>
                    <input className="input w-full" value={feeDescription} onChange={(e) => setFeeDescription(e.target.value)} placeholder="Initial Evaluation" />
                  </div>
                  <div>
                    <label className="label">Unit</label>
                    <select className="select w-full" value={feeUnit} onChange={(e) => setFeeUnit(e.target.value)}>
                      <option value="per_visit">Per Visit</option>
                      <option value="per_hour">Per Hour</option>
                      <option value="per_unit">Per Unit</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button className="btn-secondary btn-sm" onClick={() => setShowFeeForm(false)}>Cancel</button>
                  <button className="btn-primary btn-sm" onClick={handleAddFeeEntry} disabled={!feeServiceType || !feeRate}>Add Rate</button>
                </div>
              </div>
            )}

            <div className="max-h-[50vh] overflow-y-auto">
              {feeSchedule.length === 0 ? (
                <div className="px-6 py-10 text-center">
                  <DollarSign size={28} className="mx-auto text-[var(--color-text-secondary)] mb-2 opacity-30" />
                  <p className="text-sm text-[var(--color-text-secondary)]">No rates yet. Add your first rate above.</p>
                </div>
              ) : (
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-[var(--color-border)]">
                      <th className="table-header">Service</th>
                      <th className="table-header">CPT</th>
                      <th className="table-header">Description</th>
                      <th className="table-header">Rate</th>
                      <th className="table-header">Unit</th>
                      <th className="table-header w-10" />
                    </tr>
                  </thead>
                  <tbody>
                    {feeSchedule.map((fee) => (
                      <tr key={fee.id} className="border-b border-[var(--color-border)] last:border-b-0 hover:bg-[var(--color-bg)]/50">
                        <td className="table-cell font-medium capitalize">{fee.service_type}</td>
                        <td className="table-cell font-mono text-sm text-[var(--color-text-secondary)]">{fee.cpt_code || '—'}</td>
                        <td className="table-cell text-[var(--color-text-secondary)]">{fee.description || '—'}</td>
                        <td className="table-cell font-semibold text-emerald-700">{formatCurrency(fee.default_rate)}</td>
                        <td className="table-cell text-[var(--color-text-secondary)] capitalize">{fee.unit.replace('_', ' ')}</td>
                        <td className="table-cell">
                          <button className="btn-ghost btn-sm text-red-400 hover:text-red-600" onClick={() => handleDeleteFeeEntry(fee.id)}>
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="px-6 py-3 border-t border-[var(--color-border)] flex justify-end">
              <button className="btn-secondary btn-sm" onClick={() => { setShowFeeModal(false); setShowFeeForm(false); }}>Done</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Documents Modal ── */}
      {showDocsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowDocsModal(false)} />
          <div className="relative bg-[var(--color-surface)] rounded-2xl shadow-2xl w-full max-w-xl mx-4 overflow-hidden">
            <div className="card-head modal-head flex items-center justify-between px-6 py-4 border-b border-[var(--color-border)]">
              <div className="flex items-center gap-2">
                <FolderOpen size={18} className="text-[var(--color-text-secondary)]" />
                <h3 className="text-base font-semibold text-[var(--color-text)]">Documents — {entity.name}</h3>
              </div>
              <div className="flex gap-2">
                <button className="btn-secondary btn-sm gap-1.5" onClick={() => handleUploadDocument('contract')}>
                  <Upload size={13} /> Contract
                </button>
                <button className="btn-secondary btn-sm gap-1.5" onClick={() => handleUploadDocument('w9')}>
                  <Upload size={13} /> W-9
                </button>
                <button className="btn-primary btn-sm gap-1.5" onClick={() => handleUploadDocument()}>
                  <Upload size={13} /> Upload
                </button>
              </div>
            </div>

            <div className="max-h-[50vh] overflow-y-auto p-4">
              {documents.length === 0 ? (
                <div className="py-10 text-center">
                  <FolderOpen size={28} className="mx-auto text-[var(--color-text-secondary)] mb-2 opacity-30" />
                  <p className="text-sm text-[var(--color-text-secondary)]">No documents yet. Upload contracts, W-9s, or credentialing docs.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {documents.map((doc) => (
                    <div key={doc.id} className="flex items-center justify-between p-3 rounded-lg border border-[var(--color-border)] hover:bg-[var(--color-bg)]/50">
                      <div className="flex items-center gap-3 min-w-0">
                        <FileText size={16} className="text-[var(--color-text-secondary)] flex-shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[var(--color-text)] truncate">{doc.original_name || doc.filename}</p>
                          <p className="text-xs text-[var(--color-text-secondary)] capitalize">{doc.category.replace('_', ' ')} · {new Date(doc.uploaded_at).toLocaleDateString()}</p>
                        </div>
                      </div>
                      <div className="flex gap-1 flex-shrink-0 ml-3">
                        <button className="btn-ghost btn-sm" onClick={() => handleOpenDocument(doc.id)}><Eye size={14} /></button>
                        <button className="btn-ghost btn-sm text-red-400 hover:text-red-600" onClick={() => handleDeleteDocument(doc.id)}><Trash2 size={14} /></button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="px-6 py-3 border-t border-[var(--color-border)] flex justify-end">
              <button className="btn-secondary btn-sm" onClick={() => setShowDocsModal(false)}>Done</button>
            </div>
          </div>
        </div>
      )}

      <EntityFormModal
        isOpen={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        onSave={() => { loadEntity(); }}
        entity={entity}
      />

      {/* BAA acknowledgement gate — shown when emailing clinical docs without a BAA on file. */}
      {baaPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setBaaPrompt(null)}>
          <div className="card w-full max-w-md p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-amber-100 text-amber-600 flex-shrink-0">
                <ShieldAlert size={20} />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[var(--color-text)] mb-1">No BAA on file for {entity?.name}</h3>
                <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
                  Emailing clinical documentation (notes and evaluations) to an agency requires a signed
                  Business Associate Agreement. If one is in place, mark it on file to continue — you can
                  also record the signed date from the agency's edit window.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary btn-sm" onClick={() => setBaaPrompt(null)}>Cancel</button>
              <button className="btn-primary btn-sm gap-1.5" onClick={confirmBaaOnFile}>
                <FileCheck size={14} />
                BAA is on file — continue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Email note/eval/packet to the agency contact — same PDFs as the download buttons. */}
      <EmailComposeModal
        isOpen={!!docEmailModal}
        onClose={() => setDocEmailModal(null)}
        heading={docEmailModal?.heading || 'Email to agency'}
        attachmentLabel={docEmailModal?.label}
        defaultTo={docEmailModal?.to || ''}
        defaultSubject={docEmailModal?.subject || ''}
        defaultBody={docEmailModal?.body || ''}
        onSend={handleSendDocEmail}
        onConfigureEmail={() => navigate('/settings?section=email')}
      />

      {/* Edit contractor patient modal — pencil icon in Unscheduled Patients launches this. */}
      <ContractorPatientEditModal
        patient={editingPatient}
        onClose={() => setEditingPatient(null)}
        onSaved={(updated) => {
          setContractorPatients(prev => prev.map(p => p.id === updated.id ? updated : p));
        }}
      />

      {/* Edit-appointment modal — opens when the user clicks a row in the appointments table. */}
      <AppointmentModal
        isOpen={editingAppt !== null}
        onClose={() => setEditingAppt(null)}
        appointment={editingAppt}
        onSave={async (data) => {
          if (!editingAppt) return;
          await window.api.appointments.update(editingAppt.id, data);
          // Refresh both the Appointments table and the Overview pipeline stats so
          // any rate / status / patient changes flow through immediately.
          await loadAppointments();
          await loadOverviewAppts().catch(() => {});
        }}
        onSaveBatch={async (items) => {
          // Used when the user opts an existing appointment into a recurring
          // series during edit — the modal updates the original via onSave and
          // then batch-creates the additional dates through this callback.
          await window.api.appointments.createBatch(items);
          await loadAppointments();
          await loadOverviewAppts().catch(() => {});
        }}
      />
    </div>
  );
};

export default EntityDetailPage;
