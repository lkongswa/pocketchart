/**
 * Goals on contract session notes.
 *
 * A contract eval note holds the patient's LTG/STG list (notes.long_term_goals / short_term_goals,
 * JSON [{ text, timeframe, baseline }]). Each later SESSION note records, per goal, whether the goal
 * is on that note and the % for that session, in notes.session_goals:
 *
 *   { all: boolean, goals: [{ type, text, pct, included, baseline, baseline_date }] }
 *
 * `all` snapshots the agency's "every eval goal on every note" rule at save time, so the PDF knows
 * whether to print unaddressed goals ("Not addressed this session"). Baseline is copied from the
 * eval so the note stays self-contained even if the eval is edited later.
 * Prior session notes' entries give each goal's history (date + %).
 */

import { stripGoalConditionTail } from './compose-goal-text';

export type GoalType = 'LTG' | 'STG';

export interface SessionGoal {
  type: GoalType;
  text: string;
  pct: string;          // '' = not scored this session
  included: boolean;    // on this note (shown + printed)
  baseline: string;     // e.g. '20' (percent), '' if not set on the eval
  baseline_date: string; // eval date (YYYY-MM-DD) the baseline came from
}

export interface SessionGoalsDoc {
  all: boolean;
  goals: SessionGoal[];
}

export const goalKey = (type: GoalType, text: string) => `${type}::${text.trim()}`;

export function parseSessionGoals(raw: string | null | undefined): SessionGoalsDoc | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.goals) ? parsed.goals : null;
    if (!list) return null;
    return {
      all: Boolean(parsed?.all),
      goals: list
        .filter((g: any) => g && typeof g.text === 'string' && g.text.trim())
        .map((g: any) => ({
          type: g.type === 'LTG' ? 'LTG' : 'STG',
          text: String(g.text),
          pct: g.pct == null ? '' : String(g.pct),
          included: g.included !== false,
          baseline: g.baseline == null ? '' : String(g.baseline),
          baseline_date: g.baseline_date ? String(g.baseline_date) : '',
        })),
    };
  } catch {
    return null;
  }
}

export function serializeSessionGoals(doc: SessionGoalsDoc): string {
  return doc.goals.length ? JSON.stringify(doc) : '';
}

/** '20' → '20%'; already-suffixed or non-numeric values pass through. */
export const fmtPct = (v: string) => (v && /^\d+(\.\d+)?$/.test(v.trim()) ? `${v.trim()}%` : v);

/** The goal's action phrase as the "+Obj" button writes it: "Client will X with 80% accuracy." → "x". */
export function goalCore(text: string): string {
  const raw = text.replace(/^(Patient|Client|Pt)\s+will\s+/i, '').replace(/\.\s*$/, '');
  const core = stripGoalConditionTail(raw) || raw;
  return core.charAt(0).toLowerCase() + core.slice(1);
}

/**
 * Read a goal's % back out of an older note's Objective text. Before per-note goal %s were saved,
 * the only record was the "+Obj" sentence: "<Provider> trained Pt to <core>. Pt completed with 60% accuracy."
 */
export function scoreFromObjective(objective: string | null | undefined, goalText: string): string {
  if (!objective) return '';
  const core = goalCore(goalText).toLowerCase().replace(/\s+/g, ' ').trim();
  if (!core) return '';
  const hay = objective.toLowerCase().replace(/\s+/g, ' ');
  const at = hay.indexOf(`pt to ${core}`);
  if (at === -1) return '';
  const after = hay.slice(at + core.length, at + core.length + 120);
  const m = /completed with (\d{1,3})\s*%/.exec(after);
  return m ? m[1] : '';
}

/** History of one goal across earlier session notes: [{ date, pct }] oldest → newest, scored only.
 *  Uses the saved per-note % when present, else falls back to parsing that note's Objective text. */
export function goalHistory(
  notes: Array<{ id: number; date_of_service: string; session_goals?: string | null; note_type?: string; objective?: string | null }>,
  key: string,
  excludeNoteId?: number | null,
): Array<{ date: string; pct: string; fromText?: boolean }> {
  const goalText = key.slice(key.indexOf('::') + 2);
  const out: Array<{ date: string; pct: string; fromText?: boolean }> = [];
  for (const n of notes) {
    if (n.id === excludeNoteId) continue;
    const doc = parseSessionGoals(n.session_goals);
    const g = doc?.goals.find((x) => goalKey(x.type, x.text) === key);
    if (g && g.pct) { out.push({ date: n.date_of_service, pct: g.pct }); continue; }
    const fromText = scoreFromObjective(n.objective, goalText);
    if (fromText) out.push({ date: n.date_of_service, pct: fromText, fromText: true });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** PDF body for the "Goals" section of a contract session note. Empty string = nothing to print. */
export function formatSessionGoalsForPdf(doc: SessionGoalsDoc | null, fmtDate: (d: string) => string): string {
  if (!doc) return '';
  const rows = doc.goals.filter((g) => g.included && (doc.all || g.pct));
  return rows
    .map((g, i) => {
      const base = g.baseline ? `Baseline ${fmtPct(g.baseline)}${g.baseline_date ? ` (${fmtDate(g.baseline_date)})` : ''}` : '';
      const now = g.pct ? `This session: ${fmtPct(g.pct)}` : 'Not addressed this session';
      return `${i + 1}. [${g.type}] ${g.text.trim()}\n    ${[base, now].filter(Boolean).join('  ·  ')}`;
    })
    .join('\n\n');
}
