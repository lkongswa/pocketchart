/**
 * Brings events read from a calendar (see icsParse.ts) into PocketChart. One way only:
 * nothing is ever written back to Google or any other calendar.
 *
 * Rules:
 *  - A guest email that matches exactly one client → the event becomes a visit for that client
 *    by itself. If that client already has an unlinked visit within 30 minutes on that day, the
 *    event is linked to it instead of making a second one.
 *  - Anything else waits as 'pending' for the user: make it a visit, make it a (non-client)
 *    event, link it to an existing visit, or ignore it.
 *  - When the calendar changes a placed event, the visit or event follows — but only the parts
 *    the calendar changed, and only while the visit is still 'scheduled' with no note. Edits made
 *    in PocketChart stay until the calendar itself changes that event again.
 *  - Cancelled in (or deleted from) the calendar → a scheduled visit is marked cancelled; an
 *    event is removed; a pending one disappears.
 *  - Deleting a placed visit or event in PocketChart means "stop importing this one".
 *  - All-day events (holidays, birthdays, out of office) are skipped.
 *  - Overlaps with other visits are flagged for the user; nothing is moved or dropped.
 */
import type Database from 'better-sqlite3';
import type { IcsInstance } from './icsParse';
import { isUnmarked } from '../../shared/appointmentStatus';

type Db = Database.Database;

export interface ApplySummary {
  seen: number;
  added: number;
  autoVisits: number;
  linkedExisting: number;
  updated: number;
  cancelled: number;
  /** Pending rows created by this run (the user has something new to look at). */
  newPending: number;
  /** Rows that started overlapping another visit in this run. */
  newOverlaps: number;
}

export interface ApplyOptions {
  windowStartMs: number;
  windowEndMs: number;
  /** True for a calendar address (the feed is the whole picture, so missing events were deleted). False for a one-off file. */
  complete: boolean;
  nowMs?: number;
  /**
   * The calendar owner's email (see calendarOwner). Only events the owner organized are placed by
   * themselves or update a visit's video link: an invite from someone else that lists a client as a
   * guest waits for a look, so a stranger can't put a visit, or a link, in front of a client.
   */
  ownerEmail?: string | null;
}

/**
 * Whose calendar this is, from what the user gave or Google wrote, never from the events themselves:
 * Google's secret address holds the owner's email (/calendar/ical/<email>/private-…), and Google names
 * a person's main calendar after it (X-WR-CALNAME). Unknown → null, and then every event that names
 * an organizer waits for a look.
 */
export function calendarOwner(calendarName: string, feedUrl?: string | null): string | null {
  const isEmail = (v: string) => /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v);
  const m = /\/calendar\/ical\/([^/]+)\/(?:private|public)/i.exec(feedUrl || '');
  if (m) {
    let fromUrl = '';
    try { fromUrl = decodeURIComponent(m[1]).trim().toLowerCase(); } catch { /* leave empty */ }
    if (isEmail(fromUrl)) return fromUrl;
  }
  const named = (calendarName || '').trim().toLowerCase();
  return isEmail(named) ? named : null;
}

/**
 * The owner made this event. One that names no organizer is a plain event of one's own: an invite
 * from someone else always names them.
 */
function ownerMade(inst: { organizerEmail?: string }, ownerEmail: string | null | undefined): boolean {
  if (!inst.organizerEmail) return true;
  return !!ownerEmail && inst.organizerEmail === ownerEmail;
}

interface ExtRow {
  id: number;
  calendar_id: number;
  uid: string;
  instance_key: string;
  start_ms: number;
  start_date: string;
  start_time: string;
  duration_minutes: number;
  title: string;
  location: string;
  meeting_link: string | null;
  guests: string;
  cancelled: number;
  content_hash: string | null;
  applied_hash: string | null;
  state: string;
  appointment_id: number | null;
  block_id: number | null;
  overlap: number;
  overlap_ok: number;
}

const toMin = (t: string) => {
  const [h, m] = (t || '00:00').split(':').map((x) => parseInt(x, 10) || 0);
  return h * 60 + m;
};

/** The one client whose email matches a guest, or null when none or several do. */
export function matchClientByGuests(db: Db, guests: Array<{ email: string }>): number | null {
  const ids = new Set<number>();
  const stmt = db.prepare("SELECT id FROM clients WHERE deleted_at IS NULL AND LOWER(TRIM(COALESCE(email, ''))) = ?");
  for (const g of guests) {
    const email = (g.email || '').trim().toLowerCase();
    if (!email) continue;
    for (const r of stmt.all(email) as Array<{ id: number }>) ids.add(r.id);
  }
  return ids.size === 1 ? [...ids][0] : null;
}

/** An unlinked, not-cancelled visit on that date: for this client within 30 minutes, or (no client) at the exact same time. */
function findSameVisit(db: Db, date: string, time: string, clientId: number | null): { id: number; meeting_link: string | null } | null {
  const rows = db.prepare(`
    SELECT a.id, a.client_id, a.scheduled_time, a.meeting_link FROM appointments a
    WHERE a.deleted_at IS NULL AND COALESCE(a.status, '') != 'cancelled' AND a.scheduled_date = ?
      AND NOT EXISTS (SELECT 1 FROM external_events x WHERE x.appointment_id = a.id AND x.state = 'visit')
  `).all(date) as Array<{ id: number; client_id: number | null; scheduled_time: string; meeting_link: string | null }>;
  const t = toMin(time);
  if (clientId) {
    const hit = rows
      .filter((r) => r.client_id === clientId && Math.abs(toMin(r.scheduled_time) - t) <= 30)
      .sort((a, b) => Math.abs(toMin(a.scheduled_time) - t) - Math.abs(toMin(b.scheduled_time) - t))[0];
    return hit ? { id: hit.id, meeting_link: hit.meeting_link } : null;
  }
  const exact = rows.filter((r) => toMin(r.scheduled_time) === t);
  return exact.length === 1 ? { id: exact[0].id, meeting_link: exact[0].meeting_link } : null;
}

/** Other not-cancelled visits whose time range crosses this one. */
export function overlappingVisits(db: Db, date: string, time: string, duration: number, excludeApptId: number | null): number[] {
  const start = toMin(time);
  const end = start + Math.max(1, duration);
  const rows = db.prepare(`
    SELECT id, scheduled_time, duration_minutes FROM appointments
    WHERE deleted_at IS NULL AND COALESCE(status, '') != 'cancelled' AND scheduled_date = ?
  `).all(date) as Array<{ id: number; scheduled_time: string; duration_minutes: number }>;
  return rows
    .filter((r) => r.id !== excludeApptId)
    .filter((r) => {
      const s = toMin(r.scheduled_time);
      return s < end && s + (r.duration_minutes || 60) > start;
    })
    .map((r) => r.id);
}

function createVisit(db: Db, clientId: number, inst: { startDate: string; startTime: string; durationMinutes: number; meetingLink: string | null }): number {
  const res = db.prepare(`
    INSERT INTO appointments (client_id, scheduled_date, scheduled_time, duration_minutes, status, visit_type, session_type, meeting_link, location_note)
    VALUES (?, ?, ?, ?, 'scheduled', ?, 'visit', ?, '')
  `).run(clientId, inst.startDate, inst.startTime, inst.durationMinutes, inst.meetingLink ? 'T' : 'O', inst.meetingLink);
  return Number(res.lastInsertRowid);
}

/** Re-check one row's overlap flag. Returns true if it newly overlaps. */
export function refreshOverlap(db: Db, rowId: number): boolean {
  const row = db.prepare('SELECT * FROM external_events WHERE id = ?').get(rowId) as ExtRow | undefined;
  if (!row) return false;
  let overlap = 0;
  if (row.state === 'pending' && !row.cancelled) {
    overlap = overlappingVisits(db, row.start_date, row.start_time, row.duration_minutes, row.appointment_id).length ? 1 : 0;
  } else if (row.state === 'visit' && row.appointment_id) {
    const a = db.prepare("SELECT scheduled_date, scheduled_time, duration_minutes, status FROM appointments WHERE id = ? AND deleted_at IS NULL").get(row.appointment_id) as any;
    if (a && a.status !== 'cancelled') overlap = overlappingVisits(db, a.scheduled_date, a.scheduled_time, a.duration_minutes, row.appointment_id).length ? 1 : 0;
  }
  if (overlap !== row.overlap) {
    db.prepare('UPDATE external_events SET overlap = ?, overlap_ok = CASE WHEN ? = 1 THEN 0 ELSE overlap_ok END WHERE id = ?').run(overlap, overlap, rowId);
  }
  return overlap === 1 && row.overlap === 0;
}

/** Try to place a pending row on its own (guest email match). Returns what happened. */
function autoPlace(db: Db, rowId: number, inst: IcsInstance, ownerEmail: string | null | undefined): 'auto' | 'linked' | null {
  if (inst.cancelled) return null;
  // An invite from someone else is never placed by itself, whoever it lists as guests.
  const clientId = ownerMade(inst, ownerEmail) ? matchClientByGuests(db, inst.guests) : null;
  if (!clientId) {
    const same = findSameVisit(db, inst.startDate, inst.startTime, null);
    db.prepare('UPDATE external_events SET suggested_appointment_id = ? WHERE id = ?').run(same?.id ?? null, rowId);
    return null;
  }
  const same = findSameVisit(db, inst.startDate, inst.startTime, clientId);
  if (same) {
    if (!same.meeting_link && inst.meetingLink) db.prepare('UPDATE appointments SET meeting_link = ? WHERE id = ?').run(inst.meetingLink, same.id);
    db.prepare("UPDATE external_events SET state = 'visit', appointment_id = ?, auto_linked = 1, applied_hash = content_hash WHERE id = ?").run(same.id, rowId);
    return 'linked';
  }
  const apptId = createVisit(db, clientId, inst);
  db.prepare("UPDATE external_events SET state = 'visit', appointment_id = ?, auto_linked = 1, applied_hash = content_hash WHERE id = ?").run(apptId, rowId);
  return 'auto';
}

/** The calendar cancelled or deleted this event. */
function applyCancel(db: Db, row: ExtRow, summary: ApplySummary): void {
  if (row.state === 'visit' && row.appointment_id) {
    const a = db.prepare('SELECT status, note_id, evaluation_id FROM appointments WHERE id = ? AND deleted_at IS NULL').get(row.appointment_id) as any;
    if (a && isUnmarked(a.status) && !a.note_id && !a.evaluation_id) {
      db.prepare("UPDATE appointments SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP, cancellation_reason = 'Cancelled in the connected calendar' WHERE id = ?").run(row.appointment_id);
      summary.cancelled++;
    }
  } else if (row.state === 'event' && row.block_id) {
    db.prepare('DELETE FROM calendar_blocks WHERE id = ?').run(row.block_id);
    db.prepare("UPDATE external_events SET state = 'removed', block_id = NULL WHERE id = ?").run(row.id);
    summary.cancelled++;
  } else if (row.state === 'pending') {
    db.prepare("UPDATE external_events SET state = 'removed' WHERE id = ?").run(row.id);
  }
}

export function applyInstances(db: Db, calendarId: number, instances: IcsInstance[], opts: ApplyOptions): ApplySummary {
  const summary: ApplySummary = { seen: 0, added: 0, autoVisits: 0, linkedExisting: 0, updated: 0, cancelled: 0, newPending: 0, newOverlaps: 0 };
  const now = opts.nowMs ?? Date.now();
  const runStamp = new Date(now).toISOString();
  const touched = new Set<number>();

  const getRow = db.prepare('SELECT * FROM external_events WHERE calendar_id = ? AND uid = ? AND instance_key = ?');
  const insert = db.prepare(`
    INSERT INTO external_events (calendar_id, uid, instance_key, start_ms, start_date, start_time, duration_minutes, title, location,
      meeting_link, guests, cancelled, content_hash, applied_hash, state, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `);
  const refresh = db.prepare(`
    UPDATE external_events SET start_ms = ?, start_date = ?, start_time = ?, duration_minutes = ?, title = ?, location = ?,
      meeting_link = ?, guests = ?, cancelled = ?, content_hash = ?, last_seen_at = ? WHERE id = ?
  `);

  const run = db.transaction(() => {
    for (const inst of instances) {
      if (inst.allDay) continue;
      summary.seen++;
      const existing = getRow.get(calendarId, inst.uid, inst.instanceKey) as ExtRow | undefined;

      if (!existing) {
        if (inst.cancelled) continue;
        const res = insert.run(calendarId, inst.uid, inst.instanceKey, inst.startMs, inst.startDate, inst.startTime, inst.durationMinutes,
          inst.title, inst.location, inst.meetingLink, JSON.stringify(inst.guests), 0, inst.contentHash, inst.contentHash, runStamp);
        const rowId = Number(res.lastInsertRowid);
        touched.add(rowId);
        summary.added++;
        const placed = autoPlace(db, rowId, inst, opts.ownerEmail);
        if (placed === 'auto') summary.autoVisits++;
        else if (placed === 'linked') summary.linkedExisting++;
        else summary.newPending++;
        continue;
      }

      touched.add(existing.id);
      refresh.run(inst.startMs, inst.startDate, inst.startTime, inst.durationMinutes, inst.title, inst.location, inst.meetingLink,
        JSON.stringify(inst.guests), inst.cancelled ? 1 : 0, inst.contentHash, runStamp, existing.id);
      if (existing.applied_hash === inst.contentHash) continue;

      // The calendar changed this event since we last applied it.
      if (inst.cancelled) {
        applyCancel(db, existing, summary);
      } else if (existing.state === 'visit') {
        const a = existing.appointment_id
          ? db.prepare('SELECT * FROM appointments WHERE id = ? AND deleted_at IS NULL').get(existing.appointment_id) as any
          : null;
        if (!a) {
          db.prepare("UPDATE external_events SET state = 'ignored', appointment_id = NULL WHERE id = ?").run(existing.id);
        } else if (isUnmarked(a.status) && !a.note_id && !a.evaluation_id) {
          const sets: string[] = [];
          const vals: any[] = [];
          if (inst.startDate !== existing.start_date) { sets.push('scheduled_date = ?'); vals.push(inst.startDate); }
          if (inst.startTime !== existing.start_time) { sets.push('scheduled_time = ?'); vals.push(inst.startTime); }
          if (inst.durationMinutes !== existing.duration_minutes) { sets.push('duration_minutes = ?'); vals.push(inst.durationMinutes); }
          // A new link replaces only the one the calendar gave before (never one typed in PocketChart),
          // and only from an event the owner made.
          if (inst.meetingLink && inst.meetingLink !== (existing.meeting_link || null) && ownerMade(inst, opts.ownerEmail)
            && (!a.meeting_link || a.meeting_link === existing.meeting_link)) { sets.push('meeting_link = ?'); vals.push(inst.meetingLink); }
          if (sets.length) {
            db.prepare(`UPDATE appointments SET ${sets.join(', ')} WHERE id = ?`).run(...vals, a.id);
            summary.updated++;
          }
        }
      } else if (existing.state === 'event') {
        const b = existing.block_id ? db.prepare('SELECT * FROM calendar_blocks WHERE id = ?').get(existing.block_id) as any : null;
        if (!b) {
          db.prepare("UPDATE external_events SET state = 'ignored', block_id = NULL WHERE id = ?").run(existing.id);
        } else {
          const sets: string[] = [];
          const vals: any[] = [];
          if (inst.startDate !== existing.start_date) { sets.push('scheduled_date = ?'); vals.push(inst.startDate); }
          if (inst.startTime !== existing.start_time) { sets.push('scheduled_time = ?'); vals.push(inst.startTime); }
          if (inst.durationMinutes !== existing.duration_minutes) { sets.push('duration_minutes = ?'); vals.push(inst.durationMinutes); }
          if (inst.title && inst.title !== existing.title) { sets.push('title = ?'); vals.push(inst.title); }
          if (inst.meetingLink && inst.meetingLink !== existing.meeting_link) { sets.push('meeting_link = ?'); vals.push(inst.meetingLink); }
          if (sets.length) {
            db.prepare(`UPDATE calendar_blocks SET ${sets.join(', ')} WHERE id = ?`).run(...vals, b.id);
            summary.updated++;
          }
        }
      } else if (existing.state === 'removed' && existing.cancelled && !existing.appointment_id && !existing.block_id) {
        // Un-cancelled in the calendar before it was ever placed: back to the list.
        db.prepare("UPDATE external_events SET state = 'pending' WHERE id = ?").run(existing.id);
        summary.newPending++;
      }
      if (db.prepare('SELECT state FROM external_events WHERE id = ?').pluck().get(existing.id) === 'pending') {
        const placed = autoPlace(db, existing.id, inst, opts.ownerEmail);
        if (placed === 'auto') summary.autoVisits++;
        else if (placed === 'linked') summary.linkedExisting++;
        else if (existing.state === 'pending' && !inst.cancelled) summary.updated++; // a waiting card moved or was renamed
      }
      db.prepare('UPDATE external_events SET applied_hash = ? WHERE id = ?').run(inst.contentHash, existing.id);
    }

    // A calendar address is the whole picture: events we placed before that are now missing
    // were deleted there. Only look inside the window, and never at the past.
    if (opts.complete) {
      const gone = db.prepare(`
        SELECT * FROM external_events
        WHERE calendar_id = ? AND state IN ('pending', 'visit', 'event') AND cancelled = 0
          AND start_ms >= ? AND start_ms <= ? AND start_ms >= ?
      `).all(calendarId, opts.windowStartMs, opts.windowEndMs, now) as ExtRow[];
      for (const row of gone) {
        if (touched.has(row.id)) continue;
        db.prepare('UPDATE external_events SET cancelled = 1, applied_hash = NULL WHERE id = ?').run(row.id);
        applyCancel(db, row, summary);
      }
    }

    // Overlap flags for everything still waiting or placed as a visit, from now on.
    const live = db.prepare(`
      SELECT id FROM external_events WHERE calendar_id = ? AND state IN ('pending', 'visit') AND start_ms >= ?
    `).all(calendarId, now - 86400000) as Array<{ id: number }>;
    for (const r of live) if (refreshOverlap(db, r.id)) summary.newOverlaps++;
  });
  run();
  return summary;
}

/** What the "From your calendar" list shows: waiting events, and placed visits that overlap
 *  another visit right now (checked live, so moving a visit clears it at once). */
export function reviewRows(db: Db, nowMs = Date.now()): any[] {
  const rows = db.prepare(`
    SELECT x.id, x.calendar_id, x.start_date, x.start_time, x.duration_minutes, x.title, x.location, x.meeting_link, x.guests,
      x.state, x.appointment_id, x.suggested_appointment_id, x.overlap, x.auto_linked,
      a.scheduled_date AS appt_date, a.scheduled_time AS appt_time, a.duration_minutes AS appt_duration,
      c.first_name, c.last_name
    FROM external_events x
    LEFT JOIN appointments a ON a.id = x.appointment_id AND a.deleted_at IS NULL AND COALESCE(a.status, '') != 'cancelled'
    LEFT JOIN clients c ON c.id = a.client_id
    WHERE x.cancelled = 0 AND (
      (x.state = 'pending' AND x.start_ms >= ?)
      OR (x.state = 'visit' AND x.overlap_ok = 0 AND a.id IS NOT NULL AND a.scheduled_date >= ?)
    )
    ORDER BY x.start_ms
  `).all(nowMs - 14 * 86400000, new Date(nowMs - 86400000).toISOString().slice(0, 10)) as any[];
  const out: any[] = [];
  for (const r of rows) {
    const overlaps = r.state === 'visit'
      ? overlappingVisits(db, r.appt_date, r.appt_time, r.appt_duration, r.appointment_id).length
      : overlappingVisits(db, r.start_date, r.start_time, r.duration_minutes, null).length;
    if (r.state === 'visit' && overlaps === 0) continue;
    let guests: any[] = [];
    try { guests = JSON.parse(r.guests || '[]'); } catch { /* keep empty */ }
    out.push({ ...r, guests, overlap: overlaps > 0 ? 1 : 0, overlaps });
  }
  return out;
}

export function reviewCount(db: Db, nowMs = Date.now()): number {
  return reviewRows(db, nowMs).length;
}
