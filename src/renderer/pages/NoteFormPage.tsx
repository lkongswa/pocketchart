import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useParams, useNavigate, useLocation, useBlocker, useSearchParams } from 'react-router-dom';
import { useSectionColor } from '../hooks/useSectionColor';
import {
  ArrowLeft,
  FileText,
  Clock,
  Save,
  CheckCircle,
  PanelRightOpen,
  PanelRightClose,
  BookOpen,
  Target,
  History,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Plus,
  X,
  PenLine,
  Trash2,
  Receipt,
  DollarSign,
  CreditCard,
  Flag,
  TrendingUp,
  ClipboardCheck,
  LogOut,
  Archive,
  AlertTriangle,
  Download,
  Eye,
} from 'lucide-react';
import type { Client, Note, Goal, GoalStatus, Discipline, SOAPSection, NoteFormat, CptLine, PlaceOfService, ContractedEntity, EntityFeeSchedule, StagedGoal, ProgressReportGoalStatus, ProgressReportData, ComplianceTracking, VisitType, Evaluation, NoteMode, DischargeData, DischargeGoalStatus, DischargeReason, DischargeRecommendation, EpisodeSummary, MeasurementType } from '../../shared/types';
import { getPatternCategories } from '../../shared/goal-patterns';
import { NOTE_FORMAT_SECTIONS, PROGRESS_REPORT_GOAL_STATUS_LABELS, DISCHARGE_REASON_LABELS, DISCHARGE_GOAL_STATUS_LABELS, DISCHARGE_RECOMMENDATION_LABELS, MEASUREMENT_TYPE_LABELS } from '../../shared/types';
import { formatMetricValue, stripGoalConditionTail } from '../../shared/compose-goal-text';
import MeasurementChips from '../components/MeasurementChips';
import GoalProgressBar from '../components/GoalProgressBar';
import GoalProgressTimeline from '../components/GoalProgressTimeline';
import { METRIC_OPTIONS, calculateProgress, getMetricDirection } from '../../shared/goal-metrics';
import type { ValidationIssue, ValidationFixes } from '../../shared/types/validation';
import SignConfirmDialog from '../components/SignConfirmDialog';
import AmendmentList from '../components/AmendmentList';
import { EvalAmendStart } from '../components/EvalDateCorrection';
import { openPdf } from '../components/pdf/openPdf';
import type { NoteAmendment, NoteAmendResult, ClientStatus } from '../../shared/types';
import { starterDxOptions } from '../../shared/icd10Data';
import { checkDxCode, dxProblemText } from '../../shared/dxCheck';
import FaxPrompt from '../components/FaxPrompt';
import CptCombobox from '../components/CptCombobox';
import { validateEightMinuteRule, appliesTo as eightMinRuleApplies, formatIndicatorSummary, calculateTreatmentMinutes, checkSlp2027Units } from '../../shared/eightMinuteRule';
import { retiredSlpCodeNoticeForLines } from '../../shared/slpCodes2027';
import SlpCodeHelper from '../components/SlpCodeHelper';
import { checkDisciplineCptMismatch, formatMismatchWarning } from '../../shared/cptDisciplineMap';
import { getContextCategories } from '../../shared/clinicalContext';

import { billingReturn, placeOfNote, useScrollToSign, type Landed } from '../components/billing/backToBilling';
import { errorText } from '../components/billing/billingView';
import { PLACE_OF_SERVICE_OPTIONS, parseModifiers, effectivePayer, hasInsuranceOnFile, type PayerChoice } from '../../shared/billingOptions';
import ModifierChips from '../components/ModifierChips';
import { splitVisitCharge, withTherapyModifier } from '../../shared/claimChecks';
import WhoPaysField from '../components/WhoPaysField';
import AbnSheetModal from '../components/AbnSheetModal';
import PriceInput from '../components/PriceInput';
import NoteBankPopover from '../components/NoteBankPopover';
import SmartTextarea from '../components/SmartTextarea';
import LookBack from '../components/LookBack';
import { NO_PRIOR_DOCS, addText as addPriorText, evalSources, lastFrequency, loadPriorDocs, mergeSources, reportSources, type PriorDocs } from '../utils/lookBack';

import QuickChips, { type ExtraChip } from '../components/QuickChips';
import { useTier } from '../hooks/useTier';

// ── Helpers ──

function todayISO(): string {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

function nowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function addMinutesToTime(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + minutes;
  const newH = Math.floor(total / 60) % 24;
  const newM = total % 60;
  return `${String(newH).padStart(2, '0')}:${String(newM).padStart(2, '0')}`;
}

function calculateUnits(timeIn: string, timeOut: string): number {
  if (!timeIn || !timeOut) return 0;
  const [hIn, mIn] = timeIn.split(':').map(Number);
  const [hOut, mOut] = timeOut.split(':').map(Number);
  const totalMinutes = hOut * 60 + mOut - (hIn * 60 + mIn);
  if (totalMinutes <= 0) return 0;
  return Math.ceil(totalMinutes / 15);
}

function formatDate(dateStr: string): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ── Component ──

export default function NoteFormPage() {
  const { id: clientId, noteId } = useParams<{ id: string; noteId?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const sectionColor = useSectionColor();
  const { isPro } = useTier();
  const isEditing = Boolean(noteId);
  // Opened from Billing: every way out of the note goes back there, pointing at this visit.
  const returnTo = billingReturn(location.state);
  const toBilling = (landed: Landed, to = returnTo || '/billing?tab=insurance') => navigate(to, { state: { landed } });
  const goHome = (savedId?: number | null) => {
    if (returnTo) { if (savedId) toBilling({ noteId: savedId }); else navigate(returnTo); } else navigate(`/clients/${clientId}`);
  };

  // Appointment context passed from calendar or discharge navigation
  const apptState = (location.state as {
    appointmentId?: number;
    appointmentDate?: string;
    appointmentTime?: string;
    appointmentDuration?: number;
    noteMode?: NoteMode;
    standalone?: boolean;
  }) || {};

  // Started from "Discharge Client": a discharge with no visit. (A saved one says so in its discharge_data.)
  const startedStandalone = apptState.standalone === true && apptState.noteMode === 'discharge';
  const [searchParams] = useSearchParams();
  const queryType = searchParams.get('type'); // 'progress_report' | 'discharge' | null

  // Appointment ID from state (calendar click) or query param (pipeline "Write Note")
  const appointmentId = apptState.appointmentId || (searchParams.get('appointmentId') ? parseInt(searchParams.get('appointmentId')!, 10) : undefined);
  const appointmentIdRef = useRef<number | undefined>(appointmentId);
  appointmentIdRef.current = appointmentId;

  // Data
  const [client, setClient] = useState<Client | null>(null);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [recentNotes, setRecentNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  useScrollToSign(location.state, !loading);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [signDialogOpen, setSignDialogOpen] = useState(false);
  const [signDialogIssues, setSignDialogIssues] = useState<ValidationIssue[]>([]);

  // Form state — pre-fill from appointment context if available
  const [dateOfService, setDateOfService] = useState(apptState.appointmentDate || todayISO());
  const [timeIn, setTimeIn] = useState(apptState.appointmentTime || '');
  const [timeOut, setTimeOut] = useState(
    apptState.appointmentTime && apptState.appointmentDuration
      ? addMinutesToTime(apptState.appointmentTime, apptState.appointmentDuration)
      : ''
  );
  const [cptLines, setCptLines] = useState<CptLine[]>([{ code: '', units: 1 }]);
  const [subjective, setSubjective] = useState('');
  const [objective, setObjective] = useState('');
  const [assessment, setAssessment] = useState('');
  const [plan, setPlan] = useState('');
  const [goalsAddressed, setGoalsAddressed] = useState<number[]>([]);
  // Per-session goal performance (the value addressed this visit), keyed by goal id.
  // Persisted on the note as goal_progress JSON; committed to goal_progress_history on sign.
  const [sessionProgress, setSessionProgress] = useState<import('../../shared/types').SessionGoalProgressMap>({});
  // Which goal rows have their progress-bar/trend detail expanded (compact list = collapsed by default).
  const [expandedGoalRows, setExpandedGoalRows] = useState<number[]>([]);
  const toggleGoalRowExpand = (goalId: number) =>
    setExpandedGoalRows((prev) => prev.includes(goalId) ? prev.filter(id => id !== goalId) : [...prev, goalId]);
  const [signatureImage, setSignatureImage] = useState('');
  const [signatureTyped, setSignatureTyped] = useState('');
  const [existingSignedAt, setExistingSignedAt] = useState('');
  // Amending a signed note: the reason comes first, then the note opens for editing and is
  // signed again. Nothing is saved until then.
  const [amendReason, setAmendReason] = useState<string | null>(null);
  const [askAmendReason, setAskAmendReason] = useState(false);
  const [amendments, setAmendments] = useState<NoteAmendment[]>([]);
  /** The form as it stood when the amendment was started (to tell what, if anything, changed). */
  const amendStart = useRef<{ all: string; billing: string; date: string } | null>(null);
  const amending = Boolean(existingSignedAt) && amendReason !== null;
  /** Signed and not being amended: read-only. */
  const locked = Boolean(existingSignedAt) && !amending;
  // V2/V3 Billing fields
  const [placeOfService, setPlaceOfService] = useState<PlaceOfService>('11');
  const [cptModifiers, setCptModifiers] = useState<string[]>([]);
  const [chargeAmount, setChargeAmount] = useState<number>(0);
  // The billing codes a signed note was opened with. Its saved charge stays unless they change.
  const signedCptKeyRef = useRef<string | null>(null);
  // Who pays for this visit (only asked when the patient has insurance on file).
  // null = not chosen: the visit follows the patient, i.e. insurance.
  const [payerChoice, setPayerChoice] = useState<PayerChoice | null>(null);
  const [abnOnFile, setAbnOnFile] = useState(false);
  const [abnDate, setAbnDate] = useState('');
  const [abnCarriedOver, setAbnCarriedOver] = useState(false);
  const [claimFormMade, setClaimFormMade] = useState(false);
  /** When a claim form was made from this note before it was signed. It doesn't count. */
  const [earlyClaimForm, setEarlyClaimForm] = useState('');
  const [showAbnSheet, setShowAbnSheet] = useState(false);
  const [payerError, setPayerError] = useState('');

  // Practice info (for validation)
  const [practiceInfo, setPracticeInfo] = useState<{ license_number?: string; npi?: string } | null>(null);

  // Contracted entity state
  const [isContractedVisit, setIsContractedVisit] = useState(false);
  const [entityId, setEntityId] = useState<number | null>(null);
  const [entities, setEntities] = useState<ContractedEntity[]>([]);
  const [entityFeeSchedule, setEntityFeeSchedule] = useState<EntityFeeSchedule[]>([]);
  const [rateOverride, setRateOverride] = useState<number | null>(null);
  const [rateOverrideReason, setRateOverrideReason] = useState('');
  const [noteType, setNoteType] = useState('');
  const [nonBilling, setNonBilling] = useState(false);
  const [patientName, setPatientName] = useState('');

  // UI state
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [expandedNoteIds, setExpandedNoteIds] = useState<Set<number>>(new Set());

  // Note format
  const [noteFormat, setNoteFormat] = useState<NoteFormat>('SOAP');

  // Note bank popover state
  const [noteBankOpen, setNoteBankOpen] = useState<SOAPSection | null>(null);

  // Delete state
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Post-sign state
  const [justSigned, setJustSigned] = useState(false);
  const [savedNoteId, setSavedNoteId] = useState<number | null>(null);

  // Look back (progress reports): what the client's evals and earlier progress reports
  // said in the sections this report shares with them.
  const [priorDocs, setPriorDocs] = useState<PriorDocs>(NO_PRIOR_DOCS);
  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    loadPriorDocs(parseInt(clientId, 10), { noteId: noteId ? parseInt(noteId, 10) : null })
      .then((docs) => { if (!cancelled) setPriorDocs(docs); })
      .catch(() => { /* look-back is optional — the form works without it */ });
    return () => { cancelled = true; };
  }, [clientId, noteId]);
  // Source of truth for "which note row is this form writing to". A ref (not state) so
  // autosave, Save Draft and Sign never miss an id that was just created, and a promise
  // chain so two saves can't both see "no id yet" and each create a note.
  const noteIdRef = useRef<number | null>(null);
  const saveChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const persistNote = useCallback((noteData: Partial<Note>): Promise<number | null> => {
    const run = async (): Promise<number | null> => {
      if (noteIdRef.current) {
        await window.api.notes.update(noteIdRef.current, noteData);
        return noteIdRef.current;
      }
      const created = await window.api.notes.create(noteData as any);
      if (!created?.id) return null;
      noteIdRef.current = created.id;
      setSavedNoteId(created.id);
      if (appointmentIdRef.current) {
        try { await window.api.appointments.linkNote(appointmentIdRef.current, created.id); } catch (err) {
          console.error('Failed to link note to appointment:', err);
        }
      }
      return created.id;
    };
    const next = saveChainRef.current.then(run, run);
    saveChainRef.current = next.catch(() => {});
    return next;
  }, []);
  const [showProNudge, setShowProNudge] = useState(false);
  const [showFaxPrompt, setShowFaxPrompt] = useState(false);

  // Autosave state
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [lastAutoSaved, setLastAutoSaved] = useState<string | null>(null);
  const [creatingInvoice, setCreatingInvoice] = useState(false);
  const [generatingSuperbill, setGeneratingSuperbill] = useState(false);
  /** Where this visit is in Billing once it is signed: "Insurance, under Needs claim". */
  const [billingPlace, setBillingPlace] = useState('');
  const [existingInvoice, setExistingInvoice] = useState<{ invoice_id: number; invoice_number: string; status: string } | null>(null);

  // Refs for textareas (for cursor insertion)
  const subjectiveRef = useRef<HTMLTextAreaElement>(null);
  const objectiveRef = useRef<HTMLTextAreaElement>(null);
  const assessmentRef = useRef<HTMLTextAreaElement>(null);
  const planRef = useRef<HTMLTextAreaElement>(null);

  // Refs for note bank buttons (positioning)
  const subjectiveBtnRef = useRef<HTMLButtonElement>(null);
  const objectiveBtnRef = useRef<HTMLButtonElement>(null);
  const assessmentBtnRef = useRef<HTMLButtonElement>(null);
  const planBtnRef = useRef<HTMLButtonElement>(null);

  // Staged goals state
  const [stagedGoals, setStagedGoals] = useState<StagedGoal[]>([]);
  const [showStagedForm, setShowStagedForm] = useState(false);
  const [stagedGoalText, setStagedGoalText] = useState('');
  const [stagedGoalType, setStagedGoalType] = useState<'STG' | 'LTG'>('STG');
  const [stagedGoalCategory, setStagedGoalCategory] = useState('');
  const [stagedGoalRationale, setStagedGoalRationale] = useState('');
  const [patternCategories, setPatternCategories] = useState<string[]>([]);
  const [treatmentPlanSummary, setTreatmentPlanSummary] = useState<{ treatmentPlan: string; frequencyDuration: string } | null>(null);

  // Note mode state (replaces isProgressReport boolean)
  // Priority: standalone discharge > query param > default soap
  const initialNoteMode: NoteMode = startedStandalone ? 'discharge'
    : (queryType === 'progress_report' || queryType === 'discharge') ? queryType
    : 'soap';
  const [noteMode, setNoteMode] = useState<NoteMode>(initialNoteMode);
  const isProgressReport = noteMode === 'progress_report';
  // Look back only offers documents dated on or before this one.
  const lookBackRange = { onOrBefore: dateOfService };
  const lastFreq = isProgressReport ? lastFrequency(priorDocs, lookBackRange) : null;
  const isDischarge = noteMode === 'discharge';
  // Any signed note on this page can be amended: a visit note, a progress report or a discharge
  // summary. (What an amendment of the last two does with goals and the client is in noteAmend.ts.)
  const canAmend = Boolean(existingSignedAt) && savedNoteId != null;
  /** What this note is called in the amendment wording. */
  const noteWord = isProgressReport ? 'progress report' : isDischarge ? 'discharge summary' : 'note';
  // After an amendment is signed: what happened to the goals on the chart, and (discharge
  // summaries) the question whether the client should be active or discharged.
  const [amendGoalNotice, setAmendGoalNotice] = useState<string[]>([]);
  const [askClientStatus, setAskClientStatus] = useState(false);

  // The amendments already signed for this note.
  useEffect(() => {
    if (!existingSignedAt || savedNoteId == null) { setAmendments([]); return; }
    let cancelled = false;
    window.api.notes.listAmendments(savedNoteId)
      .then((rows) => { if (!cancelled) setAmendments(rows || []); })
      .catch(() => { /* the list is extra; the note still shows */ });
    return () => { cancelled = true; };
  }, [savedNoteId, Boolean(existingSignedAt)]);

  // "Amend" on the chart's menu opens the note with the reason asked straight away.
  const amendAsked = useRef(false);
  useEffect(() => {
    if (loading || amendAsked.current || !canAmend) return;
    if ((location.state as { amend?: boolean } | null)?.amend) {
      amendAsked.current = true;
      setAskAmendReason(true);
    }
  }, [loading, canAmend]);

  // Addressed goal categories for Quick Chips intelligence
  const addressedCategories = useMemo(() => {
    if (!goals || goalsAddressed.length === 0) return [];
    return [...new Set(
      goals
        .filter(g => goalsAddressed.includes(g.id))
        .map(g => g.category)
        .filter(Boolean)
    )];
  }, [goals, goalsAddressed]);

  // Context-aware categories from client diagnosis + age
  const contextCategories = useMemo(() => {
    if (!client) return [];
    return getContextCategories({
      dob: client.dob,
      primaryDxCode: client.primary_dx_code,
      secondaryDx: client.secondary_dx,
      discipline: client.discipline,
    });
  }, [client?.dob, client?.primary_dx_code, client?.secondary_dx, client?.discipline]);

  // Combined priority: addressed goals first, then diagnosis/age context
  const combinedPriority = useMemo(() => {
    const combined = [...addressedCategories];
    for (const cat of contextCategories) {
      if (!combined.some(c => c.toLowerCase() === cat.toLowerCase())) {
        combined.push(cat);
      }
    }
    return combined;
  }, [addressedCategories, contextCategories]);

  // Goal-derived Objective chips: one per active goal. Clicking inserts a
  // skilled-language, goal-directed scaffold and marks the goal as addressed.
  const goalObjectiveChips = useMemo<ExtraChip[]>(() => {
    return goals
      .filter((g) => g.status === 'active')
      .map((g) => {
        const { core, withPerformance } = goalObjectiveText(g, client?.discipline);
        return {
          key: g.id,
          label: core,
          phrase: withPerformance(goalPerformanceBlank(g.measurement_type, g.instrument)),
          title: `Insert goal-directed text + mark this goal as addressed:\n${g.goal_text}`,
        };
      });
  }, [goals, client?.discipline]);

  // Discharge state
  const [dischargeData, setDischargeData] = useState<DischargeData>({
    discharge_reason: 'goals_met' as DischargeReason,
    discharge_reason_detail: '',
    start_of_care: '',
    discharge_date: '',
    total_visits: 0,
    frequency_per_week: null,
    duration_weeks: null,
    frequency_notes: '',
    primary_dx: '',
    discipline: '',
    prior_level_of_function: '',
    current_level_of_function: '',
    recommendations: [],
    referral_to: '',
    return_to_therapy_if: '',
    equipment_details: '',
    additional_recommendations: '',
    is_standalone: startedStandalone,
  });
  const isStandaloneDischarge = startedStandalone || (isDischarge && dischargeData.is_standalone === true);
  const [dischargeGoals, setDischargeGoals] = useState<{
    goal_id: number;
    goal_text_snapshot: string;
    goal_type: string;
    status_at_report: string;
    performance_data: string;
    clinical_notes: string;
    is_new_goal: boolean;
    is_staged_promotion: boolean;
    staged_goal_id: number | null;
    baseline_snapshot: number;
    target_snapshot: number;
    measurement_type?: MeasurementType;
    current_value?: string;
    current_numeric?: number;
    baseline_value_snapshot?: string;
    target_value_snapshot?: string;
  }[]>([]);
  const [complianceData, setComplianceData] = useState<ComplianceTracking | null>(null);
  const [progressReportGoals, setProgressReportGoals] = useState<{
    goal_id: number;
    goal_text_snapshot: string;
    goal_type: string;
    status_at_report: ProgressReportGoalStatus;
    performance_data: string;
    clinical_notes: string;
    is_new_goal: boolean;
    is_staged_promotion: boolean;
    staged_goal_id: number | null;
    baseline_snapshot: number;
    target_snapshot: number;
    measurement_type?: MeasurementType;
    current_value?: string;
    current_numeric?: number;
    baseline_value_snapshot?: string;
    target_value_snapshot?: string;
  }[]>([]);
  const [goalHistories, setGoalHistories] = useState<Record<number, import('../../shared/types').GoalProgressEntry[]>>({});
  const [clinicalSummary, setClinicalSummary] = useState('');
  const [continuedTreatmentJustification, setContinuedTreatmentJustification] = useState('');
  const [planOfCareUpdate, setPlanOfCareUpdate] = useState('');
  const [prFrequencyPerWeek, setPrFrequencyPerWeek] = useState<number | null>(null);
  const [prDurationWeeks, setPrDurationWeeks] = useState<number | null>(null);

  // ── Data Loading ──

  const loadData = useCallback(async () => {
    if (!clientId) return;
    try {
      setLoading(true);
      const cid = parseInt(clientId, 10);

      // One appointment = one note: if this appointment already has a note, open it
      // instead of starting a second one.
      if (!noteId && appointmentId) {
        try {
          const appts = await window.api.appointments.list({ clientId: cid });
          const appt = appts.find((a: any) => a.id === appointmentId);
          if (appt?.note_id) {
            const existing = await window.api.notes.get(appt.note_id).catch(() => null);
            if (existing && !existing.deleted_at) {
              navigate(`/clients/${clientId}/note/${appt.note_id}`, { replace: true, state: location.state });
              return;
            }
          }
          // A new note starts with the visit's answer to "who pays".
          if (appt) {
            setPayerChoice(appt.payer_type === 'insurance' || appt.payer_type === 'private' ? appt.payer_type : null);
            setAbnOnFile(!!appt.abn_on_file);
            setAbnDate(appt.abn_date || '');
            // Opened from a list that only knows which visit it is: the note takes the visit's day and time.
            if (!apptState.appointmentDate) {
              setDateOfService(appt.scheduled_date);
              if (appt.scheduled_time) {
                setTimeIn(appt.scheduled_time);
                if (appt.duration_minutes) setTimeOut(addMinutesToTime(appt.scheduled_time, appt.duration_minutes));
              }
            }
          }
        } catch { /* fall through to a new note */ }
      }

      const [clientData, goalsData, notesData, entitiesData, noteFormatVal, stagedGoalsData, complianceResult, practiceData] = await Promise.all([
        window.api.clients.get(cid),
        window.api.goals.listByClient(cid),
        window.api.notes.listByClient(cid),
        window.api.contractedEntities.list().catch(() => [] as ContractedEntity[]),
        window.api.settings.get('note_format').catch(() => null),
        window.api.stagedGoals.listByClient(cid),
        window.api.compliance.getByClient(cid).catch(() => null),
        window.api.practice.get().catch(() => null),
      ]);
      if (practiceData) setPracticeInfo(practiceData);

      if (noteFormatVal) setNoteFormat(noteFormatVal as NoteFormat);
      setStagedGoals(stagedGoalsData);
      setComplianceData(complianceResult);

      setEntities(entitiesData);

      setClient(clientData);
      setGoals(goalsData);

      // Load cross-session progress history for all goals so the trend (lookback panel,
      // Goals Addressed timeline) is available the moment the note opens.
      try {
        const goalIds = (goalsData as Goal[]).map((g) => g.id);
        if (goalIds.length) {
          const histories = await window.api.goals.getProgressHistoryBatch(goalIds);
          setGoalHistories((prev) => ({ ...prev, ...histories }));
        }
      } catch { /* trend is non-critical */ }

      // Derive categories from goal patterns
      setPatternCategories(getPatternCategories(clientData.discipline as Discipline));

      // Load latest eval's treatment plan for header context
      try {
        const evals = await window.api.evaluations.listByClient(cid) as Evaluation[];
        const signedEvals = evals.filter(e => e.signed_at).sort((a, b) =>
          new Date(b.eval_date).getTime() - new Date(a.eval_date).getTime()
        );
        const latestEval = signedEvals[0] || evals.sort((a, b) =>
          new Date(b.eval_date).getTime() - new Date(a.eval_date).getTime()
        )[0];
        if (latestEval?.content) {
          const parsed = JSON.parse(latestEval.content);
          if (parsed.treatment_plan || parsed.frequency_duration) {
            setTreatmentPlanSummary({
              treatmentPlan: parsed.treatment_plan || '',
              frequencyDuration: parsed.frequency_duration || '',
            });
          }
        }
      } catch { /* eval lookup not critical */ }

      // Sort notes by date descending, take last 3
      const sortedNotes = notesData.sort(
        (a: Note, b: Note) =>
          new Date(b.date_of_service).getTime() - new Date(a.date_of_service).getTime()
      );
      setRecentNotes(sortedNotes.slice(0, 3));

      // Pre-fill CPT code from client defaults
      if (!isEditing) {
        setCptLines([{ code: clientData.default_cpt_code || '', units: 1 }]);
        // Place of service + modifiers: client setup first, else carry over from the last note
        const lastNote = notesData
          .slice()
          .sort((a: Note, b: Note) => new Date(b.date_of_service).getTime() - new Date(a.date_of_service).getTime())[0];
        const pos = clientData.default_place_of_service || lastNote?.place_of_service || '11';
        setPlaceOfService(pos as PlaceOfService);
        const clientMods = parseModifiers(clientData.default_modifiers);
        // GN, GO or GP goes on by itself, from the client's discipline.
        setCptModifiers(withTherapyModifier(clientMods.length ? clientMods : parseModifiers(lastNote?.cpt_modifiers), clientData.discipline));
        // Pre-fill signature from settings
        const [sigName, sigCreds, sigImage] = await Promise.all([
          window.api.settings.get('signature_name'),
          window.api.settings.get('signature_credentials'),
          window.api.settings.get('signature_image'),
        ]);
        const typed = [sigName, sigCreds].filter(Boolean).join(', ');
        setSignatureTyped(typed);
        if (sigImage) setSignatureImage(sigImage);
      }

      // If editing, load the note
      if (noteId) {
        setSavedNoteId(parseInt(noteId, 10));
        noteIdRef.current = parseInt(noteId, 10);
        // Check if this note already has an invoice
        try {
          const invoiceStatuses = await window.api.invoices.noteStatuses();
          const noteIdNum = parseInt(noteId, 10);
          if (invoiceStatuses[noteIdNum]) {
            setExistingInvoice(invoiceStatuses[noteIdNum]);
          }
        } catch {}
        const note = await window.api.notes.get(parseInt(noteId, 10));
        setDateOfService(note.date_of_service || todayISO());
        setTimeIn(note.time_in || '');
        setTimeOut(note.time_out || '');
        // Load CPT lines with backward compatibility
        let loadedCptLines: CptLine[] = [];
        try {
          const parsed = JSON.parse(note.cpt_codes || '[]');
          if (Array.isArray(parsed) && parsed.length > 0) loadedCptLines = parsed;
        } catch {}
        if (loadedCptLines.length === 0 && note.cpt_code) {
          loadedCptLines = [{ code: note.cpt_code, units: note.units || 1 }];
        }
        if (loadedCptLines.length > 0) setCptLines(loadedCptLines);
        signedCptKeyRef.current = note.signed_at && loadedCptLines.length > 0 ? JSON.stringify(loadedCptLines) : null;
        setSubjective(note.subjective || '');
        setObjective(note.objective || '');
        setAssessment(note.assessment || '');
        setPlan(note.plan || '');
        try {
          const parsedGoals = JSON.parse(note.goals_addressed || '[]');
          setGoalsAddressed(parsedGoals);
        } catch {
          setGoalsAddressed([]);
        }
        try {
          const parsedProgress = JSON.parse(note.goal_progress || '{}');
          setSessionProgress(parsedProgress && typeof parsedProgress === 'object' ? parsedProgress : {});
        } catch {
          setSessionProgress({});
        }
        setExistingSignedAt(note.signed_at || '');
        setPayerChoice(note.payer_type === 'insurance' || note.payer_type === 'private' ? note.payer_type : null);
        setAbnOnFile(!!note.abn_on_file);
        setAbnDate(note.abn_date || '');
        setClaimFormMade(!!note.on_claim_form);
        setEarlyClaimForm(note.early_claim_form || '');
        // For unsigned drafts with no saved signature, pre-fill from settings
        if (note.signature_image) {
          setSignatureImage(note.signature_image);
          setSignatureTyped(note.signature_typed || '');
        } else if (!note.signed_at) {
          const [sigNameEdit, sigCredsEdit, sigImageEdit] = await Promise.all([
            window.api.settings.get('signature_name'),
            window.api.settings.get('signature_credentials'),
            window.api.settings.get('signature_image'),
          ]);
          const typedEdit = [sigNameEdit, sigCredsEdit].filter(Boolean).join(', ');
          setSignatureTyped(note.signature_typed || typedEdit);
          if (sigImageEdit) setSignatureImage(sigImageEdit);
        } else {
          setSignatureTyped(note.signature_typed || '');
        }
        // V2/V3 Billing fields
        setPlaceOfService((note.place_of_service as PlaceOfService) || '11');
        setChargeAmount(note.charge_amount || 0);
        try {
          const saved = parseModifiers(note.cpt_modifiers);
          // An insurance draft with none gets GN, GO or GP, like a new note. A signed note is shown as signed.
          const fill = !note.signed_at && saved.length === 0 && note.note_type !== 'non_billing'
            && effectivePayer(note.payer_type, hasInsuranceOnFile(clientData)) === 'insurance';
          setCptModifiers(fill ? withTherapyModifier(saved, clientData.discipline) : saved);
        } catch {
          setCptModifiers([]);
        }
        // Entity fields
        if (note.entity_id) {
          setIsContractedVisit(true);
          setEntityId(note.entity_id);
          setPatientName(note.patient_name || '');
          setRateOverride(note.rate_override ?? null);
          setRateOverrideReason(note.rate_override_reason || '');
          setNoteType(note.note_type || '');
          // Load fee schedule for entity
          try {
            const fees = await window.api.contractedEntities.listFeeSchedule(note.entity_id);
            setEntityFeeSchedule(fees);
          } catch {}
        }

        // Progress report fields
        if (note.note_type === 'progress_report') {
          setNoteMode('progress_report');
          try {
            const prData: ProgressReportData = JSON.parse(note.progress_report_data || '{}');
            setClinicalSummary(prData.clinical_summary || '');
            setContinuedTreatmentJustification(prData.continued_treatment_justification || '');
            setPlanOfCareUpdate(prData.plan_of_care_update || '');
            setPrFrequencyPerWeek(prData.frequency_per_week ?? null);
            setPrDurationWeeks(prData.duration_weeks ?? null);
          } catch {}
          try {
            const prGoals = await window.api.progressReportGoals.listByNote(parseInt(noteId, 10));
            const mappedPrGoals = prGoals.map((g: any) => ({
              goal_id: g.goal_id,
              goal_text_snapshot: g.goal_text_snapshot,
              goal_type: g.goal_type || 'STG',
              status_at_report: g.status_at_report,
              performance_data: g.performance_data || '',
              clinical_notes: g.clinical_notes || '',
              is_new_goal: g.is_new_goal || false,
              is_staged_promotion: g.is_staged_promotion || false,
              staged_goal_id: g.staged_goal_id || null,
              baseline_snapshot: g.baseline_snapshot ?? 0,
              target_snapshot: g.target_snapshot ?? 0,
              measurement_type: g.measurement_type || 'percentage',
              current_value: g.current_value || '',
              current_numeric: g.current_numeric ?? 0,
              baseline_value_snapshot: g.baseline_value_snapshot || '',
              target_value_snapshot: g.target_value_snapshot || '',
            }));
            setProgressReportGoals(mappedPrGoals);
            // Load progress histories
            try {
              const goalIds = mappedPrGoals.map((g: any) => g.goal_id);
              const histories = await window.api.goals.getProgressHistoryBatch(goalIds);
              setGoalHistories(histories);
            } catch { /* not critical */ }
          } catch {}
        }

        // Discharge fields
        if (note.note_type === 'discharge') {
          setNoteMode('discharge');
          try {
            const dcData: DischargeData = JSON.parse(note.discharge_data || '{}');
            setDischargeData(dcData);
          } catch {}
          try {
            const dcGoals = await window.api.progressReportGoals.listByNote(parseInt(noteId, 10));
            const mappedDcGoals = dcGoals.map((g: any) => ({
              goal_id: g.goal_id,
              goal_text_snapshot: g.goal_text_snapshot,
              goal_type: g.goal_type || 'STG',
              status_at_report: g.status_at_report || '',
              performance_data: g.performance_data || '',
              clinical_notes: g.clinical_notes || '',
              is_new_goal: false,
              is_staged_promotion: false,
              staged_goal_id: null,
              baseline_snapshot: g.baseline_snapshot ?? 0,
              target_snapshot: g.target_snapshot ?? 0,
              measurement_type: g.measurement_type || 'percentage',
              current_value: g.current_value || '',
              current_numeric: g.current_numeric ?? 0,
              baseline_value_snapshot: g.baseline_value_snapshot || '',
              target_value_snapshot: g.target_value_snapshot || '',
            }));
            setDischargeGoals(mappedDcGoals);
            // Load progress histories
            try {
              const goalIds = mappedDcGoals.map((g: any) => g.goal_id);
              const histories = await window.api.goals.getProgressHistoryBatch(goalIds);
              setGoalHistories(histories);
            } catch { /* not critical */ }
          } catch {}
        }
      }
    } catch (err) {
      console.error('Failed to load data:', err);
    } finally {
      setLoading(false);
    }
  }, [clientId, noteId, isEditing]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  // What a blank charge will bill: each code's price from the fee schedule.
  const [feeList, setFeeList] = useState<any[]>([]);
  useEffect(() => { window.api.feeSchedule.list().then((f: any[]) => setFeeList(f || [])).catch(() => { /* the hint is optional */ }); }, []);
  const feeHint = useMemo(() => {
    if (chargeAmount > 0) return null;
    const lines = cptLines.filter((l) => l.code?.trim() && l.code.trim().length >= 4).map((l) => ({ code: l.code.trim().toUpperCase(), units: Number(l.units) || 1 }));
    if (lines.length === 0) return null;
    const each = splitVisitCharge({ charge_amount: 0 }, lines as any, feeList as any);
    const total = Math.round(each.reduce((a, b) => a + b, 0) * 100) / 100;
    if (total <= 0) return null;
    const usd = (n: number) => '$' + (Number.isInteger(n) ? String(n) : n.toFixed(2));
    const parts = lines.map((l, i) => l.code + ' ' + (each[i] > 0 ? usd(each[i]) : 'no price')).join(' + ');
    return { total: total.toFixed(2), text: usd(total) + ' from your fee schedule' + (lines.length > 1 ? ' (' + parts + ')' : '') + '. Type an amount to charge something else.' };
  }, [chargeAmount, cptLines, feeList]);

  // ── Auto-populate charge amount from fee schedule ──
  useEffect(() => {
    const validLines = cptLines.filter(l => l.code?.trim() && l.code.trim().length >= 4);
    if (validLines.length === 0) return;
    // A signed note keeps the charge it was signed with, so amending it does not
    // quietly re-price it from today's fee schedule.
    if (signedCptKeyRef.current !== null && JSON.stringify(cptLines) === signedCptKeyRef.current) return;

    (async () => {
      try {
        const fees = await window.api.feeSchedule.list();
        let total = 0;
        let anyMatch = false;
        for (const line of cptLines) {
          const code = line.code?.trim();
          if (!code || code.length < 4) continue;
          const match = fees
            .filter((f: any) => f.cpt_code === code)
            .sort((a: any, b: any) => String(b.effective_date || '').localeCompare(String(a.effective_date || '')))[0];
          if (match && match.amount) {
            total += match.amount * (line.units || 1);
            anyMatch = true;
          }
        }
        if (anyMatch) {
          setChargeAmount(Math.round(total * 100) / 100);
        }
      } catch {
        // Silently fail - fee schedule lookup is optional
      }
    })();
  }, [cptLines]);

  // ── Who pays ──
  const payerInsured = hasInsuranceOnFile(client);
  const payerShown: PayerChoice = effectivePayer(payerChoice, payerInsured);
  // What goes into every save. Left out entirely for a patient without insurance, so nothing is stored.
  const payerPayload = (): Partial<Note> => (payerInsured && !isContractedVisit
    ? {
        payer_type: payerChoice,
        abn_on_file: payerChoice === 'private' && abnOnFile ? 1 : 0,
        abn_date: payerChoice === 'private' && abnOnFile && abnDate ? abnDate : null,
      }
    : {});
  const payerPayloadRef = useRef<() => Partial<Note>>(payerPayload);
  payerPayloadRef.current = payerPayload;

  // A signed note is locked, but who pays is billing information and can still be corrected:
  // it is saved straight away (and written to the audit log) instead of with the note.
  const savePayerOnSignedNote = async (next: PayerChoice | null, abn: boolean, date: string) => {
    if (!existingSignedAt || !noteId) return;
    try {
      await window.api.notes.setPayer(parseInt(noteId, 10), {
        payer_type: next,
        abn_on_file: next === 'private' && abn,
        abn_date: next === 'private' && abn && date ? date : null,
      });
      setPayerError('');
      setToast(next === 'private' ? 'Marked private pay' : 'Marked for the insurance claim');
    } catch (err: any) {
      setPayerError(err?.message || 'Could not change who pays for this visit.');
    }
  };

  const handlePayerChange = async (next: PayerChoice) => {
    let abn = abnOnFile;
    let date = abnDate;
    // A private-pay visit starts with the ABN already on record for this patient, if there is one.
    if (next === 'private' && !abn && client) {
      try {
        const last = await window.api.appointments.lastAbn(client.id);
        if (last?.abn_date) { abn = true; date = last.abn_date; setAbnCarriedOver(true); }
      } catch { /* leave it unticked */ }
    }
    setPayerChoice(next);
    setAbnOnFile(abn);
    setAbnDate(date);
    setFormSaved(false);
    await savePayerOnSignedNote(next, abn, date);
  };

  const handleAbnChange = async (on: boolean, date: string) => {
    setAbnOnFile(on);
    setAbnDate(date);
    setAbnCarriedOver(false);
    setFormSaved(false);
    await savePayerOnSignedNote(payerChoice, on, date);
  };

  // ── Unsaved changes detection ──
  const hasFormContent = Boolean(
    subjective.trim() || objective.trim() || assessment.trim() || plan.trim()
  );

  // Track if form has been saved
  const [formSaved, setFormSaved] = useState(false);
  const hasUnsavedChanges = hasFormContent && !formSaved;

  // Save on window close (fire-and-forget, don't block close)
  useEffect(() => {
    const handler = () => {
      if (hasUnsavedChanges && !existingSignedAt) {
        performAutoSaveRef.current();
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasUnsavedChanges, existingSignedAt]);

  // Keep a ref to the latest performAutoSave so useBlocker can call it
  const performAutoSaveRef = useRef<() => Promise<void>>(async () => {});

  // What an amendment can change, as text, to tell whether anything was changed.
  const amendBillingSnapshot = () => JSON.stringify({
    cptLines: cptLines.filter((l) => l.code.trim()), cptModifiers, placeOfService, chargeAmount, entityId, rateOverride,
  });
  /** A report's goal rows: only what an amendment can change in them. */
  const reportGoalsPayload = (rows: Array<{ goal_id: number; status_at_report: string; performance_data: string; clinical_notes: string; current_value?: string; current_numeric?: number }>) =>
    rows.map((g) => ({
      goal_id: g.goal_id, status_at_report: g.status_at_report, performance_data: g.performance_data,
      clinical_notes: g.clinical_notes, current_value: g.current_value || '', current_numeric: g.current_numeric ?? 0,
    }));
  const amendSnapshot = () => JSON.stringify({
    subjective, objective, assessment, plan, dateOfService, timeIn, timeOut, goalsAddressed, sessionProgress,
    rateOverrideReason, patientName, billing: amendBillingSnapshot(),
    report: isProgressReport
      ? { clinicalSummary, continuedTreatmentJustification, planOfCareUpdate, prFrequencyPerWeek, prDurationWeeks, goals: reportGoalsPayload(progressReportGoals) }
      : isDischarge ? { dischargeData, goals: reportGoalsPayload(dischargeGoals) } : null,
  });
  const amendDirty = amending && amendStart.current !== null && amendSnapshot() !== amendStart.current.all;
  const startAmending = (reason: string) => {
    amendStart.current = { all: amendSnapshot(), billing: amendBillingSnapshot(), date: dateOfService };
    setAskAmendReason(false);
    setJustSigned(false);
    setAmendGoalNotice([]);
    setAmendReason(reason);
  };

  // Block React Router navigation and auto-save before leaving
  const noteBlocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      ((hasUnsavedChanges && !existingSignedAt) || amendDirty) && currentLocation.pathname !== nextLocation.pathname
  );

  useEffect(() => {
    if (noteBlocker.state === 'blocked') {
      if (existingSignedAt) {
        // Amending: nothing is saved until the amendment is signed.
        if (window.confirm('Leave without signing the amendment? Your changes will not be saved.')) noteBlocker.proceed();
        else noteBlocker.reset();
        return;
      }
      performAutoSaveRef.current().then(() => {
        noteBlocker.proceed();
      }).catch(() => {
        noteBlocker.proceed();
      });
    }
  }, [noteBlocker]);

  // ── Autosave (debounced 3s) ──
  const performAutoSave = useCallback(async () => {
    if (!clientId || !client || existingSignedAt) return;
    if (!subjective.trim() && !objective.trim() && !assessment.trim() && !plan.trim()) return;

    try {
      const filteredCptLines = cptLines.filter(l => l.code.trim());
      const noteData: Partial<Note> = {
        client_id: parseInt(clientId, 10),
        date_of_service: dateOfService,
        time_in: timeIn,
        time_out: timeOut,
        units: filteredCptLines.reduce((sum, l) => sum + (l.units || 0), 0),
        cpt_code: filteredCptLines[0]?.code || '',
        cpt_codes: JSON.stringify(filteredCptLines),
        cpt_modifiers: JSON.stringify(cptModifiers),
        place_of_service: placeOfService,
        charge_amount: chargeAmount,
        ...payerPayloadRef.current(),
        subjective,
        objective,
        assessment,
        plan,
        goals_addressed: JSON.stringify(goalsAddressed),
        goal_progress: JSON.stringify(sessionProgress),
        signature_image: '',
        signature_typed: '',
        signed_at: '',
        entity_id: isContractedVisit ? entityId ?? undefined : undefined,
        rate_override: isContractedVisit ? rateOverride ?? undefined : undefined,
        rate_override_reason: isContractedVisit ? rateOverrideReason : '',
        note_type: noteMode !== 'soap' ? noteMode as Note['note_type'] : (isContractedVisit ? noteType as Note['note_type'] : 'soap' as Note['note_type']),
        progress_report_data: isProgressReport ? JSON.stringify({
          clinical_summary: clinicalSummary,
          continued_treatment_justification: continuedTreatmentJustification,
          frequency_per_week: prFrequencyPerWeek,
          duration_weeks: prDurationWeeks,
          plan_of_care_update: planOfCareUpdate,
          report_period_start: complianceData?.last_progress_date || '',
          report_period_end: dateOfService,
          visits_in_period: complianceData?.visits_since_last_progress || 0,
        } as ProgressReportData) : '',
        discharge_data: isDischarge ? JSON.stringify(dischargeData) : '',
        patient_name: isContractedVisit ? patientName : '',
      };

      // Standalone discharge: zero out billing fields
      if (isStandaloneDischarge) {
        noteData.charge_amount = 0;
        noteData.cpt_code = '';
        noteData.cpt_codes = '[]';
        noteData.time_in = '';
        noteData.time_out = '';
        noteData.units = 0;
      }

      await persistNote(noteData);
      setLastAutoSaved(new Date().toLocaleTimeString());
    } catch (err) {
      console.error('Auto-save failed:', err);
    }
  }, [clientId, client, existingSignedAt, subjective, objective, assessment, plan, dateOfService, timeIn, timeOut, cptLines, cptModifiers, placeOfService, chargeAmount, goalsAddressed, sessionProgress, savedNoteId, isContractedVisit, entityId, rateOverride, rateOverrideReason, noteType, patientName, noteMode, isProgressReport, isDischarge, clinicalSummary, continuedTreatmentJustification, planOfCareUpdate, prFrequencyPerWeek, prDurationWeeks, complianceData, dischargeData, isStandaloneDischarge]);

  // Keep ref current for the navigation blocker
  performAutoSaveRef.current = performAutoSave;

  // Debounced auto-save: triggers 3 seconds after any content change
  useEffect(() => {
    if (loading || existingSignedAt) return;
    if (!subjective.trim() && !objective.trim() && !assessment.trim() && !plan.trim()) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      performAutoSave();
    }, 3000);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [subjective, objective, assessment, plan, dateOfService, timeIn, timeOut, cptLines, performAutoSave, loading, existingSignedAt, noteMode, clinicalSummary, continuedTreatmentJustification, planOfCareUpdate, prFrequencyPerWeek, prDurationWeeks, dischargeData]);

  // ── Actions ──

  const handleStartFromLastNote = () => {
    if (recentNotes.length === 0) return;
    const lastNote = recentNotes[0];
    setObjective(lastNote.objective || '');
    setPlan(lastNote.plan || '');
    setToast('Pre-filled Objective and Plan from last note');
  };

  const insertAtCursor = useCallback((
    textareaRef: React.RefObject<HTMLTextAreaElement | null>,
    setter: React.Dispatch<React.SetStateAction<string>>,
    phrase: string
  ) => {
    const textarea = textareaRef.current;
    if (!textarea) {
      // Fallback: append
      setter((prev) => (prev ? prev + ' ' + phrase : phrase));
      return;
    }
    const currentValue = textarea.value;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const before = currentValue.slice(0, start);
    const after = currentValue.slice(end);
    const needsSpace = before.length > 0 && !before.endsWith(' ') && !before.endsWith('\n');
    const newValue = before + (needsSpace ? ' ' : '') + phrase + after;
    setter(newValue);
    // Restore cursor position after insertion
    setTimeout(() => {
      const pos = start + (needsSpace ? 1 : 0) + phrase.length;
      textarea.focus();
      textarea.setSelectionRange(pos, pos);
    }, 0);
  }, []);

  const noteBankInsertS = useCallback((phrase: string) => insertAtCursor(subjectiveRef, setSubjective, phrase), [insertAtCursor]);
  const noteBankInsertO = useCallback((phrase: string) => insertAtCursor(objectiveRef, setObjective, phrase), [insertAtCursor]);
  const noteBankInsertA = useCallback((phrase: string) => insertAtCursor(assessmentRef, setAssessment, phrase), [insertAtCursor]);
  const noteBankInsertP = useCallback((phrase: string) => insertAtCursor(planRef, setPlan, phrase), [insertAtCursor]);

  // Goal chip click: insert the scaffold into Objective AND mark the goal as addressed
  const handleGoalChipInsert = useCallback((chip: ExtraChip) => {
    insertAtCursor(objectiveRef, setObjective, chip.phrase);
    const goalId = Number(chip.key);
    if (!Number.isNaN(goalId)) {
      setGoalsAddressed((prev) => (prev.includes(goalId) ? prev : [...prev, goalId]));
    }
  }, [insertAtCursor]);

  const getNoteBankInsertHandler = (section: SOAPSection) => {
    switch (section) {
      case 'S': return noteBankInsertS;
      case 'O': return noteBankInsertO;
      case 'A': return noteBankInsertA;
      case 'P': return noteBankInsertP;
    }
  };

  const getNoteBankButtonRef = (section: SOAPSection) => {
    switch (section) {
      case 'S': return subjectiveBtnRef;
      case 'O': return objectiveBtnRef;
      case 'A': return assessmentBtnRef;
      case 'P': return planBtnRef;
    }
  };

  const toggleGoalAddressed = (goalId: number) => {
    setGoalsAddressed((prev) =>
      prev.includes(goalId) ? prev.filter((id) => id !== goalId) : [...prev, goalId]
    );
  };

  // Lines this form wrote into Objective from the Goals Addressed card, by goal id. Lets a later
  // change (a new performance value, unchecking the goal) update or remove exactly that line
  // without touching anything the therapist typed.
  const goalObjectiveLinesRef = useRef<Record<number, string>>({});

  /**
   * Keep Objective in step with the Goals Addressed card: checking a goal (or picking its
   * performance) adds that goal's line to Objective; changing the performance rewrites the
   * line; unchecking removes it — but only while the line is still exactly as written here.
   * A line the therapist has edited is never changed or removed.
   */
  const syncGoalToObjective = (goal: Goal, addressed: boolean, performanceValue: string) => {
    if (locked) return;
    const mt = (goal.measurement_type || 'percentage') as MeasurementType;
    const { stem, withPerformance } = goalObjectiveText(goal, client?.discipline);
    const blankLine = withPerformance(goalPerformanceBlank(mt, goal.instrument));
    const last = goalObjectiveLinesRef.current[goal.id];
    const current = objective;
    const mine = last && current.includes(last) ? last : current.includes(blankLine) ? blankLine : null;

    if (!addressed) {
      delete goalObjectiveLinesRef.current[goal.id];
      if (!mine) return;
      const at = current.indexOf(mine);
      let before = current.slice(0, at);
      let after = current.slice(at + mine.length);
      if (after.startsWith('\n')) after = after.slice(1);
      else if (before.endsWith('\n') || before.endsWith(' ')) before = before.slice(0, -1);
      setObjective(before + after);
      return;
    }

    const nextLine = performanceValue
      ? withPerformance(goalPerformanceFilled(mt, performanceValue, goal.instrument))
      : blankLine;
    let next: string;
    if (mine) next = current.replace(mine, () => nextLine);
    else if (current.includes(stem)) return; // already written up (and edited) — leave it alone
    else next = current.trim() ? `${current.replace(/\s+$/, '')}\n${nextLine}` : nextLine;
    goalObjectiveLinesRef.current[goal.id] = nextLine;
    if (next !== current) setObjective(next);
  };

  const toggleExpandedNote = (id: number) => {
    setExpandedNoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  /** Pre-sign validation: collect blocking errors and non-blocking warnings */
  const runSignValidation = (): ValidationIssue[] => {
    const issues: ValidationIssue[] = [];

    // Date of service
    if (!dateOfService) {
      issues.push({
        id: 'note_no_dos', message: 'Date of service is required', severity: 'error', fixable: true,
        fieldType: 'date', target: 'document', currentValue: '',
      });
    }

    // ── Discharged client check ──
    if (client?.status === 'discharged' && !(amending && isDischarge)) {
      issues.push({
        id: 'note_discharged_client', message: 'This client has been discharged', severity: 'warning', fixable: false,
        fieldType: 'none', target: 'document',
        guidance: 'Creating notes for discharged clients may result in claim denials. Re-admit the client if treatment has resumed.',
      });
    }

    // ── Future date prevention ──
    if (dateOfService) {
      const dosDate = new Date(dateOfService + 'T00:00:00');
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (dosDate > today) {
        issues.push({
          id: 'note_future_dos', message: 'Date of service cannot be in the future', severity: 'error', fixable: true,
          fieldType: 'date', target: 'document', currentValue: dateOfService,
        });
      }
    }

    // ── CPT code required ──
    const hasValidCpt = cptLines.some(l => l.code?.trim() && l.code.trim().length >= 4);
    if (!hasValidCpt && !isStandaloneDischarge) {
      issues.push({
        id: 'note_no_cpt', message: 'At least one CPT code is required for billing', severity: 'error', fixable: false,
        fieldType: 'none', target: 'document', guidance: 'Add a CPT code in the billing section above.',
        scrollTarget: 'cpt-section',
      });
    }

    // ── Time-in / Time-out validation ──
    if (!isStandaloneDischarge) {
      if (!timeIn || !timeOut) {
        issues.push({
          id: 'note_no_times', message: 'Time in and time out are required', severity: 'error', fixable: false,
          fieldType: 'none', target: 'document', guidance: 'Enter session start and end times above.',
          scrollTarget: 'time-section',
        });
      } else {
        const [hIn, mIn] = timeIn.split(':').map(Number);
        const [hOut, mOut] = timeOut.split(':').map(Number);
        const totalMinutes = hOut * 60 + mOut - (hIn * 60 + mIn);
        if (totalMinutes <= 0) {
          issues.push({
            id: 'note_time_invalid', message: 'Time out must be after time in', severity: 'error', fixable: false,
            fieldType: 'none', target: 'document', guidance: 'Correct the session times above.',
            scrollTarget: 'time-section',
          });
        }
      }
    }

    // ── 8-Minute Rule validation (PT, OT, ST only) ──
    if (!isStandaloneDischarge && timeIn && timeOut && client?.discipline && eightMinRuleApplies(client.discipline)) {
      const totalMin = calculateTreatmentMinutes(timeIn, timeOut);
      if (totalMin > 0) {
        const result = validateEightMinuteRule(cptLines, totalMin);
        if (!result.valid) {
          issues.push({
            id: 'eight_min_rule_overbill',
            message: result.message || 'Billed units exceed 8-minute rule maximum',
            severity: 'error',
            fixable: false,
            fieldType: 'none',
            target: 'document',
            guidance: 'Adjust your CPT code units or session time to comply with Medicare\'s 8-minute rule.',
            scrollTarget: 'cpt-section',
          });
        } else if (result.underbilling) {
          issues.push({
            id: 'eight_min_rule_underbill',
            message: result.message || 'You may be underbilling for documented time',
            severity: 'warning',
            fixable: false,
            fieldType: 'none',
            target: 'document',
            guidance: 'Review your units — you may be leaving reimbursement on the table.',
            scrollTarget: 'cpt-section',
          });
        }
      }
    }

    // ── Discharge-specific ──
    if (isDischarge) {
      if (!dischargeData.discharge_reason) {
        issues.push({
          id: 'dc_no_reason', message: 'Discharge reason is required', severity: 'error', fixable: true,
          fieldType: 'select', target: 'document', currentValue: '',
          options: [
            { value: 'goals_met', label: 'Goals met / max benefit reached' },
            { value: 'patient_choice', label: 'Patient choice' },
            { value: 'non_compliance', label: 'Non-compliance / attendance' },
            { value: 'moved', label: 'Moved / relocated' },
            { value: 'physician_order', label: 'Physician order to discharge' },
            { value: 'auth_exhausted', label: 'Authorization / insurance exhausted' },
            { value: 'referred_out', label: 'Referred to another provider' },
            { value: 'medical_change', label: 'Medical status change' },
            { value: 'other', label: 'Other' },
          ],
        });
      }
      if (dischargeData.discharge_reason === 'other' && !dischargeData.discharge_reason_detail.trim()) {
        issues.push({
          id: 'dc_no_reason_detail', message: 'Discharge reason details required', severity: 'error', fixable: true,
          fieldType: 'textarea', target: 'document', currentValue: '',
          hint: 'Provide details for the "Other" discharge reason.',
        });
      }
      const hasUnresolvedGoals = dischargeGoals.some(g => !g.status_at_report || g.status_at_report === 'progressing');
      if (hasUnresolvedGoals) {
        issues.push({
          id: 'dc_goal_no_status', message: 'All goals must have final status for discharge', severity: 'error', fixable: false,
          fieldType: 'none', target: 'document', guidance: 'Go back and set a terminal status on all goals.',
        });
      }
      if (!dischargeData.current_level_of_function.trim()) {
        issues.push({
          id: 'dc_no_current_lof', message: 'Current Level of Function is empty', severity: 'error', fixable: true,
          fieldType: 'textarea', target: 'document', currentValue: '',
          hint: "Describe the patient's current functional status at discharge.",
        });
      }
    }

    // ── SOAP / note section content ──
    if (!isStandaloneDischarge) {
      const sections = NOTE_FORMAT_SECTIONS[noteFormat];
      const sectionValues: Record<string, string> = {
        subjective: subjective.trim(),
        objective: objective.trim(),
        assessment: assessment.trim(),
        plan: plan.trim(),
      };
      const activeSections = sections.filter(s => s.label !== '(unused)');
      const sectionFieldMap: Record<string, string> = {
        subjective: 'note_empty_subjective',
        objective: 'note_empty_objective',
        assessment: 'note_empty_assessment',
        plan: 'note_empty_plan',
      };
      const shortFieldMap: Record<string, string> = {
        subjective: 'note_short_subjective',
        objective: 'note_short_objective',
        assessment: 'note_short_assessment',
        plan: 'note_short_plan',
      };

      for (const s of activeSections) {
        const val = sectionValues[s.field];
        if (!val) {
          issues.push({
            id: sectionFieldMap[s.field] || `note_empty_${s.field}`,
            message: `${s.label} section is empty`,
            severity: 'error', fixable: true,
            fieldType: 'textarea', target: 'document', currentValue: '',
            hint: s.placeholder,
          });
        } else if (val.length < 20) {
          issues.push({
            id: shortFieldMap[s.field] || `note_short_${s.field}`,
            message: `${s.label} section appears incomplete (${val.length} chars)`,
            severity: 'warning', fixable: true,
            fieldType: 'textarea', target: 'document', currentValue: val,
            hint: 'Consider adding more detail.',
          });
        }
      }

      // Copy-paste detection
      const obj = sectionValues.objective;
      const asmt = sectionValues.assessment;
      if (obj && asmt && (asmt === obj || obj.includes(asmt) || asmt.includes(obj))) {
        issues.push({
          id: 'note_copypaste_warning', message: 'Assessment appears identical to Objective', severity: 'warning', fixable: false,
          fieldType: 'none', target: 'document', guidance: 'Consider adding clinical interpretation to differentiate the Assessment.',
        });
      }
    }

    // ── Progress report goals ──
    if (isProgressReport && progressReportGoals.length > 0) {
      const blanks = progressReportGoals.filter(g => !g.status_at_report);
      if (blanks.length > 0) {
        issues.push({
          id: 'pr_goal_no_status',
          message: `${blanks.length} goal(s) need a status for progress report`,
          severity: 'error', fixable: true, fieldType: 'goal_status', target: 'document',
          goalContext: blanks.map(g => ({
            goalId: g.goal_id,
            goalText: g.goal_text_snapshot.slice(0, 80),
            goalType: g.goal_type as 'STG' | 'LTG',
          })),
        });
      }

      const noPerf = progressReportGoals.filter(g => g.status_at_report && !g.performance_data?.trim());
      if (noPerf.length > 0) {
        issues.push({
          id: 'pr_goal_no_perf',
          message: `${noPerf.length} goal(s) missing performance data`,
          severity: 'warning', fixable: true, fieldType: 'goal_perf', target: 'document',
          goalContext: noPerf.map(g => ({
            goalId: g.goal_id,
            goalText: g.goal_text_snapshot.slice(0, 80),
            goalType: g.goal_type as 'STG' | 'LTG',
          })),
        });
      }
    }

    // Progress report: nudge for clinical justification
    if (isProgressReport && !isStandaloneDischarge) {
      if (!assessment.trim() || assessment.trim().length < 20) {
        // Only add if we didn't already flag assessment as empty
        if (!issues.some(i => i.id === 'note_empty_assessment')) {
          issues.push({
            id: 'note_pr_assessment_brief', message: 'Assessment is very brief for a progress report', severity: 'warning', fixable: false,
            fieldType: 'none', target: 'document', guidance: 'Consider including clinical justification for continued services.',
          });
        }
      }
    }

    // ── Client completeness ──
    if (client) {
      if (!client.dob) {
        issues.push({
          id: 'client_dob', message: 'Client date of birth is missing', severity: 'error', fixable: true,
          fieldType: 'date', target: 'client', currentValue: '',
        });
      }
      if (!client.primary_dx_code) {
        issues.push({
          id: 'client_dx', message: 'Primary diagnosis missing', severity: 'error', fixable: true,
          fieldType: 'icd10_search', target: 'client', options: starterDxOptions(client.discipline),
        });
      } else {
        const dx = checkDxCode(client.primary_dx_code, client.primary_dx_description || '');
        if (dx) {
          issues.push({
            id: 'client_dx_outdated', message: dxProblemText({ index: -1, ...dx }), severity: 'warning', fixable: true,
            fieldType: 'icd10_search', target: 'client',
            options: dx.options.map(o => ({ value: o.code, label: o.description })),
          });
        }
      }
    }

    // ── Goals addressed ──
    if (!isStandaloneDischarge && !isDischarge && goalsAddressed.length === 0 && goals && goals.length > 0) {
      issues.push({
        id: 'note_no_goals', message: 'No goals addressed in this note', severity: 'warning', fixable: false,
        fieldType: 'none', target: 'document',
        guidance: 'Medicare expects treatment notes to document progress toward established goals. Select goals addressed above.',
      });
    }

    // ── 2027 speech-language codes — warnings only, never blocking ──
    if (!isStandaloneDischarge) {
      const slpMinutes = timeIn && timeOut ? calculateTreatmentMinutes(timeIn, timeOut) : 0;
      checkSlp2027Units(cptLines, slpMinutes, { dateOfService, clientDob: client?.dob }).forEach((w, i) => {
        issues.push({
          id: `${w.id}_${i}`, message: w.message, severity: 'warning', fixable: false,
          fieldType: 'none', target: 'document', scrollTarget: 'cpt-section',
        });
      });
      const retired = retiredSlpCodeNoticeForLines(cptLines, dateOfService);
      if (retired) {
        issues.push({
          id: 'slp_92507_retired', message: retired.message, severity: 'warning', fixable: false,
          fieldType: 'none', target: 'document', guidance: retired.guidance, scrollTarget: 'cpt-section',
        });
      }
    }

    // ── Discipline / CPT code mismatch ──
    if (client?.discipline) {
      const codes = cptLines.map(l => l.code).filter(c => c?.trim());
      const mismatches = checkDisciplineCptMismatch(codes, client.discipline);
      if (mismatches.length > 0) {
        issues.push({
          id: 'cpt_discipline_mismatch',
          message: formatMismatchWarning(mismatches),
          severity: 'warning',
          fixable: false,
          fieldType: 'none',
          target: 'document',
          guidance: 'Using CPT codes outside your discipline scope may result in claim denials. Verify these codes are appropriate for this client.',
          scrollTarget: 'cpt-section',
        });
      }
    }

    // ── Modifier 59 documentation warning ──
    if (cptModifiers.includes('59')) {
      issues.push({
        id: 'modifier_59_warning',
        message: 'Modifier 59 (Distinct Procedural Service) requires supporting documentation',
        severity: 'warning',
        fixable: false,
        fieldType: 'none',
        target: 'document',
        guidance: 'Your note must clearly document why the services were distinct and independent from other procedures performed on the same day. This is a common audit trigger.',
      });
    }

    // ── Provider info ──
    if (!signatureTyped.trim()) {
      issues.push({
        id: 'provider_signature', message: 'Provider signature name not set', severity: 'warning', fixable: false,
        fieldType: 'none', target: 'settings', guidance: 'Update in Settings > Provider Information.',
      });
    }
    if (!practiceInfo?.license_number?.trim()) {
      issues.push({
        id: 'provider_license', message: 'Provider license number not set', severity: 'warning', fixable: false,
        fieldType: 'none', target: 'settings', guidance: 'Update in Settings > Provider Information.',
      });
    }

    // ── Backdated note warning ──
    if (dateOfService) {
      const dosDate = new Date(dateOfService + 'T00:00:00');
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const diffDays = Math.floor((today.getTime() - dosDate.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays > 7) {
        issues.push({
          id: 'note_backdated', message: `Date of service is ${diffDays} days ago`, severity: 'warning', fixable: false,
          fieldType: 'none', target: 'document',
          guidance: 'Medicare requires timely documentation. If this is intentional, proceed.',
        });
      }
    }

    return issues;
  };

  /** Opens the sign confirmation dialog with validation results */
  const handleSignClick = async () => {
    if (amending && amendStart.current) {
      if (!amendDirty) { setToast('Nothing has been changed yet.'); return; }
      // Changes that should never happen quietly: asked about before the amendment is signed.
      if (dateOfService !== amendStart.current.date && !window.confirm(
        `You changed the date of service on a signed ${noteWord}.\n\n`
        + 'The amendment note will show the old and the new date. An appointment, invoice or claim form made for the old date is not changed.\n\n'
        + 'Change the date?'
      )) return;
      if (amendBillingSnapshot() !== amendStart.current.billing && (existingInvoice || claimFormMade)) {
        const where = [
          existingInvoice ? `invoice ${existingInvoice.invoice_number}` : '',
          claimFormMade ? 'a claim form' : '',
        ].filter(Boolean).join(' and ');
        if (!window.confirm(
          `This visit is already on ${where}.\n\n`
          + 'You changed its billing codes, units or charge. The amendment changes the note only: '
          + `${existingInvoice && claimFormMade ? 'the invoice and the claim form' : existingInvoice ? 'the invoice' : 'the claim form'} will no longer match it until you correct ${existingInvoice && claimFormMade ? 'them' : 'it'} too.\n\n`
          + 'Sign the amendment anyway?'
        )) return;
      }
    }
    // Fetch authorization data for exceeded warning
    let authExceeded = false;
    let authDetail = { units_used: 0, units_approved: 0 };
    if (client) {
      try {
        const auths: any[] = await window.api.authorizations.listByClient(client.id);
        const active = auths.find((a: any) => a.status === 'active');
        if (active && active.units_used >= active.units_approved && active.units_approved > 0) {
          authExceeded = true;
          authDetail = { units_used: active.units_used, units_approved: active.units_approved };
        }
      } catch (_) { /* ignore — auth check is advisory */ }
    }

    const issues = runSignValidation();

    if (authExceeded) {
      issues.push({
        id: 'auth_exceeded',
        message: `This visit may exceed authorization (${authDetail.units_used}/${authDetail.units_approved} visits used)`,
        severity: 'warning', fixable: false, fieldType: 'none', target: 'document',
        guidance: 'Ensure a new authorization has been obtained before billing.',
      });
    }

    // ── Eval-before-treatment warning (A6) ──
    if (client && !isStandaloneDischarge) {
      try {
        const evals: Evaluation[] = await window.api.evaluations.listByClient(client.id);
        const signedEvals = evals.filter((e: Evaluation) => e.signed_at);
        if (signedEvals.length === 0) {
          issues.push({
            id: 'no_eval_on_file',
            message: 'No signed evaluation on file for this client',
            severity: 'warning', fixable: false, fieldType: 'none', target: 'document',
            guidance: 'Medicare requires a signed Plan of Care (initial evaluation) before treatment sessions. Consider completing an evaluation first.',
          });
        } else if (dateOfService) {
          const earliestEvalDate = signedEvals
            .map((e: Evaluation) => e.eval_date || e.created_at?.split('T')[0] || '')
            .filter(Boolean)
            .sort()[0];
          if (earliestEvalDate && dateOfService < earliestEvalDate) {
            issues.push({
              id: 'treatment_before_eval',
              message: `This note is dated before the earliest evaluation (${earliestEvalDate})`,
              severity: 'warning', fixable: false, fieldType: 'none', target: 'document',
              guidance: 'Treatment provided before the Plan of Care was established may not be covered by Medicare.',
            });
          }
        }
      } catch (_) { /* advisory check */ }
    }

    // ── Duplicate date-of-service warning ──
    if (dateOfService && client) {
      try {
        const allNotes: Note[] = await window.api.notes.listByClient(client.id);
        const dupes = allNotes.filter(
          (n: Note) => n.date_of_service === dateOfService && n.signed_at && n.id !== (savedNoteId || 0)
        );
        if (dupes.length > 0) {
          issues.push({
            id: 'note_duplicate_dos',
            message: `${dupes.length} other signed note(s) exist for this date of service`,
            severity: 'warning', fixable: false, fieldType: 'none', target: 'document',
            guidance: 'Medicare may deny duplicate date-of-service claims. Verify this is intentional.',
          });
        }
      } catch { /* ignore — advisory check */ }
    }

    // ── NPI warning ──
    if (!practiceInfo?.npi?.trim()) {
      issues.push({
        id: 'provider_npi', message: 'Practice NPI is not set', severity: 'warning', fixable: false,
        fieldType: 'none', target: 'settings',
        guidance: 'NPI is required on all Medicare documents. Update in Settings > Practice Information.',
      });
    }

    setSignDialogIssues(issues);
    setSignDialogOpen(true);
  };

  /** Apply fix-it dialog fixes to React state (for UI display) */
  const applyFixesToState = (fixes: ValidationFixes) => {
    if (fixes.documentFixes.subjective !== undefined) setSubjective(fixes.documentFixes.subjective);
    if (fixes.documentFixes.objective !== undefined) setObjective(fixes.documentFixes.objective);
    if (fixes.documentFixes.assessment !== undefined) setAssessment(fixes.documentFixes.assessment);
    if (fixes.documentFixes.plan !== undefined) setPlan(fixes.documentFixes.plan);
    if (fixes.documentFixes.date_of_service !== undefined) setDateOfService(fixes.documentFixes.date_of_service);

    if (isDischarge) {
      const dcUpdates: Partial<DischargeData> = {};
      if (fixes.documentFixes.discharge_reason !== undefined) dcUpdates.discharge_reason = fixes.documentFixes.discharge_reason;
      if (fixes.documentFixes.discharge_reason_detail !== undefined) dcUpdates.discharge_reason_detail = fixes.documentFixes.discharge_reason_detail;
      if (fixes.documentFixes.current_level_of_function !== undefined) dcUpdates.current_level_of_function = fixes.documentFixes.current_level_of_function;
      if (Object.keys(dcUpdates).length > 0) {
        setDischargeData(prev => ({ ...prev, ...dcUpdates }));
      }
    }

    if (Object.keys(fixes.goalFixes).length > 0) {
      setProgressReportGoals(prev => prev.map(g => {
        const goalFix = fixes.goalFixes[g.goal_id];
        if (!goalFix) return g;
        return {
          ...g,
          ...(goalFix.status_at_report ? { status_at_report: goalFix.status_at_report as ProgressReportGoalStatus } : {}),
          ...(goalFix.performance_data !== undefined ? { performance_data: goalFix.performance_data } : {}),
        };
      }));
    }
  };

  /** Handle fix-it sign: apply fixes from dialog, then save+sign */
  const handleSignWithFixes = (fixes: ValidationFixes) => {
    applyFixesToState(fixes);
    setSignDialogOpen(false);
    // Pass fixes directly to handleSave to avoid stale state race condition
    const docFixes = Object.keys(fixes.documentFixes).length > 0 ? fixes.documentFixes : undefined;
    const goalFixes = Object.keys(fixes.goalFixes).length > 0 ? fixes.goalFixes : undefined;
    setTimeout(() => handleSave(true, docFixes, goalFixes), 50);
  };

  /** Save fixes from the Sign dialog WITHOUT signing — stay in note for continued editing */
  const handleSaveFixesOnly = async (fixes: ValidationFixes) => {
    applyFixesToState(fixes);
    setSignDialogOpen(false);
    // Amending: nothing is saved until the amendment is signed; the fixes stay on the form.
    if (amending) return;

    // Explicitly persist the fixes NOW — don't rely on the auto-save timer.
    // We can't use handleSave(false) because that navigates away.
    // Instead, perform a direct IPC save with the merged fix values.
    try {
      const docFixes = fixes.documentFixes;
      const mergedSubjective = docFixes.subjective ?? subjective;
      const mergedObjective = docFixes.objective ?? objective;
      const mergedAssessment = docFixes.assessment ?? assessment;
      const mergedPlan = docFixes.plan ?? plan;
      const mergedDateOfService = docFixes.date_of_service ?? dateOfService;
      const filteredCptLines = cptLines.filter(l => l.code.trim());

      const noteData: Record<string, any> = {
        client_id: parseInt(clientId!, 10),
        date_of_service: mergedDateOfService,
        time_in: timeIn,
        time_out: timeOut,
        units: filteredCptLines.reduce((sum, l) => sum + (l.units || 0), 0),
        cpt_code: filteredCptLines[0]?.code || '',
        cpt_codes: JSON.stringify(filteredCptLines),
        cpt_modifiers: JSON.stringify(cptModifiers),
        place_of_service: placeOfService,
        charge_amount: chargeAmount,
        ...payerPayloadRef.current(),
        subjective: mergedSubjective,
        objective: mergedObjective,
        assessment: mergedAssessment,
        plan: mergedPlan,
        goals_addressed: JSON.stringify(goalsAddressed),
        goal_progress: JSON.stringify(sessionProgress),
        note_type: noteMode !== 'soap' ? noteMode : (isContractedVisit ? noteType : 'soap'),
        entity_id: isContractedVisit ? entityId ?? undefined : undefined,
        rate_override: isContractedVisit ? rateOverride ?? undefined : undefined,
        rate_override_reason: isContractedVisit ? rateOverrideReason : '',
        patient_name: isContractedVisit ? patientName : '',
      };

      // Merge discharge fixes
      if (isDischarge) {
        noteData.discharge_data = JSON.stringify({
          ...dischargeData,
          ...(docFixes.discharge_reason !== undefined ? { discharge_reason: docFixes.discharge_reason } : {}),
          ...(docFixes.discharge_reason_detail !== undefined ? { discharge_reason_detail: docFixes.discharge_reason_detail } : {}),
          ...(docFixes.current_level_of_function !== undefined ? { current_level_of_function: docFixes.current_level_of_function } : {}),
        });
      }

      await persistNote(noteData);

      // Save goal fixes if present
      if (Object.keys(fixes.goalFixes).length > 0 && savedNoteId) {
        const mergedGoals = progressReportGoals.map(g => {
          const fix = fixes.goalFixes[g.goal_id];
          if (!fix) return g;
          return {
            ...g,
            ...(fix.status_at_report ? { status_at_report: fix.status_at_report } : {}),
            ...(fix.performance_data !== undefined ? { performance_data: fix.performance_data } : {}),
          };
        });
        await window.api.progressReportGoals.upsert(savedNoteId, mergedGoals);
      }

      setLastAutoSaved(new Date().toLocaleTimeString());
      setToast('Saved — keep editing, or sign when ready');
    } catch (err) {
      console.error('Failed to save fixes:', err);
      setToast('Fixes applied to form — save manually before leaving');
    }
  };

  /** Handle client record updates from Fix-It dialog */
  const handleClientUpdate = async (updates: Record<string, any>) => {
    if (!client) return;
    // clients:update is a full-object replace (binds every column), and better-sqlite3
    // throws on `undefined` binds — so merge the fixes into the full client object
    // rather than passing a partial (which left first_name/etc. undefined → error → no save).
    await window.api.clients.update(client.id, { ...client, ...updates });
    const updated = await window.api.clients.get(client.id);
    setClient(updated);
  };

  const handleSave = async (sign: boolean, documentFixes?: Record<string, any>, goalFixes?: Record<number, any>) => {
    if (!clientId) return;

    // Cancel any pending auto-save to prevent it from overwriting signed_at
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    try {
      setSaving(true);
      const filteredCptLines = nonBilling ? [] : cptLines.filter(l => l.code.trim());

      // Merge document fixes directly (avoids stale React state race condition)
      const mergedSubjective = documentFixes?.subjective ?? subjective;
      const mergedObjective = documentFixes?.objective ?? objective;
      const mergedAssessment = documentFixes?.assessment ?? assessment;
      const mergedPlan = documentFixes?.plan ?? plan;
      const mergedDateOfService = documentFixes?.date_of_service ?? dateOfService;

      const noteData: Partial<Note> = {
        client_id: parseInt(clientId, 10),
        date_of_service: mergedDateOfService,
        time_in: timeIn,
        time_out: timeOut,
        units: nonBilling ? 0 : filteredCptLines.reduce((sum, l) => sum + (l.units || 0), 0),
        cpt_code: filteredCptLines[0]?.code || '',
        cpt_codes: JSON.stringify(filteredCptLines),
        // V2/V3 Billing fields
        cpt_modifiers: nonBilling ? '[]' : JSON.stringify(cptModifiers),
        place_of_service: nonBilling ? '11' as PlaceOfService : placeOfService,
        charge_amount: nonBilling ? 0 : chargeAmount,
        ...payerPayloadRef.current(),
        subjective: mergedSubjective,
        objective: mergedObjective,
        assessment: mergedAssessment,
        plan: mergedPlan,
        goals_addressed: JSON.stringify(goalsAddressed),
        goal_progress: JSON.stringify(sessionProgress),
        signature_image: sign ? signatureImage : '',
        signature_typed: sign ? signatureTyped : '',
        signed_at: sign ? new Date().toISOString() : '',
        // Contracted entity fields
        entity_id: isContractedVisit ? entityId ?? undefined : undefined,
        rate_override: isContractedVisit ? rateOverride ?? undefined : undefined,
        rate_override_reason: isContractedVisit ? rateOverrideReason : '',
        note_type: nonBilling ? 'non_billing' : (noteMode !== 'soap' ? noteMode as Note['note_type'] : (isContractedVisit ? noteType as Note['note_type'] : 'soap' as Note['note_type'])),
        progress_report_data: isProgressReport ? JSON.stringify({
          clinical_summary: clinicalSummary,
          continued_treatment_justification: continuedTreatmentJustification,
          frequency_per_week: prFrequencyPerWeek,
          duration_weeks: prDurationWeeks,
          plan_of_care_update: planOfCareUpdate,
          report_period_start: complianceData?.last_progress_date || '',
          report_period_end: mergedDateOfService,
          visits_in_period: complianceData?.visits_since_last_progress || 0,
        } as ProgressReportData) : '',
        discharge_data: isDischarge ? JSON.stringify({
          ...dischargeData,
          ...(documentFixes?.discharge_reason !== undefined ? { discharge_reason: documentFixes.discharge_reason } : {}),
          ...(documentFixes?.discharge_reason_detail !== undefined ? { discharge_reason_detail: documentFixes.discharge_reason_detail } : {}),
          ...(documentFixes?.current_level_of_function !== undefined ? { current_level_of_function: documentFixes.current_level_of_function } : {}),
        }) : '',
        patient_name: isContractedVisit ? patientName : '',
      };

      // Standalone discharge: zero out billing fields
      if (isStandaloneDischarge) {
        noteData.charge_amount = 0;
        noteData.cpt_code = '';
        noteData.cpt_codes = '[]';
        noteData.time_in = '';
        noteData.time_out = '';
        noteData.units = 0;
      }

      // Amending a signed note: the old version is kept, the note is updated and signed again,
      // and what changed is written under it. None of the first-signing steps below run again.
      const amendingNow = sign && amending && noteIdRef.current != null;
      let amended: NoteAmendResult | null = null;
      // Updates the draft autosave already created (if any) instead of making a second note;
      // also links the appointment on first create.
      let resultNoteId: number | null;
      if (amendingNow) {
        // A report's goal rows go with it; the backend replaces the report's rows and moves
        // the goals on the chart where that is safe.
        const reportGoals = isProgressReport
          ? progressReportGoals.map((g) => {
              const fix = goalFixes?.[g.goal_id];
              return fix ? {
                ...g,
                ...(fix.status_at_report ? { status_at_report: fix.status_at_report } : {}),
                ...(fix.performance_data !== undefined ? { performance_data: fix.performance_data } : {}),
              } : g;
            })
          : isDischarge ? dischargeGoals : [];
        amended = await window.api.notes.amend(noteIdRef.current!, {
          ...noteData,
          ...(isProgressReport || isDischarge ? { report_goals: reportGoalsPayload(reportGoals as any) } : {}),
        }, amendReason || '');
        resultNoteId = noteIdRef.current;
      } else {
        resultNoteId = await persistNote(noteData);
      }

      // Save progress report goals and update goal statuses
      if (sign && isProgressReport && !amendingNow) {
        const noteIdForPR = resultNoteId;
        if (noteIdForPR) {
          // Merge any goal fixes from the sign dialog directly (avoids stale state)
          const mergedGoals = goalFixes
            ? progressReportGoals.map(g => {
                const fix = goalFixes[g.goal_id];
                if (!fix) return g;
                return {
                  ...g,
                  ...(fix.status_at_report ? { status_at_report: fix.status_at_report } : {}),
                  ...(fix.performance_data !== undefined ? { performance_data: fix.performance_data } : {}),
                };
              })
            : progressReportGoals;
          await window.api.progressReportGoals.upsert(noteIdForPR, mergedGoals);
          for (const prg of mergedGoals) {
            // Tag goal as established by this progress report (graduates pending → established)
            try { await window.api.goals.tagSource(prg.goal_id, noteIdForPR, 'progress_report'); } catch (_) { /* ignore */ }
            if (prg.status_at_report === 'met') {
              await window.api.goals.update(prg.goal_id, { status: 'met', met_date: dateOfService } as any);
            } else if (prg.status_at_report === 'discontinued') {
              await window.api.goals.update(prg.goal_id, { status: 'discontinued' } as any);
            } else if (prg.status_at_report === 'modified') {
              await window.api.goals.update(prg.goal_id, { status: 'modified' } as any);
            }
            // Write progress history entry
            if (prg.current_value) {
              const sourceType = (noteMode as string) === 'recertification' ? 'recert' : 'progress_report';
              try {
                await window.api.goals.addProgressEntry({
                  goal_id: prg.goal_id,
                  client_id: parseInt(clientId!, 10),
                  recorded_date: dateOfService,
                  measurement_type: prg.measurement_type || 'percentage',
                  value: prg.current_value,
                  numeric_value: prg.current_numeric ?? 0,
                  instrument: '',
                  source_type: sourceType as any,
                  source_document_id: noteIdForPR,
                });
              } catch (_) { /* ignore */ }
            }
          }
        }
      }

      // Save discharge goals and update goal statuses
      if (sign && isDischarge && !amendingNow) {
        const noteIdForDC = resultNoteId;
        if (noteIdForDC) {
          await window.api.progressReportGoals.upsert(noteIdForDC, dischargeGoals as any);
          for (const dg of dischargeGoals) {
            // Tag goal as established by this discharge
            try { await window.api.goals.tagSource(dg.goal_id, noteIdForDC, 'progress_report'); } catch (_) { /* ignore */ }
            const goalStatus: GoalStatus = dg.status_at_report === 'met' ? 'met' : 'discontinued';
            const metDate = dg.status_at_report === 'met' ? dateOfService : undefined;
            await window.api.goals.update(dg.goal_id, {
              status: goalStatus,
              met_date: metDate,
            } as any);
            // Write discharge progress history entry
            if (dg.current_value) {
              try {
                await window.api.goals.addProgressEntry({
                  goal_id: dg.goal_id,
                  client_id: parseInt(clientId!, 10),
                  recorded_date: dateOfService,
                  measurement_type: (dg.measurement_type as string) || 'percentage',
                  value: dg.current_value,
                  numeric_value: dg.current_numeric ?? 0,
                  instrument: '',
                  source_type: 'discharge',
                  source_document_id: noteIdForDC,
                });
              } catch (_) { /* ignore */ }
            }
          }
        }
      }

      // Commit per-session goal performance to the cross-session trend.
      // Regular SOAP/eval sessions only — progress reports & discharges write their own
      // history entries above with their specific source_type.
      if (sign && !isProgressReport && !isDischarge && resultNoteId) {
        for (const goalId of goalsAddressed) {
          const entry = sessionProgress[goalId];
          if (!entry || !entry.value) continue;
          const goal = goals.find((g) => g.id === goalId);
          try {
            await window.api.goals.addProgressEntry({
              goal_id: goalId,
              client_id: parseInt(clientId!, 10),
              recorded_date: mergedDateOfService,
              measurement_type: entry.measurement_type || goal?.measurement_type || 'percentage',
              value: entry.value,
              numeric_value: entry.numeric ?? 0,
              instrument: goal?.instrument || '',
              source_type: 'session' as any,
              source_document_id: resultNoteId,
            });
          } catch (_) { /* trend write is non-critical */ }
        }
      }

      setFormSaved(true);
      if (amended) {
        setExistingSignedAt(amended.note.signed_at || new Date().toISOString());
        setAmendments(amended.amendments);
        amendStart.current = null;
        setAmendReason(null);
        setToast('Amendment signed and saved');
        // Say what happened to the goals on the chart, in plain words.
        const statusWord = (st: string) => (st === 'active' ? 'active' : st === 'met' ? 'met' : st === 'discontinued' ? 'discontinued' : st === 'modified' ? 'modified' : st);
        const goalName = (t: string) => `“${t.length > 60 ? `${t.slice(0, 57)}...` : t}”`;
        setAmendGoalNotice([
          ...(amended.goals_changed || []).map((g) => `Goal ${goalName(g.goal_text)} is now ${statusWord(g.to)} on the chart (was ${statusWord(g.from)}).`),
          ...(amended.goals_left_alone || []).map((g) => `Goal ${goalName(g.goal_text)} was left ${statusWord(g.status_now)} on the chart, because ${g.why === 'later_report' ? 'a later report covers it' : 'it was changed after this report was signed'}. Change it on the chart if needed.`),
        ]);
        if ((amended.goals_changed || []).length > 0 && clientId) {
          try { setGoals(await window.api.goals.listByClient(parseInt(clientId, 10))); } catch { /* the chart shows it next time */ }
        }
        if (isDischarge) {
          // Lyda's call (2026-12-21): an amended discharge never changes the client's status by
          // itself; she is asked each time.
          try { if (clientId) setClient(await window.api.clients.get(parseInt(clientId, 10))); } catch { /* keep the one on screen */ }
          setAskClientStatus(true);
        } else if (isProgressReport && client?.referring_fax?.trim()) {
          // The doctor may already have the earlier version: offer to fax the amended one.
          setShowFaxPrompt(true);
        } else if (returnTo) setTimeout(() => toBilling({ noteId: resultNoteId }), 500);
      } else if (sign && resultNoteId) {
        if (isDischarge) {
          if (isStandaloneDischarge) {
            // Check for unbilled notes
            try {
              const unbilled = await window.api.notes.getUnbilledForClient(parseInt(clientId, 10));
              if (unbilled.length > 0) {
                const createInvoice = window.confirm(
                  `Discharge summary signed. There are ${unbilled.length} unbilled visit(s) for this client.\n\nWould you like to generate a final invoice?`
                );
                if (createInvoice) {
                  const invoice = await window.api.invoices.generateFromNotes(
                    parseInt(clientId, 10),
                    unbilled.map((n: any) => n.id)
                  );
                  setToast('Discharge signed — final invoice created');
                  setTimeout(() => navigate(`/clients/${clientId}`, { state: { tab: 'billing', invoiceId: invoice.id } }), 800);
                  return;
                }
              }
            } catch { /* unbilled check not critical */ }
            setToast('Discharge summary signed — client discharged');
            setTimeout(() => goHome(), 800);
          } else {
            // Billed discharge — normal invoice flow
            setToast('Discharge summary signed — client discharged');
            setSavedNoteId(resultNoteId);
            setJustSigned(true);
            setExistingSignedAt(new Date().toISOString());
          }
        } else {
          setToast('Note signed and saved');
          setSavedNoteId(resultNoteId);
          setJustSigned(true);
          setExistingSignedAt(new Date().toISOString());
          // A progress report goes to the doctor, so signing one offers to fax it (when the
          // doctor's fax number is on file). An ordinary visit note is not offered: it can
          // still be faxed by hand from the chart.
          if (isProgressReport && resultNoteId && client?.referring_fax?.trim()) {
            setShowFaxPrompt(true);
          }
          // Pro nudge for Basic users (once per month)
          if (!isPro) {
            try {
              const lastShown = await window.api.settings.get('pro_nudge_last_shown');
              const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
              if (!lastShown || new Date(lastShown).getTime() < thirtyDaysAgo) {
                setShowProNudge(true);
              }
            } catch { /* ignore */ }
          }
          // Opened from Billing: back to it, unless the doctor's fax is being asked about first.
          if (returnTo && !(isProgressReport && client?.referring_fax?.trim())) {
            setTimeout(() => toBilling({ noteId: resultNoteId }), 500);
          } else findBillingPlace(resultNoteId);
          // Otherwise stay here and show what comes next
        }
      } else {
        setToast('Draft saved');
        setTimeout(() => goHome(resultNoteId), 500);
      }
    } catch (err: any) {
      console.error('Failed to save note:', err);
      setToast(amending
        ? String(err?.message || 'The amendment could not be saved.').replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
        : 'Failed to save note. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  /** Opens the note as it was signed before an amendment. */
  const viewVersionBefore = async (amendmentId: number) => {
    if (savedNoteId == null) return;
    try {
      const { base64Pdf, filename } = await window.api.notes.generateVersionPdf(savedNoteId, amendmentId);
      await openPdf({ base64: base64Pdf, name: filename });
    } catch (err: any) {
      setToast(String(err?.message || 'The earlier version could not be opened.').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    }
  };

  const handleDelete = async () => {
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      setTimeout(() => setConfirmingDelete(false), 3000);
      return;
    }
    if (!noteId) return;
    try {
      await window.api.notes.delete(parseInt(noteId, 10));
      setToast('Note deleted');
      setTimeout(() => goHome(), 500);
    } catch (err) {
      console.error('Failed to delete note:', err);
      setToast('Failed to delete note.');
    }
  };

  /** Opens the note's PDF in the app's own viewer; nothing is saved to disk. */
  const handleViewPdf = async () => {
    const targetId = savedNoteId || (noteId ? parseInt(noteId, 10) : null);
    if (!targetId) return;
    try {
      const { base64Pdf, filename } = await window.api.notes.generatePdf(targetId);
      await openPdf({ base64: base64Pdf, name: filename });
    } catch (err) {
      console.error('Failed to open note PDF:', err);
      setToast('The PDF could not be opened.');
    }
  };

  const handleDownloadPdf = async () => {
    const targetId = savedNoteId || (noteId ? parseInt(noteId, 10) : null);
    if (!targetId) return;
    try {
      const { base64Pdf, filename } = await window.api.notes.generatePdf(targetId);
      await window.api.notes.savePdf({ base64Pdf, filename });
    } catch (err) {
      console.error('Failed to download note PDF:', err);
      setToast('Failed to download PDF.');
    }
  };

  const findBillingPlace = async (id: number) => {
    try { setBillingPlace(placeOfNote(await window.api.billing.getOverview(), id) || ''); } catch { setBillingPlace(''); }
  };

  // A visit the insurance pays for needs a claim, not an invoice. (Claims are a Pro feature.)
  const needsClaim = isPro && !isContractedVisit && payerShown === 'insurance' && !nonBilling && !existingInvoice;
  const handleCreateClaim = () => { if (savedNoteId) toBilling({ noteId: savedNoteId, claim: true }, '/billing?tab=insurance'); };

  const handleCreateInvoice = async () => {
    if (!clientId || !savedNoteId) return;
    if (needsClaim && !window.confirm(
      `This visit is set to go to ${(client?.insurance_payer || '').trim() || 'insurance'}.\n\nInvoice ${client?.first_name || 'the patient'} for it instead? It will move to Private Pay in Billing.`
    )) return;
    try {
      setCreatingInvoice(true);
      const invoice = await window.api.invoices.generateFromNotes(
        parseInt(clientId, 10),
        [savedNoteId]
      );
      setExistingInvoice({ invoice_id: invoice.id, invoice_number: invoice.invoice_number, status: invoice.status });
      setToast(`Invoice ${invoice.invoice_number} created`);
      // Back to Billing if that is where this started; otherwise stay and say where the invoice went.
      if (returnTo) setTimeout(() => toBilling({ noteId: savedNoteId }), 500);
      else { setJustSigned(true); await findBillingPlace(savedNoteId); }
    } catch (err) {
      console.error('Failed to create invoice:', err);
      setToast(errorText(err, 'The invoice could not be created.'));
    } finally {
      setCreatingInvoice(false);
    }
  };

  const handleGenerateSuperbill = async () => {
    if (!clientId || !savedNoteId) return;
    try {
      setGeneratingSuperbill(true);
      const result = await window.api.superbill.generate({
        clientId: parseInt(clientId, 10),
        noteIds: [savedNoteId],
      });
      await window.api.superbill.save({
        base64Pdf: result.base64Pdf,
        filename: result.filename,
      });
      setToast('Superbill saved');
    } catch (err) {
      console.error('Failed to generate superbill:', err);
      setToast('Failed to generate superbill');
    } finally {
      setGeneratingSuperbill(false);
    }
  };

  // ── Render ──

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-[var(--color-text-secondary)]">Loading...</div>
      </div>
    );
  }

  if (!client) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-[var(--color-text-secondary)]">Client not found</div>
      </div>
    );
  }

  const discipline = client.discipline as Discipline;
  const activeGoals = goals.filter((g) => g.status === 'active');
  const allGoals = goals; // For discharge — includes met/discontinued too

  // Handle note mode changes (dropdown)
  const handleNoteModeChange = async (mode: NoteMode) => {
    setNoteMode(mode);

    if (mode === 'progress_report' && activeGoals.length > 0) {
      // Build initial PR goals, then pre-fill current_value from last signed PR
      const prGoals = activeGoals.map(g => ({
        goal_id: g.id, goal_text_snapshot: g.goal_text, goal_type: g.goal_type || 'STG',
        status_at_report: 'progressing' as ProgressReportGoalStatus,
        performance_data: '', clinical_notes: '',
        is_new_goal: false, is_staged_promotion: false, staged_goal_id: null,
        baseline_snapshot: g.baseline ?? 0, target_snapshot: g.target ?? 0,
        measurement_type: g.measurement_type || 'percentage',
        current_value: '', current_numeric: 0,
        baseline_value_snapshot: g.baseline_value || '',
        target_value_snapshot: g.target_value || '',
      }));

      // Pre-fill from last signed progress report
      for (let i = 0; i < prGoals.length; i++) {
        try {
          const lastPR = await window.api.progressReportGoals.getLastForGoal(prGoals[i].goal_id);
          if (lastPR?.current_value) {
            prGoals[i].current_value = lastPR.current_value;
            prGoals[i].current_numeric = lastPR.current_numeric ?? 0;
          }
        } catch { /* not critical */ }
      }

      setProgressReportGoals(prGoals);

      // Load progress history for all goals
      try {
        const goalIds = prGoals.map(g => g.goal_id);
        const histories = await window.api.goals.getProgressHistoryBatch(goalIds);
        setGoalHistories(histories);
      } catch { /* not critical */ }
    }

    if (mode === 'discharge') {
      // Initialize discharge goals from all goals (active get empty status, met/discontinued get their status)
      const dcGoals = goals.map(g => ({
        goal_id: g.id,
        goal_text_snapshot: g.goal_text,
        goal_type: g.goal_type || 'STG',
        status_at_report: g.status === 'met' ? 'met' : g.status === 'discontinued' ? 'discontinued' : '',
        performance_data: '',
        clinical_notes: '',
        is_new_goal: false,
        is_staged_promotion: false,
        staged_goal_id: null,
        baseline_snapshot: g.baseline ?? 0,
        target_snapshot: g.target ?? 0,
        measurement_type: g.measurement_type || 'percentage',
        current_value: '', current_numeric: 0,
        baseline_value_snapshot: g.baseline_value || '',
        target_value_snapshot: g.target_value || '',
      }));

      // Pre-fill current_value from last signed progress report
      for (let i = 0; i < dcGoals.length; i++) {
        try {
          const lastPR = await window.api.progressReportGoals.getLastForGoal(dcGoals[i].goal_id);
          if (lastPR?.current_value) {
            dcGoals[i].current_value = lastPR.current_value;
            dcGoals[i].current_numeric = lastPR.current_numeric ?? 0;
          }
        } catch { /* not critical */ }
      }

      setDischargeGoals(dcGoals);

      // Load progress history for all goals
      try {
        const goalIds = dcGoals.map(g => g.goal_id);
        const histories = await window.api.goals.getProgressHistoryBatch(goalIds);
        setGoalHistories(histories);
      } catch { /* not critical */ }

      // Load episode summary
      try {
        const cid = parseInt(clientId!, 10);
        const summary = await window.api.notes.getEpisodeSummary(cid);
        setDischargeData(prev => ({
          ...prev,
          start_of_care: summary.start_of_care || '',
          discharge_date: dateOfService,
          total_visits: summary.total_visits,
          frequency_per_week: summary.frequency_per_week,
          duration_weeks: summary.duration_weeks,
          frequency_notes: summary.frequency_notes,
          primary_dx: [summary.primary_dx_code, summary.primary_dx_description].filter(Boolean).join(' — '),
          discipline: summary.discipline,
        }));
      } catch { /* episode summary not critical */ }

      // Try to load prior level of function from eval
      try {
        const cid = parseInt(clientId!, 10);
        const evals = await window.api.evaluations.listByClient(cid) as Evaluation[];
        const sortedEvals = evals.sort((a, b) => new Date(a.eval_date).getTime() - new Date(b.eval_date).getTime());
        const earliest = sortedEvals[0];
        if (earliest?.content) {
          const parsed = JSON.parse(earliest.content);
          if (parsed.prior_level_of_function || parsed.history) {
            setDischargeData(prev => ({
              ...prev,
              prior_level_of_function: parsed.prior_level_of_function || parsed.history || '',
            }));
          }
        }
      } catch { /* eval lookup not critical */ }
    }
  };

  const handleGoalStatusChange = async (goalId: number, newStatus: GoalStatus) => {
    const goal = goals.find((g) => g.id === goalId);
    if (!goal) return;
    try {
      await window.api.goals.update(goalId, {
        ...goal,
        status: newStatus,
        met_date: newStatus === 'met' ? todayISO() : goal.met_date,
      });
      setGoals((prev) =>
        prev.map((g) =>
          g.id === goalId
            ? { ...g, status: newStatus, met_date: newStatus === 'met' ? todayISO() : g.met_date }
            : g
        )
      );
    } catch (err) {
      console.error('Failed to update goal status:', err);
    }
  };

  return (
    <div className="flex h-full">
      {/* Toast */}
      {toast && (
        <div className="fixed top-4 right-4 z-50 flex items-center gap-2 bg-emerald-600 text-white px-4 py-3 rounded-lg shadow-lg">
          <CheckCircle className="w-4 h-4" />
          <span className="text-sm font-medium">{toast}</span>
        </div>
      )}

      {showAbnSheet && client && (
        <AbnSheetModal
          isOpen
          onClose={() => setShowAbnSheet(false)}
          client={client}
          feePerSession={chargeAmount || null}
        />
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <button
              className="btn-ghost p-2"
              onClick={async () => {
                if (hasUnsavedChanges && !existingSignedAt) {
                  // Auto-save draft before navigating away
                  await performAutoSave();
                }
                goHome();
              }}
              title={returnTo ? 'Back to Billing' : 'Back to client'}
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div>
              <h1 className="page-title flex items-center gap-2">
                <FileText className="w-6 h-6" style={{ color: sectionColor.color }} />
                {isEditing ? 'Edit SOAP Note' : 'New SOAP Note'}
              </h1>
              <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                <span className="text-sm font-medium text-[var(--color-text)]">
                  {client.first_name} {client.last_name}
                </span>
                {client.discipline && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-50 text-teal-600 font-semibold">{client.discipline}</span>
                )}
                {(client.primary_dx_code || client.primary_dx_description) && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-50 text-violet-600 font-medium">
                    {[client.primary_dx_code, client.primary_dx_description].filter(Boolean).join(' — ')}
                  </span>
                )}
                {treatmentPlanSummary?.frequencyDuration && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 font-medium">{treatmentPlanSummary.frequencyDuration}</span>
                )}
                {treatmentPlanSummary?.treatmentPlan && (
                  <span className="text-[10px] text-[var(--color-text-tertiary)] truncate max-w-xs" title={treatmentPlanSummary.treatmentPlan}>
                    Tx: {treatmentPlanSummary.treatmentPlan.length > 50 ? treatmentPlanSummary.treatmentPlan.slice(0, 50) + '…' : treatmentPlanSummary.treatmentPlan}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {lastAutoSaved && (
              <span className="text-xs text-[var(--color-text-secondary)]">
                Auto-saved {lastAutoSaved}
              </span>
            )}
            {!isEditing && recentNotes.length > 0 && (
              <button
                className="btn-secondary flex items-center gap-2"
                onClick={handleStartFromLastNote}
              >
                <Clipboard className="w-4 h-4" />
                Start from Last Note
              </button>
            )}
            <button
              className="btn-ghost p-2"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              title={sidebarOpen ? 'Close lookback panel' : 'Open lookback panel'}
            >
              {sidebarOpen ? (
                <PanelRightClose className="w-5 h-5" />
              ) : (
                <PanelRightOpen className="w-5 h-5" />
              )}
            </button>
          </div>
        </div>

        {/* Signed: locked until it is amended */}
        {existingSignedAt && (amending ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 mb-4 text-sm text-amber-800" data-amending>
            <div className="font-semibold">You are amending this signed {noteWord}.</div>
            <div>Nothing is saved until you click “Sign amendment” at the bottom. Reason: {amendReason}</div>
          </div>
        ) : (
          <div className="flex items-center gap-3 flex-wrap rounded-lg border border-[var(--color-border)] bg-gray-50 px-4 py-3 mb-4 text-sm text-[var(--color-text-secondary)]" data-signed-lock>
            <span>
              {canAmend
                ? `This ${noteWord} is signed, so it is locked. To fix something in it, click Amend.`
                : `This ${noteWord} is signed, so it is locked.`}
            </span>
            {canAmend && (
              <button type="button" className="btn-primary btn-sm" onClick={() => setAskAmendReason(true)}>
                Amend
              </button>
            )}
          </div>
        ))}

        {/* After an amendment: what happened to the goals on the chart */}
        {amendGoalNotice.length > 0 && !amending && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 mb-4 text-sm text-amber-900" data-amend-goals>
            <div className="font-semibold mb-1">Goals on the chart</div>
            <ul className="list-disc pl-5 space-y-0.5">
              {amendGoalNotice.map((line, i) => <li key={i}>{line}</li>)}
            </ul>
          </div>
        )}

        {/* Standalone Discharge Header */}
        {isStandaloneDischarge && (
          <div className="card p-4 mb-4 bg-amber-50/50 border-l-4 border-l-amber-400">
            <div className="flex items-center gap-2 text-amber-700">
              <LogOut className="w-5 h-5" />
              <span className="text-base font-semibold">Administrative Discharge</span>
              <span className="text-xs text-amber-600 ml-2">No treatment session — documentation only</span>
            </div>
          </div>
        )}

        {/* Session Info — hidden for standalone discharge */}
        {isStandaloneDischarge ? (
          <div className="card p-6 mb-6">
            <div className="card-head flex items-center gap-2 mb-4">
              <Clock className="w-5 h-5 text-[var(--color-primary)]" />
              <h2 className="section-title mb-0">Discharge Date</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="label">Discharge Date</label>
                <input type="date" className="input" value={dateOfService} onChange={(e) => setDateOfService(e.target.value)} disabled={locked} />
              </div>
            </div>
          </div>
        ) : (
        <div className="card p-6 mb-6">
          <div className="card-head flex items-center gap-2 mb-4">
            <Clock className="w-5 h-5 text-[var(--color-primary)]" />
            <h2 className="section-title mb-0">Session Info</h2>
          </div>
          <fieldset disabled={locked} className="min-w-0">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
            <div>
              <label className="label">Date of Service</label>
              <input
                type="date"
                className="input"
                value={dateOfService}
                onChange={(e) => setDateOfService(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Time In</label>
              <input
                type="time"
                className="input"
                value={timeIn}
                onChange={(e) => setTimeIn(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Time Out</label>
              <input
                type="time"
                className="input"
                value={timeOut}
                onChange={(e) => setTimeOut(e.target.value)}
              />
            </div>
          </div>

          {/* CPT Code Lines */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="label mb-0">CPT Codes & Units</label>
              <button
                type="button"
                className="btn-ghost btn-sm gap-1 text-xs"
                onClick={() => setCptLines(prev => [...prev, { code: '', units: 1 }])}
              >
                <Plus size={14} />
                Add CPT Code
              </button>
            </div>
            <div className="space-y-2">
              {cptLines.map((line, idx) => (
                <div key={idx} className="flex items-center gap-3">
                  <CptCombobox
                    value={line.code}
                    onChange={(code) => setCptLines(prev => prev.map((l, i) => i === idx ? { ...l, code } : l))}
                    placeholder="Search CPT code..."
                    className="flex-1"
                    dateOfService={dateOfService}
                  />
                  <div className="w-24">
                    <input
                      type="number"
                      className="input text-center"
                      min={1}
                      value={line.units}
                      onChange={(e) => setCptLines(prev => prev.map((l, i) => i === idx ? { ...l, units: parseInt(e.target.value, 10) || 1 } : l))}
                    />
                  </div>
                  <span className="text-xs text-[var(--color-text-secondary)] w-10">units</span>
                  {cptLines.length > 1 && (
                    <button
                      type="button"
                      className="p-1.5 rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors"
                      onClick={() => setCptLines(prev => prev.filter((_, i) => i !== idx))}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {/* 2027 speech-language codes: 92507 notice, add-on helper, soft warnings */}
            <SlpCodeHelper
              className="mt-3"
              lines={cptLines}
              onChange={setCptLines}
              totalMinutes={calculateTreatmentMinutes(timeIn, timeOut)}
              dateOfService={dateOfService}
              clientDob={client?.dob}
            />
          </div>
          </fieldset>

          {/* 8-Minute Rule Real-Time Indicator */}
          {client?.discipline && eightMinRuleApplies(client.discipline) && (() => {
            const totalMin = calculateTreatmentMinutes(timeIn, timeOut);
            if (totalMin <= 0) return null;
            const result = validateEightMinuteRule(cptLines, totalMin);
            const indicator = formatIndicatorSummary(result);
            if (!indicator) return null;
            const colorClasses = {
              green: 'bg-emerald-50 border-emerald-200 text-emerald-700',
              red: 'bg-red-50 border-red-200 text-red-700',
              amber: 'bg-amber-50 border-amber-200 text-amber-700',
            };
            return (
              <div className={`mt-3 px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 ${colorClasses[indicator.color]}`}>
                <span>{indicator.icon}</span>
                <span>{indicator.text}</span>
              </div>
            );
          })()}

          {/* Who pays — only for a patient with insurance on file (anyone else is private pay already) */}
          {client && payerInsured && !isContractedVisit && !nonBilling && (
            <div className="mt-4 pt-4 border-t border-[var(--color-border)] max-w-2xl">
              <WhoPaysField
                payerName={(client.insurance_payer || '').trim()}
                firstName={client.first_name}
                value={payerShown}
                onChange={handlePayerChange}
                abnOnFile={abnOnFile}
                abnDate={abnDate}
                onAbnChange={handleAbnChange}
                abnCarriedOver={abnCarriedOver}
                context="note"
                lockedReason={claimFormMade ? 'This visit is already on a claim, so this can’t be changed here.' : undefined}
                onPrintAbnSheet={() => setShowAbnSheet(true)}
              />
              {payerError && <p className="text-xs text-red-600 mt-1">{payerError}</p>}
              {earlyClaimForm && !existingSignedAt && payerShown === 'insurance' && (
                <p className="text-xs text-amber-700 mt-2" data-early-form>
                  A claim form was made on {new Date(earlyClaimForm).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, before this note was signed. Sign the note, then create the claim from Billing.
                </p>
              )}
            </div>
          )}

          {/* Billing Fields */}
          <fieldset disabled={locked} className="min-w-0">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4 pt-4 border-t border-[var(--color-border)]">
            <div>
              <label className="label">Place of Service</label>
              <select
                className="select"
                value={placeOfService}
                onChange={(e) => setPlaceOfService(e.target.value as PlaceOfService)}
              >
                {PLACE_OF_SERVICE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Modifiers</label>
              <ModifierChips value={cptModifiers} onChange={setCptModifiers} />
              {payerInsured && !isContractedVisit && payerShown === 'private' && (
                <p className="text-xs text-[var(--color-text-tertiary)] mt-1">
                  Modifiers are for insurance claims. A private-pay visit does not need them.
                </p>
              )}
            </div>
            <div>
              <label className="label">Charge Amount</label>
              <PriceInput
                variant="field"
                value={chargeAmount ? String(chargeAmount) : ''}
                onChange={(v) => setChargeAmount(parseFloat(v) || 0)}
                placeholder={feeHint && !isContractedVisit ? feeHint.total : undefined}
              />
              <p className="text-xs text-[var(--color-text-tertiary)] mt-1" data-testid="charge-hint">{feeHint && !isContractedVisit ? feeHint.text : 'For billing purposes'}</p>
            </div>
          </div>
          </fieldset>

          {/* Contracted Entity */}
          {entities.length > 0 && (
            <fieldset disabled={locked} className="min-w-0 mt-4 pt-4 border-t border-[var(--color-border)]">
              <label className="flex items-center gap-2 cursor-pointer mb-3">
                <input
                  type="checkbox"
                  disabled={Boolean(existingSignedAt)}
                  checked={isContractedVisit}
                  onChange={(e) => {
                    setIsContractedVisit(e.target.checked);
                    if (!e.target.checked) {
                      setEntityId(null);
                      setEntityFeeSchedule([]);
                      setRateOverride(null);
                      setRateOverrideReason('');
                      setNoteType('');
                    }
                  }}
                  className="w-4 h-4 rounded border-gray-300 accent-[var(--color-primary)]"
                />
                <span className="text-sm font-medium text-[var(--color-text)]">
                  Contracted visit
                </span>
              </label>

              {isContractedVisit && (
                <div className="space-y-3">
                <div>
                  <label className="label">Patient Name</label>
                  <input
                    type="text"
                    className="input w-full"
                    placeholder="Name of the agency's patient/client"
                    value={patientName}
                    onChange={(e) => setPatientName(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="label">Contracted Agency</label>
                    <select
                      className="select w-full"
                      value={entityId ?? ''}
                      onChange={async (e) => {
                        const eid = parseInt(e.target.value, 10) || null;
                        setEntityId(eid);
                        if (eid) {
                          try {
                            const fees = await window.api.contractedEntities.listFeeSchedule(eid);
                            setEntityFeeSchedule(fees);
                            // Auto-set note type from entity default
                            const ent = entities.find((en) => en.id === eid);
                            if (ent?.default_note_type) setNoteType(ent.default_note_type);
                            // Auto-populate rate from fee schedule if note_type matches
                            const matchingFee = fees.find((f: EntityFeeSchedule) => f.service_type === (ent?.default_note_type || noteType));
                            if (matchingFee) {
                              setChargeAmount(matchingFee.default_rate);
                            }
                          } catch {}
                        } else {
                          setEntityFeeSchedule([]);
                        }
                      }}
                    >
                      <option value="">Select agency...</option>
                      {entities.map((ent) => (
                        <option key={ent.id} value={ent.id}>{ent.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label">Service Type</label>
                    <select
                      className="select w-full"
                      value={noteType}
                      disabled={Boolean(existingSignedAt)}
                      onChange={(e) => {
                        setNoteType(e.target.value);
                        // Auto-populate rate
                        const matchingFee = entityFeeSchedule.find((f) => f.service_type === e.target.value);
                        if (matchingFee) {
                          setChargeAmount(matchingFee.default_rate);
                          setRateOverride(null);
                        }
                      }}
                    >
                      <option value="">Select...</option>
                      <option value="soap">SOAP Note</option>
                      <option value="progress_report">Progress Report</option>
                      <option value="recertification">Recertification</option>
                      <option value="discharge">Discharge</option>
                    </select>
                  </div>
                  <div>
                    <label className="label">Rate Override</label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)]">$</span>
                      <input
                        type="number"
                        className="input pl-7 w-full"
                        placeholder="Use default"
                        step={0.01}
                        value={rateOverride ?? ''}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          setRateOverride(isNaN(val) ? null : val);
                          if (!isNaN(val)) setChargeAmount(val);
                        }}
                      />
                    </div>
                  </div>
                  {rateOverride !== null && (
                    <div className="md:col-span-3">
                      <label className="label">Override Reason</label>
                      <input
                        className="input w-full"
                        placeholder="Reason for rate override..."
                        value={rateOverrideReason}
                        onChange={(e) => setRateOverrideReason(e.target.value)}
                      />
                    </div>
                  )}
                </div>
                </div>
              )}
            </fieldset>
          )}
        </div>
        )}

        {/* ── Compliance Status & Note Mode Dropdown ── */}
        {complianceData && (() => {
          const isOverdue = complianceData.next_progress_due && new Date(complianceData.next_progress_due) < new Date();
          const isApproaching = complianceData.visits_since_last_progress >= (complianceData.progress_visit_threshold - 2);
          const isDue = isOverdue || isApproaching;
          return (
            <div className={`card p-4 mb-4 ${isProgressReport ? 'border-l-4 border-l-teal-500 bg-teal-50/30' : isDischarge ? 'border-l-4 border-l-amber-500 bg-amber-50/30' : isDue ? 'border-l-4 border-l-red-400' : ''}`}>
              {/* Compliance Info — always visible */}
              <div className={`flex items-center gap-3 text-xs ${isDue ? '' : 'text-teal-700'}`}>
                <div className="flex items-center gap-1.5">
                  <ClipboardCheck className={`w-4 h-4 ${isDue ? 'text-red-500' : 'text-teal-600'}`} />
                  <span className={`font-semibold ${isDue ? 'text-red-600' : ''}`}>
                    Visits: {complianceData.visits_since_last_progress} / {complianceData.progress_visit_threshold}
                  </span>
                </div>
                {complianceData.next_progress_due && (
                  <span className={isDue ? 'font-bold text-red-600 animate-pulse' : 'text-teal-600'}>
                    {isOverdue ? '⚠ PR OVERDUE' : `Due: ${complianceData.next_progress_due}`}
                  </span>
                )}
                {complianceData.last_progress_date && (
                  <span className="text-[var(--color-text-tertiary)]">
                    Last: {complianceData.last_progress_date}
                  </span>
                )}
                {isDue && !existingSignedAt && noteMode === 'soap' && (
                  <button
                    className="text-xs font-semibold text-red-600 hover:text-red-800 underline ml-auto"
                    onClick={() => handleNoteModeChange('progress_report')}
                  >
                    Enable Progress Report
                  </button>
                )}
              </div>

              {/* Note Mode dropdown */}
              {!existingSignedAt && (
                <div className="flex items-center gap-3 mt-3 pt-3 border-t border-[var(--color-border)]">
                  <label className="text-sm font-semibold text-[var(--color-text)]">Note Type:</label>
                  <select
                    className="select text-sm"
                    value={noteMode}
                    onChange={(e) => handleNoteModeChange(e.target.value as NoteMode)}
                    disabled={!!existingSignedAt || isStandaloneDischarge}
                  >
                    <option value="soap">Standard SOAP</option>
                    <option value="progress_report">Progress Report</option>
                    <option value="discharge">Discharge Summary</option>
                  </select>
                </div>
              )}
              {existingSignedAt && noteMode !== 'soap' && (
                <div className="flex items-center gap-2 mt-2">
                  {isProgressReport && <ClipboardCheck className="w-4 h-4 text-teal-600" />}
                  {isDischarge && <LogOut className="w-4 h-4 text-amber-600" />}
                  <span className={`text-sm font-semibold ${isProgressReport ? 'text-teal-700' : 'text-amber-700'}`}>
                    {isProgressReport ? 'Progress Report' : 'Discharge Summary'}
                  </span>
                </div>
              )}
            </div>
          );
        })()}
        {!complianceData && (
          <div className={`card p-4 mb-4 ${isProgressReport ? 'border-l-4 border-l-teal-500 bg-teal-50/30' : isDischarge ? 'border-l-4 border-l-amber-500 bg-amber-50/30' : ''}`}>
            {!existingSignedAt ? (
              <div className="flex items-center gap-3">
                <label className="text-sm font-semibold text-[var(--color-text)]">Note Type:</label>
                <select
                  className="select text-sm"
                  value={noteMode}
                  onChange={(e) => handleNoteModeChange(e.target.value as NoteMode)}
                  disabled={!!existingSignedAt || isStandaloneDischarge}
                >
                  <option value="soap">Standard SOAP</option>
                  <option value="progress_report">Progress Report</option>
                  <option value="discharge">Discharge Summary</option>
                </select>
              </div>
            ) : noteMode !== 'soap' ? (
              <div className="flex items-center gap-2">
                {isProgressReport && <ClipboardCheck className="w-4 h-4 text-teal-600" />}
                {isDischarge && <LogOut className="w-4 h-4 text-amber-600" />}
                <span className={`text-sm font-semibold ${isProgressReport ? 'text-teal-700' : 'text-amber-700'}`}>
                  {isProgressReport ? 'Progress Report' : 'Discharge Summary'}
                </span>
              </div>
            ) : null}
          </div>
        )}

        {/* SOAP Sections — hidden for standalone discharge */}
        {!isStandaloneDischarge && (<>
        {/* Section 1 (Subjective / Data / Behavior) */}
        <SOAPSectionCard
          title={NOTE_FORMAT_SECTIONS[noteFormat][0].label}
          sectionCode="S"
          discipline={discipline}
          value={subjective}
          onChange={setSubjective}
          textareaRef={subjectiveRef}
          noteBankBtnRef={subjectiveBtnRef}
          noteBankOpen={noteBankOpen}
          setNoteBankOpen={setNoteBankOpen}
          onInsert={getNoteBankInsertHandler('S')}
          anchorRef={getNoteBankButtonRef('S')}
          placeholder={NOTE_FORMAT_SECTIONS[noteFormat][0].placeholder}
          disabled={locked}
          priorityCategories={combinedPriority}
          belowHeader={isProgressReport ? (
            <LookBack
              sources={mergeSources(
                reportSources(priorDocs, 'subjective', lookBackRange),
                evalSources(priorDocs, 'current_complaints', { ...lookBackRange, section: 'Current Complaints' }),
              )}
              current={subjective}
              disabled={locked}
              onAdd={(text) => setSubjective(addPriorText(subjective, text))}
            />
          ) : undefined}
        />

        {/* Goals Addressed — sits right above Objective so the therapist sees and logs goals first,
            then scrolls down to Objective to add detail */}
        {!isDischarge && activeGoals.length > 0 && (
          <div className="card p-4 mb-4">
            <h3 className="card-head text-sm font-semibold text-[var(--color-text)] mb-1 flex items-center gap-2">
              <Target className="w-4 h-4 text-[var(--color-primary)]" />
              Goals Addressed
            </h3>
            <p className="text-[11px] text-[var(--color-text-secondary)] mb-2">
              Start here: check a goal or pick this session's performance. That marks it addressed and adds its line to the Objective section below, ready for you to finish.
            </p>
            <div className="space-y-1">
              {activeGoals.map((goal) => {
                const isAddressed = goalsAddressed.includes(goal.id);
                const mt = (goal.measurement_type || 'percentage') as MeasurementType;
                const sp = sessionProgress[goal.id];
                const opts = METRIC_OPTIONS[mt];
                const expanded = expandedGoalRows.includes(goal.id);
                const hasDetail = !!(goal.baseline_value || goal.baseline > 0 || goal.target_value || goal.target > 0 || (goalHistories[goal.id]?.length ?? 0) >= 2);
                const setVal = (val: string, num: number) => {
                  setSessionProgress((prev) => {
                    const next = { ...prev };
                    if (!val) { delete next[goal.id]; }
                    else { next[goal.id] = { value: val, numeric: num, measurement_type: mt }; }
                    return next;
                  });
                  if (val && !isAddressed) toggleGoalAddressed(goal.id);
                  if (val || isAddressed) syncGoalToObjective(goal, true, val);
                };
                return (
                  <div
                    key={goal.id}
                    className={`rounded-lg border transition-colors ${isAddressed ? 'border-[var(--color-primary)]/30 bg-[var(--color-primary)]/5' : 'border-transparent hover:bg-gray-50'}`}
                  >
                    <div className="flex items-start gap-2 px-2 py-1.5">
                      <input
                        type="checkbox"
                        checked={isAddressed}
                        onChange={() => {
                          toggleGoalAddressed(goal.id);
                          syncGoalToObjective(goal, !isAddressed, sp?.value || '');
                        }}
                        className="w-4 h-4 mt-0.5 rounded border-gray-300 text-[var(--color-primary)] accent-[var(--color-primary)] flex-shrink-0"
                      />
                      <span className={`badge text-[10px] mt-0.5 flex-shrink-0 ${goal.goal_type === 'STG' ? 'bg-blue-100 text-blue-700' : 'bg-purple-100 text-purple-700'}`}>
                        {goal.goal_type}
                      </span>
                      <span className="text-sm text-[var(--color-text)] flex-1 min-w-0 break-words leading-snug pt-px">
                        {goal.goal_text}
                      </span>
                      {mt !== 'custom_text' && (
                        opts ? (
                          <select
                            className="select text-xs py-1 w-[5.5rem] flex-shrink-0"
                            value={sp?.value || ''}
                            disabled={locked}
                            onChange={(e) => {
                              const o = opts.find(x => x.value === e.target.value);
                              setVal(o ? o.value : '', o ? o.numeric : 0);
                            }}
                            title="This session"
                          >
                            <option value="">—</option>
                            {opts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select>
                        ) : (
                          <input
                            type="number"
                            className="input text-xs w-16 px-2 py-1 flex-shrink-0"
                            placeholder="val"
                            value={sp?.value || ''}
                            disabled={locked}
                            onChange={(e) => { const v = e.target.value; setVal(v, parseInt(v, 10) || 0); }}
                            title="This session"
                          />
                        )
                      )}
                      {hasDetail ? (
                        <button
                          type="button"
                          className="p-0.5 text-gray-400 hover:text-gray-600 flex-shrink-0"
                          onClick={() => toggleGoalRowExpand(goal.id)}
                          title="Show progress toward target + trend"
                        >
                          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </button>
                      ) : <span className="w-[18px] flex-shrink-0" />}
                    </div>
                    {expanded && hasDetail && (
                      <div className="pl-8 pr-3 pb-2 space-y-2">
                        {(goal.baseline_value || goal.baseline > 0 || goal.target_value || goal.target > 0) && (
                          <GoalProgressBar
                            measurement_type={mt}
                            baseline_value={goal.baseline_value || `${goal.baseline}`}
                            baseline_numeric={goal.baseline ?? 0}
                            current_value={sp?.value || undefined}
                            current_numeric={sp?.numeric ?? undefined}
                            target_value={goal.target_value || `${goal.target}`}
                            target_numeric={goal.target ?? 0}
                            compact
                          />
                        )}
                        {goalHistories[goal.id]?.length >= 2 && (
                          <GoalProgressTimeline
                            history={goalHistories[goal.id]}
                            measurement_type={mt}
                            target_value={goal.target_value || `${goal.target}`}
                            target_numeric={goal.target ?? 0}
                            baseline_numeric={goal.baseline ?? 0}
                            instrument={goal.instrument}
                            compact
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Section 2 (Objective / Assessment / Intervention) */}
        <SOAPSectionCard
          title={NOTE_FORMAT_SECTIONS[noteFormat][1].label}
          sectionCode="O"
          discipline={discipline}
          value={objective}
          onChange={setObjective}
          textareaRef={objectiveRef}
          noteBankBtnRef={objectiveBtnRef}
          noteBankOpen={noteBankOpen}
          setNoteBankOpen={setNoteBankOpen}
          onInsert={getNoteBankInsertHandler('O')}
          anchorRef={getNoteBankButtonRef('O')}
          placeholder={NOTE_FORMAT_SECTIONS[noteFormat][1].placeholder}
          disabled={locked}
          priorityCategories={combinedPriority}
          extraChips={locked ? undefined : goalObjectiveChips}
          onExtraChipInsert={handleGoalChipInsert}
        />

        {/* ── Goal Progress (Progress Report only) ── */}
        {isProgressReport && (
          <div className="card p-5 mb-4 bg-teal-50/30 border-l-4 border-l-teal-400">
            <h2 className="card-head text-base font-semibold text-[var(--color-text)] mb-4 flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-teal-600" />
              Goal Progress
            </h2>
            <div className="space-y-4">
              {progressReportGoals.map((prg, idx) => (
                <div key={prg.goal_id} className="p-4 rounded-lg bg-white border border-[var(--color-border)]">
                  <div className="flex items-center gap-2 mb-2">
                    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${prg.goal_type === 'LTG' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}`}>
                      {prg.goal_type}
                    </span>
                    <p className="text-sm font-medium text-[var(--color-text)] flex-1">{prg.goal_text_snapshot}</p>
                  </div>
                  {/* Progress History Timeline */}
                  {goalHistories[prg.goal_id]?.length >= 2 && (
                    <GoalProgressTimeline
                      history={goalHistories[prg.goal_id]}
                      measurement_type={prg.measurement_type || 'percentage'}
                      target_value={prg.target_value_snapshot || `${prg.target_snapshot}`}
                      target_numeric={prg.target_snapshot ?? 0}
                      baseline_numeric={prg.baseline_snapshot ?? 0}
                      defaultExpanded={true}
                    />
                  )}
                  {/* GoalProgressBar (shown when no history available) */}
                  {(!goalHistories[prg.goal_id] || goalHistories[prg.goal_id].length < 2) && (prg.baseline_value_snapshot || prg.baseline_snapshot > 0 || prg.target_value_snapshot || prg.target_snapshot > 0) && (
                    <GoalProgressBar
                      measurement_type={(prg.measurement_type || 'percentage') as MeasurementType}
                      baseline_value={prg.baseline_value_snapshot || `${prg.baseline_snapshot}`}
                      baseline_numeric={prg.baseline_snapshot ?? 0}
                      current_value={prg.current_value || undefined}
                      current_numeric={prg.current_numeric ?? undefined}
                      target_value={prg.target_value_snapshot || `${prg.target_snapshot}`}
                      target_numeric={prg.target_snapshot ?? 0}
                    />
                  )}
                  {/* Current Level chips for measurement type */}
                  {prg.measurement_type && prg.measurement_type !== 'custom_text' && (
                    <div className="mb-3">
                      <MeasurementChips
                        measurement_type={(prg.measurement_type || 'percentage') as MeasurementType}
                        label="Current Level"
                        value={prg.current_value || ''}
                        numericValue={prg.current_numeric ?? 0}
                        colorScheme="target"
                        disabled={locked}
                        onSelect={(val, num) => {
                          const updated = [...progressReportGoals];
                          updated[idx] = { ...updated[idx], current_value: val, current_numeric: num };
                          setProgressReportGoals(updated);
                        }}
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="label text-xs">Status</label>
                      <select className="select text-sm w-full" value={prg.status_at_report}
                        disabled={locked}
                        onChange={(e) => {
                          const updated = [...progressReportGoals];
                          updated[idx] = { ...updated[idx], status_at_report: e.target.value as ProgressReportGoalStatus };
                          setProgressReportGoals(updated);
                        }}>
                        {Object.entries(PROGRESS_REPORT_GOAL_STATUS_LABELS).map(([val, label]) => (
                          <option key={val} value={val}>{label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="label text-xs">Performance Summary</label>
                      <input className="input text-sm w-full" placeholder="Brief narrative (metric captured above)"
                        disabled={locked}
                        value={prg.performance_data}
                        onChange={(e) => {
                          const updated = [...progressReportGoals];
                          updated[idx] = { ...updated[idx], performance_data: e.target.value };
                          setProgressReportGoals(updated);
                        }} />
                    </div>
                  </div>
                  <div className="mt-2">
                    <label className="label text-xs">Clinical Notes</label>
                    <textarea className="textarea text-sm" rows={2}
                      disabled={locked}
                      placeholder="Goal-specific observations..."
                      value={prg.clinical_notes}
                      onChange={(e) => {
                        const updated = [...progressReportGoals];
                        updated[idx] = { ...updated[idx], clinical_notes: e.target.value };
                        setProgressReportGoals(updated);
                      }} />
                  </div>
                </div>
              ))}
            </div>

            {/* Goals Met / Completed */}
            {goals.filter(g => g.status === 'met' || g.status === 'discontinued').length > 0 && (
              <div className="mt-5 pt-4 border-t border-teal-200">
                <h3 className="text-sm font-semibold text-[var(--color-text)] mb-2 flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 text-green-500" />
                  Goals Met / Completed
                </h3>
                <div className="space-y-1.5">
                  {goals.filter(g => g.status === 'met' || g.status === 'discontinued').map((goal) => (
                    <div key={goal.id} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white/60 border border-green-100">
                      <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                        goal.status === 'met' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
                      }`}>
                        {goal.status === 'met' ? '✓ Met' : "DC'd"}
                      </span>
                      <span className="text-xs text-[var(--color-text-secondary)] flex-1">{goal.goal_text}</span>
                      {(goal.baseline_value || goal.baseline > 0 || goal.target_value || goal.target > 0) && (
                        <span className="flex items-center gap-1 text-[10px] font-medium shrink-0">
                          <span className="px-1 py-0.5 rounded bg-amber-50 text-amber-600">
                            {goal.baseline_value
                              ? formatMetricValue((goal.measurement_type || 'percentage') as MeasurementType, goal.baseline_value)
                              : `${goal.baseline}%`}
                          </span>
                          <span className="text-[var(--color-text-secondary)]">&rarr;</span>
                          <span className="px-1 py-0.5 rounded bg-emerald-50 text-emerald-600">
                            {goal.target_value
                              ? formatMetricValue((goal.measurement_type || 'percentage') as MeasurementType, goal.target_value)
                              : `${goal.target}%`}
                          </span>
                        </span>
                      )}
                      {goal.met_date && <span className="text-[10px] text-green-600">{goal.met_date}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Staged goals promotion area */}
            {stagedGoals.length > 0 && !existingSignedAt && (
              <div className="mt-5 pt-4 border-t border-teal-200">
                <h3 className="text-sm font-semibold text-[var(--color-text)] mb-3 flex items-center gap-2">
                  <Flag className="w-4 h-4 text-amber-500" />
                  Staged Goals for Review
                </h3>
                <div className="space-y-2">
                  {stagedGoals.map((sg) => (
                    <div key={sg.id} className="flex items-start gap-3 p-3 rounded-lg bg-amber-50 border border-amber-200">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-[var(--color-text)]">{sg.goal_text}</p>
                        {sg.rationale && <p className="text-xs text-[var(--color-text-secondary)] italic mt-0.5">{sg.rationale}</p>}
                      </div>
                      <button className="btn-primary text-xs px-2 py-1 whitespace-nowrap" onClick={async () => {
                        const noteIdForPromote = savedNoteId;
                        if (!noteIdForPromote || !clientId) return;
                        try {
                          const result = await window.api.stagedGoals.promote(sg.id, noteIdForPromote);
                          setProgressReportGoals(prev => [...prev, {
                            goal_id: result.goal.id, goal_text_snapshot: result.goal.goal_text,
                            goal_type: result.goal.goal_type || 'STG',
                            status_at_report: 'progressing' as ProgressReportGoalStatus,
                            performance_data: '', clinical_notes: '',
                            is_new_goal: true, is_staged_promotion: true, staged_goal_id: sg.id,
                            baseline_snapshot: result.goal.baseline ?? 0, target_snapshot: result.goal.target ?? 0,
                            measurement_type: result.goal.measurement_type || 'percentage',
                            current_value: '', current_numeric: 0,
                            baseline_value_snapshot: result.goal.baseline_value || '',
                            target_value_snapshot: result.goal.target_value || '',
                          }]);
                          const [updatedStaged, updatedGoals] = await Promise.all([
                            window.api.stagedGoals.listByClient(parseInt(clientId, 10)),
                            window.api.goals.listByClient(parseInt(clientId, 10)),
                          ]);
                          setStagedGoals(updatedStaged);
                          setGoals(updatedGoals);
                        } catch (err) { console.error('Failed to promote staged goal:', err); }
                      }}>+ Add to POC</button>
                      <button className="btn-ghost text-xs px-2 py-1 whitespace-nowrap" onClick={async () => {
                        if (!clientId) return;
                        await window.api.stagedGoals.dismiss(sg.id, 'Dismissed during progress report');
                        const updatedStaged = await window.api.stagedGoals.listByClient(parseInt(clientId, 10));
                        setStagedGoals(updatedStaged);
                      }}>Dismiss</button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Section 3 (Assessment / Plan / Response) */}
        <div className="card p-6 mb-6 bg-violet-50/50">
          <div className="card-head flex items-center justify-between mb-3">
            <h2 className="section-title mb-0">{NOTE_FORMAT_SECTIONS[noteFormat][2].label}</h2>
            <div className="relative">
              <button
                ref={assessmentBtnRef}
                className="btn-ghost btn-sm flex items-center gap-1.5"
                onClick={() =>
                  setNoteBankOpen(noteBankOpen === 'A' ? null : 'A')
                }
              >
                <BookOpen className="w-3.5 h-3.5" />
                Note Bank
              </button>
              <NoteBankPopover
                isOpen={noteBankOpen === 'A'}
                onClose={() => setNoteBankOpen(null)}
                onInsert={getNoteBankInsertHandler('A')}
                discipline={discipline}
                section="A"
                anchorRef={assessmentBtnRef}
                priorityCategories={combinedPriority}
              />
            </div>
          </div>

          {/* Quick Chips Row */}
          <div className="mb-3">
            <QuickChips
              discipline={discipline}
              section="A"
              onInsert={getNoteBankInsertHandler('A')}
              maxChips={6}
              onOpenFullBank={() => setNoteBankOpen('A')}
              priorityCategories={combinedPriority}
            />
          </div>

          <SmartTextarea
            ref={assessmentRef}
            className="textarea"
            rows={4}
            placeholder={NOTE_FORMAT_SECTIONS[noteFormat][2].placeholder || 'Clinical assessment and progress toward goals...'}
            value={assessment}
            onChange={setAssessment}
            discipline={discipline}
            section="A"
            disabled={locked}
          />
        </div>

        {/* ── Clinical Summary (Progress Report only) ── */}
        {isProgressReport && (
          <div className="card p-5 mb-4 bg-teal-50/30 border-l-4 border-l-teal-400">
            <h2 className="card-head text-base font-semibold text-[var(--color-text)] mb-3">Clinical Summary</h2>
            <LookBack
              sources={mergeSources(
                reportSources(priorDocs, 'clinical_summary', lookBackRange),
                evalSources(priorDocs, 'clinical_impression', { ...lookBackRange, section: 'Clinical Impression' }),
              )}
              current={clinicalSummary}
              disabled={locked}
              onAdd={(text) => setClinicalSummary(addPriorText(clinicalSummary, text))}
            />
            <textarea
              className="textarea"
              rows={4}
              disabled={locked}
              placeholder="Summarize overall progress, changes in functional status, response to treatment, and rationale for continued skilled services..."
              value={clinicalSummary}
              onChange={(e) => setClinicalSummary(e.target.value)}
            />
          </div>
        )}

        {/* Section 4 (Plan) — hidden for DAP format */}
        {NOTE_FORMAT_SECTIONS[noteFormat][3].label !== '(unused)' && (
          <SOAPSectionCard
            title={NOTE_FORMAT_SECTIONS[noteFormat][3].label}
            sectionCode="P"
            discipline={discipline}
            value={plan}
            onChange={setPlan}
            textareaRef={planRef}
            noteBankBtnRef={planBtnRef}
            noteBankOpen={noteBankOpen}
            setNoteBankOpen={setNoteBankOpen}
            onInsert={getNoteBankInsertHandler('P')}
            anchorRef={getNoteBankButtonRef('P')}
            placeholder={NOTE_FORMAT_SECTIONS[noteFormat][3].placeholder}
            disabled={locked}
            priorityCategories={combinedPriority}
          />
        )}

        {/* ── Plan of Care Update (Progress Report only) ── */}
        {isProgressReport && (
          <div className="card p-5 mb-4 bg-teal-50/30 border-l-4 border-l-teal-400">
            <h2 className="card-head text-base font-semibold text-[var(--color-text)] mb-3">Plan of Care Update</h2>
            <div className="grid grid-cols-2 gap-4 mb-4">
              <div>
                <label className="label text-xs">Frequency (sessions/week)</label>
                <input type="number" className="input" min={1} max={7}
                  disabled={locked}
                  value={prFrequencyPerWeek ?? ''}
                  onChange={(e) => setPrFrequencyPerWeek(parseInt(e.target.value) || null)} />
              </div>
              <div>
                <label className="label text-xs">Duration (weeks)</label>
                <input type="number" className="input" min={1}
                  disabled={locked}
                  value={prDurationWeeks ?? ''}
                  onChange={(e) => setPrDurationWeeks(parseInt(e.target.value) || null)} />
              </div>
            </div>
            {lastFreq && !existingSignedAt && (prFrequencyPerWeek !== lastFreq.perWeek || prDurationWeeks !== lastFreq.weeks) && (
              <button
                type="button"
                className="-mt-2 mb-4 inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[11px] font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-primary)] hover:border-[var(--color-primary)] transition-colors"
                title={`Use the frequency and duration from ${lastFreq.label}`}
                onClick={() => { setPrFrequencyPerWeek(lastFreq.perWeek); setPrDurationWeeks(lastFreq.weeks); }}
              >
                <History size={12} />
                Add from last: {lastFreq.perWeek}x/week for {lastFreq.weeks} weeks
                <span className="font-normal">({lastFreq.label})</span>
              </button>
            )}
            <div className="mb-4">
              <label className="label text-xs">Continued Treatment Justification</label>
              <LookBack
                sources={reportSources(priorDocs, 'continued_treatment_justification', lookBackRange)}
                current={continuedTreatmentJustification}
                disabled={locked}
                onAdd={(text) => setContinuedTreatmentJustification(addPriorText(continuedTreatmentJustification, text))}
              />
              <textarea className="textarea" rows={3}
                disabled={locked}
                placeholder="Justify continued skilled therapy services: patient demonstrates ongoing potential for functional improvement as evidenced by..."
                value={continuedTreatmentJustification}
                onChange={(e) => setContinuedTreatmentJustification(e.target.value)} />
            </div>
            <div>
              <label className="label text-xs">Additional Plan of Care Notes</label>
              <LookBack
                sources={mergeSources(
                  reportSources(priorDocs, 'plan_of_care_update', lookBackRange),
                  evalSources(priorDocs, 'treatment_plan', { ...lookBackRange, section: 'Treatment Plan' }),
                )}
                current={planOfCareUpdate}
                disabled={locked}
                onAdd={(text) => setPlanOfCareUpdate(addPriorText(planOfCareUpdate, text))}
              />
              <textarea className="textarea" rows={2}
                disabled={locked}
                placeholder="Updates to treatment approach, goals, or discharge planning..."
                value={planOfCareUpdate}
                onChange={(e) => setPlanOfCareUpdate(e.target.value)} />
            </div>
          </div>
        )}
        </>)}

        {/* ══════════ DISCHARGE CONTENT SECTIONS ══════════ */}
        {isDischarge && (
          <>
          {/* Section 1: Discharge Reason */}
          <div className="card p-5 mb-4 bg-amber-50/30 border-l-4 border-l-amber-400">
            <h2 className="card-head text-base font-semibold text-[var(--color-text)] mb-4 flex items-center gap-2">
              <LogOut className="w-5 h-5 text-amber-600" />
              Discharge Reason
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="label text-xs">Reason</label>
                <select
                  className="select text-sm w-full"
                  value={dischargeData.discharge_reason}
                  disabled={locked}
                  onChange={(e) => setDischargeData(prev => ({ ...prev, discharge_reason: e.target.value as DischargeReason }))}
                >
                  {Object.entries(DISCHARGE_REASON_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>{label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label text-xs">Details {dischargeData.discharge_reason === 'other' && <span className="text-red-500">*</span>}</label>
                <input
                  className="input text-sm w-full"
                  placeholder="Additional details..."
                  disabled={locked}
                  value={dischargeData.discharge_reason_detail}
                  onChange={(e) => setDischargeData(prev => ({ ...prev, discharge_reason_detail: e.target.value }))}
                />
              </div>
            </div>
          </div>

          {/* Section 2: Episode Summary (Auto-Populated) */}
          <div className="card p-5 mb-4 bg-amber-50/30 border-l-4 border-l-amber-400">
            <h2 className="card-head text-base font-semibold text-[var(--color-text)] mb-4 flex items-center gap-2">
              <FileText className="w-5 h-5 text-amber-600" />
              Episode Summary
            </h2>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
              <div>
                <label className="label text-xs">Start of Care</label>
                <input type="date" className="input text-sm" disabled={locked}
                  value={dischargeData.start_of_care}
                  onChange={(e) => setDischargeData(prev => ({ ...prev, start_of_care: e.target.value }))} />
              </div>
              <div>
                <label className="label text-xs">Discharge Date</label>
                <input type="date" className="input text-sm" disabled={locked}
                  value={dischargeData.discharge_date || dateOfService}
                  onChange={(e) => setDischargeData(prev => ({ ...prev, discharge_date: e.target.value }))} />
              </div>
              <div>
                <label className="label text-xs">Total Visits</label>
                <input type="number" className="input text-sm" disabled={locked}
                  value={dischargeData.total_visits}
                  onChange={(e) => setDischargeData(prev => ({ ...prev, total_visits: parseInt(e.target.value) || 0 }))} />
              </div>
              <div>
                <label className="label text-xs">Frequency (sessions/week)</label>
                <input type="number" className="input text-sm" min={1} max={7} disabled={locked}
                  value={dischargeData.frequency_per_week ?? ''}
                  onChange={(e) => setDischargeData(prev => ({ ...prev, frequency_per_week: parseInt(e.target.value) || null }))} />
              </div>
              <div>
                <label className="label text-xs">Duration (weeks)</label>
                <input type="number" className="input text-sm" min={1} disabled={locked}
                  value={dischargeData.duration_weeks ?? ''}
                  onChange={(e) => setDischargeData(prev => ({ ...prev, duration_weeks: parseInt(e.target.value) || null }))} />
              </div>
              <div>
                <label className="label text-xs">Discipline</label>
                <input className="input text-sm" disabled={locked}
                  value={dischargeData.discipline}
                  onChange={(e) => setDischargeData(prev => ({ ...prev, discipline: e.target.value }))} />
              </div>
            </div>
            <div className="mt-3">
              <label className="label text-xs">Primary Diagnosis</label>
              <input className="input text-sm w-full" disabled={locked}
                value={dischargeData.primary_dx}
                onChange={(e) => setDischargeData(prev => ({ ...prev, primary_dx: e.target.value }))} />
            </div>
          </div>

          {/* Section 3: Final Goal Status (REQUIRED) */}
          <div className="card p-5 mb-4 bg-amber-50/30 border-l-4 border-l-amber-400">
            <h2 className="card-head text-base font-semibold text-[var(--color-text)] mb-4 flex items-center gap-2">
              <Target className="w-5 h-5 text-amber-600" />
              Final Goal Status
            </h2>
            {dischargeGoals.some(g => !g.status_at_report) && (
              <div className="flex items-center gap-2 text-xs text-amber-700 bg-amber-100 rounded-lg p-2.5 mb-4">
                <AlertTriangle className="w-4 h-4" />
                All goals must have a final status to sign.
              </div>
            )}
            <div className="space-y-4">
              {dischargeGoals.map((dg, idx) => (
                <div key={dg.goal_id} className="p-4 rounded-lg bg-white border border-[var(--color-border)]">
                  <div className="flex items-center gap-2 mb-2">
                    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${dg.goal_type === 'LTG' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}`}>
                      {dg.goal_type}
                    </span>
                    <p className="text-sm font-medium text-[var(--color-text)] flex-1">{dg.goal_text_snapshot}</p>
                  </div>
                  {/* Progress History Timeline (read-only for discharge) */}
                  {goalHistories[dg.goal_id]?.length >= 2 && (
                    <GoalProgressTimeline
                      history={goalHistories[dg.goal_id]}
                      measurement_type={(dg.measurement_type as string) || 'percentage'}
                      target_value={dg.target_value_snapshot || `${dg.target_snapshot}`}
                      target_numeric={dg.target_snapshot ?? 0}
                      baseline_numeric={dg.baseline_snapshot ?? 0}
                      defaultExpanded={true}
                    />
                  )}
                  {/* GoalProgressBar for discharge (fallback when no history) */}
                  {(!goalHistories[dg.goal_id] || goalHistories[dg.goal_id].length < 2) && (dg.baseline_value_snapshot || dg.baseline_snapshot > 0 || dg.target_value_snapshot || dg.target_snapshot > 0) && (
                    <GoalProgressBar
                      measurement_type={(dg.measurement_type || 'percentage') as MeasurementType}
                      baseline_value={dg.baseline_value_snapshot || `${dg.baseline_snapshot}`}
                      baseline_numeric={dg.baseline_snapshot ?? 0}
                      current_value={dg.current_value || undefined}
                      current_numeric={dg.current_numeric ?? undefined}
                      target_value={dg.target_value_snapshot || `${dg.target_snapshot}`}
                      target_numeric={dg.target_snapshot ?? 0}
                    />
                  )}
                  {/* Final Level chips for measurement type */}
                  {dg.measurement_type && dg.measurement_type !== 'custom_text' && (
                    <div className="mb-3">
                      <MeasurementChips
                        measurement_type={(dg.measurement_type || 'percentage') as MeasurementType}
                        label="Final Level at Discharge"
                        value={dg.current_value || ''}
                        numericValue={dg.current_numeric ?? 0}
                        colorScheme="target"
                        disabled={locked}
                        onSelect={(val, num) => {
                          const updated = [...dischargeGoals];
                          updated[idx] = { ...updated[idx], current_value: val, current_numeric: num };
                          setDischargeGoals(updated);
                        }}
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="label text-xs">Final Status <span className="text-red-500">*</span></label>
                      <select className="select text-sm w-full" value={dg.status_at_report}
                        disabled={locked}
                        onChange={(e) => {
                          const updated = [...dischargeGoals];
                          updated[idx] = { ...updated[idx], status_at_report: e.target.value };
                          setDischargeGoals(updated);
                        }}>
                        <option value="">— Select —</option>
                        {Object.entries(DISCHARGE_GOAL_STATUS_LABELS).map(([val, label]) => (
                          <option key={val} value={val}>{label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="label text-xs">Final Performance</label>
                      <input className="input text-sm w-full" placeholder="e.g., 90% accuracy, independent"
                        disabled={locked}
                        value={dg.performance_data}
                        onChange={(e) => {
                          const updated = [...dischargeGoals];
                          updated[idx] = { ...updated[idx], performance_data: e.target.value };
                          setDischargeGoals(updated);
                        }} />
                    </div>
                  </div>
                  <div className="mt-2">
                    <label className="label text-xs">Summary</label>
                    <textarea className="textarea text-sm" rows={2}
                      disabled={locked}
                      placeholder="Goal-specific summary..."
                      value={dg.clinical_notes}
                      onChange={(e) => {
                        const updated = [...dischargeGoals];
                        updated[idx] = { ...updated[idx], clinical_notes: e.target.value };
                        setDischargeGoals(updated);
                      }} />
                  </div>
                </div>
              ))}
              {dischargeGoals.length === 0 && (
                <p className="text-sm text-[var(--color-text-secondary)] italic">No goals found for this client.</p>
              )}
            </div>
          </div>

          {/* Section 4: Functional Outcomes */}
          <div className="card p-5 mb-4 bg-amber-50/30 border-l-4 border-l-amber-400">
            <h2 className="card-head text-base font-semibold text-[var(--color-text)] mb-4 flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-amber-600" />
              Functional Outcomes
            </h2>
            <div className="space-y-4">
              <div>
                <label className="label text-xs">Prior Level of Function</label>
                <textarea className="textarea text-sm" rows={3}
                  disabled={locked}
                  placeholder="Describe the patient's functional level prior to treatment..."
                  value={dischargeData.prior_level_of_function}
                  onChange={(e) => setDischargeData(prev => ({ ...prev, prior_level_of_function: e.target.value }))} />
              </div>
              <div>
                <label className="label text-xs">Current Level of Function</label>
                <textarea className="textarea text-sm" rows={3}
                  disabled={locked}
                  placeholder="Describe the patient's current functional level at discharge..."
                  value={dischargeData.current_level_of_function}
                  onChange={(e) => setDischargeData(prev => ({ ...prev, current_level_of_function: e.target.value }))} />
              </div>
            </div>
          </div>

          {/* Section 5: Discharge Recommendations */}
          <div className="card p-5 mb-4 bg-amber-50/30 border-l-4 border-l-amber-400">
            <h2 className="card-head text-base font-semibold text-[var(--color-text)] mb-4 flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-amber-600" />
              Discharge Recommendations
            </h2>
            <div className="space-y-3">
              {(Object.entries(DISCHARGE_RECOMMENDATION_LABELS) as [DischargeRecommendation, string][]).map(([key, label]) => (
                <div key={key}>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={dischargeData.recommendations.includes(key)}
                      disabled={locked}
                      onChange={(e) => {
                        setDischargeData(prev => ({
                          ...prev,
                          recommendations: e.target.checked
                            ? [...prev.recommendations, key]
                            : prev.recommendations.filter(r => r !== key),
                        }));
                      }}
                      className="mt-0.5 w-4 h-4 rounded border-gray-300 accent-amber-600"
                    />
                    <span className="text-sm text-[var(--color-text)]">{label}</span>
                  </label>
                  {key === 'referral' && dischargeData.recommendations.includes('referral') && (
                    <input className="input text-sm mt-1 ml-6" placeholder="Referred to..."
                      disabled={locked}
                      value={dischargeData.referral_to}
                      onChange={(e) => setDischargeData(prev => ({ ...prev, referral_to: e.target.value }))} />
                  )}
                  {key === 'return_to_therapy' && dischargeData.recommendations.includes('return_to_therapy') && (
                    <input className="input text-sm mt-1 ml-6" placeholder="Return to therapy if..."
                      disabled={locked}
                      value={dischargeData.return_to_therapy_if}
                      onChange={(e) => setDischargeData(prev => ({ ...prev, return_to_therapy_if: e.target.value }))} />
                  )}
                  {key === 'equipment' && dischargeData.recommendations.includes('equipment') && (
                    <input className="input text-sm mt-1 ml-6" placeholder="Equipment details..."
                      disabled={locked}
                      value={dischargeData.equipment_details}
                      onChange={(e) => setDischargeData(prev => ({ ...prev, equipment_details: e.target.value }))} />
                  )}
                </div>
              ))}
            </div>
            <div className="mt-4">
              <label className="label text-xs">Additional Recommendations</label>
              <textarea className="textarea text-sm" rows={3}
                disabled={locked}
                placeholder="Any additional recommendations, home program details, or follow-up instructions..."
                value={dischargeData.additional_recommendations}
                onChange={(e) => setDischargeData(prev => ({ ...prev, additional_recommendations: e.target.value }))} />
            </div>
          </div>
          </>
        )}

        {/* Signature */}
        <div className="card p-6 mb-6">
          <div className="card-head flex items-center gap-2 mb-4">
            <PenLine className="w-5 h-5 text-[var(--color-primary)]" />
            <h2 className="section-title mb-0">Signature</h2>
          </div>

          {/* Typed Signature */}
          <div className="mb-4">
            <label className="label">Typed Signature</label>
            <input
              type="text"
              className="input"
              placeholder="e.g. Jane Smith, PT, DPT"
              value={signatureTyped}
              onChange={(e) => setSignatureTyped(e.target.value)}
              disabled={locked}
            />
          </div>

          {/* Drawn Signature */}
          <div>
            <label className="label">Drawn Signature</label>
            {signatureImage ? (
              <div className="border-2 border-gray-200 rounded-lg overflow-hidden bg-white p-2">
                <img
                  src={signatureImage}
                  alt="Provider signature"
                  className="w-full max-h-[150px] object-contain"
                />
              </div>
            ) : (
              <div className="border-2 border-dashed border-gray-300 rounded-lg p-6 text-center">
                <p className="text-sm text-[var(--color-text-secondary)]">
                  No signature configured. Add one in Settings &gt; Signature.
                </p>
              </div>
            )}
          </div>

          {existingSignedAt && (
            <div className="mt-3 p-2 bg-emerald-50 rounded-lg">
              <p className="text-xs text-emerald-700 font-medium">
                Signed on {new Date(existingSignedAt).toLocaleString()}
              </p>
            </div>
          )}
        </div>

        {/* The amendment note: each time the signed note was amended, by whom, why and what changed */}
        {existingSignedAt && savedNoteId != null && (
          <AmendmentList
            entries={amendments.map((a) => ({
              key: a.id,
              signedAt: a.signed_at,
              signer: a.signature_typed,
              reason: a.reason,
              changes: a.changes,
              onViewOriginal: a.previous_signed_at ? () => viewVersionBefore(a.id) : undefined,
            }))}
          />
        )}

        {/* Action Buttons */}
        {justSigned ? (
          <>
            <div className="card p-5 mb-4 border-l-4 border-l-emerald-400 bg-emerald-50/50">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <p className="text-sm font-semibold text-emerald-800 flex items-center gap-2">
                    <CheckCircle className="w-4 h-4" />
                    Note signed {new Date(existingSignedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                  </p>
                  <p className="text-xs text-emerald-700 mt-1" data-billing-place>
                    {existingInvoice && `Invoice ${existingInvoice.invoice_number} created. `}
                    {billingPlace ? `Now in Billing: ${billingPlace}.` : 'What would you like to do next?'}
                  </p>
                </div>
                <div className="flex items-center flex-wrap gap-2 [&>button]:whitespace-nowrap">
                  <button
                    className="btn-ghost btn-sm"
                    onClick={() => goHome()}
                  >
                    {returnTo ? 'Back to Billing' : 'Back to Chart'}
                  </button>
                  <button
                    className="btn-secondary btn-sm flex items-center gap-1.5"
                    onClick={handleViewPdf}
                    title="View PDF"
                    data-view-pdf
                  >
                    <Eye className="w-4 h-4" />
                    View PDF
                  </button>
                  <button
                    className="btn-secondary btn-sm flex items-center gap-1.5"
                    onClick={handleDownloadPdf}
                    title="Download note as PDF"
                  >
                    <Download className="w-4 h-4" />
                    Download PDF
                  </button>
                  <button
                    className="btn-secondary btn-sm flex items-center gap-1.5"
                    onClick={handleGenerateSuperbill}
                    disabled={generatingSuperbill}
                  >
                    <FileText className="w-4 h-4" />
                    {generatingSuperbill ? 'Generating...' : 'Superbill'}
                  </button>
                  {existingInvoice || claimFormMade ? (
                    <button className="btn-primary btn-sm flex items-center gap-1.5" onClick={() => toBilling({ noteId: savedNoteId }, returnTo || '/billing')}>
                      <Receipt className="w-4 h-4" />
                      Show in Billing
                    </button>
                  ) : (
                    <>
                      <button
                        className={`${needsClaim ? 'btn-secondary' : 'btn-primary'} btn-sm flex items-center gap-1.5`}
                        onClick={handleCreateInvoice}
                        disabled={creatingInvoice}
                      >
                        <Receipt className="w-4 h-4" />
                        {creatingInvoice ? 'Creating...' : needsClaim ? 'Invoice Patient' : 'Create Invoice'}
                      </button>
                      {needsClaim && (
                        <button className="btn-primary btn-sm flex items-center gap-1.5" onClick={handleCreateClaim}>
                          <FileText className="w-4 h-4" />
                          Create Claim
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
            {showProNudge && (
              <div className="flex items-center justify-between px-4 py-2.5 mb-8 rounded-lg bg-[var(--color-primary)]/5 border border-[var(--color-primary)]/20">
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Tip: PocketChart can auto-generate skilled documentation from quick taps.
                </p>
                <button
                  className="text-xs text-[var(--color-text-secondary)] hover:text-[var(--color-text)] ml-4 flex-shrink-0"
                  onClick={async () => {
                    setShowProNudge(false);
                    try { await window.api.settings.set('pro_nudge_last_shown', new Date().toISOString()); } catch { /* ignore */ }
                  }}
                >
                  Dismiss
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="flex items-center justify-between pb-8">
            <div>
              {isEditing && !existingSignedAt && (
                <button
                  className={`flex items-center gap-2 text-sm font-medium px-3 py-2 rounded-lg transition-colors ${
                    confirmingDelete
                      ? 'bg-red-600 text-white hover:bg-red-700'
                      : 'text-red-600 hover:bg-red-50'
                  }`}
                  onClick={handleDelete}
                  disabled={saving}
                >
                  <Trash2 className="w-4 h-4" />
                  {confirmingDelete ? 'Click again to confirm' : 'Delete Note'}
                </button>
              )}
            </div>
            <div className="flex items-center gap-3">
            <button
              className="btn-ghost"
              onClick={() => goHome()}
              disabled={saving}
            >
              Cancel
            </button>
            {isEditing && (
              <button
                className="btn-ghost p-2 text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
                onClick={handleViewPdf}
                title="View PDF"
                aria-label="View PDF"
                data-view-pdf
              >
                <Eye className="w-4 h-4" />
              </button>
            )}
            {isEditing && (
              <button
                className="btn-ghost flex items-center gap-2 text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
                onClick={handleDownloadPdf}
                title="Download note as PDF"
              >
                <Download className="w-4 h-4" />
                PDF
              </button>
            )}
            {!existingSignedAt && (
            <button
              className="btn-primary flex items-center gap-2"
              onClick={() => handleSave(false)}
              disabled={saving}
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Draft'}
            </button>
            )}
            {locked ? (
              <>
                {canAmend && (
                  <button type="button" className="btn-secondary" onClick={() => setAskAmendReason(true)}>
                    Amend
                  </button>
                )}
                <span className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-emerald-700" data-signed-chip>
                  <CheckCircle className="w-4 h-4" /> Signed {new Date(existingSignedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                </span>
              </>
            ) : (
            <button
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border-2 border-amber-500 text-amber-700 bg-white hover:bg-amber-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              onClick={handleSignClick}
              disabled={saving}
            >
              <CheckCircle className="w-4 h-4" />
              <span data-sign-here>{saving ? 'Saving...' : amending ? 'Sign amendment' : 'Sign & Finalize'}</span>
            </button>
            )}
            </div>
          </div>
        )}
      </div>

      {/* Quick Lookback Sidebar */}
      {sidebarOpen && (
        <div className="w-80 border-l border-[var(--color-border)] bg-gray-50/50 overflow-y-auto flex-shrink-0">
          <div className="p-4">
            <h2 className="card-head rounded-none -mx-4 -mt-4 mb-4">
              <History className="w-4 h-4" />
              Quick Lookback
            </h2>

            {/* Goals */}
            <div className="mb-5">
              <h3 className="sub-head justify-start! font-bold uppercase tracking-wider mb-2">
                <Target className="w-3.5 h-3.5" />
                Goals
              </h3>
              {goals.length === 0 ? (
                <p className="text-xs text-[var(--color-text-secondary)] italic">
                  No goals
                </p>
              ) : (
                <div className="space-y-2">
                  {/* Active goals — grouped STG/LTG → skill, with the current level up front
                      so it's easy to scan what to update during the session */}
                  {(() => {
                    const sorted = [...activeGoals].sort((a, b) => {
                      const byType = (a.goal_type === 'LTG' ? 1 : 0) - (b.goal_type === 'LTG' ? 1 : 0);
                      if (byType !== 0) return byType;
                      const ca = a.category?.trim() || 'Other';
                      const cb = b.category?.trim() || 'Other';
                      if (ca === 'Other' && cb !== 'Other') return 1;
                      if (cb === 'Other' && ca !== 'Other') return -1;
                      return ca.localeCompare(cb);
                    });
                    let lastType: string | null = null;
                    let lastCategory: string | null = null;
                    return sorted.map((goal) => {
                      const showTypeHeader = goal.goal_type !== lastType;
                      if (showTypeHeader) { lastType = goal.goal_type; lastCategory = null; }
                      const category = goal.category?.trim() || 'Other';
                      const showCategoryHeader = category !== lastCategory;
                      lastCategory = category;
                      const isSTG = goal.goal_type === 'STG';
                      const mt = (goal.measurement_type || 'percentage') as MeasurementType;
                      const history = goalHistories[goal.id] || [];
                      const latest = history.length > 0 ? history[history.length - 1] : null;
                      const currentValue = latest ? latest.value : (goal.baseline_value || (goal.baseline > 0 ? `${goal.baseline}` : ''));
                      const currentNumeric = latest ? latest.numeric_value : (goal.baseline ?? 0);
                      const progress = calculateProgress(goal.baseline ?? 0, currentNumeric, goal.target ?? 0, getMetricDirection(mt));
                      const progressColor = progress >= 67 ? 'bg-emerald-100 text-emerald-700' : progress >= 33 ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700';
                      return (
                        <React.Fragment key={goal.id}>
                          {showTypeHeader && (
                            <div className={`text-[10px] font-bold uppercase tracking-wider text-center pt-1.5 ${isSTG ? 'text-blue-700' : 'text-purple-700'}`}>
                              {isSTG ? 'Short-Term Goals' : 'Long-Term Goals'}
                            </div>
                          )}
                          {showCategoryHeader && (
                            <div className={`text-[10px] uppercase tracking-wide font-bold px-2 py-0.5 rounded ${isSTG ? 'bg-blue-50 text-blue-800' : 'bg-purple-50 text-purple-800'}`}>
                              {category}
                            </div>
                          )}
                          <div
                            className={`card p-2.5 text-xs ml-1.5 ${isSTG ? 'bg-blue-50/40 border-l-4 border-l-blue-400' : 'bg-purple-50/40 border-l-4 border-l-purple-400'}`}
                          >
                            {/* Current level — the number to update this session */}
                            {currentValue && (
                              <div className="flex items-center gap-1 mb-1.5">
                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${progressColor}`}>
                                  Now {formatMetricValue(mt, currentValue, goal.instrument)}
                                </span>
                                {(goal.target_value || goal.target > 0) && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold border border-dashed border-blue-300 text-blue-600 bg-blue-50">
                                    → {formatMetricValue(mt, goal.target_value || `${goal.target}`, goal.instrument)}
                                  </span>
                                )}
                                {latest && (
                                  <span className="text-[9px] text-[var(--color-text-tertiary)]">
                                    {formatDate(latest.recorded_date)}
                                  </span>
                                )}
                              </div>
                            )}
                            <p className="text-[var(--color-text)] leading-snug mb-1.5">
                              {goal.goal_text}
                            </p>
                      {/* Measurement progress bar */}
                      {(goal.baseline_value || goal.baseline > 0 || goal.target_value || goal.target > 0) && (
                        <GoalProgressBar
                          measurement_type={(goal.measurement_type || 'percentage') as MeasurementType}
                          baseline_value={goal.baseline_value || `${goal.baseline}`}
                          baseline_numeric={goal.baseline ?? 0}
                          target_value={goal.target_value || `${goal.target}`}
                          target_numeric={goal.target ?? 0}
                          compact
                        />
                      )}
                      {/* Session-over-session trend */}
                      {goalHistories[goal.id]?.length >= 2 && (
                        <GoalProgressTimeline
                          history={goalHistories[goal.id]}
                          measurement_type={(goal.measurement_type || 'percentage') as MeasurementType}
                          target_value={goal.target_value || `${goal.target}`}
                          target_numeric={goal.target ?? 0}
                          baseline_numeric={goal.baseline ?? 0}
                          instrument={goal.instrument}
                          compact
                        />
                      )}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`badge text-[10px] ${goal.goal_type === 'STG' ? 'bg-blue-100 text-blue-700' : 'bg-purple-100 text-purple-700'}`}>
                          {goal.goal_type}
                        </span>
                        <select
                          className="text-[10px] border rounded px-1.5 py-0.5 cursor-pointer bg-emerald-50 text-emerald-700 border-emerald-200"
                          value={goal.status}
                          onChange={(e) => handleGoalStatusChange(goal.id, e.target.value as GoalStatus)}
                        >
                          <option value="active">Active</option>
                          <option value="met">Met</option>
                          <option value="discontinued">DC'd</option>
                          <option value="modified">Modified</option>
                        </select>
                        {goal.target_date && (
                          <span className="text-[var(--color-text-secondary)] text-[10px]">
                            Target: {formatDate(goal.target_date)}
                          </span>
                        )}
                      </div>
                          </div>
                        </React.Fragment>
                      );
                    });
                  })()}
                  {/* Met / Inactive goals — collapsed */}
                  {goals.filter(g => g.status !== 'active').length > 0 && (
                    <details className="group">
                      <summary className="flex items-center gap-1.5 text-[10px] font-medium text-[var(--color-text-secondary)] cursor-pointer hover:text-[var(--color-text)] py-1">
                        <CheckCircle size={11} className="text-green-500" />
                        Goals Met / Completed ({goals.filter(g => g.status === 'met').length} met, {goals.filter(g => g.status !== 'active' && g.status !== 'met').length} other)
                      </summary>
                      <div className="space-y-1.5 mt-1.5">
                        {goals.filter(g => g.status !== 'active').map((goal) => (
                          <div
                            key={goal.id}
                            className="card p-2 text-xs bg-gray-50/80 border-l-4 border-l-gray-300 opacity-70"
                          >
                            <p className="text-[var(--color-text-secondary)] leading-snug mb-1">
                              {goal.goal_text}
                            </p>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`badge text-[10px] ${goal.goal_type === 'STG' ? 'bg-blue-50 text-blue-600' : 'bg-purple-50 text-purple-600'}`}>
                                {goal.goal_type}
                              </span>
                              <span className={`text-[10px] font-medium ${
                                goal.status === 'met' ? 'text-green-600' :
                                goal.status === 'discontinued' ? 'text-gray-500' :
                                'text-amber-600'
                              }`}>
                                {goal.status === 'met' ? '✓ Met' : goal.status === 'discontinued' ? "DC'd" : 'Modified'}
                              </span>
                              {goal.met_date && (
                                <span className="text-[10px] text-green-600">{formatDate(goal.met_date)}</span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              )}
            </div>

            {/* Staged Goals in Sidebar */}
            {stagedGoals.length > 0 && (
              <div className="mb-4">
                <h3 className="text-xs font-semibold text-amber-600 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <Flag className="w-3.5 h-3.5" />
                  Flagged for Checkpoint ({stagedGoals.length})
                </h3>
                <div className="space-y-2">
                  {stagedGoals.map((sg) => (
                    <div key={sg.id} className="p-2 rounded-lg text-xs bg-amber-50/80 border-l-3 border-l-amber-400 group relative">
                      <button
                        type="button"
                        className="absolute top-1 right-1 p-0.5 rounded text-gray-300 hover:text-red-500 hover:bg-red-50 opacity-0 group-hover:opacity-100 transition-opacity"
                        title="Remove flagged goal"
                        onClick={async () => {
                          if (!clientId) return;
                          await window.api.stagedGoals.dismiss(sg.id, 'Removed by user');
                          const updated = await window.api.stagedGoals.listByClient(parseInt(clientId, 10));
                          setStagedGoals(updated);
                        }}
                      >
                        <X size={12} />
                      </button>
                      <p className="text-[var(--color-text)] leading-snug pr-5">{sg.goal_text}</p>
                      <div className="flex items-center gap-1 mt-1">
                        <span className="text-[10px] font-medium px-1 py-0.5 rounded bg-amber-100 text-amber-700">{sg.goal_type}</span>
                        {sg.category && <span className="text-[10px] text-[var(--color-text-secondary)]">{sg.category}</span>}
                      </div>
                      {sg.rationale && <p className="text-[10px] text-[var(--color-text-secondary)] mt-1 italic">{sg.rationale}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Flag Goal for Checkpoint */}
            {!existingSignedAt && (
              <div className="mb-4">
                <button
                  type="button"
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-amber-600 hover:bg-amber-50 border border-amber-200 transition-colors"
                  onClick={() => setShowStagedForm(!showStagedForm)}
                >
                  <Flag className="w-3.5 h-3.5" />
                  Flag Goal for Checkpoint
                </button>
                {showStagedForm && (
                  <div className="mt-2 p-3 rounded-lg bg-amber-50/50 border border-amber-200 space-y-2">
                    {/* Category dropdown from goal patterns */}
                    <select
                      className="w-full px-2 py-1 text-xs border border-amber-200 rounded-md bg-white"
                      value={stagedGoalCategory}
                      onChange={(e) => setStagedGoalCategory(e.target.value)}
                    >
                      <option value="">Select category...</option>
                      {patternCategories.map((cat) => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                    <textarea
                      className="w-full px-2 py-1.5 text-xs border border-amber-200 rounded-md bg-white"
                      rows={2}
                      placeholder="Goal idea..."
                      value={stagedGoalText}
                      onChange={(e) => setStagedGoalText(e.target.value)}
                    />
                    <div className="flex gap-2">
                      <select className="flex-1 px-2 py-1 text-xs border border-amber-200 rounded-md bg-white" value={stagedGoalType}
                        onChange={(e) => setStagedGoalType(e.target.value as 'STG' | 'LTG')}>
                        <option value="STG">STG</option>
                        <option value="LTG">LTG</option>
                      </select>
                    </div>
                    <textarea
                      className="w-full px-2 py-1.5 text-xs border border-amber-200 rounded-md bg-white"
                      rows={1}
                      placeholder="Rationale — what prompted this? (optional)"
                      value={stagedGoalRationale}
                      onChange={(e) => setStagedGoalRationale(e.target.value)}
                    />
                    <div className="flex gap-2">
                      <button type="button" className="flex-1 px-2 py-1 text-xs rounded-md text-gray-600 hover:bg-gray-100" onClick={() => { setShowStagedForm(false); setStagedGoalText(''); setStagedGoalCategory(''); setStagedGoalRationale(''); }}>Cancel</button>
                      <button type="button" className="flex-1 px-2 py-1 text-xs rounded-md bg-amber-500 text-white hover:bg-amber-600 font-medium" onClick={async () => {
                        if (!stagedGoalText.trim() || !clientId) return;
                        await window.api.stagedGoals.create({
                          client_id: parseInt(clientId, 10),
                          goal_text: stagedGoalText.trim(),
                          goal_type: stagedGoalType,
                          category: stagedGoalCategory.trim(),
                          rationale: stagedGoalRationale.trim(),
                          flagged_from_note_id: savedNoteId,
                        });
                        setStagedGoalText(''); setStagedGoalCategory(''); setStagedGoalRationale(''); setShowStagedForm(false);
                        const updated = await window.api.stagedGoals.listByClient(parseInt(clientId, 10));
                        setStagedGoals(updated);
                      }}>Flag Goal</button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Recent Notes */}
            <div>
              <h3 className="sub-head justify-start! font-bold uppercase tracking-wider mb-2">
                <FileText className="w-3.5 h-3.5" />
                Recent Notes
              </h3>
              {recentNotes.length === 0 ? (
                <p className="text-xs text-[var(--color-text-secondary)] italic">
                  No previous notes
                </p>
              ) : (
                <div className="space-y-2">
                  {recentNotes.map((note) => {
                    const isExpanded = expandedNoteIds.has(note.id);
                    return (
                      <div key={note.id} className="card p-2.5 text-xs bg-blue-50/60 border-l-4 border-l-blue-400">
                        <button
                          className="w-full text-left flex items-start gap-1.5"
                          onClick={() => toggleExpandedNote(note.id)}
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-[var(--color-text-secondary)]" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-[var(--color-text-secondary)]" />
                          )}
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-[var(--color-text)]">
                              {formatDate(note.date_of_service)}
                            </p>
                            {!isExpanded && (
                              <p className="text-[var(--color-text-secondary)] line-clamp-2 mt-0.5">
                                {note.subjective
                                  ? note.subjective.slice(0, 100) +
                                    (note.subjective.length > 100 ? '...' : '')
                                  : 'No subjective recorded'}
                              </p>
                            )}
                          </div>
                        </button>
                        {isExpanded && (
                          <div className="mt-2 ml-5 space-y-2 text-[var(--color-text)]">
                            <div>
                              <p className="font-semibold text-[var(--color-primary)] text-[10px] uppercase">
                                Subjective
                              </p>
                              <p className="leading-snug">{note.subjective || '--'}</p>
                            </div>
                            <div>
                              <p className="font-semibold text-[var(--color-primary)] text-[10px] uppercase">
                                Objective
                              </p>
                              <p className="leading-snug">{note.objective || '--'}</p>
                            </div>
                            <div>
                              <p className="font-semibold text-[var(--color-primary)] text-[10px] uppercase">
                                Assessment
                              </p>
                              <p className="leading-snug">{note.assessment || '--'}</p>
                            </div>
                            <div>
                              <p className="font-semibold text-[var(--color-primary)] text-[10px] uppercase">
                                Plan
                              </p>
                              <p className="leading-snug">{note.plan || '--'}</p>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Quick Invoice Action */}
            {existingSignedAt && clientId && (
              <div className="mt-5 pt-4 border-t border-[var(--color-border)]">
                {existingInvoice ? (
                  <button
                    className="w-full btn-secondary btn-sm flex items-center justify-center gap-1.5"
                    onClick={() => navigate(`/clients/${clientId}`, { state: { tab: 'billing', invoiceId: existingInvoice.invoice_id } })}
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    Show Invoice ({existingInvoice.invoice_number})
                  </button>
                ) : claimFormMade || needsClaim ? (
                  <button
                    className="w-full btn-primary btn-sm flex items-center justify-center gap-1.5"
                    onClick={() => (claimFormMade ? toBilling({ noteId: savedNoteId }, '/billing?tab=insurance') : handleCreateClaim())}
                    disabled={!savedNoteId}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {claimFormMade ? 'Show Claim in Billing' : 'Create Claim'}
                  </button>
                ) : (
                  <button
                    className="w-full btn-primary btn-sm flex items-center justify-center gap-1.5"
                    onClick={handleCreateInvoice}
                    disabled={creatingInvoice || !savedNoteId}
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    {creatingInvoice ? 'Creating...' : 'Create Invoice'}
                  </button>
                )}
                <button
                  className="w-full btn-ghost btn-sm flex items-center justify-center gap-1.5 mt-1"
                  onClick={() => navigate(`/clients/${clientId}`, { state: { tab: 'billing' } })}
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  View Billing
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {/* Sign Confirmation Dialog */}
      <SignConfirmDialog
        isOpen={signDialogOpen}
        onClose={() => setSignDialogOpen(false)}
        onConfirm={handleSignWithFixes}
        onSaveAndClose={handleSaveFixesOnly}
        issues={signDialogIssues}
        onClientUpdate={handleClientUpdate}
        clientName={client ? `${client.first_name} ${client.last_name}`.trim() : undefined}
        amending={amending}
      />

      {/* Amend a signed note: the reason first, then it opens for editing */}
      {askAmendReason && locked && canAmend && (
        <EvalAmendStart
          isRecert={false}
          isNote
          noteKind={isProgressReport ? 'progress_report' : isDischarge ? 'discharge' : undefined}
          signedAt={existingSignedAt}
          onStart={startAmending}
          onClose={() => setAskAmendReason(false)}
        />
      )}

      {/* After a discharge summary is amended: should the client be active or discharged? */}
      {askClientStatus && client && (
        <ClientStatusAfterAmend
          clientName={`${client.first_name} ${client.last_name}`.trim()}
          status={client.status}
          onChoose={async (status) => {
            setAskClientStatus(false);
            if (status !== client.status) {
              try {
                const updated = await window.api.clients.update(client.id, { ...client, status });
                setClient(updated);
                setToast(status === 'discharged' ? 'Client marked discharged' : 'Client is active again');
              } catch (err) {
                console.error('Failed to change client status:', err);
                setToast('The client’s status could not be changed. Change it on the chart.');
              }
            }
            if (returnTo) setTimeout(() => toBilling({ noteId: savedNoteId }), 500);
          }}
        />
      )}

      <FaxPrompt
        isOpen={showFaxPrompt}
        onClose={() => { setShowFaxPrompt(false); if (returnTo && (justSigned || amendments.length > 0)) toBilling({ noteId: savedNoteId }); }}
        clientId={parseInt(clientId!, 10)}
        clientName={client ? `${client.first_name} ${client.last_name}`.trim() : ''}
        physicianName={client?.referring_physician || ''}
        physicianId={client?.referring_physician_id || undefined}
        faxNumber={client?.referring_fax || ''}
        documentType="note"
        documentId={savedNoteId!}
        onFaxSent={async () => {
          try {
            await window.api.compliance.updateSignatureStatus(parseInt(clientId!, 10), 'sent');
          } catch (err) {
            console.error('Failed to advance recert stepper:', err);
          }
        }}
      />
    </div>
  );
}

// ── SOAP Section Card sub-component ──

/**
 * The Objective sentence for a goal: "<Provider> trained Pt to <goal>. Pt completed with <performance>."
 * `stem` is the first sentence (used to tell whether the goal is already written up);
 * `withPerformance` builds the whole line around a performance phrase.
 */
function goalObjectiveText(
  goal: Pick<Goal, 'goal_text' | 'measurement_type' | 'target_value' | 'instrument'>,
  discipline?: string,
): { core: string; stem: string; withPerformance: (performance: string) => string } {
  const providerLabel = discipline === 'MFT' ? 'Clinician' : (discipline || 'Clinician');
  const subject = discipline === 'MFT' ? 'Client' : 'Pt';
  const rawCore = goal.goal_text
    .replace(/^(Patient|Client|Pt)\s+will\s+/i, '')
    .replace(/\.\s*$/, '');
  // Drop the goal's own accuracy/independence/cue tail so it isn't repeated below.
  const core = stripGoalConditionTail(rawCore) || rawCore;
  const coreLc = core.charAt(0).toLowerCase() + core.slice(1);
  const target = goal.target_value
    ? ` (target: ${formatMetricValue(goal.measurement_type, goal.target_value, goal.instrument)})`
    : '';
  const stem = `${providerLabel} trained ${subject} to ${coreLc}.`;
  return {
    core,
    stem,
    withPerformance: (performance) => `${stem} ${subject} completed with ${performance}${target}.`,
  };
}

/** This session's performance as it reads in Objective — the filled-in form of goalPerformanceBlank. */
function goalPerformanceFilled(type: MeasurementType, value: string, instrument?: string): string {
  switch (type) {
    case 'percentage': return `${value}% accuracy`;
    case 'mmt_grade': return value.includes('/') ? value : `${value}/5`;
    case 'rom_degrees': return `${value}° AROM`;
    default: return formatMetricValue(type, value, instrument);
  }
}

/** Blank scaffold for documenting this session's performance, shaped by the goal's metric. */
function goalPerformanceBlank(type: MeasurementType, instrument?: string): string {
  switch (type) {
    case 'percentage': return '___% accuracy';
    case 'assist_level': return '___ assist';
    case 'cue_level': return '___ cues';
    case 'pain_scale': return '___/10';
    case 'mmt_grade': return '___/5';
    case 'rom_degrees': return '___° AROM';
    case 'timed_seconds': return '___ seconds';
    case 'standardized_score': return instrument ? `${instrument} score of ___` : 'score of ___';
    case 'frequency': return '___ per week';
    case 'severity': return '___ severity';
    case 'fim_score': return 'FIM ___/7';
    default: return '___';
  }
}

interface SOAPSectionCardProps {
  title: string;
  sectionCode: SOAPSection;
  discipline: Discipline;
  value: string;
  onChange: (value: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  noteBankBtnRef: React.RefObject<HTMLButtonElement | null>;
  noteBankOpen: SOAPSection | null;
  setNoteBankOpen: (section: SOAPSection | null) => void;
  onInsert: (phrase: string) => void;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  placeholder?: string;
  disabled?: boolean;
  priorityCategories?: string[];
  extraChips?: ExtraChip[];
  onExtraChipInsert?: (chip: ExtraChip) => void;
  /** Rendered between the section header and the quick chips (e.g. the look-back bar). */
  belowHeader?: React.ReactNode;
}

const soapSectionTint: Record<SOAPSection, string> = {
  S: 'bg-sky-50/50',
  O: 'bg-amber-50/50',
  A: 'bg-violet-50/50',
  P: 'bg-rose-50/50',
};

function SOAPSectionCard({
  title,
  sectionCode,
  discipline,
  value,
  onChange,
  textareaRef,
  noteBankBtnRef,
  noteBankOpen,
  setNoteBankOpen,
  onInsert,
  anchorRef,
  placeholder: customPlaceholder,
  disabled,
  priorityCategories = [],
  extraChips,
  onExtraChipInsert,
  belowHeader,
}: SOAPSectionCardProps) {
  return (
    <div className={`card p-6 mb-6 ${soapSectionTint[sectionCode]}`}>
      <div className="card-head flex items-center justify-between mb-3">
        <h2 className="section-title mb-0">{title}</h2>
        <div className="relative">
          <button
            ref={noteBankBtnRef}
            className="btn-ghost btn-sm flex items-center gap-1.5"
            onClick={() =>
              setNoteBankOpen(noteBankOpen === sectionCode ? null : sectionCode)
            }
          >
            <BookOpen className="w-3.5 h-3.5" />
            Note Bank
          </button>
          <NoteBankPopover
            isOpen={noteBankOpen === sectionCode}
            onClose={() => setNoteBankOpen(null)}
            onInsert={onInsert}
            discipline={discipline}
            section={sectionCode}
            anchorRef={anchorRef}
            priorityCategories={priorityCategories}
          />
        </div>
      </div>

      {belowHeader}

      {/* Quick Chips Row */}
      <div className="mb-3">
        <QuickChips
          discipline={discipline}
          section={sectionCode}
          onInsert={onInsert}
          maxChips={6}
          onOpenFullBank={() => setNoteBankOpen(sectionCode)}
          priorityCategories={priorityCategories}
          extraChips={extraChips}
          onExtraChipInsert={onExtraChipInsert}
        />
      </div>

      <SmartTextarea
        ref={textareaRef}
        className="textarea"
        rows={4}
        placeholder={customPlaceholder || `Enter ${title.toLowerCase()} findings...`}
        value={value}
        onChange={onChange}
        discipline={discipline}
        section={sectionCode}
        disabled={disabled}
      />
    </div>
  );
}

// ── After amending a discharge summary ──

/**
 * Asked after an amended discharge summary is signed: should the client be active or
 * discharged? The amendment itself never changes it (Lyda's call, 2026-12-21).
 */
function ClientStatusAfterAmend({ clientName, status, onChoose }: {
  clientName: string;
  status: ClientStatus;
  onChoose: (status: ClientStatus) => void;
}) {
  const discharged = status === 'discharged';
  const now = discharged ? 'discharged' : status === 'hold' ? 'on hold' : 'active';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" data-client-status-after-amend>
      <div className="bg-[var(--color-surface)] rounded-xl shadow-xl max-w-md w-full mx-4">
        <div className="px-6 pt-5 pb-2">
          <h2 className="text-lg font-semibold text-[var(--color-text)]">Amendment signed</h2>
        </div>
        <div className="px-6 py-2 space-y-2 text-sm text-[var(--color-text)]">
          <p>{clientName || 'This client'} is <b>{now}</b> right now. Should that stay as it is?</p>
          <p className="text-xs text-[var(--color-text-secondary)]">
            Amending the discharge summary did not change it. Nothing else on the chart changes here.
          </p>
        </div>
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-[var(--color-border)]">
          <button className="btn-secondary" onClick={() => onChoose(discharged ? 'active' : 'discharged')}>
            {discharged ? 'Make active again' : 'Mark discharged'}
          </button>
          <button className="btn-primary" autoFocus onClick={() => onChoose(status)}>
            Keep {now}
          </button>
        </div>
      </div>
    </div>
  );
}
