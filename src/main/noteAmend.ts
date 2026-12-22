/**
 * Amending a SIGNED note: a visit note, a progress report or a discharge summary.
 *
 * The clinician opens the signed note, fixes it and signs it again, with a reason. Each
 * amendment is a row in note_amendments: what changed (plain lines built from the old and
 * the new values), the reason, who signed it and when, and a full copy of the note as it
 * was signed before (original_text), with its signature time and fingerprint. For a progress
 * report or discharge summary that copy also holds the report's goal rows as they were
 * (report_goals). Nothing is thrown away: the first version is kept by the first amendment,
 * the next by the second, and the note row is the latest.
 *
 * What first signing a progress report or discharge summary also did, and what an amendment
 * does with it:
 *   - Visit counts and due dates (progress report): not touched. They were set from the day
 *     the report was first signed, which an amendment does not change.
 *   - Visit tracking turned off, staged goals dismissed, client marked discharged (discharge
 *     summary): not repeated. The screen asks afterwards whether the client should be active
 *     or discharged (Lyda's call, 2026-12-21).
 *   - The report's goal rows (progress_report_goals): replaced by the amended ones; the old
 *     rows are kept (soft-deleted) and copied into original_text.
 *   - Goal status on the chart (met / discontinued / modified): follows the amendment for a
 *     goal whose result changed, but only when that goal is still as this report left it and
 *     no later report covered it (Lyda's call, 2026-12-21). Otherwise it is left alone and the
 *     amendment says so.
 *   - The goal's trend (goal_progress_history entries made by this report): follows the
 *     amended level and date, like a visit note's.
 *   - Report period and visit count printed on a progress report: kept as first signed; the
 *     period's end follows the date of service when it was that date.
 *   - Audit checks run at first signing (late documentation, authorization used up), the fax
 *     offer and the final-invoice offer: not repeated here (the screen offers the fax again).
 */
import { NOTE_FORMAT_SECTIONS } from '../shared/types';
import type { NoteFormat, NoteAmendment } from '../shared/types';
import { describeNoteChanges, describeReportChanges, type ReportGoalRow } from './amendChanges';

export interface ReportGoalFull extends ReportGoalRow {
  [key: string]: any;
}

/** A goal on the chart that changed because its result in the report was amended. */
export interface GoalFollowed {
  goal_id: number;
  goal_text: string;
  /** Chart status before and after. */
  from: string;
  to: string;
}

/** A goal whose result was amended but which was left as it is on the chart, and why. */
export interface GoalLeftAlone {
  goal_id: number;
  goal_text: string;
  status_now: string;
  why: 'changed_since' | 'later_report';
}

export interface AmendOutcome {
  amendmentId: number;
  hash: string;
  changes: string[];
  clientId: number | null;
  previousSignedAt: string;
  previousHash: string | null;
  goalsFollowed: GoalFollowed[];
  goalsLeftAlone: GoalLeftAlone[];
}

const parse = <T>(raw: unknown, fallback: T): T => {
  if (raw == null || raw === '') return fallback;
  if (typeof raw !== 'string') return raw as T;
  try { const v = JSON.parse(raw); return v == null ? fallback : v as T; } catch { return fallback; }
};
const day = (v: unknown): string => String(v ?? '').slice(0, 10);

export function listNoteAmendments(db: any, noteId: number, beforeAmendmentId?: number): NoteAmendment[] {
  const rows = db.prepare(`
    SELECT id, note_id, content, original_text, reason, signed_at, signature_typed
    FROM note_amendments WHERE note_id = ? ORDER BY id
  `).all(noteId) as any[];
  return rows
    .filter((row) => beforeAmendmentId == null || row.id < beforeAmendmentId)
    .map((row) => {
      let changes: string[];
      try {
        const parsed = JSON.parse(row.content || '[]');
        changes = Array.isArray(parsed) ? parsed.map(String) : [String(row.content)];
      } catch { changes = row.content ? [String(row.content)] : []; }
      let previousSignedAt = '';
      try { previousSignedAt = String(JSON.parse(row.original_text || '{}')?.signed_at || ''); } catch { /* no earlier version kept */ }
      return {
        id: row.id, note_id: row.note_id, signed_at: row.signed_at || '', signature_typed: row.signature_typed || '',
        reason: row.reason || '', changes, previous_signed_at: previousSignedAt,
      };
    });
}

/** The goal rows of a progress report or discharge summary, as signed now. */
export function reportGoalRows(db: any, noteId: number): ReportGoalFull[] {
  return db.prepare('SELECT * FROM progress_report_goals WHERE note_id = ? AND deleted_at IS NULL ORDER BY id').all(noteId) as ReportGoalFull[];
}

/** The chart status a report's goal result sets when it is first signed (null: none). */
export function chartStatusFromReport(noteType: string, statusAtReport: string): string | null {
  if (noteType === 'discharge') return statusAtReport === 'met' ? 'met' : 'discontinued';
  return ['met', 'discontinued', 'modified'].includes(statusAtReport) ? statusAtReport : null;
}

const REPORT_GOAL_TEXT = ['status_at_report', 'performance_data', 'clinical_notes', 'current_value'] as const;

export function amendSignedNote(
  db: any, id: number, data: any, reason: string, computeHash: (content: Record<string, any>) => string,
): AmendOutcome {
  const old = db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(id) as any;
  if (!old) throw new Error('Note not found.');
  if (!old.signed_at) throw new Error('This note is not signed yet. Edit the draft instead.');
  const isReport = old.note_type === 'progress_report' || old.note_type === 'discharge';
  if (isReport && old.contractor_patient_id) throw new Error('A contract discharge summary is changed on its own page.');
  const why = String(reason || '').trim();
  if (!why) throw new Error('A reason is required to amend a signed note.');
  if (!data?.signed_at) throw new Error('An amendment has to be signed.');
  const signer = String(data.signature_typed || '').trim();
  if (!signer) throw new Error('Type your name to sign the amendment.');
  const newDate = String(data.date_of_service || '').slice(0, 10);
  if (!/^2\d{3}-\d{2}-\d{2}$/.test(newDate)) throw new Error('Enter a full date of service.');
  const oldDate = day(old.date_of_service);

  // What an amendment can change, as notes:update would store it. Everything else on the
  // note (client, kind of note, payer, appointment, claim details) stays as it is.
  const next: Record<string, any> = {
    date_of_service: newDate,
    time_in: data.time_in || '',
    time_out: data.time_out || '',
    units: Number(data.units) || 0,
    cpt_code: data.cpt_code || '',
    cpt_codes: data.cpt_codes || '[]',
    cpt_modifiers: data.cpt_modifiers || '[]',
    place_of_service: data.place_of_service || '11',
    charge_amount: Number(data.charge_amount) || 0,
    subjective: data.subjective || '',
    objective: data.objective || '',
    assessment: data.assessment || '',
    plan: data.plan || '',
    goals_addressed: data.goals_addressed || '[]',
    goal_progress: data.goal_progress || '{}',
    entity_id: data.entity_id || null,
    rate_override: data.rate_override || null,
    rate_override_reason: data.rate_override_reason || '',
    patient_name: data.patient_name || '',
    progress_report_data: old.progress_report_data || '',
    discharge_data: old.discharge_data || '',
  };

  // ── The report's own parts ──
  let oldReport: Record<string, any> = {};
  let nextReport: Record<string, any> = {};
  const oldGoalRows = isReport ? reportGoalRows(db, id) : [];
  let nextGoalRows: ReportGoalFull[] = oldGoalRows;
  if (old.note_type === 'progress_report') {
    oldReport = parse<Record<string, any>>(old.progress_report_data, {});
    const sent = parse<Record<string, any>>(data.progress_report_data, {});
    nextReport = {
      ...oldReport,
      clinical_summary: sent.clinical_summary ?? oldReport.clinical_summary ?? '',
      continued_treatment_justification: sent.continued_treatment_justification ?? oldReport.continued_treatment_justification ?? '',
      plan_of_care_update: sent.plan_of_care_update ?? oldReport.plan_of_care_update ?? '',
      frequency_per_week: sent.frequency_per_week ?? null,
      duration_weeks: sent.duration_weeks ?? null,
      // The period and its visit count were worked out when the report was first signed. The
      // tracking they came from has moved on since, so they are kept; the end follows the date.
      report_period_end: !oldReport.report_period_end || day(oldReport.report_period_end) === oldDate ? newDate : oldReport.report_period_end,
    };
    next.progress_report_data = JSON.stringify(nextReport);
  } else if (old.note_type === 'discharge') {
    oldReport = parse<Record<string, any>>(old.discharge_data, {});
    const sent = parse<Record<string, any>>(data.discharge_data, {});
    nextReport = { ...oldReport, ...sent, is_standalone: oldReport.is_standalone === true };
    next.discharge_data = JSON.stringify(nextReport);
    if (oldReport.is_standalone === true) {
      // A discharge with no visit: nothing to bill, so the billing fields stay as they were.
      for (const k of ['time_in', 'time_out', 'units', 'cpt_code', 'cpt_codes', 'cpt_modifiers', 'place_of_service', 'charge_amount']) next[k] = old[k] ?? next[k];
    }
  }
  if (isReport) {
    // Only the goals already in the report can be changed, and only what the clinician writes
    // about them: the goal itself, its wording and its baseline and target stay as signed.
    const sentGoals = (Array.isArray(data.report_goals) ? data.report_goals : []) as ReportGoalFull[];
    nextGoalRows = oldGoalRows.map((row) => {
      const sent = sentGoals.find((g) => Number(g?.goal_id) === Number(row.goal_id));
      if (!sent) return row;
      const merged: ReportGoalFull = { ...row };
      for (const k of REPORT_GOAL_TEXT) if (sent[k] !== undefined) merged[k] = sent[k] == null ? '' : String(sent[k]);
      if (sent.current_numeric !== undefined) merged.current_numeric = Number(sent.current_numeric) || 0;
      return merged;
    });
    if (old.note_type === 'discharge' && nextGoalRows.some((g) => !g.status_at_report || g.status_at_report === 'progressing')) {
      throw new Error('Every goal needs a final status in a discharge summary.');
    }
  }

  const format = (db.prepare("SELECT value FROM settings WHERE key = 'note_format'").get() as any)?.value as NoteFormat | undefined;
  const sectionLabels: Record<string, string> = {};
  for (const s of NOTE_FORMAT_SECTIONS[format && NOTE_FORMAT_SECTIONS[format] ? format : 'SOAP']) {
    if (s.label !== '(unused)') sectionLabels[s.field] = s.label;
  }
  const changes = describeNoteChanges(old, next, {
    sectionLabels: sectionLabels as any,
    goalText: (goalId) => (db.prepare('SELECT goal_text FROM goals WHERE id = ?').get(goalId) as any)?.goal_text || '',
    agencyName: (entityId) => (db.prepare('SELECT name FROM contracted_entities WHERE id = ?').get(entityId) as any)?.name || 'an agency',
  });
  if (isReport) changes.push(...describeReportChanges(old.note_type, oldReport, nextReport, oldGoalRows, nextGoalRows));
  if (changes.length === 0) throw new Error('Nothing was changed, so there is nothing to amend.');

  // Same fingerprint the integrity check recomputes for a signed note.
  const hash = computeHash({ subjective: next.subjective, objective: next.objective, assessment: next.assessment, plan: next.plan });
  const earlier = isReport ? { ...old, report_goals: oldGoalRows } : old;
  let amendmentId = 0;
  const goalsFollowed: GoalFollowed[] = [];
  const goalsLeftAlone: GoalLeftAlone[] = [];

  db.transaction(() => {
    db.prepare(`
      UPDATE notes SET date_of_service=?, time_in=?, time_out=?, units=?, cpt_code=?, cpt_codes=?, cpt_modifiers=?,
        place_of_service=?, charge_amount=?, subjective=?, objective=?, assessment=?, plan=?,
        goals_addressed=?, goal_progress=?, entity_id=?, rate_override=?, rate_override_reason=?,
        patient_name=?, progress_report_data=?, discharge_data=?,
        signed_at=?, signature_image=?, signature_typed=?, content_hash=?, updated_at=CURRENT_TIMESTAMP
      WHERE id=?
    `).run(
      next.date_of_service, next.time_in, next.time_out, next.units, next.cpt_code, next.cpt_codes, next.cpt_modifiers,
      next.place_of_service, next.charge_amount, next.subjective, next.objective, next.assessment, next.plan,
      next.goals_addressed, next.goal_progress, next.entity_id, next.rate_override, next.rate_override_reason,
      next.patient_name, next.progress_report_data, next.discharge_data,
      data.signed_at, data.signature_image || '', signer, hash, id,
    );
    const info = db.prepare(`
      INSERT INTO note_amendments (note_id, amendment_type, content, original_text, reason, signed_at, signature_typed, signature_image, content_hash)
      VALUES (?, 'amendment', ?, ?, ?, ?, ?, ?, ?)
    `).run(id, JSON.stringify(changes), JSON.stringify(earlier), why, data.signed_at, signer, data.signature_image || '', hash);
    amendmentId = Number(info.lastInsertRowid);

    if (!isReport) {
      // A goal result this note no longer reports leaves that goal's trend. (Results it still
      // reports are written again by the note form, which updates them in place.)
      let stillReported: number[] = [];
      try {
        const results = JSON.parse(next.goal_progress || '{}') || {};
        stillReported = (JSON.parse(next.goals_addressed || '[]') as any[]).map(Number).filter((goalId) => goalId && results[goalId]?.value);
      } catch { /* nothing reported */ }
      const history = db.prepare(`
        SELECT id, goal_id FROM goal_progress_history
        WHERE source_document_id = ? AND source_type = 'session' AND deleted_at IS NULL
      `).all(id) as Array<{ id: number; goal_id: number }>;
      for (const entry of history) {
        if (!stillReported.includes(entry.goal_id)) {
          db.prepare("UPDATE goal_progress_history SET deleted_at = datetime('now') WHERE id = ?").run(entry.id);
        }
      }
      return;
    }

    // ── The report's goal rows: the amended ones replace them; the old ones stay, marked deleted ──
    const rowsChanged = nextGoalRows.some((row, i) => REPORT_GOAL_TEXT.some((k) => String(row[k] ?? '') !== String(oldGoalRows[i][k] ?? ''))
      || Number(row.current_numeric || 0) !== Number(oldGoalRows[i].current_numeric || 0));
    if (rowsChanged) {
      db.prepare("UPDATE progress_report_goals SET deleted_at = datetime('now') WHERE note_id = ? AND deleted_at IS NULL").run(id);
      const insert = db.prepare(`
        INSERT INTO progress_report_goals (note_id, goal_id, status_at_report, performance_data,
          clinical_notes, goal_text_snapshot, is_new_goal, is_staged_promotion, staged_goal_id,
          baseline_snapshot, target_snapshot,
          measurement_type, current_value, current_numeric, baseline_value_snapshot, target_value_snapshot)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const g of nextGoalRows) {
        insert.run(id, g.goal_id, g.status_at_report || 'progressing',
          g.performance_data || '', g.clinical_notes || '', g.goal_text_snapshot || '',
          g.is_new_goal ? 1 : 0, g.is_staged_promotion ? 1 : 0, g.staged_goal_id || null,
          g.baseline_snapshot ?? 0, g.target_snapshot ?? 0,
          g.measurement_type || '', g.current_value || '', g.current_numeric ?? 0,
          g.baseline_value_snapshot || '', g.target_value_snapshot || '');
      }
    }

    // ── Goals on the chart ──
    const laterReport = db.prepare(`
      SELECT 1 FROM progress_report_goals prg JOIN notes n ON n.id = prg.note_id
      WHERE prg.goal_id = ? AND prg.deleted_at IS NULL AND n.deleted_at IS NULL
        AND n.signed_at IS NOT NULL AND n.signed_at != '' AND n.id != ?
        AND (substr(n.date_of_service, 1, 10) > ? OR (substr(n.date_of_service, 1, 10) = ? AND n.id > ?))
      LIMIT 1
    `);
    for (let i = 0; i < nextGoalRows.length; i++) {
      const before = oldGoalRows[i];
      const after = nextGoalRows[i];
      const was = chartStatusFromReport(old.note_type, String(before.status_at_report || ''));
      const now = chartStatusFromReport(old.note_type, String(after.status_at_report || ''));
      const statusChanged = (was ?? 'active') !== (now ?? 'active');
      const metDateMoves = now === 'met' && was === 'met' && newDate !== oldDate;
      if (!statusChanged && !metDateMoves) continue;
      const goal = db.prepare('SELECT * FROM goals WHERE id = ? AND client_id = ? AND deleted_at IS NULL').get(after.goal_id, old.client_id) as any;
      if (!goal) continue;
      const goalText = String(goal.goal_text || after.goal_text_snapshot || '');
      // Still as this report left it? (Met goals also carry the report's date as their met date.)
      const asLeft = (goal.status || 'active') === (was ?? 'active') && (was !== 'met' || day(goal.met_date) === oldDate);
      if (!asLeft) {
        if (statusChanged) goalsLeftAlone.push({ goal_id: goal.id, goal_text: goalText, status_now: goal.status || 'active', why: 'changed_since' });
        continue;
      }
      if (laterReport.get(goal.id, id, oldDate, oldDate, id)) {
        if (statusChanged) goalsLeftAlone.push({ goal_id: goal.id, goal_text: goalText, status_now: goal.status || 'active', why: 'later_report' });
        continue;
      }
      const toStatus = now ?? 'active';
      const metDate = toStatus === 'met' ? newDate : was === 'met' ? null : goal.met_date ?? null;
      db.prepare('UPDATE goals SET status = ?, met_date = ? WHERE id = ?').run(toStatus, metDate, goal.id);
      if (statusChanged) goalsFollowed.push({ goal_id: goal.id, goal_text: goalText, from: goal.status || 'active', to: toStatus });
    }

    // ── The goals' trend: this report's entries follow its amended levels and date ──
    const sourceType = old.note_type === 'discharge' ? 'discharge' : 'progress_report';
    for (const g of nextGoalRows) {
      const entry = db.prepare(`
        SELECT id FROM goal_progress_history
        WHERE goal_id = ? AND source_document_id = ? AND source_type = ? AND deleted_at IS NULL
      `).get(g.goal_id, id, sourceType) as any;
      const value = String(g.current_value || '').trim();
      if (!value) {
        if (entry) db.prepare("UPDATE goal_progress_history SET deleted_at = datetime('now') WHERE id = ?").run(entry.id);
      } else if (entry) {
        db.prepare('UPDATE goal_progress_history SET value = ?, numeric_value = ?, recorded_date = ? WHERE id = ?')
          .run(value, Number(g.current_numeric) || 0, newDate, entry.id);
      } else {
        db.prepare(`
          INSERT INTO goal_progress_history
            (goal_id, client_id, recorded_date, measurement_type, value, numeric_value, instrument, source_type, source_document_id)
          VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)
        `).run(g.goal_id, old.client_id, newDate, g.measurement_type || 'percentage', value, Number(g.current_numeric) || 0, sourceType, id);
      }
    }
  })();

  return {
    amendmentId, hash, changes, clientId: old.client_id ?? null,
    previousSignedAt: old.signed_at, previousHash: old.content_hash || null,
    goalsFollowed, goalsLeftAlone,
  };
}
