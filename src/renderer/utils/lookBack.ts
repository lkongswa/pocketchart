/**
 * "Look back" data for progress reports and re-evals / recerts: what the client's
 * earlier evaluations and progress reports said in the same section, so it can be
 * read in place and pulled into the document being written.
 *
 * Used with components/LookBack.tsx. Only private-client documents (evaluations
 * table + client notes); contract notes have their own templates.
 */

/** One earlier entry for a section, ready to show and insert. */
export interface LookBackSource {
  key: string;
  /** "Evaluation · Sep 14, 2026" */
  label: string;
  /** YYYY-MM-DD */
  date: string;
  /** Section name in the source document, when it differs from the one being written. */
  section?: string;
  text: string;
}

export interface PriorEval {
  id: number;
  date: string;
  type: 'initial' | 'reassessment' | 'discharge';
  signed: boolean;
  content: Record<string, unknown>;
}

export interface PriorReport {
  id: number;
  date: string;
  signed: boolean;
  subjective: string;
  clinical_summary: string;
  continued_treatment_justification: string;
  plan_of_care_update: string;
  frequency_per_week: number | null;
  duration_weeks: number | null;
}

export interface PriorDocs {
  /** Newest first. */
  evals: PriorEval[];
  /** Progress reports, newest first. */
  reports: PriorReport[];
}

export const NO_PRIOR_DOCS: PriorDocs = { evals: [], reports: [] };

/** Text sections of an evaluation that can be looked back on. */
export type EvalTextField =
  | 'medical_history'
  | 'current_complaints'
  | 'prior_level_of_function'
  | 'clinical_impression'
  | 'treatment_plan'
  | 'precautions'
  | 'frequency_duration';

export type ReportTextField = 'subjective' | 'clinical_summary' | 'continued_treatment_justification' | 'plan_of_care_update';

const EVAL_TYPE_LABEL: Record<PriorEval['type'], string> = {
  initial: 'Evaluation',
  reassessment: 'Re-eval',
  discharge: 'Discharge eval',
};

function parseJson(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(raw || '{}'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function longDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso.slice(0, 10) + 'T00:00:00');
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * Every other evaluation and progress report on the client's chart. Pass the id of
 * the document being edited so it never offers its own text back. Failures answer
 * "nothing earlier" — the form still works without look-back.
 */
export async function loadPriorDocs(
  clientId: number,
  exclude: { evalId?: number | null; noteId?: number | null } = {},
): Promise<PriorDocs> {
  const [evalRows, noteRows] = await Promise.all([
    (window.api.evaluations.listByClient(clientId) as Promise<any[]>).catch(() => [] as any[]),
    (window.api.notes.listByClient(clientId) as Promise<any[]>).catch(() => [] as any[]),
  ]);

  const evals: PriorEval[] = (evalRows || [])
    .filter((e) => e && e.id !== exclude.evalId && e.eval_date)
    .map((e) => ({
      id: e.id,
      date: String(e.eval_date).slice(0, 10),
      type: (e.eval_type === 'reassessment' || e.eval_type === 'discharge' ? e.eval_type : 'initial') as PriorEval['type'],
      signed: !!e.signed_at,
      content: parseJson(e.content),
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

  const reports: PriorReport[] = (noteRows || [])
    .filter((n) => n && n.id !== exclude.noteId && n.note_type === 'progress_report' && n.date_of_service)
    .map((n) => {
      const pr = parseJson(n.progress_report_data);
      const num = (v: unknown) => (typeof v === 'number' && v > 0 ? v : null);
      return {
        id: n.id,
        date: String(n.date_of_service).slice(0, 10),
        signed: !!n.signed_at,
        subjective: String(n.subjective || ''),
        clinical_summary: String(pr.clinical_summary || ''),
        continued_treatment_justification: String(pr.continued_treatment_justification || ''),
        plan_of_care_update: String(pr.plan_of_care_update || ''),
        frequency_per_week: num(pr.frequency_per_week) ?? num(n.frequency_per_week),
        duration_weeks: num(pr.duration_weeks) ?? num(n.duration_weeks),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

  return { evals, reports };
}

interface SourceOptions {
  /** Only documents dated on or before this (YYYY-MM-DD) — the date of the one being written. */
  onOrBefore?: string;
  /** Name of the source section, shown when it differs from the section being written. */
  section?: string;
}

const inRange = (date: string, opts: SourceOptions) => !opts.onOrBefore || date <= opts.onOrBefore.slice(0, 10);

/** What earlier evals / re-evals said in one section. */
export function evalSources(docs: PriorDocs, field: EvalTextField, opts: SourceOptions = {}): LookBackSource[] {
  return docs.evals
    .filter((e) => inRange(e.date, opts))
    .map((e) => ({
      key: `eval-${e.id}-${field}`,
      label: `${EVAL_TYPE_LABEL[e.type]} · ${longDate(e.date)}${e.signed ? '' : ' (draft)'}`,
      date: e.date,
      section: opts.section,
      text: String(e.content[field] ?? '').trim(),
    }))
    .filter((s) => s.text);
}

/** What earlier progress reports said in one section. */
export function reportSources(docs: PriorDocs, field: ReportTextField, opts: SourceOptions = {}): LookBackSource[] {
  return docs.reports
    .filter((r) => inRange(r.date, opts))
    .map((r) => ({
      key: `pr-${r.id}-${field}`,
      label: `Progress report · ${longDate(r.date)}${r.signed ? '' : ' (draft)'}`,
      date: r.date,
      section: opts.section,
      text: r[field].trim(),
    }))
    .filter((s) => s.text);
}

/** Several kinds of source in one list, most recent first ("last" = the first one). */
export function mergeSources(...lists: LookBackSource[][]): LookBackSource[] {
  return lists
    .flatMap((list, order) => list.map((s) => ({ s, order })))
    .sort((a, b) => b.s.date.localeCompare(a.s.date) || a.order - b.order)
    .map((x) => x.s);
}

/** Adds earlier text to a field: fills it when empty, otherwise appends on a new line.
 *  Text that is already there is not added twice. */
export function addText(current: string, incoming: string): string {
  const add = incoming.trim();
  if (!add) return current;
  if (!current.trim()) return add;
  if (current.includes(add)) return current;
  return `${current.replace(/\s+$/, '')}\n${add}`;
}

export interface LastFrequency { perWeek: number; weeks: number; label: string }

/** The most recent stated frequency + duration, from a progress report or an eval's
 *  "2x/week for 12 weeks" line. Null when neither number can be read. */
export function lastFrequency(docs: PriorDocs, opts: SourceOptions = {}): LastFrequency | null {
  const found: Array<LastFrequency & { date: string }> = [];
  for (const r of docs.reports) {
    if (inRange(r.date, opts) && r.frequency_per_week && r.duration_weeks) {
      found.push({ perWeek: r.frequency_per_week, weeks: r.duration_weeks, date: r.date, label: `Progress report · ${longDate(r.date)}` });
    }
  }
  for (const e of docs.evals) {
    if (!inRange(e.date, opts)) continue;
    const text = String(e.content.frequency_duration ?? '');
    const freq = text.match(/(\d+)\s*x?\s*\/?\s*(?:per\s+)?(?:week|wk)/i);
    const weeks = text.match(/(\d+)\s*(?:weeks?|wks?)\b/i);
    const months = text.match(/(\d+)\s*(?:months?|mos?)\b/i);
    const duration = weeks ? parseInt(weeks[1], 10) : months ? parseInt(months[1], 10) * 4 : 0;
    if (freq && duration > 0) {
      found.push({ perWeek: parseInt(freq[1], 10), weeks: duration, date: e.date, label: `${EVAL_TYPE_LABEL[e.type]} · ${longDate(e.date)}` });
    }
  }
  found.sort((a, b) => b.date.localeCompare(a.date));
  return found[0] ? { perWeek: found[0].perWeek, weeks: found[0].weeks, label: found[0].label } : null;
}
