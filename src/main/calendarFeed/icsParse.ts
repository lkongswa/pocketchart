/**
 * Reads an iCalendar (.ics) file or feed — Google Calendar's "secret address in iCal format",
 * an exported .ics, Outlook or Apple feeds — and turns it into a flat list of event instances
 * inside a date window, in the PC's own time zone.
 *
 * Pure: no Electron, no database. Covered by test/ics-import.check.js.
 *
 * Handles: folded lines, escaped text, UTC / TZID / floating / all-day times, DTEND or DURATION,
 * repeating events (RRULE with DAILY/WEEKLY/MONTHLY/YEARLY, INTERVAL, COUNT, UNTIL, BYDAY with
 * or without a position, BYMONTHDAY, BYMONTH), EXDATE, RDATE, moved or cancelled single
 * instances (RECURRENCE-ID), guests (ATTENDEE), and video links (Google Meet, Zoom, Teams, …).
 */

export interface IcsGuest {
  email: string;
  name: string;
}

export interface IcsInstance {
  uid: string;
  /** '' for a one-off event; the original start (UTC ISO, or YYYY-MM-DD) for one instance of a repeating event. */
  instanceKey: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  /** In the output time zone (the PC's, unless a test passes another). */
  startDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  durationMinutes: number;
  title: string;
  location: string;
  meetingLink: string | null;
  guests: IcsGuest[];
  organizerEmail: string;
  cancelled: boolean;
  /** Changes whenever anything PocketChart copies from the event changes. */
  contentHash: string;
  /** The repeat rule used parts we don't expand; only the listed dates were used. */
  approximate?: boolean;
}

export interface IcsReadResult {
  calendarName: string;
  instances: IcsInstance[];
  /** VEVENTs found (before expanding repeats). */
  eventCount: number;
}

// ── Lines and properties ────────────────────────────────────────────────

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

function parseLine(line: string): Prop | null {
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (ch === ':' && !inQuote) { colon = i; break; }
  }
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const parts: string[] = [];
  let cur = '';
  inQuote = false;
  for (const ch of head) {
    if (ch === '"') { inQuote = !inQuote; continue; }
    if (ch === ';' && !inQuote) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur);
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1);
  }
  return { name: parts[0].toUpperCase(), params, value };
}

function unescapeText(v: string): string {
  return v.replace(/\\([\\;,nN])/g, (_m, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

// ── Time zones ──────────────────────────────────────────────────────────

/** Windows zone names Outlook puts in TZID, mapped to IANA names. */
const WINDOWS_ZONES: Record<string, string> = {
  'pacific standard time': 'America/Los_Angeles',
  'mountain standard time': 'America/Denver',
  'us mountain standard time': 'America/Phoenix',
  'central standard time': 'America/Chicago',
  'eastern standard time': 'America/New_York',
  'us eastern standard time': 'America/Indiana/Indianapolis',
  'alaskan standard time': 'America/Anchorage',
  'hawaiian standard time': 'Pacific/Honolulu',
  'atlantic standard time': 'America/Halifax',
  'utc': 'UTC',
  'gmt standard time': 'Europe/London',
};

const zoneCache = new Map<string, string | null>();
function resolveZone(tzid: string | undefined): string | null {
  if (!tzid) return null;
  const key = tzid.replace(/^\/+/, '').trim();
  if (zoneCache.has(key)) return zoneCache.get(key)!;
  let zone: string | null = WINDOWS_ZONES[key.toLowerCase()] || key;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    zone = null;
  }
  zoneCache.set(key, zone);
  return zone;
}

interface Wall { y: number; mo: number; d: number; h: number; mi: number; s: number }

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function wallIn(ms: number, zone: string | null): Wall {
  if (!zone) {
    const dt = new Date(ms);
    return { y: dt.getFullYear(), mo: dt.getMonth() + 1, d: dt.getDate(), h: dt.getHours(), mi: dt.getMinutes(), s: dt.getSeconds() };
  }
  let f = fmtCache.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    fmtCache.set(zone, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return { y: p.year, mo: p.month, d: p.day, h: p.hour % 24, mi: p.minute, s: p.second };
}

/** A wall-clock time in a zone (null = the PC's zone) → UTC milliseconds. */
function wallToMs(w: Wall, zone: string | null): number {
  if (!zone) return new Date(w.y, w.mo - 1, w.d, w.h, w.mi, w.s).getTime();
  const asUtc = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  const offsetAt = (ms: number) => {
    const x = wallIn(ms, zone);
    return Date.UTC(x.y, x.mo - 1, x.d, x.h, x.mi, x.s) - ms;
  };
  let ms = asUtc - offsetAt(asUtc);
  const second = asUtc - offsetAt(ms);
  if (second !== ms) ms = second;
  return ms;
}

// ── Date values ─────────────────────────────────────────────────────────

interface IcsTime {
  allDay: boolean;
  wall: Wall;
  /** null = floating or all-day (read in the calendar's default zone). */
  zone: string | null;
  utc: boolean;
}

function parseIcsTime(value: string, params: Record<string, string>, defaultZone: string | null): IcsTime | null {
  const v = value.trim();
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const wall: Wall = { y: +m[1], mo: +m[2], d: +m[3], h: m[4] ? +m[4] : 0, mi: m[5] ? +m[5] : 0, s: m[6] ? +m[6] : 0 };
  if (!m[4] || params.VALUE === 'DATE') return { allDay: true, wall, zone: defaultZone, utc: false };
  if (m[7]) return { allDay: false, wall, zone: 'UTC', utc: true };
  const zone = resolveZone(params.TZID) ?? defaultZone;
  return { allDay: false, wall, zone, utc: false };
}

function timeToMs(t: IcsTime): number {
  return wallToMs(t.wall, t.utc ? 'UTC' : t.zone);
}

function parseDuration(v: string): number | null {
  const m = v.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const mins = (+(m[2] || 0)) * 7 * 1440 + (+(m[3] || 0)) * 1440 + (+(m[4] || 0)) * 60 + (+(m[5] || 0)) + (+(m[6] || 0)) / 60;
  return sign * mins * 60000;
}

// ── Calendar arithmetic on plain dates (no time zones involved) ─────────

function dayNumber(y: number, mo: number, d: number): number {
  return Math.floor(Date.UTC(y, mo - 1, d) / 86400000);
}
function fromDayNumber(n: number): { y: number; mo: number; d: number } {
  const dt = new Date(n * 86400000);
  return { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}
function weekday(n: number): number {
  return (new Date(n * 86400000).getUTCDay()); // 0 = Sunday
}
function daysInMonth(y: number, mo: number): number {
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

const DAY_CODES: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

interface Rule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  count: number | null;
  untilMs: number | null;
  byDay: Array<{ pos: number; day: number }>;
  byMonthDay: number[];
  byMonth: number[];
  wkst: number;
  unsupported: boolean;
}

function parseRule(v: string, defaultZone: string | null): Rule | null {
  const parts: Record<string, string> = {};
  for (const kv of v.split(';')) {
    const eq = kv.indexOf('=');
    if (eq > 0) parts[kv.slice(0, eq).toUpperCase()] = kv.slice(eq + 1);
  }
  const freq = parts.FREQ as Rule['freq'];
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;
  let untilMs: number | null = null;
  if (parts.UNTIL) {
    const t = parseIcsTime(parts.UNTIL, {}, defaultZone);
    if (t) {
      // A date-only UNTIL includes that whole day.
      untilMs = t.allDay ? wallToMs({ ...t.wall, h: 23, mi: 59, s: 59 }, defaultZone) : timeToMs(t);
    }
  }
  const byDay = (parts.BYDAY || '').split(',').filter(Boolean).map((tok) => {
    const m = tok.trim().toUpperCase().match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/);
    return m ? { pos: m[1] ? parseInt(m[1], 10) : 0, day: DAY_CODES[m[2]] } : null;
  }).filter((x): x is { pos: number; day: number } => !!x);
  const nums = (s?: string) => (s || '').split(',').map((x) => parseInt(x, 10)).filter((n) => !isNaN(n) && n !== 0);
  const unsupported = ['BYSETPOS', 'BYHOUR', 'BYMINUTE', 'BYSECOND', 'BYWEEKNO', 'BYYEARDAY'].some((k) => k in parts);
  return {
    freq,
    interval: Math.max(1, parseInt(parts.INTERVAL || '1', 10) || 1),
    count: parts.COUNT ? Math.max(1, parseInt(parts.COUNT, 10) || 1) : null,
    untilMs,
    byDay,
    byMonthDay: nums(parts.BYMONTHDAY),
    byMonth: nums(parts.BYMONTH),
    wkst: DAY_CODES[(parts.WKST || 'MO').toUpperCase()] ?? 1,
    unsupported,
  };
}

/** Days (as day numbers) of one month that the rule's BYDAY / BYMONTHDAY pick. */
function monthDays(y: number, mo: number, rule: Rule, startDay: number): number[] {
  const first = dayNumber(y, mo, 1);
  const len = daysInMonth(y, mo);
  const out = new Set<number>();
  if (rule.byMonthDay.length) {
    for (const md of rule.byMonthDay) {
      const d = md > 0 ? md : len + md + 1;
      if (d >= 1 && d <= len) out.add(first + d - 1);
    }
  }
  if (rule.byDay.length) {
    for (const { pos, day } of rule.byDay) {
      const all: number[] = [];
      for (let i = 0; i < len; i++) if (weekday(first + i) === day) all.push(first + i);
      if (pos === 0) all.forEach((n) => out.add(n));
      else {
        const pick = pos > 0 ? all[pos - 1] : all[all.length + pos];
        if (pick !== undefined) out.add(pick);
      }
    }
    // BYMONTHDAY + BYDAY together means both must hold.
    if (rule.byMonthDay.length) {
      const md = new Set<number>();
      for (const n of out) {
        const d = n - first + 1;
        if (rule.byMonthDay.some((x) => (x > 0 ? x : len + x + 1) === d)) md.add(n);
      }
      return [...md].sort((a, b) => a - b);
    }
  }
  if (!rule.byMonthDay.length && !rule.byDay.length) {
    const sd = fromDayNumber(startDay).d;
    if (sd <= len) out.add(first + sd - 1);
  }
  return [...out].sort((a, b) => a - b);
}

/** The dates (day numbers, wall-clock in the event's zone) a rule produces, in order. */
function expandDates(rule: Rule, startDay: number, lastDay: number, startWall: Wall, zone: string | null, allDay: boolean): number[] {
  const out: number[] = [];
  let produced = 0;
  const startOfDay = (n: number) => {
    const { y, mo, d } = fromDayNumber(n);
    return wallToMs({ y, mo, d, h: allDay ? 0 : startWall.h, mi: allDay ? 0 : startWall.mi, s: allDay ? 0 : startWall.s }, zone);
  };
  const take = (n: number): boolean => {
    if (n < startDay) return true;
    if (rule.untilMs !== null && startOfDay(n) > rule.untilMs) return false;
    if (rule.count !== null && produced >= rule.count) return false;
    produced++;
    if (n <= lastDay) out.push(n);
    return true;
  };
  const okMonth = (n: number) => !rule.byMonth.length || rule.byMonth.includes(fromDayNumber(n).mo);
  const MAX_PERIODS = 4000;
  // The first instance is always DTSTART itself.
  const startCounts = rule.freq === 'WEEKLY'
    ? (!rule.byDay.length || rule.byDay.some((b) => b.day === weekday(startDay)))
    : true;
  if (!startCounts) {
    produced++;
    out.push(startDay);
  }

  if (rule.freq === 'DAILY') {
    for (let i = 0, n = startDay; i < MAX_PERIODS * 10; i++, n += rule.interval) {
      if (n > lastDay && rule.count === null) break;
      if (!okMonth(n)) continue;
      if (rule.byDay.length && !rule.byDay.some((b) => b.day === weekday(n))) continue;
      if (rule.byMonthDay.length) {
        const { y, mo, d } = fromDayNumber(n);
        const len = daysInMonth(y, mo);
        if (!rule.byMonthDay.some((x) => (x > 0 ? x : len + x + 1) === d)) continue;
      }
      if (!take(n)) break;
      if (n > lastDay) break;
    }
  } else if (rule.freq === 'WEEKLY') {
    const days = rule.byDay.length ? rule.byDay.map((b) => b.day) : [weekday(startDay)];
    const weekStart = startDay - ((weekday(startDay) - rule.wkst + 7) % 7);
    outer: for (let w = 0; w < MAX_PERIODS; w++) {
      const ws = weekStart + w * 7 * rule.interval;
      if (ws > lastDay && rule.count === null) break;
      const inWeek = days.map((d) => ws + ((d - rule.wkst + 7) % 7)).sort((a, b) => a - b);
      for (const n of inWeek) {
        if (!okMonth(n)) continue;
        if (!take(n)) break outer;
        if (n > lastDay) break outer;
      }
    }
  } else {
    const s = fromDayNumber(startDay);
    outer: for (let p = 0; p < MAX_PERIODS; p++) {
      const monthsList: Array<{ y: number; mo: number }> = [];
      if (rule.freq === 'MONTHLY') {
        const idx = s.mo - 1 + p * rule.interval;
        monthsList.push({ y: s.y + Math.floor(idx / 12), mo: (idx % 12) + 1 });
      } else {
        const y = s.y + p * rule.interval;
        const months = rule.byMonth.length ? [...rule.byMonth].sort((a, b) => a - b) : [s.mo];
        for (const mo of months) monthsList.push({ y, mo });
      }
      for (const { y, mo } of monthsList) {
        if (dayNumber(y, mo, 1) > lastDay && rule.count === null) break outer;
        if (rule.freq === 'MONTHLY' && rule.byMonth.length && !rule.byMonth.includes(mo)) continue;
        for (const n of monthDays(y, mo, rule, startDay)) {
          if (!take(n)) break outer;
          if (n > lastDay) break outer;
        }
      }
    }
  }
  return out;
}

// ── Video links ─────────────────────────────────────────────────────────

const MEETING_HOSTS = [
  /(^|\.)meet\.google\.com$/i,
  /(^|\.)zoom\.us$/i,
  /(^|\.)zoomgov\.com$/i,
  /(^|\.)teams\.microsoft\.com$/i,
  /(^|\.)teams\.live\.com$/i,
  /(^|\.)doxy\.me$/i,
  /(^|\.)whereby\.com$/i,
  /(^|\.)webex\.com$/i,
  /(^|\.)simplepractice\.com$/i,
  /(^|\.)vsee\.me$/i,
];

export function findMeetingLink(...texts: Array<string | undefined | null>): string | null {
  for (const text of texts) {
    if (!text) continue;
    const urls = text.match(/https?:\/\/[^\s<>"'()]+/gi) || [];
    for (let raw of urls) {
      raw = raw.replace(/[.,;:!?)\]}>]+$/, '');
      try {
        const u = new URL(raw);
        if (u.protocol !== 'https:') continue;
        if (MEETING_HOSTS.some((re) => re.test(u.hostname))) {
          // A bare Meet home page isn't a meeting.
          if (/meet\.google\.com$/i.test(u.hostname) && !/^\/[a-z]{3,4}-[a-z]{4}-[a-z]{3,4}/i.test(u.pathname) && !/^\/lookup\//.test(u.pathname)) continue;
          return u.toString();
        }
      } catch { /* not a URL */ }
    }
  }
  return null;
}

// ── Reading a calendar ──────────────────────────────────────────────────

interface RawEvent {
  props: Prop[];
}

function first(ev: RawEvent, name: string): Prop | undefined {
  return ev.props.find((p) => p.name === name);
}
function all(ev: RawEvent, name: string): Prop[] {
  return ev.props.filter((p) => p.name === name);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function simpleHash(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16);
}

export interface IcsReadOptions {
  /** First moment (ms) to include — events ending before this are dropped. */
  windowStartMs: number;
  /** Last moment (ms) to include — events starting after this are dropped. */
  windowEndMs: number;
  /** Output zone for startDate/startTime. Default: the PC's zone. Tests pass e.g. 'America/Los_Angeles'. */
  outputZone?: string | null;
}

export function readIcs(text: string, opts: IcsReadOptions): IcsReadResult {
  const lines = unfold(text);
  const events: RawEvent[] = [];
  let calendarName = '';
  let calendarZone: string | null = null;
  let depth: string[] = [];
  let cur: RawEvent | null = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      depth.push(p.value.toUpperCase());
      if (p.value.toUpperCase() === 'VEVENT' && depth.length === 2) cur = { props: [] };
      continue;
    }
    if (p.name === 'END') {
      const what = depth.pop();
      if (what === 'VEVENT' && cur) { events.push(cur); cur = null; }
      continue;
    }
    if (cur && depth[depth.length - 1] === 'VEVENT') cur.props.push(p);
    else if (depth.length === 1 && depth[0] === 'VCALENDAR') {
      if (p.name === 'X-WR-CALNAME') calendarName = unescapeText(p.value);
      if (p.name === 'X-WR-TIMEZONE') calendarZone = resolveZone(p.value);
    }
  }
  if (!depth.length && !events.length && !/BEGIN:VCALENDAR/i.test(text)) {
    throw new Error('This is not a calendar (.ics) file or address.');
  }

  const outZone = opts.outputZone === undefined ? null : opts.outputZone;
  const instances: IcsInstance[] = [];
  // Moved / cancelled single instances of repeating events: uid → (original start ms → event).
  const overrides = new Map<string, Map<number, RawEvent>>();
  const masters: RawEvent[] = [];
  for (const ev of events) {
    const rid = first(ev, 'RECURRENCE-ID');
    const uid = first(ev, 'UID')?.value || '';
    if (rid && uid) {
      const t = parseIcsTime(rid.value, rid.params, calendarZone);
      if (t) {
        if (!overrides.has(uid)) overrides.set(uid, new Map());
        overrides.get(uid)!.set(timeToMs(t), ev);
        continue;
      }
    }
    masters.push(ev);
  }

  const build = (ev: RawEvent, uid: string, instanceKey: string, startMs: number, endMs: number, allDay: boolean, approximate: boolean): IcsInstance | null => {
    if (endMs < opts.windowStartMs || startMs > opts.windowEndMs) return null;
    const title = unescapeText(first(ev, 'SUMMARY')?.value || '').trim();
    const location = unescapeText(first(ev, 'LOCATION')?.value || '').trim();
    const description = unescapeText(first(ev, 'DESCRIPTION')?.value || '');
    const conference = first(ev, 'X-GOOGLE-CONFERENCE')?.value;
    const url = first(ev, 'URL')?.value;
    const meetingLink = findMeetingLink(conference, location, description, url);
    const organizerEmail = (first(ev, 'ORGANIZER')?.value || '').replace(/^mailto:/i, '').trim().toLowerCase();
    const guests: IcsGuest[] = [];
    for (const a of all(ev, 'ATTENDEE')) {
      const email = a.value.replace(/^mailto:/i, '').trim().toLowerCase();
      if (!email || !email.includes('@')) continue;
      if (a.params.CUTYPE && /^(ROOM|RESOURCE)$/i.test(a.params.CUTYPE)) continue;
      // Google lists the calendar's owner too; drop the organizer so only the other people remain.
      if (email === organizerEmail) continue;
      if (/@resource\.calendar\.google\.com$|@group\.calendar\.google\.com$/.test(email)) continue;
      const name = (a.params.CN || '').trim();
      guests.push({ email, name: name.toLowerCase() === email ? '' : name });
    }
    const status = (first(ev, 'STATUS')?.value || '').toUpperCase();
    const cancelled = status === 'CANCELLED';
    const durationMinutes = Math.max(1, Math.round((endMs - startMs) / 60000));
    const w = allDay ? null : wallIn(startMs, outZone);
    let startDate: string;
    let startTime: string;
    if (allDay) {
      // All-day times were read as midnight in the calendar's zone, so read the date back there.
      const wall = wallIn(startMs, calendarZone);
      startDate = `${wall.y}-${pad(wall.mo)}-${pad(wall.d)}`;
      startTime = '00:00';
    } else {
      startDate = `${w!.y}-${pad(w!.mo)}-${pad(w!.d)}`;
      startTime = `${pad(w!.h)}:${pad(w!.mi)}`;
    }
    const contentHash = simpleHash(JSON.stringify([startDate, startTime, durationMinutes, allDay, title, location, meetingLink, guests, cancelled]));
    return {
      uid, instanceKey, startMs, endMs, allDay, startDate, startTime, durationMinutes,
      title, location, meetingLink, guests, organizerEmail, cancelled, contentHash,
      ...(approximate ? { approximate: true } : {}),
    };
  };

  const timesOf = (ev: RawEvent): { start: IcsTime; startMs: number; lengthMs: number } | null => {
    const ds = first(ev, 'DTSTART');
    if (!ds) return null;
    const start = parseIcsTime(ds.value, ds.params, calendarZone);
    if (!start) return null;
    const startMs = timeToMs(start);
    let lengthMs = start.allDay ? 86400000 : 0;
    const de = first(ev, 'DTEND');
    const du = first(ev, 'DURATION');
    if (de) {
      const end = parseIcsTime(de.value, de.params, calendarZone);
      if (end) lengthMs = Math.max(0, timeToMs(end) - startMs);
    } else if (du) {
      const d = parseDuration(du.value);
      if (d !== null) lengthMs = Math.max(0, d);
    }
    return { start, startMs, lengthMs };
  };

  const keyFor = (ms: number, allDay: boolean, wall?: Wall) =>
    allDay && wall ? `${wall.y}-${pad(wall.mo)}-${pad(wall.d)}` : new Date(ms).toISOString();

  for (const ev of masters) {
    const uid = first(ev, 'UID')?.value || '';
    if (!uid) continue;
    const t = timesOf(ev);
    if (!t) continue;
    const rr = first(ev, 'RRULE');
    const rule = rr ? parseRule(rr.value, t.start.zone) : null;
    if (!rule) {
      const inst = build(ev, uid, '', t.startMs, t.startMs + t.lengthMs, t.start.allDay, false);
      if (inst) instances.push(inst);
      continue;
    }

    const zone = t.start.utc ? 'UTC' : t.start.zone;
    const startDay = dayNumber(t.start.wall.y, t.start.wall.mo, t.start.wall.d);
    const lastWall = wallIn(opts.windowEndMs, zone);
    const lastDay = dayNumber(lastWall.y, lastWall.mo, lastWall.d) + 1;
    const dates = expandDates(rule, startDay, lastDay, t.start.wall, zone, t.start.allDay);

    const starts: Array<{ ms: number; wall: Wall }> = dates.map((n) => {
      const { y, mo, d } = fromDayNumber(n);
      const wall = { y, mo, d, h: t.start.wall.h, mi: t.start.wall.mi, s: t.start.wall.s };
      return { ms: wallToMs(wall, zone), wall };
    });
    for (const rd of all(ev, 'RDATE')) {
      for (const v of rd.value.split(',')) {
        const x = parseIcsTime(v, rd.params, calendarZone);
        if (x) starts.push({ ms: timeToMs(x), wall: x.wall });
      }
    }
    const excluded = new Set<number>();
    for (const ex of all(ev, 'EXDATE')) {
      for (const v of ex.value.split(',')) {
        const x = parseIcsTime(v, ex.params, calendarZone);
        if (!x) continue;
        if (x.allDay && !t.start.allDay) {
          excluded.add(wallToMs({ ...x.wall, h: t.start.wall.h, mi: t.start.wall.mi, s: t.start.wall.s }, zone));
        } else excluded.add(timeToMs(x));
      }
    }
    const ov = overrides.get(uid);
    const seen = new Set<number>();
    for (const s of starts) {
      if (seen.has(s.ms) || excluded.has(s.ms)) continue;
      seen.add(s.ms);
      const key = keyFor(s.ms, t.start.allDay, s.wall);
      const moved = ov?.get(s.ms);
      if (moved) {
        const mt = timesOf(moved);
        if (!mt) continue;
        const inst = build(moved, uid, key, mt.startMs, mt.startMs + mt.lengthMs, mt.start.allDay, false);
        if (inst) instances.push(inst);
        ov!.delete(s.ms);
        continue;
      }
      const inst = build(ev, uid, key, s.ms, s.ms + t.lengthMs, t.start.allDay, rule.unsupported);
      if (inst) instances.push(inst);
    }
  }

  // Moved instances whose original date fell outside what we expanded (or whose series we never saw).
  for (const [uid, map] of overrides) {
    for (const [origMs, ev] of map) {
      const mt = timesOf(ev);
      if (!mt) continue;
      const rid = first(ev, 'RECURRENCE-ID')!;
      const rt = parseIcsTime(rid.value, rid.params, calendarZone);
      const key = keyFor(origMs, !!rt?.allDay, rt?.wall);
      if (instances.some((i) => i.uid === uid && i.instanceKey === key)) continue;
      const inst = build(ev, uid, key, mt.startMs, mt.startMs + mt.lengthMs, mt.start.allDay, false);
      if (inst) instances.push(inst);
    }
  }

  instances.sort((a, b) => a.startMs - b.startMs);
  return { calendarName, instances, eventCount: events.length };
}
