import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, Check, CheckCheck, CheckCircle,
  Clock, PenLine, Plus, Printer, Search,
} from 'lucide-react';
import FaxSendModal from '../components/FaxSendModal';
import SignatureLogModal from '../components/SignatureLogModal';
import { openAppointmentDoc } from '../utils/appointmentDoc';
import { addDays } from '../../shared/recert';
import {
  DOC_TYPE_LABEL, RECENT_SIGNED_DAYS, loadDocumentation, shortDate, sortItems,
  type CellState, type ClientRow, type DocAction, type DocCell, type DocumentationData,
  type EvalRow, type NoteItem, type NoteSection, type SortColumn, type SortState, type VisitCell,
} from '../utils/documentationData';

/**
 * Documentation — one page for notes, progress reports, evals and recerts
 * (replaces the old "Notes / PRs" and "Evals / Recerts" pages).
 *
 *  - By client: one row per person — Evaluation, Plan of care, then a box per
 *    past visit. Empty dashed boxes are documents still owed; click to start.
 *  - By note: one line per document in three sections (Due → Drafts / saved →
 *    Signed), each with the single button that moves it forward.
 *
 * All of the rules live in utils/documentationData.ts.
 */

type View = 'client' | 'note';
type Scope = 'needs' | 'all';
type ToastKind = 'success' | 'error';

const PREFS_KEY = 'pocketchart.documentation.prefs';
const VISITS_SHOWN = 5;
/** Cap on how many completed lines render at once under "All". */
const COMPLETE_PAGE = 150;

interface Prefs { view: View; scope: Scope; sort: SortState }
const DEFAULT_PREFS: Prefs = { view: 'client', scope: 'needs', sort: { column: 'date', dir: 'asc' } };

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return {
      view: p.view === 'note' ? 'note' : 'client',
      scope: p.scope === 'all' ? 'all' : 'needs',
      sort: {
        column: ['type', 'name', 'date'].includes(p.sort?.column) ? p.sort.column : 'date',
        dir: p.sort?.dir === 'desc' ? 'desc' : 'asc',
      },
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

const SECTIONS: Array<{ key: NoteSection; title: string; hint: string; color: string }> = [
  { key: 'due', title: 'Due', hint: 'nothing written yet', color: '#f59e0b' },
  { key: 'draft', title: 'Drafts / saved', hint: 'started, not signed', color: '#3b82f6' },
  { key: 'signed', title: 'Signed', hint: '', color: '#34d399' },
];

const SORT_COLUMNS: Array<{ key: SortColumn; label: string }> = [
  { key: 'type', label: 'Type' },
  { key: 'name', label: 'Name' },
  { key: 'date', label: 'Date' },
];

const CELL_ICON: Partial<Record<CellState, React.ReactNode>> = {
  due: <Plus size={12} strokeWidth={2.4} />,
  overdue: <Plus size={12} strokeWidth={2.4} />,
  draft: <PenLine size={12} strokeWidth={2.2} />,
  late: <PenLine size={12} strokeWidth={2.2} />,
  signed: <Printer size={12} strokeWidth={2.2} />,
  sent: <Clock size={12} strokeWidth={2.2} />,
  done: <CheckCheck size={12} strokeWidth={2.2} />,
};

const BUTTON_ICON = {
  plus: <Plus size={12} strokeWidth={2.4} />,
  pen: <PenLine size={12} strokeWidth={2.2} />,
  fax: <Printer size={12} strokeWidth={2.2} />,
};

function Steps({ done }: { done: number }) {
  return (
    <span className="docv-steps">
      {['Signed', 'Sent', 'Received'].map((label, i) => (
        <span key={label} className={i < done ? 'on' : i === done ? 'next' : ''}>{label}</span>
      ))}
    </span>
  );
}

/** The Evaluation / Plan-of-care box. */
function DocBox({ cell, onRun }: { cell: DocCell; onRun: (a?: DocAction) => void }) {
  const body = (
    <>
      <span className="d">{cell.top || ' '}</span>
      <span className="s">{CELL_ICON[cell.state]}{cell.text}</span>
      {cell.step !== undefined && <Steps done={cell.step} />}
    </>
  );
  return cell.action
    ? <button type="button" className={`docv-cell doc ${cell.state}`} onClick={() => onRun(cell.action)}>{body}</button>
    : <div className={`docv-cell doc ${cell.state}`}>{body}</div>;
}

/** One past visit. */
function VisitBox({ cell, today, onRun }: { cell: VisitCell; today: string; onRun: (a?: DocAction) => void }) {
  const icon = cell.state === 'done' ? <Check size={12} strokeWidth={2.4} />
    : cell.state === 'due' || cell.state === 'overdue' ? <Plus size={12} strokeWidth={2.4} />
    : null;
  const body = (
    <>
      <span className="d">{shortDate(cell.date, today)}{cell.tag ? <> <span className="k">{cell.tag}</span></> : null}</span>
      <span className="s">{icon}{cell.text}</span>
    </>
  );
  return cell.action
    ? <button type="button" className={`docv-cell ${cell.state}`} onClick={() => onRun(cell.action)}>{body}</button>
    : <div className={`docv-cell ${cell.state}`}>{body}</div>;
}

export default function DocumentationPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [data, setData] = useState<DocumentationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>(() => {
    const asked = params.get('view');
    return asked === 'note' || asked === 'client' ? asked : loadPrefs().view;
  });
  const [scope, setScope] = useState<Scope>(() => loadPrefs().scope);
  const [sort, setSort] = useState<SortState>(() => loadPrefs().sort);
  const [search, setSearch] = useState('');
  /** Rows whose older visits are opened up. */
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  /** How many completed lines to show beyond the last-7-days default (0 = just recent). */
  const [olderShown, setOlderShown] = useState(0);
  const [faxTarget, setFaxTarget] = useState<EvalRow | null>(null);
  const [logTarget, setLogTarget] = useState<EvalRow | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind: ToastKind } | null>(null);

  const showToast = (msg: string, kind: ToastKind = 'success') => {
    setToast({ msg, kind });
    window.setTimeout(() => setToast(null), kind === 'error' ? 7000 : 4000);
  };

  /** `silent` refreshes in place (a full reload would unmount an open modal). */
  const load = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      setData(await loadDocumentation());
      setLoadError(null);
    } catch (err) {
      console.error('Failed to load documentation:', err);
      if (!silent) setLoadError('Could not load your documentation. Try reopening this page.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  // Links such as the dashboard's to-do rows can ask for a view (?view=note).
  useEffect(() => {
    const asked = params.get('view');
    if (asked === 'note' || asked === 'client') setView(asked);
  }, [params]);

  useEffect(() => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ view, scope, sort })); } catch { /* storage unavailable */ }
  }, [view, scope, sort]);

  const run = (action?: DocAction) => {
    if (!action) return;
    if (action.kind === 'nav') navigate(action.to);
    else if (action.kind === 'appt') void openAppointmentDoc(action.appt, navigate);
    else if (action.kind === 'fax') setFaxTarget(action.evalRow);
    else setLogTarget(action.evalRow);
  };

  const toggleSort = (column: SortColumn) =>
    setSort((s) => (s.column === column ? { column, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { column, dir: 'asc' }));

  const q = search.trim().toLowerCase();
  const today = data?.today || '';

  const rows = useMemo(
    () => (data?.rows || []).filter((r) => !q || r.name.toLowerCase().includes(q)),
    [data, q],
  );
  const items = useMemo(
    () => (data?.items || []).filter((i) =>
      !q || i.name.toLowerCase().includes(q) || DOC_TYPE_LABEL[i.type].toLowerCase().includes(q)),
    [data, q],
  );

  const needRows = rows.filter((r) => r.needs);
  const shownRows = scope === 'all' ? rows : needRows;
  const openItems = items.filter((i) => !i.complete);

  const recentCutoff = today ? addDays(today, -RECENT_SIGNED_DAYS) : '';
  const sections = useMemo(() => SECTIONS.map((sec) => {
    const mine = items.filter((i) => i.section === sec.key);
    const open = sortItems(mine.filter((i) => !i.complete), sort);
    if (sec.key !== 'signed' || scope !== 'all') return { ...sec, list: open, olderLeft: 0 };
    const complete = mine.filter((i) => i.complete);
    const recent = complete.filter((i) => (i.signedDate || i.date) >= recentCutoff);
    // Older completed documents come in newest-first pages, then follow the chosen sort.
    const older = complete
      .filter((i) => (i.signedDate || i.date) < recentCutoff)
      .sort((a, b) => b.date.localeCompare(a.date));
    const list = [...open, ...sortItems([...recent, ...older.slice(0, olderShown)], sort)];
    return { ...sec, list, olderLeft: Math.max(0, older.length - olderShown) };
  }), [items, sort, scope, olderShown, recentCutoff]);

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[400px]">
        <div className="text-[var(--color-text-secondary)]">Loading documentation...</div>
      </div>
    );
  }

  const scopeOptions: Array<[Scope, string]> = view === 'client'
    ? [['needs', `Needs something (${needRows.length})`], ['all', `All active (${rows.length})`]]
    : [['needs', `Needs something (${openItems.length})`], ['all', 'All']];

  const signedHint = scope !== 'all' ? 'still needs a step'
    : olderShown > 0 ? 'still needs a step, then completed' : `still needs a step, then completed in the last ${RECENT_SIGNED_DAYS} days`;

  return (
    <div className="p-8 docv">
      <div className="page-header" style={{ marginBottom: '0.875rem' }}>
        <h1 className="page-title">Documentation</h1>
      </div>

      <div className="card docv-viewbox">
        <span className="lbl">View</span>
        <div className="docv-seg" role="tablist" aria-label="View">
          {([['client', 'By client'], ['note', 'By note']] as Array<[View, string]>).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={view === key} className={view === key ? 'on' : ''} onClick={() => setView(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {loadError ? (
        <div className="card docv-empty">{loadError}</div>
      ) : (
        <div className="docv-layout">
          <div className="card docv-list">
            <div className="docv-toolbar">
              <div className="docv-search">
                <Search size={14} />
                <input
                  type="text"
                  placeholder={view === 'client' ? 'Search client…' : 'Search client or type…'}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <span style={{ flex: 1 }} />
              <div className="docv-seg">
                {scopeOptions.map(([key, label]) => (
                  <button key={key} type="button" className={scope === key ? 'on' : ''} onClick={() => setScope(key)}>{label}</button>
                ))}
              </div>
            </div>

            {view === 'client' ? (
              <div className="docv-tablewrap">
                <table className="docv-table">
                  <thead>
                    <tr>
                      <th>Client</th>
                      <th>Evaluation</th>
                      <th>Plan of care</th>
                      <th>Past visits <small>· newest first</small></th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownRows.length === 0 ? (
                      <tr><td colSpan={4} className="docv-empty">
                        {q ? 'No clients match.' : scope === 'needs' ? 'Nothing needs you. All caught up!' : 'No active clients yet.'}
                      </td></tr>
                    ) : shownRows.map((row: ClientRow) => {
                      const open = expanded.has(row.key);
                      const visits = open ? row.visits : row.visits.slice(0, VISITS_SHOWN);
                      const hidden = row.visits.length - VISITS_SHOWN;
                      return (
                        <tr key={row.key}>
                          <td>
                            {row.clientId
                              ? <button type="button" className="docv-name" title="Open chart" onClick={() => navigate(`/clients/${row.clientId}`)}>{row.name}</button>
                              : row.contractorPatientId
                                ? <button type="button" className="docv-name" title={row.entityName ? `Open contract chart · ${row.entityName}` : 'Open contract chart'} onClick={() => navigate(`/contract-patients/${row.contractorPatientId}`)}>{row.name}</button>
                                : <span className="docv-name" title={row.entityName ? `Contract · ${row.entityName}` : 'Contract patient'}>{row.name}</span>}
                          </td>
                          <td><DocBox cell={row.evalCell} onRun={run} /></td>
                          <td><DocBox cell={row.pocCell} onRun={run} /></td>
                          <td>
                            <div className="docv-visits">
                              {visits.map((v) => <VisitBox key={v.key} cell={v} today={today} onRun={run} />)}
                              {hidden > 0 && (
                                <button
                                  type="button"
                                  className="docv-older"
                                  title={open ? 'Show only the latest visits' : `Show ${hidden} older visit${hidden === 1 ? '' : 's'}`}
                                  onClick={() => setExpanded((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(row.key)) next.delete(row.key); else next.add(row.key);
                                    return next;
                                  })}
                                >
                                  {open ? '‹ fewer' : 'older ›'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div>
                <div className="docv-qgrid docv-qhead">
                  {SORT_COLUMNS.map((col) => {
                    const on = sort.column === col.key;
                    return (
                      <button
                        key={col.key}
                        type="button"
                        className={`docv-sort ${on ? 'on' : ''}`}
                        aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                        title={on
                          ? `Sorted by ${col.label.toLowerCase()} — click to reverse`
                          : `Sort by ${col.label.toLowerCase()}`}
                        onClick={() => toggleSort(col.key)}
                      >
                        {col.label}
                        {on ? (sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />) : <ArrowUpDown size={11} />}
                      </button>
                    );
                  })}
                  <span />
                  <span />
                </div>

                {sections.every((sec) => sec.list.length === 0) ? (
                  <div className="docv-empty">{q ? 'Nothing matches your search.' : 'Nothing here. All caught up!'}</div>
                ) : sections.map((sec) => (sec.list.length === 0 && sec.olderLeft === 0 ? null : (
                  <React.Fragment key={sec.key}>
                    <div className="docv-qsec">
                      <span className="dot" style={{ background: sec.color }} />
                      {sec.title}
                      <span className="ct">{sec.list.length}</span>
                      <span className="hint">{sec.key === 'signed' ? signedHint : sec.hint}</span>
                    </div>
                    {sec.list.map((item: NoteItem) => (
                      <div
                        key={item.key}
                        className={`docv-qgrid docv-qrow ${item.complete ? 'complete' : ''}`}
                        onClick={() => run(item.action)}
                      >
                        <span className={`docv-type ty-${item.type}`}>{DOC_TYPE_LABEL[item.type]}</span>
                        <span className="docv-who">{item.name}</span>
                        <span className="docv-when">{shortDate(item.date, today)}</span>
                        <span className={`docv-age ${item.bad ? 'bad' : ''}`}>{item.age}</span>
                        {item.complete || !item.button ? (
                          <span className="docv-ok"><CheckCheck size={12} strokeWidth={2.2} />Complete</span>
                        ) : (
                          <button
                            type="button"
                            className={`docv-go ${item.button.solid ? '' : 'alt'}`}
                            onClick={(e) => { e.stopPropagation(); run(item.action); }}
                          >
                            {BUTTON_ICON[item.button.icon]}{item.button.label}
                          </button>
                        )}
                      </div>
                    ))}
                    {sec.olderLeft > 0 && (
                      <button type="button" className="docv-more" onClick={() => setOlderShown((n) => n + COMPLETE_PAGE)}>
                        Show older signed documents ({sec.olderLeft})
                      </button>
                    )}
                  </React.Fragment>
                )))}
              </div>
            )}
          </div>

          {view === 'client' && (
            <aside className="card docv-key" aria-label="Colour key">
              <h4>Key</h4>
              <div><i style={{ background: 'var(--color-surface)', border: '1.5px dashed var(--dv-due-bd)' }} />Due. Click to start it.</div>
              <div><i style={{ background: 'var(--dv-draft-bg)', borderColor: 'var(--dv-draft-bd)' }} />Draft</div>
              <div><i style={{ background: 'var(--dv-late-bg)', borderColor: 'var(--dv-late-bd)' }} />Late</div>
              <div><i style={{ background: 'var(--dv-signed-bg)', borderColor: 'var(--dv-signed-bd)' }} />Signed. Next step is yours.</div>
              <div><i style={{ background: 'var(--dv-sent-bg)', borderColor: 'var(--dv-sent-bd)' }} />Sent. Waiting on physician.</div>
              <div><i style={{ background: 'var(--dv-done-bg)', borderColor: 'var(--dv-done-bd)' }} />Complete</div>
            </aside>
          )}
        </div>
      )}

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
            void load(true);
            const who = info.recipientName || info.faxNumber || 'physician';
            showToast(`Fax queued to ${who}. Status will update once the fax service confirms delivery.`);
          }}
        />
      )}

      {logTarget && (
        <SignatureLogModal
          evalId={logTarget.id}
          onClose={() => { setLogTarget(null); void load(true); }}
          onChanged={() => void load(true)}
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
