import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSectionColor } from '../hooks/useSectionColor';
import FaxSendModal from '../components/FaxSendModal';
import SignatureLogModal from '../components/SignatureLogModal';
import EvalFaxBadge, { type EvalFaxInfo } from '../components/EvalFaxBadge';
import {
  FileText,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  CheckCircle,
  PenLine,
  Search,
  CalendarCheck,
  Receipt,
  DollarSign,
  Send,
  History,
  AlertTriangle,
} from 'lucide-react';
import type { Client, Appointment, UnifiedNote, RecertDueRow } from '../../shared/types';
import { addDays, RECERT_UPCOMING_WINDOW_DAYS } from '../../shared/recert';

/** Evaluation row as returned by `evaluations:listAll` (eval + joined client, MD and fax status). */
interface EvalRow extends EvalFaxInfo {
  id: number;
  client_id: number;
  eval_date: string;
  eval_type: string;
  signed_at: string | null;
  created_at: string;
  first_name: string;
  last_name: string;
  referring_physician_id?: number | null;
  referring_physician?: string;
  referring_fax?: string;
}

type ToastKind = 'success' | 'error';

/** Which statuses the queue shows — the "Show" dropdown. */
type StatusFilter = 'needs' | 'missing' | 'draft' | 'signed' | 'all';
/** Which kinds of documentation the queue shows — the "Type" dropdown. */
type TypeFilter = 'all' | 'eval' | 'note' | 'dc';
type QueueGroupBy = 'status' | 'client' | 'date';
type QueueSort = 'oldest' | 'newest';

/**
 * One row in the queue — a note, an eval, or a past appointment with no
 * documentation yet. Every kind flows through this shape so search, filters,
 * sort and grouping apply to all of them the same way.
 */
interface QueueItem {
  key: string;
  status: 'missing' | 'draft' | 'signed';
  category: 'eval' | 'note' | 'dc';
  subjectName: string;
  subtitle?: string;
  sourceType: 'client' | 'contractor';
  /** Date of service / eval date / appointment date, YYYY-MM-DD. */
  date: string;
  time?: string;
  /** Label for the doc type ("Daily Note", "Progress Report", "Evaluation", ...). */
  docType: string;
  cptCode?: string;
  /** Free text searched in addition to name/subtitle/date (note content). */
  searchText: string;
  noteId?: number;
  /** PocketChart client id (unset for contractor patients). */
  clientId?: number;
  /** Set for eval rows — drives the fax badge + Fax / Log actions on signed evals. */
  evalRow?: EvalRow;
  /** Recert coming due per compliance tracking (no eval started yet); `date` is the due date. */
  recertDue?: boolean;
  navTarget: string;
  navState?: Record<string, unknown>;
}

const NOTE_TYPES: Record<string, { label: string; category: QueueItem['category'] }> = {
  soap: { label: 'Daily Note', category: 'note' },
  progress_report: { label: 'Progress Report', category: 'note' },
  non_billing: { label: 'Non-billing Note', category: 'note' },
  recertification: { label: 'Recert', category: 'eval' },
  evaluation: { label: 'Evaluation', category: 'eval' },
  discharge: { label: 'Discharge', category: 'dc' },
};

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'needs', label: 'Needs attention' },
  { key: 'missing', label: 'Not started' },
  { key: 'draft', label: 'Incomplete / unsigned' },
  { key: 'signed', label: 'Completed' },
  { key: 'all', label: 'All' },
];

const TYPE_FILTERS: { key: TypeFilter; label: string }[] = [
  { key: 'all', label: 'All types' },
  { key: 'eval', label: 'Evals & Recerts' },
  { key: 'note', label: 'Notes & PRs' },
  { key: 'dc', label: 'Discharges' },
];

const STATUS_GROUPS: Record<QueueItem['status'], { label: string; order: string }> = {
  draft: { label: 'Started / Incomplete', order: '0' },
  missing: { label: 'Not Started', order: '1' },
  signed: { label: 'Completed', order: '2' },
};

function matchesStatus(filter: StatusFilter, status: QueueItem['status']): boolean {
  if (filter === 'all') return true;
  if (filter === 'needs') return status !== 'signed';
  return filter === status;
}

/** Drafts go "late" after 2 days for notes, 7 for evals (matches the Evals queue); recerts once past due. */
function isLate(item: QueueItem): boolean {
  if (item.recertDue) return daysSince(item.date) > 0;
  return item.status === 'draft' && daysSince(item.date) > (item.category === 'eval' ? 7 : 2);
}

const QUEUE_PREFS_KEY = 'pocketchart.docQueue.prefs';
function loadQueuePrefs(): { status: StatusFilter; type: TypeFilter; groupBy: QueueGroupBy; sort: QueueSort } {
  const defaults = { status: 'needs' as StatusFilter, type: 'all' as TypeFilter, groupBy: 'status' as QueueGroupBy, sort: 'oldest' as QueueSort };
  try {
    const raw = localStorage.getItem(QUEUE_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        status: STATUS_FILTERS.some((f) => f.key === p.status) ? p.status : defaults.status,
        type: TYPE_FILTERS.some((f) => f.key === p.type) ? p.type : defaults.type,
        groupBy: ['status', 'client', 'date'].includes(p.groupBy) ? p.groupBy : defaults.groupBy,
        sort: p.sort === 'newest' ? 'newest' : 'oldest',
      };
    }
  } catch { /* storage unavailable — fall back to defaults */ }
  return defaults;
}

function formatDate(dateStr: string): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTime12(time24: string): string {
  if (!time24) return '';
  const [hStr, mStr] = time24.split(':');
  const h = parseInt(hStr, 10);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${h12}:${mStr} ${suffix}`;
}

function daysSince(dateStr: string): number {
  const d = new Date(dateStr + 'T00:00:00');
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
}

function noteToItem(n: UnifiedNote): QueueItem {
  const type = NOTE_TYPES[n.note_type] || NOTE_TYPES.soap;
  const isContractor = n.source_type === 'contractor';
  return {
    key: `note-${n.id}`,
    status: n.signed_at ? 'signed' : 'draft',
    category: type.category,
    subjectName: isContractor
      ? (n.contractor_patient_name || n.patient_name || 'Unknown patient').trim()
      : `${n.client_first_name || ''} ${n.client_last_name || ''}`.trim() || 'Unknown client',
    subtitle: isContractor ? n.entity_name || undefined : undefined,
    sourceType: isContractor ? 'contractor' : 'client',
    date: n.date_of_service,
    time: n.time_in || undefined,
    docType: type.label,
    cptCode: n.cpt_code || undefined,
    searchText: `${n.subjective || ''} ${n.assessment || ''}`,
    noteId: n.id,
    clientId: isContractor ? undefined : n.client_id,
    navTarget: isContractor ? `/contractor-note/${n.id}` : `/clients/${n.client_id}/note/${n.id}`,
  };
}

function evalToItem(e: EvalRow): QueueItem {
  const isDischarge = e.eval_type === 'discharge';
  const isReassessment = e.eval_type === 'reassessment';
  return {
    key: `eval-${e.id}`,
    status: e.signed_at ? 'signed' : 'draft',
    category: isDischarge ? 'dc' : 'eval',
    subjectName: `${e.first_name || ''} ${e.last_name || ''}`.trim() || 'Unknown client',
    sourceType: 'client',
    date: e.eval_date,
    docType: isDischarge ? 'Discharge Eval' : isReassessment ? 'Re-eval / Recert' : 'Evaluation',
    searchText: '',
    evalRow: e,
    clientId: e.client_id,
    navTarget: `/clients/${e.client_id}/eval/${e.id}`,
  };
}

export default function NotesOverviewPage() {
  const navigate = useNavigate();
  const sectionColor = useSectionColor();
  const [allItems, setAllItems] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [noteInvoiceMap, setNoteInvoiceMap] = useState<Record<number, { invoice_id: number; invoice_number: string; status: string }>>({});
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() => loadQueuePrefs().status);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(() => loadQueuePrefs().type);
  const [groupBy, setGroupBy] = useState<QueueGroupBy>(() => loadQueuePrefs().groupBy);
  const [sort, setSort] = useState<QueueSort>(() => loadQueuePrefs().sort);
  /** Signed eval being faxed from the list (opens FaxSendModal prefilled). */
  const [faxTarget, setFaxTarget] = useState<EvalRow | null>(null);
  /** Signed eval whose physician-signature log is open. */
  const [logTarget, setLogTarget] = useState<EvalRow | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind: ToastKind } | null>(null);

  const showToast = (msg: string, kind: ToastKind = 'success') => {
    setToast({ msg, kind });
    window.setTimeout(() => setToast(null), kind === 'error' ? 7000 : 4000);
  };

  useEffect(() => {
    try {
      localStorage.setItem(QUEUE_PREFS_KEY, JSON.stringify({ status: statusFilter, type: typeFilter, groupBy, sort }));
    } catch { /* ignore */ }
  }, [statusFilter, typeFilter, groupBy, sort]);

  useEffect(() => {
    loadData();
  }, []);

  /** `silent` refreshes in place without the full-page loading state (which would unmount an open modal). */
  const loadData = async (silent = false) => {
    try {
      if (!silent) setLoading(true);

      // Single-shot unified load: ALL notes (client + contractor) come back enriched
      // with subject names + source_type, so the page no longer iterates per-client.
      const unified: UnifiedNote[] = await window.api.notes.listAll();
      const items: QueueItem[] = unified.map(noteToItem);

      try {
        const evals: EvalRow[] = await window.api.evaluations.listAll();
        items.push(...evals.map(evalToItem));
      } catch {
        // Evals are optional here — the notes queue still works without them.
      }

      // Past appointments in the last 30 days that have no documentation yet.
      try {
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        const today = new Date();
        const appts: Appointment[] = await window.api.appointments.list({
          startDate: thirtyDaysAgo.toISOString().slice(0, 10),
          endDate: today.toISOString().slice(0, 10),
        });

        // Build a client map only for client-appt rendering (contractor appts carry their
        // own names via the appointment join, no extra lookup needed).
        const clients: Client[] = await window.api.clients.list().catch(() => []);
        const clientMap = new Map<number, Client>();
        clients.forEach((c) => clientMap.set(c.id, c));

        const noteIds = new Set(unified.map((n) => n.id));

        for (const appt of appts) {
          if (appt.status === 'cancelled') continue;
          const apptDate = new Date(appt.scheduled_date + 'T00:00:00');
          if (apptDate > today) continue;

          const isContractorAppt = Boolean(appt.entity_id);
          const isEvalAppt = !isContractorAppt && (appt.session_type === 'eval' || appt.session_type === 'recert');
          if (isEvalAppt ? appt.evaluation_id : appt.note_id && noteIds.has(appt.note_id)) continue;

          const base = {
            key: `appt-${appt.id}`,
            status: 'missing' as const,
            date: appt.scheduled_date,
            time: appt.scheduled_time || undefined,
            searchText: '',
          };

          if (isContractorAppt) {
            // Skip contractor appts whose entity doesn't require notes (PocketChart
            // already hides the "Write Note" button for those — don't badge them as missing).
            if (appt.entity_requires_notes === 0) continue;
            items.push({
              ...base,
              category: 'note',
              docType: 'Daily Note',
              subjectName: (appt.patient_name || appt.contractor_patient_name || 'Unknown patient').trim(),
              subtitle: appt.entity_name || undefined,
              sourceType: 'contractor',
              navTarget: `/contractor-note/new?appointmentId=${appt.id}`,
            });
            continue;
          }

          const client = clientMap.get(appt.client_id);
          if (!client) continue;
          const subjectName = `${client.first_name} ${client.last_name}`;
          if (isEvalAppt) {
            // Same entry point the calendar uses for eval/recert appointments.
            const isRecert = appt.session_type === 'recert';
            items.push({
              ...base,
              category: 'eval',
              docType: isRecert ? 'Re-eval / Recert' : 'Evaluation',
              subjectName,
              sourceType: 'client',
              clientId: client.id,
              navTarget: `/clients/${client.id}/eval/new?type=${isRecert ? 'reassessment' : 'initial'}`,
              navState: { appointmentId: appt.id, appointmentDate: appt.scheduled_date },
            });
          } else {
            items.push({
              ...base,
              category: 'note',
              docType: 'Daily Note',
              subjectName,
              sourceType: 'client',
              clientId: client.id,
              navTarget: `/clients/${client.id}/note/new`,
              navState: {
                appointmentId: appt.id,
                appointmentDate: appt.scheduled_date,
                appointmentTime: appt.scheduled_time,
                appointmentDuration: appt.duration_minutes,
              },
            });
          }
        }
      } catch {
        // Missing-documentation detection is best-effort.
      }

      // Recerts coming due (or overdue) per compliance tracking, unless one is already
      // underway: an unsigned re-eval/recert or a recert appointment awaiting its eval.
      try {
        const todayIso = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local
        const due: RecertDueRow[] = await window.api.compliance.listRecertsDue(
          addDays(todayIso, RECERT_UPCOMING_WINDOW_DAYS),
        );
        const underway = new Set(
          items
            .filter((i) => i.category === 'eval' && i.status !== 'signed')
            .map((i) => i.clientId),
        );
        for (const r of due) {
          const subjectName = `${r.first_name || ''} ${r.last_name || ''}`.trim() || 'Unknown client';
          if (underway.has(r.client_id)) continue;
          items.push({
            key: `recert-${r.client_id}`,
            status: 'missing',
            category: 'eval',
            docType: 'Recert due',
            subjectName,
            sourceType: 'client',
            date: r.next_recert_due.slice(0, 10),
            searchText: 'recert recertification',
            recertDue: true,
            clientId: r.client_id,
            navTarget: `/clients/${r.client_id}/eval/new?type=reassessment`,
          });
        }
      } catch {
        // Compliance tracking may be unavailable on this tier — skip upcoming recerts.
      }

      // Load invoice statuses for notes (regular client notes only — contractor notes
      // bill through the contract-invoicing flow which isn't part of this view).
      try {
        const invoiceStatuses = await window.api.invoices.noteStatuses();
        setNoteInvoiceMap(invoiceStatuses);
      } catch {
        setNoteInvoiceMap({});
      }

      setAllItems(items);
    } catch (err) {
      console.error('Failed to load notes:', err);
    } finally {
      setLoading(false);
    }
  };

  // Search + type narrow first, so the Show dropdown counts reflect them.
  const query = searchQuery.trim().toLowerCase();
  const typedItems = allItems
    .filter((i) => typeFilter === 'all' || i.category === typeFilter)
    .filter((i) => !query || [
      i.subjectName, i.subtitle || '', i.date, formatDate(i.date), i.docType, i.searchText,
    ].some((f) => f.toLowerCase().includes(query)));

  const statusCounts = Object.fromEntries(
    STATUS_FILTERS.map((f) => [f.key, typedItems.filter((i) => matchesStatus(f.key, i.status)).length]),
  ) as Record<StatusFilter, number>;

  const items = typedItems
    .filter((i) => matchesStatus(statusFilter, i.status))
    .sort((a, b) => {
      const cmp = a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || '');
      return sort === 'oldest' ? cmp : -cmp;
    });

  const groups = (() => {
    const map = new Map<string, { key: string; label: string; icon?: React.ReactNode; order: string; items: QueueItem[] }>();
    for (const item of items) {
      let key: string, label: string, order: string, icon: React.ReactNode | undefined;
      switch (groupBy) {
        case 'status':
          key = item.status;
          ({ label, order } = STATUS_GROUPS[item.status]);
          icon = item.status === 'draft'
            ? <PenLine size={14} className="text-blue-600" />
            : item.status === 'missing'
            ? <CalendarCheck size={14} className="text-amber-600" />
            : <CheckCircle size={14} className="text-emerald-600" />;
          break;
        case 'client':
          key = `${item.sourceType}-${item.subjectName.toLowerCase()}`;
          label = item.subjectName;
          order = item.subjectName.toLowerCase();
          break;
        case 'date':
          key = item.date;
          label = formatDate(item.date);
          order = item.date;
          break;
      }
      if (!map.has(key)) map.set(key, { key, label, icon, order, items: [] });
      map.get(key)!.items.push(item);
    }
    const sorted = [...map.values()].sort((a, b) => a.order.localeCompare(b.order));
    // Date groups follow the sort direction.
    if (groupBy === 'date' && sort === 'newest') sorted.reverse();
    return sorted.map((g) => ({ ...g, lateCount: g.items.filter(isLate).length }));
  })();

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[400px]">
        <div className="text-[var(--color-text-secondary)]">Loading notes...</div>
      </div>
    );
  }

  return (
    <div className="p-8">
      {/* Header */}
      <div className="page-header">
        <div className="flex items-center gap-3">
          <button
            className="btn-ghost p-2"
            onClick={() => navigate('/')}
            title="Back to dashboard"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="page-title flex items-center gap-2">
              <FileText className="w-6 h-6" style={{ color: sectionColor.color }} />
              Documentation Queue
            </h1>
            <p className="text-[var(--color-text-secondary)] mt-1">
              Notes that need your attention
            </p>
          </div>
        </div>
      </div>

      {/* Search, then filters */}
      <div className="relative mb-3 max-w-md">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)]" />
        <input
          type="text"
          className="input pl-8 w-full"
          placeholder="Search by client, content, date..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap items-center gap-4 mb-4 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-[var(--color-text-secondary)] font-medium">Type</span>
          <select
            className="input py-1 text-xs w-auto"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
          >
            {TYPE_FILTERS.map((f) => (
              <option key={f.key} value={f.key}>{f.label}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[var(--color-text-secondary)] font-medium">Show</span>
          <select
            className="input py-1 text-xs w-auto"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          >
            {STATUS_FILTERS.map((f) => (
              <option key={f.key} value={f.key}>{f.label} ({statusCounts[f.key]})</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[var(--color-text-secondary)] font-medium">Group by</span>
          <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-0.5">
            {([
              { key: 'status' as QueueGroupBy, label: 'Status' },
              { key: 'client' as QueueGroupBy, label: 'Client' },
              { key: 'date' as QueueGroupBy, label: 'Date' },
            ]).map((g) => (
              <button
                key={g.key}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  groupBy === g.key
                    ? 'bg-white text-[var(--color-text)] shadow-sm'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                }`}
                onClick={() => setGroupBy(g.key)}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
        <button
          className="flex items-center gap-1 px-2 py-1 rounded-md font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text)] hover:bg-gray-100 transition-colors"
          onClick={() => setSort(sort === 'oldest' ? 'newest' : 'oldest')}
          title="Toggle sort direction"
        >
          {sort === 'oldest' ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
          {sort === 'oldest' ? 'Oldest first' : 'Newest first'}
        </button>
      </div>

      <div className="max-w-3xl">
      {items.length === 0 ? (
        <div className="card p-6 text-center text-xs text-[var(--color-text-secondary)]">
          {query
            ? 'Nothing matches your search.'
            : statusFilter === 'needs' ? 'Nothing needs your attention. All caught up!'
            : 'Nothing to show for these filters.'}
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <div key={group.key}>
              <div className="flex items-center gap-2 mb-2">
                {group.icon}
                <h3 className="text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide">{group.label}</h3>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-600">{group.items.length}</span>
                {group.lateCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-red-100 text-red-700">{group.lateCount} late</span>
                )}
              </div>
              <div className="card overflow-hidden divide-y divide-[var(--color-border)]">
                {group.items.map((item) => {
                  const daysOld = daysSince(item.date);
                  const late = isLate(item);
                  const invoiceInfo = item.noteId ? noteInvoiceMap[item.noteId] : undefined;
                  const accent = item.status === 'missing'
                    ? 'border-l-amber-400'
                    : item.status === 'signed' ? 'border-l-emerald-300'
                    : late ? 'border-l-red-400 bg-red-50/30' : item.sourceType === 'contractor' ? 'border-l-purple-300' : 'border-l-blue-300';
                  return (
                    <div
                      key={item.key}
                      className={`flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-gray-50 transition-colors border-l-4 ${accent}`}
                      onClick={() => navigate(item.navTarget, item.navState ? { state: item.navState } : undefined)}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-[var(--color-text)] truncate flex items-center gap-1">
                          {item.subjectName}
                          {item.sourceType === 'contractor' && (
                            <span className="px-1 py-0.5 rounded text-[9px] font-semibold bg-purple-100 text-purple-700 flex-shrink-0">Contract</span>
                          )}
                          {item.docType !== 'Daily Note' && (
                            <span className={`px-1 py-0.5 rounded text-[9px] font-semibold flex-shrink-0 ${
                              item.category === 'eval' ? 'bg-violet-100 text-violet-700'
                              : item.category === 'dc' ? 'bg-rose-100 text-rose-700'
                              : 'bg-teal-100 text-teal-700'
                            }`}>{item.docType}</span>
                          )}
                        </p>
                        <p className="text-[10px] text-[var(--color-text-secondary)] truncate">
                          {item.subtitle ? `${item.subtitle} · ` : ''}
                          {formatDate(item.date)}
                          {item.time ? ` at ${formatTime12(item.time)}` : ''}
                          {item.cptCode ? ` · ${item.cptCode}` : ''}
                        </p>
                      </div>
                      {invoiceInfo && (
                        invoiceInfo.status === 'paid' ? (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0 bg-emerald-100 text-emerald-700">
                            <DollarSign size={9} /> Paid
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0 bg-blue-100 text-blue-700">
                            <Receipt size={9} /> Invoiced
                          </span>
                        )
                      )}
                      {item.status === 'signed' && item.evalRow && (
                        <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <EvalFaxBadge item={item.evalRow} />
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-[var(--color-border)] bg-white text-[10px] font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-primary)] hover:border-[var(--color-primary)] transition-colors"
                            title={item.evalRow.fax_status ? 'Fax this eval again' : 'Fax this eval to the referring MD'}
                            onClick={() => setFaxTarget(item.evalRow!)}
                          >
                            <Send size={10} />
                            {item.evalRow.fax_status ? 'Re-fax' : 'Fax'}
                          </button>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-[var(--color-border)] bg-white text-[10px] font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-primary)] hover:border-[var(--color-primary)] transition-colors"
                            title="Signature log: fax attempts + follow-up calls (exportable for audits)"
                            onClick={() => setLogTarget(item.evalRow!)}
                          >
                            <History size={10} />
                            Log
                          </button>
                        </div>
                      )}
                      {item.recertDue ? (
                        <>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                            late ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                          }`}>
                            {daysOld > 0 ? `Overdue ${daysOld}d` : daysOld === 0 ? 'Due today' : `Due in ${-daysOld}d`}
                          </span>
                          <span className="text-[10px] text-[var(--color-primary)] font-medium shrink-0">+ Start re-eval</span>
                        </>
                      ) : item.status === 'missing' ? (
                        <>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 font-medium shrink-0">
                            Not started · {daysOld}d ago
                          </span>
                          <span className="text-[10px] text-[var(--color-primary)] font-medium shrink-0">+ Create</span>
                        </>
                      ) : item.status === 'signed' ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0 bg-emerald-100 text-emerald-700">
                          <CheckCircle size={9} /> Signed
                        </span>
                      ) : (
                        <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                          late ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'
                        }`}>
                          <PenLine size={9} />
                          {late ? `Late (${daysOld}d)` : 'Draft'}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
      </div>

      {faxTarget && (
        <FaxSendModal
          isOpen
          onClose={() => setFaxTarget(null)}
          clientId={faxTarget.client_id}
          documentId={faxTarget.id}
          docType="eval"
          referringPhysicianId={faxTarget.referring_physician_id ?? null}
          referringPhysicianName={faxTarget.referring_physician || ''}
          referringFax={faxTarget.referring_fax || ''}
          onSent={(info) => {
            loadData(true);
            const who = info.recipientName || info.faxNumber || 'physician';
            showToast(`Fax queued to ${who}. Status will update once the fax service confirms delivery.`);
          }}
        />
      )}

      {logTarget && (
        <SignatureLogModal
          evalId={logTarget.id}
          onClose={() => setLogTarget(null)}
          onChanged={() => loadData(true)}
        />
      )}

      {toast && (
        <div
          role="status"
          className={`fixed bottom-6 right-6 z-[60] max-w-md flex items-start gap-2 px-4 py-3 rounded-lg shadow-lg text-sm text-white ${
            toast.kind === 'error' ? 'bg-red-600' : 'bg-emerald-600'
          }`}
        >
          {toast.kind === 'error' ? <AlertTriangle size={16} className="mt-0.5 shrink-0" /> : <CheckCircle size={16} className="mt-0.5 shrink-0" />}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
