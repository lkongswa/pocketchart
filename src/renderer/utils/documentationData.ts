import type { Appointment, Client, NoteFormat, UnifiedNote } from '../../shared/types';
import { addDays, RECERT_UPCOMING_WINDOW_DAYS } from '../../shared/recert';
import { evalReadyToSign, noteReadyToSign } from './signReady';

/**
 * Everything the Documentation page shows, built in one pass from the raw lists
 * (notes, evals, appointments, clients, recert dates). `buildDocumentation` is
 * pure — no window.api — so both views always agree and the rules can be tested.
 *
 * Rules, in one place:
 *  - A visit's document is "due" for 30 days after the appointment; older
 *    undocumented visits stay visible but stop asking.
 *  - Drafts and not-started documents go late after 2 days (notes) / 7 days (evals).
 *  - Cancelled and no-show appointments ask for nothing.
 *  - Only the document that governs the CURRENT certification period (the newest
 *    signed eval or re-eval) asks for the physician steps, and only when the client
 *    has a referring physician on file or a fax already went out.
 */

/** How far back the By-client view shows visits. */
export const VISIT_WINDOW_DAYS = 90;
/** How long an undocumented visit keeps asking for its document. */
export const MISSING_DOC_WINDOW_DAYS = 30;
export const NOTE_LATE_DAYS = 2;
export const EVAL_LATE_DAYS = 7;
/** A fax that has sat with the physician this long is worth chasing. */
export const MD_WAIT_LATE_DAYS = 14;
/** Completed documents shown under "All" before "show older". */
export const RECENT_SIGNED_DAYS = 7;

/** Evaluation row as returned by `evaluations:listAll`. */
export interface EvalRow {
  id: number;
  client_id: number;
  eval_date: string;
  eval_type: string | null;
  signed_at: string | null;
  /** JSON of the eval form (used to tell a finished draft from a half-written one). */
  content?: string | null;
  first_name?: string;
  last_name?: string;
  referring_physician_id?: number | null;
  referring_physician?: string | null;
  referring_fax?: string | null;
  fax_status?: string | null;
  fax_sent_at?: string | null;
  fax_received_back?: number | null;
  fax_count?: number | null;
  fax_sent_dates?: string | null;
}

/** Row from `compliance:listRecertsDue` (every tracked, active client). */
export interface RecertRow {
  client_id: number;
  next_recert_due: string;
  recert_md_signature_status?: string | null;
  recert_md_signature_sent_at?: string | null;
}

export type CellState =
  | 'done'      // complete — faded green
  | 'due'       // nothing written yet — dashed amber, click to start
  | 'overdue'   // nothing written and past its deadline — dashed red
  | 'draft'     // started, not signed
  | 'late'      // started, not signed, past its deadline
  | 'signed'    // signed — the next step (fax to MD) is yours
  | 'sent'      // faxed — waiting on the physician
  | 'skip'      // asks for nothing (no-show, cancelled, tentative, too old)
  | 'none';     // nothing to show

export type DocAction =
  | { kind: 'nav'; to: string }
  | { kind: 'appt'; appt: Appointment }
  | { kind: 'fax'; evalRow: EvalRow }
  | { kind: 'log'; evalRow: EvalRow };

export interface DocCell {
  state: CellState;
  top: string;
  text: string;
  /** Steps finished out of Signed → Sent → Received (shown only while in progress). */
  step?: 0 | 1 | 2;
  action?: DocAction;
}

export interface VisitCell {
  key: string;
  state: CellState;
  /** YYYY-MM-DD */
  date: string;
  tag?: string;
  text: string;
  action?: DocAction;
  /** Which document this visit has or needs (absent when it asks for nothing). */
  docType?: DocType;
  /** A draft with nothing missing — it only needs the signature. */
  ready?: boolean;
  /** Key of this visit's line in `items`. */
  itemKey?: string;
}

export interface ClientRow {
  key: string;
  name: string;
  /** "last first" for clients, the name as typed for contract patients. */
  sortName: string;
  clientId?: number;
  /** Contract patients with a record of their own — opens their contract chart. */
  contractorPatientId?: number;
  contract: boolean;
  entityName?: string;
  evalCell: DocCell;
  pocCell: DocCell;
  /** Newest first. */
  visits: VisitCell[];
  needs: boolean;
}

export type DocType = 'note' | 'pr' | 'eval' | 'recert' | 'dc' | 'nb';
export const DOC_TYPE_LABEL: Record<DocType, string> = {
  note: 'Daily note',
  pr: 'Progress report',
  eval: 'Evaluation',
  recert: 'Re-eval / recert',
  dc: 'Discharge',
  nb: 'Non-billing note',
};

export type NoteSection = 'due' | 'draft' | 'signed';

export interface NoteItem {
  key: string;
  /** Who it is about — matches `ClientRow.key`. */
  subject: string;
  clientId?: number;
  /** Agency, for contract patients. */
  entityName?: string;
  /** A draft with nothing missing — it only needs the signature. */
  ready?: boolean;
  /** Signed and now on the physician steps: yours to fax, or waiting on the MD. */
  md?: 'fax' | 'wait';
  section: NoteSection;
  type: DocType;
  name: string;
  /** YYYY-MM-DD shown in the Date column. */
  date: string;
  age: string;
  bad: boolean;
  /** Nothing left to do — only listed under "All". */
  complete: boolean;
  /** When it was signed (YYYY-MM-DD), for the "last 7 days" cut-off. */
  signedDate?: string;
  button?: { icon: 'plus' | 'pen' | 'fax'; label: string; solid: boolean };
  action?: DocAction;
}

export interface DocumentationData {
  today: string;
  rows: ClientRow[];
  items: NoteItem[];
  /** Every past or today appointment's box, by appointment id (for the dashboard's My day). */
  byAppt: Map<number, { cell: VisitCell; subject: string }>;
}

export interface DocSources {
  notes: UnifiedNote[];
  evals: EvalRow[];
  appts: Appointment[];
  clients: Client[];
  recerts: RecertRow[];
  /** YYYY-MM-DD, local. */
  today: string;
  /** Practice note format — decides which note sections must be filled in to sign. */
  noteFormat?: NoteFormat;
}

// ── dates ──

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function utc(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / 86400000);
}

/** "Dec 2", "Today", or "Dec 2 '25" when it isn't this year. */
export function shortDate(iso: string, today: string): string {
  if (!iso) return '';
  const d = iso.slice(0, 10);
  if (d === today) return 'Today';
  const [y, m, day] = d.split('-').map(Number);
  const base = `${MONTHS[(m || 1) - 1]} ${day}`;
  return String(y) === today.slice(0, 4) ? base : `${base} '${String(y).slice(2)}`;
}

// ── small classifiers ──

type AnyNote = UnifiedNote & { contractor_patient_id?: number | null };

const isSigned = (d: { signed_at?: string | null }) => !!d.signed_at;
const isReEval = (e: EvalRow) => e.eval_type === 'reassessment';
const isDischargeEval = (e: EvalRow) => e.eval_type === 'discharge';
const isInitialEval = (e: EvalRow) => !isReEval(e) && !isDischargeEval(e);

function noteDocType(n: AnyNote): DocType {
  switch (n.note_type) {
    case 'progress_report': return 'pr';
    case 'recertification': return 'recert';
    case 'evaluation': return 'eval';
    case 'discharge': return 'dc';
    case 'non_billing': return 'nb';
    default: return 'note';
  }
}
const evalDocType = (e: EvalRow): DocType => (isDischargeEval(e) ? 'dc' : isReEval(e) ? 'recert' : 'eval');

const lateAfter = (t: DocType) => (t === 'eval' || t === 'recert' ? EVAL_LATE_DAYS : NOTE_LATE_DAYS);

const VISIT_TAG: Record<DocType, string | undefined> = {
  note: undefined, pr: 'PR', eval: 'Eval', recert: 'Re-eval', dc: 'Discharge', nb: 'Non-billing',
};
const START_WORD: Record<DocType, string> = {
  note: 'Note', pr: 'Note', nb: 'Note', dc: 'Note', eval: 'Eval', recert: 'Re-eval',
};
const START_BUTTON: Record<DocType, string> = {
  note: 'Start note', pr: 'Start note', nb: 'Start note', dc: 'Start note', eval: 'Start eval', recert: 'Start re-eval',
};

const newest = <T,>(list: T[], date: (x: T) => string, id: (x: T) => number): T | undefined =>
  [...list].sort((a, b) => date(b).localeCompare(date(a)) || id(b) - id(a))[0];

const noteNav = (n: AnyNote): DocAction => ({
  kind: 'nav',
  to: n.source_type === 'contractor' ? `/contractor-note/${n.id}` : `/clients/${n.client_id}/note/${n.id}`,
});
const evalNav = (e: EvalRow): DocAction => ({ kind: 'nav', to: `/clients/${e.client_id}/eval/${e.id}` });

// ── physician steps (Signed → Sent → Received) ──

interface MdStatus { state: 'done' | 'signed' | 'sent'; waitDays: number; faxCount: number; failed: boolean }

/** Where a signed eval stands with the physician. `tracking` only applies to the
 *  eval governing the current cert period (that is what the manual status describes). */
function mdStatus(e: EvalRow, tracking: RecertRow | undefined, today: string): MdStatus {
  const faxCount = Number(e.fax_count || 0);
  const inFlight = !!e.fax_status && e.fax_status !== 'failed';
  const manual = tracking?.recert_md_signature_status || '';
  const received = Number(e.fax_received_back || 0) > 0 || manual === 'received';
  const sent = faxCount > 0 || inFlight || manual === 'sent';
  const hasPhysician = !!(e.referring_physician_id || (e.referring_physician || '').trim() || (e.referring_fax || '').trim());
  if (received || !(hasPhysician || sent)) return { state: 'done', waitDays: 0, faxCount, failed: false };
  if (!sent) return { state: 'signed', waitDays: 0, faxCount, failed: e.fax_status === 'failed' };
  const lastSent = (e.fax_sent_dates || '').split(',')[0] || (e.fax_sent_at || '').slice(0, 10)
    || (tracking?.recert_md_signature_sent_at || '').slice(0, 10) || (e.signed_at || '').slice(0, 10) || e.eval_date;
  return { state: 'sent', waitDays: Math.max(0, daysBetween(lastSent, today)), faxCount, failed: false };
}

const waitText = (days: number) => (days === 0 ? 'At MD · today' : `At MD · ${days} day${days === 1 ? '' : 's'}`);

// ── the build ──

interface Subject {
  key: string;
  name: string;
  sortName: string;
  client?: Client;
  contractorPatientId?: number;
  contract: boolean;
  entityName?: string;
  notes: AnyNote[];
  evals: EvalRow[];
  appts: Appointment[];
}

export function buildDocumentation(src: DocSources): DocumentationData {
  const { today } = src;
  const ago = (iso: string) => daysBetween(iso, today);
  const fmt = (iso: string) => shortDate(iso, today);
  const windowStart = addDays(today, -VISIT_WINDOW_DAYS);

  // 1. Group everything by who it is about.
  const subjects = new Map<string, Subject>();
  for (const c of src.clients) {
    subjects.set(`c-${c.id}`, {
      key: `c-${c.id}`,
      name: `${c.first_name || ''} ${c.last_name || ''}`.trim() || 'Unknown client',
      sortName: `${c.last_name || ''} ${c.first_name || ''}`.trim().toLowerCase(),
      client: c, contract: false, notes: [], evals: [], appts: [],
    });
  }
  const contractSubject = (patientId: number | null | undefined, rawName: string, entityId: number | null, entityName?: string): Subject => {
    const name = (rawName || '').trim() || 'Unknown patient';
    const key = patientId ? `p-${patientId}` : `pn-${entityId ?? 0}-${name.toLowerCase()}`;
    let s = subjects.get(key);
    if (!s) {
      s = { key, name, sortName: name.toLowerCase(), contractorPatientId: patientId || undefined, contract: true, entityName: entityName || undefined, notes: [], evals: [], appts: [] };
      subjects.set(key, s);
    }
    if (!s.entityName && entityName) s.entityName = entityName;
    return s;
  };

  for (const raw of src.notes) {
    const n = raw as AnyNote;
    if (n.source_type === 'contractor') {
      contractSubject(n.contractor_patient_id, n.contractor_patient_name || n.patient_name || '', n.entity_id, n.entity_name).notes.push(n);
    } else {
      subjects.get(`c-${n.client_id}`)?.notes.push(n); // notes of deleted clients are left out
    }
  }
  for (const e of src.evals) subjects.get(`c-${e.client_id}`)?.evals.push(e);
  for (const a of src.appts) {
    if (!a.scheduled_date || a.scheduled_date > today) continue;
    if (a.entity_id) {
      contractSubject(a.contractor_patient_id, a.contractor_patient_name || a.patient_name || '', a.entity_id, a.entity_name).appts.push(a);
    } else if (a.client_id) {
      subjects.get(`c-${a.client_id}`)?.appts.push(a);
    } // chartless consults have nothing to document against
  }
  const recertByClient = new Map<number, RecertRow>();
  for (const r of src.recerts) recertByClient.set(r.client_id, r);

  const rows: ClientRow[] = [];
  const items: NoteItem[] = [];
  const byAppt: DocumentationData['byAppt'] = new Map();

  for (const s of subjects.values()) {
    const who = { subject: s.key, clientId: s.client?.id, entityName: s.entityName };
    const noteReady = (n: AnyNote) => !isSigned(n) && noteReadyToSign(n, s.client, today, src.noteFormat);
    const evalReady = (e: EvalRow) => !isSigned(e) && evalReadyToSign(e, s.client, today);
    // An eval only counts for the current episode of care (since the last discharge).
    const episodeStart = s.notes.filter((n) => n.note_type === 'discharge').map((n) => n.date_of_service || '').sort().pop() || '';
    const inEpisode = (date: string) => date >= episodeStart;
    const contractEvalNotes = s.notes.filter((n) => n.note_type === 'evaluation' && inEpisode(n.date_of_service || ''));
    const episodeEvals = s.evals.filter((e) => !isDischargeEval(e) && inEpisode(e.eval_date || ''));
    const evalOnFileBefore = (date: string) => (s.contract
      ? contractEvalNotes.some((n) => !!n.date_of_service && n.date_of_service < date)
      : episodeEvals.some((e) => !!e.eval_date && e.eval_date < date));

    // The newest signed eval / re-eval governs the current cert period.
    const governing = newest(episodeEvals.filter(isSigned), (e) => e.eval_date || '', (e) => e.id);
    const tracking = s.client ? recertByClient.get(s.client.id) : undefined;
    const md = governing ? mdStatus(governing, tracking, today) : undefined;

    // ── visits ──
    const visits: VisitCell[] = [];
    const claimedNotes = new Set<number>();
    const claimedEvals = new Set<number>();
    const notesById = new Map(s.notes.map((n) => [n.id, n]));
    const evalsById = new Map(s.evals.map((e) => [e.id, e]));

    const noteCell = (n: AnyNote, date: string, key: string): VisitCell => {
      const t = noteDocType(n);
      const age = ago(n.date_of_service || date);
      const state: CellState = isSigned(n) ? 'done' : age > lateAfter(t) ? 'late' : 'draft';
      return { key, state, date, tag: VISIT_TAG[t], text: state === 'late' ? `Late ${age}d` : state === 'draft' ? 'Draft' : '', action: noteNav(n),
        docType: t, ready: noteReady(n), itemKey: `note-${n.id}` };
    };
    const evalCellFor = (e: EvalRow, date: string, key: string): VisitCell => {
      const t = evalDocType(e);
      const age = ago(e.eval_date || date);
      const state: CellState = isSigned(e) ? 'done' : age > EVAL_LATE_DAYS ? 'late' : 'draft';
      return { key, state, date, tag: VISIT_TAG[t], text: state === 'late' ? `Late ${age}d` : state === 'draft' ? 'Draft' : '', action: evalNav(e),
        docType: t, ready: evalReady(e), itemKey: `eval-${e.id}` };
    };

    const liveAppts = s.appts.filter((a) => a.status !== 'cancelled' && a.status !== 'no-show');
    const earliestLive = [...liveAppts].sort((a, b) =>
      a.scheduled_date.localeCompare(b.scheduled_date) || (a.scheduled_time || '').localeCompare(b.scheduled_time || ''))[0];
    const blankChart = !s.contract && s.notes.length === 0 && s.evals.length === 0;
    const hasEvalAppt = liveAppts.some((a) => a.session_type === 'eval');

    /** Missing-document cells, kept so the Evaluation / Plan-of-care cells can point at them. */
    const pending: Array<{ cell: VisitCell; type: DocType }> = [];

    for (const a of s.appts) {
      const key = `appt-${a.id}`;
      const date = a.scheduled_date;
      const add = (cell: VisitCell) => { visits.push(cell); byAppt.set(a.id, { cell, subject: s.key }); };
      if (a.status === 'cancelled' || a.status === 'no-show') {
        add({ key, state: 'skip', date, text: a.status === 'cancelled' ? 'Cancelled' : 'No-show' });
        continue;
      }

      // Linked document first, then one written for the same day without the link.
      let ev = a.evaluation_id ? evalsById.get(a.evaluation_id) : undefined;
      let note = !ev && a.note_id ? notesById.get(a.note_id) : undefined;
      if (!ev && !note) {
        note = s.notes.find((n) => n.date_of_service === date && !claimedNotes.has(n.id));
        if (!note) ev = s.evals.find((e) => e.eval_date === date && !claimedEvals.has(e.id));
      }
      if (ev) { claimedEvals.add(ev.id); add(evalCellFor(ev, date, key)); continue; }
      if (note) { claimedNotes.add(note.id); add(noteCell(note, date, key)); continue; }

      // A pencilled-in hold asks for nothing until it is given another status.
      if (a.status === 'tentative') { add({ key, state: 'skip', date, text: 'Tentative' }); continue; }

      // Nothing written. Agencies that don't want notes ask for nothing.
      if (s.contract && a.entity_requires_notes === 0) {
        add({ key, state: 'done', date, text: '' });
        continue;
      }

      // Which document does this visit need? Same reasoning as openAppointmentDoc.
      let type: DocType = 'note';
      let tag: string | undefined;
      const sessionType = a.session_type || 'visit';
      if (sessionType === 'recert' && !s.contract) type = 'recert';
      else if (sessionType === 'eval') type = evalOnFileBefore(date) ? 'note' : 'eval';
      else if (sessionType === 'visit' && blankChart && !hasEvalAppt && earliestLive?.id === a.id) { type = 'eval'; tag = 'First visit'; }

      const age = ago(date);
      const action: DocAction = { kind: 'appt', appt: a };
      if (age > MISSING_DOC_WINDOW_DAYS) {
        add({ key, state: 'skip', date, tag, text: 'No note', action });
        continue;
      }
      const cell: VisitCell = { key, state: age > lateAfter(type) ? 'overdue' : 'due', date, tag: tag ?? VISIT_TAG[type], text: START_WORD[type], action, docType: type, itemKey: key };
      add(cell);
      pending.push({ cell, type });
      items.push({
        key, ...who, section: 'due', type, name: s.name, date,
        age: age === 0 ? '' : age > lateAfter(type) ? `${age}d late` : `${age}d ago`,
        bad: age > lateAfter(type), complete: false,
        button: { icon: 'plus', label: START_BUTTON[type], solid: true }, action,
      });
    }

    // Documents written without an appointment still get a box (drafts always, signed if recent).
    for (const n of s.notes) {
      if (claimedNotes.has(n.id)) continue;
      const date = n.date_of_service || '';
      if (isSigned(n) && date < windowStart) continue;
      visits.push(noteCell(n, date, `note-${n.id}`));
    }
    for (const e of s.evals) {
      if (claimedEvals.has(e.id)) continue;
      const date = e.eval_date || '';
      if (isSigned(e) && date < windowStart) continue;
      visits.push(evalCellFor(e, date, `eval-${e.id}`));
    }
    visits.sort((a, b) => b.date.localeCompare(a.date));

    // ── Evaluation + Plan of care ──
    const draftCell = (label: string, date: string, action: DocAction): DocCell => {
      const age = ago(date);
      const late = age > EVAL_LATE_DAYS;
      return { state: late ? 'late' : 'draft', top: late ? `${label} · ${age}d late` : label, text: 'Finish draft', step: 0, action };
    };
    const mdCell = (e: EvalRow, m: MdStatus, label: string): DocCell => (m.state === 'signed'
      ? { state: 'signed', top: label, text: m.failed ? 'Fax failed · resend' : 'Fax to MD', step: 1, action: { kind: 'fax', evalRow: e } }
      : { state: 'sent', top: `${label} · faxed${m.faxCount > 1 ? ` ×${m.faxCount}` : ''}`, text: waitText(m.waitDays), step: 2, action: { kind: 'log', evalRow: e } });
    const pendingOf = (type: DocType) => pending.filter((p) => p.type === type).sort((a, b) => a.cell.date.localeCompare(b.cell.date))[0];

    let evalCell: DocCell;
    let pocCell: DocCell;

    if (s.contract) {
      const draft = newest(contractEvalNotes.filter((n) => !isSigned(n)), (n) => n.date_of_service || '', (n) => n.id);
      const signed = newest(contractEvalNotes.filter(isSigned), (n) => n.date_of_service || '', (n) => n.id);
      const want = pendingOf('eval');
      if (draft) evalCell = draftCell(fmt(draft.date_of_service), draft.date_of_service, noteNav(draft));
      else if (signed) evalCell = { state: 'done', top: `${fmt(signed.date_of_service)} · contract`, text: 'Complete', action: noteNav(signed) };
      else if (want) evalCell = { state: want.cell.state, top: 'Not on file', text: 'Eval', action: want.cell.action };
      else evalCell = { state: 'none', top: '', text: '—' };
      pocCell = { state: 'none', top: '', text: 'Agency-managed' };
    } else {
      const clientId = s.client!.id;
      const initials = episodeEvals.filter(isInitialEval);
      const draftInitial = newest(initials.filter((e) => !isSigned(e)), (e) => e.eval_date || '', (e) => e.id);
      const signedInitial = newest(initials.filter(isSigned), (e) => e.eval_date || '', (e) => e.id);
      const wantEval = pendingOf('eval');

      if (draftInitial) {
        evalCell = draftCell(fmt(draftInitial.eval_date), draftInitial.eval_date, evalNav(draftInitial));
      } else if (signedInitial) {
        evalCell = governing?.id === signedInitial.id && md && md.state !== 'done'
          ? mdCell(signedInitial, md, fmt(signedInitial.eval_date))
          : { state: 'done', top: fmt(signedInitial.eval_date), text: 'Complete', action: evalNav(signedInitial) };
      } else if (wantEval) {
        evalCell = { state: wantEval.cell.state, top: 'Not on file', text: 'Eval', action: wantEval.cell.action };
      } else {
        evalCell = { state: 'none', top: '', text: episodeEvals.length ? '—' : 'Not on file' };
      }

      const reEvalDraft = newest(episodeEvals.filter((e) => isReEval(e) && !isSigned(e)), (e) => e.eval_date || '', (e) => e.id);
      const recertNoteDraft = newest(s.notes.filter((n) => n.note_type === 'recertification' && !isSigned(n)), (n) => n.date_of_service || '', (n) => n.id);
      const wantRecert = pendingOf('recert');
      const dueDate = tracking?.next_recert_due ? tracking.next_recert_due.slice(0, 10) : '';
      const dueIn = dueDate ? daysBetween(today, dueDate) : null;
      const startReEval: DocAction = wantRecert?.cell.action ?? { kind: 'nav', to: `/clients/${clientId}/eval/new?type=reassessment` };

      if (reEvalDraft) {
        pocCell = draftCell(`Re-eval · ${fmt(reEvalDraft.eval_date)}`, reEvalDraft.eval_date, evalNav(reEvalDraft));
      } else if (recertNoteDraft) {
        pocCell = draftCell(`Recert · ${fmt(recertNoteDraft.date_of_service)}`, recertNoteDraft.date_of_service, noteNav(recertNoteDraft));
      } else if (dueIn !== null && dueIn <= RECERT_UPCOMING_WINDOW_DAYS) {
        pocCell = dueIn < 0
          ? { state: 'overdue', top: `Ended ${fmt(dueDate)} · ${-dueIn}d overdue`, text: 'Re-eval', action: startReEval }
          : { state: 'due', top: dueIn === 0 ? 'Ends today' : `Ends ${fmt(dueDate)} · ${dueIn} day${dueIn === 1 ? '' : 's'}`, text: 'Re-eval', action: startReEval };
        // One line in the By-note list — unless the recert visit itself is already listed there.
        if (!wantRecert) {
          items.push({
            key: `recert-${clientId}`, ...who, section: 'due', type: 'recert', name: s.name, date: dueDate,
            age: dueIn < 0 ? `${-dueIn}d overdue` : dueIn === 0 ? 'due today' : `due in ${dueIn}d`,
            bad: dueIn < 0, complete: false,
            button: { icon: 'plus', label: 'Start re-eval', solid: true }, action: startReEval,
          });
        }
      } else if (wantRecert) {
        pocCell = { state: wantRecert.cell.state, top: `Re-eval visit · ${fmt(wantRecert.cell.date)}`, text: 'Re-eval', action: wantRecert.cell.action };
      } else if (governing && isReEval(governing) && md && md.state !== 'done') {
        pocCell = mdCell(governing, md, `Recert · ${fmt(governing.eval_date)}`);
      } else if (governing && md?.state === 'done') {
        pocCell = dueDate
          ? { state: 'done', top: `Through ${fmt(dueDate)}`, text: 'Complete', action: evalNav(governing) }
          : isReEval(governing)
            ? { state: 'done', top: `Recert · ${fmt(governing.eval_date)}`, text: 'Complete', action: evalNav(governing) }
            : { state: 'none', top: '', text: '—' };
      } else {
        // The eval is still with the physician (its own box says so) or there is no eval yet.
        pocCell = { state: 'none', top: '', text: dueDate ? `Through ${fmt(dueDate)}` : '—' };
      }
    }

    // ── By-note lines for what already exists ──
    for (const n of s.notes) {
      const t = noteDocType(n);
      const date = n.date_of_service || '';
      if (isSigned(n)) {
        items.push({ key: `note-${n.id}`, ...who, section: 'signed', type: t, name: s.name, date, age: '', bad: false, complete: true,
          signedDate: (n.signed_at || '').slice(0, 10) || date, action: noteNav(n) });
      } else {
        const age = ago(date);
        const late = age > lateAfter(t);
        items.push({ key: `note-${n.id}`, ...who, ready: noteReady(n), section: 'draft', type: t, name: s.name, date,
          age: age <= 0 ? 'today' : late ? `${age}d late` : `${age}d ago`, bad: late, complete: false,
          button: { icon: 'pen', label: 'Finish & sign', solid: false }, action: noteNav(n) });
      }
    }
    for (const e of s.evals) {
      const t = evalDocType(e);
      const date = e.eval_date || '';
      if (!isSigned(e)) {
        const age = ago(date);
        const late = age > EVAL_LATE_DAYS;
        items.push({ key: `eval-${e.id}`, ...who, ready: evalReady(e), section: 'draft', type: t, name: s.name, date,
          age: age <= 0 ? 'today' : late ? `${age}d late` : `${age}d ago`, bad: late, complete: false,
          button: { icon: 'pen', label: 'Finish & sign', solid: false }, action: evalNav(e) });
      } else if (governing?.id === e.id && md && md.state !== 'done') {
        items.push(md.state === 'signed'
          ? { key: `eval-${e.id}`, ...who, md: 'fax', section: 'signed', type: t, name: s.name, date, age: md.failed ? 'fax failed' : 'not sent yet', bad: md.failed, complete: false,
              button: { icon: 'fax', label: 'Fax to MD', solid: false }, action: { kind: 'fax', evalRow: e } }
          : { key: `eval-${e.id}`, ...who, md: 'wait', section: 'signed', type: t, name: s.name, date,
              age: md.waitDays === 0 ? 'at MD today' : `at MD ${md.waitDays} day${md.waitDays === 1 ? '' : 's'}`, bad: md.waitDays > MD_WAIT_LATE_DAYS, complete: false,
              button: { icon: 'fax', label: 'Re-fax', solid: false }, action: { kind: 'fax', evalRow: e } });
      } else {
        items.push({ key: `eval-${e.id}`, ...who, section: 'signed', type: t, name: s.name, date, age: '', bad: false, complete: true,
          signedDate: (e.signed_at || '').slice(0, 10) || date, action: evalNav(e) });
      }
    }

    // ── the row ──
    const asks = (st: CellState) => st !== 'done' && st !== 'skip' && st !== 'none';
    const needs = asks(evalCell.state) || asks(pocCell.state) || visits.some((v) => asks(v.state));
    const recentActivity = visits.length > 0;
    const show = s.contract ? needs || recentActivity : needs || s.client!.status === 'active';
    if (show) {
      rows.push({
        key: s.key, name: s.name, sortName: s.sortName, clientId: s.client?.id, contractorPatientId: s.contractorPatientId,
        contract: s.contract, entityName: s.entityName, evalCell, pocCell, visits, needs,
      });
    }
  }

  rows.sort((a, b) => Number(b.needs) - Number(a.needs) || a.sortName.localeCompare(b.sortName));
  return { today, rows, items, byAppt };
}

/** Loads the raw lists and builds both views. Notes are required; the rest degrade quietly. */
export async function loadDocumentation(): Promise<DocumentationData> {
  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local
  const [notes, evals, appts, clients, recerts, noteFormat] = await Promise.all([
    window.api.notes.listAll() as Promise<UnifiedNote[]>,
    (window.api.evaluations.listAll() as Promise<EvalRow[]>).catch(() => [] as EvalRow[]),
    (window.api.appointments.list({ startDate: addDays(today, -VISIT_WINDOW_DAYS), endDate: today }) as Promise<Appointment[]>).catch(() => [] as Appointment[]),
    (window.api.clients.list() as Promise<Client[]>).catch(() => [] as Client[]),
    // A far-future date returns every tracked client's recert date (not on every tier).
    (window.api.compliance.listRecertsDue('9999-12-31') as Promise<RecertRow[]>).catch(() => [] as RecertRow[]),
    (window.api.settings.get('note_format') as Promise<string | null>).catch(() => null),
  ]);
  const format = noteFormat === 'DAP' || noteFormat === 'BIRP' ? noteFormat : 'SOAP';
  return buildDocumentation({ notes, evals, appts, clients, recerts, today, noteFormat: format });
}

// ── By-note sorting ──

export type SortColumn = 'type' | 'name' | 'date';
export interface SortState { column: SortColumn; dir: 'asc' | 'desc' }

export function sortItems(list: NoteItem[], sort: SortState): NoteItem[] {
  const flip = sort.dir === 'asc' ? 1 : -1;
  const by: Record<SortColumn, (a: NoteItem, b: NoteItem) => number> = {
    type: (a, b) => DOC_TYPE_LABEL[a.type].localeCompare(DOC_TYPE_LABEL[b.type]),
    name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    date: (a, b) => a.date.localeCompare(b.date),
  };
  // Ties always fall back to date (oldest first), then name — so a type or name
  // sort still reads top-to-bottom in the order things should be knocked out.
  return [...list].sort((a, b) =>
    by[sort.column](a, b) * flip || by.date(a, b) || by.name(a, b) || a.key.localeCompare(b.key));
}
