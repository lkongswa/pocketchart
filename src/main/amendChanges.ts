/**
 * Plain-words list of what an amendment changed, built from the values that were signed
 * before and the values being signed now. Printed at the bottom of the amended document
 * (screen and PDF) and kept in the audit log.
 */

const clean = (v: unknown): string => (v == null ? '' : String(v)).replace(/\r\n/g, '\n').trim();
const isShort = (s: string): boolean => s.length <= 40 && !s.includes('\n');

/** "frequency_duration" -> "Frequency duration". */
export function humanize(key: string): string {
  const words = key.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

/**
 * One line for one field, or null when it did not change. Short values are shown
 * ("CPT units: 2 to 3"); long text is only named ("Assessment: text changed").
 */
export function describeField(label: string, before: unknown, after: unknown, textOnly = false): string | null {
  const a = clean(before);
  const b = clean(after);
  if (a === b) return null;
  if (!textOnly && isShort(a) && isShort(b)) {
    if (!a) return `${label}: added ${b}`;
    if (!b) return `${label}: removed (was ${a})`;
    return `${label}: ${a} to ${b}`;
  }
  if (!a) return `${label}: text added`;
  if (!b) return `${label}: text removed`;
  return `${label}: text changed`;
}

const parseJson = <T>(raw: unknown, fallback: T): T => {
  if (raw == null || raw === '') return fallback;
  if (typeof raw !== 'string') return raw as T;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
};

const longDate = (iso: unknown): string => {
  const s = clean(iso).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return clean(iso);
  return new Date(s + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const time12 = (raw: unknown): string => {
  const m = /^(\d{1,2}):(\d{2})/.exec(clean(raw));
  if (!m) return clean(raw);
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
};

const timeSpan = (timeIn: unknown, timeOut: unknown): string => {
  const a = time12(timeIn);
  const b = time12(timeOut);
  return a && b ? `${a} – ${b}` : a || b;
};

const cptText = (raw: unknown, fallbackCode?: unknown): string => {
  const lines = parseJson<Array<{ code?: string; units?: number }>>(raw, []);
  const list = (Array.isArray(lines) ? lines : []).filter((l) => clean(l?.code));
  if (list.length === 0) return clean(fallbackCode);
  return list.map((l) => `${clean(l.code)} (${Number(l.units) || 0} ${Number(l.units) === 1 ? 'unit' : 'units'})`).join(', ');
};

const listText = (raw: unknown): string => {
  const list = parseJson<unknown[]>(raw, []);
  return (Array.isArray(list) ? list : []).map(clean).filter(Boolean).join(', ');
};

const money = (v: unknown): string => {
  const n = Number(v);
  return Number.isFinite(n) && n !== 0 ? `$${n.toFixed(2)}` : '';
};

const quote = (text: string): string => {
  const t = clean(text).replace(/\s+/g, ' ');
  return t ? `"${t.length > 70 ? t.slice(0, 67) + '...' : t}"` : 'a goal';
};

export interface NoteChangeContext {
  /** Labels of the four text sections in the practice's note format (SOAP, DAP, BIRP). */
  sectionLabels: Record<'subjective' | 'objective' | 'assessment' | 'plan', string>;
  goalText: (goalId: number) => string;
  agencyName: (entityId: number) => string;
}

/** What changed between the signed note row and the values being signed now. */
export function describeNoteChanges(old: Record<string, any>, next: Record<string, any>, ctx: NoteChangeContext): string[] {
  const out: string[] = [];
  const add = (line: string | null) => { if (line) out.push(line); };

  add(describeField('Date of service', longDate(old.date_of_service), longDate(next.date_of_service)));
  add(describeField('Time', timeSpan(old.time_in, old.time_out), timeSpan(next.time_in, next.time_out)));

  const cptBefore = cptText(old.cpt_codes, old.cpt_code);
  const cptAfter = cptText(next.cpt_codes, next.cpt_code);
  if (cptBefore !== cptAfter) out.push(`CPT codes: ${cptBefore || 'none'} to ${cptAfter || 'none'}`);
  const modBefore = listText(old.cpt_modifiers);
  const modAfter = listText(next.cpt_modifiers);
  if (modBefore !== modAfter) out.push(`Modifiers: ${modBefore || 'none'} to ${modAfter || 'none'}`);
  add(describeField('Place of service', clean(old.place_of_service) || '11', clean(next.place_of_service) || '11'));
  add(describeField('Charge', money(old.charge_amount), money(next.charge_amount)));

  for (const field of ['subjective', 'objective', 'assessment', 'plan'] as const) {
    // A section the practice's note format does not use has no label and is not on the form.
    if (ctx.sectionLabels[field]) add(describeField(ctx.sectionLabels[field], old[field], next[field], true));
  }

  const goalsBefore = parseJson<number[]>(old.goals_addressed, []).map(Number).filter(Boolean);
  const goalsAfter = parseJson<number[]>(next.goals_addressed, []).map(Number).filter(Boolean);
  for (const id of goalsAfter) if (!goalsBefore.includes(id)) out.push(`Goals worked on: added ${quote(ctx.goalText(id))}`);
  for (const id of goalsBefore) if (!goalsAfter.includes(id)) out.push(`Goals worked on: removed ${quote(ctx.goalText(id))}`);

  const resultsBefore = parseJson<Record<string, { value?: string }>>(old.goal_progress, {}) || {};
  const resultsAfter = parseJson<Record<string, { value?: string }>>(next.goal_progress, {}) || {};
  for (const id of goalsAfter) {
    if (!goalsBefore.includes(id)) continue; // a goal added by this amendment is already listed above
    const before = clean(resultsBefore[id]?.value);
    const after = clean(resultsAfter[id]?.value);
    if (before !== after) out.push(`Goal result: ${before || 'none'} to ${after || 'none'} for ${quote(ctx.goalText(id))}`);
  }

  const agencyBefore = Number(old.entity_id) || 0;
  const agencyAfter = Number(next.entity_id) || 0;
  if (agencyBefore !== agencyAfter) {
    out.push(`Contracted agency: ${agencyBefore ? ctx.agencyName(agencyBefore) : 'none'} to ${agencyAfter ? ctx.agencyName(agencyAfter) : 'none'}`);
  }
  add(describeField('Patient name', old.patient_name, next.patient_name));
  add(describeField('Visit rate', money(old.rate_override), money(next.rate_override)));
  add(describeField('Reason for the rate', old.rate_override_reason, next.rate_override_reason));

  return out;
}

const EVAL_LABELS: Record<string, string> = {
  referral_source: 'Referral source',
  referral_physician_id: 'Referring physician',
  referral_physician_npi: 'Referring physician NPI',
  medical_history: 'Medical history',
  prior_level_of_function: 'Prior level of function',
  current_complaints: 'Current complaints',
  objective_assessment: 'Objective assessment',
  clinical_impression: 'Clinical impression',
  rehabilitation_potential: 'Rehabilitation potential',
  precautions: 'Precautions',
  goals: 'Goals',
  goal_entries: 'Goals',
  treatment_plan: 'Treatment plan',
  frequency_duration: 'Frequency and duration',
  session_note: 'Initial session note',
  cpt_codes: 'CPT codes',
  cpt_modifiers: 'Modifiers',
  date_of_service: 'Date of service',
  time_in: 'Time in',
  time_out: 'Time out',
};

/** Short picked or typed values that read well as "old to new"; everything else is free text. */
const EVAL_SHORT = new Set(['rehabilitation_potential', 'frequency_duration', 'referral_source', 'referral_physician_npi',
  'date_of_service', 'time_in', 'time_out', 'place_of_service']);

/** Kept by the app, not written by the clinician. */
const EVAL_SKIP = new Set(['amendments', 'date_corrections', 'created_goal_ids', 'carried_over_count', 'enabled_objective_fields']);

const isPlainObject = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const isEmpty = (v: unknown): boolean =>
  v == null || v === '' || (Array.isArray(v) && v.length === 0) || (isPlainObject(v) && Object.keys(v).length === 0);

/** The eval's first-session note counts as empty until it has text or a billing code. */
const sessionNoteBlank = (v: unknown): boolean => {
  if (!isPlainObject(v)) return true;
  return !['subjective', 'objective', 'assessment', 'plan'].some((f) => clean(v[f])) && !cptText(v.cpt_codes);
};

const GOAL_FIELDS: Array<[string, string]> = [
  ['goal_type', 'type'], ['category', 'area'], ['target_date', 'due date'], ['measurement_type', 'measured by'],
  ['baseline', 'baseline'], ['target', 'target'], ['instrument', 'instrument'],
];
/** A goal's baseline or target: the typed value when there is one, otherwise the number kept beside it. */
const goalValue = (g: Record<string, any>, field: string): string => clean(g[`${field}_value`]) || clean(g[field]);

/** Goals of an evaluation: added, removed, reworded, or a detail of one changed. */
function describeGoalEntries(before: unknown, after: unknown, out: string[]): void {
  const a = (Array.isArray(before) ? before : []).filter(isPlainObject);
  const b = (Array.isArray(after) ? after : []).filter(isPlainObject);
  const textOf = (g: Record<string, any>) => clean(g.goal_text).replace(/\s+/g, ' ');
  const removed = a.filter((g) => !b.some((n) => textOf(n) === textOf(g)));
  const added = b.filter((g) => !a.some((o) => textOf(o) === textOf(g)));
  if (removed.length === added.length) {
    removed.forEach((g, i) => out.push(`Goal reworded: ${quote(textOf(g))} is now ${quote(textOf(added[i]))}`));
  } else {
    for (const g of added) out.push(`Goals: added ${quote(textOf(g))}`);
    for (const g of removed) out.push(`Goals: removed ${quote(textOf(g))}`);
  }
  for (const g of b) {
    const old = a.find((o) => textOf(o) === textOf(g));
    if (!old) continue;
    const seen = new Set<string>();
    for (const [field, label] of GOAL_FIELDS) {
      if (seen.has(label)) continue;
      const read = (goal: Record<string, any>) =>
        field === 'target_date' ? longDate(goal[field]) : field === 'baseline' || field === 'target' ? goalValue(goal, field) : goal[field];
      const line = describeField(label, read(old), read(g));
      if (line) { seen.add(label); out.push(`Goal ${quote(textOf(g))}: ${line}`); }
    }
  }
}

function describeValue(label: string, key: string, before: unknown, after: unknown, out: string[]): void {
  if (isEmpty(before) && isEmpty(after)) return;
  if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) return;
  if (key === 'session_note' && sessionNoteBlank(before) && sessionNoteBlank(after)) return;
  if (key === 'goal_entries') { describeGoalEntries(before, after, out); return; }
  if (isPlainObject(before) || isPlainObject(after)) {
    const a = isPlainObject(before) ? before : {};
    const b = isPlainObject(after) ? after : {};
    for (const sub of new Set([...Object.keys(a), ...Object.keys(b)])) {
      describeValue(`${label} – ${EVAL_LABELS[sub] || humanize(sub)}`, sub, a[sub], b[sub], out);
    }
    return;
  }
  if (Array.isArray(before) || Array.isArray(after)) {
    const a = Array.isArray(before) ? before : [];
    const b = Array.isArray(after) ? after : [];
    if (key === 'cpt_codes') {
      if (cptText(a) !== cptText(b)) out.push(`${label}: ${cptText(a) || 'none'} to ${cptText(b) || 'none'}`);
      return;
    }
    if (a.every((x) => typeof x !== 'object') && b.every((x) => typeof x !== 'object')) {
      out.push(`${label}: ${a.map(clean).join(', ') || 'none'} to ${b.map(clean).join(', ') || 'none'}`);
      return;
    }
    out.push(a.length !== b.length ? `${label}: ${a.length} to ${b.length}` : `${label}: changed`);
    return;
  }
  const isDate = /(^|_)date(_|$)/.test(key);
  const line = describeField(label, isDate ? longDate(before) : before, isDate ? longDate(after) : after,
    typeof (after ?? before) === 'string' && !EVAL_SHORT.has(key));
  if (line) out.push(line);
}

/** What changed between the signed evaluation / recert and the version being signed now. */
export function describeEvalChanges(
  prev: Record<string, any> | null, next: Record<string, any>,
  oldDate: string, newDate: string, oldDiscipline: unknown, newDiscipline: unknown,
): string[] {
  const out: string[] = [];
  const dateLine = describeField('Date', longDate(oldDate), longDate(newDate));
  if (dateLine) out.push(dateLine);
  const disciplineLine = describeField('Discipline', oldDiscipline, newDiscipline);
  if (disciplineLine) out.push(disciplineLine);
  if (!prev) { out.push('Document: changed'); return out; }
  for (const key of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    if (EVAL_SKIP.has(key)) continue;
    describeValue(EVAL_LABELS[key] || humanize(key), key, prev[key], next[key], out);
  }
  return out;
}

// ── Progress reports and discharge summaries ──────────────────────────
// Besides the note itself, these two keep a summary (progress_report_data / discharge_data)
// and one row per goal (progress_report_goals). Only what the clinician writes is compared.

/** The parts of one goal's row in a report that can be amended. */
export interface ReportGoalRow {
  goal_id: number;
  goal_text_snapshot?: string;
  status_at_report?: string;
  current_value?: string;
  performance_data?: string;
  clinical_notes?: string;
}

const PR_GOAL_STATUS: Record<string, string> = {
  progressing: 'Progressing', met: 'Met', regressed: 'Regressed', plateau: 'Plateau', discontinued: 'Discontinued', modified: 'Modified',
};
const DC_GOAL_STATUS: Record<string, string> = {
  met: 'Met', partially_met: 'Partially met', not_met: 'Not met', discontinued: 'Discontinued', deferred: 'Deferred (referred out)',
};
const DC_REASON: Record<string, string> = {
  goals_met: 'Goals met / max benefit reached', patient_choice: 'Patient choice', non_compliance: 'Non-compliance / attendance',
  moved: 'Moved / relocated', physician_order: 'Physician order to discharge', auth_exhausted: 'Authorization / insurance exhausted',
  referred_out: 'Referred to another provider', medical_change: 'Medical status change', other: 'Other',
};
const DC_RECOMMENDATION: Record<string, string> = {
  home_program: 'Home program', caregiver_training: 'Caregiver training', referral: 'Referral to another provider',
  return_to_therapy: 'Return to therapy if condition changes', follow_up_physician: 'Follow up with physician', equipment: 'Equipment',
};

const perWeek = (v: unknown): string => (Number(v) ? `${Number(v)}x/week` : '');
const weeks = (v: unknown): string => (Number(v) ? `${Number(v)} ${Number(v) === 1 ? 'week' : 'weeks'}` : '');

/** What changed in a progress report's or discharge summary's own parts: its summary and its goals. */
export function describeReportChanges(
  noteType: string,
  oldData: Record<string, any>, nextData: Record<string, any>,
  oldGoals: ReportGoalRow[], nextGoals: ReportGoalRow[],
): string[] {
  const out: string[] = [];
  const add = (line: string | null) => { if (line) out.push(line); };
  const isDischarge = noteType === 'discharge';

  if (isDischarge) {
    add(describeField('Discharge reason', DC_REASON[clean(oldData.discharge_reason)] || oldData.discharge_reason,
      DC_REASON[clean(nextData.discharge_reason)] || nextData.discharge_reason));
    add(describeField('Discharge reason details', oldData.discharge_reason_detail, nextData.discharge_reason_detail));
    add(describeField('Start of care', longDate(oldData.start_of_care), longDate(nextData.start_of_care)));
    add(describeField('Discharge date', longDate(oldData.discharge_date), longDate(nextData.discharge_date)));
    add(describeField('Total visits', Number(oldData.total_visits) || '', Number(nextData.total_visits) || ''));
    add(describeField('Frequency', perWeek(oldData.frequency_per_week), perWeek(nextData.frequency_per_week)));
    add(describeField('Duration', weeks(oldData.duration_weeks), weeks(nextData.duration_weeks)));
    add(describeField('Primary diagnosis', oldData.primary_dx, nextData.primary_dx));
    add(describeField('Prior level of function', oldData.prior_level_of_function, nextData.prior_level_of_function, true));
    add(describeField('Current level of function', oldData.current_level_of_function, nextData.current_level_of_function, true));
    const recs = (v: unknown) => (Array.isArray(v) ? v : []).map((r) => DC_RECOMMENDATION[clean(r)] || clean(r)).filter(Boolean).join(', ');
    if (recs(oldData.recommendations) !== recs(nextData.recommendations)) {
      out.push(`Recommendations: ${recs(oldData.recommendations) || 'none'} to ${recs(nextData.recommendations) || 'none'}`);
    }
    add(describeField('Referred to', oldData.referral_to, nextData.referral_to));
    add(describeField('Return to therapy if', oldData.return_to_therapy_if, nextData.return_to_therapy_if));
    add(describeField('Equipment', oldData.equipment_details, nextData.equipment_details));
    add(describeField('Additional recommendations', oldData.additional_recommendations, nextData.additional_recommendations, true));
  } else {
    add(describeField('Clinical summary', oldData.clinical_summary, nextData.clinical_summary, true));
    add(describeField('Justification for continued treatment', oldData.continued_treatment_justification, nextData.continued_treatment_justification, true));
    add(describeField('Plan of care update', oldData.plan_of_care_update, nextData.plan_of_care_update, true));
    add(describeField('Frequency', perWeek(oldData.frequency_per_week), perWeek(nextData.frequency_per_week)));
    add(describeField('Duration', weeks(oldData.duration_weeks), weeks(nextData.duration_weeks)));
  }

  const statusLabels = isDischarge ? DC_GOAL_STATUS : PR_GOAL_STATUS;
  for (const before of oldGoals) {
    const after = nextGoals.find((g) => Number(g.goal_id) === Number(before.goal_id));
    if (!after) continue;
    const name = quote(clean(before.goal_text_snapshot));
    const status = (s: unknown) => statusLabels[clean(s)] || clean(s);
    for (const line of [
      describeField('status', status(before.status_at_report), status(after.status_at_report)),
      describeField(isDischarge ? 'final level' : 'current level', before.current_value, after.current_value),
      describeField(isDischarge ? 'final performance' : 'performance', before.performance_data, after.performance_data),
      describeField(isDischarge ? 'summary' : 'clinical notes', before.clinical_notes, after.clinical_notes),
    ]) {
      if (line) out.push(`Goal ${name}: ${line}`);
    }
  }
  return out;
}
