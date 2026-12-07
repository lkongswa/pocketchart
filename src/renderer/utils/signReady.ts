import type { Client, NoteFormat, UnifiedNote } from '../../shared/types';
import { NOTE_FORMAT_SECTIONS } from '../../shared/types';
import { appliesTo as eightMinRuleApplies, calculateTreatmentMinutes, validateEightMinuteRule } from '../../shared/eightMinuteRule';

/**
 * "Ready to sign" for a saved draft: would the Sign button go straight through?
 *
 * A draft is only ever stored as signed / not signed, so this re-runs the
 * BLOCKING checks of the sign dialogs (NoteFormPage / EvalFormPage
 * `runSignValidation`) against what is saved. Warnings never block signing
 * there, so they are ignored here.
 *
 * Keep in step with those two functions. Where the saved row can't answer a
 * check, this errs towards "ready" — the sign dialog still has the last word.
 *
 * Contract notes have no blocking checks (signing only needs a name), so they
 * count as ready once the note has a date and something written in it.
 */

type AnyNote = UnifiedNote & { contractor_patient_id?: number | null };

function parse<T>(raw: unknown, fallback: T): T {
  if (raw && typeof raw === 'object') return raw as T;
  try {
    const v = JSON.parse(String(raw || ''));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

const filled = (v: unknown) => typeof v === 'string' && v.trim().length > 0;

function cptLines(n: AnyNote): Array<{ code: string; units: number }> {
  const lines = parse<Array<{ code?: string; units?: number }>>(n.cpt_codes, []);
  const out = (Array.isArray(lines) ? lines : [])
    .filter((l) => filled(l?.code))
    .map((l) => ({ code: String(l.code).trim(), units: Number(l.units) || 0 }));
  if (out.length === 0 && filled(n.cpt_code)) out.push({ code: n.cpt_code.trim(), units: Number(n.units) || 0 });
  return out;
}

export function noteReadyToSign(n: AnyNote, client: Client | undefined, today: string, noteFormat: NoteFormat = 'SOAP'): boolean {
  const dos = (n.date_of_service || '').slice(0, 10);
  if (!dos || dos > today) return false;

  if (n.source_type === 'contractor') {
    if (n.note_type === 'discharge') {
      const dc = parse<Record<string, unknown>>(n.discharge_data, {});
      return filled(dc.discharge_summary) || filled(n.assessment) || filled(n.subjective);
    }
    return [n.subjective, n.objective, n.assessment, n.plan, n.interventions_provided, n.medical_history].some(filled);
  }

  if (client && (!client.dob || !client.primary_dx_code)) return false;

  const isDischarge = n.note_type === 'discharge';
  if (isDischarge) {
    const dc = parse<Record<string, unknown>>(n.discharge_data, {});
    if (!filled(dc.discharge_reason)) return false;
    if (dc.discharge_reason === 'other' && !filled(dc.discharge_reason_detail)) return false;
    if (!filled(dc.current_level_of_function)) return false;
    // A stand-alone discharge summary has no visit to bill; one written with a
    // visit does. The saved row doesn't say which, so billing isn't checked here.
    return true;
  }

  if (n.note_type !== 'non_billing') {
    const lines = cptLines(n);
    if (!lines.some((l) => l.code.length >= 4)) return false;
    if (!n.time_in || !n.time_out) return false;
    const minutes = calculateTreatmentMinutes(n.time_in, n.time_out);
    if (minutes <= 0) return false;
    if (client?.discipline && eightMinRuleApplies(client.discipline) && !validateEightMinuteRule(lines, minutes).valid) return false;
  }

  const values: Record<string, string> = {
    subjective: n.subjective || '', objective: n.objective || '', assessment: n.assessment || '', plan: n.plan || '',
  };
  const sections = (NOTE_FORMAT_SECTIONS[noteFormat] || NOTE_FORMAT_SECTIONS.SOAP).filter((s) => s.label !== '(unused)');
  return sections.every((s) => filled(values[s.field]));
}

interface EvalLike { eval_date?: string | null; content?: unknown }

export function evalReadyToSign(e: EvalLike, client: Client | undefined, today: string): boolean {
  const date = (e.eval_date || '').slice(0, 10);
  if (date && date > today) return false;
  const c = parse<Record<string, any> | null>(e.content, null);
  if (!c) return false;
  if (client && !client.primary_dx_code) return false;

  const goals: Array<Record<string, any>> = Array.isArray(c.goal_entries) ? c.goal_entries : [];
  if (goals.length === 0 && !filled(c.goals)) return false;
  if (goals.length > 0) {
    if (!goals.some((g) => g.goal_type === 'LTG' && filled(g.goal_text))) return false;
    const closed = (g: Record<string, any>) => g.recert_status === 'met' || g.recert_status === 'discontinued';
    if (goals.some((g) => filled(g.goal_text) && !g.target_date && !closed(g))) return false;
    if (goals.some((g) => String(g.goal_text || '').includes('___'))) return false;
  }

  return ['rehabilitation_potential', 'prior_level_of_function', 'clinical_impression', 'treatment_plan', 'frequency_duration']
    .every((field) => filled(c[field]));
}
