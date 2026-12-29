import { isUnmarked } from '../../shared/appointmentStatus';
import type { Appointment, BasicAlerts, ComplianceAlert } from '../../shared/types';
import {
  DOC_TYPE_LABEL, loadDocumentation, shortDate,
  type DocAction, type DocType, type DocumentationData,
} from './documentationData';

/**
 * What the dashboard shows, built from the same data and rules as the
 * Documentation page (utils/documentationData.ts) so the two never disagree.
 *
 *  - My day: today's visits in time order — what kind of visit it is, where its
 *    own document stands, and what else that person still owes ("catch up").
 *  - To do: every open document, by type (rows) and by how far along it is
 *    (Not started → Draft → Ready to sign), plus the physician-signature steps.
 *  - Running out: authorizations, MD orders and charts that need a look.
 *
 * `buildDashboard` is pure (no window.api).
 */

/** How far along a document is. */
export type Stage = 'new' | 'draft' | 'sign';
export type BoardType = 'note' | 'eval' | 'recert' | 'pr';

/** One document that still needs something from you. */
export interface OpenDoc {
  key: string;
  subject: string;
  name: string;
  entityName?: string;
  type: DocType;
  stage: Stage | 'fax' | 'wait';
  /** YYYY-MM-DD, '' when there is no single date (visit-count progress reports). */
  date: string;
  /** Shown under the name: "Dec 2", "due Dec 9", "9/10 visits". */
  when: string;
  /** "4d late", "due in 5d", "at MD 16 days" … */
  age: string;
  bad: boolean;
  /** Chip text in My day: "Note 12/2", "PR", "Recert". */
  short: string;
  /** Full sentence for tooltips. */
  title: string;
  action: DocAction;
  /** Route for "open in its own window" (absent for the fax / signature-log pop-ups). */
  route?: string;
}

export type VisitKind = 'tx' | 'eval' | 'recert' | 'dc' | 'consult';

export interface DayVisit {
  key: string;
  appt: Appointment;
  time: string;
  name: string;
  /** Agency, for contract visits. */
  sub?: string;
  kind: VisitKind;
  kindLabel: string;
  /** Where today's document stands. 'off' = cancelled / no-show, 'none' = asks for nothing. */
  stage: Stage | 'done' | 'off' | 'none';
  label: string;
  title: string;
  action?: DocAction;
  route?: string;
  /** Other open documents for the same person. */
  chips: OpenDoc[];
  /** The visit happening now, or the next one up. */
  now: boolean;
}

export interface BoardRow {
  type: BoardType;
  label: string;
  total: number;
  late: number;
  cells: Record<Stage, OpenDoc[]>;
}

export interface WatchItem {
  key: string;
  kind: 'auth' | 'order' | 'chart';
  label: string;
  name: string;
  what: string;
  bad: boolean;
  to: string;
  go: string;
}

export interface DashboardData {
  today: string;
  visits: DayVisit[];
  documented: number;
  toGo: number;
  board: BoardRow[];
  md: OpenDoc[];
  total: number;
  late: number;
  /** Scheduled visits after today, by day (soonest first). */
  upcoming: Array<{ date: string; appts: Appointment[] }>;
  watch: WatchItem[];
}

const BOARD_ROWS: Array<{ type: BoardType; label: string }> = [
  { type: 'note', label: 'Notes' },
  { type: 'eval', label: 'Evaluations' },
  { type: 'recert', label: 'Recerts' },
  { type: 'pr', label: 'Progress reports' },
];
const BOARD_OF: Record<DocType, BoardType> = { note: 'note', nb: 'note', dc: 'note', eval: 'eval', recert: 'recert', pr: 'pr' };
const STAGE_NAME: Record<OpenDoc['stage'], string> = {
  new: 'not started', draft: 'draft', sign: 'ready to sign', fax: 'signed, not faxed to the MD yet', wait: 'waiting on the MD',
};
/** The word on the Today button: "Start note", "Finish eval", "Sign PR". */
const DOC_WORD: Record<DocType, string> = { note: 'note', nb: 'note', pr: 'PR', eval: 'eval', recert: 'recert', dc: 'D/C' };
const KIND_LABEL: Record<VisitKind, string> = { tx: 'Treatment', eval: 'Evaluation', recert: 'Recert', dc: 'Discharge', consult: 'Consult' };

export function formatTime(time: string | null | undefined): string {
  if (!time) return '';
  const [h, m] = time.split(':');
  const hour = parseInt(h, 10);
  if (isNaN(hour)) return '';
  return `${hour % 12 || 12}:${m || '00'} ${hour >= 12 ? 'PM' : 'AM'}`;
}

export function appointmentName(a: Appointment): string {
  if (a.entity_id != null) return a.contractor_patient_name?.trim() || a.patient_name?.trim() || 'Unnamed patient';
  return `${a.first_name || ''} ${a.last_name || ''}`.trim() || a.patient_name?.trim() || 'Unnamed';
}

/** "12/2" */
const slashDate = (iso: string) => {
  const [, m, d] = iso.slice(0, 10).split('-').map(Number);
  return m && d ? `${m}/${d}` : '';
};

function shortLabel(type: DocType, stage: OpenDoc['stage'], date: string): string {
  if (stage === 'fax') return 'Fax MD';
  if (stage === 'wait') return 'At MD';
  if (type === 'note' || type === 'nb') return `Note ${slashDate(date)}`.trim();
  return { pr: 'PR', eval: 'Eval', recert: 'Recert', dc: 'D/C' }[type];
}

/** The route a document opens at, for pop-out windows (no router state there). */
function routeOf(action: DocAction, type: DocType): string | undefined {
  if (action.kind === 'nav') return action.to;
  if (action.kind !== 'appt') return undefined;
  const a = action.appt;
  if (a.entity_id) return `/contractor-note/${a.note_id || 'new'}?appointmentId=${a.id}`;
  if (!a.client_id) return undefined;
  if (a.evaluation_id) return `/clients/${a.client_id}/eval/${a.evaluation_id}`;
  if (type === 'eval' || type === 'recert') {
    return `/clients/${a.client_id}/eval/new?type=${type === 'recert' ? 'reassessment' : 'initial'}&appointmentId=${a.id}&date=${a.scheduled_date}`;
  }
  return `/clients/${a.client_id}/note/new?appointmentId=${a.id}`;
}

const byUrgency = (a: OpenDoc, b: OpenDoc) =>
  Number(b.bad) - Number(a.bad) || (a.date || '9999').localeCompare(b.date || '9999') || a.name.localeCompare(b.name);

/** Progress reports that are due: one line per client, from the compliance counters. */
function progressReportsDue(alerts: ComplianceAlert[], hasDraft: (subject: string) => boolean, today: string): OpenDoc[] {
  const byClient = new Map<number, ComplianceAlert[]>();
  for (const a of alerts) {
    if (!a.alert_type.startsWith('progress')) continue;
    byClient.set(a.client_id, [...(byClient.get(a.client_id) || []), a]);
  }
  const out: OpenDoc[] = [];
  for (const [clientId, list] of byClient) {
    const subject = `c-${clientId}`;
    if (hasDraft(subject)) continue; // already started — it shows as a draft
    const bad = list.some((a) => a.alert_type === 'progress_overdue');
    const since = list.map((a) => /since (\d{4}-\d{2}-\d{2})/.exec(a.detail)?.[1]).find(Boolean) || '';
    const visits = list.map((a) => /^(\d+\/\d+) visits/.exec(a.detail)?.[1]).find(Boolean) || '';
    const when = since ? `due ${shortDate(since, today)}` : visits ? `${visits} visits` : bad ? 'overdue' : 'due soon';
    const action: DocAction = { kind: 'nav', to: `/clients/${clientId}/note/new?type=progress_report` };
    out.push({
      key: `pr-${clientId}`, subject, name: list[0].client_name, type: 'pr', stage: 'new', date: since, when,
      age: bad ? 'overdue' : 'due soon', bad, short: 'PR',
      title: `Progress report · ${when} — not started${bad ? ' · overdue' : ''}`,
      action, route: action.kind === 'nav' ? action.to : undefined,
    });
  }
  return out;
}

function watchItems(alerts: BasicAlerts | null, today: string): WatchItem[] {
  if (!alerts) return [];
  const out: WatchItem[] = [];
  const daysTo = (iso: string) => Math.round((Date.parse(iso.slice(0, 10) + 'T00:00:00') - Date.parse(today + 'T00:00:00')) / 86400000);

  for (const a of alerts.authorizationAlerts || []) {
    const left = a.units_approved > 0 ? a.units_approved - a.units_used : null;
    const days = a.end_date ? daysTo(a.end_date) : null;
    const parts: string[] = [];
    if (left !== null && a.units_used / a.units_approved >= 0.8) parts.push(left <= 0 ? 'no visits left' : `${left} visit${left === 1 ? '' : 's'} left`);
    if (days !== null && days <= 30) parts.push(days <= 0 ? `expired ${shortDate(a.end_date, today)}` : `ends ${shortDate(a.end_date, today)}`);
    out.push({
      key: `auth-${a.id}`, kind: 'auth', label: 'Authorization', name: a.client_name, what: parts.join(' · ') || 'running low',
      bad: (left !== null && left <= 0) || (days !== null && days <= 0), to: `/clients/${a.client_id}`, go: 'Open chart',
    });
  }
  for (const o of alerts.expiringOrders || []) {
    const days = daysTo(o.physician_order_expiration);
    out.push({
      key: `order-${o.client_id}`, kind: 'order', label: 'MD order', name: o.client_name,
      what: `${days <= 0 ? 'expired' : 'expires'} ${shortDate(o.physician_order_expiration, today)}`,
      bad: days <= 0, to: `/clients/${o.client_id}`, go: 'Open chart',
    });
  }
  for (const c of alerts.incompleteCharts || []) {
    out.push({
      key: `chart-${c.clientId}`, kind: 'chart', label: 'Chart', name: c.clientName,
      what: `missing ${c.missingFields.join(', ').toLowerCase()}`, bad: false, to: `/clients/${c.clientId}`, go: 'Fix',
    });
  }
  return out.sort((a, b) => Number(b.bad) - Number(a.bad));
}

export interface DashboardSources {
  doc: DocumentationData;
  /** Today's and later appointments, in date + time order. */
  appts: Appointment[];
  alerts: BasicAlerts | null;
  /** Minutes since midnight, local. */
  nowMinutes: number;
}

export function buildDashboard({ doc, appts, alerts, nowMinutes }: DashboardSources): DashboardData {
  const { today } = doc;
  const fmt = (iso: string) => shortDate(iso, today);

  // 1. Every open document, once.
  const open: OpenDoc[] = [];
  for (const i of doc.items) {
    if (i.complete || !i.action) continue;
    const stage: OpenDoc['stage'] = i.md ?? (i.section === 'due' ? 'new' : i.ready ? 'sign' : 'draft');
    // A recert with no visit behind it is dated by when the cert period ends.
    const when = i.key.startsWith('recert-') && !i.bad ? `due ${fmt(i.date)}` : fmt(i.date);
    const action: DocAction = i.md === 'wait' && i.action.kind === 'fax' ? { kind: 'log', evalRow: i.action.evalRow } : i.action;
    open.push({
      key: i.key, subject: i.subject, name: i.name, entityName: i.entityName, type: i.type, stage, date: i.date, when,
      age: i.age, bad: i.bad, short: shortLabel(i.type, stage, i.date),
      title: `${i.entityName ? `${i.entityName} · ` : ''}${DOC_TYPE_LABEL[i.type]} · ${when} — ${STAGE_NAME[stage]}${i.age && !i.md ? ` · ${i.age}` : ''}`,
      action, route: routeOf(action, i.type),
    });
  }
  const hasPrDraft = (subject: string) => open.some((d) => d.subject === subject && d.type === 'pr');
  open.push(...progressReportsDue(alerts?.complianceAlerts || [], hasPrDraft, today));

  // 2. My day.
  const todays = appts.filter((a) => a.scheduled_date === today);
  const minutesOf = (a: Appointment) => {
    const [h, m] = (a.scheduled_time || '').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const visits: DayVisit[] = todays.map((a) => {
    const entry = doc.byAppt.get(a.id);
    const cell = entry?.cell;
    const subject = entry?.subject || (a.client_id && !a.entity_id ? `c-${a.client_id}` : '');
    const type = cell?.docType;
    const chartless = !a.client_id && !a.entity_id;
    const kind: VisitKind = chartless ? 'consult'
      : type === 'eval' || type === 'recert' || type === 'dc' ? type
      : type ? 'tx'
      : a.session_type === 'eval' ? 'eval' : a.session_type === 'recert' ? 'recert' : 'tx';
    const word = type ? DOC_WORD[type] : 'note';
    const full = type ? DOC_TYPE_LABEL[type].toLowerCase() : 'note';

    let stage: DayVisit['stage'] = 'none';
    let label = '—';
    let title = 'Nothing to document for this visit. Click to see it on the calendar.';
    if (a.status === 'cancelled' || a.status === 'no-show') {
      stage = 'off'; label = a.status === 'cancelled' ? 'Cancelled' : 'No-show';
    } else if (a.status === 'tentative' && !type) {
      label = 'Tentative';
      title = 'Pencilled in. Change it to Scheduled, Confirmed or Attended on the calendar.';
    } else if (cell && type) {
      if (cell.state === 'done') { stage = 'done'; label = 'Signed'; title = `Open the signed ${full}`; }
      else if (cell.state === 'due' || cell.state === 'overdue') { stage = 'new'; label = `Start ${word}`; title = `Start the ${full} for this visit`; }
      else if (cell.ready) { stage = 'sign'; label = `Sign ${word}`; title = `The ${full} is filled in — open it to sign`; }
      else { stage = 'draft'; label = `Finish ${word}`; title = `Open the ${full} draft where you left off`; }
    }
    const action = stage === 'off' || stage === 'none' ? undefined : cell?.action;
    return {
      key: `appt-${a.id}`, appt: a, time: formatTime(a.scheduled_time), name: appointmentName(a),
      sub: a.entity_id != null ? a.entity_name || undefined : undefined,
      kind, kindLabel: KIND_LABEL[kind], stage, label, title, action,
      route: action && type ? routeOf(action, type) : undefined,
      chips: subject ? open.filter((d) => d.subject === subject && d.key !== cell?.itemKey && d.stage !== 'wait').sort(byUrgency) : [],
      now: false,
    };
  });
  const live = visits.filter((v) => v.stage !== 'off');
  const current = live.find((v) => minutesOf(v.appt) + (v.appt.duration_minutes || 0) > nowMinutes);
  if (current) current.now = true;

  // 3. To do board. Today's not-yet-started visits live in My day, not here.
  const inMyDay = (d: OpenDoc) => d.stage === 'new' && d.date === today && d.key.startsWith('appt-');
  const boardDocs = open.filter((d) => d.stage !== 'fax' && d.stage !== 'wait' && !inMyDay(d));
  const board: BoardRow[] = BOARD_ROWS.map(({ type, label }) => {
    const mine = boardDocs.filter((d) => BOARD_OF[d.type] === type).sort(byUrgency);
    return {
      type, label, total: mine.length, late: mine.filter((d) => d.bad).length,
      cells: {
        new: mine.filter((d) => d.stage === 'new'),
        draft: mine.filter((d) => d.stage === 'draft'),
        sign: mine.filter((d) => d.stage === 'sign'),
      },
    };
  });
  const md = open.filter((d) => d.stage === 'fax' || d.stage === 'wait')
    .sort((a, b) => Number(a.stage === 'wait') - Number(b.stage === 'wait') || byUrgency(a, b));

  // 4. The days after today.
  const upcoming: DashboardData['upcoming'] = [];
  for (const a of appts) {
    if (a.scheduled_date <= today || !isUnmarked(a.status)) continue;
    const last = upcoming[upcoming.length - 1];
    if (last && last.date === a.scheduled_date) last.appts.push(a);
    else upcoming.push({ date: a.scheduled_date, appts: [a] });
  }

  return {
    today, visits,
    documented: live.filter((v) => v.stage === 'done').length,
    toGo: live.filter((v) => v.stage === 'new' || v.stage === 'draft' || v.stage === 'sign').length,
    board, md,
    total: boardDocs.length + md.length,
    late: boardDocs.filter((d) => d.bad).length + md.filter((d) => d.bad).length,
    upcoming,
    watch: watchItems(alerts, today),
  };
}

/** Loads everything the dashboard's document cards need. */
export async function loadDashboard(): Promise<DashboardData> {
  const doc = await loadDocumentation();
  const [appts, alerts] = await Promise.all([
    (window.api.appointments.list({ startDate: doc.today }) as Promise<Appointment[]>).catch(() => [] as Appointment[]),
    // Not on every tier — the dashboard just shows less without it.
    (window.api.dashboard.getBasicAlerts() as Promise<BasicAlerts>).catch(() => null),
  ]);
  const now = new Date();
  return buildDashboard({ doc, appts, alerts, nowMinutes: now.getHours() * 60 + now.getMinutes() });
}
