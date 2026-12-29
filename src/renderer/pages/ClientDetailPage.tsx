import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useLocalPreference } from '../hooks/useLocalPreference';
import {
  ArrowLeft,
  FileText,
  ClipboardList,
  Edit,
  Archive,
  Mail,
  Plus,
  CheckCircle,
  Clock,
  Target,
  XCircle,
  RefreshCw,
  Eye,
  Download,
  Upload,
  Trash2,
  FolderOpen,
  File,
  FileImage,
  FileType,
  DollarSign,
  CreditCard,
  Receipt,
  ExternalLink,
  Loader2,
  ChevronDown,
  ChevronRight,
  Shield,
  LogOut,
  Lock,
  Printer,
  Check,
  Inbox,
  MoreHorizontal,
  Link2,
  AlertTriangle,
  Undo2,
  Send,
} from 'lucide-react';
import type {
  Client,
  ClientStatus,
  ClientDocument,
  ClientDocumentCategory,
  ClientDiscount,
  ContractedEntity,
  Discipline,
  FeeScheduleEntry,
  Note,
  Evaluation,
  Goal,
  GoalStatus,
  GoalProgressEntry,
  Invoice,
  InvoiceItem,
  UnbilledSession,
  InvoiceStatus,
  Payment,
  PaymentMethod,
  Practice,
  Appointment,
  FaxTrackingEntry,
  ComplianceTracking,
} from '../../shared/types';
import { CLIENT_DOCUMENT_CATEGORY_LABELS } from '../../shared/types';
import ClientFormModal from '../components/ClientFormModal';
import GoalFormModal from '../components/GoalFormModal';
import GoalBuilderModal from '../components/GoalBuilderModal';
import ClientDiscountModal from '../components/ClientDiscountModal';
import ClientDiscountBadge from '../components/ClientDiscountBadge';
import CollapsedGoalCard from '../components/CollapsedGoalCard';
import ExpandedGoalCard from '../components/ExpandedGoalCard';
import { goalToCardData, generateGoalFingerprint, groupGoalCards } from '../../shared/goal-card-data';
import type { GoalCardFieldUpdate } from '../../shared/goal-card-data';
import { composeGoalText as sharedComposeGoalText } from '../../shared/compose-goal-text';
import { getPatternById, applyOverrides } from '../../shared/goal-patterns';
import type { GoalPattern } from '../../shared/goal-patterns';
import { DEFAULT_INSTRUMENTS } from '../../shared/goal-metrics';
import type { PatternOverride, MeasurementType } from '../../shared/types';
import ComplianceSection from '../components/ComplianceSection';
import CommunicationLogSection from '../components/CommunicationLogSection';
import SectionCard from '../components/SectionCard';
import ProFeatureGate from '../components/ProFeatureGate';
import ClaimReadinessDialog from '../components/ClaimReadinessDialog';
import CSVPaymentImportModal from '../components/CSVPaymentImportModal';
import InvoiceModal from '../components/InvoiceModal';
import MatchPaymentsModal from '../components/MatchPaymentsModal';
import GoodFaithEstimateModal from '../components/GoodFaithEstimateModal';
import SendDocumentsModal from '../components/SendDocumentsModal';
import IntakeFaxModal from '../components/IntakeFaxModal';
import TrialExpiredModal from '../components/TrialExpiredModal';
import FaxSendModal from '../components/FaxSendModal';
import ContextMenu, { type ContextMenuItem } from '../components/ContextMenu';
import StoryBar, { StatChip, type StatTone, type StoryStat } from '../components/StoryBar';
import CoverageSection, { COVERAGE_CHANGED, coverageChip } from '../components/CoverageSection';
import CertHeatmap from '../components/CertHeatmap';
import AppointmentModal from '../components/AppointmentModal';
import EmailComposeModal from '../components/EmailComposeModal';
import PaymentModal from '../components/PaymentModal';
import { useTrialGuard } from '../hooks/useTrialGuard';
import { useChartCompleteness } from '../hooks/useChartCompleteness';
import { useClaimReadiness, useClaimSigner } from '../hooks/useClaimReadiness';
import { openAppointmentDoc } from '../utils/appointmentDoc';
import { NOTE_LATE_DAYS } from '../utils/documentationData';
import { evalStartsCertPeriod } from '../../shared/recert';
import EvalFormPage from './EvalFormPage';
import DxCodeAlert from '../components/DxCodeAlert';
import CertPeriods from '../components/CertPeriods';
import ProgressOverTime from '../components/ProgressOverTime';
import { buildCertTimeline, doctorName, type CertSpan } from '../../shared/certPeriods';
import { evalSteps } from '../components/CertSteps';
import { recertStage } from '../components/RecertTrack';
import { PrivatePayTag } from '../components/WhoPaysField';
import { effectivePayer, hasInsuranceOnFile, isPrivatePayException } from '../../shared/billingOptions';
import BillingHome from '../components/billing/BillingHome';
import { useTier } from '../hooks/useTier';
import { openPdf, isPdfFile } from '../components/pdf/openPdf';
import { dropIntoChart, type FiledDrop } from '../utils/droppedFiles';
import IntakeAnswersModal from '../components/IntakeAnswersModal';
import type { IntakeAnswer } from '../../shared/documentSort';

// --- Badge helpers ---

const statusBadgeClass: Record<ClientStatus, string> = {
  active: 'badge-active',
  discharged: 'badge-discharged',
  hold: 'badge-hold',
};

const statusLabel: Record<ClientStatus, string> = {
  active: 'Active',
  discharged: 'Discharged',
  hold: 'On Hold',
};

const disciplineBadgeClass: Record<Discipline, string> = {
  PT: 'badge-pt',
  OT: 'badge-ot',
  ST: 'badge-st',
  MFT: 'badge-mft',
};

const goalStatusConfig: Record<GoalStatus, { className: string; icon: React.ElementType; label: string }> = {
  active: { className: 'bg-emerald-100 text-emerald-700', icon: Target, label: 'Active' },
  met: { className: 'bg-green-100 text-green-700', icon: CheckCircle, label: 'Met' },
  discontinued: { className: 'bg-gray-100 text-gray-600', icon: XCircle, label: 'Discontinued' },
  modified: { className: 'bg-amber-100 text-amber-700', icon: RefreshCw, label: 'Modified' },
};

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);

const DOCUMENT_CATEGORIES = [
  { value: 'all', label: 'All' },
  ...Object.entries(CLIENT_DOCUMENT_CATEGORY_LABELS).map(([value, label]) => ({ value, label })),
];

const categoryBadgeColors: Record<string, string> = {
  signed_poc: 'bg-emerald-100 text-emerald-700',
  recertification: 'bg-teal-100 text-teal-700',
  physician_order: 'bg-blue-100 text-blue-700',
  prior_authorization: 'bg-purple-100 text-purple-700',
  intake_form: 'bg-sky-100 text-sky-700',
  correspondence: 'bg-slate-100 text-slate-700',
  discharge_summary: 'bg-gray-100 text-gray-700',
  good_faith_estimate: 'bg-amber-100 text-amber-700',
  other: 'bg-slate-100 text-slate-700',
};

const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getFileIcon = (fileType: string) => {
  if (['png', 'jpg', 'jpeg', 'gif'].includes(fileType)) return FileImage;
  if (fileType === 'pdf') return FileType;
  return File;
};

// --- Helpers ---

const formatDate = (dateStr: string): string => {
  if (!dateStr) return '--';
  try {
    return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
};

/** "Oct 2 – Nov 6, 2026" (year shown once when shared); single date when start === end. */
const formatServiceSpan = (start?: string | null, end?: string | null): string => {
  if (!start) return '';
  if (!end || end === start) return formatDate(start);
  const s = new Date(start + 'T00:00:00');
  const e = new Date(end + 'T00:00:00');
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return `${start} – ${end}`;
  const sameYear = s.getFullYear() === e.getFullYear();
  const left = s.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  return `${left} – ${formatDate(end)}`;
};

/** Whole-years age from a DOB string (null if missing/unparseable). */
const ageFromDob = (dateStr?: string | null): number | null => {
  if (!dateStr) return null;
  try {
    const b = new Date(dateStr + 'T00:00:00');
    if (isNaN(b.getTime())) return null;
    const now = new Date();
    let age = now.getFullYear() - b.getFullYear();
    const m = now.getMonth() - b.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age--;
    return age >= 0 && age < 150 ? age : null;
  } catch {
    return null;
  }
};

/** True if a date is within the last `days` (or always, for 'all'). */
const withinRange = (dateStr: string, days: 'all' | number): boolean => {
  if (days === 'all' || !dateStr) return true;
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d.getTime())) return true;
  return Date.now() - d.getTime() <= (days as number) * 86_400_000;
};

const truncate = (str: string, max: number): string => {
  if (!str) return '';
  return str.length > max ? str.slice(0, max) + '...' : str;
};

const formatCategory = (category: string): string =>
  category.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());

// --- Main Component ---

const ClientDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { guardAction, showExpiredModal, dismissExpiredModal } = useTrialGuard();
  const clientId = Number(id);

  const [client, setClient] = useState<Client | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [goalHistories, setGoalHistories] = useState<Record<number, GoalProgressEntry[]>>({});
  const [documents, setDocuments] = useState<ClientDocument[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [docCategoryFilter, setDocCategoryFilter] = useState<string>('all');
  const [deletingDocId, setDeletingDocId] = useState<number | null>(null);
  const [deletingNoteId, setDeletingNoteId] = useState<number | null>(null);
  const [deletingEvalId, setDeletingEvalId] = useState<number | null>(null);

  // Collapsible sections
  // Discoverability progression: null = "follow the chart's state" (eval open until signed,
  // sending-progress closed until an eval is signed); true/false = user override.
  const [evalSectionOpen, setEvalSectionOpen] = useState<boolean | null>(null);
  // Recert popup: the re-eval form shown over the chart ({} = start a new one, evalId = finish a draft).
  const [recertPopup, setRecertPopup] = useState<{ evalId?: number; date?: string } | null>(null);
  const [recertRefresh, setRecertRefresh] = useState(0);
  const [goalsOpen, setGoalsOpen] = useState(false);
  // Documentation: one table of the notes still owed
  const [owedSort, setOwedSort] = useState<{ key: 'date' | 'status' | 'late'; dir: 1 | -1 }>({ key: 'late', dir: -1 });
  const [owedFilter, setOwedFilter] = useState<'all' | 'draft' | 'new'>('all');
  const [owedShowAll, setOwedShowAll] = useState(false);
  const [signedOpen, setSignedOpen] = useState(false);
  const [showAllGoals, setShowAllGoals] = useState(false);
  const [showActiveGoals, setShowActiveGoals] = useState(false);
  const [showInactiveGoals, setShowInactiveGoals] = useState(false);
  const [goalStatusMenuId, setGoalStatusMenuId] = useState<number | null>(null);
  const [expandedGoalIdx, setExpandedGoalIdx] = useState<number | null>(null); // all goals collapsed by default
  const [patternOverrides, setPatternOverrides] = useState<PatternOverride[]>([]);
  // Goals whose text the user hand-edited this session (chips keep working; text stops re-composing)
  const [manualTextGoalIds, setManualTextGoalIds] = useState<Set<number>>(new Set());
  // Debounced inline-goal-edit persistence
  const goalSaveTimers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const pendingGoalSaves = useRef<Record<number, Goal>>({});

  // Billing state
  const [generatingPaymentLink, setGeneratingPaymentLink] = useState<number | null>(null);
  const [checkingPaymentStatus, setCheckingPaymentStatus] = useState<number | null>(null);
  const [billingToast, setBillingToast] = useState<string | null>(null);
  const [dropProblem, setDropProblem] = useState('');
  const [dropNote, setDropNote] = useState('');
  // Filled-in intake forms just dropped whose answers are waiting to be checked, one at a time.
  const [intakeReviews, setIntakeReviews] = useState<FiledDrop[]>([]);
  // The chart on screen right now. A drop that finishes after you move to another chart must not touch it.
  const shownClientRef = useRef(clientId);
  shownClientRef.current = clientId;
  // What a drop left behind belongs to the chart it was dropped on.
  useEffect(() => { setIntakeReviews([]); setDropNote(''); setDropProblem(''); }, [clientId]);
  // Only ever the review of a file filed in this chart.
  const intakeReview = intakeReviews.find((r) => r.document.client_id === clientId) || null;
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<(Invoice & { items: any[] }) | null>(null);
  // Billing pipeline cards: which invoice is expanded to show its sessions + lazily loaded line items
  const [expandedInvoiceId, setExpandedInvoiceId] = useState<number | null>(null);
  const [invoiceItemsCache, setInvoiceItemsCache] = useState<Record<number, InvoiceItem[]>>({});
  // Invoices reloaded (edit, payment, new invoice) → drop cached line items; refetch the open card.
  useEffect(() => {
    setInvoiceItemsCache({});
    if (expandedInvoiceId) {
      window.api.invoices.get(expandedInvoiceId)
        .then((full) => setInvoiceItemsCache({ [expandedInvoiceId]: full.items || [] }))
        .catch(() => setExpandedInvoiceId(null));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoices]);
  const [newlyCreatedInvoice, setNewlyCreatedInvoice] = useState<Invoice | null>(null);
  const [feeSchedule, setFeeSchedule] = useState<FeeScheduleEntry[]>([]);
  const [entities, setEntities] = useState<ContractedEntity[]>([]);
  // BACKBURNER: drag-to-match disabled — Electron DnD unreliable
  // const [draggedPaymentId, setDraggedPaymentId] = useState<number | null>(null);
  // const [draggedInvoiceId, setDraggedInvoiceId] = useState<number | null>(null);
  // const [dropTargetInvoiceId, setDropTargetInvoiceId] = useState<number | null>(null);
  // const [dropTargetPaymentId, setDropTargetPaymentId] = useState<number | null>(null);
  const [discountsExpanded, setDiscountsExpanded] = useState(false);

  // Discount state
  const [clientDiscounts, setClientDiscounts] = useState<ClientDiscount[]>([]);
  const [activeDiscounts, setActiveDiscounts] = useState<ClientDiscount[]>([]);
  const [showDiscountModal, setShowDiscountModal] = useState(false);

  // Practice + CMS-1500 state
  const [practice, setPractice] = useState<Practice | null>(null);
  const [showReadinessDialog, setShowReadinessDialog] = useState(false);
  const [generatingCMS1500, setGeneratingCMS1500] = useState(false);
  const [showCsvImportForClient, setShowCsvImportForClient] = useState(false);
  const [showGfeModal, setShowGfeModal] = useState(false);
  // Account statement (charges + payments + balance for a date range)
  const [showStatementModal, setShowStatementModal] = useState(false);
  const [stmtStart, setStmtStart] = useState(() => { const d = new Date(); d.setMonth(d.getMonth() - 12); return d.toISOString().slice(0, 10); });
  const [stmtEnd, setStmtEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [stmtBusy, setStmtBusy] = useState(false);
  const handleGenerateStatement = async () => {
    if (!client) return;
    setStmtBusy(true);
    try {
      const res = await window.api.statement.generate({ clientId: client.id, startDate: stmtStart, endDate: stmtEnd });
      const saved = await window.api.statement.save(res);
      if (saved) { setShowStatementModal(false); setBillingToast('Statement saved'); }
    } catch (err: any) {
      setBillingToast(err?.message || 'Failed to generate statement');
    } finally {
      setStmtBusy(false);
    }
  };
  const [showSendDocs, setShowSendDocs] = useState(false);
  const [showIntakeFax, setShowIntakeFax] = useState(false);
  // Fax modal state
  const [showFaxModal, setShowFaxModal] = useState(false);
  const [faxDocumentId, setFaxDocumentId] = useState<number | undefined>(undefined);
  const [faxDocType, setFaxDocType] = useState<'eval' | 'note' | 'document' | undefined>(undefined);
  const [faxTracking, setFaxTracking] = useState<FaxTrackingEntry[]>([]);
  // Email-compose modal (note / eval / invoice → client)
  const [emailModal, setEmailModal] = useState<{ kind: 'note' | 'eval' | 'invoice'; id: number; to: string; cc?: string; subject: string; body: string; label: string } | null>(null);
  // Inline record-payment modal (Billing pipeline)
  const [recordPaymentInvoiceId, setRecordPaymentInvoiceId] = useState<number | null>(null);
  // Match unattached (e.g. CSV-imported) payments to invoices. recordInvoiceId = opened from a card's "Record".
  const [matchModal, setMatchModal] = useState<{ intro?: string; recordInvoiceId?: number } | null>(null);
  const [confirmRemovePaymentId, setConfirmRemovePaymentId] = useState<number | null>(null);
  const [confirmUninvoiceId, setConfirmUninvoiceId] = useState<number | null>(null);
  // Appointment modal — opened from the heatmap quick-add's "More options" (full form, recurring/eval/etc.)
  const [apptModalOpen, setApptModalOpen] = useState(false);
  const [apptDraft, setApptDraft] = useState<Partial<Appointment> | null>(null);
  // CMS-1500 preview removed — now saves directly via dialog

  // Context menu state for notes/evals (Phase C)
  const [noteContextMenu, setNoteContextMenu] = useState<{ x: number; y: number; note: Note } | null>(null);
  const [evalContextMenu, setEvalContextMenu] = useState<{ x: number; y: number; eval: Evaluation } | null>(null);

  // Drag-and-drop state for documents (Phase E)
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragCounterRef = useRef(0);

  // Document upload form state

  // Modals
  const [editModalOpen, setEditModalOpen] = useState(false);
  // The latest coverage check, in a few words, next to the insurance in the header.
  const [coverageStatus, setCoverageStatus] = useState<{ label: string; tone: StatTone } | null>(null);
  useEffect(() => {
    let live = true;
    const get = async () => {
      try {
        const [check, auths] = await Promise.all([window.api.eligibilityChecks.getLatest(clientId), window.api.authorizations.listByClient(clientId)]);
        if (live) setCoverageStatus(coverageChip(check, auths));
      } catch { if (live) setCoverageStatus(null); }
    };
    get();
    window.addEventListener(COVERAGE_CHANGED, get);
    return () => { live = false; window.removeEventListener(COVERAGE_CHANGED, get); };
  }, [clientId]);
  const [highlightSections, setHighlightSections] = useState<string[]>([]);
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [goalBuilderOpen, setGoalBuilderOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  // Header overflow (⋯) menu anchor — Discharge / Reactivate / Remove
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number } | null>(null);
  // Receding sticky header — true once the main content area is scrolled
  const [headerCondensed, setHeaderCondensed] = useState(false);
  // Compliance tracking — drives Treatment-plan cert stats + heatmap (Slice 6)
  const [compliance, setCompliance] = useState<ComplianceTracking | null>(null);
  // Billed note IDs (notes that appear on an invoice) — Documentation kanban "Billed" column
  const [billedNoteIds, setBilledNoteIds] = useState<Set<number>>(new Set());
  // Ready to invoice: every unbilled session (signed note / draft note / calendar-only), one list.
  const [readySessions, setReadySessions] = useState<UnbilledSession[]>([]);
  // Insurance claims on the chart (the Billing screen's insurance list, for this patient only).
  const { hasFeature } = useTier();
  const [claimQuery, setClaimQuery] = useState(() => new URLSearchParams());
  const claimGo = useCallback((changes: Record<string, string | null>) => {
    setClaimQuery((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(changes)) { if (v === null) next.delete(k); else next.set(k, v); }
      return next;
    });
  }, []);
  useEffect(() => {
    if (!clientId) return;
    window.api.billing.unbilledSessions(clientId).then((r) => setReadySessions(r.sessions || [])).catch(() => setReadySessions([]));
    // billedNoteIds is replaced on every loadData(), so this refreshes after any billing change.
  }, [clientId, billedNoteIds]);

  // Remove client (empty chart only)
  const [canRemoveClient, setCanRemoveClient] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);

  // Chart completeness — must be called before any early returns
  const chartCompleteness = useChartCompleteness(client);

  // CMS-1500 readiness
  const signedNotes = notes.filter(n => n.signed_at);
  // Notes for the insurance claim form: a private-pay visit is never put on it.
  // A visit already saved on a claim (Billing > Claim Preview) is not put on another one.
  const claimNotes = useMemo(
    () => signedNotes.filter(n => n.payer_type !== 'private' && !n.on_claim_form),
    [notes]
  );
  const claimSigner = useClaimSigner();
  const claimReadinessOptions = useMemo(() => ({ fees: feeSchedule, signer: claimSigner }), [feeSchedule, claimSigner]);
  const claimReadiness = useClaimReadiness(client, practice, claimNotes, claimReadinessOptions);

  const handleCompleteChart = () => {
    const sections = [...new Set(chartCompleteness.missing.map(m => m.section))];
    setHighlightSections(sections);
    setEditModalOpen(true);
  };

  const routeState = (location.state as { tab?: string; defaultTab?: 'clinical' | 'billing' | 'documents'; invoiceId?: number }) || {};

  // Tab state with context-aware selection
  type ClientTab = 'clinical' | 'billing' | 'documents';
  const [, setSavedTab] = useLocalPreference<ClientTab>('client-detail-tab', 'clinical');
  const [activeTab, setActiveTab] = useState<ClientTab>(
    routeState.defaultTab || (new URLSearchParams(location.search).get('tab') === 'billing' ? 'billing' : 'clinical')
  );
  const handleTabChange = (tab: ClientTab) => {
    setActiveTab(tab);
    setSavedTab(tab);
  };

  // Time-range filters for the accumulating columns (Signed / Paid)
  const [docRange, setDocRange] = useLocalPreference<'all' | '365' | '90' | '30'>('client-doc-range', 'all');
  const [billRange, setBillRange] = useLocalPreference<'all' | '365' | '90' | '30'>('client-bill-range', 'all');

  // Fax tracking: maps eval/note IDs to sent/received-back status
  const evalFaxMap = useMemo(() => {
    // Entries come newest first, so the first one seen for an eval is its latest fax.
    const map = new Map<number, { sent: boolean; receivedBack: boolean; count: number; lastSentAt: string | null; lastStatus: string | null }>();
    for (const entry of faxTracking) {
      if (entry.eval_id) {
        const existing = map.get(entry.eval_id);
        map.set(entry.eval_id, {
          sent: true,
          receivedBack: (existing?.receivedBack || false) || entry.has_received_back > 0,
          count: (existing?.count || 0) + 1,
          lastSentAt: existing ? existing.lastSentAt : entry.sent_at,
          lastStatus: existing ? existing.lastStatus : entry.status,
        });
      }
    }
    return map;
  }, [faxTracking]);

  const noteFaxMap = useMemo(() => {
    const map = new Map<number, { sent: boolean; receivedBack: boolean }>();
    for (const entry of faxTracking) {
      if (entry.note_id) {
        const existing = map.get(entry.note_id);
        map.set(entry.note_id, {
          sent: true,
          receivedBack: (existing?.receivedBack || false) || entry.has_received_back > 0,
        });
      }
    }
    return map;
  }, [faxTracking]);

  const loadData = useCallback(async (opts?: { background?: boolean }) => {
    if (!clientId) return;
    // A background reload keeps the chart (and any open popup) on screen instead of
    // swapping the whole page for the loading state.
    if (!opts?.background) setLoading(true);
    try {
      const [clientData, notesData, evalsData, goalsData, docsData, invoicesData, paymentsData, discountsData, activeDiscountsData, practiceData, feeScheduleData, entitiesData, appointmentsData, faxTrackingData, complianceData, billedIdsData] = await Promise.all([
        window.api.clients.get(clientId),
        window.api.notes.listByClient(clientId),
        window.api.evaluations.listByClient(clientId),
        window.api.goals.listByClient(clientId),
        window.api.documents.list({ clientId }),
        window.api.invoices.list({ clientId }),
        window.api.payments.list({ clientId }),
        window.api.clientDiscounts.listByClient(clientId).catch(() => []),
        window.api.clientDiscounts.getActive(clientId).catch(() => []),
        window.api.practice.get().catch(() => null),
        window.api.feeSchedule.list().catch(() => []),
        window.api.contractedEntities.list().catch(() => []),
        window.api.appointments.list({ clientId }).catch(() => []),
        window.api.fax.getOutboundByClient(clientId).catch(() => []),
        window.api.compliance.getByClient(clientId).catch(() => null),
        window.api.notes.getBilledIdsForClient(clientId).catch(() => []),
      ]);
      setClient(clientData);
      setPractice(practiceData);
      setNotes(notesData || []);
      setEvaluations(evalsData || []);
      setAppointments(appointmentsData || []);
      setFaxTracking(faxTrackingData || []);
      setCompliance(complianceData || null);
      setBilledNoteIds(new Set(billedIdsData || []));
      setGoals(goalsData || []);
      // Load progress histories for all goals
      if (goalsData?.length) {
        try {
          const goalIds = goalsData.map((g: Goal) => g.id);
          const histories = await window.api.goals.getProgressHistoryBatch(goalIds);
          setGoalHistories(histories);
        } catch { /* not critical */ }
      }
      // Load pattern overrides for goal card display
      window.api.patternOverrides.list().then(setPatternOverrides).catch(() => {});
      setDocuments(docsData || []);
      const safeInvoices = (invoicesData || []).map((inv: any) => ({
        ...inv,
        stripe_payment_link_id: inv.stripe_payment_link_id || '',
        stripe_payment_link_url: inv.stripe_payment_link_url || '',
        status: inv.status || 'draft',
        total_amount: typeof inv.total_amount === 'number' ? inv.total_amount : 0,
      }));
      setInvoices(safeInvoices);
      const safePayments = (paymentsData || []).map((pay: any) => ({
        ...pay,
        payment_method: pay.payment_method || 'other',
        amount: typeof pay.amount === 'number' ? pay.amount : 0,
      }));
      setPayments(safePayments);
      setClientDiscounts(discountsData || []);
      setActiveDiscounts(activeDiscountsData || []);
      setFeeSchedule(feeScheduleData || []);
      setEntities(entitiesData || []);
    } catch (err) {
      console.error('Failed to load client data:', err);
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // A received fax was filed to this chart from the app-wide "Fax received" pop-up.
  useEffect(() => {
    const handler = (e: Event) => {
      if ((e as CustomEvent<{ clientId: number }>).detail?.clientId !== clientId) return;
      setRecertRefresh((n) => n + 1);
      loadData({ background: true });
    };
    window.addEventListener('pocketchart:fax-filed', handler);
    return () => window.removeEventListener('pocketchart:fax-filed', handler);
  }, [clientId, loadData]);

  const closeRecertPopup = () => {
    setRecertPopup(null);
    setRecertRefresh((n) => n + 1);
    loadData({ background: true });
  };

  // Heatmap quick-add → "More options": create (or batch-create, for recurring) via
  // the full AppointmentModal. The draft never carries an id, so these always create.
  const handleSaveAppt = async (data: Partial<Appointment>) => {
    await window.api.appointments.create(data);
    await loadData();
  };
  const handleSaveApptBatch = async (items: Partial<Appointment>[]) => {
    await window.api.appointments.createBatch(items);
    await loadData();
  };

  // Receding sticky header: condense once the <main> content area scrolls.
  useEffect(() => {
    const onScroll = (e: Event) => {
      const t = e.target;
      if (!(t instanceof HTMLElement) || t.tagName !== 'MAIN') return;
      setHeaderCondensed(t.scrollTop > 16);
    };
    document.addEventListener('scroll', onScroll, true);
    return () => document.removeEventListener('scroll', onScroll, true);
  }, []);

  // Check if this client can be removed (empty chart only)
  useEffect(() => {
    if (!clientId) return;
    window.api.clients.canRemove(clientId).then((result) => {
      setCanRemoveClient(result.canRemove);
    }).catch(() => setCanRemoveClient(false));
  }, [clientId, notes, evaluations, appointments, goals]);

  const handleRemoveClient = async () => {
    if (!clientId) return;
    setRemoving(true);
    try {
      await window.api.clients.remove(clientId);
      navigate('/clients');
    } catch (err) {
      console.error('Failed to remove client:', err);
    } finally {
      setRemoving(false);
      setConfirmRemove(false);
    }
  };

  // Listen for background payment status updates
  useEffect(() => {
    const handler = () => loadData();
    window.addEventListener('pocketchart:payments-received', handler);
    return () => window.removeEventListener('pocketchart:payments-received', handler);
  }, [loadData]);

  useEffect(() => {
    if (billingToast) {
      const timer = setTimeout(() => setBillingToast(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [billingToast]);

  useEffect(() => {
    if (!dropNote) return;
    const timer = setTimeout(() => setDropNote(''), 9000);
    return () => clearTimeout(timer);
  }, [dropNote]);

  // Close goal status menu on outside click
  useEffect(() => {
    if (!goalStatusMenuId) return;
    const handleClick = () => setGoalStatusMenuId(null);
    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, [goalStatusMenuId]);

  // --- Handlers ---

  const handleReactivate = async () => {
    if (!client) return;
    try {
      const updated = await window.api.clients.update(client.id, { ...client, status: 'active' as ClientStatus });
      setClient(updated);
    } catch (err) {
      console.error('Failed to reactivate client:', err);
    }
  };

  const handleClientSaved = (updated: Client) => setClient(updated);

  const handleGoalSaved = () => {
    window.api.goals.listByClient(clientId).then(setGoals).catch(console.error);
  };

  const openEditGoal = (goal: Goal) => {
    setEditingGoal(goal);
    setGoalModalOpen(true);
  };

  const openAddGoal = () => {
    setGoalBuilderOpen(true);
  };

  // ── Inline goal editing (chips + manual text, mirrors the eval form) ──

  /** Compose goal text from the goal's pattern + components. Falls back to stored text. */
  const composeGoalFromRecord = useCallback((goal: Goal): string => {
    if (!goal.pattern_id || goal.pattern_id === 'custom_freeform' || !client) return goal.goal_text || '';
    let pattern = getPatternById(goal.pattern_id);
    if (!pattern) return goal.goal_text || '';
    if (patternOverrides.length > 0) pattern = applyOverrides(pattern, patternOverrides);
    let components: Record<string, any> = {};
    try { components = goal.components_json ? JSON.parse(goal.components_json) : {}; } catch { /* empty */ }
    return sharedComposeGoalText({
      pattern,
      discipline: client.discipline,
      components,
      measurement_type: goal.measurement_type || 'percentage',
      baseline_value: goal.baseline_value || `${goal.baseline ?? 0}`,
      target_value: goal.target_value || `${goal.target ?? 80}`,
      instrument: goal.instrument || '',
    });
  }, [client, patternOverrides]);

  /** A pattern goal whose stored text no longer matches its composed text was hand-edited. */
  const hasManualText = useCallback((goal: Goal): boolean => {
    if (!goal.pattern_id || goal.pattern_id === 'custom_freeform') return false;
    if (manualTextGoalIds.has(goal.id)) return true;
    if (!goal.goal_text?.trim()) return false;
    return goal.goal_text !== composeGoalFromRecord(goal);
  }, [manualTextGoalIds, composeGoalFromRecord]);

  const persistGoalDebounced = useCallback((goal: Goal) => {
    pendingGoalSaves.current[goal.id] = goal;
    if (goalSaveTimers.current[goal.id]) clearTimeout(goalSaveTimers.current[goal.id]);
    goalSaveTimers.current[goal.id] = setTimeout(() => {
      const g = pendingGoalSaves.current[goal.id];
      delete pendingGoalSaves.current[goal.id];
      delete goalSaveTimers.current[goal.id];
      if (g) window.api.goals.update(g.id, g).catch((err) => console.error('Failed to save goal edit:', err));
    }, 500);
  }, []);

  // Flush pending inline-goal saves when leaving the page
  useEffect(() => () => {
    Object.values(goalSaveTimers.current).forEach(clearTimeout);
    Object.values(pendingGoalSaves.current).forEach((g) => {
      window.api.goals.update(g.id, g).catch(() => {});
    });
  }, []);

  const applyGoalUpdate = useCallback((updated: Goal) => {
    setGoals((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
    persistGoalDebounced(updated);
  }, [persistGoalDebounced]);

  const handleGoalCardFieldChange = useCallback((goal: Goal, field: GoalCardFieldUpdate) => {
    const updated: Goal = { ...goal };
    if (field.goal_type !== undefined) updated.goal_type = field.goal_type;
    if (field.category !== undefined) updated.category = field.category;
    if (field.target_date !== undefined) updated.target_date = field.target_date;
    if (field.measurement_type !== undefined) updated.measurement_type = field.measurement_type;
    if (field.baseline !== undefined) updated.baseline = field.baseline;
    if (field.baseline_value !== undefined) updated.baseline_value = field.baseline_value;
    if (field.target !== undefined) updated.target = field.target;
    if (field.target_value !== undefined) updated.target_value = field.target_value;
    if (field.instrument !== undefined) updated.instrument = field.instrument;
    if (field.pattern_id !== undefined) updated.pattern_id = field.pattern_id || '';
    if (field.components !== undefined) updated.components_json = field.components ? JSON.stringify(field.components) : '';
    if (field.goal_text !== undefined) updated.goal_text = field.goal_text;

    const editedText = field.goal_text !== undefined;
    if (field.goal_text_manual === false) {
      // "use pattern" — recompose and drop the manual flag
      setManualTextGoalIds((prev) => { const n = new Set(prev); n.delete(goal.id); return n; });
      updated.goal_text = composeGoalFromRecord(updated);
    } else if (editedText || field.goal_text_manual === true) {
      // hand-edited — keep text exactly as typed from here on
      setManualTextGoalIds((prev) => new Set(prev).add(goal.id));
    } else if (!hasManualText(goal)) {
      const composed = composeGoalFromRecord(updated);
      if (composed) updated.goal_text = composed;
    }
    applyGoalUpdate(updated);
  }, [applyGoalUpdate, composeGoalFromRecord, hasManualText]);

  const handleGoalCardComponentChange = useCallback((goal: Goal, key: string, value: any) => {
    let components: Record<string, any> = {};
    try { components = goal.components_json ? JSON.parse(goal.components_json) : {}; } catch { /* empty */ }
    const updated: Goal = { ...goal, components_json: JSON.stringify({ ...components, [key]: value }) };
    // Chip clicks recompose the narrative unless the user's manual text wins
    if (!hasManualText(goal)) {
      const composed = composeGoalFromRecord(updated);
      if (composed) updated.goal_text = composed;
    }
    applyGoalUpdate(updated);
  }, [applyGoalUpdate, composeGoalFromRecord, hasManualText]);

  const handleGoalCardPatternSelect = useCallback((goal: Goal, pattern: GoalPattern) => {
    const defaultComponents: Record<string, any> = {};
    for (const comp of pattern.components) {
      if (comp.defaultValue !== undefined) defaultComponents[comp.key] = comp.defaultValue;
    }
    const mt = (pattern.measurement_type || 'percentage') as MeasurementType;
    const inst = pattern.instrument || (mt === 'standardized_score' ? (DEFAULT_INSTRUMENTS[pattern.category] || '') : '');
    const updated: Goal = {
      ...goal,
      pattern_id: pattern.id,
      components_json: JSON.stringify(defaultComponents),
      category: pattern.category,
      measurement_type: mt,
      instrument: inst,
    };
    // picking a pattern resets to a freshly composed goal
    setManualTextGoalIds((prev) => { const n = new Set(prev); n.delete(goal.id); return n; });
    updated.goal_text = composeGoalFromRecord(updated) || updated.goal_text;
    applyGoalUpdate(updated);
  }, [applyGoalUpdate, composeGoalFromRecord]);

  const handleGoalCardPatternClear = useCallback((goal: Goal) => {
    applyGoalUpdate({ ...goal, pattern_id: '', components_json: '' });
  }, [applyGoalUpdate]);

  const handleExportPdf = async () => {
    if (!client) return;
    try {
      setExportingPdf(true);
      const base64Pdf = await window.api.backup.exportClientPdf({ clientId });
      const defaultFilename = `${client.last_name}_${client.first_name}_chart.pdf`;
      await window.api.backup.savePdf({ base64Pdf, defaultFilename });
    } catch (err) {
      console.error('Failed to export chart PDF:', err);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleUploadDocument = async (uploadOpts?: {
    category?: string;
    certification_period_start?: string;
    certification_period_end?: string;
    received_date?: string;
    sent_date?: string;
    physician_name?: string;
  }) => {
    try {
      const result = await window.api.documents.upload({
        clientId,
        category: uploadOpts?.category,
        certification_period_start: uploadOpts?.certification_period_start,
        certification_period_end: uploadOpts?.certification_period_end,
        received_date: uploadOpts?.received_date,
        sent_date: uploadOpts?.sent_date,
        physician_name: uploadOpts?.physician_name,
      });
      if (result) {
        const docsData = await window.api.documents.list({ clientId });
        setDocuments(docsData);
      }
    } catch (err) {
      console.error('Failed to upload document:', err);
    }
  };

  // Change what kind of document a file is filed as (for example, a letter that was filed as a
  // signed plan of care by mistake). Only the kind changes; nothing else on the record is touched.
  const handleChangeDocumentKind = async (documentId: number, category: ClientDocumentCategory) => {
    try {
      await window.api.documents.updateMeta({ documentId, category });
      const docsData = await window.api.documents.list({ clientId });
      setDocuments(docsData);
    } catch (err) {
      console.error('Failed to change document kind:', err);
    }
  };

  const handleOpenDocument = async (documentId: number) => {
    const doc = documents.find((d) => d.id === documentId);
    if (doc && (isPdfFile(doc.file_type) || isPdfFile(doc.original_name))) {
      openPdf({
        ref: { kind: 'client', id: documentId },
        onSaved: () => { window.api.documents.list({ clientId }).then(setDocuments).catch(() => {}); },
      });
      return;
    }
    try {
      await window.api.documents.open({ documentId });
    } catch (err) {
      console.error('Failed to open document:', err);
    }
  };

  const handleDeleteDocument = async (documentId: number) => {
    if (deletingDocId === documentId) {
      try {
        await window.api.documents.delete({ documentId });
        const docsData = await window.api.documents.list({ clientId });
        setDocuments(docsData);
      } catch (err) {
        console.error('Failed to delete document:', err);
      } finally {
        setDeletingDocId(null);
      }
    } else {
      setDeletingDocId(documentId);
      setTimeout(() => setDeletingDocId((prev) => (prev === documentId ? null : prev)), 3000);
    }
  };

  const handleDeleteNote = async (noteId: number) => {
    if (deletingNoteId === noteId) {
      try {
        await window.api.notes.delete(noteId);
        setNotes((prev) => prev.filter((n) => n.id !== noteId));
      } catch (err) {
        console.error('Failed to delete note:', err);
      } finally {
        setDeletingNoteId(null);
      }
    } else {
      setDeletingNoteId(noteId);
      setTimeout(() => setDeletingNoteId((prev) => (prev === noteId ? null : prev)), 3000);
    }
  };

  const handleDeleteEval = async (evalId: number) => {
    if (deletingEvalId === evalId) {
      try {
        await window.api.evaluations.delete(evalId);
        setEvaluations((prev) => prev.filter((e) => e.id !== evalId));
      } catch (err) {
        console.error('Failed to delete evaluation:', err);
      } finally {
        setDeletingEvalId(null);
      }
    } else {
      setDeletingEvalId(evalId);
      setTimeout(() => setDeletingEvalId((prev) => (prev === evalId ? null : prev)), 3000);
    }
  };

  // --- Context menu builders (Phase C) ---

  const getNoteContextMenuItems = (note: Note): ContextMenuItem[] => {
    if (note.signed_at) {
      return [
        { label: 'View Note', icon: <Eye size={14} />, onClick: () => navigate(`/clients/${clientId}/note/${note.id}`) },
        { label: 'Generate Superbill', icon: <Receipt size={14} />, onClick: () => navigate(`/clients/${clientId}/superbill`, { state: { preselectedNoteIds: [note.id] } }) },
        { label: 'Fax to Physician', icon: <Printer size={14} />, onClick: () => { setFaxDocumentId(note.id); setFaxDocType('note'); setShowFaxModal(true); } },
        { label: 'Amend', icon: <Edit size={14} />, onClick: () => navigate(`/clients/${clientId}/note/${note.id}`, { state: { amend: true } }), dividerBefore: true },
      ];
    }
    return [
      { label: 'Edit', icon: <Edit size={14} />, onClick: () => navigate(`/clients/${clientId}/note/${note.id}`) },
      { label: 'Delete', icon: <Trash2 size={14} />, className: 'text-red-600', onClick: () => handleDeleteNote(note.id) },
    ];
  };

  const getEvalContextMenuItems = (evalItem: Evaluation): ContextMenuItem[] => {
    if (evalItem.signed_at) {
      return [
        { label: 'View Eval', icon: <Eye size={14} />, onClick: () => navigate(`/clients/${clientId}/eval/${evalItem.id}`) },
        { label: 'Fax to Physician', icon: <Printer size={14} />, onClick: () => { setFaxDocumentId(evalItem.id); setFaxDocType('eval'); setShowFaxModal(true); } },
      ];
    }
    return [
      { label: 'Edit', icon: <Edit size={14} />, onClick: () => navigate(`/clients/${clientId}/eval/${evalItem.id}`) },
      { label: 'Delete', icon: <Trash2 size={14} />, className: 'text-red-600', onClick: () => handleDeleteEval(evalItem.id) },
    ];
  };

  // --- Drag-and-drop: a file dropped anywhere on the chart is filed for this client ---

  // Only files from outside the app count; dragging things around inside PocketChart is left alone.
  const isFileDrag = (e: React.DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');

  const handleDocDragEnter = (e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    if (dragCounterRef.current === 1) setIsDraggingFile(true);
  };

  const handleDocDragLeave = (e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setIsDraggingFile(false);
  };

  const handleDocDragOver = (e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDocDrop = async (e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    setIsDraggingFile(false);
    dragCounterRef.current = 0;

    const files = e.dataTransfer.files;
    if (!files || files.length === 0) return;

    const droppedOn = clientId;
    const { filed, problem } = await dropIntoChart(files, droppedOn);
    // Moved to another chart while it was filing: the files are in the first chart, and nothing here changes.
    if (shownClientRef.current !== droppedOn) return;
    setDropProblem(problem);

    try {
      const docsData = await window.api.documents.list({ clientId: droppedOn });
      if (shownClientRef.current !== droppedOn) return;
      setDocuments(docsData);
    } catch {}
    if (filed.length === 0) return;

    // A list filtered to another kind would hide what was just added.
    setDocCategoryFilter((current) => (current === 'all' || filed.every((f) => f.document.category === current) ? current : 'all'));

    const kind = (f: FiledDrop) => (CLIENT_DOCUMENT_CATEGORY_LABELS as any)[f.document.category] || f.document.category;
    if (filed.length === 1) {
      setDropNote(filed[0].sortedFrom === 'none'
        ? `Added ${filed[0].name} under Other. PocketChart couldn't tell what kind it is; you can change that on its row in Documents.`
        : `Filed ${filed[0].name} under ${kind(filed[0])}.`);
    } else {
      const counts = new Map<string, number>();
      filed.forEach((f) => counts.set(kind(f), (counts.get(kind(f)) || 0) + 1));
      setDropNote(`Added ${filed.length} files: ${[...counts].map(([label, n]) => `${n} ${label}`).join(', ')}.`);
    }

    const toCheck = filed.filter((f) => f.answers.length > 0 && f.document.client_id === droppedOn);
    if (toCheck.length > 0) setIntakeReviews((prev) => [...prev, ...toCheck]);
  };

  /** Save the ticked intake answers to the chart, then move on to the next form waiting (if any). */
  const handleSaveIntakeAnswers = async (picked: IntakeAnswer[]) => {
    const review = intakeReview;
    // The answers go to the patient whose form it is, and only while that chart is the one open.
    if (!client || !review || review.document.client_id !== client.id || client.id !== clientId) {
      setIntakeReviews([]);
      setDropProblem('Those answers were not saved: the intake form belongs to a different chart. Drop the form on the right chart to try again.');
      return;
    }
    const forClient = client.id;
    const changes: Record<string, string | null> = {};
    for (const a of picked) changes[a.column] = a.value;
    // A new payer or physician name must not keep the old one's ID numbers.
    if ('insurance_payer' in changes) changes.insurance_payer_id = '';
    if ('referring_physician' in changes) { changes.referring_npi = ''; changes.referring_fax = ''; changes.referring_physician_id = null; }
    const latest = await window.api.clients.get(forClient).catch(() => client);
    if (latest && latest.id !== forClient) return;
    const updated = await window.api.clients.update(forClient, { ...(latest || client), ...changes } as Client);
    // Moved to another chart while it saved: the save went to the right patient; leave this screen alone.
    if (shownClientRef.current !== forClient) return;
    setClient(updated);
    setDropNote(`Saved ${picked.length} ${picked.length === 1 ? 'answer' : 'answers'} from the intake form to the chart.`);
    setIntakeReviews((prev) => prev.filter((r) => r !== review));
  };

  // --- Billing Handlers ---

  // BACKBURNER: drag-to-match disabled — Electron DnD unreliable
  // const handleMatchPaymentToInvoice = async (paymentId: number, invoiceId: number) => { ... };
  // const handleUnmatchPayment = async (paymentId: number) => { ... };

  const handleCheckPaymentStatus = async (invoiceId: number) => {
    setCheckingPaymentStatus(invoiceId);
    try {
      const result = await window.api.stripe.checkPaymentStatus(invoiceId);
      if (result.status === 'paid') {
        setBillingToast('Payment received! Invoice marked as paid.');
        const [invoicesData, paymentsData] = await Promise.all([
          window.api.invoices.list({ clientId }),
          window.api.payments.list({ clientId }),
        ]);
        setInvoices(invoicesData);
        setPayments(paymentsData);
      } else if (result.status === 'pending') {
        setBillingToast('Payment not yet received. Client may still be completing payment.');
      } else if (result.status === 'no_payment_link') {
        setBillingToast('No payment link exists for this invoice.');
      }
    } catch (err: any) {
      console.error('Failed to check payment status:', err);
      setBillingToast(err.message || 'Failed to check payment status');
    } finally {
      setCheckingPaymentStatus(null);
    }
  };

  const handleCopyPaymentLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setBillingToast('Payment link copied to clipboard');
    } catch (err) {
      console.error('Failed to copy link:', err);
    }
  };

  const handleGenerateAndCopyPaymentLink = async (invoiceId: number) => {
    setGeneratingPaymentLink(invoiceId);
    try {
      const result = await window.api.stripe.createPaymentLink(invoiceId);
      if (result.url) {
        await navigator.clipboard.writeText(result.url);
        setBillingToast(result.existing
          ? 'Payment link copied to clipboard'
          : 'Payment link created and copied to clipboard');
        const invoicesData = await window.api.invoices.list({ clientId });
        setInvoices(invoicesData);
      }
    } catch (err: any) {
      console.error('Failed to create payment link:', err);
      setBillingToast(err.message || 'Failed to create payment link');
    } finally {
      setGeneratingPaymentLink(null);
    }
  };

  // --- CMS-1500 Handlers ---

  const handleGenerateCMS1500 = async () => {
    if (!client || claimNotes.length === 0) return;
    setGeneratingCMS1500(true);
    setShowReadinessDialog(false);
    try {
      const noteIds = claimNotes.map(n => n.id);
      const result = await window.api.cms1500.generate({ clientId: client.id, noteIds });
      openPdf({ base64: result.base64Pdf, name: result.filename || 'CMS-1500.pdf' });
      setBillingToast('Claim form opened for preview');
    } catch (err: any) {
      console.error('Failed to generate claim form:', err);
      setBillingToast(err.message || 'Failed to generate claim form');
    } finally {
      setGeneratingCMS1500(false);
    }
  };

  // --- Note PDF download handlers ---

  const handleDownloadNotePdf = async (noteId: number) => {
    try {
      const { base64Pdf, filename } = await window.api.notes.generatePdf(noteId);
      await window.api.notes.savePdf({ base64Pdf, filename });
    } catch (err: any) {
      console.error('Failed to download note PDF:', err);
    }
  };

  const handleDownloadNotesPacket = async () => {
    if (signedNotes.length === 0) return;
    try {
      const noteIds = signedNotes.map(n => n.id);
      const { base64Pdf, filename } = await window.api.notes.generateBulkPdf(noteIds);
      await window.api.notes.savePdf({ base64Pdf, filename });
    } catch (err: any) {
      console.error('Failed to download notes packet:', err);
    }
  };

  // --- Email-to-client handlers (note / eval / invoice) ---

  const openNoteEmail = (note: Note) => {
    if (!client) return;
    const d = formatDate(note.date_of_service);
    setEmailModal({
      kind: 'note', id: note.id,
      to: client.email || '',
      subject: `SOAP note — ${client.first_name} ${client.last_name} (${d})`,
      body: `Hi,\n\nPlease find attached the SOAP note dated ${d}.\n\nBest regards,\n${practice?.name || ''}`.trimEnd(),
      label: `SOAP note — ${d}.pdf`,
    });
  };

  const openEvalEmail = (evalItem: Evaluation) => {
    if (!client) return;
    const d = formatDate(evalItem.eval_date);
    setEmailModal({
      kind: 'eval', id: evalItem.id,
      to: client.email || '',
      subject: `Evaluation — ${client.first_name} ${client.last_name} (${d})`,
      body: `Hi,\n\nPlease find attached the evaluation dated ${d}.\n\nBest regards,\n${practice?.name || ''}`.trimEnd(),
      label: `Evaluation — ${d}.pdf`,
    });
  };

  const openInvoiceEmail = async (invoiceId: number) => {
    try {
      const prep = await window.api.invoices.prepareEmail(invoiceId);
      setEmailModal({
        kind: 'invoice', id: invoiceId,
        to: prep.to || client?.email || '',
        cc: (prep as any).cc || '',
        subject: prep.subject || '',
        body: prep.bodyText || '',
        label: prep.filename || 'Invoice.pdf',
      });
    } catch (err) {
      console.error('Failed to prepare invoice email:', err);
      setBillingToast('Could not prepare invoice email');
    }
  };

  const handleSendEmail = async (to: string, subject: string, body: string, cc?: string) => {
    if (!emailModal) return;
    if (emailModal.kind === 'invoice') {
      await window.api.invoices.email({ invoiceId: emailModal.id, to, cc, subject, bodyText: body });
      const invoicesData = await window.api.invoices.list({ clientId });
      setInvoices(invoicesData);
    } else {
      const gen = emailModal.kind === 'note'
        ? await window.api.notes.generatePdf(emailModal.id)
        : await window.api.evaluations.generatePdf(emailModal.id);
      await window.api.email.send({
        to, subject, bodyText: body,
        attachments: [{ fileName: gen.filename, contentBase64: gen.base64Pdf, contentType: 'application/pdf' }],
        clientId,
      });
    }
    setBillingToast(`Emailed to ${to}`);
  };

  // --- Loading / Not Found ---

  if (loading) {
    return (
      <div className="p-6">
        <div className="card p-12 text-center text-[var(--color-text-secondary)]">Loading client...</div>
      </div>
    );
  }

  if (!client) {
    return (
      <div className="p-6">
        <div className="card p-12 text-center">
          <h3 className="text-lg font-semibold text-[var(--color-text)] mb-2">Client not found</h3>
          <button className="btn-secondary gap-2 mt-4" onClick={() => navigate('/clients')}>
            <ArrowLeft size={16} />
            Back to Clients
          </button>
        </div>
      </div>
    );
  }

  // --- Computed values ---

  // Payments attached to each invoice (refunds included as negatives).
  const paidByInvoice = new Map<number, number>();
  for (const p of payments) if (p.invoice_id) paidByInvoice.set(p.invoice_id, (paidByInvoice.get(p.invoice_id) || 0) + p.amount);
  /** What's still owed on an invoice — total minus what's been paid toward it. */
  const dueOn = (inv: Invoice) => Math.max(0, Math.round((inv.total_amount - (paidByInvoice.get(inv.id) || 0)) * 100) / 100);
  // Balance = amount still owed, so a partly-paid invoice counts only its unpaid part.
  const balanceDue = invoices
    .filter((i) => i.status !== 'paid' && i.status !== 'void')
    .reduce((sum, i) => sum + dueOn(i), 0);
  const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
  const unsignedNotes = notes.filter((n) => !n.signed_at);

  // Visits with nothing written: past, not cancelled, and no note or evaluation for them.
  // A visit is covered by the note or evaluation linked to it, or failing that by one
  // dated the same day (an evaluation documents its own visit, SOAP section included).
  // Each document covers one visit only, so two visits in a day still need two documents.
  const today = new Date();
  const noteIdSet = new Set(notes.map(n => n.id));
  const evalIdSet = new Set(evaluations.map(e => e.id));
  const linkedNote = (a: Appointment) => Boolean(a.note_id && noteIdSet.has(a.note_id));
  const linkedEval = (a: Appointment) => Boolean(a.evaluation_id && evalIdSet.has(a.evaluation_id));
  const usedNotes = new Set<number>(appointments.filter(linkedNote).map(a => a.note_id as number));
  const usedEvals = new Set<number>(appointments.filter(linkedEval).map(a => a.evaluation_id as number));
  const missingNoteAppts = [...appointments]
    .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) || (a.scheduled_time || '').localeCompare(b.scheduled_time || ''))
    .filter(appt => {
      if (appt.status === 'cancelled' || appt.status === 'tentative') return false;
      if (new Date(appt.scheduled_date + 'T00:00:00') > today) return false;
      if (linkedNote(appt) || linkedEval(appt)) return false;
      const sameDayNote = notes.find(n => n.date_of_service === appt.scheduled_date && !usedNotes.has(n.id));
      if (sameDayNote) { usedNotes.add(sameDayNote.id); return false; }
      const sameDayEval = evaluations.find(e => e.eval_date === appt.scheduled_date && !usedEvals.has(e.id));
      if (sameDayEval) { usedEvals.add(sameDayEval.id); return false; }
      return true;
    });

  // Goal partitions: established (part of signed docs) vs pending (informal)
  const isEstablishedGoal = (g: Goal) => g.source_document_id != null;
  const establishedActive = goals.filter(g => g.status === 'active' && isEstablishedGoal(g));
  const pendingActive = goals.filter(g => g.status === 'active' && !isEstablishedGoal(g));
  const establishedInactive = goals.filter(g => g.status !== 'active' && isEstablishedGoal(g));
  const pendingInactive = goals.filter(g => g.status !== 'active' && !isEstablishedGoal(g));
  const inactiveGoals = [...establishedInactive, ...pendingInactive];

  // Build card data for active goals (established first, then pending)
  const allActiveGoals = [...establishedActive, ...pendingActive];
  const activeGoalCards = allActiveGoals.map((goal, idx) => {
    const card = goalToCardData(goal, idx, goalHistories[goal.id] || [], patternOverrides);
    // Manual text + chips coexist: flag pattern goals whose text was hand-edited so the
    // card shows the textarea and chip clicks stop re-composing over the user's words.
    if (card.resolvedPattern) card.goal_text_manual = hasManualText(goal);
    return card;
  });

  // Completeness checks — used by collapsible section badges
  const demographicsComplete = Boolean(client.dob && client.phone && client.gender && client.address);
  const insuranceComplete = Boolean(client.insurance_payer && client.insurance_member_id);
  const diagnosisComplete = Boolean(client.primary_dx_code);
  const referringComplete = Boolean(client.referring_physician);
  const claimInfoComplete = Boolean(client.onset_date && client.patient_signature_source);

  // Banner identity + "Finish setup" chips (only the incomplete ones surface)
  const clientAge = ageFromDob(client.dob);
  const hasSignedEval = evaluations.some((e) => e.signed_at);
  // Progression defaults: eval section is front-and-center until an eval is signed,
  // then it collapses quiet; the sending-progress stepper is the opposite.
  const evalOpen = evalSectionOpen ?? !hasSignedEval;
  const setupChips = ([
    { label: 'Demographics', complete: demographicsComplete },
    { label: 'Diagnosis', complete: diagnosisComplete },
    { label: 'Referral', complete: referringComplete },
    { label: 'Insurance', complete: insuranceComplete },
    { label: 'Docs', complete: documents.length > 0 },
    { label: 'Claims', complete: claimInfoComplete },
  ] as const).filter((c) => !c.complete).map((c) => c.label);

  // Treatment-plan cert stats (from compliance tracking)
  const certThru = compliance?.next_recert_due ? new Date(compliance.next_recert_due.slice(0, 10) + 'T00:00:00') : null;
  const certDaysLeft = certThru ? Math.ceil((certThru.getTime() - Date.now()) / 86400000) : null;
  const treatmentStats: StoryStat[] = [];
  const certEnded = certDaysLeft !== null && certDaysLeft < 0;
  const certShort = certThru ? certThru.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
  if (certThru) {
    treatmentStats.push(certEnded
      ? { label: `Cert ended ${certShort}`, tone: 'red' }
      : { label: `🛡 Cert: thru ${certShort}`, tone: certDaysLeft !== null && certDaysLeft <= 14 ? 'amber' : 'teal' });
  }
  // The signed eval the plan rests on, and where its doctor signature stands.
  // Never "Signed & certified" once the cert has run out.
  const governingEval = evaluations.find((e) => e.signed_at && evalStartsCertPeriod((e as any).eval_type));
  const governingWord = (governingEval as any)?.eval_type === 'reassessment' ? 'Recert' : 'Eval';

  // Cert periods as a timeline: what each signed eval / recert covers, and any gaps between them.
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const visitDates = [
    ...notes.map((n) => n.date_of_service),
    ...appointments.filter((a) => a.status !== 'cancelled' && a.status !== 'tentative' && a.scheduled_date <= todayIso).map((a) => a.scheduled_date),
  ];
  const certSpans = buildCertTimeline(evaluations as any, compliance?.recert_day_threshold, compliance, visitDates, todayIso);
  // An unfinished recert: a gap in the list opens it rather than starting a second one.
  const recertDraft = evaluations.find((e) => !e.signed_at && (e as any).eval_type === 'reassessment');
  /** A dashed "no cert" row was clicked: start the recert that covers it. */
  const fillCertGap = (gap: CertSpan) => {
    if (!guardAction()) return;
    if (recertDraft) { setRecertPopup({ evalId: recertDraft.id }); return; }
    // Still open (no recert signed yet): a normal new recert, dated today; its date guide offers the last visit.
    if (gap.open) { setRecertPopup({}); return; }
    // Between two periods: start it on the last visit before the earlier cert ran out, so it leaves no gap.
    const prev = certSpans.slice(0, certSpans.indexOf(gap)).reverse().find((s) => s.kind === 'period');
    const lastVisit = Array.from(new Set(visitDates)).sort().reverse().find((v) => v <= gap.start && (!prev || v > prev.start));
    setRecertPopup({ date: lastVisit ?? gap.start });
  };
  const certStatusFor = (span: CertSpan): { label: string; tone: 'green' | 'sky' | 'amber' } | null => {
    if (span.evalId != null && span.evalId === governingEval?.id && compliance?.tracking_enabled) {
      const sig = compliance.recert_md_signature_status || 'not_sent';
      return sig === 'received' ? { label: 'Doctor signed', tone: 'green' }
        : sig === 'sent' ? { label: 'At doctor', tone: 'sky' }
        : { label: 'Not sent to doctor', tone: 'amber' };
    }
    // Older periods: only say so when a signed copy is on record.
    const fax = span.evalId != null ? evalFaxMap.get(span.evalId) : undefined;
    return fax?.receivedBack ? { label: 'Doctor signed', tone: 'green' } : fax?.sent ? { label: 'Faxed', tone: 'sky' } : null;
  };
  // The card above the list shows the current cert's own document (unless it is about the next
  // recert), so the list leaves that one out and becomes "Past cert periods".
  const cardStage = compliance?.tracking_enabled ? recertStage(compliance, Boolean(governingEval), Boolean(recertDraft)) : null;
  const certInCardId = governingEval && (cardStage === 'fax' || cardStage === 'wait' || cardStage === 'done') ? governingEval.id : null;
  /** Start → Sign → Fax → Doctor signs for one signed eval / recert (shown when its row is opened). */
  const certStepsFor = (ev: Evaluation, span?: CertSpan) => evalSteps({
    ev: ev as any,
    span,
    doctor: doctorName(client.referring_physician),
    fax: evalFaxMap.get(ev.id) ?? null,
    live: ev.id === governingEval?.id && compliance?.tracking_enabled
      ? { status: compliance.recert_md_signature_status || 'not_sent', sentAt: compliance.recert_md_signature_sent_at || null }
      : null,
  });
  const handleDownloadEvalPdf = async (evalId: number) => {
    try {
      const { base64Pdf, filename } = await window.api.evaluations.generatePdf(evalId);
      await window.api.notes.savePdf({ base64Pdf, filename });
    } catch (err: any) {
      console.error('Failed to save eval PDF:', err);
    }
  };
  if (!certEnded && compliance?.tracking_enabled && governingEval) {
    const sig = compliance.recert_md_signature_status || 'not_sent';
    if (sig === 'received') treatmentStats.push({ label: '✓ Signed & certified', tone: 'green' });
    else if (sig === 'sent') treatmentStats.push({ label: `${governingWord} at doctor`, tone: 'sky' });
    else treatmentStats.push({ label: `${governingWord} not sent`, tone: 'amber' });
  } else if (!certEnded && hasSignedEval) {
    treatmentStats.push({ label: 'Eval signed', tone: 'neutral' });
  }

  // Documentation kanban: "Due" column extras + counts
  const progressRemaining = compliance && compliance.tracking_enabled && compliance.progress_visit_threshold > 0
    ? Math.max(0, compliance.progress_visit_threshold - compliance.visits_since_last_progress)
    : null;

  // Notes still owed: drafts to finish + past visits with no note. One sortable table.
  const daysSince = (iso: string) => {
    const d = new Date(iso.slice(0, 10) + 'T00:00:00');
    const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    return Math.max(0, Math.round((t.getTime() - d.getTime()) / 86400000));
  };
  type OwedRow = { key: string; kind: 'draft' | 'new'; date: string; time?: string; late: number; note?: Note; appt?: Appointment };
  const owedAll: OwedRow[] = [
    ...unsignedNotes.map((n): OwedRow => ({ key: `n${n.id}`, kind: 'draft', date: n.date_of_service, late: daysSince(n.date_of_service), note: n })),
    ...missingNoteAppts.map((a): OwedRow => ({ key: `a${a.id}`, kind: 'new', date: a.scheduled_date, time: a.scheduled_time || undefined, late: daysSince(a.scheduled_date), appt: a })),
  ];
  const owedRows = owedAll
    .filter((r) => owedFilter === 'all' || r.kind === owedFilter)
    .sort((a, b) => {
      const va = owedSort.key === 'status' ? a.kind : a.date;
      const vb = owedSort.key === 'status' ? b.kind : b.date;
      // "Late" is the visit date read backwards: most days late = oldest visit.
      const dir = owedSort.key === 'late' ? -owedSort.dir : owedSort.dir;
      return (va < vb ? -1 : va > vb ? 1 : a.date < b.date ? -1 : a.date > b.date ? 1 : 0) * dir;
    });
  const OWED_CAP = 6;
  const owedShown = owedShowAll ? owedRows : owedRows.slice(0, OWED_CAP);
  const sortOwed = (key: 'date' | 'status' | 'late') =>
    setOwedSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'late' ? -1 : 1 }));
  const owedArrow = (key: 'date' | 'status' | 'late') => (owedSort.key === key ? (owedSort.dir === 1 ? ' ↑' : ' ↓') : '');
  const signedUnbilled = signedNotes.filter((n) => !billedNoteIds.has(n.id));

  const fmtTime12 = (t: string) => {
    const [h, m] = t.split(':');
    const hr = parseInt(h, 10);
    return `${hr === 0 ? 12 : hr > 12 ? hr - 12 : hr}:${m} ${hr >= 12 ? 'PM' : 'AM'}`;
  };

  // One signed note in the "Signed notes" fold (open / context-menu / download / email / fax)
  const renderSignedRow = (note: Note) => {
    let cpt = '';
    try { const p = JSON.parse(note.cpt_codes || '[]'); if (Array.isArray(p) && p.length) cpt = p[0].code; } catch {}
    if (!cpt && note.cpt_code) cpt = note.cpt_code;
    return (
      <div
        key={note.id}
        className="flex items-center gap-2 px-3 py-2 hover:bg-gray-50 cursor-pointer transition-colors text-xs"
        onClick={() => navigate(`/clients/${clientId}/note/${note.id}`)}
        onContextMenu={(e) => { e.preventDefault(); setNoteContextMenu({ x: e.clientX, y: e.clientY, note }); }}
      >
        <span className="font-medium text-[var(--color-text)] shrink-0">{formatDate(note.date_of_service)}</span>
        <span className="text-[var(--color-text-secondary)]">· SOAP{cpt ? ` · ${cpt}` : ''}</span>
        {isPrivatePayException(note.payer_type, hasInsuranceOnFile(client)) && <PrivatePayTag />}
        <span className="flex-1" />
        {noteFaxMap.get(note.id)?.sent && <span className="flex items-center gap-0.5 text-[10px] text-green-600" title="Faxed"><Check size={10} /> Sent</span>}
        {noteFaxMap.get(note.id)?.receivedBack && <span className="flex items-center gap-0.5 text-[10px] text-blue-600" title="Signed copy received back"><Inbox size={10} /> Received</span>}
        <button className="p-1 text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]" title="Download PDF" onClick={(e) => { e.stopPropagation(); handleDownloadNotePdf(note.id); }}><Download size={12} /></button>
        <button className="p-1 text-[var(--color-text-secondary)] hover:text-emerald-600" title="Email to client" onClick={(e) => { e.stopPropagation(); openNoteEmail(note); }}><Mail size={12} /></button>
        <button className="p-1 text-[var(--color-text-secondary)] hover:text-violet-600" title="Fax to Physician" onClick={(e) => { e.stopPropagation(); setFaxDocumentId(note.id); setFaxDocType('note'); setShowFaxModal(true); }}><Printer size={12} /></button>
      </div>
    );
  };

  // Billing "get paid" pipeline (Slice 10): Ready to invoice → Awaiting payment → Paid
  const unpaidInvoices = invoices.filter((i) => i.status !== 'paid' && i.status !== 'void');
  const paidInvoices = invoices.filter((i) => i.status === 'paid');
  const signedFiltered = docRange === 'all' ? signedNotes : signedNotes.filter((n) => withinRange(n.date_of_service, Number(docRange)));
  const paidFiltered = billRange === 'all' ? paidInvoices : paidInvoices.filter((i) => withinRange(i.invoice_date, Number(billRange)));
  const rangeSelect = (value: string, onChange: (v: string) => void) => (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="text-[9px] font-normal normal-case bg-transparent border border-[var(--color-border)] rounded px-0.5 py-px text-[var(--color-text-secondary)] cursor-pointer"
      title="Filter by time range"
    >
      <option value="all">all</option>
      <option value="365">1y</option>
      <option value="90">90d</option>
      <option value="30">30d</option>
    </select>
  );

  const handleBillNote = async (note: Note) => {
    try {
      await window.api.billing.quickInvoice({ clientId, noteIds: [note.id], entityId: (note as any).entity_id || undefined });
      await loadData();
    } catch (err) {
      console.error('Quick invoice failed, opening invoice modal:', err);
      if (guardAction()) setShowInvoiceModal(true);
    }
  };

  // An insured patient's visits go on a claim (the Insurance claims section), not an invoice.
  // Only visits set to private pay are left to invoice.
  const insuredChart = !!client && hasInsuranceOnFile(client) && hasFeature('insurance_billing');
  const readyToInvoice = insuredChart ? readySessions.filter((s) => effectivePayer(s.payer_type, true) !== 'insurance') : readySessions;

  const READY_TAG: Record<UnbilledSession['source'], { label: string; cls: string }> = {
    signed:   { label: 'note',     cls: 'bg-emerald-50 text-emerald-700' },
    draft:    { label: 'draft',    cls: 'bg-amber-50 text-amber-700' },
    calendar: { label: 'calendar', cls: 'bg-gray-100 text-gray-600' },
  };

  /** One unbilled session. Signed notes keep the one-click "Bill →"; drafts / calendar-only
   *  visits open New Invoice, where they're pre-checked with a CPT. */
  const renderReadyCard = (s: UnbilledSession) => {
    const cpt = s.cpt_lines[0]?.code || '';
    const note = s.note_id ? notes.find((n) => n.id === s.note_id) : undefined;
    const tag = READY_TAG[s.source];
    return (
      <div key={s.key} className="bg-white border border-[var(--color-border)] rounded-lg px-2 py-1.5 mb-1.5">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-xs text-[var(--color-text)]">{formatDate(s.date)}</span>
          {cpt && <span className="text-[11px] text-[var(--color-text-secondary)]">{cpt}</span>}
          <span className={`text-[9.5px] px-1 rounded ${tag.cls}`}>{tag.label}</span>
          {s.source === 'signed' && note ? (
            <button
              className="ml-auto px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-semibold hover:bg-emerald-700"
              onClick={() => handleBillNote(note)}
            >
              Bill →
            </button>
          ) : (
            <button
              className="ml-auto px-2 py-0.5 rounded border border-emerald-600 text-emerald-700 text-[10px] font-semibold hover:bg-emerald-50"
              onClick={() => { if (guardAction()) setShowInvoiceModal(true); }}
              title="Open New Invoice. Every unbilled session is listed there, ready to add."
            >
              Invoice →
            </button>
          )}
        </div>
      </div>
    );
  };

  // Payments not attached to any invoice (CSV imports, or recorded without picking an invoice).
  // Their invoices still read as unpaid, which is how money gets recorded twice.
  const unattachedPayments = payments.filter((p) => !p.invoice_id && p.amount > 0);
  const unattachedTotal = unattachedPayments.reduce((s, p) => s + p.amount, 0);
  // Payments parked on the wrong invoice: one invoice overpaid while another still shows open.
  const liveInvoices = invoices.filter((i) => i.status !== 'void');
  const overpaidTotal = liveInvoices.reduce((s, i) => s + Math.max(0, (paidByInvoice.get(i.id) || 0) - i.total_amount), 0);
  const hasOpenInvoice = liveInvoices.some((i) => (paidByInvoice.get(i.id) || 0) < i.total_amount - 0.005);
  const paymentsMisaligned = liveInvoices.length > 0 && (unattachedPayments.length > 0 || (overpaidTotal > 0.005 && hasOpenInvoice));

  /** Pop the matcher only when applying oldest-first would actually change something. */
  const offerPaymentMatch = async (intro: string) => {
    try {
      const plan = await window.api.payments.planOldestFirst(clientId);
      if (plan.changes > 0 && plan.invoices.length > 0) setMatchModal({ intro });
    } catch { /* non-blocking */ }
  };

  const handleRecordClick = (invoiceId: number) => {
    if (paymentsMisaligned) {
      setMatchModal({
        intro: unattachedPayments.length > 0
          ? `This client already has ${formatCurrency(unattachedTotal)} in payments that aren't applied to a session yet (probably from a CSV import). Apply those first so the same money isn't recorded twice.`
          : `Some payments are sitting on the wrong invoice (${formatCurrency(overpaidTotal)} overpaid on one while others look unpaid). Apply them oldest-first before recording anything new.`,
        recordInvoiceId: invoiceId,
      });
    } else {
      setRecordPaymentInvoiceId(invoiceId);
    }
  };

  const handleUninvoice = async (invoiceId: number) => {
    try {
      const r = await window.api.invoices.uninvoice(invoiceId);
      setConfirmUninvoiceId(null);
      if (expandedInvoiceId === invoiceId) setExpandedInvoiceId(null);
      setBillingToast(
        `Un-invoiced: ${r.sessions} session${r.sessions !== 1 ? 's' : ''} can be billed again` +
        (r.paymentsReleased ? ` · ${formatCurrency(r.amountReleased)} back on account` : '')
      );
      await loadData();
    } catch (err) {
      console.error('Failed to un-invoice:', err);
    }
  };

  /** Inline "are you sure" for un-invoicing — says exactly what happens to sessions and payments. */
  const renderUninvoiceConfirm = (invoice: Invoice) => {
    const onIt = paidByInvoice.get(invoice.id) || 0;
    const n = invoice.item_count || 0;
    return (
      <div className="mt-1.5 p-2 rounded bg-red-50 border border-red-200 text-[10.5px] text-red-800">
        <p className="font-semibold mb-0.5">Un-invoice this?</p>
        <p>
          The invoice is voided{n ? ` and its ${n} session${n !== 1 ? 's' : ''} can be billed again (New Invoice)` : ''}.
          {onIt > 0.005 && ` The ${formatCurrency(onIt)} paid on it stays on the account as credit, so you can apply it again.`}
        </p>
        <div className="flex items-center gap-2 mt-1.5">
          <button className="px-2 py-0.5 rounded bg-red-600 text-white font-semibold hover:bg-red-700" onClick={() => handleUninvoice(invoice.id)}>
            Un-invoice
          </button>
          <button className="text-[var(--color-text-secondary)] hover:underline" onClick={() => setConfirmUninvoiceId(null)}>Keep it</button>
        </div>
      </div>
    );
  };

  const handleRemovePayment = async (paymentId: number) => {
    try {
      await window.api.payments.delete(paymentId);
      setConfirmRemovePaymentId(null);
      setBillingToast('Payment removed');
      await loadData();
    } catch (err) {
      console.error('Failed to remove payment:', err);
    }
  };

  const toggleInvoiceSessions = async (invoiceId: number) => {
    if (expandedInvoiceId === invoiceId) { setExpandedInvoiceId(null); return; }
    setExpandedInvoiceId(invoiceId);
    if (!invoiceItemsCache[invoiceId]) {
      try {
        const full = await window.api.invoices.get(invoiceId);
        setInvoiceItemsCache((prev) => ({ ...prev, [invoiceId]: full.items || [] }));
      } catch (err) { console.error('Failed to load invoice items:', err); }
    }
  };

  const renderInvoiceCardP = (invoice: Invoice, paid: boolean) => {
    const span = formatServiceSpan(invoice.first_service_date, invoice.last_service_date);
    const count = invoice.item_count || 0;
    const expanded = expandedInvoiceId === invoice.id;
    const sessionItems = (invoiceItemsCache[invoice.id] || [])
      .slice()
      .sort((a, b) => (a.service_date || '').localeCompare(b.service_date || ''));
    const paidAmt = Math.round((paidByInvoice.get(invoice.id) || 0) * 100) / 100;
    const due = dueOn(invoice);
    const isPartial = !paid && paidAmt > 0.005 && due > 0.005;
    // Which sessions the money on THIS invoice covers: oldest first (same rule as "Apply payments").
    // Item amounts are scaled to the invoice total so discounts don't throw it off.
    const itemsSum = sessionItems.reduce((s, it) => s + (it.amount || 0), 0);
    let pool = itemsSum > 0 && invoice.total_amount > 0 ? paidAmt * (itemsSum / invoice.total_amount) : paidAmt;
    const sessionState = new Map<number, 'paid' | 'partial' | 'owed'>();
    for (const it of sessionItems) {
      const amt = it.amount || 0;
      if (pool >= amt - 0.005) { sessionState.set(it.id, 'paid'); pool -= amt; }
      else if (pool > 0.005) { sessionState.set(it.id, 'partial'); pool = 0; }
      else sessionState.set(it.id, 'owed');
    }
    const owedCount = [...sessionState.values()].filter((s) => s !== 'paid').length;
    return (
    <div key={invoice.id} className="bg-white border border-[var(--color-border)] rounded-lg px-2 py-1.5 mb-1.5" title={`Invoice ${invoice.invoice_number}`}>
      {/* Click the top of the card to show/hide the sessions on this invoice */}
      <button type="button" className="w-full text-left" onClick={() => toggleInvoiceSessions(invoice.id)}>
        <div className="flex items-center justify-between gap-2">
          {/* Named for the visit, not the day the invoice was made: that is the date people look for. */}
          <div className="font-medium text-xs text-[var(--color-text)]">{span || formatDate(invoice.invoice_date)}</div>
          {isPartial ? (
            <div className="text-xs font-semibold shrink-0 text-amber-700" title={`${formatCurrency(paidAmt)} of ${formatCurrency(invoice.total_amount)} paid`}>
              {formatCurrency(due)} due
            </div>
          ) : (
            <div className={`text-xs font-semibold shrink-0 ${paid ? 'text-emerald-600' : 'text-[var(--color-text)]'}`}>{formatCurrency(invoice.total_amount)}</div>
          )}
        </div>
        {isPartial && (
          <div className="mt-1">
            <div className="h-1 rounded-full bg-amber-100 overflow-hidden">
              <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, (paidAmt / invoice.total_amount) * 100)}%` }} />
            </div>
            <div className="text-[10px] text-[var(--color-text-secondary)] mt-0.5">
              {formatCurrency(paidAmt)} of {formatCurrency(invoice.total_amount)} paid
            </div>
          </div>
        )}
        {(span || count > 0) && (
          <div className="flex items-center gap-1 mt-0.5 text-[10.5px] text-[var(--color-text-secondary)]">
            {expanded ? <ChevronDown size={11} className="shrink-0" /> : <ChevronRight size={11} className="shrink-0" />}
            <span className="truncate">
              {span ? `Invoiced ${formatDate(invoice.invoice_date)}` : 'Sessions'}
              {count > 0 && ` · ${count} session${count !== 1 ? 's' : ''}`}
              {isPartial && invoiceItemsCache[invoice.id] && owedCount > 0 && ` · ${owedCount} unpaid`}
            </span>
          </div>
        )}
      </button>
      {expanded && (
        <div className="mt-1 mb-0.5 max-h-48 overflow-y-auto border-t border-[var(--color-border)] pt-1">
          {!invoiceItemsCache[invoice.id] ? (
            <div className="text-[10.5px] text-[var(--color-text-tertiary)] py-1">Loading…</div>
          ) : sessionItems.length === 0 ? (
            <div className="text-[10.5px] text-[var(--color-text-tertiary)] py-1">No line items</div>
          ) : sessionItems.map((it) => {
            const st = sessionState.get(it.id);
            return (
              <div key={it.id} className={`flex items-center gap-2 text-[10.5px] py-0.5 ${isPartial && st !== 'paid' ? 'bg-amber-50 -mx-1 px-1 rounded' : ''}`}>
                <span className="text-[var(--color-text)] tabular-nums w-[78px] shrink-0">{it.service_date ? formatDate(it.service_date) : '—'}</span>
                <span className="text-[var(--color-text-secondary)] font-mono">{it.cpt_code || ''}</span>
                {(it.units || 1) > 1 && <span className="text-[var(--color-text-tertiary)]">×{it.units}</span>}
                {isPartial && st === 'paid' && <span className="text-emerald-600" title="Paid"><Check size={10} /></span>}
                {isPartial && st === 'partial' && <span className="text-[9.5px] px-1 rounded bg-amber-100 text-amber-700">part paid</span>}
                {isPartial && st === 'owed' && <span className="text-[9.5px] px-1 rounded bg-amber-100 text-amber-700">owed</span>}
                <span className="ml-auto tabular-nums text-[var(--color-text)]">{formatCurrency(it.amount || 0)}</span>
              </div>
            );
          })}
          {/* Payments on this invoice — each can be un-recorded */}
          {(() => {
            const invPayments = payments.filter((p) => p.invoice_id === invoice.id);
            if (invPayments.length === 0) return null;
            return (
              <div className="mt-1.5 pt-1 border-t border-dashed border-[var(--color-border)]">
                <div className="text-[9.5px] font-semibold uppercase tracking-wide text-[var(--color-text-tertiary)] mb-0.5">Payments</div>
                {invPayments.map((p) => (
                  <div key={p.id} className="flex items-center gap-2 text-[10.5px] py-0.5">
                    <span className="text-[var(--color-text)] tabular-nums w-[78px] shrink-0">{formatDate(p.payment_date)}</span>
                    <span className="text-[var(--color-text-secondary)] capitalize truncate">
                      {p.payment_method}{(p.notes || '').startsWith('[CSV Import') ? ' · imported' : ''}
                    </span>
                    <span className={`ml-auto tabular-nums ${p.amount < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{formatCurrency(p.amount)}</span>
                    {confirmRemovePaymentId === p.id ? (
                      <span className="flex items-center gap-1 shrink-0">
                        <button className="px-1.5 rounded bg-red-600 text-white text-[10px] font-semibold hover:bg-red-700" onClick={() => handleRemovePayment(p.id)}>Remove</button>
                        <button className="text-[10px] text-[var(--color-text-secondary)] hover:underline" onClick={() => setConfirmRemovePaymentId(null)}>Keep</button>
                      </span>
                    ) : (
                      <button
                        className="p-0.5 text-gray-400 hover:text-red-600 shrink-0"
                        title="Remove this payment (un-record it). The invoice goes back to unpaid/partial."
                        onClick={() => setConfirmRemovePaymentId(p.id)}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}
      {!paid && (
        <div className="flex items-center gap-1 mt-1.5">
          <button className="p-0.5 text-gray-400 hover:text-[var(--color-primary)]" title="View / edit invoice" onClick={async () => { try { const full = await window.api.invoices.get(invoice.id); setEditingInvoice(full); setShowInvoiceModal(true); } catch (err) { console.error(err); } }}><Eye size={12} /></button>
          <button className="p-0.5 text-gray-400 hover:text-emerald-600" title="Email invoice to client" onClick={() => openInvoiceEmail(invoice.id)}><Mail size={12} /></button>
          <button className="p-0.5 text-gray-400 hover:text-red-600" title="Un-invoice: void this invoice so its sessions can be billed again" onClick={() => setConfirmUninvoiceId(invoice.id)}><Undo2 size={12} /></button>
          <span className="flex-1" />
          <button className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px] font-semibold hover:bg-blue-100 disabled:opacity-50" title="Generate & copy a payment link" onClick={() => handleGenerateAndCopyPaymentLink(invoice.id)} disabled={generatingPaymentLink === invoice.id}>{generatingPaymentLink === invoice.id ? <Loader2 size={11} className="animate-spin" /> : <ExternalLink size={11} />} Link</button>
          <button className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold hover:bg-emerald-100" title="Record a payment" onClick={() => handleRecordClick(invoice.id)}><CreditCard size={11} /> Record</button>
        </div>
      )}
      {/* Paid invoices have no action row — offer un-invoice inside the expanded view */}
      {paid && expanded && confirmUninvoiceId !== invoice.id && (
        <button
          className="mt-1 inline-flex items-center gap-1 text-[10px] text-[var(--color-text-secondary)] hover:text-red-600"
          onClick={() => setConfirmUninvoiceId(invoice.id)}
          title="Void this invoice so its sessions can be billed again; its payments stay on the account"
        >
          <Undo2 size={10} /> Un-invoice
        </button>
      )}
      {confirmUninvoiceId === invoice.id && renderUninvoiceConfirm(invoice)}
    </div>
    );
  };

  // --- Render ---

  return (
    <div
      className="p-6 space-y-6 relative min-h-full"
      onDragEnter={handleDocDragEnter}
      onDragLeave={handleDocDragLeave}
      onDragOver={handleDocDragOver}
      onDrop={handleDocDrop}
      data-testid="chart-drop-zone"
    >
      {/* A file dragged in from the computer can be dropped anywhere on the chart */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-40 bg-blue-50/90 border-4 border-dashed border-blue-400 flex flex-col items-center justify-center gap-3 pointer-events-none" data-testid="chart-drop-overlay">
          <Upload size={40} className="text-blue-500" />
          <p className="text-base font-semibold text-blue-700">Drop to add to {client.first_name} {client.last_name}&rsquo;s chart</p>
          <p className="text-sm text-blue-600">PocketChart files it under the right kind of document.</p>
        </div>
      )}

      {dropNote && (
        <div className="fixed top-4 right-4 z-50 flex items-start gap-3 max-w-md bg-emerald-600 text-white px-4 py-3 rounded-lg shadow-lg" role="status" data-testid="drop-note">
          <CheckCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span className="text-sm font-medium break-words min-w-0">{dropNote}</span>
          {activeTab !== 'documents' && (
            <button type="button" className="text-sm font-semibold underline shrink-0" onClick={() => { handleTabChange('documents'); setDropNote(''); }}>
              Show
            </button>
          )}
        </div>
      )}

      {dropProblem && (
        <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700 flex items-start justify-between gap-3" role="alert" data-testid="drop-problem">
          <span>{dropProblem}</span>
          <button type="button" className="font-medium hover:underline shrink-0" onClick={() => setDropProblem('')}>Close</button>
        </div>
      )}

      {intakeReview && (
        <IntakeAnswersModal
          key={intakeReview.document.id}
          fileName={intakeReview.name}
          clientName={`${client.first_name} ${client.last_name}`.trim()}
          answers={intakeReview.answers}
          onSave={handleSaveIntakeAnswers}
          onClose={() => setIntakeReviews((prev) => prev.filter((r) => r !== intakeReview))}
        />
      )}

      {/* Billing Toast */}
      {billingToast && (
        <div className="fixed top-4 right-4 z-50 flex items-center gap-2 bg-emerald-600 text-white px-4 py-3 rounded-lg shadow-lg">
          <CheckCircle className="w-4 h-4" />
          <span className="text-sm font-medium">{billingToast}</span>
        </div>
      )}

      {/* Back Button */}
      <button className="btn-ghost gap-2 -ml-2" onClick={() => navigate('/clients')}>
        <ArrowLeft size={16} />
        Back to Clients
      </button>

      {/* Discharged Client Banner */}
      {client.status === 'discharged' && (
        <div className="card p-3 bg-amber-50/50 border-l-4 border-l-amber-400">
          <div className="flex items-center gap-2 text-sm text-amber-700">
            <Archive size={16} />
            <span className="font-medium">This client was discharged.</span>
          </div>
        </div>
      )}

      {/* ══════════ PATIENT BANNER + HANGING TABS — sticky, recedes on scroll ══════════ */}
      <div className="sticky top-0 z-30">
      <div className={`card relative z-10 transition-all duration-200 ${headerCondensed ? 'py-2 px-4 shadow-lg' : 'p-4'}`}>
        <div className="flex items-start justify-between gap-3">
          {/* LEFT: patient identity */}
          <div className="flex items-start gap-3 min-w-0">
            <div className={`rounded-full bg-gradient-to-br from-teal-400 to-teal-600 flex items-center justify-center text-white font-bold shrink-0 transition-all duration-200 ${headerCondensed ? 'w-7 h-7 text-[0.6rem]' : 'w-10 h-10 text-sm'}`}>
              {client.first_name[0]}{client.last_name[0]}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className={`font-bold text-[var(--color-text)] leading-none transition-all duration-200 ${headerCondensed ? 'text-base' : 'text-xl'}`}>
                  {client.first_name} {client.last_name}
                </h1>
                <span className={statusBadgeClass[client.status]}>{statusLabel[client.status]}</span>
                <span className={disciplineBadgeClass[client.discipline]}>{client.discipline}</span>
              </div>
              {/* line 2: age · dx (dx surfaces once a signed eval exists) */}
              {!headerCondensed && (clientAge !== null || (hasSignedEval && (client.primary_dx_description || client.primary_dx_code))) && (
                <div className="text-xs text-[var(--color-text-secondary)] mt-1 flex items-center gap-1.5 flex-wrap">
                  {clientAge !== null && <span>{clientAge} yo</span>}
                  {clientAge !== null && hasSignedEval && (client.primary_dx_description || client.primary_dx_code) && (
                    <span className="text-[var(--color-text-tertiary)]">·</span>
                  )}
                  {hasSignedEval && (client.primary_dx_description || client.primary_dx_code) && (
                    <span className="text-[var(--color-text)] font-medium">
                      {client.primary_dx_description || client.primary_dx_code}
                    </span>
                  )}
                </div>
              )}
              {/* line 3: coverage (authorized-visits chip is V3 — deferred) */}
              {!headerCondensed && client.insurance_payer && (
                <div className="text-xs text-[var(--color-text-secondary)] mt-0.5 flex items-center gap-1">
                  <CreditCard size={11} className="text-[var(--color-text-tertiary)]" />
                  <span>{client.insurance_payer}</span>
                  {coverageStatus && (
                    <button type="button" className="ml-1" title="Coverage, in the Billing tab" onClick={() => handleTabChange('billing')} data-testid="header-coverage">
                      <StatChip tone={coverageStatus.tone}>{coverageStatus.label}</StatChip>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          {/* RIGHT: actions + finish-setup chips */}
          <div className="flex flex-col items-end gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <button className="btn-secondary btn-sm gap-1.5" onClick={() => setEditModalOpen(true)}>
                <Edit size={14} /> Edit
              </button>
              <button className="btn-ghost btn-sm gap-1.5" onClick={handleExportPdf} disabled={exportingPdf}>
                <Download size={14} /> {exportingPdf ? 'Exporting...' : 'Export'}
              </button>
              <button
                className="btn-ghost btn-sm px-2"
                title="More actions"
                onClick={(e) => {
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setHeaderMenu({ x: Math.max(8, r.right - 184), y: r.bottom + 4 });
                }}
              >
                <MoreHorizontal size={16} />
              </button>
            </div>
            {!headerCondensed && setupChips.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                <span className="flex items-center gap-1 text-xs text-amber-600 font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" /> Finish setup:
                </span>
                {setupChips.map((label) => (
                  <button
                    key={label}
                    className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 text-xs font-medium transition-colors"
                    onClick={handleCompleteChart}
                    title={`Complete ${label} — opens Edit`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>{/* end header card */}

      {/* ══════════ HANGING TABS — dock under the banner with a deeper shadow ══════════ */}
      <div className="flex gap-1.5 pl-4 -mt-px relative z-0">
        {([
          { key: 'clinical' as ClientTab, label: 'Clinical', icon: <FileText size={15} />, badge: unsignedNotes.length },
          { key: 'billing' as ClientTab, label: 'Billing', icon: <DollarSign size={15} />, badge: invoices.filter(i => i.status !== 'paid' && i.status !== 'void').length },
          { key: 'documents' as ClientTab, label: 'Documents', icon: <FolderOpen size={15} />, badge: documents.length },
        ]).map((tab) => (
          <button
            key={tab.key}
            className={`flex items-center gap-1.5 px-4 pt-1.5 pb-2.5 rounded-b-xl border border-t-0 text-sm font-semibold cursor-pointer transition-colors ${
              activeTab === tab.key
                ? 'bg-[var(--dh-head)] text-white border-transparent shadow-[0_7px_11px_-3px_rgba(15,23,42,0.20)]'
                : 'bg-[var(--dh-sub)] text-[var(--dh-sub-fg)] border-[var(--color-border)] hover:bg-[var(--color-surface)] shadow-[0_6px_9px_-3px_rgba(15,23,42,0.16)]'
            }`}
            onClick={() => handleTabChange(tab.key)}
          >
            {tab.icon}
            {tab.label}
            {tab.badge > 0 && (
              <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                activeTab === tab.key ? 'bg-white/20 text-white' : 'bg-[var(--color-surface)] text-[var(--color-text)]'
              }`}>
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </div>
      </div>{/* end sticky header unit */}

      <DxCodeAlert client={client} onUpdated={handleClientSaved} />

      {/* unsigned-notes banner removed — now surfaced in the Documentation kanban (Draft column + stat) */}

      {/* ══════════ CLINICAL TAB ══════════ */}
      {activeTab === 'clinical' && <>

      {/* ══════════ TWO COLUMN: CLINICAL DATA ══════════ */}
      <div className="grid md:grid-cols-[7fr_3fr] gap-6 items-start">
        {/* LEFT (70%): Plan of Care + Documentation */}
        <div className="space-y-6">
          <StoryBar title="Plan of Care" stats={treatmentStats} icon={<ClipboardList size={16} />} defaultExpanded>
            {/* Order: before the first signed eval the Evaluation box leads; after that the
                recert steps lead, then Goals, then Evaluations as a quiet fold line. */}
            <div className="p-3 flex flex-col gap-3">
              {/* Evaluations — front and center until one is signed; after that they live in the cert periods list */}
              {!hasSignedEval && (
              <div className={!hasSignedEval ? 'order-1 rounded-xl border-2 border-violet-300 bg-violet-50/40 p-3 shadow-sm' : 'order-3 border-t border-[var(--color-border)] pt-3'}>
                <div className={`flex items-center justify-between min-h-[30px] ${evalOpen ? 'mb-2' : ''}`}>
                  {hasSignedEval ? (
                    <button
                      className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)] hover:text-[var(--color-text)] transition-colors"
                      onClick={() => setEvalSectionOpen(!evalOpen)}
                    >
                      {evalOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      <ClipboardList size={13} className="text-violet-500" /> Evaluations
                      <span className="font-normal normal-case text-[var(--color-text-tertiary)]">({evaluations.length})</span>
                      <span className="flex items-center gap-1 normal-case text-emerald-600 font-medium">
                        <CheckCircle size={11} /> Signed
                      </span>
                    </button>
                  ) : (
                    <h4 className="text-sm font-bold text-violet-800 flex items-center gap-1.5">
                      <ClipboardList size={15} className="text-violet-600" /> Evaluation
                      <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-violet-200/70 text-violet-800">
                        {evaluations.length === 0 ? 'Start here' : 'Draft — needs signing'}
                      </span>
                    </h4>
                  )}
                  {/* Quiet once an eval is signed: the buttons show only while the list is open */}
                  {(evalOpen || !hasSignedEval) && (
                  <div className="flex items-center gap-2">
                    {evaluations.some(e => e.signed_at) && (
                      <button
                        className="btn-secondary btn-sm gap-1.5"
                        onClick={() => { if (guardAction()) setRecertPopup({}); }}
                      >
                        <RefreshCw size={14} /> Reassessment
                      </button>
                    )}
                    <button
                      className="btn-primary btn-sm gap-1.5"
                      onClick={() => { if (guardAction()) navigate(`/clients/${clientId}/eval/new`); }}
                    >
                      <Plus size={14} /> New Eval
                    </button>
                  </div>
                  )}
                </div>
                {evalOpen && (
                <div className="rounded-lg border border-[var(--color-border)] overflow-hidden">
            {evaluations.length === 0 ? (
              <div className="p-6 text-center text-sm text-[var(--color-text-secondary)]">
                No evaluations yet.
              </div>
            ) : (
              <div className="divide-y divide-[var(--color-border)]">
                {evaluations.map((evalItem) => (
                  <div
                    key={evalItem.id}
                    className="flex items-center justify-between px-4 py-3 hover:bg-gray-50 cursor-pointer transition-colors"
                    onClick={() => navigate(`/clients/${clientId}/eval/${evalItem.id}`)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setEvalContextMenu({ x: e.clientX, y: e.clientY, eval: evalItem });
                    }}
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-medium text-[var(--color-text)]">
                        {formatDate(evalItem.eval_date)}
                      </span>
                      <span className={disciplineBadgeClass[evalItem.discipline]}>{evalItem.discipline}</span>
                      {(evalItem as any).eval_type === 'reassessment' && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-700">
                          UPDATE
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {evalItem.signed_at ? (
                        <>
                          <span className="flex items-center gap-1 text-xs text-emerald-600">
                            <CheckCircle size={12} /> Signed
                          </span>
                          <button
                            className="btn-ghost btn-sm text-xs px-1.5 py-0.5 text-[var(--color-text-secondary)] hover:text-emerald-600"
                            title="Email to client"
                            onClick={(e) => { e.stopPropagation(); openEvalEmail(evalItem); }}
                          >
                            <Mail size={12} />
                          </button>
                          <button
                            className="btn-ghost btn-sm text-xs px-1.5 py-0.5 text-[var(--color-text-secondary)] hover:text-violet-600"
                            title="Fax to Physician"
                            onClick={(e) => { e.stopPropagation(); setFaxDocumentId(evalItem.id); setFaxDocType('eval'); setShowFaxModal(true); }}
                          >
                            <Printer size={12} />
                          </button>
                          {evalFaxMap.get(evalItem.id)?.sent && (
                            <span className="flex items-center gap-0.5 text-[10px] text-green-600" title="Faxed">
                              <Check size={10} /> Sent
                            </span>
                          )}
                          {evalFaxMap.get(evalItem.id)?.receivedBack && (
                            <span className="flex items-center gap-0.5 text-[10px] text-blue-600" title="Signed copy received back">
                              <Inbox size={10} /> Received
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="flex items-center gap-1 text-xs text-amber-600">
                          <Clock size={12} /> Draft
                        </span>
                      )}
                      {!evalItem.signed_at && (
                        <button
                          className={`btn-sm text-xs px-1.5 py-0.5 ${
                            deletingEvalId === evalItem.id ? 'bg-red-600 text-white' : 'btn-ghost text-red-500'
                          }`}
                          onClick={(e) => { e.stopPropagation(); handleDeleteEval(evalItem.id); }}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
                </div>
                )}
              </div>
              )}

              {/* Recert steps (Start → Sign → Fax → Doctor signs): one headline, one button.
                  Start / Finish open the re-eval as a popup over the chart. */}
              <div className={`empty:hidden ${hasSignedEval ? 'order-1' : 'order-2'}`}>
                <ComplianceSection
                  clientId={clientId}
                  card="recert"
                  refreshKey={recertRefresh}
                  onStartRecert={() => { if (guardAction()) setRecertPopup({}); }}
                  onOpenEval={(evalId) => { if (guardAction()) setRecertPopup({ evalId }); }}
                  onEmailEval={(evalId) => { const ev = evaluations.find((e) => e.id === evalId); if (ev) openEvalEmail(ev); }}
                  onPdfEval={handleDownloadEvalPdf}
                  onChanged={() => loadData({ background: true })}
                />
              </div>

              {/* Cert periods and the evals / recerts behind them, as one list: what is covered,
                  any stretch with no cert on file, and drafts. Rows open over the chart. */}
              {hasSignedEval && (
                <div className="order-1">
                  <CertPeriods
                    spans={certSpans}
                    evaluations={evaluations}
                    today={todayIso}
                    statusFor={certStatusFor}
                    stepsFor={certStepsFor}
                    onPdf={(ev) => handleDownloadEvalPdf(ev.id)}
                    hasRecertDraft={Boolean(recertDraft)}
                    hideEvalId={certInCardId}
                    onOpenEval={(ev) => { if (guardAction()) setRecertPopup({ evalId: ev.id }); }}
                    onFillGap={fillCertGap}
                    onStartRecert={() => { if (guardAction()) setRecertPopup(recertDraft ? { evalId: recertDraft.id } : {}); }}
                    onNewEval={() => { if (guardAction()) navigate(`/clients/${clientId}/eval/new`); }}
                    onFax={(ev) => { setFaxDocumentId(ev.id); setFaxDocType('eval'); setShowFaxModal(true); }}
                    onEmail={openEvalEmail}
                    onDeleteDraft={(ev) => handleDeleteEval(ev.id)}
                    deletingEvalId={deletingEvalId}
                    onContextMenu={(e, ev) => setEvalContextMenu({ x: e.clientX, y: e.clientY, eval: ev })}
                  />
                </div>
              )}

              {/* Goals — the substance of the plan; a fold line until opened */}
              <div className={hasSignedEval ? 'order-2' : 'order-3'}>
                <div className={`sub-head ${goalsOpen ? 'mb-2' : ''}`}>
                  <button
                    type="button"
                    className="uppercase tracking-wide hover:underline flex items-center gap-1.5"
                    onClick={() => { if (!goalsOpen) setShowActiveGoals(true); setGoalsOpen(!goalsOpen); }}
                    aria-expanded={goalsOpen}
                  >
                    {goalsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <Target size={13} className="text-amber-500" /> Goals
                    <span className="font-normal normal-case text-[var(--color-text-tertiary)]">({goals.length}){establishedActive.length > 0 ? ` · ${establishedActive.length} established${pendingActive.length > 0 ? `, ${pendingActive.length} pending` : ''}` : ''}</span>
                  </button>
                  <button className="btn-secondary btn-sm gap-1.5" onClick={() => { if (guardAction()) openAddGoal(); }}>
                    <Plus size={14} /> Add Goal
                  </button>
                </div>
                <div className={`rounded-lg border border-[var(--color-border)] overflow-hidden ${goalsOpen ? '' : 'hidden'}`}>
            {goals.length === 0 ? (
              <div className="p-6 text-center text-sm text-[var(--color-text-secondary)]">
                No goals set yet. Add one to track progress.
              </div>
            ) : (
              <>
                {/* ── Active Goals Accordion ── */}
                {allActiveGoals.length > 0 && (
                  <div>
                    <button
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-gray-50 transition-colors"
                      onClick={() => setShowActiveGoals(!showActiveGoals)}
                    >
                      {showActiveGoals ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      Active Goals ({allActiveGoals.length})
                    </button>
                    {showActiveGoals && (
                    <div className="p-3 pt-0 space-y-3">
                    {(() => {
                      // Nested grouping: Short-Term / Long-Term → skill (category).
                      // Original array index is preserved so handlers stay index-based.
                      let lastType: string | null = null;
                      return groupGoalCards(activeGoalCards).map((group) => {
                        const showTypeHeader = group.goalType !== lastType;
                        lastType = group.goalType;
                        return (
                          <div key={`${group.goalType}-${group.category}`} className="space-y-2">
                            {showTypeHeader && (
                              <div className="flex items-center gap-3 pt-2">
                                <div className={`flex-1 h-px ${group.goalType === 'STG' ? 'bg-blue-200' : 'bg-purple-200'}`} />
                                <div className={`text-sm font-bold uppercase tracking-wider text-center ${group.goalType === 'STG' ? 'text-blue-700' : 'text-purple-700'}`}>
                                  {group.goalType === 'STG' ? 'Short-Term Goals' : 'Long-Term Goals'}
                                </div>
                                <div className={`flex-1 h-px ${group.goalType === 'STG' ? 'bg-blue-200' : 'bg-purple-200'}`} />
                              </div>
                            )}
                            {/* Skill/category header — shaded band so it reads as a title */}
                            <div className={`text-[11px] uppercase tracking-wide font-bold px-2.5 py-1 rounded-md ${
                              group.goalType === 'STG' ? 'bg-blue-50 text-blue-800 border border-blue-100' : 'bg-purple-50 text-purple-800 border border-purple-100'
                            }`}>
                              {group.category}
                            </div>
                            <div className="pl-3 space-y-2">
                            {group.items.map(({ card, index: idx }) => {
                              const goal = allActiveGoals[idx];
                              const isEstablished = isEstablishedGoal(goal);
                              return expandedGoalIdx === idx ? (
                        // Front-and-center emphasis: strong ring + shadow so the eye can re-find
                        // the open goal after looking away.
                        <div key={goal.id} className="rounded-xl ring-2 ring-teal-400 ring-offset-2 shadow-lg">
                        <ExpandedGoalCard
                          data={card}
                          discipline={client.discipline}
                          patternOverrides={patternOverrides}
                          disabled={isEstablished}
                          onCollapse={() => setExpandedGoalIdx(null)}
                          onFieldChange={(field) => handleGoalCardFieldChange(goal, field)}
                          onComponentChange={(key, value) => handleGoalCardComponentChange(goal, key, value)}
                          onPatternSelect={!isEstablished ? (pattern) => handleGoalCardPatternSelect(goal, pattern) : undefined}
                          onPatternClear={!isEstablished ? () => handleGoalCardPatternClear(goal) : undefined}
                          onDelete={!isEstablished ? async () => {
                            if (!window.confirm('Delete this goal? This action cannot be undone.')) return;
                            try {
                              await window.api.goals.delete(goal.id);
                              const updatedGoals = await window.api.goals.listByClient(clientId);
                              setGoals(updatedGoals);
                              setExpandedGoalIdx(null);
                            } catch (err) {
                              console.error('Failed to delete goal:', err);
                            }
                          } : undefined}
                          onStatusChange={async (status) => {
                            try {
                              await window.api.goals.update(goal.id, {
                                ...goal,
                                status,
                                met_date: status === 'met' ? new Date().toISOString().slice(0, 10) : goal.met_date,
                              });
                              const updatedGoals = await window.api.goals.listByClient(clientId);
                              setGoals(updatedGoals);
                            } catch (err) {
                              console.error('Failed to update goal status:', err);
                            }
                          }}
                          onFlagCheckpoint={async () => {
                            try {
                              await window.api.stagedGoals.create({
                                client_id: clientId,
                                goal_text: goal.goal_text,
                                goal_type: goal.goal_type,
                                category: goal.category || '',
                                rationale: '',
                                flagged_from_note_id: undefined,
                              });
                            } catch (err) {
                              console.error('Failed to flag goal for checkpoint:', err);
                            }
                          }}
                          onEditModal={!isEstablished ? () => openEditGoal(goal) : undefined}
                        />
                        </div>
                      ) : (
                        <CollapsedGoalCard
                          key={goal.id}
                          data={card}
                          fingerprint={generateGoalFingerprint(card.pattern_id, card.components, card.category)}
                          onClick={() => setExpandedGoalIdx(idx)}
                        />
                      );
                            })}
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                    )}
                  </div>
                )}

                {/* ── Inactive Goals — collapsed section ── */}
                {inactiveGoals.length > 0 && (
                  <div>
                    <button
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-gray-50 transition-colors"
                      onClick={() => setShowInactiveGoals(!showInactiveGoals)}
                    >
                      {showInactiveGoals ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      <CheckCircle size={12} className="text-green-500" />
                      Goals Met / Completed ({inactiveGoals.filter(g => g.status === 'met').length} met, {inactiveGoals.filter(g => g.status !== 'met').length} other)
                    </button>
                    {showInactiveGoals && (
                      <div className="divide-y divide-[var(--color-border)] bg-gray-50/50">
                        {inactiveGoals.map((goal) => {
                          const config = goalStatusConfig[goal.status];
                          const StatusIcon = config.icon;
                          const established = isEstablishedGoal(goal);
                          return (
                            <div key={goal.id} className={`px-4 py-2.5 opacity-75 ${established ? 'border-l-2 border-blue-200' : 'border-l-2 border-amber-200'}`}>
                              <div className="flex items-start justify-between gap-3">
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5 mb-0.5">
                                    {established && <Lock size={9} className="text-blue-400" />}
                                    <span className="badge bg-gray-100 text-gray-600 text-[10px] font-semibold">{goal.goal_type}</span>
                                    {goal.category && (
                                      <span className="badge bg-blue-50/60 text-blue-500 text-[10px]">{formatCategory(goal.category)}</span>
                                    )}
                                    <div className="relative inline-block">
                                      <button
                                        className={`badge text-[10px] cursor-pointer hover:opacity-80 transition-opacity ${config.className}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setGoalStatusMenuId(goalStatusMenuId === goal.id ? null : goal.id);
                                        }}
                                      >
                                        <StatusIcon size={9} className="mr-0.5" /> {config.label}
                                        <ChevronDown size={9} className="ml-0.5 opacity-60" />
                                      </button>
                                      {goalStatusMenuId === goal.id && (
                                        <div className="absolute left-0 top-full mt-1 z-50 bg-white rounded-lg shadow-lg border border-[var(--color-border)] py-1 min-w-[140px]">
                                          {(Object.entries(goalStatusConfig) as [GoalStatus, typeof config][]).map(([status, cfg]) => {
                                            const Icon = cfg.icon;
                                            return (
                                              <button
                                                key={status}
                                                className={`w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 hover:bg-gray-50 transition-colors ${goal.status === status ? 'font-semibold bg-gray-50' : ''}`}
                                                onClick={async (e) => {
                                                  e.stopPropagation();
                                                  setGoalStatusMenuId(null);
                                                  if (status === goal.status) return;
                                                  try {
                                                    await window.api.goals.update(goal.id, {
                                                      ...goal,
                                                      status,
                                                      met_date: status === 'met' ? new Date().toISOString().slice(0, 10) : goal.met_date,
                                                    });
                                                    const updatedGoals = await window.api.goals.listByClient(clientId);
                                                    setGoals(updatedGoals);
                                                  } catch (err) {
                                                    console.error('Failed to update goal status:', err);
                                                  }
                                                }}
                                              >
                                                <Icon size={12} /> {cfg.label}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                  <p className="text-xs text-[var(--color-text-secondary)]">{goal.goal_text}</p>
                                  {(goal.target_date || goal.met_date) && (
                                    <p className="text-[10px] text-[var(--color-text-tertiary)] mt-0.5">
                                      {goal.target_date && `Target: ${formatDate(goal.target_date)}`}
                                      {goal.met_date && <span className="ml-2 text-green-600 font-medium">Met: {formatDate(goal.met_date)}</span>}
                                    </p>
                                  )}
                                </div>
                                {!established && (
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button className="btn-ghost p-1" onClick={() => openEditGoal(goal)}>
                                      <Edit size={11} />
                                    </button>
                                    <button
                                      className="btn-ghost p-1 text-red-400 hover:text-red-600 hover:bg-red-50"
                                      title="Delete Goal"
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        if (!window.confirm('Delete this goal? This action cannot be undone.')) return;
                                        try {
                                          await window.api.goals.delete(goal.id);
                                          const updatedGoals = await window.api.goals.listByClient(clientId);
                                          setGoals(updatedGoals);
                                        } catch (err) {
                                          console.error('Failed to delete goal:', err);
                                        }
                                      }}
                                    >
                                      <Trash2 size={11} />
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
                </div>
              </div>

              {/* Progress over time — goals plus any skills / tasks tracked by hand */}
              <ProgressOverTime clientId={clientId} goals={[...allActiveGoals, ...inactiveGoals]} histories={goalHistories} />
            </div>
          </StoryBar>

          <StoryBar
            title="Documentation"
            icon={<FileText size={16} />}
            defaultExpanded
            stats={owedAll.length === 0 ? [{ label: '✓ All caught up', tone: 'green' as const }] : []}
            action={
              <div className="flex items-center gap-1.5">
                {/* The counts are the filters */}
                {owedAll.length > 0 && ([
                  ['all', 'To do', owedAll.length],
                  ['draft', 'Drafts', unsignedNotes.length],
                  ['new', 'Not started', missingNoteAppts.length],
                ] as const).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    className={`head-pill ${owedFilter === key ? 'on' : ''}`}
                    onClick={() => { setOwedFilter(key); setOwedShowAll(false); }}
                  >
                    {label}: {count}
                  </button>
                ))}
                <button className="head-link ml-1.5" onClick={() => { if (guardAction()) navigate(`/clients/${clientId}/note/new`); }}>
                  + Note
                </button>
              </div>
            }
          >
            <div>
              {/* What is owed: drafts to finish and visits with no note, in one sortable table */}
              {owedRows.length === 0 ? (
                <div className="px-4 py-4 text-sm text-[var(--color-text-secondary)] border-b border-[var(--color-border)]">
                  {owedAll.length === 0 ? 'No notes to finish.' : 'Nothing in this group.'}
                </div>
              ) : (
                <table className="w-full text-xs" data-owed-notes>
                  <thead>
                    <tr className="text-left text-[10.5px] uppercase tracking-wide text-[var(--color-text-secondary)] bg-gray-50/70 border-b border-[var(--color-border)]">
                      <th className="px-4 py-2 font-bold cursor-pointer select-none hover:text-[var(--color-text)]" onClick={() => sortOwed('date')}>Visit{owedArrow('date')}</th>
                      <th className="px-2 py-2 font-bold cursor-pointer select-none hover:text-[var(--color-text)]" onClick={() => sortOwed('status')}>Status{owedArrow('status')}</th>
                      <th className="px-2 py-2 font-bold cursor-pointer select-none hover:text-[var(--color-text)]" onClick={() => sortOwed('late')}>Late{owedArrow('late')}</th>
                      <th className="px-4 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {owedShown.map((row) => (
                      <tr
                        key={row.key}
                        className="border-b border-[var(--color-border)] hover:bg-gray-50"
                        onContextMenu={row.note ? (e) => { e.preventDefault(); setNoteContextMenu({ x: e.clientX, y: e.clientY, note: row.note! }); } : undefined}
                      >
                        <td className="px-4 py-2 whitespace-nowrap">
                          <span className="font-semibold text-[var(--color-text)]">
                            {new Date(row.date.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' })} {formatDate(row.date)}
                          </span>
                          {row.time && <span className="text-[var(--color-text-secondary)]"> · {fmtTime12(row.time)}</span>}
                        </td>
                        <td className="px-2 py-2">
                          {row.kind === 'draft' ? (
                            <button
                              type="button"
                              data-owed-draft
                              className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-blue-50 text-blue-700 font-bold px-2 py-0.5 hover:bg-blue-100 transition-colors"
                              title="Open this draft to finish it"
                              onClick={() => navigate(`/clients/${clientId}/note/${row.note!.id}`)}
                            >
                              <Edit size={12} /> Draft
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 rounded-md border-[1.5px] border-dashed border-amber-400 bg-white text-amber-700 font-bold pl-1.5 pr-2 py-0.5 hover:bg-amber-50 transition-colors"
                              title="Start this note (eval appointments and first visits open the evaluation)"
                              onClick={() => { void openAppointmentDoc(row.appt!, navigate); }}
                            >
                              <Plus size={12} strokeWidth={2.6} /> Not started
                            </button>
                          )}
                        </td>
                        <td className={`px-2 py-2 whitespace-nowrap ${row.late > NOTE_LATE_DAYS ? 'text-red-700 font-bold' : 'text-[var(--color-text-secondary)]'}`}>
                          {row.late === 0 ? 'today' : `${row.late} day${row.late === 1 ? '' : 's'}`}
                        </td>
                        <td className="px-4 py-1.5 text-right whitespace-nowrap">
                          {row.note && (
                            <button
                              className={`p-1 rounded ${deletingNoteId === row.note.id ? 'bg-red-600 text-white' : 'text-red-400 hover:text-red-600 hover:bg-red-50'}`}
                              title={deletingNoteId === row.note.id ? 'Click again to delete this draft' : 'Delete draft'}
                              onClick={() => handleDeleteNote(row.note!.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {owedRows.length > owedShown.length && (
                <button
                  className="w-full py-2 text-xs text-[var(--color-primary)] font-semibold hover:bg-gray-50 border-b border-[var(--color-border)]"
                  onClick={() => setOwedShowAll(true)}
                >
                  Show all {owedRows.length}
                </button>
              )}
              {progressRemaining !== null && (
                <div className="px-4 py-2 text-[11px] text-[var(--color-text-secondary)] border-b border-[var(--color-border)]">
                  Progress report {progressRemaining === 0 ? 'is due now' : `due in ${progressRemaining} visit${progressRemaining === 1 ? '' : 's'}`}
                </div>
              )}

              {/* What is finished: signed notes, folded away */}
              <div className="px-4 py-2.5">
                <div className="sub-head">
                  <button
                    type="button"
                    className="flex items-center gap-1.5 uppercase tracking-wide hover:underline"
                    onClick={() => setSignedOpen(!signedOpen)}
                    aria-expanded={signedOpen}
                  >
                    {signedOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    Signed notes
                    <span className="font-normal normal-case text-[var(--color-text-tertiary)]">({signedNotes.length})</span>
                  </button>
                  <span className="flex-1" />
                  {signedOpen && signedNotes.length > 0 && (
                    <>
                      {rangeSelect(docRange, (v) => setDocRange(v as 'all' | '365' | '90' | '30'))}
                      <button className="btn-secondary btn-sm gap-1.5" onClick={handleDownloadNotesPacket} title={`Download all ${signedNotes.length} signed note${signedNotes.length === 1 ? '' : 's'} as one PDF packet`}>
                        <Download size={14} /> Packet ({signedNotes.length})
                      </button>
                    </>
                  )}
                  <button className="text-xs font-semibold text-[var(--color-primary)] hover:underline" onClick={() => handleTabChange('billing')} title="Go to Billing">
                    {readySessions.length > 0 ? `${readySessions.length} to bill →` : 'Billing →'}
                  </button>
                </div>
                {signedOpen && (
                  <div className="mt-2 rounded-lg border border-[var(--color-border)] divide-y divide-[var(--color-border)] overflow-hidden">
                    {signedFiltered.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-[var(--color-text-secondary)]">
                        {signedNotes.length > 0 ? 'None in this time range.' : 'No signed notes yet.'}
                      </div>
                    ) : signedFiltered.map(renderSignedRow)}
                  </div>
                )}
              </div>
            </div>
          </StoryBar>
        </div>{/* end left 70% */}

        {/* RIGHT (30%): cert heatmap — replaces the appointments list (Q-B); day-click opens the linked note/eval */}
        <div>
          <CertHeatmap
            clientId={clientId}
            appointments={appointments}
            compliance={compliance}
            onOpenAppt={(appt) => {
              if (appt.evaluation_id) navigate(`/clients/${clientId}/eval/${appt.evaluation_id}`);
              else if (appt.note_id) navigate(`/clients/${clientId}/note/${appt.note_id}`);
            }}
            onComplianceChanged={() => loadData()}
            onAppointmentChanged={() => loadData()}
            onMoreOptions={(date, time, duration) => {
              setApptDraft({
                client_id: clientId,
                first_name: client.first_name,
                last_name: client.last_name,
                scheduled_date: date,
                scheduled_time: time,
                duration_minutes: duration,
                status: 'scheduled',
                session_type: 'visit',
              } as Partial<Appointment>);
              setApptModalOpen(true);
            }}
          />
        </div>
      </div>

      {/* (legacy appointments list removed — replaced by the cert heatmap in the right column) */}

      {/* Communication Log */}
      <ProFeatureGate feature="communication_log">
        <CommunicationLogSection clientId={clientId} />
      </ProFeatureGate>

      </>}

      {/* ══════════ BILLING TAB ══════════ */}
      {activeTab === 'billing' && <>

      {/* ══════════ COVERAGE ══════════ */}
      {client.insurance_payer && (
        <ProFeatureGate feature="insurance_billing">
          <CoverageSection client={client} onEditInsurance={() => setEditModalOpen(true)} />
        </ProFeatureGate>
      )}

      {/* ══════════ INSURANCE CLAIMS ══════════ */}
      {insuredChart && (
        <StoryBar icon={<FileText size={16} />} title="Insurance claims" stats={[]} defaultExpanded>
          <div className="bv p-3" style={{ paddingBottom: 12, maxWidth: 'none' }} data-testid="chart-claims">
            <BillingHome
              tab="insurance"
              clientId={clientId}
              params={claimQuery}
              go={claimGo}
              practice={practice}
              fees={feeSchedule}
              stripeConnected={false}
              reloadKey={invoices.length + billedNoteIds.size}
              guard={guardAction}
              onToast={(message) => setBillingToast(message)}
              onChanged={() => loadData({ background: true })}
              onOpenInvoice={() => {}}
            />
          </div>
        </StoryBar>
      )}

      {/* ══════════ DISCOUNTS & PACKAGES ══════════ */}
      <StoryBar
        icon={<Receipt size={16} />}
        title="Discounts & Packages"
        stats={activeDiscounts.length > 0 ? [{ label: `${activeDiscounts.length} active`, tone: 'green' as const }] : []}
        action={
          <button className="head-link" onClick={() => setShowDiscountModal(true)}>
            + Add
          </button>
        }
        expanded={discountsExpanded}
        onToggle={setDiscountsExpanded}
      >
        <div className="p-4">
            {activeDiscounts.map((disc) => (
              <div key={disc.id} className="mb-3 p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ClientDiscountBadge discount={disc} />
                    {disc.notes && (
                      <span className="text-xs text-[var(--color-text-secondary)]">{disc.notes}</span>
                    )}
                  </div>
                  <button
                    className="text-xs text-red-500 hover:text-red-700"
                    onClick={async () => {
                      await window.api.clientDiscounts.update(disc.id, { status: 'cancelled' });
                      loadData();
                    }}
                  >
                    Cancel
                  </button>
                </div>
                {(disc.discount_type === 'package' || disc.discount_type === 'flat_rate') && (
                  <div className="mt-2">
                    {(() => {
                      const total = disc.discount_type === 'package'
                        ? disc.total_sessions || 0
                        : disc.flat_rate_sessions || 0;
                      const used = disc.discount_type === 'package'
                        ? disc.sessions_used || 0
                        : disc.flat_rate_sessions_used || 0;
                      const pct = total > 0 ? (used / total) * 100 : 0;
                      return (
                        <div>
                          <div className="flex justify-between text-xs text-[var(--color-text-secondary)] mb-1">
                            <span>{used} of {total} sessions used</span>
                            <span>{total - used} remaining</span>
                          </div>
                          <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                              style={{ width: `${Math.min(100, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            ))}

            {clientDiscounts.filter(d => d.status !== 'active').length > 0 && (
              <div className="rounded-lg border border-[var(--color-border)] divide-y divide-[var(--color-border)]">
                {clientDiscounts.filter(d => d.status !== 'active').slice(0, 3).map(d => (
                  <div key={d.id} className="flex items-center justify-between px-4 py-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-[var(--color-text-secondary)]">{d.label || d.discount_type}</span>
                      <span className={`badge text-xs ${
                        d.status === 'exhausted' ? 'bg-gray-100 text-gray-600' :
                        d.status === 'expired' ? 'bg-amber-100 text-amber-700' :
                        'bg-red-100 text-red-600'
                      }`}>
                        {d.status}
                      </span>
                    </div>
                    <span className="text-xs text-[var(--color-text-secondary)]">
                      {d.created_at ? new Date(d.created_at).toLocaleDateString() : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {clientDiscounts.length === 0 && activeDiscounts.length === 0 && (
              <div className="rounded-lg border border-dashed border-[var(--color-border)] p-4 text-center text-sm text-[var(--color-text-secondary)]">
                No discounts or packages. Add one to offer special pricing.
              </div>
            )}
          </div>
      </StoryBar>

      {/* ══════════ BILLING (money in/out) ══════════ */}
      <StoryBar
        icon={<DollarSign size={16} />}
        title="Billing"
        defaultExpanded
        stats={[
          { label: `Balance ${formatCurrency(balanceDue)}`, tone: balanceDue > 0 ? ('amber' as const) : ('neutral' as const) },
          ...(totalPaid > 0 ? [{ label: `Collected ${formatCurrency(totalPaid)}`, tone: 'green' as const }] : []),
        ]}
        action={
          <button className="btn-primary btn-sm gap-1.5" onClick={() => { if (guardAction()) setShowInvoiceModal(true); }}>
            <Plus size={14} /> New Invoice
          </button>
        }
      >

        <div className="p-4">
          {/* secondary money actions */}
          <div className="flex items-center gap-2 mb-4">
            <button className="btn-secondary btn-sm gap-1.5" onClick={() => { if (guardAction()) navigate(`/billing?newPayment=${clientId}`); }}>
              <CreditCard size={14} /> Record Payment
            </button>
            <button className="btn-ghost btn-sm gap-1.5" onClick={() => { if (guardAction()) setShowCsvImportForClient(true); }}>
              <Upload size={14} /> Import CSV
            </button>
            {(payments.length > 0 || invoices.length > 0) && (
              <button
                className="btn-ghost btn-sm gap-1.5"
                onClick={() => { if (guardAction()) setMatchModal({}); }}
                title="Attach payments to invoices, or remove duplicate payments"
              >
                <Link2 size={14} /> Apply payments
              </button>
            )}
          </div>
          {paymentsMisaligned && (
            <div className="flex items-center gap-3 mb-3 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-800">
              <AlertTriangle size={15} className="shrink-0" />
              <span className="flex-1">
                {unattachedPayments.length > 0
                  ? `${formatCurrency(unattachedTotal)} in payments ${unattachedPayments.length !== 1 ? "aren't" : "isn't"} applied to any session yet, so the balance looks higher than it really is.`
                  : `Payments don't line up with sessions: ${formatCurrency(overpaidTotal)} is overpaid on one invoice while others still look unpaid.`}
              </span>
              <button className="btn-primary btn-sm shrink-0" onClick={() => { if (guardAction()) setMatchModal({}); }}>
                Fix it: apply oldest-first
              </button>
            </div>
          )}
          {/* (summary totals are baked into the Invoices / Payments column headers below) */}

          {/* (post-invoice banner removed — collect actions live on the Awaiting-payment cards) */}

          {/* (batch multi-select removed — per-invoice actions live on the pipeline cards) */}

          {/* ── Get-paid pipeline: Ready to invoice → Awaiting payment → Paid ── */}
          <div className="flex gap-2 overflow-x-auto pb-1">

            {/* Ready to invoice — every unbilled session: signed notes, drafts, calendar-only */}
            <div className="min-w-[160px] flex-1 bg-gray-50 border border-[var(--color-border)] rounded-lg p-1.5">
              <div className="pipe-head a">
                Ready to invoice <span className="ml-auto">{readyToInvoice.length}</span>
              </div>
              {readyToInvoice.length > 1 && (
                <button
                  className="w-full mb-1.5 px-2 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700"
                  onClick={() => { if (guardAction()) setShowInvoiceModal(true); }}
                >
                  Invoice all {readyToInvoice.length} sessions →
                </button>
              )}
              {readyToInvoice.length === 0 ? (
                insuredChart && readySessions.length > 0
                  ? <div className="text-[11px] text-[var(--color-text-tertiary)] px-1 py-2">Insurance visits are under Insurance claims, above.</div>
                  : <div className="flex items-center justify-center py-4 text-[var(--color-text-tertiary)] opacity-40" title="Every session is billed"><CheckCircle size={20} /></div>
              ) : <div className="max-h-72 overflow-y-auto">{readyToInvoice.map(renderReadyCard)}</div>}
            </div>

            {/* Awaiting payment — unpaid invoices */}
            <div className="min-w-[160px] flex-1 bg-gray-50 border border-[var(--color-border)] rounded-lg p-1.5">
              <div className="pipe-head b">
                Awaiting payment <span className="ml-auto">{balanceDue > 0 ? formatCurrency(balanceDue) : unpaidInvoices.length}</span>
              </div>
              {unpaidInvoices.length === 0 ? (
                <div className="text-[11px] text-[var(--color-text-tertiary)] px-1 py-2">Nothing outstanding</div>
              ) : unpaidInvoices.map((inv) => renderInvoiceCardP(inv, false))}
            </div>

            {/* Paid */}
            <div className="min-w-[160px] flex-1 bg-gray-50 border border-[var(--color-border)] rounded-lg p-1.5">
              <div className="pipe-head c">
                Paid <span className="ml-auto">{paidFiltered.length}</span>
                {rangeSelect(billRange, (v) => setBillRange(v as 'all' | '365' | '90' | '30'))}
              </div>
              {paidFiltered.length === 0 ? (
                <div className="text-[11px] text-[var(--color-text-tertiary)] px-1 py-2">{paidInvoices.length > 0 ? 'none in range' : 'No payments yet'}</div>
              ) : paidFiltered.map((inv) => renderInvoiceCardP(inv, true))}
            </div>

          </div>
        </div>
      </StoryBar>

      {/* ══════════ GENERATE & SEND (documents) ══════════ */}
      <StoryBar
        icon={<Send size={16} />}
        title="Generate & send"
        stats={[{ label: claimReadiness.ready && signedNotes.length > 0 ? 'Claim ready' : 'Claim: needs info', tone: claimReadiness.ready && signedNotes.length > 0 ? ('green' as const) : ('amber' as const) }]}
      >
        <div className="p-3 divide-y divide-[var(--color-border)]">
          <button
            className="w-full flex items-center gap-3 px-2 py-2.5 hover:bg-gray-50 rounded-lg text-left transition-colors"
            onClick={() => navigate(`/clients/${clientId}/superbill`)}
          >
            <FileText size={16} className="text-emerald-600 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-[var(--color-text)]">Superbill</div>
              <div className="text-xs text-[var(--color-text-secondary)]">Itemized visit receipt the client can self-submit to insurance</div>
            </div>
            <ChevronRight size={15} className="text-[var(--color-text-tertiary)] shrink-0" />
          </button>
          <button
            className="w-full flex items-center gap-3 px-2 py-2.5 hover:bg-gray-50 rounded-lg text-left transition-colors"
            onClick={() => { if (guardAction()) setShowStatementModal(true); }}
          >
            <Receipt size={16} className="text-emerald-600 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-[var(--color-text)]">Account Statement</div>
              <div className="text-xs text-[var(--color-text-secondary)]">Charges &amp; payments with running balance for a date range</div>
            </div>
            <ChevronRight size={15} className="text-[var(--color-text-tertiary)] shrink-0" />
          </button>
          <button
            className="w-full flex items-center gap-3 px-2 py-2.5 hover:bg-gray-50 rounded-lg text-left transition-colors"
            onClick={() => { if (guardAction()) setShowGfeModal(true); }}
          >
            <Shield size={16} className="text-emerald-600 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-[var(--color-text)]">Good Faith Estimate</div>
              <div className="text-xs text-[var(--color-text-secondary)]">Up-front cost estimate for self-pay clients (No Surprises Act)</div>
            </div>
            <ChevronRight size={15} className="text-[var(--color-text-tertiary)] shrink-0" />
          </button>
          <button
            className="w-full flex items-center gap-3 px-2 py-2.5 hover:bg-gray-50 rounded-lg text-left transition-colors disabled:opacity-60"
            onClick={() => setShowReadinessDialog(true)}
            disabled={generatingCMS1500}
          >
            {generatingCMS1500 ? <Loader2 size={16} className="animate-spin text-emerald-600 shrink-0" /> : <ClipboardList size={16} className="text-emerald-600 shrink-0" />}
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-[var(--color-text)] flex items-center gap-1.5">
                Claim Preview (CMS-1500)
                <span className={`w-2 h-2 rounded-full ${claimReadiness.ready && signedNotes.length > 0 ? 'bg-emerald-400' : 'bg-red-400'}`} />
              </div>
              <div className="text-xs text-[var(--color-text-secondary)]">Generate a CMS-1500 claim form to submit to the payer</div>
            </div>
            <ChevronRight size={15} className="text-[var(--color-text-tertiary)] shrink-0" />
          </button>
        </div>
      </StoryBar>

      {/* CMS-1500 now saves directly via dialog — no preview needed */}
      </>}

      {/* ══════════ DOCUMENTS TAB ══════════ */}
      {activeTab === 'documents' && <>

      {/* ══════════ ORDERS & CERTIFICATIONS ══════════ */}
      <SectionCard
        icon={<ClipboardList size={18} />}
        title="Orders & Certifications"
        actions={
          // A plain button: the app opens its own file window. (A hidden file input here used to
          // open a second file window first, whose choice was thrown away.)
          <button
            type="button"
            className="btn-primary btn-sm gap-1.5"
            onClick={() => handleUploadDocument({
              category: 'signed_poc' as ClientDocumentCategory,
              physician_name: client.referring_physician || undefined,
              received_date: new Date().toISOString().split('T')[0],
            })}
          >
            <Upload size={14} /> Upload POC
          </button>
        }
      >
        <div className="p-5">
          {/* Current POC Status Card */}
          {(() => {
            const today = new Date().toISOString().split('T')[0];
            const pocDocs = documents.filter(
              (d) => (d.category === 'signed_poc' || d.category === 'recertification') && !d.deleted_at
            ).sort((a, b) => (b.certification_period_end || '').localeCompare(a.certification_period_end || ''));
            const currentPoc = pocDocs[0];

            const daysBetween = (d1: string, d2: string) => {
              const a = new Date(d1 + 'T00:00:00');
              const b = new Date(d2 + 'T00:00:00');
              return Math.ceil((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24));
            };

            const pocStatus = !currentPoc ? 'missing'
              : currentPoc.certification_period_end && currentPoc.certification_period_end < today ? 'expired'
              : currentPoc.certification_period_end && daysBetween(today, currentPoc.certification_period_end) <= 30 ? 'expiring'
              : 'current';

            return (
              <div className="mb-5">
                <div className={`flex items-start gap-3 p-4 rounded-lg border ${
                  pocStatus === 'current' ? 'border-emerald-200 bg-emerald-50/50' :
                  pocStatus === 'expiring' ? 'border-orange-200 bg-orange-50/50' :
                  'border-red-200 bg-red-50/50'
                }`}>
                  <span className={`status-dot mt-1.5 ${
                    pocStatus === 'current' ? 'status-dot--good' :
                    pocStatus === 'expiring' ? 'status-dot--attention' :
                    'status-dot--urgent'
                  }`} />
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-[var(--color-text)]">
                      {pocStatus === 'current' && 'Current POC on file'}
                      {pocStatus === 'expiring' && `POC expiring in ${currentPoc ? daysBetween(today, currentPoc.certification_period_end) : 0} days`}
                      {pocStatus === 'expired' && 'POC expired'}
                      {pocStatus === 'missing' && 'No POC on file'}
                    </p>
                    {currentPoc && (
                      <div className="text-xs text-[var(--color-text-secondary)] mt-1 space-y-0.5">
                        {currentPoc.certification_period_start && currentPoc.certification_period_end && (
                          <p>Certification Period: {formatDate(currentPoc.certification_period_start)} — {formatDate(currentPoc.certification_period_end)}</p>
                        )}
                        {currentPoc.physician_name && <p>Physician: {currentPoc.physician_name}</p>}
                        {currentPoc.received_date && <p>Received: {formatDate(currentPoc.received_date)}</p>}
                      </div>
                    )}
                    {pocStatus === 'missing' && (
                      <p className="text-xs text-[var(--color-text-secondary)] mt-1">
                        Upload a signed Plan of Care to begin tracking certifications.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Certification History */}
          {(() => {
            const certDocs = documents.filter(
              (d) => (d.category === 'signed_poc' || d.category === 'recertification') && !d.deleted_at
            ).sort((a, b) => (b.certification_period_end || '').localeCompare(a.certification_period_end || ''));

            if (certDocs.length === 0) {
              return (
                <div className="py-6 text-center text-sm text-[var(--color-text-secondary)]">
                  No certification documents uploaded yet.
                </div>
              );
            }

            return (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">Certification History</h3>
                {certDocs.map((doc) => (
                  <div key={doc.id} className="flex items-center justify-between p-3 rounded-lg bg-gray-50 hover:bg-gray-100 transition-colors">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText size={16} className="text-[var(--color-text-secondary)] shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--color-text)]">
                          {doc.category === 'signed_poc' ? 'Signed POC' : 'Recertification'}
                          {doc.physician_name && ` — ${doc.physician_name}`}
                        </p>
                        <div className="flex items-center gap-3 mt-0.5 text-xs text-[var(--color-text-secondary)]">
                          {doc.certification_period_start && doc.certification_period_end && (
                            <span>{formatDate(doc.certification_period_start)} to {formatDate(doc.certification_period_end)}</span>
                          )}
                          {doc.sent_date && <span>Sent: {formatDate(doc.sent_date)}</span>}
                          {doc.received_date && <span>Received: {formatDate(doc.received_date)}</span>}
                        </div>
                      </div>
                    </div>
                    <button className="btn-ghost btn-sm" onClick={() => handleOpenDocument(doc.id)}>
                      <Eye size={14} />
                    </button>
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      </SectionCard>

        <div className="relative">
        <SectionCard
          icon={<FolderOpen size={18} />}
          title="Documents"
          count={documents.length}
          actions={
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn-secondary btn-sm gap-1.5"
                onClick={() => setShowSendDocs(true)}
                title="Email documents (GFE, intake, superbill, statements) to this client"
              >
                <Mail size={14} /> Send to client
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm gap-1.5"
                onClick={() => setShowIntakeFax(true)}
                title="Fax the blank intake packet to this client, with their name and DOB on it"
                data-testid="chart-fax-intake"
              >
                <Printer size={14} /> Fax intake
              </button>
              {/* A plain upload is always filed as Other; the kind can be changed on its row
                  afterwards. It must never pick up signed-plan-of-care details from Upload POC. */}
              <button
                type="button"
                className="btn-primary btn-sm gap-1.5"
                onClick={() => handleUploadDocument({ category: 'other' as ClientDocumentCategory })}
              >
                <Upload size={14} /> Upload
              </button>
            </div>
          }
        >

          {/* Category filter */}
          <div className="flex items-center gap-2 px-6 py-3 border-b border-[var(--color-border)] bg-gray-50/50">
            <span className="text-xs text-[var(--color-text-secondary)]">Filter:</span>
            {['all', 'physician_order', 'signed_poc', 'recertification', 'prior_authorization', 'intake_form', 'good_faith_estimate', 'correspondence', 'discharge_summary', 'other'].map((cat) => (
              <button
                key={cat}
                className={`text-xs px-2 py-1 rounded transition-colors ${
                  docCategoryFilter === cat
                    ? 'bg-[var(--color-primary)] text-white'
                    : 'bg-white border border-gray-200 text-[var(--color-text-secondary)] hover:bg-gray-100'
                }`}
                onClick={() => setDocCategoryFilter(cat)}
              >
                {cat === 'all' ? 'All' : (CLIENT_DOCUMENT_CATEGORY_LABELS as any)[cat] || cat}
              </button>
            ))}
          </div>

          {/* Document list */}
          <div className="divide-y divide-[var(--color-border)]">
            {documents
              .filter((d) => docCategoryFilter === 'all' || d.category === docCategoryFilter)
              .map((doc) => {
                const IconComp = getFileIcon(doc.file_type);
                return (
                  <div key={doc.id} className="flex items-center gap-3 px-6 py-3 hover:bg-gray-50 transition-colors">
                    <IconComp size={18} className="text-[var(--color-text-secondary)] shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[var(--color-text)] truncate">
                        {doc.original_name}
                        {doc.edited_from_id ? (
                          <span className="ml-2 align-middle text-[10px] font-semibold rounded-full px-2 py-0.5 bg-[var(--color-primary)]/10 text-[var(--color-primary-dark)]" title={`Made in the PDF editor from “${documents.find((d) => d.id === doc.edited_from_id)?.original_name || 'an earlier document'}”. The original is kept as it was.`}>
                            Edited copy
                          </span>
                        ) : null}
                      </p>
                      <p className="text-xs text-[var(--color-text-secondary)]">
                        {(CLIENT_DOCUMENT_CATEGORY_LABELS as any)[doc.category] || doc.category}
                        {/* The physician and certification dates belong to a signed plan of care only. */}
                        {(doc.category === 'signed_poc' || doc.category === 'recertification') && doc.physician_name ? ` · ${doc.physician_name}` : ''}
                        {(doc.category === 'signed_poc' || doc.category === 'recertification') && doc.certification_period_start && doc.certification_period_end
                          ? ` · ${formatDate(doc.certification_period_start)} – ${formatDate(doc.certification_period_end)}`
                          : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <select
                        className="text-xs border border-gray-200 rounded px-1.5 py-1 bg-white text-[var(--color-text-secondary)] max-w-[11rem]"
                        title="Change what kind of document this is"
                        aria-label={`Kind of document for ${doc.original_name}`}
                        value={doc.category}
                        onChange={(e) => handleChangeDocumentKind(doc.id, e.target.value as ClientDocumentCategory)}
                      >
                        {!(doc.category in CLIENT_DOCUMENT_CATEGORY_LABELS) && <option value={doc.category}>{doc.category}</option>}
                        {Object.entries(CLIENT_DOCUMENT_CATEGORY_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </select>
                      <button
                        className="btn-ghost p-1.5"
                        title="Open"
                        onClick={() => handleOpenDocument(doc.id)}
                      >
                        <Eye size={14} />
                      </button>
                      <button
                        className={`btn-ghost p-1.5 ${deletingDocId === doc.id ? 'bg-red-600 text-white rounded' : 'text-red-500 hover:text-red-700'}`}
                        title="Delete"
                        onClick={() => handleDeleteDocument(doc.id)}
                      >
                        {deletingDocId === doc.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                      </button>
                    </div>
                  </div>
                );
              })}
            {documents.filter((d) => docCategoryFilter === 'all' || d.category === docCategoryFilter).length === 0 && (
              <div className="px-6 py-8 text-center text-[var(--color-text-secondary)] text-sm">
                <Upload size={24} className="mx-auto mb-2 text-[var(--color-text-tertiary)] opacity-40" />
                {docCategoryFilter !== 'all'
                  ? 'No documents in this category.'
                  : 'Drag and drop files here, or click Upload above.'}
              </div>
            )}
          </div>
        </SectionCard>
        </div>
      </>}

      {/* ══════════ DISCOUNT MODAL ══════════ */}
      {showDiscountModal && (
        <ClientDiscountModal
          isOpen={showDiscountModal}
          onClose={() => setShowDiscountModal(false)}
          onSave={() => loadData()}
          clientId={clientId}
          clientHasInsurance={Boolean(client?.insurance_payer)}
          existingDiscounts={activeDiscounts}
        />
      )}


      {/* Edit Client Modal */}
      <ClientFormModal
        isOpen={editModalOpen}
        onClose={() => { setEditModalOpen(false); setHighlightSections([]); }}
        client={client}
        onSave={handleClientSaved}
        onDischarge={() => navigate(`/clients/${client.id}/note/new`, {
          state: { noteMode: 'discharge', standalone: true }
        })}
        highlightSections={highlightSections}
      />

      {/* Goal Modal (for editing single goals) */}
      <GoalFormModal
        isOpen={goalModalOpen}
        onClose={() => {
          setGoalModalOpen(false);
          setEditingGoal(null);
        }}
        clientId={clientId}
        goal={editingGoal}
        onSave={handleGoalSaved}
        discipline={client.discipline}
      />

      {/* Goal Builder Modal (for adding multiple goals with CLOF/target) */}
      <GoalBuilderModal
        isOpen={goalBuilderOpen}
        onClose={() => setGoalBuilderOpen(false)}
        clientId={clientId}
        discipline={client.discipline}
        onGoalsSaved={() => {
          window.api.goals.listByClient(clientId).then(setGoals).catch(console.error);
        }}
      />

      {/* CMS-1500 Readiness Dialog */}
      <ClaimReadinessDialog
        isOpen={showReadinessDialog}
        onClose={() => setShowReadinessDialog(false)}
        readiness={claimReadiness}
        onGenerate={handleGenerateCMS1500}
        generating={generatingCMS1500}
      />

      {/* CSV Import for this client */}
      {client && (
        <CSVPaymentImportModal
          isOpen={showCsvImportForClient}
          onClose={() => setShowCsvImportForClient(false)}
          onComplete={() => {
            loadData();
            offerPaymentMatch("Your imported payments aren't applied to any sessions yet. Here's how they'd land, oldest sessions first.");
          }}
          clients={[]}
          fixedClientId={client.id}
          fixedClientName={`${client.first_name} ${client.last_name}`}
        />
      )}

      {/* Invoice Modal */}
      {showInvoiceModal && client && (
        <InvoiceModal
          isOpen={showInvoiceModal}
          onClose={() => { setShowInvoiceModal(false); setEditingInvoice(null); }}
          onSave={async (invoice) => {
            setShowInvoiceModal(false);
            setEditingInvoice(null);
            const invoicesData = await window.api.invoices.list({ clientId });
            setInvoices(invoicesData);
            if (!editingInvoice) {
              setBillingToast('Invoice created');
              offerPaymentMatch("This client has payments that could cover the sessions on the invoice you just created. Here's how they'd land, oldest sessions first.");
              // Check if Stripe is connected to offer payment link
              try {
                const hasSk = await window.api.secureStorage.exists('stripe_secret_key');
                if (hasSk && invoice.status !== 'paid') {
                  setNewlyCreatedInvoice(invoice);
                }
              } catch { /* no stripe */ }
            } else {
              setBillingToast('Invoice updated');
            }
          }}
          clients={client ? [client] : []}
          entities={entities}
          feeSchedule={feeSchedule}
          invoice={editingInvoice || undefined}
          preSelectedClientId={client.id}
        />
      )}

      {/* Good Faith Estimate Modal */}
      {showGfeModal && client && (
        <GoodFaithEstimateModal
          isOpen={showGfeModal}
          onClose={() => setShowGfeModal(false)}
          client={client}
          feeSchedule={feeSchedule}
          onGenerated={() => {
            // Refresh documents list
            window.api.documents.list({ clientId }).then(setDocuments).catch(() => {});
          }}
        />
      )}

      {/* Account Statement — pick a date range, generate the charges/payments/balance PDF */}
      {showStatementModal && client && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowStatementModal(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-sm mx-4 p-5">
            <h3 className="text-lg font-semibold text-[var(--color-text)] mb-1">Account Statement</h3>
            <p className="text-sm text-[var(--color-text-secondary)] mb-4">
              Lists charges (sessions) and payments with a running balance for the period.
            </p>
            <div className="grid grid-cols-2 gap-3 mb-4">
              <div>
                <label className="label text-xs">From</label>
                <input type="date" className="input w-full" value={stmtStart} onChange={(e) => setStmtStart(e.target.value)} />
              </div>
              <div>
                <label className="label text-xs">To</label>
                <input type="date" className="input w-full" value={stmtEnd} onChange={(e) => setStmtEnd(e.target.value)} />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setShowStatementModal(false)}>Cancel</button>
              <button className="btn-primary gap-1.5" onClick={handleGenerateStatement} disabled={stmtBusy}>
                <Receipt size={14} /> {stmtBusy ? 'Generating…' : 'Generate PDF'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fax the intake packet to the client */}
      {client && (
        <IntakeFaxModal
          isOpen={showIntakeFax}
          onClose={() => setShowIntakeFax(false)}
          clientId={clientId}
          clientName={`${client.first_name} ${client.last_name}`}
          clientFax={client.fax || ''}
          onSent={() => { loadData({ background: true }); }}
        />
      )}

      {/* Send Documents (bulk email to client) */}
      {client && (
        <SendDocumentsModal
          isOpen={showSendDocs}
          onClose={() => setShowSendDocs(false)}
          clientId={clientId}
          clientFirstName={client.first_name}
          clientEmail={client.email}
          documents={documents}
          invoices={invoices}
          onSent={({ count, to, skipped }) => {
            const base = `Emailed ${count} document${count !== 1 ? 's' : ''} to ${to}`;
            setBillingToast(skipped.length ? `${base} · ${skipped.length} skipped` : base);
          }}
        />
      )}

      {/* Fax Send Modal */}
      <FaxSendModal
        isOpen={showFaxModal}
        onClose={() => { setShowFaxModal(false); setFaxDocumentId(undefined); setFaxDocType(undefined); }}
        clientId={client?.id}
        documentId={faxDocumentId}
        docType={faxDocType}
        referringPhysicianId={client?.referring_physician_id}
        referringPhysicianName={client?.referring_physician}
        referringFax={client?.referring_fax}
        onSent={() => {
          if (clientId) {
            window.api.fax.getOutboundByClient(clientId).then(setFaxTracking).catch(() => {});
          }
        }}
      />

      {/* Match unattached payments ↔ invoices; remove duplicates */}
      {client && matchModal && (
        <MatchPaymentsModal
          isOpen
          clientId={client.id}
          intro={matchModal.intro}
          onClose={() => setMatchModal(null)}
          onApplied={({ matched, removed, moved, split }) => {
            const parts = moved !== undefined
              ? [`applied oldest-first`, split ? `${split} split across invoices` : ''].filter(Boolean)
              : [matched ? `${matched} matched` : '', removed ? `${removed} removed` : ''].filter(Boolean);
            setBillingToast(parts.length ? `Payments: ${parts.join(', ')}` : 'No changes');
            loadData();
          }}
          onRecordNew={matchModal.recordInvoiceId ? () => setRecordPaymentInvoiceId(matchModal.recordInvoiceId!) : undefined}
          onDataChanged={() => loadData()}
        />
      )}

      {/* Inline record-payment (Billing pipeline → Awaiting card) */}
      {client && (
        <PaymentModal
          isOpen={recordPaymentInvoiceId !== null}
          clients={[client]}
          invoices={invoices}
          preselectedClientId={client.id}
          preselectedInvoiceId={recordPaymentInvoiceId || undefined}
          onSave={() => { setRecordPaymentInvoiceId(null); setBillingToast('Payment recorded'); loadData(); }}
          onClose={() => setRecordPaymentInvoiceId(null)}
        />
      )}

      {/* Full appointment form — heatmap quick-add "More options" (recurring / eval / contract) */}
      {client && (
        <AppointmentModal
          isOpen={apptModalOpen}
          onClose={() => { setApptModalOpen(false); setApptDraft(null); }}
          onSave={handleSaveAppt}
          onSaveBatch={handleSaveApptBatch}
          appointment={apptDraft as Appointment | null}
          defaultDate={apptDraft?.scheduled_date}
          defaultTime={apptDraft?.scheduled_time}
        />
      )}

      {/* Email a note / eval / invoice to the client */}
      <EmailComposeModal
        isOpen={!!emailModal}
        onClose={() => setEmailModal(null)}
        heading={emailModal?.kind === 'invoice' ? 'Email invoice to client' : emailModal?.kind === 'eval' ? 'Email evaluation to client' : 'Email note to client'}
        attachmentLabel={emailModal?.label}
        defaultTo={emailModal?.to || ''}
        defaultCc={emailModal?.cc || ''}
        defaultSubject={emailModal?.subject || ''}
        defaultBody={emailModal?.body || ''}
        onSend={handleSendEmail}
        onConfigureEmail={() => navigate('/settings?section=email')}
      />

      {/* Recert popup — the re-eval form over the chart, so starting / finishing a recert never leaves it.
          The panel's transform keeps the form's own fixed pieces (section outline, toast, sign and fax
          dialogs) inside the panel. */}
      {recertPopup && createPortal(
        <div className="fixed inset-0 z-40 bg-slate-900/50 flex items-center justify-center p-3" data-recert-popup>
          <div className="relative w-[min(1240px,100%)] h-full max-h-[96vh] rounded-2xl overflow-hidden shadow-2xl bg-[var(--color-bg,#f1f5f9)]" style={{ transform: 'translateZ(0)' }}>
            <EvalFormPage
              key={recertPopup.evalId ?? `new-${recertPopup.date ?? ''}`}
              embed={{
                clientId,
                evalId: recertPopup.evalId,
                reassessment: recertPopup.evalId == null,
                date: recertPopup.date,
                onClose: closeRecertPopup,
              }}
            />
          </div>
        </div>,
        document.body,
      )}

      {/* Trial Expired Modal */}
      {showExpiredModal && <TrialExpiredModal onClose={dismissExpiredModal} />}

      {/* Header overflow (⋯) menu — Discharge / Reactivate / Remove */}
      {headerMenu && (
        <ContextMenu
          x={headerMenu.x}
          y={headerMenu.y}
          items={[
            ...(client.status !== 'discharged'
              ? [{ label: 'Discharge Client', icon: <LogOut size={14} />, onClick: () => navigate(`/clients/${client.id}/note/new`, { state: { noteMode: 'discharge', standalone: true } }) }]
              : [{ label: 'Reactivate Client', icon: <Archive size={14} />, onClick: handleReactivate }]),
            ...(canRemoveClient
              ? [{ label: 'Remove Client', icon: <Trash2 size={14} />, className: 'text-red-600', dividerBefore: true, onClick: () => { if (window.confirm('Remove this client? No clinical records exist, and this cannot be undone.')) handleRemoveClient(); } }]
              : []),
          ] as ContextMenuItem[]}
          onClose={() => setHeaderMenu(null)}
        />
      )}
      {/* Right-click context menus (Phase C) */}
      {noteContextMenu && (
        <ContextMenu
          x={noteContextMenu.x}
          y={noteContextMenu.y}
          items={getNoteContextMenuItems(noteContextMenu.note)}
          onClose={() => setNoteContextMenu(null)}
        />
      )}
      {evalContextMenu && (
        <ContextMenu
          x={evalContextMenu.x}
          y={evalContextMenu.y}
          items={getEvalContextMenuItems(evalContextMenu.eval)}
          onClose={() => setEvalContextMenu(null)}
        />
      )}
    </div>
  );
};

export default ClientDetailPage;
