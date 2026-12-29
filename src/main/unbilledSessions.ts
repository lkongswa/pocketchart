/**
 * unbilledSessions.ts — every past session for a private-pay client that isn't on a live invoice,
 * whatever its paperwork state:
 *   - 'signed'   : a signed note (with or without a calendar appointment)
 *   - 'draft'    : an unsigned note
 *   - 'calendar' : an appointment with no note at all
 *
 * A note and its appointment are ONE session (linked by appointments.note_id, or — for notes
 * written "on the side" without a link — by the same date), so nothing can be billed twice.
 * A session counts as billed if its note OR its appointment is on a non-void, non-deleted invoice.
 */

export type SessionSource = 'signed' | 'draft' | 'calendar';

export interface UnbilledSession {
  key: string;                 // stable id for the UI: n<noteId> or a<appointmentId>
  date: string;                // YYYY-MM-DD
  time: string | null;
  source: SessionSource;
  note_id: number | null;
  appointment_id: number | null;
  appt_status: string | null;  // 'scheduled' = never marked done
  note_type: string | null;
  cpt_lines: Array<{ code: string; units: number }>; // from the note; empty for calendar-only
  payer_type: 'insurance' | 'private' | null;        // as stored on the note, else the appointment; null = follows the patient
}

const payerOf = (v: unknown): 'insurance' | 'private' | null =>
  v === 'insurance' || v === 'private' ? v : null;

const LIVE_INVOICE = "i.status != 'void' AND i.deleted_at IS NULL";

function noteCptLines(n: any): Array<{ code: string; units: number }> {
  try {
    const parsed = JSON.parse(n.cpt_codes || '[]');
    if (Array.isArray(parsed)) {
      const lines = parsed
        .filter((l: any) => l && typeof l.code === 'string' && l.code.trim())
        .map((l: any) => ({ code: l.code.trim(), units: Number(l.units) > 0 ? Number(l.units) : 1 }));
      if (lines.length) return lines;
    }
  } catch { /* fall through */ }
  return n.cpt_code ? [{ code: String(n.cpt_code).trim(), units: Number(n.units) > 0 ? Number(n.units) : 1 }] : [];
}

export function listUnbilledSessions(db: any, clientId: number): { sessions: UnbilledSession[]; suggestedCpt: string } {
  const today = (db.prepare("SELECT date('now', 'localtime') AS d").get() as any).d as string;

  // Notes already billed (directly, or through their linked appointment).
  const billedNoteIds = new Set<number>((db.prepare(`
    SELECT ii.note_id AS id FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id AND ${LIVE_INVOICE}
    WHERE ii.note_id IS NOT NULL
    UNION
    SELECT a.note_id AS id FROM appointments a
    JOIN invoice_items ii ON ii.appointment_id = a.id JOIN invoices i ON i.id = ii.invoice_id AND ${LIVE_INVOICE}
    WHERE a.note_id IS NOT NULL AND a.client_id = ?
  `).all(clientId) as any[]).map((r) => r.id));

  const billedApptIds = new Set<number>((db.prepare(`
    SELECT ii.appointment_id AS id FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id AND ${LIVE_INVOICE}
    WHERE ii.appointment_id IS NOT NULL
  `).all() as any[]).map((r) => r.id));

  const notes = (db.prepare(`
    SELECT id, date_of_service, note_type, signed_at, cpt_code, cpt_codes, units, entity_id, payer_type
    FROM notes
    WHERE client_id = ? AND deleted_at IS NULL AND (entity_id IS NULL)
      AND date_of_service IS NOT NULL AND date_of_service != '' AND date_of_service <= ?
    ORDER BY date_of_service, id
  `).all(clientId, today) as any[])
    // A discharge note with no CPT is paperwork, not a billable visit.
    .filter((n) => !(n.note_type === 'discharge' && noteCptLines(n).length === 0));

  const appts = db.prepare(`
    SELECT id, scheduled_date, scheduled_time, status, note_id, payer_type
    FROM appointments
    WHERE client_id = ? AND deleted_at IS NULL AND entity_id IS NULL AND evaluation_id IS NULL
      AND status IN ('completed', 'scheduled', 'confirmed') AND scheduled_date <= ?
    ORDER BY scheduled_date, scheduled_time, id
  `).all(clientId, today) as any[];

  const noteById = new Map(notes.map((n) => [n.id, n]));
  const unusedNotes = new Set(notes.map((n) => n.id));
  const sessions: UnbilledSession[] = [];

  const fromNote = (n: any, a: any | null): UnbilledSession => ({
    key: `n${n.id}`,
    date: n.date_of_service,
    time: a?.scheduled_time ?? null,
    source: n.signed_at ? 'signed' : 'draft',
    note_id: n.id,
    appointment_id: a?.id ?? null,
    appt_status: a?.status ?? null,
    note_type: n.note_type || null,
    cpt_lines: noteCptLines(n),
    payer_type: payerOf(n.payer_type) ?? payerOf(a?.payer_type),
  });

  // A side note for this appointment: an unlinked note on the same date. A patient can have two
  // visits in one day (one for insurance, one private pay), so prefer the note with the same payer.
  const sameDayNote = (a: any): any | undefined => {
    const sameDay = notes.filter((n) => unusedNotes.has(n.id) && n.date_of_service === a.scheduled_date);
    const isPrivate = (v: unknown) => payerOf(v) === 'private';
    return sameDay.find((n) => isPrivate(n.payer_type) === isPrivate(a.payer_type)) ?? sameDay[0];
  };

  // Pass 1: appointments explicitly linked to a note.
  const unlinkedAppts: any[] = [];
  for (const a of appts) {
    if (a.note_id) {
      if (billedNoteIds.has(a.note_id) || billedApptIds.has(a.id)) { unusedNotes.delete(a.note_id); continue; }
      const n = noteById.get(a.note_id);
      if (n && unusedNotes.has(n.id)) {
        unusedNotes.delete(n.id);
        sessions.push(fromNote(n, a));
        continue;
      }
      // Linked note was deleted (or isn't billable) — treat the visit as calendar-only below.
    }
    unlinkedAppts.push(a);
  }

  // Pass 2: appointments with no linked note — pair with an unlinked note on the same date, if any.
  for (const a of unlinkedAppts) {
    if (billedApptIds.has(a.id)) {
      // Already billed from the calendar. A same-day side note for it must not be billed again.
      const twin = sameDayNote(a);
      if (twin) unusedNotes.delete(twin.id);
      continue;
    }
    const twin = sameDayNote(a);
    if (twin) {
      unusedNotes.delete(twin.id);
      if (billedNoteIds.has(twin.id)) continue; // billed via the note
      sessions.push(fromNote(twin, a));
    } else {
      sessions.push({
        key: `a${a.id}`, date: a.scheduled_date, time: a.scheduled_time ?? null, source: 'calendar',
        note_id: null, appointment_id: a.id, appt_status: a.status, note_type: null, cpt_lines: [],
        payer_type: payerOf(a.payer_type),
      });
    }
  }

  // Pass 3: notes with no appointment at all.
  for (const id of unusedNotes) {
    if (billedNoteIds.has(id)) continue;
    sessions.push(fromNote(noteById.get(id), null));
  }

  sessions.sort((x, y) => x.date.localeCompare(y.date) || (x.time || '').localeCompare(y.time || ''));

  const client = db.prepare('SELECT default_cpt_code FROM clients WHERE id = ?').get(clientId) as any;
  let suggestedCpt: string = client?.default_cpt_code || '';
  if (!suggestedCpt) {
    const last = db.prepare(`
      SELECT ii.cpt_code FROM invoice_items ii
      JOIN invoices i ON i.id = ii.invoice_id AND ${LIVE_INVOICE}
      WHERE i.client_id = ? AND ii.cpt_code IS NOT NULL AND ii.cpt_code != ''
      ORDER BY ii.service_date DESC, ii.id DESC LIMIT 1
    `).get(clientId) as any;
    suggestedCpt = last?.cpt_code || '';
  }
  return { sessions, suggestedCpt };
}
