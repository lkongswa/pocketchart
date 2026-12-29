import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, Building2, Calendar as CalendarIcon, Check,
  ChevronLeft, ChevronRight, Pencil, Plus,
} from 'lucide-react';
import type { Appointment, ContractedEntity, ContractorPatient, DischargeData, Note } from '../../shared/types';
import { SESSION_TYPE_LABELS } from '../../shared/types';
import ContractorPatientEditModal from '../components/ContractorPatientEditModal';
import { openAppointmentDoc } from '../utils/appointmentDoc';

/**
 * Contract chart — one contract patient's own page: who they are, which agency
 * they belong to, a few facts about their care with a mini calendar, and ONE
 * table of every visit and note (a visit and its note share a row). Contract
 * patients are not regular clients (own table, notes written on
 * ContractorNotePage), so they get this page instead of ClientDetailPage.
 *
 * Frequency and duration are NOT stored for contract patients. The figures here
 * are worked out from the visits on the calendar and say so on screen.
 *
 * The CPT code at the top IS stored (contractor_patients.default_cpt_code): it
 * pre-fills every new note for this patient and wins over the agency's code.
 */

type ChartNote = Note & { contractor_patient_id?: number | null };

/** How many rows the table lists before "Show all". */
const ROWS_SHOWN = 20;
/** A patient seen (or booked) within this many days is still "in care". */
const ACTIVE_DAYS = 28;

// ── dates ──

const todayLocal = (): string => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const isIsoDate = (s?: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}/.test(s);

const utcDay = (iso: string): number => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
};
/** Whole days from `from` to `to`. */
const daysBetween = (from: string, to: string): number => Math.round((utcDay(to) - utcDay(from)) / 86400000);

const formatDate = (iso?: string | null, withWeekday = false): string => {
  if (!iso) return '--';
  if (!isIsoDate(iso)) return iso;
  return new Date(iso.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-US', {
    ...(withWeekday ? { weekday: 'short' as const } : {}),
    month: 'short', day: 'numeric', year: 'numeric',
  });
};

const formatTime = (t?: string | null): string => {
  if (!t || !/^\d{1,2}:\d{2}/.test(t)) return '';
  const [h, m] = t.split(':');
  const hr = parseInt(h, 10);
  return `${hr === 0 ? 12 : hr > 12 ? hr - 12 : hr}:${m.slice(0, 2)} ${hr >= 12 ? 'PM' : 'AM'}`;
};

const ageFromDob = (dob?: string | null): number | null => {
  if (!isIsoDate(dob)) return null;
  const b = new Date(dob.slice(0, 10) + 'T00:00:00');
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) age--;
  return age >= 0 && age < 130 ? age : null;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ── notes ──

const isSigned = (n: { signed_at?: string | null }) => !!n.signed_at;

/** What kind of visit a note documents — the table's Type column. */
const NOTE_TYPE_LABEL: Record<string, string> = {
  soap: 'Visit',
  evaluation: 'Evaluation',
  discharge: 'Discharge',
  progress_report: 'Progress report',
  recertification: 'Re-evaluation',
  non_billing: 'Non-billing note',
};
const noteTypeLabel = (n: ChartNote) => NOTE_TYPE_LABEL[n.note_type || 'soap'] || 'Visit';

/** Minutes between two HH:MM times (0 when either is missing or out is not later). */
const minutesBetween = (timeIn?: string | null, timeOut?: string | null): number => {
  const mins = (t?: string | null) => {
    if (!t || !/^\d{1,2}:\d{2}/.test(t)) return null;
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const a = mins(timeIn);
  const b = mins(timeOut);
  return a !== null && b !== null && b > a ? b - a : 0;
};

// ── visit pattern (frequency / duration), worked out from the calendar ──

interface VisitPattern {
  frequency: string;
  duration: string;
  durationSub: string;
  /** Set when only the visits since the last discharge were counted. */
  sinceDischarge?: string;
}

/**
 * `attended` = visits that happened (not cancelled / no-show, dated today or
 * earlier), oldest first. When the patient was discharged and came back, only
 * the latest round of care is described — averaging across a gap of months
 * would describe neither.
 */
function describePattern(attended: Appointment[], dischargeDates: string[], inCare: boolean, today: string): VisitPattern | null {
  if (attended.length === 0) return null;

  // Split at discharge dates; keep the latest round that has visits.
  const cuts = [...dischargeDates].filter(Boolean).sort();
  let round = attended;
  let sinceDischarge: string | undefined;
  for (let i = cuts.length; i >= 0; i--) {
    const after = i > 0 ? cuts[i - 1] : '';
    const upTo = i < cuts.length ? cuts[i] : '9999-12-31';
    const slice = attended.filter((a) => a.scheduled_date > after && a.scheduled_date <= upTo);
    if (slice.length > 0) {
      round = slice;
      if (after) sinceDischarge = after;
      break;
    }
  }

  const first = round[0].scheduled_date;
  const last = round[round.length - 1].scheduled_date;
  const weeks = Math.max(1, Math.ceil((daysBetween(first, last) + 1) / 7));

  // Usual session length = the most common appointment length.
  const lengths = new Map<number, number>();
  for (const a of round) {
    if (a.duration_minutes > 0) lengths.set(a.duration_minutes, (lengths.get(a.duration_minutes) || 0) + 1);
  }
  const usual = [...lengths.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0];
  const sessions = usual ? `Sessions usually ${usual} min` : '';

  let frequency: string;
  if (round.length < 2) {
    frequency = 'One visit so far';
  } else {
    const perWeek = round.length / weeks;
    if (perWeek >= 0.75) {
      const r = Math.round(perWeek * 2) / 2;
      frequency = Number.isInteger(r)
        ? `About ${plural(r, 'visit')} a week`
        : `About ${Math.floor(r)}–${Math.ceil(r)} visits a week`;
    } else {
      frequency = `About 1 visit every ${Math.round(1 / perWeek)} weeks`;
    }
  }

  return {
    frequency,
    duration: `${plural(weeks, 'week')}${inCare ? ' so far' : ''}`,
    durationSub: sessions.toLowerCase(),
    sinceDischarge,
  };
}

// ── rows: one per visit, with its note; plus any note that has no visit ──

type RowState = 'signed' | 'draft' | 'missing' | 'not-needed' | 'cancelled' | 'no-show' | 'upcoming' | 'tentative';

interface ChartRow {
  key: string;
  date: string;
  /** HH:MM, for sorting ('' when unknown). */
  time: string;
  minutes: number;
  type: string;
  state: RowState;
  /** When the note was signed (YYYY-MM-DD). */
  signedOn?: string;
  appt?: Appointment;
  note?: ChartNote;
}

/** Order for sorting by the Note column: what needs you first. */
const STATE_ORDER: Record<RowState, number> = {
  missing: 0, draft: 1, upcoming: 2, tentative: 2, signed: 3, 'not-needed': 4, 'no-show': 5, cancelled: 6,
};

type SortColumn = 'date' | 'time' | 'minutes' | 'type' | 'state';
interface SortState { column: SortColumn; dir: 'asc' | 'desc' }

const SORT_COLUMNS: Array<{ key: SortColumn; label: string }> = [
  { key: 'date', label: 'Date' },
  { key: 'time', label: 'Time' },
  { key: 'minutes', label: 'Length' },
  { key: 'type', label: 'Type' },
  { key: 'state', label: 'Note' },
];

function sortRows(rows: ChartRow[], sort: SortState): ChartRow[] {
  const flip = sort.dir === 'asc' ? 1 : -1;
  const byColumn = (a: ChartRow, b: ChartRow): number => {
    switch (sort.column) {
      case 'time': return a.time.localeCompare(b.time);
      case 'minutes': return a.minutes - b.minutes;
      case 'type': return a.type.localeCompare(b.type);
      case 'state': return STATE_ORDER[a.state] - STATE_ORDER[b.state];
      default: return a.date.localeCompare(b.date) || a.time.localeCompare(b.time);
    }
  };
  // Ties always fall back to newest first, so a sorted group still reads top-down by date.
  return [...rows].sort((a, b) => flip * byColumn(a, b) || b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
}

// ── small pieces ──

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-[var(--color-text-secondary)] whitespace-nowrap">{label}</dt>
      <dd className="text-[var(--color-text)] font-medium min-w-0">{children}</dd>
    </>
  );
}

function NoteStatus({ row }: { row: ChartRow }) {
  const base = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap';
  switch (row.state) {
    case 'signed':
      return (
        <span className={`${base} bg-emerald-50 text-emerald-700`}>
          <Check size={12} strokeWidth={2.4} />
          {isIsoDate(row.signedOn) ? `Note signed ${formatDate(row.signedOn)}` : 'Note signed'}
        </span>
      );
    case 'draft': return <span className={`${base} bg-orange-50 text-orange-700`}>Draft note</span>;
    case 'missing': return <span className={`${base} border border-dashed border-amber-400 text-amber-700`}><Plus size={12} strokeWidth={2.4} />No note yet</span>;
    case 'not-needed': return <span className={`${base} bg-gray-100 text-gray-600`}>No note needed</span>;
    case 'cancelled': return <span className={`${base} bg-gray-100 text-gray-500`}>Cancelled</span>;
    case 'no-show': return <span className={`${base} bg-gray-100 text-gray-500`}>No-show</span>;
    case 'tentative': return <span className={`${base} border border-dashed border-slate-400 text-slate-600`}>Tentative</span>;
    default: return <span className={`${base} bg-blue-50 text-blue-700`}>Scheduled</span>;
  }
}

/**
 * Three small month grids, in the regular chart's heatmap style: green = a visit
 * that happened, blue = scheduled, today ringed. Clicking a marked day does what
 * clicking that visit's row does.
 */
function MiniCalendar({ rows, today, endMonth, onOpen }: {
  rows: ChartRow[];
  today: string;
  /** YYYY-MM of the last month shown before any paging. */
  endMonth: string;
  onOpen: (row: ChartRow) => void;
}) {
  const [offset, setOffset] = useState(0);
  useEffect(() => { setOffset(0); }, [endMonth]);

  // One marked row per day: a live visit beats a cancelled one.
  const byDate = new Map<string, ChartRow>();
  for (const r of rows) {
    const off = r.state === 'cancelled' || r.state === 'no-show';
    const have = byDate.get(r.date);
    if (!have || ((have.state === 'cancelled' || have.state === 'no-show') && !off)) byDate.set(r.date, r);
  }

  const [ey, em] = endMonth.split('-').map(Number);
  const months = [-2, -1, 0].map((i) => new Date(ey, em - 1 + offset + i, 1));
  const p = (n: number) => String(n).padStart(2, '0');

  return (
    <div className="shrink-0">
      <div className="flex items-center gap-2 mb-1.5">
        <span className="text-xs font-semibold text-[var(--color-text)]">Visits</span>
        <span className="inline-flex items-center gap-1 text-[10px] text-slate-500"><span className="w-2.5 h-2.5 rounded-[3px] bg-emerald-300" />visit</span>
        <span className="inline-flex items-center gap-1 text-[10px] text-slate-500"><span className="w-2.5 h-2.5 rounded-[3px] bg-blue-200" />scheduled</span>
        <div className="ml-auto flex items-center gap-0.5 text-slate-400">
          <button type="button" className="p-1 rounded hover:bg-gray-100" onClick={() => setOffset((o) => o - 3)} title="Earlier months"><ChevronLeft size={14} /></button>
          <button type="button" className="p-1 rounded hover:bg-gray-100" onClick={() => setOffset((o) => o + 3)} title="Later months"><ChevronRight size={14} /></button>
        </div>
      </div>
      <div className="flex gap-4">
        {months.map((first) => {
          const y = first.getFullYear();
          const m = first.getMonth();
          const dim = new Date(y, m + 1, 0).getDate();
          const cells: React.ReactNode[] = [];
          for (let i = 0; i < first.getDay(); i++) cells.push(<div key={`b${i}`} className="w-[21px] h-[21px]" />);
          for (let d = 1; d <= dim; d++) {
            const iso = `${y}-${p(m + 1)}-${p(d)}`;
            const row = byDate.get(iso);
            const off = row && (row.state === 'cancelled' || row.state === 'no-show');
            let look = 'bg-slate-100 text-slate-400';
            if (row && row.state === 'upcoming') look = 'bg-blue-200 text-blue-900 font-semibold';
            else if (row && row.state === 'tentative') look = 'border border-dashed border-slate-400 text-slate-600';
            else if (row && !off) look = 'bg-emerald-300 text-emerald-900 font-semibold';
            const clickable = !!row && !off;
            const what = !row ? '' : row.state === 'upcoming' ? ' · scheduled' : row.state === 'tentative' ? ' · tentative'
              : row.state === 'cancelled' ? ' · cancelled' : row.state === 'no-show' ? ' · no-show' : ' · visit';
            cells.push(
              <div
                key={d}
                className={`w-[21px] h-[21px] rounded-[3px] flex items-center justify-center text-[9px] ${look} ${iso === today ? 'ring-2 ring-emerald-500 ' : ''}${clickable ? 'cursor-pointer hover:opacity-80' : ''}`}
                title={`${first.toLocaleDateString('en-US', { month: 'short' })} ${d}${what}`}
                onClick={clickable ? () => onOpen(row!) : undefined}
              >
                {d}
              </div>,
            );
          }
          return (
            <div key={`${y}-${m}`}>
              <div className="text-[10px] font-semibold text-slate-500 mb-0.5">
                {first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
              </div>
              <div className="grid grid-cols-7 gap-[2px] mb-0.5">
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                  <div key={i} className="w-[21px] text-center text-[8px] text-slate-400">{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-[2px]">{cells}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── the page ──

export default function ContractPatientChartPage() {
  const { id } = useParams<{ id: string }>();
  const patientId = Number(id);
  const navigate = useNavigate();
  const location = useLocation();

  const [patient, setPatient] = useState<ContractorPatient | null>(null);
  const [entity, setEntity] = useState<ContractedEntity | null>(null);
  const [notes, setNotes] = useState<ChartNote[]>([]);
  const [appts, setAppts] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [sort, setSort] = useState<SortState>({ column: 'date', dir: 'desc' });
  const [showAll, setShowAll] = useState(false);
  const [cptInput, setCptInput] = useState('');
  const [cptSaved, setCptSaved] = useState<'idle' | 'saved' | 'error'>('idle');

  const load = useCallback(async () => {
    if (!patientId) { setPatient(null); setLoading(false); return; }
    setLoading(true);
    try {
      const p = await window.api.contractorPatients.get(patientId);
      setPatient(p || null);
      if (!p) return;
      setCptInput(p.default_cpt_code || '');
      const [ent, noteRows, apptRows] = await Promise.all([
        window.api.contractedEntities.get(p.entity_id).catch(() => null),
        (window.api.contractorNotes.list(patientId) as Promise<ChartNote[]>).catch(() => [] as ChartNote[]),
        (window.api.appointments.list() as Promise<Appointment[]>).catch(() => [] as Appointment[]),
      ]);
      setEntity(ent || null);
      setNotes(noteRows || []);
      setAppts((apptRows || []).filter((a) => a.contractor_patient_id === patientId));
    } catch (err) {
      console.error('Failed to load contract chart:', err);
      setPatient(null);
    } finally {
      setLoading(false);
    }
  }, [patientId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setShowAll(false); setSort({ column: 'date', dir: 'desc' }); setCptSaved('idle'); }, [patientId]);

  const today = todayLocal();

  const view = useMemo(() => {
    const byWhen = (a: Appointment, b: Appointment) =>
      (a.scheduled_date || '').localeCompare(b.scheduled_date || '') || (a.scheduled_time || '').localeCompare(b.scheduled_time || '');
    const dated = appts.filter((a) => !!a.scheduled_date).sort(byWhen);
    const live = (a: Appointment) => a.status !== 'cancelled' && a.status !== 'no-show';

    const upcoming = dated.filter((a) => a.scheduled_date > today && (a.status === 'scheduled' || a.status === 'confirmed'));
    // A pencilled-in hold is not a visit that happened: it asks for no note.
    const attended = dated.filter((a) => a.scheduled_date <= today && live(a) && (a.status !== 'tentative' || !!a.note_id));

    // Match each visit that happened to its note: the linked one first, then one
    // written for the same day without the link (same rule as the Documentation page).
    const notesById = new Map(notes.map((n) => [n.id, n]));
    const claimed = new Set<number>();
    const noteFor = new Map<number, ChartNote>();
    for (const a of attended) {
      const linked = a.note_id ? notesById.get(a.note_id) : undefined;
      if (linked) { noteFor.set(a.id, linked); claimed.add(linked.id); }
    }
    for (const a of attended) {
      if (noteFor.has(a.id)) continue;
      const sameDay = notes.find((n) => n.date_of_service === a.scheduled_date && !claimed.has(n.id));
      if (sameDay) { noteFor.set(a.id, sameDay); claimed.add(sameDay.id); }
    }

    const rows: ChartRow[] = [];
    for (const a of dated) {
      const note = noteFor.get(a.id);
      let state: RowState;
      if (a.status === 'cancelled') state = 'cancelled';
      else if (a.status === 'no-show') state = 'no-show';
      else if (a.status === 'tentative' && !note) state = 'tentative';
      else if (a.scheduled_date > today) state = 'upcoming';
      else if (note) state = isSigned(note) ? 'signed' : 'draft';
      else state = a.entity_requires_notes === 0 ? 'not-needed' : 'missing';
      rows.push({
        key: `a-${a.id}`,
        date: a.scheduled_date,
        time: (a.scheduled_time || '').slice(0, 5),
        minutes: a.duration_minutes || 0,
        type: note ? noteTypeLabel(note) : (SESSION_TYPE_LABELS[a.session_type || 'visit'] || 'Visit'),
        state,
        signedOn: note && isSigned(note) ? (note.signed_at || '').slice(0, 10) : undefined,
        appt: a,
        note,
      });
    }
    // Notes written without a visit on the calendar still get a row of their own.
    for (const n of notes) {
      if (claimed.has(n.id) || !n.date_of_service) continue;
      rows.push({
        key: `n-${n.id}`,
        date: n.date_of_service,
        time: (n.time_in || '').slice(0, 5),
        minutes: minutesBetween(n.time_in, n.time_out),
        type: noteTypeLabel(n),
        state: isSigned(n) ? 'signed' : 'draft',
        signedOn: isSigned(n) ? (n.signed_at || '').slice(0, 10) : undefined,
        note: n,
      });
    }

    const discharges = notes.filter((n) => n.note_type === 'discharge')
      .sort((a, b) => (b.date_of_service || '').localeCompare(a.date_of_service || '') || b.id - a.id);
    const lastVisit = attended.length ? attended[attended.length - 1].scheduled_date : '';
    const inCare = upcoming.length > 0 || (!!lastVisit && daysBetween(lastVisit, today) < ACTIVE_DAYS);
    const pattern = describePattern(attended, discharges.map((n) => n.date_of_service || ''), inCare, today);

    // What a discharge summary recorded, when there is one.
    let dischargeSays = '';
    const dc = discharges[0];
    if (dc?.discharge_data) {
      try {
        const d = JSON.parse(dc.discharge_data) as Partial<DischargeData>;
        const parts = [
          d.frequency_per_week ? `${d.frequency_per_week} a week` : '',
          d.duration_weeks ? `for ${plural(d.duration_weeks, 'week')}` : '',
        ].filter(Boolean);
        if (parts.length) dischargeSays = `The discharge summary (${formatDate(dc.date_of_service)}) recorded ${parts.join(' ')}.`;
      } catch { /* not JSON — nothing to show */ }
    }

    // The mini calendar ends on the month of the next visit, else the last one, else today.
    const endMonth = (upcoming[0]?.scheduled_date || lastVisit || today).slice(0, 7);

    return { rows, upcoming, attended, pattern, dischargeSays, lastVisit, lastDischarge: dc, endMonth };
  }, [appts, notes, today]);

  const sortedRows = useMemo(() => sortRows(view.rows, sort), [view.rows, sort]);

  const goBack = () => {
    if (location.key !== 'default') navigate(-1);
    else navigate('/clients');
  };

  if (loading) {
    return (
      <div className="p-6">
        <div className="card p-12 text-center text-[var(--color-text-secondary)]">Loading chart...</div>
      </div>
    );
  }

  if (!patient) {
    return (
      <div className="p-6">
        <div className="card p-12 text-center">
          <h3 className="text-lg font-semibold text-[var(--color-text)] mb-2">Patient not found</h3>
          <p className="text-sm text-[var(--color-text-secondary)] mb-6">This contract patient may have been removed.</p>
          <button className="btn-primary gap-2" onClick={() => navigate('/clients')}>
            <ArrowLeft size={16} /> Back to Clients
          </button>
        </div>
      </div>
    );
  }

  const { rows, upcoming, attended, pattern, dischargeSays, lastVisit, lastDischarge, endMonth } = view;
  const age = ageFromDob(patient.dob);
  const initials = patient.name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
  const agencyName = entity?.name || 'Agency';
  const agencyCpt = (entity?.default_cpt_code || '').trim();
  const next = upcoming[0];
  const shownRows = showAll ? sortedRows : sortedRows.slice(0, ROWS_SHOWN);
  const dischargedNow = !!lastDischarge && upcoming.length === 0
    && (!lastVisit || lastVisit <= (lastDischarge.date_of_service || ''));

  const schedule = () => navigate('/calendar', {
    state: { prefillAppt: { entity_id: patient.entity_id, contractor_patient_id: patient.id, contractor_patient_name: patient.name } },
  });

  /** What clicking a row (or its day on the mini calendar) does; undefined = nothing to open. */
  const rowAction = (row: ChartRow): (() => void) | undefined => {
    if (row.state === 'cancelled' || row.state === 'no-show') return undefined;
    if (row.state === 'upcoming' || row.state === 'tentative') return () => navigate('/calendar', { state: { date: row.date } });
    if (row.note) { const noteId = row.note.id; return () => navigate(`/contractor-note/${noteId}`); }
    if (row.appt) { const appt = row.appt; return () => { void openAppointmentDoc(appt, navigate); }; }
    return undefined;
  };
  const rowHint = (row: ChartRow): string | undefined => {
    if (row.state === 'cancelled' || row.state === 'no-show') return undefined;
    if (row.state === 'upcoming' || row.state === 'tentative') return 'Open the calendar on this day';
    return row.note ? 'Open the note for this visit' : 'Write the note for this visit';
  };

  const toggleSort = (column: SortColumn) =>
    setSort((s) => (s.column === column
      ? { column, dir: s.dir === 'asc' ? 'desc' : 'asc' }
      : { column, dir: column === 'date' ? 'desc' : 'asc' }));

  const saveCpt = async () => {
    const value = cptInput.trim().toUpperCase();
    setCptInput(value);
    if (value === (patient.default_cpt_code || '')) return;
    try {
      const updated = await window.api.contractorPatients.update(patient.id, { default_cpt_code: value });
      setPatient((p) => (p ? { ...p, default_cpt_code: updated?.default_cpt_code ?? value } : p));
      setCptSaved('saved');
      window.setTimeout(() => setCptSaved('idle'), 2500);
    } catch (err) {
      console.error('Failed to save CPT code:', err);
      setCptSaved('error');
    }
  };

  return (
    <div className="p-6 space-y-6">
      <button className="btn-ghost gap-2 -ml-2" onClick={goBack}>
        <ArrowLeft size={16} />
        Back
      </button>

      {/* ── Who this is, the facts, the mini calendar ── */}
      <div className="card p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-purple-400 to-purple-600 flex items-center justify-center text-white font-bold text-sm shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-bold text-[var(--color-text)] leading-none">{patient.name}</h1>
                <span className="badge bg-purple-100 text-purple-700">Contract patient</span>
                {dischargedNow && <span className="badge-discharged">Discharged</span>}
              </div>
              <div className="text-xs text-[var(--color-text-secondary)] mt-1.5 flex items-center gap-1.5 flex-wrap">
                <span>
                  {patient.dob
                    ? <>Born {formatDate(patient.dob)}{age !== null ? ` · ${age} yo` : ''}</>
                    : 'No date of birth on file'}
                </span>
                {patient.mrn && <><span>·</span><span>MRN <span className="font-mono">{patient.mrn}</span></span></>}
                {patient.phone && <><span>·</span><span>{patient.phone}</span></>}
                {patient.address && <><span>·</span><span>{patient.address}</span></>}
              </div>
              <div className="mt-1.5">
                <button
                  type="button"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-purple-50 text-purple-700 text-xs font-medium hover:bg-purple-100 transition-colors"
                  title="Open this agency's contract page"
                  onClick={() => navigate(`/entities/${patient.entity_id}`)}
                >
                  <Building2 size={11} /> {agencyName}
                  <ChevronRight size={12} />
                </button>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button className="btn-secondary btn-sm gap-1.5" onClick={() => setEditing(true)}>
              <Pencil size={14} /> Edit
            </button>
            <button className="btn-primary btn-sm gap-1.5" onClick={schedule}>
              <CalendarIcon size={14} /> Schedule visit
            </button>
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-[var(--color-border)] flex flex-col xl:flex-row items-start gap-x-10 gap-y-5">
          <div className="min-w-0 flex-1">
            <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-sm">
              <Fact label="Start of care">{attended.length ? formatDate(attended[0].scheduled_date) : '--'}</Fact>
              <Fact label="Most recent visit">{lastVisit ? formatDate(lastVisit) : '--'}</Fact>
              <Fact label="Next visit">
                {next
                  ? <>{formatDate(next.scheduled_date, true)}{formatTime(next.scheduled_time) ? ` · ${formatTime(next.scheduled_time)}` : ''}</>
                  : 'None scheduled'}
              </Fact>
              <Fact label="Visits">
                {attended.length} so far{upcoming.length ? ` · ${upcoming.length} scheduled` : ''}
              </Fact>
              <Fact label="Frequency">{pattern?.frequency || '--'}</Fact>
              <Fact label="Duration">
                {pattern ? <>{pattern.duration}{pattern.durationSub ? ` · ${pattern.durationSub}` : ''}</> : '--'}
              </Fact>
              <Fact label="CPT code">
                <span className="inline-flex items-center gap-2 flex-wrap">
                  <input
                    type="text"
                    aria-label="CPT code for this patient's notes"
                    className="text-xs px-2 py-1 border border-[var(--color-border)] rounded w-24 font-mono text-center bg-[var(--color-surface)]"
                    value={cptInput}
                    placeholder={agencyCpt || 'none'}
                    onChange={(e) => { setCptInput(e.target.value.toUpperCase()); setCptSaved('idle'); }}
                    onBlur={() => { void saveCpt(); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                  />
                  <span className="text-xs font-normal text-[var(--color-text-secondary)]">
                    {cptSaved === 'saved' ? <span className="text-emerald-700 font-medium">Saved</span>
                      : cptSaved === 'error' ? <span className="text-red-600 font-medium">Could not save. Try again.</span>
                      : (patient.default_cpt_code || '').trim() ? 'Fills in on every new note for this patient.'
                      : agencyCpt ? `New notes use the agency's code (${agencyCpt}). Type a code here to use a different one for this patient.`
                      : 'Type a code here and it fills in on every new note for this patient.'}
                  </span>
                </span>
              </Fact>
            </dl>
            {patient.notes && (
              <p className="text-xs text-[var(--color-text-secondary)] mt-3 whitespace-pre-wrap max-w-xl">{patient.notes}</p>
            )}
            {pattern && (
              <p className="text-xs text-[var(--color-text-secondary)] mt-3 max-w-xl">
                Frequency and duration are worked out from the visits on your calendar
                {pattern.sinceDischarge ? ` since the discharge on ${formatDate(pattern.sinceDischarge)}` : ''}.
                {dischargeSays ? ` ${dischargeSays}` : ''}
              </p>
            )}
          </div>
          <MiniCalendar rows={rows} today={today} endMonth={endMonth} onOpen={(row) => rowAction(row)?.()} />
        </div>
      </div>

      {/* ── Visits and notes, one table ── */}
      <div>
        <h2 className="section-title">Visits and notes</h2>

        {rows.length === 0 ? (
          <div className="card p-8 text-center">
            <p className="text-sm text-[var(--color-text-secondary)] mb-4">No visits or notes for this patient yet.</p>
            <button className="btn-secondary gap-2" onClick={schedule}>
              <CalendarIcon size={16} /> Schedule visit
            </button>
          </div>
        ) : (
          <div className="card overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="border-b border-[var(--color-border)]">
                  {SORT_COLUMNS.map((col) => {
                    const on = sort.column === col.key;
                    return (
                      <th
                        key={col.key}
                        className="table-header"
                        aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      >
                        <button
                          type="button"
                          className={`inline-flex items-center gap-1 uppercase tracking-wider font-semibold hover:text-[var(--color-text)] ${on ? 'text-[var(--color-text)]' : ''}`}
                          title={on ? `Sorted by ${col.label.toLowerCase()}. Click to reverse.` : `Sort by ${col.label.toLowerCase()}`}
                          onClick={() => toggleSort(col.key)}
                        >
                          {col.label}
                          {on ? (sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />) : <ArrowUpDown size={11} className="opacity-50" />}
                        </button>
                      </th>
                    );
                  })}
                  <th className="table-header" />
                </tr>
              </thead>
              <tbody>
                {shownRows.map((row) => {
                  const open = rowAction(row);
                  return (
                    <tr
                      key={row.key}
                      className={`border-b border-[var(--color-border)] last:border-b-0 transition-colors ${open ? 'cursor-pointer hover:bg-gray-50/50' : 'opacity-60'}`}
                      onClick={open}
                      title={rowHint(row)}
                    >
                      <td className="table-cell font-medium whitespace-nowrap">{formatDate(row.date, true)}</td>
                      <td className="table-cell text-[var(--color-text-secondary)] whitespace-nowrap">{formatTime(row.time) || '--'}</td>
                      <td className="table-cell text-[var(--color-text-secondary)] whitespace-nowrap">{row.minutes ? `${row.minutes} min` : '--'}</td>
                      <td className="table-cell">{row.type}</td>
                      <td className="table-cell"><NoteStatus row={row} /></td>
                      <td className="table-cell w-8 text-[var(--color-text-secondary)]">{open && <ChevronRight size={16} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {sortedRows.length > ROWS_SHOWN && (
              <button
                type="button"
                className="w-full py-2 text-xs font-medium text-[var(--color-primary)] hover:bg-gray-50/50 border-t border-[var(--color-border)]"
                onClick={() => setShowAll((v) => !v)}
              >
                {showAll ? 'Show fewer' : `Show all ${sortedRows.length}`}
              </button>
            )}
          </div>
        )}
      </div>

      <ContractorPatientEditModal
        patient={editing ? patient : null}
        onClose={() => setEditing(false)}
        onSaved={(updated) => setPatient((p) => (p ? { ...p, ...updated } : p))}
      />
    </div>
  );
}
