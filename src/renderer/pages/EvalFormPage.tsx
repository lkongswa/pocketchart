import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useParams, useNavigate, useLocation, useBlocker, useSearchParams } from 'react-router-dom';
import { useSectionColor } from '../hooks/useSectionColor';
import {
  ArrowLeft,
  ClipboardList,
  Save,
  CheckCircle,
  Stethoscope,
  User,
  FileText,
  Target,
  CalendarDays,
  PenLine,
  Plus,
  X,
  Trash2,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Receipt,
  AlertTriangle,
  Sparkles,
  Download,
  Eye,
} from 'lucide-react';
import type { Client, Evaluation, Discipline, GoalType, EvalGoalEntry, RecertGoalStatus, CptLine, PlaceOfService, SOAPSection, MeasurementType, PatternOverride, Physician } from '../../shared/types';
import FaxPrompt from '../components/FaxPrompt';
import { composeGoalText as sharedComposeGoalText, isAutoComposedGoalText, metricValueToNumeric } from '../../shared/compose-goal-text';
import type { GoalPattern } from '../../shared/goal-patterns';
import { getPatternById, applyOverrides, customPatternToGoalPattern } from '../../shared/goal-patterns';
import type { CustomPattern } from '../../shared/types';
import type { GoalProgressEntry } from '../../shared/types';
import { CATEGORY_DEFAULT_MEASUREMENT, DEFAULT_INSTRUMENTS } from '../../shared/goal-metrics';
import { evalEntryToCardData, generateGoalFingerprint, groupGoalCards } from '../../shared/goal-card-data';
import CollapsedGoalCard from '../components/CollapsedGoalCard';
import RecertGoalQuickRow from '../components/RecertGoalQuickRow';
import { addDays, DEFAULT_RECERT_DAYS } from '../../shared/recert';
import EvalDateCorrection, { EvalAmendStart } from '../components/EvalDateCorrection';
import AmendmentList from '../components/AmendmentList';
import { openPdf } from '../components/pdf/openPdf';
import RecertDateGuide, { RecertGapPrompt, useRecertDateInfo } from '../components/RecertDateGuide';
import ExpandedGoalCard from '../components/ExpandedGoalCard';
import type { ValidationIssue, ValidationFixes } from '../../shared/types/validation';
import { starterDxOptions } from '../../shared/icd10Data';
import { checkDxCode, dxProblemText } from '../../shared/dxCheck';

import SignConfirmDialog from '../components/SignConfirmDialog';
import EvalSectionWrapper from '../components/EvalSectionWrapper';
import LookBack from '../components/LookBack';
import { NO_PRIOR_DOCS, addText as addPriorText, evalSources, loadPriorDocs, type EvalTextField, type PriorDocs } from '../utils/lookBack';
import EvalOutlineNav from '../components/EvalOutlineNav';
import CptCombobox from '../components/CptCombobox';
import ModifierChips from '../components/ModifierChips';
import { billingReturn, useScrollToSign, type Landed } from '../components/billing/backToBilling';
import { parseModifiers } from '../../shared/billingOptions';
import { validateEightMinuteRule, appliesTo as eightMinRuleApplies, formatIndicatorSummary, calculateTreatmentMinutes, checkSlp2027Units } from '../../shared/eightMinuteRule';
import { retiredSlpCodeNoticeForLines } from '../../shared/slpCodes2027';
import SlpCodeHelper from '../components/SlpCodeHelper';
import { checkDisciplineCptMismatch, formatMismatchWarning } from '../../shared/cptDisciplineMap';
import SmartTextarea from '../components/SmartTextarea';
import PhysicianCombobox from '../components/PhysicianCombobox';
import QuickChips from '../components/QuickChips';
import NoteBankPopover from '../components/NoteBankPopover';
import ContextMenu from '../components/ContextMenu';
import type { ContextMenuItem } from '../components/ContextMenu';
import { useRehabChips } from '../hooks/useRehabChips';
import type { RehabChip, RehabChipCategory } from '../hooks/useRehabChips';
import { useEvalSections } from '../hooks/useEvalSections';
import { getGoalCategoriesFromPlan } from '../../shared/intervention-goal-map';
import { getPatternsForCategory } from '../../shared/goal-patterns';
import { visitFeeTotal, withTherapyModifier } from '../../shared/claimChecks';

// ── Types ──

interface PTObjectiveAssessment {
  rom: string;
  strength_mmt: string;
  posture: string;
  gait_analysis: string;
  balance: string;
  functional_mobility: string;
  pain_assessment: string;
}

interface OTObjectiveAssessment {
  adl_assessment: string;
  hand_function: string;
  cognition_screening: string;
  sensory: string;
  visual_perceptual: string;
  home_safety: string;
}

interface STObjectiveAssessment {
  speech_intelligibility: string;
  language_comprehension: string;
  language_expression: string;
  voice: string;
  fluency: string;
  swallowing_dysphagia: string;
  cognition_communication: string;
}

interface MFTObjectiveAssessment {
  presenting_problem: string;
  mental_status: string;
  risk_assessment: string;
  relationship_dynamics: string;
  functional_impairment: string;
  diagnostic_impressions: string;
}

type ObjectiveAssessment = PTObjectiveAssessment | OTObjectiveAssessment | STObjectiveAssessment | MFTObjectiveAssessment;

interface SessionNoteData {
  date_of_service: string;
  time_in: string;
  time_out: string;
  cpt_codes: CptLine[];
  cpt_modifiers?: string[];
  place_of_service: string;
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
}

interface EvalContent {
  referral_source: string;
  referral_physician_id?: number | null;
  referral_physician_npi?: string;
  medical_history: string;
  prior_level_of_function: string;
  current_complaints: string;
  objective_assessment: ObjectiveAssessment;
  clinical_impression: string;
  rehabilitation_potential: string;
  precautions: string;
  goals: string; // legacy free-text
  goal_entries?: EvalGoalEntry[]; // structured goals
  created_goal_ids?: number[]; // IDs of created Goal records
  carried_over_count?: number; // Number of goals carried from prior eval
  treatment_plan: string;
  frequency_duration: string;
  session_note?: SessionNoteData;
  /** Date corrections made after signing (kept on the document). */
  date_corrections?: Array<{ from: string; to: string; reason: string; corrected_at: string }>;
  /** Amendments signed after the first signature; each keeps the version it replaced. */
  amendments?: Array<{
    amended_at: string; reason: string;
    /** Who signed the amendment. */
    signature_typed?: string;
    /** Plain-words lines, one per thing that changed. */
    changes?: string[];
    previous?: { eval_date?: string; signed_at?: string };
  }>;
  enabled_objective_fields?: string[];
}

const CATEGORY_OPTIONS: Record<Discipline, string[]> = {
  PT: ['Mobility', 'Strength', 'Balance', 'ROM', 'Pain Management', 'Gait', 'Functional Activity', 'Endurance', 'Transfers', 'Posture', 'Gross Motor Development', 'Coordination'],
  OT: ['ADLs', 'Fine Motor', 'Visual Motor', 'Sensory Processing', 'Handwriting', 'Self-Care', 'Feeding', 'Upper Extremity', 'Cognitive', 'Play Skills', 'Self-Regulation'],
  ST: ['Articulation', 'Motor Speech', 'Language Comprehension', 'Language Expression', 'Early Language', 'Fluency', 'Voice', 'Pragmatics', 'Social Communication', 'Phonological Awareness', 'Feeding/Swallowing', 'AAC', 'Cognitive-Communication', 'Literacy'],
  MFT: ['Depression', 'Anxiety', 'Trauma', 'Relationship', 'Family Systems', 'Coping Skills', 'Self-Esteem', 'Grief', 'Behavioral', 'Communication'],
};

// ── Treatment Plan Quick Chips by Discipline ──

const TREATMENT_PLAN_CHIPS: Record<Discipline, string[]> = {
  PT: [
    'Therapeutic exercise', 'Manual therapy', 'Neuromuscular re-education',
    'Gait training', 'Balance training', 'Modalities (e-stim, US, heat/cold)',
    'Functional mobility training', 'Patient/caregiver education',
    'Home exercise program', 'Aquatic therapy', 'Stretching/flexibility',
    'Gross motor training', 'Developmental positioning',
    'NDT/neurodevelopmental treatment', 'Play-based gross motor intervention',
    'Orthotics/bracing education', 'Coordination/ball skills training',
  ],
  OT: [
    'ADL training', 'Fine motor training', 'Therapeutic exercise',
    'Neuromuscular re-education', 'Sensory integration', 'Cognitive retraining',
    'Splinting/orthotics', 'Visual-motor training', 'Feeding therapy',
    'Home modification education', 'Adaptive equipment training',
    'Handwriting intervention', 'Sensory diet implementation',
    'Self-regulation training', 'Play-based intervention',
    'School-based accommodations', 'Caregiver/teacher training',
  ],
  ST: [
    'Articulation therapy', 'Language intervention', 'Fluency shaping',
    'Voice therapy', 'Dysphagia management', 'Cognitive-communication training',
    'AAC training', 'Aided language stimulation', 'Core vocabulary instruction',
    'Oral motor exercises', 'Pragmatic language training',
    'Phonological awareness training', 'Parent/caregiver training',
    'Play-based intervention', 'Naturalistic intervention',
    'Narrative intervention', 'Social skills training',
    'Literacy intervention', 'Feeding therapy (SOS/food chaining)',
    'Communication partner training', 'Sensory-motor speech approach',
  ],
  MFT: [
    'Individual psychotherapy', 'Couples therapy', 'Family therapy',
    'CBT techniques', 'DBT skills training', 'EMDR',
    'Play therapy', 'Art/expressive therapy', 'Crisis intervention',
    'Psychoeducation', 'Mindfulness/relaxation training',
  ],
};

const PLACE_OF_SERVICE_OPTIONS = [
  { value: '11', label: 'Office' },
  { value: '12', label: 'Home' },
  { value: '02', label: 'Telehealth' },
  { value: '10', label: 'Telehealth (Patient Home)' },
  { value: '22', label: 'Outpatient Hospital' },
  { value: '31', label: 'Skilled Nursing Facility' },
];

const EMPTY_SESSION_NOTE: SessionNoteData = {
  date_of_service: '',
  time_in: '',
  time_out: '',
  cpt_codes: [{ code: '', units: 1 }],
  place_of_service: '11',
  subjective: '',
  objective: '',
  assessment: '',
  plan: '',
};


const SOAP_SECTION_TINT: Record<SOAPSection, string> = {
  S: 'bg-sky-50/50',
  O: 'bg-amber-50/50',
  A: 'bg-violet-50/50',
  P: 'bg-rose-50/50',
};

// ── Helpers ──

function todayISO(): string {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

function emptyPTObjective(): PTObjectiveAssessment {
  return {
    rom: '',
    strength_mmt: '',
    posture: '',
    gait_analysis: '',
    balance: '',
    functional_mobility: '',
    pain_assessment: '',
  };
}

function emptyOTObjective(): OTObjectiveAssessment {
  return {
    adl_assessment: '',
    hand_function: '',
    cognition_screening: '',
    sensory: '',
    visual_perceptual: '',
    home_safety: '',
  };
}

function emptySTObjective(): STObjectiveAssessment {
  return {
    speech_intelligibility: '',
    language_comprehension: '',
    language_expression: '',
    voice: '',
    fluency: '',
    swallowing_dysphagia: '',
    cognition_communication: '',
  };
}

function emptyMFTObjective(): MFTObjectiveAssessment {
  return {
    presenting_problem: '',
    mental_status: '',
    risk_assessment: '',
    relationship_dynamics: '',
    functional_impairment: '',
    diagnostic_impressions: '',
  };
}

function emptyObjectiveForDiscipline(discipline: Discipline): ObjectiveAssessment {
  switch (discipline) {
    case 'PT': return emptyPTObjective();
    case 'OT': return emptyOTObjective();
    case 'ST': return emptySTObjective();
    case 'MFT': return emptyMFTObjective();
  }
}

/** "Mar 4, 2027" from a YYYY-MM-DD date. */
function longDate(iso: string): string {
  const d = new Date(iso.slice(0, 10) + 'T00:00:00');
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** True when this recert closed the goal (Goal met or D/C) instead of carrying it over. */
function isClosedOnRecert(entry: EvalGoalEntry | undefined): boolean {
  return entry?.recert_status === 'met' || entry?.recert_status === 'discontinued';
}

/** What the client's goal record should say for an entry: a carried or new goal stays
 *  active; one this recert marked met / D/C is closed (met on the document's date). */
/** A complete, plausible date (not blank, not a half-typed year like 0002-11-06). */
const isRealDate = (d: string | null | undefined): d is string => /^2\d{3}-\d{2}-\d{2}$/.test(d || '');

/** The local day a timestamp fell on, e.g. "Dec 11, 2026" (not the UTC day its text starts with). */
const stampDay = (stamp?: string | null): string => {
  const d = stamp ? new Date(stamp) : null;
  return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
};

function goalRecordStatus(entry: EvalGoalEntry, evalDate: string): { status: 'active' | 'met' | 'discontinued'; met_date: string | undefined } {
  if (entry.recert_status === 'met') return { status: 'met', met_date: evalDate || new Date().toISOString().slice(0, 10) };
  if (entry.recert_status === 'discontinued') return { status: 'discontinued', met_date: undefined };
  return { status: 'active', met_date: undefined };
}

function emptyContent(discipline: Discipline): EvalContent {
  return {
    referral_source: '',
    medical_history: '',
    prior_level_of_function: '',
    current_complaints: '',
    objective_assessment: emptyObjectiveForDiscipline(discipline),
    clinical_impression: '',
    rehabilitation_potential: '',
    precautions: '',
    goals: '',
    treatment_plan: '',
    frequency_duration: '',
  };
}

type ObjectiveFieldType = 'textarea' | 'pain_scale';

interface ObjectiveFieldDef {
  key: string;
  label: string;
  fieldType: ObjectiveFieldType;
  placeholder?: string;
}

const PT_OBJECTIVE_FIELDS: ObjectiveFieldDef[] = [
  { key: 'rom', label: 'ROM', fieldType: 'textarea' },
  { key: 'strength_mmt', label: 'Strength / MMT', fieldType: 'textarea' },
  { key: 'posture', label: 'Posture', fieldType: 'textarea' },
  { key: 'gait_analysis', label: 'Gait Analysis', fieldType: 'textarea' },
  { key: 'balance', label: 'Balance', fieldType: 'textarea' },
  { key: 'functional_mobility', label: 'Functional Mobility', fieldType: 'textarea' },
  { key: 'pain_assessment', label: 'Pain Assessment', fieldType: 'pain_scale' },
];

const OT_OBJECTIVE_FIELDS: ObjectiveFieldDef[] = [
  { key: 'adl_assessment', label: 'ADL Assessment', fieldType: 'textarea' },
  { key: 'hand_function', label: 'Hand Function', fieldType: 'textarea' },
  { key: 'cognition_screening', label: 'Cognition Screening', fieldType: 'textarea' },
  { key: 'sensory', label: 'Sensory', fieldType: 'textarea' },
  { key: 'visual_perceptual', label: 'Visual-Perceptual', fieldType: 'textarea' },
  { key: 'home_safety', label: 'Home Safety', fieldType: 'textarea' },
];

const ST_OBJECTIVE_FIELDS: ObjectiveFieldDef[] = [
  { key: 'speech_intelligibility', label: 'Speech Intelligibility', fieldType: 'textarea' },
  { key: 'language_comprehension', label: 'Language Comprehension', fieldType: 'textarea' },
  { key: 'language_expression', label: 'Language Expression', fieldType: 'textarea' },
  { key: 'voice', label: 'Voice', fieldType: 'textarea' },
  { key: 'fluency', label: 'Fluency', fieldType: 'textarea' },
  { key: 'swallowing_dysphagia', label: 'Swallowing / Dysphagia', fieldType: 'textarea' },
  { key: 'cognition_communication', label: 'Cognition-Communication', fieldType: 'textarea' },
];

const MFT_OBJECTIVE_FIELDS: ObjectiveFieldDef[] = [
  { key: 'presenting_problem', label: 'Presenting Problem', fieldType: 'textarea' },
  { key: 'mental_status', label: 'Mental Status Exam', fieldType: 'textarea' },
  { key: 'risk_assessment', label: 'Risk Assessment (SI/HI/Abuse)', fieldType: 'textarea' },
  { key: 'relationship_dynamics', label: 'Relationship / Family Dynamics', fieldType: 'textarea' },
  { key: 'functional_impairment', label: 'Functional Impairment', fieldType: 'textarea' },
  { key: 'diagnostic_impressions', label: 'Diagnostic Impressions', fieldType: 'textarea' },
];

function getObjectiveFields(discipline: Discipline): ObjectiveFieldDef[] {
  switch (discipline) {
    case 'PT': return PT_OBJECTIVE_FIELDS;
    case 'OT': return OT_OBJECTIVE_FIELDS;
    case 'ST': return ST_OBJECTIVE_FIELDS;
    case 'MFT': return MFT_OBJECTIVE_FIELDS;
  }
}

/** Pain scale component — 0-10 colored buttons + optional notes */
function PainScaleInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  // Parse existing value: "6/10 - some notes" or just "6/10" or free text
  const match = value.match(/^(\d+)\/10(?:\s*-\s*(.*))?$/s);
  const currentRating = match ? parseInt(match[1], 10) : null;
  const currentNotes = match ? (match[2] || '') : (value || '');

  const handleRatingClick = (rating: number) => {
    const notes = currentNotes.trim();
    onChange(notes ? `${rating}/10 - ${notes}` : `${rating}/10`);
  };

  const handleNotesChange = (notes: string) => {
    if (currentRating !== null) {
      onChange(notes.trim() ? `${currentRating}/10 - ${notes}` : `${currentRating}/10`);
    } else {
      onChange(notes);
    }
  };

  const getButtonColor = (n: number) => {
    if (n <= 3) return currentRating === n ? 'bg-emerald-500 text-white' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100';
    if (n <= 6) return currentRating === n ? 'bg-amber-500 text-white' : 'bg-amber-50 text-amber-700 hover:bg-amber-100';
    return currentRating === n ? 'bg-red-500 text-white' : 'bg-red-50 text-red-700 hover:bg-red-100';
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        {Array.from({ length: 11 }, (_, i) => (
          <button
            key={i}
            type="button"
            onClick={() => handleRatingClick(i)}
            className={`w-8 h-8 rounded-lg text-xs font-bold transition-colors border ${getButtonColor(i)} ${currentRating === i ? 'ring-2 ring-offset-1 ring-blue-400 border-transparent' : 'border-gray-200'}`}
          >
            {i}
          </button>
        ))}
        {currentRating !== null && (
          <span className="ml-2 text-sm font-semibold text-[var(--color-text)]">{currentRating}/10</span>
        )}
      </div>
      <textarea
        className="textarea"
        rows={2}
        placeholder="Additional pain notes (location, quality, aggravating factors...)"
        value={currentNotes}
        onChange={(e) => handleNotesChange(e.target.value)}
      />
    </div>
  );
}

const DISCIPLINE_LABELS: Record<Discipline, string> = {
  PT: 'Physical Therapy',
  OT: 'Occupational Therapy',
  ST: 'Speech Therapy',
  MFT: 'Marriage & Family Therapy',
};

// ── Rehab Potential Section ──

const REHAB_RATINGS = ['Good', 'Fair', 'Poor'] as const;
type RehabRating = typeof REHAB_RATINGS[number];

/** Join a list of reasons into prose with Oxford comma */
function joinReasons(reasons: string[]): string {
  if (reasons.length === 0) return '';
  if (reasons.length === 1) return reasons[0];
  const allButLast = reasons.slice(0, -1).join(', ');
  return `${allButLast}, and ${reasons[reasons.length - 1]}`;
}

/** Build a two-sentence narrative from rating + rehab reasons + medical necessity reasons */
function composeRehabNarrative(
  rating: RehabRating | null,
  rehabReasons: string[],
  medNecessityReasons: string[] = [],
): string {
  const parts: string[] = [];

  // Rehab potential sentence
  if (rating && rehabReasons.length > 0) {
    parts.push(`Rehabilitation potential is ${rating.toLowerCase()} due to ${joinReasons(rehabReasons)}.`);
  } else if (rating) {
    parts.push(`Rehabilitation potential is ${rating.toLowerCase()}.`);
  } else if (rehabReasons.length > 0) {
    parts.push(`Rehabilitation potential is supported by ${joinReasons(rehabReasons)}.`);
  }

  // Medical necessity sentence
  if (medNecessityReasons.length > 0) {
    parts.push(`Treatment is medically necessary because ${joinReasons(medNecessityReasons)}.`);
  }

  return parts.join(' ');
}

/** Parse active reasons from the current narrative text using dynamic chip list */
function parseActiveReasons(text: string, chips: RehabChip[]): string[] {
  return chips
    .filter((c) => text.toLowerCase().includes(c.phrase.toLowerCase()))
    .map((c) => c.phrase);
}

const RehabPotentialSection = React.memo(function RehabPotentialSection({
  value,
  onChange,
  evalType = 'initial',
  hideHeader = false,
  discipline = 'PT' as Discipline,
}: {
  value: string;
  onChange: (val: string) => void;
  evalType?: 'initial' | 'reassessment' | 'discharge';
  hideHeader?: boolean;
  discipline?: Discipline;
}) {
  const { chips, addChip, updateChip, deleteChip } = useRehabChips(discipline);

  // Context menu state
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; chip: RehabChip } | null>(null);

  // Inline editing state
  const [editingChipId, setEditingChipId] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const editInputRef = useRef<HTMLInputElement>(null);

  // Inline add state — which category group is adding
  const [addingCategory, setAddingCategory] = useState<RehabChipCategory | null>(null);
  const [addText, setAddText] = useState('');
  const addInputRef = useRef<HTMLInputElement>(null);

  // Focus input refs when editing/adding
  useEffect(() => {
    if (editingChipId !== null) editInputRef.current?.focus();
  }, [editingChipId]);
  useEffect(() => {
    if (addingCategory !== null) addInputRef.current?.focus();
  }, [addingCategory]);

  // Parse current rating from value
  const currentRating = REHAB_RATINGS.find((r) =>
    value.toLowerCase().includes(`potential is ${r.toLowerCase()}`)
  ) || null;

  // Split chips by category
  const rehabChips = chips.filter((c) => c.category === 'rehab_potential');
  const medNecessityChips = chips.filter((c) => c.category === 'medical_necessity');

  // Parse active reasons per category
  const activeRehabReasons = parseActiveReasons(value, rehabChips);
  const activeMedReasons = parseActiveReasons(value, medNecessityChips);
  // Combined for convenience (context menu, edit, delete checks)
  const activeReasons = [...activeRehabReasons, ...activeMedReasons];

  const recompose = (
    rating: RehabRating | null,
    rehab: string[],
    med: string[],
  ) => onChange(composeRehabNarrative(rating, rehab, med));

  const selectRating = (rating: RehabRating) => {
    if (currentRating === rating) {
      recompose(null, activeRehabReasons, activeMedReasons);
      return;
    }
    recompose(rating, activeRehabReasons, activeMedReasons);
  };

  const toggleReasonChip = (reason: string, category: RehabChipCategory) => {
    let newRehab = [...activeRehabReasons];
    let newMed = [...activeMedReasons];
    const target = category === 'rehab_potential' ? newRehab : newMed;
    const isActive = target.some(r => r.toLowerCase() === reason.toLowerCase());
    if (isActive) {
      const filtered = target.filter(r => r.toLowerCase() !== reason.toLowerCase());
      if (category === 'rehab_potential') newRehab = filtered; else newMed = filtered;
    } else {
      target.push(reason);
    }
    recompose(currentRating, newRehab, newMed);
  };

  // Context menu handlers
  const handleChipRightClick = (e: React.MouseEvent, chip: RehabChip) => {
    e.preventDefault();
    setCtxMenu({ x: e.clientX, y: e.clientY, chip });
  };

  const startEdit = (chip: RehabChip) => {
    setEditingChipId(chip.id);
    setEditText(chip.phrase);
    setCtxMenu(null);
  };

  const commitEdit = async () => {
    if (editingChipId === null || !editText.trim()) {
      setEditingChipId(null);
      return;
    }
    const oldChip = chips.find((c) => c.id === editingChipId);
    if (oldChip && editText.trim() !== oldChip.phrase) {
      const wasActive = activeReasons.some(r => r.toLowerCase() === oldChip.phrase.toLowerCase());
      await updateChip(editingChipId, editText.trim());
      if (wasActive) {
        const mapFn = (r: string) => r.toLowerCase() === oldChip.phrase.toLowerCase() ? editText.trim() : r;
        recompose(
          currentRating,
          activeRehabReasons.map(mapFn),
          activeMedReasons.map(mapFn),
        );
      }
    }
    setEditingChipId(null);
  };

  const handleDelete = async (chip: RehabChip) => {
    setCtxMenu(null);
    const wasActive = activeReasons.some(r => r.toLowerCase() === chip.phrase.toLowerCase());
    await deleteChip(chip.id);
    if (wasActive) {
      const filterFn = (r: string) => r.toLowerCase() !== chip.phrase.toLowerCase();
      recompose(
        currentRating,
        activeRehabReasons.filter(filterFn),
        activeMedReasons.filter(filterFn),
      );
    }
  };

  const startAdd = (category: RehabChipCategory) => {
    setAddingCategory(category);
    setAddText('');
  };

  const commitAdd = async () => {
    if (!addingCategory || !addText.trim()) {
      setAddingCategory(null);
      setAddText('');
      return;
    }
    await addChip(addText.trim(), addingCategory);
    // Auto-toggle the new chip on in the correct category
    const newRehab = addingCategory === 'rehab_potential'
      ? [...activeRehabReasons, addText.trim()] : activeRehabReasons;
    const newMed = addingCategory === 'medical_necessity'
      ? [...activeMedReasons, addText.trim()] : activeMedReasons;
    recompose(currentRating, newRehab, newMed);
    setAddingCategory(null);
    setAddText('');
  };

  const ratingColors: Record<RehabRating, { active: string; inactive: string }> = {
    Good: { active: 'bg-emerald-500 text-white border-emerald-500', inactive: 'bg-white text-emerald-700 border-emerald-300 hover:bg-emerald-50' },
    Fair: { active: 'bg-amber-500 text-white border-amber-500', inactive: 'bg-white text-amber-700 border-amber-300 hover:bg-amber-50' },
    Poor: { active: 'bg-red-500 text-white border-red-500', inactive: 'bg-white text-red-700 border-red-300 hover:bg-red-50' },
  };

  const chipColors: Record<RehabChipCategory, { active: string; inactive: string }> = {
    rehab_potential: {
      active: 'bg-teal-100 text-teal-700 border-teal-300',
      inactive: 'bg-gray-50 text-[var(--color-text-secondary)] border-[var(--color-border)] hover:bg-teal-50 hover:text-teal-600',
    },
    medical_necessity: {
      active: 'bg-blue-100 text-blue-700 border-blue-300',
      inactive: 'bg-gray-50 text-[var(--color-text-secondary)] border-[var(--color-border)] hover:bg-blue-50 hover:text-blue-600',
    },
  };

  const renderChipGroup = (groupChips: RehabChip[], category: RehabChipCategory, label: string) => {
    const colors = chipColors[category];
    const dotColor = category === 'rehab_potential' ? 'bg-teal-400' : 'bg-blue-400';
    return (
      <div className="mb-2">
        <div className="flex items-center gap-1.5 mb-1.5">
          <span className={`w-2 h-2 rounded-full ${dotColor}`} />
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
            {label}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {groupChips.map((chip) => {
            const isActive = activeReasons.some(r => r.toLowerCase() === chip.phrase.toLowerCase());
            const displayLabel = chip.phrase.charAt(0).toUpperCase() + chip.phrase.slice(1);

            // Inline editing mode for this chip
            if (editingChipId === chip.id) {
              return (
                <input
                  key={chip.id}
                  ref={editInputRef}
                  type="text"
                  className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium border outline-none ${colors.active} w-56`}
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitEdit();
                    if (e.key === 'Escape') setEditingChipId(null);
                  }}
                  onBlur={commitEdit}
                />
              );
            }

            return (
              <button
                key={chip.id}
                type="button"
                className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                  isActive ? colors.active : colors.inactive
                }`}
                onClick={() => toggleReasonChip(chip.phrase, category)}
                onContextMenu={(e) => handleChipRightClick(e, chip)}
                title="Click to toggle · Right-click to edit/delete"
              >
                {displayLabel}
              </button>
            );
          })}

          {/* Inline add input */}
          {addingCategory === category ? (
            <input
              ref={addInputRef}
              type="text"
              className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium border outline-none ${colors.active} w-56`}
              placeholder="Type new phrase..."
              value={addText}
              onChange={(e) => setAddText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitAdd();
                if (e.key === 'Escape') { setAddingCategory(null); setAddText(''); }
              }}
              onBlur={commitAdd}
            />
          ) : (
            <button
              type="button"
              className={`inline-flex items-center gap-0.5 px-2 py-1 rounded-full text-xs font-medium border border-dashed transition-colors cursor-pointer ${colors.inactive}`}
              onClick={() => startAdd(category)}
              title={`Add ${label.toLowerCase()} chip`}
            >
              <Plus className="w-3 h-3" />
              Add
            </button>
          )}
        </div>
      </div>
    );
  };

  const innerContent = (
    <>
      <p className="text-xs text-[var(--color-text-secondary)] mb-3">
        {evalType === 'reassessment'
          ? 'Document why this patient continues to require skilled therapy services for the upcoming certification period.'
          : 'This section serves as your statement of medical necessity for skilled services.'}
      </p>

      {/* Rating chips */}
      <div className="flex items-center gap-2 mb-3">
        <span className="text-xs font-medium text-[var(--color-text-secondary)] mr-1">Rating:</span>
        {REHAB_RATINGS.map((rating) => {
          const isSelected = currentRating === rating;
          const rColors = ratingColors[rating];
          return (
            <button
              key={rating}
              type="button"
              className={`px-4 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
                isSelected ? rColors.active : rColors.inactive
              }`}
              onClick={() => selectRating(rating)}
            >
              {rating}
            </button>
          );
        })}
      </div>

      {/* Color-coded reason chip groups */}
      {renderChipGroup(rehabChips, 'rehab_potential', 'Rehab Potential')}
      {renderChipGroup(medNecessityChips, 'medical_necessity', 'Medical Necessity')}

      {/* Editable textarea */}
      <textarea
        className="textarea mt-1"
        rows={3}
        placeholder="Select a rating and reasons above, or type freely..."
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />

      {/* Context menu portal */}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          items={[
            {
              label: 'Edit',
              icon: <PenLine className="w-3.5 h-3.5" />,
              onClick: () => startEdit(ctxMenu.chip),
            },
            {
              label: 'Delete',
              icon: <Trash2 className="w-3.5 h-3.5" />,
              onClick: () => handleDelete(ctxMenu.chip),
              className: 'text-red-600 hover:!bg-red-50',
              dividerBefore: true,
            },
          ]}
        />
      )}
    </>
  );

  if (hideHeader) return innerContent;

  return (
    <div className="card p-6 mb-6">
      <h2 className="card-head section-title">
        {evalType === 'reassessment'
          ? 'Rehabilitation Potential / Justification for Continued Services'
          : 'Rehabilitation Potential / Medical Necessity'}
      </h2>
      {innerContent}
    </div>
  );
});

// ── Component ──

/**
 * When the form is shown as a popup over the client chart (instead of on its own route),
 * the chart passes these in place of the route parameters, and `onClose` replaces
 * "go back to the chart".
 */
export interface EvalFormEmbed {
  clientId: number;
  /** An existing evaluation to open (a draft to finish). Omit to start a new one. */
  evalId?: number;
  /** Start a new reassessment / recert, pre-filled from the last signed eval. */
  reassessment?: boolean;
  /** A new document's starting date (YYYY-MM-DD) — e.g. a recert started from a gap in the cert periods. */
  date?: string;
  onClose: () => void;
}

export default function EvalFormPage({ embed }: { embed?: EvalFormEmbed } = {}) {
  const routeParams = useParams<{ id: string; evalId?: string }>();
  const clientId = embed ? String(embed.clientId) : routeParams.id;
  const evalId = embed ? (embed.evalId != null ? String(embed.evalId) : undefined) : routeParams.evalId;
  const navigate = useNavigate();
  /** Leave the form: close the popup when embedded, otherwise go back to the chart. */
  const amendGuard = useRef<() => boolean>(() => true);
  const location = useLocation();
  // Opened from Billing: go back there, and say what happened.
  const returnTo = embed ? null : billingReturn(location.state);
  const leave = (landed?: Landed) => {
    if (!amendGuard.current()) return;
    if (embed) embed.onClose();
    else if (returnTo) navigate(returnTo, landed ? { state: { landed } } : undefined);
    else navigate(`/clients/${clientId}`);
  };
  const signedLanding = (): Landed => ({
    evalId: savedEvalId || (evalId ? parseInt(evalId, 10) : null),
    done: `${client ? `${client.first_name} ${client.last_name}` : 'Evaluation'}: evaluation signed today, ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. It’s done, so it’s off this list.`,
  });
  const sectionColor = useSectionColor();
  const isEditing = Boolean(evalId);

  // Reassessment mode via route state or query param (?type=reassessment)
  const [searchParams] = useSearchParams();
  const queryEvalType = searchParams.get('type'); // 'reassessment' | 'discharge' | null
  const isReassessment = embed ? Boolean(embed.reassessment) : (Boolean((location.state as any)?.reassessment) || queryEvalType === 'reassessment');
  const [evalType, setEvalType] = useState<'initial' | 'reassessment' | 'discharge'>(
    isReassessment ? 'reassessment'
      : queryEvalType === 'discharge' ? 'discharge'
      : 'initial'
  );
  const [priorFieldKeys, setPriorFieldKeys] = useState<Set<string>>(new Set());

  // Look back: what this client's other evals / re-evals said in each section.
  const [priorDocs, setPriorDocs] = useState<PriorDocs>(NO_PRIOR_DOCS);
  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    loadPriorDocs(parseInt(clientId, 10), { evalId: evalId ? parseInt(evalId, 10) : null })
      .then((docs) => { if (!cancelled) setPriorDocs(docs); })
      .catch(() => { /* look-back is optional — the form works without it */ });
    return () => { cancelled = true; };
  }, [clientId, evalId]);

  // Appointment context (when opening eval from calendar)
  // Router state when opened in this window; the query string when opened in a
  // pop-out window from the dashboard (no router state there).
  const appointmentId = ((location.state as any)?.appointmentId
    ?? (searchParams.get('appointmentId') ? parseInt(searchParams.get('appointmentId')!, 10) : undefined)) as number | undefined;
  const appointmentDate = ((location.state as any)?.appointmentDate ?? searchParams.get('date') ?? undefined) as string | undefined;

  const [client, setClient] = useState<Client | null>(null);
  const disciplineRef = useRef<Discipline>('PT');
  if (client) disciplineRef.current = client.discipline as Discipline;
  const [practiceInfo, setPracticeInfo] = useState<{ license_number?: string; npi?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  useScrollToSign(embed ? null : location.state, !loading);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [signDialogOpen, setSignDialogOpen] = useState(false);
  const [showFaxPrompt, setShowFaxPrompt] = useState(false);
  const [signDialogIssues, setSignDialogIssues] = useState<ValidationIssue[]>([]);

  const [evalDate, setEvalDate] = useState(embed?.date || appointmentDate || todayISO());
  // The client's longest recert period in days (90 unless changed on their chart).
  const [recertDays, setRecertDays] = useState(DEFAULT_RECERT_DAYS);
  const [content, setContent] = useState<EvalContent | null>(null);
  const [signatureImage, setSignatureImage] = useState('');
  const [signatureTyped, setSignatureTyped] = useState('');
  const [existingSignedAt, setExistingSignedAt] = useState('');
  // Amending: a signed document opened for editing; nothing is saved until the amendment is signed.
  const [amendReason, setAmendReason] = useState<string | null>(null);
  const [askAmendReason, setAskAmendReason] = useState(false);
  const amending = Boolean(existingSignedAt) && amendReason !== null;
  amendGuard.current = () =>
    !(amending && isDirty.current) || window.confirm('Leave without signing the amendment? Your changes will not be saved.');
  /** Signed and not being amended: read-only. */
  const locked = Boolean(existingSignedAt) && !amending;
  const [goalEntries, setGoalEntries] = useState<EvalGoalEntry[]>([]);
  const [goalHistories, setGoalHistories] = useState<Record<number, GoalProgressEntry[]>>({});
  const [goalsAlreadyCreated, setGoalsAlreadyCreated] = useState(false);
  const [completedGoals, setCompletedGoals] = useState<{ id: number; goal_text: string; goal_type: string; status: string; met_date: string; category: string; baseline: number; target: number }[]>([]);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Goal pattern state
  const [expandedGoalIdx, setExpandedGoalIdx] = useState<number | null>(null);
  const [patternOverrides, setPatternOverrides] = useState<PatternOverride[]>([]);
  const [customGoalPatterns, setCustomGoalPatterns] = useState<GoalPattern[]>([]);
  // Refs for stable goal handler callbacks
  const patternOverridesRef = useRef(patternOverrides);
  patternOverridesRef.current = patternOverrides;
  const customGoalPatternsRef = useRef(customGoalPatterns);
  customGoalPatternsRef.current = customGoalPatterns;

  // Objective assessment checkbox state
  const [enabledObjectiveFields, setEnabledObjectiveFields] = useState<Set<string>>(new Set());

  // Session Note & Billing state
  const [sessionNote, setSessionNote] = useState<SessionNoteData>({ ...EMPTY_SESSION_NOTE });
  const [snModifiers, setSnModifiers] = useState<string[]>([]);
  const [snNoteBankOpen, setSnNoteBankOpen] = useState<SOAPSection | null>(null);
  const snSubjectiveRef = useRef<HTMLTextAreaElement | null>(null);
  const snObjectiveRef = useRef<HTMLTextAreaElement | null>(null);
  const snAssessmentRef = useRef<HTMLTextAreaElement | null>(null);
  const snPlanRef = useRef<HTMLTextAreaElement | null>(null);
  const snSubjectiveBtnRef = useRef<HTMLButtonElement | null>(null);
  const snObjectiveBtnRef = useRef<HTMLButtonElement | null>(null);
  const snAssessmentBtnRef = useRef<HTMLButtonElement | null>(null);
  const snPlanBtnRef = useRef<HTMLButtonElement | null>(null);

  // Frequency & Duration state
  const [freqValue, setFreqValue] = useState<number>(0);
  const [durValue, setDurValue] = useState<number>(0);

  // Auto-save state
  const [savedEvalId, setSavedEvalId] = useState<number | null>(evalId ? parseInt(evalId, 10) : null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [lastAutoSaved, setLastAutoSaved] = useState<string | null>(null);
  const isDirty = useRef(false); // true once user edits any field

  // Physician sync state
  const [physicianSyncBanner, setPhysicianSyncBanner] = useState<{ name: string; id?: number; npi?: string; fax?: string; cleared?: boolean } | null>(null);
  const lastClientCheckRef = useRef<number>(0);
  const evalPhysicianIdAtLoad = useRef<number | null | undefined>(undefined); // tracks physician ID from when eval was loaded

  // ── Section collapsing & outline nav ──
  const {
    sections: evalSections,
    expandedSections,
    toggleSection,
    expandAll,
    collapseAll,
    allExpanded,
    activeSectionId,
    sectionRefs,
    scrollToSection,
    scrollContainerRef,
  } = useEvalSections({
    content: content as any,
    evalDate,
    goalEntries,
    completedGoals,
    signatureImage,
    signatureTyped,
    evalType,
    sessionNote,
  });

  // Helper to get section status by id
  const getSectionStatus = (id: string) => evalSections.find(s => s.id === id)?.status ?? 'optional-empty';

  // ── Data Loading ──

  const loadData = useCallback(async () => {
    if (!clientId) return;
    try {
      setLoading(true);
      const cid = parseInt(clientId, 10);
      const [clientData, practiceData] = await Promise.all([
        window.api.clients.get(cid),
        window.api.practice.get().catch(() => null),
      ]);
      setClient(clientData);
      if (practiceData) setPracticeInfo(practiceData);

      const discipline = clientData.discipline as Discipline;

      // Pre-fill billing defaults from client setup (a saved eval's own values override below)
      if (clientData.default_place_of_service) {
        setSessionNote(prev => ({ ...prev, place_of_service: clientData.default_place_of_service }));
      }
      // GN, GO or GP goes on by itself, from the client's discipline.
      setSnModifiers(withTherapyModifier(parseModifiers(clientData.default_modifiers), clientData.discipline));

      // Load pattern overrides
      try {
        const overrides = await window.api.patternOverrides.list();
        setPatternOverrides(overrides);
      } catch (err) {
        console.error('Failed to load pattern overrides:', err);
      }

      // Load custom patterns and convert to GoalPattern format
      try {
        const cps: CustomPattern[] = await window.api.customPatterns.list();
        setCustomGoalPatterns(cps.map(customPatternToGoalPattern));
      } catch (err) {
        console.error('Failed to load custom patterns:', err);
      }

      if (evalId) {
        const evaluation = await window.api.evaluations.get(parseInt(evalId, 10));
        setEvalDate(evaluation.eval_date || todayISO());
        setExistingSignedAt(evaluation.signed_at || '');

        // For unsigned drafts with no saved signature, pre-fill from settings
        if (evaluation.signature_image) {
          setSignatureImage(evaluation.signature_image);
          setSignatureTyped(evaluation.signature_typed || '');
        } else if (!evaluation.signed_at) {
          const [sigName, sigCreds, sigImage] = await Promise.all([
            window.api.settings.get('signature_name'),
            window.api.settings.get('signature_credentials'),
            window.api.settings.get('signature_image'),
          ]);
          const typed = [sigName, sigCreds].filter(Boolean).join(', ');
          setSignatureTyped(evaluation.signature_typed || typed);
          if (sigImage) setSignatureImage(sigImage);
        } else {
          setSignatureTyped(evaluation.signature_typed || '');
        }
        if ((evaluation as any).eval_type) {
          setEvalType((evaluation as any).eval_type);
        }
        try {
          const parsed = JSON.parse(evaluation.content || '{}') as Partial<EvalContent>;
          // Merge with empty content to fill in any missing keys
          const base = emptyContent(discipline);
          setContent({
            ...base,
            ...parsed,
            objective_assessment: {
              ...base.objective_assessment,
              ...(parsed.objective_assessment || {}),
            },
          });

          // Restore enabled objective fields from saved data or compute from non-empty values
          if (parsed.enabled_objective_fields) {
            setEnabledObjectiveFields(new Set(parsed.enabled_objective_fields));
          } else {
            // Backwards compatibility: auto-check any non-empty fields
            const objData = parsed.objective_assessment as Record<string, string> | undefined;
            if (objData) {
              const nonEmpty = Object.entries(objData).filter(([_, v]) => v && v.trim()).map(([k]) => k);
              setEnabledObjectiveFields(new Set(nonEmpty));
            }
          }

          // Load structured goal entries if present
          let loadedEntries: EvalGoalEntry[] = [];
          let alreadyCreatedIds: number[] = [];
          if (parsed.goal_entries && Array.isArray(parsed.goal_entries)) {
            loadedEntries = parsed.goal_entries.map((g: any) => ({
              ...g,
              measurement_type: g.measurement_type || 'percentage',
              baseline: g.baseline ?? 0,
              target: g.target ?? 0,
              baseline_value: g.baseline_value || `${g.baseline ?? 0}`,
              target_value: g.target_value || `${g.target ?? 0}`,
              instrument: g.instrument || '',
            }));
            if (parsed.created_goal_ids && parsed.created_goal_ids.length > 0) {
              alreadyCreatedIds = parsed.created_goal_ids;
              setGoalsAlreadyCreated(true);
            }
            // Note: is_carried_over is stamped on each EvalGoalEntry directly
          }

          // Two-way sync: merge client goals into draft eval
          if (!evaluation.signed_at) {
            try {
              const clientGoals = await window.api.goals.listByClient(cid);
              const activeClientGoals = clientGoals.filter((g: any) => g.status === 'active');
              const metOrDcGoals = clientGoals.filter((g: any) => g.status === 'met' || g.status === 'discontinued');
              setCompletedGoals(metOrDcGoals.map((g: any) => ({ id: g.id, goal_text: g.goal_text, goal_type: g.goal_type, status: g.status, met_date: g.met_date || '', category: g.category || '', baseline: g.baseline ?? 0, target: g.target ?? 0 })));
              for (const cg of activeClientGoals) {
                // Skip goals already tracked by this eval
                if (alreadyCreatedIds.includes(cg.id)) continue;
                // Skip if goal text already present in entries
                const alreadyInEntries = loadedEntries.some(
                  (e) => e.goal_text.trim().toLowerCase() === (cg.goal_text || '').trim().toLowerCase()
                );
                if (alreadyInEntries) continue;
                // Add as a linked goal entry (from goals card)
                loadedEntries.push({
                  goal_text: cg.goal_text || '',
                  goal_type: cg.goal_type || 'STG',
                  category: cg.category || '',
                  target_date: cg.target_date || '',
                  measurement_type: cg.measurement_type || 'percentage',
                  baseline: cg.baseline ?? 0,
                  target: cg.target ?? 0,
                  baseline_value: cg.baseline_value || `${cg.baseline ?? 0}`,
                  target_value: cg.target_value || `${cg.target ?? 0}`,
                  instrument: cg.instrument || '',
                });
                alreadyCreatedIds.push(cg.id);
              }
              if (alreadyCreatedIds.length > 0) {
                setGoalsAlreadyCreated(true);
              }
            } catch (err) {
              console.error('Failed to merge client goals:', err);
            }
          }

          setGoalEntries(loadedEntries);
          // Update content with merged goal IDs
          if (alreadyCreatedIds.length > 0) {
            setContent(prev => prev ? { ...prev, created_goal_ids: alreadyCreatedIds } : prev);
            // Load progress histories for linked goals
            try {
              const validIds = alreadyCreatedIds.filter((id: number) => id > 0);
              if (validIds.length > 0) {
                const histories = await window.api.goals.getProgressHistoryBatch(validIds);
                setGoalHistories(histories);
              }
            } catch { /* not critical */ }
          }

          // Parse frequency/duration
          if (parsed.frequency_duration) {
            const freqMatch = parsed.frequency_duration.match(/(\d+)x?\s*\/?\s*week/i);
            const durMatch = parsed.frequency_duration.match(/(\d+)\s*weeks/i);
            if (freqMatch) setFreqValue(parseInt(freqMatch[1], 10));
            if (durMatch) setDurValue(parseInt(durMatch[1], 10));
          }

          // Load session note data if present
          if (evaluation.signed_at) setSnModifiers([]); // a signed evaluation shows only what it was signed with
          if (parsed.session_note) {
            setSessionNote({
              ...EMPTY_SESSION_NOTE,
              ...parsed.session_note,
              cpt_codes: parsed.session_note.cpt_codes?.length > 0
                ? parsed.session_note.cpt_codes
                : [{ code: '', units: 1 }],
            });
            if (Array.isArray(parsed.session_note.cpt_modifiers) && (evaluation.signed_at || parsed.session_note.cpt_modifiers.length > 0)) {
              setSnModifiers(parsed.session_note.cpt_modifiers);
            }
          }

          // ── Client → Eval physician sync check (for unsigned drafts) ──
          evalPhysicianIdAtLoad.current = parsed.referral_physician_id ?? null;
          if (!evaluation.signed_at) {
            const clientMD = clientData.referring_physician?.trim() || '';
            const clientMDId = clientData.referring_physician_id;
            const evalMD = (parsed.referral_source || '').trim();
            const evalMDId = parsed.referral_physician_id;

            if (clientMD && (clientMDId !== evalMDId || clientMD !== evalMD)) {
              // Client has a (different) physician — offer to update eval
              setPhysicianSyncBanner({
                name: clientMD,
                id: clientMDId ?? undefined,
                npi: clientData.referring_npi || undefined,
                fax: clientData.referring_fax || undefined,
              });
            } else if (!clientMD && evalMD && evalMDId) {
              // Client physician was cleared — offer to clear eval too
              setPhysicianSyncBanner({
                name: '',
                cleared: true,
              });
            } else {
              setPhysicianSyncBanner(null);
            }
          }
        } catch {
          setContent(emptyContent(discipline));
        }
      } else if (isReassessment) {
        // ── Pre-populate from prior signed eval ──
        // Performance: collect all async data first, then batch setState calls
        try {
          const prior = await window.api.evaluations.createReassessment(cid);
          if (prior && prior.priorContent) {
            const parsed = typeof prior.priorContent === 'string'
              ? JSON.parse(prior.priorContent) as Partial<EvalContent>
              : prior.priorContent as Partial<EvalContent>;
            const base = emptyContent(discipline);
            const prePopulated: EvalContent = {
              ...base,
              referral_source: parsed.referral_source || (clientData.referring_physician_id && clientData.referring_physician ? clientData.referring_physician : [clientData.referring_physician, clientData.referral_source].filter(Boolean).join(' — ') || ''),
              referral_physician_id: parsed.referral_physician_id ?? clientData.referring_physician_id ?? null,
              referral_physician_npi: parsed.referral_physician_npi || clientData.referring_npi || '',
              medical_history: parsed.medical_history || '',
              prior_level_of_function: '', // blank — user fills new CLOF
              current_complaints: '', // blank — user fills new complaints
              objective_assessment: base.objective_assessment, // blank — new objective needed
              clinical_impression: parsed.clinical_impression || '',
              rehabilitation_potential: parsed.rehabilitation_potential || '',
              precautions: parsed.precautions || '',
              goals: '',
              treatment_plan: parsed.treatment_plan || '',
              frequency_duration: parsed.frequency_duration || '',
            };

            // Track which fields were pre-populated for UPDATE badges
            const prefilled = new Set<string>();
            if (parsed.referral_source?.trim()) prefilled.add('referral_source');
            if (parsed.medical_history?.trim()) prefilled.add('medical_history');
            if (parsed.clinical_impression?.trim()) prefilled.add('clinical_impression');
            if (parsed.rehabilitation_potential?.trim()) prefilled.add('rehabilitation_potential');
            if (parsed.precautions?.trim()) prefilled.add('precautions');
            if (parsed.treatment_plan?.trim()) prefilled.add('treatment_plan');
            if (parsed.frequency_duration?.trim()) prefilled.add('frequency_duration');

            // Parse frequency/duration from prior (local vars)
            let parsedFreq: number | null = null;
            let parsedDur: number | null = null;
            if (parsed.frequency_duration) {
              const freqMatch = parsed.frequency_duration.match(/(\d+)x?\s*\/?\s*week/i);
              const durMatch = parsed.frequency_duration.match(/(\d+)\s*weeks/i);
              if (freqMatch) parsedFreq = parseInt(freqMatch[1], 10);
              if (durMatch) parsedDur = parseInt(durMatch[1], 10);
            }

            // Load met/completed goals for display (async)
            let completedGoalsList: any[] = [];
            try {
              const allClientGoals = await window.api.goals.listByClient(cid);
              completedGoalsList = allClientGoals
                .filter((g: any) => g.status === 'met' || g.status === 'discontinued')
                .map((g: any) => ({ id: g.id, goal_text: g.goal_text, goal_type: g.goal_type, status: g.status, met_date: g.met_date || '', category: g.category || '', baseline: g.baseline ?? 0, target: g.target ?? 0 }));
            } catch { /* not critical */ }

            // Build active goal entries (local vars)
            let entries: EvalGoalEntry[] = [];
            let linkedIds: number[] = [];
            if (prior.activeGoals && Array.isArray(prior.activeGoals) && prior.activeGoals.length > 0) {
              entries = prior.activeGoals.map((g: any) => ({
                goal_text: g.goal_text || '',
                goal_type: g.goal_type || 'STG',
                category: g.category || '',
                target_date: g.target_date || '',
                measurement_type: g.measurement_type || 'percentage',
                baseline: g.baseline ?? 0,
                target: g.target ?? 0,
                baseline_value: g.baseline_value || `${g.baseline ?? 0}`,
                target_value: g.target_value || `${g.target ?? 0}`,
                instrument: g.instrument || '',
                pattern_id: g.pattern_id || '',
                components: g.components_json ? JSON.parse(g.components_json) : undefined,
                is_carried_over: true,
              }));
              linkedIds = prior.activeGoals.map((g: any) => g.id).filter(Boolean);
            }

            // Carried-over goals default to the end of the new certification period:
            // this recert's date + the client's longest recert period (90 days unless
            // changed). A date already past that point is left alone — except on a recert started
            // for an earlier gap (embed.date): there the later dates came from the recert that was
            // dated after it, so every carried goal lines up with this recert's own period.
            let periodDays = DEFAULT_RECERT_DAYS;
            try {
              const comp: any = await window.api.compliance.getByClient(cid);
              if (comp?.recert_day_threshold > 0) periodDays = comp.recert_day_threshold;
            } catch { /* keep the 90-day default */ }
            const periodEnd = addDays(evalDate || todayISO(), periodDays);
            entries = entries.map((e) => ({
              ...e,
              prior_target_date: e.target_date || '',
              target_date: !e.target_date || e.target_date < periodEnd || embed?.date ? periodEnd : e.target_date,
            }));

            // Merge goal IDs into prePopulated content before setting state
            if (linkedIds.length > 0) {
              prePopulated.created_goal_ids = linkedIds;
              prePopulated.carried_over_count = entries.length;
            }

            // ── BATCH: all setState calls in one synchronous block ──
            setContent(prePopulated);
            setPriorFieldKeys(prefilled);
            if (parsedFreq !== null) setFreqValue(parsedFreq);
            if (parsedDur !== null) setDurValue(parsedDur);
            if (completedGoalsList.length > 0) setCompletedGoals(completedGoalsList);
            if (entries.length > 0) setGoalEntries(entries);
            if (linkedIds.length > 0) setGoalsAlreadyCreated(true);
            setRecertDays(periodDays);

            isDirty.current = true; // Mark dirty so autosave persists pre-populated data
            setToast('Pre-populated from prior evaluation — review and update fields');
          } else {
            const freshContent = emptyContent(discipline);
            if (clientData.referring_physician_id && clientData.referring_physician) {
              freshContent.referral_source = clientData.referring_physician;
            } else {
              const refParts = [clientData.referring_physician, clientData.referral_source].filter(Boolean);
              if (refParts.length > 0) freshContent.referral_source = refParts.join(' — ');
            }
            freshContent.referral_physician_id = clientData.referring_physician_id ?? null;
            freshContent.referral_physician_npi = clientData.referring_npi || '';
            setContent(freshContent);
            setToast('No prior signed evaluation found — starting fresh');
          }
        } catch (err) {
          console.error('Failed to load prior eval for reassessment:', err);
          const fallbackContent = emptyContent(discipline);
          if (clientData.referring_physician_id && clientData.referring_physician) {
            fallbackContent.referral_source = clientData.referring_physician;
          } else {
            const refParts2 = [clientData.referring_physician, clientData.referral_source].filter(Boolean);
            if (refParts2.length > 0) fallbackContent.referral_source = refParts2.join(' — ');
          }
          fallbackContent.referral_physician_id = clientData.referring_physician_id ?? null;
          fallbackContent.referral_physician_npi = clientData.referring_npi || '';
          setContent(fallbackContent);
        }
        // Pre-fill signature from settings
        const [sigName, sigCreds, sigImage] = await Promise.all([
          window.api.settings.get('signature_name'),
          window.api.settings.get('signature_credentials'),
          window.api.settings.get('signature_image'),
        ]);
        const typed = [sigName, sigCreds].filter(Boolean).join(', ');
        setSignatureTyped(typed);
        if (sigImage) setSignatureImage(sigImage);
      } else {
        const newContent = emptyContent(discipline);
        // Auto-populate referral source from client record
        if (clientData.referring_physician_id && clientData.referring_physician) {
          // Physician from directory — use just the name so combobox can match
          newContent.referral_source = clientData.referring_physician;
        } else {
          const refParts = [clientData.referring_physician, clientData.referral_source].filter(Boolean);
          if (refParts.length > 0) newContent.referral_source = refParts.join(' — ');
        }
        newContent.referral_physician_id = clientData.referring_physician_id ?? null;
        newContent.referral_physician_npi = clientData.referring_npi || '';

        // Load existing client goals (async first, then batch setState)
        let completedGoalsList: any[] = [];
        let entries: EvalGoalEntry[] = [];
        let linkedIds: number[] = [];
        try {
          const clientGoals = await window.api.goals.listByClient(cid);
          const activeClientGoals = clientGoals.filter((g: any) => g.status === 'active');
          completedGoalsList = clientGoals
            .filter((g: any) => g.status === 'met' || g.status === 'discontinued')
            .map((g: any) => ({ id: g.id, goal_text: g.goal_text, goal_type: g.goal_type, status: g.status, met_date: g.met_date || '', category: g.category || '', baseline: g.baseline ?? 0, target: g.target ?? 0 }));
          if (activeClientGoals.length > 0) {
            entries = activeClientGoals.map((cg: any) => ({
              goal_text: cg.goal_text || '',
              goal_type: cg.goal_type || 'STG',
              category: cg.category || '',
              target_date: cg.target_date || '',
              measurement_type: cg.measurement_type || 'percentage',
              baseline: cg.baseline ?? 0,
              target: cg.target ?? 0,
              baseline_value: cg.baseline_value || `${cg.baseline ?? 0}`,
              target_value: cg.target_value || `${cg.target ?? 0}`,
              instrument: cg.instrument || '',
              pattern_id: cg.pattern_id || '',
              components: cg.components_json ? JSON.parse(cg.components_json) : undefined,
              is_carried_over: true,
            }));
            linkedIds = activeClientGoals.map((cg: any) => cg.id);
          }
        } catch (err) {
          console.error('Failed to load client goals for new eval:', err);
        }

        // Merge goal IDs into content before setting state
        if (linkedIds.length > 0) {
          newContent.created_goal_ids = linkedIds;
          newContent.carried_over_count = entries.length;
        }

        // ── BATCH: all setState calls in one synchronous block ──
        setContent(newContent);
        if (completedGoalsList.length > 0) setCompletedGoals(completedGoalsList);
        if (entries.length > 0) setGoalEntries(entries);
        if (linkedIds.length > 0) setGoalsAlreadyCreated(true);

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
    } catch (err) {
      console.error('Failed to load data:', err);
    } finally {
      setLoading(false);
    }
  }, [clientId, evalId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // ── Client → Eval physician sync (detect changes when window regains focus) ──
  useEffect(() => {
    if (!clientId || existingSignedAt) return; // Skip for signed evals

    const checkClientSync = async () => {
      const now = Date.now();
      if (now - lastClientCheckRef.current < 5000) return; // Throttle: max once per 5s
      lastClientCheckRef.current = now;

      try {
        const freshClient = await window.api.clients.get(parseInt(clientId, 10));
        if (!freshClient) return;

        // Update local client state silently
        setClient(freshClient);

        // Compare client's physician with eval's
        const clientMD = freshClient.referring_physician?.trim() || '';
        const clientMDId = freshClient.referring_physician_id;

        setContent(prev => {
          if (!prev) return prev;
          const evalMD = prev.referral_source?.trim() || '';
          const evalMDId = prev.referral_physician_id;

          // If client has a physician and it differs from eval
          if (clientMD && (clientMDId !== evalMDId || clientMD !== evalMD)) {
            setPhysicianSyncBanner({
              name: clientMD,
              id: clientMDId ?? undefined,
              npi: freshClient.referring_npi || undefined,
              fax: freshClient.referring_fax || undefined,
            });
          } else {
            setPhysicianSyncBanner(null);
          }
          return prev; // Don't modify content
        });
      } catch { /* ignore */ }
    };

    const handleFocus = () => checkClientSync();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') checkClientSync();
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [clientId, existingSignedAt]);

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  // ── Reload goals bank when category changes ──

  // Track which categories have been used in current goal entries
  const usedCategories = useMemo(() => {
    return [...new Set(goalEntries.map(g => g.category).filter(Boolean))];
  }, [goalEntries]);

  // Build GoalCardData[] for the new accordion cards
  const goalCards = useMemo(() =>
    goalEntries.map((entry, idx) => {
      const goalId = (content?.created_goal_ids || [])[idx] || null;
      const history = goalId ? (goalHistories[goalId] || []) : [];
      return evalEntryToCardData(entry, idx, goalId, history, patternOverrides, customGoalPatterns);
    }),
    [goalEntries, content?.created_goal_ids, goalHistories, patternOverrides, customGoalPatterns]
  );

  // Reopened recert drafts: pick up the client's recert period too (new ones get it while loading).
  useEffect(() => {
    if (!clientId || evalType !== 'reassessment') return;
    let cancelled = false;
    (window.api.compliance.getByClient(parseInt(clientId, 10)) as Promise<any>)
      .then((comp) => { if (!cancelled && comp?.recert_day_threshold > 0) setRecertDays(comp.recert_day_threshold); })
      .catch(() => { /* keep the 90-day default */ });
    return () => { cancelled = true; };
  }, [clientId, evalType]);

  // A reopened draft needs the client's recert period too (a new recert sets it while pre-filling),
  // or its goal due dates would be measured against the 90-day default.
  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    window.api.compliance.getByClient(parseInt(clientId, 10))
      .then((comp: any) => { if (!cancelled && comp?.recert_day_threshold > 0) setRecertDays(comp.recert_day_threshold); })
      .catch(() => { /* keep the default */ });
    return () => { cancelled = true; };
  }, [clientId]);

  // The last real date the carried-over goals' due dates were lined up with (see followEvalDate).
  const dueAnchorDate = useRef('');
  useEffect(() => { if (isRealDate(evalDate)) dueAnchorDate.current = evalDate; }, [evalDate]);

  // Recerts: what this date does to cert coverage (the guide under the date, and the question before signing).
  const recertDateInfo = useRecertDateInfo(
    evalType === 'reassessment' && !locked && clientId ? parseInt(clientId, 10) : null,
    evalDate, content?.frequency_duration, recertDays,
    amending ? (savedEvalId ?? undefined) : undefined,
  );
  const [gapPromptOpen, setGapPromptOpen] = useState(false);

  // A signed document is locked; its date alone can be corrected, with a reason (EvalDateCorrection).
  const [correctingDate, setCorrectingDate] = useState(false);
  const signedEvalId = existingSignedAt ? (savedEvalId ?? (evalId ? parseInt(evalId, 10) : null)) : null;
  const applyDateCorrection = (row: any) => {
    const newDate = String(row?.eval_date || '').slice(0, 10);
    let saved: Partial<EvalContent> = {};
    try { saved = JSON.parse(row?.content || '{}'); } catch { /* keep what is on screen */ }
    // Same rule the backend applied: goal dates lined up with the old date move with it.
    if (isRealDate(evalDate) && isRealDate(newDate)) {
      const from = addDays(evalDate, recertDays);
      const to = addDays(newDate, recertDays);
      setGoalEntries(prev => prev.map(g => (g.target_date === from ? { ...g, target_date: to } : g)));
    }
    if (isRealDate(newDate)) setEvalDate(newDate);
    setContent(prev => (prev ? { ...prev, date_corrections: saved.date_corrections } : prev));
    isDirty.current = false;
    setCorrectingDate(false);
    setToast('Date corrected');
  };
  const signAfterDateChange = useRef(false);

  // Recerts: a SOAP note is opt-in ("Add SOAP note"). Evals keep the section as it was.
  const [soapChoice, setSoapChoice] = useState<boolean | null>(null);
  const hasSoapContent = Boolean(
    sessionNote.subjective?.trim() || sessionNote.objective?.trim() || sessionNote.assessment?.trim() || sessionNote.plan?.trim()
    || sessionNote.time_in || sessionNote.time_out || sessionNote.cpt_codes.some(l => l.code?.trim())
  );
  const soapOn = evalType !== 'reassessment' || (soapChoice ?? hasSoapContent);

  // End of the certification period this document starts: its date + the client's recert period.
  const nextRecertDate = useMemo(
    () => (/^\d{4}-\d{2}-\d{2}/.test(evalDate || '') ? addDays(evalDate, recertDays) : ''),
    [evalDate, recertDays],
  );

  // Carried-over goals on a recert: counts, and the due date each type shares (blank when mixed).
  const carriedSummary = useMemo(() => {
    const carried = goalEntries.filter(g => g.is_carried_over);
    const open = carried.filter(g => !isClosedOnRecert(g));
    const ofType = (t: GoalType) => open.filter(g => (g.goal_type === 'LTG' ? 'LTG' : 'STG') === t);
    const shared = (t: GoalType) => {
      const dates = new Set(ofType(t).map(g => g.target_date || ''));
      return dates.size === 1 ? [...dates][0] : '';
    };
    return {
      total: carried.length,
      met: carried.filter(g => g.recert_status === 'met').length,
      dc: carried.filter(g => g.recert_status === 'discontinued').length,
      openDates: open.map(g => g.target_date || ''),
      open: { STG: ofType('STG').length, LTG: ofType('LTG').length } as Record<GoalType, number>,
      sharedDate: { STG: shared('STG'), LTG: shared('LTG') } as Record<GoalType, string>,
    };
  }, [goalEntries]);

  // Goals closed before this document. One this recert just marked met / D/C already
  // shows in the Goals section with its status, so it is not listed a second time.
  const earlierCompletedGoals = useMemo(() => {
    const linked = new Set((content?.created_goal_ids || []).filter(Boolean));
    return completedGoals.filter(g => !linked.has(g.id));
  }, [completedGoals, content?.created_goal_ids]);

  // ── Auto-Save (ref-based to avoid re-render cascade) ──

  // Store all auto-save inputs as refs so performAutoSave is stable
  const autoSaveDataRef = useRef({
    clientId, client, content, goalEntries, evalDate, savedEvalId,
    existingSignedAt, evalType, enabledObjectiveFields, appointmentId,
    sessionNote, snModifiers,
  });
  autoSaveDataRef.current = {
    clientId, client, content, goalEntries, evalDate, savedEvalId,
    existingSignedAt, evalType, enabledObjectiveFields, appointmentId,
    sessionNote, snModifiers,
  };

  const performAutoSave = useCallback(async () => {
    const d = autoSaveDataRef.current;
    if (!d.clientId || !d.client || !d.content || d.existingSignedAt) return;
    if (!isDirty.current && !d.savedEvalId) return;

    try {
      const cid = parseInt(d.clientId as string, 10);

      // Sync goal records to the goals table on every autosave
      let updatedGoalIds: number[] = [...(d.content.created_goal_ids || [])];

      // Delete any orphaned goals (IDs beyond current goalEntries length)
      if (updatedGoalIds.length > d.goalEntries.length) {
        const orphanedIds = updatedGoalIds.slice(d.goalEntries.length).filter(Boolean);
        if (orphanedIds.length > 0) {
          await Promise.all(orphanedIds.map(oid =>
            window.api.goals.delete(oid).catch(err => console.error('Auto-save: failed to delete orphaned goal:', err))
          ));
        }
        updatedGoalIds = updatedGoalIds.slice(0, d.goalEntries.length);
      }

      // Parallel goal sync — fire all updates/creates concurrently
      const goalPromises = d.goalEntries.map(async (entry, i) => {
        if (!entry.goal_text.trim()) return;
        const existingId = i < updatedGoalIds.length ? updatedGoalIds[i] : null;
        const goalData = {
          goal_text: entry.goal_text,
          goal_type: entry.goal_type,
          category: entry.category,
          target_date: entry.target_date,
          measurement_type: entry.measurement_type || 'percentage',
          baseline: entry.baseline || 0,
          target: entry.target || 0,
          baseline_value: entry.baseline_value || '',
          target_value: entry.target_value || '',
          instrument: entry.instrument || '',
          pattern_id: entry.pattern_id || '',
          components_json: entry.components ? JSON.stringify(entry.components) : '',
          status: 'active' as const,
        };
        if (existingId) {
          try {
            await window.api.goals.update(existingId, { ...goalData, ...goalRecordStatus(entry, d.evalDate) });
          } catch (err) { console.error('Auto-save: failed to update linked goal:', err); }
        } else {
          try {
            const goal = await window.api.goals.create({ ...goalData, client_id: cid });
            while (updatedGoalIds.length <= i) updatedGoalIds.push(0);
            updatedGoalIds[i] = goal.id;
          } catch (err) { console.error('Auto-save: failed to create goal:', err); }
        }
      });
      await Promise.all(goalPromises);

      // Update content state with any newly created goal IDs
      if (JSON.stringify(updatedGoalIds) !== JSON.stringify(d.content.created_goal_ids || [])) {
        setContent(prev => prev ? { ...prev, created_goal_ids: updatedGoalIds } : prev);
      }

      const contentToSave = {
        ...d.content,
        goal_entries: d.goalEntries,
        created_goal_ids: updatedGoalIds,
        session_note: { ...d.sessionNote, cpt_modifiers: d.snModifiers },
        enabled_objective_fields: [...d.enabledObjectiveFields],
      };

      const evalData: any = {
        client_id: cid,
        eval_date: d.evalDate,
        discipline: d.client.discipline,
        content: JSON.stringify(contentToSave),
        signature_image: '',
        signature_typed: '',
        signed_at: null,
        eval_type: d.evalType,
      };

      if (d.savedEvalId) {
        await window.api.evaluations.update(d.savedEvalId, evalData);
      } else {
        const created = await window.api.evaluations.create(evalData);
        if (created?.id) {
          setSavedEvalId(created.id);
          // Link eval back to appointment if we opened from calendar
          if (d.appointmentId) {
            try {
              await window.api.appointments.linkEval(d.appointmentId, created.id);
            } catch (err) {
              console.error('Failed to link eval to appointment:', err);
            }
          }
        }
      }
      setLastAutoSaved(new Date().toLocaleTimeString());
    } catch (err) {
      console.error('Auto-save failed:', err);
    }
  }, []); // Stable — reads from ref

  // Debounced auto-save: triggers 5 seconds after any user change
  useEffect(() => {
    if (loading || !content || existingSignedAt) return;
    if (!isDirty.current && !savedEvalId) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      performAutoSave();
    }, 5000);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [content, goalEntries, evalDate, loading, existingSignedAt, savedEvalId]);

  // Keep a ref to the latest performAutoSave so useBlocker can call it
  const performAutoSaveRef = useRef(performAutoSave);
  performAutoSaveRef.current = performAutoSave;

  // Block navigation and auto-save before leaving
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isDirty.current && !existingSignedAt && currentLocation.pathname !== nextLocation.pathname
  );

  useEffect(() => {
    if (blocker.state === 'blocked') {
      // Save then proceed
      performAutoSaveRef.current().then(() => {
        blocker.proceed();
      }).catch(() => {
        blocker.proceed(); // proceed even if save fails
      });
    }
  }, [blocker]);

  // Save on window close (fire-and-forget, don't block close)
  useEffect(() => {
    const handler = () => {
      if (isDirty.current && !existingSignedAt) {
        performAutoSaveRef.current();
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [content, goalEntries]);

  // ── Field update helpers ──

  /** "Look back / Add from last" bar for one text section. Renders nothing when no
   *  earlier eval on the chart has that section filled in (e.g. a first evaluation). */
  const lookBack = (field: EvalTextField) => (
    <LookBack
      sources={evalSources(priorDocs, field, { onOrBefore: evalDate })}
      current={content?.[field] || ''}
      disabled={locked}
      onAdd={(text) => updateField(field, addPriorText(content?.[field] || '', text))}
    />
  );

  const updateField = (field: keyof Omit<EvalContent, 'objective_assessment'>, value: string) => {
    isDirty.current = true;
    setContent((prev) => (prev ? { ...prev, [field]: value } : prev));
  };

  const updateObjectiveField = (key: string, value: string) => {
    isDirty.current = true;
    setContent((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        objective_assessment: {
          ...prev.objective_assessment,
          [key]: value,
        },
      };
    });
  };

  // ── Frequency & Duration helpers ──

  const updateFreqDuration = (freq: number, dur: number) => {
    setFreqValue(freq);
    setDurValue(dur);
    if (freq > 0 && dur > 0) {
      updateField('frequency_duration', `${freq}x/week for ${dur} weeks`);
    } else if (freq > 0) {
      updateField('frequency_duration', `${freq}x/week`);
    } else if (dur > 0) {
      updateField('frequency_duration', `${dur} weeks`);
    }
  };

  // ── Treatment Plan chip toggle ──

  const toggleTreatmentChip = (chip: string) => {
    isDirty.current = true;
    setContent((prev) => {
      if (!prev) return prev;
      const current = prev.treatment_plan.trim();
      // Parse existing chips (semicolon-separated, trimmed)
      const existing = current ? current.split(';').map(s => s.trim()).filter(Boolean) : [];
      const alreadyPresent = existing.some(e => e.toLowerCase() === chip.toLowerCase());
      let updated: string[];
      if (alreadyPresent) {
        // Remove the chip
        updated = existing.filter(e => e.toLowerCase() !== chip.toLowerCase());
      } else {
        // Add the chip
        updated = [...existing, chip];
      }
      return { ...prev, treatment_plan: updated.join('; ') };
    });
  };

  // Wrapper to mark dirty when goal entries change inline
  const updateGoalEntries = useCallback((updater: React.SetStateAction<EvalGoalEntry[]>) => {
    isDirty.current = true;
    setGoalEntries(updater);
  }, []);

  /** Quick recert edits (status / due date) straight from the collapsed card.
   *  Deliberately skips the text re-compose in updateGoalField — a prior goal's
   *  wording must not change because its date or status did. */
  const quickEditGoal = useCallback((idx: number, change: { recert_status?: RecertGoalStatus; target_date?: string }) => {
    updateGoalEntries(prev => prev.map((g, i) => (i === idx ? { ...g, ...change } : g)));
  }, [updateGoalEntries]);

  /** Set every carried-over goal still being carried to the end of the new cert period. */
  const dueAllAtPeriodEnd = useCallback(() => {
    if (!nextRecertDate) return;
    updateGoalEntries(prev => prev.map(g =>
      g.is_carried_over && !isClosedOnRecert(g) ? { ...g, target_date: nextRecertDate } : g
    ));
  }, [updateGoalEntries, nextRecertDate]);

  /** When the recert's date changes, due dates still sitting on the old period end move with it.
   *  A date the clinician set by hand is left where it is. */
  const followEvalDate = useCallback((newDate: string) => {
    // Typing a date by hand passes through blanks and half-typed years (0002-11-06):
    // ignore those, and measure the move from the last real date the goals were lined up with.
    if (evalType !== 'reassessment' || !isRealDate(newDate)) return;
    const anchor = dueAnchorDate.current;
    dueAnchorDate.current = newDate;
    if (!isRealDate(anchor)) return;
    const from = addDays(anchor, recertDays);
    const to = addDays(newDate, recertDays);
    if (from === to) return;
    setGoalEntries(prev => prev.map(g =>
      g.is_carried_over && !isClosedOnRecert(g) && g.target_date === from ? { ...g, target_date: to } : g
    ));
  }, [evalType, recertDays]);

  /** Change the document's date (the date field, the recert date guide, the gap question). */
  const changeEvalDate = (newDate: string) => {
    isDirty.current = true;
    followEvalDate(newDate);
    setEvalDate(newDate);
  };

  /** Move the due date of every carried-over goal of one type that is still being carried. */
  const moveCarriedDueDates = useCallback((goalType: GoalType, date: string) => {
    if (!date) return;
    updateGoalEntries(prev => prev.map(g =>
      g.is_carried_over && !isClosedOnRecert(g) && (g.goal_type === 'LTG' ? 'LTG' : 'STG') === goalType
        ? { ...g, target_date: date }
        : g
    ));
  }, [updateGoalEntries]);

  /** Auto-compose goal text from structured fields (pattern-based or custom) */
  const composeGoalText = useCallback((entry: EvalGoalEntry): string => {
    const cgp = customGoalPatternsRef.current;
    const po = patternOverridesRef.current;
    let pattern = entry.pattern_id ? (getPatternById(entry.pattern_id) || cgp.find(p => p.id === entry.pattern_id)) : undefined;
    if (pattern && po.length > 0) pattern = applyOverrides(pattern, po);
    if (pattern && pattern.id !== 'custom_freeform') {
      return sharedComposeGoalText({
        pattern,
        discipline: disciplineRef.current,
        components: entry.components || {},
        measurement_type: entry.measurement_type || 'percentage',
        baseline_value: entry.baseline_value || `${entry.baseline ?? 0}`,
        target_value: entry.target_value || `${entry.target ?? 80}`,
        instrument: entry.instrument || '',
        // target_date intentionally omitted — date chip is sufficient, no need in goal narrative
      });
    }
    // Custom/legacy: return existing text as-is (user writes it manually)
    return entry.goal_text || '';
  }, []);

  /** Update a goal entry field and auto-compose text if appropriate */
  const updateGoalField = useCallback((idx: number, field: Partial<EvalGoalEntry>) => {
    updateGoalEntries(prev =>
      prev.map((g, i) => {
        if (i !== idx) return g;
        const updated = { ...g, ...field };
        // If category changed without explicit measurement_type override, auto-update
        if (field.category && field.category !== g.category && !field.measurement_type) {
          const newMt = CATEGORY_DEFAULT_MEASUREMENT[field.category] || 'percentage';
          if (newMt !== g.measurement_type) {
            updated.measurement_type = newMt as MeasurementType;
            updated.baseline_value = '';
            updated.target_value = '';
            updated.baseline = 0;
            updated.target = 0;
            updated.instrument = newMt === 'standardized_score'
              ? (DEFAULT_INSTRUMENTS[field.category] || '') : '';
          }
        }
        // Manual-text override handling:
        // - A direct goal_text edit (or goal_text_manual:true) pins the entry to manual text — no re-compose.
        // - goal_text_manual:false means the user switched back to the pattern — re-compose now.
        // - Otherwise, only auto-compose when the text is NOT manually overridden.
        const editedText = field.goal_text !== undefined;
        if (field.goal_text_manual === false) {
          updated.goal_text_manual = false;
          updated.goal_text = composeGoalText(updated);
        } else if (editedText || field.goal_text_manual === true) {
          updated.goal_text_manual = true; // keep the user's text as typed
        } else if (!updated.goal_text_manual) {
          if (updated.pattern_id && updated.pattern_id !== 'custom_freeform') {
            updated.goal_text = composeGoalText(updated);
          } else if (!g.goal_text.trim() || isAutoComposedGoalText(g.goal_text)) {
            // Legacy: only recompose if it was auto-composed before
            updated.goal_text = composeGoalText(updated);
          }
        }
        return updated;
      })
    );
  }, [composeGoalText, updateGoalEntries]);

  // Stable goal card handler callbacks (avoid re-creating on every render)
  const handleGoalCollapse = useCallback(() => setExpandedGoalIdx(null), []);
  const handleGoalExpand = useCallback((idx: number) => setExpandedGoalIdx(idx), []);

  const contentRef = useRef(content);
  contentRef.current = content;

  const handleGoalComponentChange = useCallback((idx: number, key: string, value: any) => {
    // Use functional updater to read current components and merge, then recompose text
    setGoalEntries(prev => {
      const entry = prev[idx];
      if (!entry) return prev;
      const updatedComps = { ...(entry.components || {}), [key]: value };
      const updated = { ...entry, components: updatedComps };
      // Recompose goal text so the narrative reflects the new component choice —
      // unless the user has hand-edited the text (manual override wins).
      if (!updated.goal_text_manual && updated.pattern_id && updated.pattern_id !== 'custom_freeform') {
        updated.goal_text = composeGoalText(updated);
      }
      return prev.map((g, i) => i !== idx ? g : updated);
    });
    isDirty.current = true;
  }, [composeGoalText]);

  const handleGoalDelete = useCallback(async (idx: number) => {
    const c = contentRef.current;
    const goalId = (c?.created_goal_ids || [])[idx];
    if (goalId) {
      try { await window.api.goals.delete(goalId); } catch (err) { console.error('Failed to delete linked goal:', err); }
    }
    setContent(prev => {
      if (!prev) return prev;
      const ids = [...(prev.created_goal_ids || [])];
      ids.splice(idx, 1);
      return { ...prev, created_goal_ids: ids };
    });
    updateGoalEntries(prev => prev.filter((_, i) => i !== idx));
    setExpandedGoalIdx(null);
  }, [updateGoalEntries]);

  const handleGoalPatternSelect = useCallback((idx: number, pattern: GoalPattern) => {
    const defaultComponents: Record<string, any> = {};
    for (const comp of pattern.components) {
      if (comp.defaultValue !== undefined) {
        defaultComponents[comp.key] = comp.defaultValue;
      }
    }
    const mt = pattern.measurement_type || 'percentage';
    const inst = pattern.instrument || (mt === 'standardized_score' ? (DEFAULT_INSTRUMENTS[pattern.category] || '') : '');
    updateGoalField(idx, {
      pattern_id: pattern.id,
      components: defaultComponents,
      category: pattern.category,
      measurement_type: mt as MeasurementType,
      instrument: inst,
      goal_text_manual: false, // picking a pattern resets to a freshly composed goal
    });
  }, [updateGoalField]);

  const handleGoalPatternClear = useCallback((idx: number) => {
    updateGoalField(idx, { pattern_id: undefined, components: undefined });
  }, [updateGoalField]);

  const handleGoalCustomPattern = useCallback((idx: number) => {
    updateGoalField(idx, { pattern_id: 'custom_freeform', components: undefined });
  }, [updateGoalField]);

  // ── Generate Goals from Treatment Plan ──

  const generateGoalsFromPlan = useCallback(() => {
    if (!content) return;
    const disc = disciplineRef.current;
    const categories = getGoalCategoriesFromPlan(disc, content.treatment_plan);
    if (categories.length === 0) return;

    // Filter out categories that already have a goal entry
    const existingCats = new Set(goalEntries.map(g => g.category));
    const newCats = categories.filter(cat => !existingCats.has(cat));
    if (newCats.length === 0) {
      setToast('All goal categories from your treatment plan are already covered');
      return;
    }

    const cgp = customGoalPatternsRef.current;
    const po = patternOverridesRef.current;

    const newEntries: EvalGoalEntry[] = newCats.map(cat => {
      // Find the first matching pattern for this category
      let patterns = getPatternsForCategory(disc, cat);
      // Also check custom patterns
      const customMatches = cgp.filter(p => p.discipline === disc && p.category === cat);
      const allPatterns = [...patterns, ...customMatches];

      let patternId = '';
      let defaultComponents: Record<string, any> = {};
      const mt = (CATEGORY_DEFAULT_MEASUREMENT[cat] || 'percentage') as MeasurementType;
      const inst = mt === 'standardized_score' ? (DEFAULT_INSTRUMENTS[cat] || '') : '';

      if (allPatterns.length > 0) {
        let pattern = allPatterns[0];
        if (po.length > 0) pattern = applyOverrides(pattern, po);
        patternId = pattern.id;
        for (const comp of pattern.components) {
          if (comp.defaultValue !== undefined) {
            defaultComponents[comp.key] = comp.defaultValue;
          }
        }
      }

      return {
        goal_text: '',
        goal_type: 'STG' as GoalType,
        category: cat,
        target_date: '',
        measurement_type: mt,
        baseline: 0,
        target: 0,
        baseline_value: '',
        target_value: '',
        instrument: inst,
        pattern_id: patternId,
        components: Object.keys(defaultComponents).length > 0 ? defaultComponents : undefined,
      };
    });

    isDirty.current = true;
    const startIdx = goalEntries.length;
    setGoalEntries(prev => [...prev, ...newEntries]);
    setExpandedGoalIdx(startIdx); // Expand the first new goal
    setToast(`Added ${newEntries.length} goal${newEntries.length > 1 ? 's' : ''} from treatment plan`);
  }, [content, goalEntries, patternOverridesRef]);

  // ── Session Note SOAP helpers ──

  const snInsertAtCursor = useCallback((
    textareaRef: React.RefObject<HTMLTextAreaElement | null>,
    field: keyof SessionNoteData,
    phrase: string,
  ) => {
    const textarea = textareaRef.current;
    if (!textarea) {
      setSessionNote(prev => ({ ...prev, [field]: prev[field as keyof SessionNoteData] ? prev[field as keyof SessionNoteData] + ' ' + phrase : phrase }));
      return;
    }
    const currentValue = textarea.value;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const before = currentValue.slice(0, start);
    const after = currentValue.slice(end);
    const needsSpace = before.length > 0 && !before.endsWith(' ') && !before.endsWith('\n');
    const newValue = before + (needsSpace ? ' ' : '') + phrase + after;
    setSessionNote(prev => ({ ...prev, [field]: newValue }));
    setTimeout(() => {
      const pos = start + (needsSpace ? 1 : 0) + phrase.length;
      textarea.focus();
      textarea.setSelectionRange(pos, pos);
    }, 0);
  }, []);

  const snInsertS = useCallback((phrase: string) => snInsertAtCursor(snSubjectiveRef, 'subjective', phrase), [snInsertAtCursor]);
  const snInsertO = useCallback((phrase: string) => snInsertAtCursor(snObjectiveRef, 'objective', phrase), [snInsertAtCursor]);
  const snInsertA = useCallback((phrase: string) => snInsertAtCursor(snAssessmentRef, 'assessment', phrase), [snInsertAtCursor]);
  const snInsertP = useCallback((phrase: string) => snInsertAtCursor(snPlanRef, 'plan', phrase), [snInsertAtCursor]);

  const getSnInsertHandler = (section: SOAPSection) => {
    switch (section) {
      case 'S': return snInsertS;
      case 'O': return snInsertO;
      case 'A': return snInsertA;
      case 'P': return snInsertP;
    }
  };

  const getSnBtnRef = (section: SOAPSection) => {
    switch (section) {
      case 'S': return snSubjectiveBtnRef;
      case 'O': return snObjectiveBtnRef;
      case 'A': return snAssessmentBtnRef;
      case 'P': return snPlanBtnRef;
    }
  };

  const getSnTextareaRef = (section: SOAPSection) => {
    switch (section) {
      case 'S': return snSubjectiveRef;
      case 'O': return snObjectiveRef;
      case 'A': return snAssessmentRef;
      case 'P': return snPlanRef;
    }
  };

  // ── Save ──

  /** Pre-sign validation for evaluations — returns structured ValidationIssue[] for Fix-It dialog */
  const runSignValidation = (): ValidationIssue[] => {
    const issues: ValidationIssue[] = [];

    if (!content) {
      issues.push({ id: 'eval_empty', message: 'Evaluation content is empty', severity: 'error', fixable: false, fieldType: 'none', target: 'document', guidance: 'Go back and fill in the evaluation form.' });
      return issues;
    }

    // ── Non-fixable goal issues ──

    if (goalEntries.length === 0 && !content.goals?.trim()) {
      issues.push({ id: 'eval_no_goals', message: 'At least one goal is required before signing', severity: 'error', fixable: false, fieldType: 'none', target: 'document', guidance: 'Add goals in the Goals section.', scrollTarget: 'goals' });
    }

    if (goalEntries.length > 0) {
      const hasLTG = goalEntries.some(g => g.goal_type === 'LTG' && g.goal_text.trim());
      if (!hasLTG) {
        issues.push({ id: 'eval_no_ltg', message: 'At least one Long-Term Goal (LTG) required', severity: 'error', fixable: false, fieldType: 'none', target: 'document', guidance: 'Change at least one goal to LTG type.', scrollTarget: 'goals' });
      }
    }

    // Keyed by the goal's place in the list: a new goal has no record id yet.
    const goalsWithoutDates = goalEntries
      .map((g, i) => ({ g, i }))
      .filter(({ g }) => g.goal_text.trim() && !g.target_date && !isClosedOnRecert(g));
    if (goalsWithoutDates.length > 0) {
      issues.push({
        id: 'eval_goal_no_date',
        message: goalsWithoutDates.length === 1 ? 'Target date for 1 goal' : `Target dates for ${goalsWithoutDates.length} goals`,
        severity: 'error', fixable: true,
        fieldType: 'goal_dates', target: 'document', currentValue: isRealDate(evalDate) ? evalDate : '',
        goalContext: goalsWithoutDates.map(({ g, i }) => ({
          goalId: i, goalText: g.goal_text, goalType: g.goal_type === 'LTG' ? 'LTG' as const : 'STG' as const,
        })),
      });
    }

    const hasUnfilledBlanks = goalEntries.some(g => g.goal_text.includes('___'));
    if (hasUnfilledBlanks) {
      issues.push({ id: 'eval_goal_blanks', message: 'Goals have unfilled template blanks (___)', severity: 'error', fixable: false, fieldType: 'none', target: 'document', guidance: 'Complete all ___ placeholders in your goals.', scrollTarget: 'goals' });
    }

    // ── Fixable document fields ──

    if (!content.rehabilitation_potential?.trim()) {
      issues.push({
        id: 'eval_rehab_potential', message: 'Rehabilitation Potential is empty', severity: 'error', fixable: true,
        fieldType: 'textarea', target: 'document', currentValue: '',
      });
    }

    if (!content.prior_level_of_function?.trim()) {
      issues.push({
        id: 'eval_prior_lof', message: `${evalType === 'reassessment' ? 'Current' : 'Prior'} Level of Function is empty`, severity: 'error', fixable: true,
        fieldType: 'textarea', target: 'document', currentValue: '',
        hint: evalType === 'reassessment'
          ? "Describe the patient's functional status at the time of this reassessment."
          : "Describe the patient's functional status before the onset of the current condition.",
      });
    }

    if (!content.clinical_impression?.trim()) {
      issues.push({
        id: 'eval_clinical_impression', message: 'Clinical Impression is required', severity: 'error', fixable: true,
        fieldType: 'textarea', target: 'document', currentValue: '',
        hint: 'Summarize the clinical presentation and your professional assessment.',
      });
    }

    if (!content.treatment_plan?.trim()) {
      issues.push({
        id: 'eval_treatment_plan', message: 'Treatment Plan is required', severity: 'error', fixable: true,
        fieldType: 'textarea', target: 'document', currentValue: '',
        hint: 'Tap above to add, or type the planned interventions.',
        chipOptions: (TREATMENT_PLAN_CHIPS[(client?.discipline || 'PT') as Discipline] || []).map(c => ({ label: c, value: c })),
      });
    }

    if (!content.frequency_duration?.trim()) {
      issues.push({
        id: 'eval_freq_duration', message: 'Frequency & Duration is required', severity: 'error', fixable: true,
        fieldType: 'freq_duration', target: 'document', currentValue: '',
      });
    }

    // ── Client-level fixes ──

    if (!client?.primary_dx_code) {
      issues.push({
        id: 'client_dx', message: 'Primary diagnosis missing', severity: 'error', fixable: true,
        fieldType: 'icd10_search', target: 'client', options: starterDxOptions(client?.discipline),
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

    // ── Non-blocking warnings ──

    if (!content.medical_history?.trim()) {
      issues.push({
        id: 'eval_medical_history', message: 'Medical History is empty', severity: 'warning', fixable: true,
        fieldType: 'textarea', target: 'document', currentValue: '',
        hint: 'Enter relevant medical history, surgeries, or medications.',
      });
    }

    if (!client?.gender) {
      issues.push({
        id: 'client_gender', message: 'Client gender is missing', severity: 'warning', fixable: true,
        fieldType: 'select_gender', target: 'client', currentValue: '',
        options: [{ value: 'M', label: 'Male' }, { value: 'F', label: 'Female' }, { value: 'U', label: 'Unknown' }],
      });
    }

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

    // ── Future date prevention ──
    if (evalDate) {
      const evalDateObj = new Date(evalDate + 'T00:00:00');
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (evalDateObj > today) {
        issues.push({
          id: 'eval_future_date', message: 'Evaluation date cannot be in the future', severity: 'error', fixable: true,
          fieldType: 'date', target: 'document', currentValue: evalDate,
        });
      }
    }

    // ── Backdated note warning ──
    if (evalDate) {
      const evalDateObj = new Date(evalDate + 'T00:00:00');
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const diffDays = Math.floor((today.getTime() - evalDateObj.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays > 7) {
        issues.push({
          id: 'eval_backdated', message: `Evaluation date is ${diffDays} days ago`, severity: 'warning', fixable: false,
          fieldType: 'none', target: 'document',
          guidance: 'Medicare requires timely documentation. If this is intentional, proceed.',
        });
      }
    }

    // ── 8-Minute Rule validation on session note (PT, OT, ST only) ──
    if (sessionNote.time_in && sessionNote.time_out && client?.discipline && eightMinRuleApplies(client.discipline)) {
      const totalMin = calculateTreatmentMinutes(sessionNote.time_in, sessionNote.time_out);
      if (totalMin > 0) {
        const result = validateEightMinuteRule(sessionNote.cpt_codes, totalMin);
        if (!result.valid) {
          issues.push({
            id: 'eight_min_rule_overbill',
            message: result.message || 'Session note: billed units exceed 8-minute rule maximum',
            severity: 'error',
            fixable: false,
            fieldType: 'none',
            target: 'document',
            guidance: 'Adjust your CPT code units or session time to comply with Medicare\'s 8-minute rule.',
          });
        } else if (result.underbilling) {
          issues.push({
            id: 'eight_min_rule_underbill',
            message: result.message || 'Session note: you may be underbilling for documented time',
            severity: 'warning',
            fixable: false,
            fieldType: 'none',
            target: 'document',
            guidance: 'Review your units — you may be leaving reimbursement on the table.',
          });
        }
      }
    }

    // ── 2027 speech-language codes on session note — warnings only, never blocking ──
    {
      const slpDos = sessionNote.date_of_service || evalDate;
      const slpMinutes = sessionNote.time_in && sessionNote.time_out
        ? calculateTreatmentMinutes(sessionNote.time_in, sessionNote.time_out) : 0;
      checkSlp2027Units(sessionNote.cpt_codes, slpMinutes, { dateOfService: slpDos, clientDob: client?.dob }).forEach((w, i) => {
        issues.push({
          id: `${w.id}_${i}`, message: `Session note: ${w.message}`, severity: 'warning', fixable: false,
          fieldType: 'none', target: 'document',
        });
      });
      const retired = retiredSlpCodeNoticeForLines(sessionNote.cpt_codes, slpDos);
      if (retired) {
        issues.push({
          id: 'slp_92507_retired', message: `Session note: ${retired.message}`, severity: 'warning', fixable: false,
          fieldType: 'none', target: 'document', guidance: retired.guidance,
        });
      }
    }

    // ── Discipline / CPT mismatch on session note ──
    if (client?.discipline && sessionNote.cpt_codes.some(l => l.code?.trim())) {
      const codes = sessionNote.cpt_codes.map(l => l.code).filter(c => c?.trim());
      const mismatches = checkDisciplineCptMismatch(codes, client.discipline);
      if (mismatches.length > 0) {
        issues.push({
          id: 'cpt_discipline_mismatch',
          message: formatMismatchWarning(mismatches),
          severity: 'warning',
          fixable: false,
          fieldType: 'none',
          target: 'document',
          guidance: 'Using CPT codes outside your discipline scope may result in claim denials.',
        });
      }
    }

    // ── Modifier 59 documentation warning on session note ──
    if (snModifiers.includes('59')) {
      issues.push({
        id: 'modifier_59_warning',
        message: 'Modifier 59 (Distinct Procedural Service) requires supporting documentation',
        severity: 'warning',
        fixable: false,
        fieldType: 'none',
        target: 'document',
        guidance: 'Your note must clearly document why the services were distinct and independent. This is a common audit trigger.',
      });
    }

    // ── NPI warning ──
    if (!practiceInfo?.npi?.trim()) {
      issues.push({
        id: 'provider_npi', message: 'Practice NPI is not set', severity: 'warning', fixable: false,
        fieldType: 'none', target: 'settings',
        guidance: 'NPI is required on all Medicare documents. Update in Settings > Practice Information.',
      });
    }

    return issues;
  };

  const openSignDialog = () => {
    const issues = runSignValidation();
    setSignDialogIssues(issues);
    setSignDialogOpen(true);
  };

  const handleSignClick = () => {
    // A recert whose date leaves days with no cert on file: ask before the signature.
    if (recertDateInfo?.gap) { setGapPromptOpen(true); return; }
    openSignDialog();
  };

  /** The gap question's answer was a new date: move the date (goal due dates follow), then go on to sign. */
  const pickDateThenSign = (date: string) => {
    setGapPromptOpen(false);
    if (date === evalDate) { openSignDialog(); return; }
    signAfterDateChange.current = true;
    changeEvalDate(date);
  };
  useEffect(() => {
    if (!signAfterDateChange.current) return;
    signAfterDateChange.current = false;
    openSignDialog();
  }, [evalDate]);

  /** Put what was filled in at signing onto the form; the save that follows reads it from there. */
  const applySignFixes = (fixes: ValidationFixes) => {
    const { eval_date: fixedDate, ...docFixes } = fixes.documentFixes;
    if (Object.keys(docFixes).length > 0) {
      setContent(prev => (prev ? { ...prev, ...docFixes } : prev));
    }
    if (fixedDate && fixedDate !== evalDate) changeEvalDate(fixedDate);
    if (Object.keys(fixes.goalFixes).length > 0) {
      setGoalEntries(prev => prev.map((g, i) =>
        fixes.goalFixes[i]?.target_date ? { ...g, target_date: fixes.goalFixes[i].target_date } : g
      ));
    }
    setSignDialogOpen(false);
  };

  // The timer lets the form take the new values first; the ref then saves with them.
  const handleSignWithFixes = (fixes: ValidationFixes) => {
    applySignFixes(fixes);
    setTimeout(() => handleSaveRef.current(true), 50);
  };

  /** Keep what was filled in WITHOUT signing — stay on the page to keep editing */
  const handleSaveFixesOnly = (fixes: ValidationFixes) => {
    applySignFixes(fixes);
    setTimeout(() => handleSaveRef.current(false, true), 50);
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

  // ── Eval → Client physician sync ──
  const syncPhysicianToClient = useCallback(async (physician: Physician) => {
    if (!client) return;
    // Already the same physician on client?
    if (client.referring_physician_id === physician.id) return;

    const currentMD = client.referring_physician?.trim();
    if (currentMD && currentMD !== physician.name) {
      const ok = window.confirm(
        `The client chart currently has "${currentMD}" as the referring physician.\n\nUpdate it to "${physician.name}"?`
      );
      if (!ok) return;
    }

    try {
      // Fetch full client record, merge physician fields, then save
      const fullClient = await window.api.clients.get(client.id);
      await window.api.clients.update(client.id, {
        ...fullClient,
        referring_physician: physician.name,
        referring_physician_id: physician.id,
        referring_npi: physician.npi || '',
        referring_fax: physician.fax_number || '',
      });
      const updated = await window.api.clients.get(client.id);
      setClient(updated);
      setToast(`Client chart updated — referring physician set to ${physician.name}`);
    } catch (err) {
      console.error('Failed to sync physician to client:', err);
    }
  }, [client]);

  const clearPhysicianFromClient = useCallback(async () => {
    if (!client) return;
    try {
      const fullClient = await window.api.clients.get(client.id);
      await window.api.clients.update(client.id, {
        ...fullClient,
        referring_physician: '',
        referring_physician_id: null,
        referring_npi: '',
        referring_fax: '',
      });
      const updated = await window.api.clients.get(client.id);
      setClient(updated);
      setToast('Referring physician cleared from client chart');
    } catch (err) {
      console.error('Failed to clear physician from client:', err);
    }
  }, [client]);

  const handleSave = async (sign: boolean, stayOnPage?: boolean) => {
    if (!clientId || !client || !content) return;
    // Amending: the only save is the signed amendment (fixes from the sign dialog stay on screen).
    if (amending && !sign) { setToast('Fixes applied — sign the amendment to save them'); return; }
    const amendingNow = amending && sign && savedEvalId != null;
    const goalIdsBefore = new Set<number>((content.created_goal_ids || []).filter(Boolean));

    // Cancel any pending auto-save to prevent it from overwriting signed_at
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    try {
      setSaving(true);
      const cid = parseInt(clientId, 10);

      // Sync Goal records: update existing linked goals, create new ones
      let createdGoalIds: number[] = [...(content.created_goal_ids || [])];

      // Delete any orphaned goals (IDs beyond current goalEntries length)
      if (createdGoalIds.length > goalEntries.length) {
        const orphanedIds = createdGoalIds.slice(goalEntries.length);
        for (const oid of orphanedIds) {
          if (oid) {
            try { await window.api.goals.delete(oid); } catch (err) { console.error('Failed to delete orphaned goal:', err); }
          }
        }
        createdGoalIds = createdGoalIds.slice(0, goalEntries.length);
      }

      for (let i = 0; i < goalEntries.length; i++) {
        const entry = goalEntries[i];
        if (!entry.goal_text.trim()) continue; // skip empty entries but keep index alignment
        const existingId = i < createdGoalIds.length ? createdGoalIds[i] : null;
        if (existingId) {
          // Update existing goal in the goals table
          try {
            await window.api.goals.update(existingId, {
              goal_text: entry.goal_text,
              goal_type: entry.goal_type,
              category: entry.category,
              target_date: entry.target_date,
              ...goalRecordStatus(entry, evalDate),
            });
          } catch (err) {
            console.error('Failed to update linked goal:', err);
          }
        } else {
          // Create new goal
          const goal = await window.api.goals.create({
            client_id: cid,
            goal_text: entry.goal_text,
            goal_type: entry.goal_type,
            category: entry.category,
            target_date: entry.target_date,
            baseline: entry.baseline || 0,
            target: entry.target || 0,
            measurement_type: entry.measurement_type || 'percentage',
            baseline_value: entry.baseline_value || '',
            target_value: entry.target_value || '',
            instrument: entry.instrument || '',
            status: 'active',
          });
          // Ensure createdGoalIds array is long enough
          while (createdGoalIds.length <= i) createdGoalIds.push(0);
          createdGoalIds[i] = goal.id;
        }
      }

      // Store goal_entries, created_goal_ids, and session_note in content
      const contentToSave = {
        ...content,
        goal_entries: goalEntries,
        created_goal_ids: createdGoalIds,
        session_note: { ...sessionNote, cpt_modifiers: snModifiers },
      };

      const evalData: any = {
        client_id: cid,
        eval_date: evalDate,
        discipline: client.discipline,
        content: JSON.stringify(contentToSave),
        signature_image: sign ? signatureImage : '',
        signature_typed: sign ? signatureTyped : '',
        signed_at: sign ? new Date().toISOString() : null,
        eval_type: evalType,
      };

      let finalEvalId = savedEvalId;
      if (amendingNow && savedEvalId) {
        // Signed again: the backend keeps the earlier version and the reason with the document.
        const amended: any = await window.api.evaluations.amend(savedEvalId, evalData, amendReason || '');
        try {
          const kept = JSON.parse(amended?.content || '{}');
          setContent(prev => (prev ? { ...prev, amendments: kept.amendments, date_corrections: kept.date_corrections } : prev));
        } catch { /* the form keeps what it shows */ }
      } else if (savedEvalId) {
        await window.api.evaluations.update(savedEvalId, evalData);
      } else {
        const created = await window.api.evaluations.create(evalData);
        if (created?.id) {
          setSavedEvalId(created.id);
          finalEvalId = created.id;
          // Link eval back to appointment (marks appointment completed)
          if (appointmentId) {
            try { await window.api.appointments.linkEval(appointmentId, created.id); } catch {}
          }
        }
      }

      // Tag goals as established by this signed eval
      if (sign && finalEvalId) {
        for (let i = 0; i < createdGoalIds.length; i++) {
          const gid = createdGoalIds[i];
          if (!gid) continue;
          try { await window.api.goals.tagSource(gid, finalEvalId, 'eval'); } catch (_) { /* ignore */ }

          // Write baseline as first progress history entry
          const entry = goalEntries[i];
          if (entry && isClosedOnRecert(entry)) continue;
          if (amendingNow && goalIdsBefore.has(gid)) continue; // already has its baseline from the first signature
          if (entry && (entry.baseline_value || entry.baseline)) {
            try {
              await window.api.goals.addProgressEntry({
                goal_id: gid,
                client_id: cid,
                recorded_date: evalDate || new Date().toISOString().split('T')[0],
                measurement_type: entry.measurement_type || 'percentage',
                value: entry.baseline_value || `${entry.baseline || 0}`,
                numeric_value: entry.baseline || 0,
                instrument: entry.instrument || '',
                source_type: 'eval',
                source_document_id: finalEvalId,
              });
            } catch (_) { /* ignore */ }
          }
        }
      }

      // Auto-create a billable note if session_note has SOAP content
      // The notes:create handler will increment the compliance visit counter.
      // If no note is created, we explicitly increment below.
      let autoNoteCreated = false;
      if (sign && soapOn && !amendingNow && (sessionNote.subjective?.trim() || sessionNote.objective?.trim() || sessionNote.assessment?.trim() || sessionNote.plan?.trim())) {
        try {
          const filteredCptLines = sessionNote.cpt_codes.filter(l => l.code.trim());
          // Price the visit from the fee schedule, the way the visit note page does.
          let evalVisitCharge = 0;
          try {
            evalVisitCharge = visitFeeTotal(filteredCptLines, await window.api.feeSchedule.list());
          } catch { /* the fee schedule is optional */ }
          await window.api.notes.create({
            client_id: cid,
            date_of_service: sessionNote.date_of_service || evalDate,
            time_in: sessionNote.time_in || '',
            time_out: sessionNote.time_out || '',
            units: filteredCptLines.reduce((sum, l) => sum + (l.units || 0), 0) || 1,
            cpt_code: filteredCptLines[0]?.code || '',
            cpt_codes: JSON.stringify(filteredCptLines),
            cpt_modifiers: JSON.stringify(snModifiers),
            charge_amount: evalVisitCharge,
            place_of_service: (sessionNote.place_of_service || '11') as PlaceOfService,
            subjective: sessionNote.subjective || '',
            objective: sessionNote.objective || '',
            assessment: sessionNote.assessment || '',
            plan: sessionNote.plan || '',
            goals_addressed: JSON.stringify(createdGoalIds.filter(Boolean)),
            signature_image: signatureImage,
            signature_typed: signatureTyped,
            signed_at: new Date().toISOString(),
            note_type: 'soap',
            patient_name: client ? `${client.first_name} ${client.last_name}`.trim() : '',
          });
          autoNoteCreated = true;
        } catch (err) {
          console.error('Failed to auto-create session note from eval:', err);
        }
      }

      // If signed but no session note was auto-created, the eval itself is still
      // a billable visit — explicitly increment the compliance counter.
      if (sign && !autoNoteCreated && !amendingNow) {
        try {
          await window.api.compliance.incrementVisit(cid);
        } catch { /* compliance tracking may not exist */ }
      }

      // Mark form clean to prevent blocker/autosave from overwriting signed_at
      isDirty.current = false;
      if (sign) {
        setExistingSignedAt(new Date().toISOString());
        setAmendReason(null);
      }
      if (stayOnPage) {
        setToast('Saved — keep editing, or sign when ready');
      } else if (sign && savedEvalId && client?.referring_fax?.trim()) {
        setToast(amendingNow ? 'Amendment signed and saved' : 'Evaluation signed and saved');
        setShowFaxPrompt(true);
      } else {
        setToast(amendingNow ? 'Amendment signed and saved' : sign ? 'Evaluation signed and saved' : 'Draft saved');
        setTimeout(() => leave(sign ? signedLanding() : undefined), 500);
      }
    } catch (err: any) {
      console.error('Failed to save evaluation:', err);
      setToast(amending
        ? String(err?.message || 'The amendment could not be saved.').replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
        : 'Failed to save evaluation. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;

  const handleDelete = async () => {
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      setTimeout(() => setConfirmingDelete(false), 3000);
      return;
    }
    const idToDelete = savedEvalId || (evalId ? parseInt(evalId, 10) : null);
    if (!idToDelete) return;
    try {
      await window.api.evaluations.delete(idToDelete);
      setToast('Evaluation deleted');
      setTimeout(() => leave(), 500);
    } catch (err) {
      console.error('Failed to delete evaluation:', err);
      setToast('Failed to delete evaluation.');
    }
  };

  // ── Render ──

  const discipline = (client?.discipline || 'PT') as Discipline;
  const objectiveFields = useMemo(() => getObjectiveFields(discipline), [discipline]);

  if (loading || !content) {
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

  return (
    <div className="overflow-y-auto h-full p-6" ref={scrollContainerRef}>
      {/* Toast */}
      {toast && (
        <div className="fixed top-4 right-4 z-50 flex items-center gap-2 bg-emerald-600 text-white px-4 py-3 rounded-lg shadow-lg">
          <CheckCircle className="w-4 h-4" />
          <span className="text-sm font-medium">{toast}</span>
        </div>
      )}

      {/* Sticky Outline Nav */}
      <EvalOutlineNav
        sections={evalSections}
        activeSectionId={activeSectionId}
        onSectionClick={scrollToSection}
        allExpanded={allExpanded}
        onToggleAll={() => allExpanded ? collapseAll() : expandAll()}
      />

      <div className="max-w-4xl mx-auto mr-48">
        {/* Header */}
        <div className="flex items-center justify-between mb-6 bg-violet-50/60 -mx-6 -mt-6 px-6 pt-6 pb-4 rounded-t-lg border-b-2 border-violet-200">
          <div className="flex items-center gap-3">
            <button
              className="btn-ghost p-2"
              onClick={async () => {
                if (!existingSignedAt && isDirty.current) {
                  await performAutoSave();
                }
                leave();
              }}
              title={embed ? 'Close' : returnTo ? 'Back to Billing' : 'Back to client'}
            >
              {embed ? <X className="w-5 h-5" /> : <ArrowLeft className="w-5 h-5" />}
            </button>
            <div>
              <h1 className="page-title flex items-center gap-2">
                <ClipboardList className="w-6 h-6" style={{ color: sectionColor.color }} />
                {isEditing ? 'Edit Evaluation' : evalType === 'reassessment' ? 'Reassessment / Updated Plan of Care' : 'New Evaluation'}
                {evalType === 'reassessment' && (
                  <span className="ml-2 px-2 py-0.5 rounded text-xs font-bold bg-blue-100 text-blue-700">
                    UPDATE
                  </span>
                )}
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
                {content?.frequency_duration?.trim() && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 font-medium">{content.frequency_duration}</span>
                )}
                {content?.treatment_plan?.trim() && (
                  <span className="text-[10px] text-[var(--color-text-tertiary)] truncate max-w-xs" title={content.treatment_plan}>
                    Tx: {content.treatment_plan.length > 50 ? content.treatment_plan.slice(0, 50) + '…' : content.treatment_plan}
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
            <span className={`badge badge-${discipline.toLowerCase()}`}>
              {DISCIPLINE_LABELS[discipline]}
            </span>
          </div>
        </div>

        {/* Collapse All / Expand All */}
        <div className="flex justify-end mb-3">
          <button
            type="button"
            className="btn-ghost btn-sm gap-1 text-xs"
            onClick={() => allExpanded ? collapseAll() : expandAll()}
          >
            {allExpanded ? (
              <><ChevronRight className="w-3.5 h-3.5" /> Collapse All</>
            ) : (
              <><ChevronDown className="w-3.5 h-3.5" /> Expand All</>
            )}
          </button>
        </div>

        {/* Eval Date */}
        <EvalSectionWrapper
          id="evalDate"
          title="Evaluation Date"
          icon={<CalendarDays className="w-5 h-5" />}
          status={getSectionStatus('evalDate')}
          isExpanded={expandedSections['evalDate'] ?? true}
          onToggle={() => toggleSection('evalDate')}
          sectionRef={(el) => { sectionRefs.current['evalDate'] = el; }} isActive={activeSectionId === 'evalDate'}
        >
          <div className="max-w-xs">
            <input
              type="date"
              className="input"
              value={evalDate}
              onChange={(e) => changeEvalDate(e.target.value)}
              disabled={locked}
            />
          </div>
          {/* Signed: locked. Only the date can be corrected, with a reason. */}
          {existingSignedAt && signedEvalId != null && (
            <div className="mt-3 max-w-xl text-xs space-y-1.5" data-signed-date>
              {amending ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-800" data-amending>
                  <div className="font-semibold">You are amending this signed {evalType === 'reassessment' ? 'recert' : 'evaluation'}.</div>
                  <div>Nothing is saved until you click “Sign amendment” at the bottom. Reason: {amendReason}</div>
                </div>
              ) : (
                <div className="flex items-center gap-2 flex-wrap text-[var(--color-text-secondary)]">
                  <span>This document is signed, so it is locked.</span>
                  <button type="button" className="btn-primary btn-sm" onClick={() => setAskAmendReason(true)}>
                    Amend
                  </button>
                  <button type="button" className="btn-secondary btn-sm" onClick={() => setCorrectingDate(true)}>
                    Correct date only
                  </button>
                </div>
              )}
              {(content?.amendments || []).length > 0 && (
                <div className="text-amber-700" data-amended-line>
                  Amended {stampDay(content!.amendments![content!.amendments!.length - 1].amended_at)}. What changed is listed at the bottom.
                </div>
              )}
              {(content?.date_corrections || []).map((c, i) => (
                <div key={i} className="text-amber-700" data-date-correction>
                  Date corrected {stampDay(c.corrected_at)}: was {longDate(c.from)}. Reason: {c.reason}
                </div>
              ))}
            </div>
          )}
          {/* Recerts: show the last cert period and what this date does to coverage */}
          <RecertDateGuide info={recertDateInfo} onPickDate={changeEvalDate} />
        </EvalSectionWrapper>

        {/* Referral Source */}
        <EvalSectionWrapper
          id="referralSource"
          title="Referral Source"
          icon={<User className="w-5 h-5" />}
          status={getSectionStatus('referralSource')}
          isExpanded={expandedSections['referralSource'] ?? true}
          onToggle={() => toggleSection('referralSource')}
          sectionRef={(el) => { sectionRefs.current['referralSource'] = el; }} isActive={activeSectionId === 'referralSource'}
        >
          {/* Amber sync banner: client chart physician differs from eval */}
          {physicianSyncBanner && (
            <div className="flex items-center gap-2 px-3 py-2 mb-2 rounded-lg bg-amber-50 border border-amber-200 text-sm">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="flex-1 text-amber-800">
                {physicianSyncBanner.cleared
                  ? <>Referring physician was <strong>removed</strong> from the client chart. Clear it from this eval too?</>
                  : <>Client chart was updated to <strong>{physicianSyncBanner.name}</strong>. Update this eval to match?</>
                }
              </span>
              <button
                type="button"
                className="px-2 py-1 text-xs rounded bg-white border border-amber-300 text-amber-700 hover:bg-amber-100"
                onClick={() => setPhysicianSyncBanner(null)}
              >
                Keep Current
              </button>
              <button
                type="button"
                className="px-2 py-1 text-xs rounded bg-amber-500 text-white hover:bg-amber-600"
                onClick={() => {
                  isDirty.current = true;
                  if (physicianSyncBanner.cleared) {
                    setContent(prev => prev ? {
                      ...prev,
                      referral_source: '',
                      referral_physician_id: null,
                      referral_physician_npi: '',
                    } : prev);
                    setToast('Referral source cleared to match client chart');
                  } else {
                    setContent(prev => prev ? {
                      ...prev,
                      referral_source: physicianSyncBanner.name,
                      referral_physician_id: physicianSyncBanner.id ?? null,
                      referral_physician_npi: physicianSyncBanner.npi || '',
                    } : prev);
                    setToast('Referral source updated to match client chart');
                  }
                  setPhysicianSyncBanner(null);
                }}
              >
                {physicianSyncBanner.cleared ? 'Clear' : 'Update'}
              </button>
            </div>
          )}

          <PhysicianCombobox
            value={content.referral_source}
            onChange={(physician, name) => {
              isDirty.current = true;
              if (physician) {
                // Selected a physician from dropdown — store metadata + sync to client
                evalPhysicianIdAtLoad.current = physician.id;
                setContent(prev => prev ? {
                  ...prev,
                  referral_source: physician.name,
                  referral_physician_id: physician.id,
                  referral_physician_npi: physician.npi || '',
                } : prev);
                setPhysicianSyncBanner(null); // Dismiss banner if present
                syncPhysicianToClient(physician);
              } else {
                // Free-text typing — update name, clear physician metadata
                setContent(prev => prev ? {
                  ...prev,
                  referral_source: name,
                  referral_physician_id: null,
                  referral_physician_npi: '',
                } : prev);
                // If field was fully cleared and there was a physician before, offer to clear client too
                if (!name.trim() && (evalPhysicianIdAtLoad.current || client?.referring_physician_id)) {
                  evalPhysicianIdAtLoad.current = null; // prevent re-prompting
                  const ok = window.confirm(
                    `Clear the referring physician from the client chart as well?`
                  );
                  if (ok) {
                    clearPhysicianFromClient();
                  }
                }
              }
            }}
            placeholder="Search physicians or type referral source..."
          />
        </EvalSectionWrapper>

        {/* Medical History */}
        <EvalSectionWrapper
          id="medicalHistory"
          title="Medical History"
          status={getSectionStatus('medicalHistory')}
          isExpanded={expandedSections['medicalHistory'] ?? true}
          onToggle={() => toggleSection('medicalHistory')}
          sectionRef={(el) => { sectionRefs.current['medicalHistory'] = el; }} isActive={activeSectionId === 'medicalHistory'}
          badge={priorFieldKeys.has('medical_history') ? (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-700">
              UPDATE
            </span>
          ) : undefined}
        >
          {lookBack('medical_history')}
          <textarea
            className="textarea"
            rows={4}
            placeholder="Pertinent medical history, surgical history, medications..."
            value={content.medical_history}
            onChange={(e) => updateField('medical_history', e.target.value)}
          />
        </EvalSectionWrapper>

        {/* Current Complaints */}
        <EvalSectionWrapper
          id="currentComplaints"
          title="Current Complaints"
          status={getSectionStatus('currentComplaints')}
          isExpanded={expandedSections['currentComplaints'] ?? true}
          onToggle={() => toggleSection('currentComplaints')}
          sectionRef={(el) => { sectionRefs.current['currentComplaints'] = el; }} isActive={activeSectionId === 'currentComplaints'}
        >
          {lookBack('current_complaints')}
          <textarea
            className="textarea"
            rows={3}
            placeholder="Chief complaint, onset, mechanism of injury, current symptoms..."
            value={content.current_complaints}
            onChange={(e) => updateField('current_complaints', e.target.value)}
          />
        </EvalSectionWrapper>

        {/* Objective Assessment - discipline-specific */}
        <EvalSectionWrapper
          id="objectiveAssessment"
          title="Objective Assessment"
          icon={<Stethoscope className="w-5 h-5" />}
          status={getSectionStatus('objectiveAssessment')}
          isExpanded={expandedSections['objectiveAssessment'] ?? true}
          onToggle={() => toggleSection('objectiveAssessment')}
          sectionRef={(el) => { sectionRefs.current['objectiveAssessment'] = el; }} isActive={activeSectionId === 'objectiveAssessment'}
          badge={<span className={`badge badge-${discipline.toLowerCase()} ml-1`}>{discipline}</span>}
        >
          <div className="space-y-3">
            {/* Checkbox row to select which fields to fill */}
            <div className="flex flex-wrap gap-2 pb-3 border-b border-gray-200">
              {objectiveFields.map((field) => {
                const isChecked = enabledObjectiveFields.has(field.key);
                const fieldValue = (content.objective_assessment as unknown as Record<string, string>)[field.key] || '';
                return (
                  <label
                    key={field.key}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors border ${
                      isChecked
                        ? 'bg-violet-50 border-violet-300 text-violet-800'
                        : 'bg-gray-50 border-gray-200 text-gray-500 hover:border-gray-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="rounded border-gray-300 text-violet-600 focus:ring-violet-500"
                      checked={isChecked}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setEnabledObjectiveFields(prev => new Set([...prev, field.key]));
                          isDirty.current = true;
                        } else if (!fieldValue.trim()) {
                          setEnabledObjectiveFields(prev => {
                            const next = new Set(prev);
                            next.delete(field.key);
                            return next;
                          });
                          isDirty.current = true;
                        }
                      }}
                    />
                    {field.label}
                  </label>
                );
              })}
            </div>

            {/* Only render checked fields */}
            {objectiveFields
              .filter((field) => enabledObjectiveFields.has(field.key))
              .map((field) => (
                <div key={field.key}>
                  <label className="label">{field.label}</label>
                  {field.fieldType === 'pain_scale' ? (
                    <PainScaleInput
                      value={(content.objective_assessment as unknown as Record<string, string>)[field.key] || ''}
                      onChange={(v) => updateObjectiveField(field.key, v)}
                    />
                  ) : (
                    <textarea
                      className="textarea"
                      rows={3}
                      placeholder={`Enter ${field.label.toLowerCase()} findings...`}
                      value={(content.objective_assessment as unknown as Record<string, string>)[field.key] || ''}
                      onChange={(e) => updateObjectiveField(field.key, e.target.value)}
                    />
                  )}
                </div>
              ))}

            {enabledObjectiveFields.size === 0 && (
              <p className="text-sm text-[var(--color-text-secondary)] italic py-2 text-center">
                Check the fields above to add objective assessment data
              </p>
            )}
          </div>
        </EvalSectionWrapper>

        {/* Prior / Current Level of Function */}
        <EvalSectionWrapper
          id="priorLevelOfFunction"
          title={evalType === 'reassessment' ? 'Current Level of Function' : 'Prior Level of Function'}
          status={getSectionStatus('priorLevelOfFunction')}
          isExpanded={expandedSections['priorLevelOfFunction'] ?? true}
          onToggle={() => toggleSection('priorLevelOfFunction')}
          sectionRef={(el) => { sectionRefs.current['priorLevelOfFunction'] = el; }} isActive={activeSectionId === 'priorLevelOfFunction'}
        >
          {lookBack('prior_level_of_function')}
          <textarea
            className="textarea"
            rows={3}
            placeholder={evalType === 'reassessment'
              ? "Patient's current functional status at time of reassessment..."
              : "Patient's functional status prior to current condition..."
            }
            value={content.prior_level_of_function}
            onChange={(e) => updateField('prior_level_of_function', e.target.value)}
          />
        </EvalSectionWrapper>

        {/* Clinical Impression */}
        <EvalSectionWrapper
          id="clinicalImpression"
          title="Clinical Impression"
          icon={<FileText className="w-5 h-5" />}
          status={getSectionStatus('clinicalImpression')}
          isExpanded={expandedSections['clinicalImpression'] ?? true}
          onToggle={() => toggleSection('clinicalImpression')}
          sectionRef={(el) => { sectionRefs.current['clinicalImpression'] = el; }} isActive={activeSectionId === 'clinicalImpression'}
          badge={priorFieldKeys.has('clinical_impression') ? (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-700">
              UPDATE
            </span>
          ) : undefined}
        >
          {lookBack('clinical_impression')}
          <textarea
            className="textarea"
            rows={4}
            placeholder="Clinical impression, diagnosis, prognosis, justification for skilled services..."
            value={content.clinical_impression}
            onChange={(e) => updateField('clinical_impression', e.target.value)}
          />
        </EvalSectionWrapper>

        {/* Rehabilitation Potential / Medical Necessity */}
        <EvalSectionWrapper
          id="rehabPotential"
          title={evalType === 'reassessment'
            ? 'Rehabilitation Potential / Justification for Continued Services'
            : 'Rehabilitation Potential / Medical Necessity'}
          status={getSectionStatus('rehabPotential')}
          isExpanded={expandedSections['rehabPotential'] ?? true}
          onToggle={() => toggleSection('rehabPotential')}
          sectionRef={(el) => { sectionRefs.current['rehabPotential'] = el; }} isActive={activeSectionId === 'rehabPotential'}
        >
          <RehabPotentialSection
            value={content.rehabilitation_potential}
            onChange={(val) => updateField('rehabilitation_potential', val)}
            evalType={evalType}
            hideHeader
            discipline={discipline}
          />
        </EvalSectionWrapper>

        {/* Treatment Plan */}
        <EvalSectionWrapper
          id="treatmentPlan"
          title="Treatment Plan"
          status={getSectionStatus('treatmentPlan')}
          isExpanded={expandedSections['treatmentPlan'] ?? true}
          onToggle={() => toggleSection('treatmentPlan')}
          sectionRef={(el) => { sectionRefs.current['treatmentPlan'] = el; }} isActive={activeSectionId === 'treatmentPlan'}
          badge={priorFieldKeys.has('treatment_plan') ? (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-700">
              UPDATE
            </span>
          ) : undefined}
        >
          {/* Quick chips for treatment plan (toggle on/off) */}
          <div className="flex flex-wrap gap-1.5 mb-3">
            {(TREATMENT_PLAN_CHIPS[discipline] || []).map((chip) => {
              const planItems = (content.treatment_plan || '').split(';').map(s => s.trim().toLowerCase()).filter(Boolean);
              const isActive = planItems.includes(chip.toLowerCase());
              return (
                <button
                  key={chip}
                  type="button"
                  className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-teal-100 text-teal-700 border-teal-300'
                      : 'bg-gray-50 text-[var(--color-text-secondary)] border-[var(--color-border)] hover:bg-teal-50 hover:text-teal-600'
                  }`}
                  onClick={() => toggleTreatmentChip(chip)}
                >
                  {chip}
                </button>
              );
            })}
          </div>
          {lookBack('treatment_plan')}
          <textarea
            className="textarea"
            rows={4}
            placeholder="Planned interventions, modalities, techniques... (click chips above to add)"
            value={content.treatment_plan}
            onChange={(e) => updateField('treatment_plan', e.target.value)}
          />
        </EvalSectionWrapper>

        {/* Goals */}
        <EvalSectionWrapper
          id="goals"
          title="Goals"
          icon={<Target className="w-5 h-5" />}
          status={getSectionStatus('goals')}
          isExpanded={expandedSections['goals'] ?? true}
          onToggle={() => toggleSection('goals')}
          sectionRef={(el) => { sectionRefs.current['goals'] = el; }} isActive={activeSectionId === 'goals'}
          badge={!locked ? (
            <div className="flex items-center gap-1 ml-auto">
              {content.treatment_plan?.trim() && (
                <button
                  type="button"
                  className="btn-ghost btn-sm gap-1 text-xs text-violet-600 hover:text-violet-700"
                  onClick={(e) => {
                    e.stopPropagation();
                    generateGoalsFromPlan();
                  }}
                >
                  <Sparkles size={14} />
                  Generate from Plan
                </button>
              )}
              <button
                type="button"
                className="btn-ghost btn-sm gap-1 text-xs"
                onClick={(e) => {
                  e.stopPropagation();
                  const newIdx = goalEntries.length;
                  updateGoalEntries(prev => {
                    const cat = (CATEGORY_OPTIONS[discipline] || [])[0] || '';
                    const mt = CATEGORY_DEFAULT_MEASUREMENT[cat] || 'percentage';
                    const inst = mt === 'standardized_score' ? (DEFAULT_INSTRUMENTS[cat] || '') : '';
                    return [
                      ...prev,
                      { goal_text: '', goal_type: 'STG' as GoalType, category: cat, target_date: '', measurement_type: mt as MeasurementType, baseline: 0, target: 0, baseline_value: '', target_value: '', instrument: inst, pattern_id: '', components: undefined },
                    ];
                  });
                  setExpandedGoalIdx(newIdx);
                }}
              >
                <Plus size={14} />
                Add Goal
              </button>
            </div>
          ) : undefined}
        >
          {/* Legacy free-text goals (backward compat) */}
          {content.goals && goalEntries.length === 0 && !goalsAlreadyCreated && (
            <div className="mb-4">
              <p className="text-xs text-[var(--color-text-secondary)] mb-1">Legacy goals text:</p>
              <textarea
                className="textarea"
                rows={3}
                value={content.goals}
                onChange={(e) => updateField('goals', e.target.value)}
              />
            </div>
          )}

          {/* Structured goal entries */}
          {goalEntries.length === 0 && !content.goals ? (
            <div className="text-center py-6">
              <Target className="w-8 h-8 text-gray-300 mx-auto mb-2" />
              <p className="text-sm text-[var(--color-text-secondary)]">
                No goals added yet. Click "Add Goal" to create structured goals.
              </p>
              <p className="text-xs text-[var(--color-text-secondary)] mt-1">
                Goals will be automatically added to the client's Goals tab on save.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {carriedSummary.total > 0 && !locked && (
                <div className="flex items-center gap-x-4 gap-y-2 flex-wrap rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2" data-recert-bulk>
                  <span className="text-xs font-semibold text-[var(--color-text)]">Move due dates</span>
                  {(['STG', 'LTG'] as GoalType[]).map((t) => carriedSummary.open[t] > 0 && (
                    <label key={t} className="inline-flex items-center gap-1.5 text-xs text-[var(--color-text-secondary)]">
                      All {t === 'STG' ? 'short-term' : 'long-term'} ({carriedSummary.open[t]})
                      <input
                        type="date"
                        className="input !py-0.5 !px-1.5 !text-xs !w-auto"
                        value={carriedSummary.sharedDate[t]}
                        onChange={(e) => moveCarriedDueDates(t, e.target.value)}
                        aria-label={`Due date for all carried-over ${t === 'STG' ? 'short-term' : 'long-term'} goals`}
                      />
                    </label>
                  ))}
                  {nextRecertDate && carriedSummary.openDates.length > 0 && (
                    carriedSummary.openDates.every(d => d === nextRecertDate) ? (
                      <span className="text-[11px] text-[var(--color-text-secondary)]">
                        All due {longDate(nextRecertDate)} · {recertDays} days from this recert
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] text-[11px] font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-primary)] hover:border-[var(--color-primary)] transition-colors"
                        title={`${recertDays} days from this recert's date`}
                        onClick={dueAllAtPeriodEnd}
                      >
                        Set all to {longDate(nextRecertDate)} (+{recertDays} days)
                      </button>
                    )
                  )}
                  <span className="text-[11px] text-[var(--color-text-secondary)] ml-auto">
                    {carriedSummary.total - carriedSummary.met - carriedSummary.dc} carryover
                    {carriedSummary.met > 0 && ` · ${carriedSummary.met} met`}
                    {carriedSummary.dc > 0 && ` · ${carriedSummary.dc} D/C`}
                  </span>
                </div>
              )}
              {(() => {
                // Nested grouping: Short-Term / Long-Term → skill (category).
                // Original array index is preserved so handlers stay index-based.
                let lastType: GoalType | null = null;
                return groupGoalCards(goalCards).map((group) => {
                  const showTypeHeader = group.goalType !== lastType;
                  lastType = group.goalType;
                  return (
                    <div key={`${group.goalType}-${group.category}`} className="space-y-2">
                      {showTypeHeader && (
                        <div className={`text-xs font-bold uppercase tracking-wide pt-1 ${group.goalType === 'STG' ? 'text-blue-600' : 'text-purple-600'}`}>
                          {group.goalType === 'STG' ? 'Short-Term Goals' : 'Long-Term Goals'}
                        </div>
                      )}
                      <div className="text-[10px] uppercase tracking-wide text-[var(--color-text-secondary)] font-semibold pl-0.5">
                        {group.category}
                      </div>
                      {group.items.map(({ card, index: idx }) =>
                        expandedGoalIdx === idx ? (
                          <ExpandedGoalCard
                            key={idx}
                            data={card}
                            discipline={discipline as Discipline}
                            patternOverrides={patternOverrides}
                            customPatterns={customGoalPatterns}
                            disabled={locked}
                            onCollapse={handleGoalCollapse}
                            onFieldChange={(field) => updateGoalField(idx, field)}
                            onComponentChange={(key, value) => handleGoalComponentChange(idx, key, value)}
                            onDelete={!locked ? () => handleGoalDelete(idx) : undefined}
                            onPatternSelect={(pattern) => handleGoalPatternSelect(idx, pattern)}
                            onPatternClear={() => handleGoalPatternClear(idx)}
                            onCustomPattern={() => handleGoalCustomPattern(idx)}
                          />
                        ) : (
                          <CollapsedGoalCard
                            key={idx}
                            data={card}
                            fingerprint={generateGoalFingerprint(card.pattern_id, card.components, card.category)}
                            onClick={() => setExpandedGoalIdx(idx)}
                            tone={isClosedOnRecert(goalEntries[idx]) ? goalEntries[idx].recert_status as 'met' | 'discontinued' : undefined}
                            quickRow={card.isCarriedOver && !locked ? (
                              <RecertGoalQuickRow
                                status={goalEntries[idx]?.recert_status || 'carryover'}
                                onStatus={(recert_status) => quickEditGoal(idx, { recert_status })}
                                targetDate={card.target_date}
                                onTargetDate={(target_date) => quickEditGoal(idx, { target_date })}
                                priorDate={goalEntries[idx]?.prior_target_date}
                              />
                            ) : undefined}
                          />
                        )
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          )}

          {goalEntries.length > 0 && (() => {
            const linkedCount = (content.created_goal_ids || []).filter(Boolean).length;
            const newCount = goalEntries.length - linkedCount;
            return (
              <div className="mt-3 p-2 bg-blue-50 rounded-lg space-y-1">
                {linkedCount > 0 && (
                  <p className="text-xs text-blue-700">
                    {linkedCount} goal{linkedCount > 1 ? 's' : ''} synced with the client's Goals tab. Edits here will update the Goals tab on save.
                  </p>
                )}
                {newCount > 0 && (
                  <p className="text-xs text-amber-700">
                    {newCount} new goal{newCount > 1 ? 's' : ''} will be added to the Goals tab when you save.
                  </p>
                )}
              </div>
            );
          })()}
        </EvalSectionWrapper>

        {/* Goals Met / Completed */}
        {earlierCompletedGoals.length > 0 && (
          <EvalSectionWrapper
            id="goalsMet"
            title="Goals Met / Completed"
            icon={<CheckCircle className="w-5 h-5 text-green-500" />}
            status="complete"
            isExpanded={expandedSections['goalsMet'] ?? true}
            onToggle={() => toggleSection('goalsMet')}
            sectionRef={(el) => { sectionRefs.current['goalsMet'] = el; }} isActive={activeSectionId === 'goalsMet'}
            badge={<span className="text-xs font-normal text-[var(--color-text-secondary)]">({earlierCompletedGoals.length})</span>}
          >
            <div className="space-y-1.5">
              {earlierCompletedGoals.map((goal) => (
                <div key={goal.id} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-green-50/30 border border-green-100">
                  <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                    goal.status === 'met' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
                  }`}>
                    {goal.status === 'met' ? '✓ Met' : "DC'd"}
                  </span>
                  <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${goal.goal_type === 'STG' ? 'bg-blue-50 text-blue-600' : 'bg-purple-50 text-purple-600'}`}>
                    {goal.goal_type}
                  </span>
                  <span className="text-xs text-[var(--color-text-secondary)] flex-1">{goal.goal_text}</span>
                  {(goal.baseline > 0 || goal.target > 0) && (
                    <span className="flex items-center gap-1 text-[10px] font-medium shrink-0">
                      <span className="px-1 py-0.5 rounded bg-amber-50 text-amber-600">{goal.baseline}%</span>
                      <span className="text-[var(--color-text-secondary)]">&rarr;</span>
                      <span className="px-1 py-0.5 rounded bg-emerald-50 text-emerald-600">{goal.target}%</span>
                    </span>
                  )}
                  {goal.met_date && <span className="text-[10px] text-green-600 font-medium">{goal.met_date}</span>}
                </div>
              ))}
            </div>
          </EvalSectionWrapper>
        )}

        {/* Frequency & Duration */}
        <EvalSectionWrapper
          id="frequencyDuration"
          title="Frequency & Duration"
          status={getSectionStatus('frequencyDuration')}
          isExpanded={expandedSections['frequencyDuration'] ?? true}
          onToggle={() => toggleSection('frequencyDuration')}
          sectionRef={(el) => { sectionRefs.current['frequencyDuration'] = el; }} isActive={activeSectionId === 'frequencyDuration'}
          badge={priorFieldKeys.has('frequency_duration') ? (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-700">
              UPDATE
            </span>
          ) : undefined}
        >
          {/* Frequency quick taps */}
          <div className="mb-4">
            <label className="label text-xs mb-2">Frequency (times/week)</label>
            <div className="flex items-center gap-2">
              {[1, 2, 3].map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors border ${
                    freqValue === f
                      ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]'
                      : 'bg-white text-[var(--color-text)] border-[var(--color-border)] hover:bg-gray-50'
                  }`}
                  onClick={() => updateFreqDuration(f, durValue)}
                >
                  {f}x
                </button>
              ))}
              <div className="flex items-center gap-1 ml-2">
                <input
                  type="number"
                  className="input w-16 text-sm text-center"
                  placeholder="Other"
                  min={1}
                  max={7}
                  value={freqValue > 3 ? freqValue : ''}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10) || 0;
                    updateFreqDuration(v, durValue);
                  }}
                />
                <span className="text-xs text-[var(--color-text-secondary)]">x/wk</span>
              </div>
            </div>
          </div>

          {/* Duration quick taps */}
          <div className="mb-4">
            <label className="label text-xs mb-2">Duration (weeks)</label>
            <div className="flex items-center gap-2">
              {[4, 8, 12].map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors border ${
                    durValue === d
                      ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]'
                      : 'bg-white text-[var(--color-text)] border-[var(--color-border)] hover:bg-gray-50'
                  }`}
                  onClick={() => updateFreqDuration(freqValue, d)}
                >
                  {d} wks
                </button>
              ))}
              <div className="flex items-center gap-1 ml-2">
                <input
                  type="number"
                  className="input w-16 text-sm text-center"
                  placeholder="Other"
                  min={1}
                  max={52}
                  value={![4, 8, 12].includes(durValue) && durValue > 0 ? durValue : ''}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10) || 0;
                    updateFreqDuration(freqValue, v);
                  }}
                />
                <span className="text-xs text-[var(--color-text-secondary)]">wks</span>
              </div>
            </div>
          </div>

          {/* Editable summary */}
          <input
            type="text"
            className="input"
            placeholder="e.g., 2x/week for 8 weeks"
            value={content.frequency_duration}
            onChange={(e) => updateField('frequency_duration', e.target.value)}
          />
        </EvalSectionWrapper>

        {/* Precautions / Contraindications */}
        <EvalSectionWrapper
          id="precautions"
          title="Precautions / Contraindications"
          status={getSectionStatus('precautions')}
          isExpanded={expandedSections['precautions'] ?? true}
          onToggle={() => toggleSection('precautions')}
          sectionRef={(el) => { sectionRefs.current['precautions'] = el; }} isActive={activeSectionId === 'precautions'}
        >
          {lookBack('precautions')}
          <textarea
            className="textarea"
            rows={3}
            placeholder="Fall risk, weight-bearing restrictions, cardiac precautions, aspiration risk, swallowing precautions, behavioral considerations..."
            value={content.precautions}
            onChange={(e) => updateField('precautions', e.target.value)}
          />
        </EvalSectionWrapper>

        {/* Session Note & Billing — on a recert it is opt-in */}
        {amending ? (
        <EvalSectionWrapper
          id="sessionNote"
          title="SOAP Note"
          icon={<Receipt className="w-5 h-5" />}
          status={getSectionStatus('sessionNote')}
          isExpanded={expandedSections['sessionNote'] ?? true}
          onToggle={() => toggleSection('sessionNote')}
          sectionRef={(el) => { sectionRefs.current['sessionNote'] = el; }} isActive={activeSectionId === 'sessionNote'}
        >
          <p className="text-sm text-[var(--color-text-secondary)]" data-soap-amend>
            A SOAP note created with this document is its own signed note. It is not changed by this amendment.
          </p>
        </EvalSectionWrapper>
        ) : !soapOn ? (
        <EvalSectionWrapper
          id="sessionNote"
          title="SOAP Note"
          icon={<Receipt className="w-5 h-5" />}
          status={getSectionStatus('sessionNote')}
          isExpanded={expandedSections['sessionNote'] ?? true}
          onToggle={() => toggleSection('sessionNote')}
          sectionRef={(el) => { sectionRefs.current['sessionNote'] = el; }} isActive={activeSectionId === 'sessionNote'}
        >
          <div className="flex items-center gap-3 flex-wrap" data-soap-off>
            <p className="text-sm text-[var(--color-text-secondary)]">No SOAP note will be created with this recert.</p>
            <button type="button" className="btn-secondary btn-sm" onClick={() => setSoapChoice(true)}>
              + Add SOAP note
            </button>
          </div>
        </EvalSectionWrapper>
        ) : (
        <EvalSectionWrapper
          id="sessionNote"
          title="Session Note & Billing"
          icon={<Receipt className="w-5 h-5" />}
          status={getSectionStatus('sessionNote')}
          isExpanded={expandedSections['sessionNote'] ?? true}
          onToggle={() => toggleSection('sessionNote')}
          sectionRef={(el) => { sectionRefs.current['sessionNote'] = el; }} isActive={activeSectionId === 'sessionNote'}
        >
          <p className="text-xs text-[var(--color-text-secondary)] mb-4 italic">
            Optional — fill this in to auto-create a billable session note when you sign the eval.
            {evalType === 'reassessment' && !existingSignedAt && (
              <button
                type="button"
                className="ml-2 not-italic font-semibold text-red-600 hover:underline"
                onClick={() => {
                  if (hasSoapContent && !window.confirm('Remove the SOAP note from this recert? What you entered in it will be cleared.')) return;
                  isDirty.current = true;
                  setSessionNote(prev => ({ ...EMPTY_SESSION_NOTE, place_of_service: prev.place_of_service }));
                  setSnModifiers(withTherapyModifier(parseModifiers(client?.default_modifiers), client?.discipline));
                  setSoapChoice(false);
                }}
              >
                Remove SOAP note
              </button>
            )}
          </p>

          {/* Date / Time row */}
          <div className="grid grid-cols-3 gap-4 mb-4">
            <div>
              <label className="label">Date of Service</label>
              <input
                type="date"
                className="input"
                value={sessionNote.date_of_service || evalDate}
                onChange={(e) => setSessionNote(prev => ({ ...prev, date_of_service: e.target.value }))}
              />
            </div>
            <div>
              <label className="label">Time In</label>
              <input
                type="time"
                className="input"
                value={sessionNote.time_in}
                onChange={(e) => setSessionNote(prev => ({ ...prev, time_in: e.target.value }))}
              />
            </div>
            <div>
              <label className="label">Time Out</label>
              <input
                type="time"
                className="input"
                value={sessionNote.time_out}
                onChange={(e) => setSessionNote(prev => ({ ...prev, time_out: e.target.value }))}
              />
            </div>
          </div>

          {/* CPT Codes */}
          <div className="mb-4">
            <div className="flex items-center justify-between mb-2">
              <label className="label mb-0">CPT Codes & Units</label>
              <button
                type="button"
                className="btn-ghost btn-sm gap-1 text-xs"
                onClick={() => setSessionNote(prev => ({ ...prev, cpt_codes: [...prev.cpt_codes, { code: '', units: 1 }] }))}
              >
                <Plus size={14} />
                Add CPT Code
              </button>
            </div>
            <div className="space-y-2">
              {sessionNote.cpt_codes.map((line, idx) => (
                <div key={idx} className="flex items-center gap-3">
                  <CptCombobox
                    value={line.code}
                    onChange={(code) => setSessionNote(prev => ({
                      ...prev,
                      cpt_codes: prev.cpt_codes.map((l, i) => i === idx ? { ...l, code } : l),
                    }))}
                    placeholder="Search CPT code..."
                    className="flex-1"
                    dateOfService={sessionNote.date_of_service || evalDate}
                  />
                  <div className="w-24">
                    <input
                      type="number"
                      className="input text-center"
                      min={1}
                      value={line.units}
                      onChange={(e) => setSessionNote(prev => ({
                        ...prev,
                        cpt_codes: prev.cpt_codes.map((l, i) => i === idx ? { ...l, units: parseInt(e.target.value, 10) || 1 } : l),
                      }))}
                    />
                  </div>
                  <span className="text-xs text-[var(--color-text-secondary)] w-10">units</span>
                  {sessionNote.cpt_codes.length > 1 && (
                    <button
                      type="button"
                      className="p-1.5 rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors"
                      onClick={() => setSessionNote(prev => ({
                        ...prev,
                        cpt_codes: prev.cpt_codes.filter((_, i) => i !== idx),
                      }))}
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
              lines={sessionNote.cpt_codes}
              onChange={(cpt_codes) => setSessionNote(prev => ({ ...prev, cpt_codes }))}
              totalMinutes={calculateTreatmentMinutes(sessionNote.time_in, sessionNote.time_out)}
              dateOfService={sessionNote.date_of_service || evalDate}
              clientDob={client?.dob}
            />
          </div>

          {/* 8-Minute Rule Real-Time Indicator (Session Note) */}
          {client?.discipline && eightMinRuleApplies(client.discipline) && (() => {
            const totalMin = calculateTreatmentMinutes(sessionNote.time_in, sessionNote.time_out);
            if (totalMin <= 0) return null;
            const result = validateEightMinuteRule(sessionNote.cpt_codes, totalMin);
            const indicator = formatIndicatorSummary(result);
            if (!indicator) return null;
            const colorClasses = {
              green: 'bg-emerald-50 border-emerald-200 text-emerald-700',
              red: 'bg-red-50 border-red-200 text-red-700',
              amber: 'bg-amber-50 border-amber-200 text-amber-700',
            };
            return (
              <div className={`mb-4 px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 ${colorClasses[indicator.color]}`}>
                <span>{indicator.icon}</span>
                <span>{indicator.text}</span>
              </div>
            );
          })()}

          {/* Billing Fields row */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
            <div>
              <label className="label">Place of Service</label>
              <select
                className="select"
                value={sessionNote.place_of_service}
                onChange={(e) => setSessionNote(prev => ({ ...prev, place_of_service: e.target.value }))}
              >
                {PLACE_OF_SERVICE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Modifiers</label>
              <ModifierChips value={snModifiers} onChange={setSnModifiers} />
            </div>
          </div>

          {/* SOAP sections with full features */}
          <div className="border-t border-[var(--color-border)] pt-4 space-y-3">
            <p className="text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">SOAP Note</p>
            {([
              { code: 'S' as SOAPSection, label: 'Subjective', field: 'subjective' as const, ref: snSubjectiveRef, btnRef: snSubjectiveBtnRef, placeholder: "Patient's reported symptoms, complaints, and history..." },
              { code: 'O' as SOAPSection, label: 'Objective', field: 'objective' as const, ref: snObjectiveRef, btnRef: snObjectiveBtnRef, placeholder: 'Measurable observations, test results, vitals...' },
              { code: 'A' as SOAPSection, label: 'Assessment', field: 'assessment' as const, ref: snAssessmentRef, btnRef: snAssessmentBtnRef, placeholder: 'Clinical interpretation and progress toward goals...' },
              { code: 'P' as SOAPSection, label: 'Plan', field: 'plan' as const, ref: snPlanRef, btnRef: snPlanBtnRef, placeholder: 'Treatment plan, next steps, follow-up...' },
            ]).map(({ code, label, field, ref, btnRef, placeholder }) => (
              <div key={code} className={`rounded-lg p-3 ${SOAP_SECTION_TINT[code]}`}>
                <div className="flex items-center justify-between mb-2">
                  <label className="label text-xs mb-0 font-semibold">{label}</label>
                  <div className="relative">
                    <button
                      ref={btnRef}
                      type="button"
                      className="btn-ghost btn-sm flex items-center gap-1 text-[10px]"
                      onClick={() => setSnNoteBankOpen(snNoteBankOpen === code ? null : code)}
                    >
                      <BookOpen className="w-3 h-3" />
                      Note Bank
                    </button>
                    <NoteBankPopover
                      isOpen={snNoteBankOpen === code}
                      onClose={() => setSnNoteBankOpen(null)}
                      onInsert={getSnInsertHandler(code)}
                      discipline={discipline}
                      section={code}
                      anchorRef={btnRef}
                    />
                  </div>
                </div>
                <div className="mb-2">
                  <QuickChips
                    discipline={discipline}
                    section={code}
                    onInsert={getSnInsertHandler(code)}
                    maxChips={5}
                    onOpenFullBank={() => setSnNoteBankOpen(code)}
                  />
                </div>
                <SmartTextarea
                  ref={ref}
                  className="textarea text-sm"
                  rows={3}
                  placeholder={placeholder}
                  value={sessionNote[field]}
                  onChange={(val) => setSessionNote(prev => ({ ...prev, [field]: val }))}
                  discipline={discipline}
                  section={code}
                  disabled={Boolean(existingSignedAt)}
                />
              </div>
            ))}
          </div>
        </EvalSectionWrapper>
        )}

        {/* Signature */}
        <EvalSectionWrapper
          id="signature"
          title="Signature"
          icon={<PenLine className="w-5 h-5" />}
          status={getSectionStatus('signature')}
          isExpanded={expandedSections['signature'] ?? true}
          onToggle={() => toggleSection('signature')}
          sectionRef={(el) => { sectionRefs.current['signature'] = el; }} isActive={activeSectionId === 'signature'}
        >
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
        </EvalSectionWrapper>

        {/* The amendment note: each time the signed document was amended, by whom, why and what changed */}
        {existingSignedAt && signedEvalId != null && (
          <AmendmentList
            entries={(content?.amendments || []).map((a, i) => ({
              key: i,
              signedAt: a.amended_at,
              signer: a.signature_typed || '',
              reason: a.reason,
              changes: a.changes || [],
              onViewOriginal: a.previous?.signed_at ? async () => {
                try {
                  const { base64Pdf, filename } = await window.api.evaluations.generateVersionPdf(signedEvalId, i);
                  await openPdf({ base64: base64Pdf, name: filename });
                } catch (err: any) {
                  setToast(String(err?.message || 'The earlier version could not be opened.').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
                }
              } : undefined,
            }))}
          />
        )}

        {/* Action Buttons */}
        <div className="flex items-center justify-between pb-8">
          <div>
            {(isEditing || savedEvalId) && !existingSignedAt && (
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
                {confirmingDelete ? 'Click again to confirm' : 'Delete Evaluation'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-3">
          <button
            className="btn-ghost"
            onClick={() => leave()}
            disabled={saving}
          >
            Cancel
          </button>
          {savedEvalId && (
            <button
              className="btn-ghost p-2 text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
              onClick={async () => {
                // Opens in the app's own viewer; nothing is saved to disk.
                try {
                  const { base64Pdf, filename } = await window.api.evaluations.generatePdf(savedEvalId);
                  await openPdf({ base64: base64Pdf, name: filename });
                } catch (err) {
                  console.error('Failed to open eval PDF:', err);
                  setToast('The PDF could not be opened.');
                }
              }}
              title="View PDF"
              aria-label="View PDF"
              data-view-pdf
            >
              <Eye className="w-4 h-4" />
            </button>
          )}
          {savedEvalId && (
            <button
              className="btn-ghost flex items-center gap-2 text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
              onClick={async () => {
                try {
                  const { base64Pdf, filename } = await window.api.evaluations.generatePdf(savedEvalId);
                  await window.api.notes.savePdf({ base64Pdf, filename });
                } catch (err) {
                  console.error('Failed to download eval PDF:', err);
                }
              }}
              title="Download evaluation as PDF"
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
              {signedEvalId != null && (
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
      </div>

      {/* Amend a signed document: the reason first, then it opens for editing */}
      {askAmendReason && locked && (
        <EvalAmendStart
          isRecert={evalType === 'reassessment'}
          signedAt={existingSignedAt}
          onStart={(reason) => { setAskAmendReason(false); setAmendReason(reason); }}
          onClose={() => setAskAmendReason(false)}
        />
      )}

      {/* Date correction for a signed document */}
      {correctingDate && existingSignedAt && signedEvalId != null && clientId && (
        <EvalDateCorrection
          evalId={signedEvalId}
          clientId={parseInt(clientId, 10)}
          isRecert={evalType === 'reassessment'}
          currentDate={evalDate}
          signedAt={existingSignedAt}
          frequencyDuration={content?.frequency_duration}
          recertDays={recertDays}
          onDone={applyDateCorrection}
          onClose={() => setCorrectingDate(false)}
        />
      )}

      {/* Recert gap question — asked before the sign dialog */}
      {gapPromptOpen && recertDateInfo?.gap && (
        <RecertGapPrompt
          info={recertDateInfo}
          onPickDate={pickDateThenSign}
          onKeep={() => { setGapPromptOpen(false); openSignDialog(); }}
          onClose={() => setGapPromptOpen(false)}
        />
      )}

      {/* Sign Confirmation Dialog */}
      <SignConfirmDialog
        isOpen={signDialogOpen}
        onClose={() => setSignDialogOpen(false)}
        onConfirm={handleSignWithFixes}
        onSaveAndClose={handleSaveFixesOnly}
        issues={signDialogIssues}
        onClientUpdate={handleClientUpdate}
        amending={amending}
        onGoTo={scrollToSection}
        editors={{
          eval_rehab_potential: (value, onChange) => (
            <RehabPotentialSection value={value} onChange={onChange} evalType={evalType} hideHeader discipline={discipline} />
          ),
        }}
        clientName={client ? `${client.first_name} ${client.last_name}`.trim() : undefined}
      />

      <FaxPrompt
        isOpen={showFaxPrompt}
        onClose={() => {
          setShowFaxPrompt(false);
          leave(signedLanding());
        }}
        clientId={parseInt(clientId!, 10)}
        clientName={client ? `${client.first_name} ${client.last_name}`.trim() : ''}
        physicianName={client?.referring_physician || ''}
        physicianId={client?.referring_physician_id || undefined}
        faxNumber={client?.referring_fax || ''}
        documentType="eval"
        documentId={savedEvalId!}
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
