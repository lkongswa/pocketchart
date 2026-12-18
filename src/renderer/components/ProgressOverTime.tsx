import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, ChevronDown, ChevronRight, Pencil, Plus, Table2, Trash2, TrendingUp } from 'lucide-react';
import type { Goal, GoalProgressEntry, MeasurementType, ProgressTask } from '../../shared/types';
import { formatMetricValue } from '../../shared/compose-goal-text';
import { calculateProgress, getMetricDirection } from '../../shared/goal-metrics';

/**
 * "Progress" on the client chart: how each goal, and each skill or task the
 * clinician tracks by hand, has done over time. One row per goal / task, one
 * column per date, plus a graph view (one small chart per row, each on its own
 * scale, so a percent and a cue level never share an axis).
 *
 * Goal rows are read from signed evals and notes and cannot be typed over here.
 * Skill / task rows are typed in here: a level, an accuracy and a short note.
 */

interface Props {
  clientId: number;
  /** Goals in the order the chart lists them. */
  goals: Goal[];
  histories: Record<number, GoalProgressEntry[]>;
  /** False when the chart is read-only (e.g. discharged): custom rows can't be edited. */
  canEdit?: boolean;
}

interface Cell {
  main: string;
  sub?: string;
  note?: string;
  /** Number to plot; null when the value is words only. */
  numeric: number | null;
  met?: boolean;
  tag?: string;
}

interface Row {
  key: string;
  kind: 'goal' | 'task';
  label: string;
  tag?: string;
  detail?: string;
  target?: string;
  targetNumeric?: number;
  percent: boolean;
  lowerIsBetter: boolean;
  dim?: boolean;
  cells: Map<string, Cell>;
  task?: ProgressTask;
}

const SOURCE_TAG: Record<string, string> = { eval: 'Eval', progress_report: 'PR', recert: 'Recert', discharge: 'DC' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayLabel = (iso: string) => {
  const [, m, d] = iso.split('-');
  return `${MONTHS[parseInt(m, 10) - 1] || ''} ${parseInt(d, 10)}`;
};
const fullDay = (iso: string) => `${dayLabel(iso)}, ${iso.slice(0, 4)}`;
const dayMs = (iso: string) => new Date(iso + 'T00:00:00').getTime();
const trimNumber = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10));
/** "3" → "Lvl 3"; anything already worded ("Level 3", "Mod cues") is kept as typed. */
const levelLabel = (raw: string) => (/^\d+(\.\d+)?$/.test(raw.trim()) ? `Lvl ${raw.trim()}` : raw.trim());

function goalRow(goal: Goal, history: GoalProgressEntry[]): Row {
  const mt = goal.measurement_type as MeasurementType;
  const direction = getMetricDirection(mt);
  const plottable = mt !== 'custom_text';
  const hasTarget = plottable && Boolean(goal.target_value);
  const baseline = goal.baseline_value ? goal.baseline : (history[0]?.numeric_value ?? 0);
  const cells = new Map<string, Cell>();
  // Oldest first, so a later entry on the same day wins.
  for (const e of history) {
    const date = (e.recorded_date || '').slice(0, 10);
    if (!date) continue;
    const numeric = plottable && Number.isFinite(e.numeric_value) ? e.numeric_value : null;
    cells.set(date, {
      main: formatMetricValue((e.measurement_type || mt) as MeasurementType, e.value, e.instrument || goal.instrument),
      numeric,
      tag: SOURCE_TAG[e.source_type],
      met: hasTarget && numeric !== null && calculateProgress(baseline, numeric, goal.target, direction) >= 100,
    });
  }
  return {
    key: `g${goal.id}`,
    kind: 'goal',
    label: goal.category || 'Goal',
    tag: goal.goal_type,
    detail: goal.goal_text,
    target: hasTarget ? formatMetricValue(mt, goal.target_value, goal.instrument) : undefined,
    targetNumeric: hasTarget ? goal.target : undefined,
    percent: mt === 'percentage',
    lowerIsBetter: direction === 'lower_is_better',
    dim: goal.status !== 'active',
    cells,
  };
}

function taskRow(task: ProgressTask): Row {
  const cells = new Map<string, Cell>();
  for (const e of task.entries) {
    const hasAcc = e.accuracy !== null && e.accuracy !== undefined;
    const acc = hasAcc ? `${trimNumber(e.accuracy as number)}%` : '';
    const lvl = e.level ? levelLabel(e.level) : '';
    cells.set(e.recorded_date, {
      main: acc || lvl || e.note,
      sub: acc && lvl ? lvl : undefined,
      note: (acc || lvl) && e.note ? e.note : undefined,
      numeric: hasAcc ? (e.accuracy as number) : null,
    });
  }
  return { key: `t${task.id}`, kind: 'task', label: task.name, percent: true, lowerIsBetter: false, cells, task };
}

// ── One small line chart ──

const W = 320;
const H = 132;
const PAD = { l: 34, r: 40, t: 16, b: 22 };

function MiniChart({ row, domain }: { row: Row; domain: [number, number] }) {
  const [hover, setHover] = useState<number | null>(null);
  const points = useMemo(
    () => [...row.cells.entries()]
      .filter(([, c]) => c.numeric !== null)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, c]) => ({ date, cell: c, v: c.numeric as number })),
    [row],
  );

  const values = points.map((p) => p.v).concat(row.targetNumeric !== undefined ? [row.targetNumeric] : []);
  let lo = row.percent ? 0 : Math.min(...values);
  let hi = row.percent ? 100 : Math.max(...values);
  if (!row.percent) {
    const pad = (hi - lo) * 0.15 || 1;
    lo -= pad; hi += pad;
  }
  const [t0, t1] = domain;
  const x = (iso: string) => (t1 === t0 ? (PAD.l + W - PAD.r) / 2 : PAD.l + ((dayMs(iso) - t0) / (t1 - t0)) * (W - PAD.l - PAD.r));
  const y = (v: number) => H - PAD.b - ((v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);

  const title = (
    <div className="flex items-baseline gap-1.5 mb-1 min-w-0">
      <span className="text-xs font-semibold text-[var(--color-text)] truncate" title={row.detail || row.label}>{row.label}</span>
      {row.tag && <span className="text-[10px] font-semibold text-[var(--color-text-secondary)]">{row.tag}</span>}
      {row.lowerIsBetter && <span className="text-[10px] text-[var(--color-text-secondary)]">lower is better</span>}
    </div>
  );

  if (points.length === 0) {
    return (
      <div className="rounded-lg border border-[var(--color-border)] p-2.5" data-progress-chart={row.key}>
        {title}
        <p className="text-xs text-[var(--color-text-secondary)] py-6 text-center">No numbers to plot yet.</p>
      </div>
    );
  }

  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.date).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  const shown = hover !== null ? points[hover] : null;
  const ticks = row.percent ? [0, 50, 100] : [];

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(x(p.date) - px) < Math.abs(x(points[best].date) - px)) best = i; });
    setHover(best);
  };

  return (
    <div className="rounded-lg border border-[var(--color-border)] p-2.5 relative" data-progress-chart={row.key}>
      {title}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block"
        role="img"
        aria-label={`${row.label}: ${points.map((p) => `${fullDay(p.date)} ${p.cell.main}`).join(', ')}`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {/* grid + axis, kept quiet */}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="var(--color-border)" strokeWidth={0.75} opacity={t === 0 ? 0.9 : 0.45} />
            <text x={PAD.l - 5} y={y(t) + 3} textAnchor="end" fontSize={9} fill="var(--color-text-secondary)">{t}%</text>
          </g>
        ))}
        {!row.percent && <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="var(--color-border)" strokeWidth={0.75} />}

        {/* the goal's target */}
        {row.targetNumeric !== undefined && (
          <g>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(row.targetNumeric)} y2={y(row.targetNumeric)} stroke="var(--color-text-secondary)" strokeWidth={1.5} strokeDasharray="6 4" />
            <text x={PAD.l + 2} y={y(row.targetNumeric) - 4} fontSize={9} fill="var(--color-text-secondary)">Goal: {row.target}</text>
          </g>
        )}

        {/* hover hairline */}
        {shown && <line x1={x(shown.date)} x2={x(shown.date)} y1={PAD.t - 4} y2={H - PAD.b} stroke="var(--color-text-secondary)" strokeWidth={0.75} />}

        <path d={path} fill="none" stroke="var(--color-primary)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <circle key={p.date} cx={x(p.date)} cy={y(p.v)} r={hover === i ? 5 : 4} fill="var(--color-primary)" stroke="var(--color-surface)" strokeWidth={2} />
        ))}

        {/* latest value, named at the end of the line */}
        {!shown && (() => {
          // Beside the last dot when it fits; otherwise above it, ending at the dot.
          const fits = x(last.date) + 7 + last.cell.main.length * 5.6 <= W - 2;
          return (
            <text
              x={fits ? x(last.date) + 7 : x(last.date) + 4}
              y={fits ? y(last.v) + 3 : y(last.v) - 8}
              textAnchor={fits ? 'start' : 'end'}
              fontSize={10}
              fontWeight={700}
              fill="var(--color-text)"
            >
              {last.cell.main}
            </text>
          );
        })()}

        {/* first and last date */}
        <text x={x(points[0].date)} y={H - 6} textAnchor="middle" fontSize={9} fill="var(--color-text-secondary)">{dayLabel(points[0].date)}</text>
        {points.length > 1 && (
          <text x={x(last.date)} y={H - 6} textAnchor="middle" fontSize={9} fill="var(--color-text-secondary)">{dayLabel(last.date)}</text>
        )}
      </svg>
      {shown && (
        <div
          className="absolute z-10 pointer-events-none rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] shadow-md px-2 py-1 text-[11px] leading-snug whitespace-nowrap"
          style={{ left: `${(x(shown.date) / W) * 100}%`, top: 4, transform: `translateX(${x(shown.date) > W * 0.6 ? '-105%' : '8px'})` }}
          data-progress-tip
        >
          <div className="text-[var(--color-text-secondary)]">{fullDay(shown.date)}{shown.cell.tag ? ` · ${shown.cell.tag}` : ''}</div>
          <div className="font-bold text-[var(--color-text)]">{shown.cell.main}{shown.cell.sub ? ` · ${shown.cell.sub}` : ''}</div>
          {shown.cell.note && <div className="text-[var(--color-text-secondary)]">{shown.cell.note}</div>}
        </div>
      )}
    </div>
  );
}

// ── The section ──

export default function ProgressOverTime({ clientId, goals, histories, canEdit = true }: Props) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'table' | 'graph'>(() => (localStorage.getItem('pc.progressView') === 'graph' ? 'graph' : 'table'));
  const [tasks, setTasks] = useState<ProgressTask[]>([]);
  const [extraDates, setExtraDates] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [addingDate, setAddingDate] = useState(false);
  const [newDate, setNewDate] = useState(todayISO());
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [editing, setEditing] = useState<{ task: ProgressTask; date: string; level: string; accuracy: string; note: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const load = async () => {
    try { setTasks((await window.api.progressTasks.listByClient(clientId)) || []); }
    catch (err) { console.error('Failed to load skills / tasks:', err); }
  };
  useEffect(() => { setExtraDates([]); setEditing(null); load(); }, [clientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo<Row[]>(() => [
    ...goals.filter((g) => (histories[g.id] || []).length > 0).map((g) => goalRow(g, histories[g.id] || [])),
    ...tasks.map(taskRow),
  ], [goals, histories, tasks]);

  const dates = useMemo(() => {
    const all = new Set<string>(extraDates);
    for (const r of rows) for (const d of r.cells.keys()) all.add(d);
    return [...all].sort();
  }, [rows, extraDates]);

  // Newest dates are on the right: start there.
  useEffect(() => {
    if (open && view === 'table' && scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [open, view, dates.length]);

  const pickView = (v: 'table' | 'graph') => { setView(v); localStorage.setItem('pc.progressView', v); };
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); await load(); return true; }
    catch (err: any) { setError(String(err?.message || 'That did not save.').replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); return false; }
  };

  const addTask = async () => {
    if (!newName.trim()) return;
    if (await run(() => window.api.progressTasks.create({ client_id: clientId, name: newName.trim() }))) { setNewName(''); setAdding(false); }
  };
  const addDate = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) return;
    setExtraDates((d) => (d.includes(newDate) ? d : [...d, newDate]));
    setAddingDate(false);
  };
  const startEdit = (task: ProgressTask, date: string) => {
    if (!canEdit) return;
    const e = task.entries.find((x) => x.recorded_date === date);
    setError(null);
    setEditing({ task, date, level: e?.level || '', accuracy: e && e.accuracy !== null ? trimNumber(e.accuracy) : '', note: e?.note || '' });
  };
  const saveEdit = async () => {
    if (!editing) return;
    const ok = await run(() => window.api.progressTasks.saveEntry({
      task_id: editing.task.id,
      recorded_date: editing.date,
      level: editing.level,
      accuracy: editing.accuracy.trim() === '' ? null : Number(editing.accuracy),
      note: editing.note,
    }));
    if (ok) setEditing(null);
  };
  const clearEdit = async () => {
    if (!editing) return;
    if (await run(() => window.api.progressTasks.saveEntry({ task_id: editing.task.id, recorded_date: editing.date, level: '', accuracy: null, note: '' }))) setEditing(null);
  };
  const removeTask = async (task: ProgressTask) => {
    const n = task.entries.length;
    if (!window.confirm(`Remove "${task.name}"${n ? ` and its ${n} ${n === 1 ? 'entry' : 'entries'}` : ''} from this chart?`)) return;
    if (editing?.task.id === task.id) setEditing(null);
    await run(() => window.api.progressTasks.delete(task.id));
  };

  const goalRows = rows.filter((r) => r.kind === 'goal');
  const taskRows = rows.filter((r) => r.kind === 'task');
  const domain: [number, number] = dates.length ? [dayMs(dates[0]), dayMs(dates[dates.length - 1])] : [0, 0];
  const summary = rows.length === 0
    ? 'nothing tracked yet'
    : `${rows.length} tracked · ${dates.length} ${dates.length === 1 ? 'date' : 'dates'}`;

  const groupBand = (label: string, hint: string) => (
    <tr>
      <td className="sticky left-0 z-[1] bg-[var(--color-hover)] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[var(--color-text-secondary)] border-b border-[var(--color-border)]">
        {label}
      </td>
      <td colSpan={dates.length + 1} className="bg-[var(--color-hover)] px-2.5 py-1 text-[10px] text-[var(--color-text-secondary)] border-b border-[var(--color-border)]">{hint}</td>
    </tr>
  );

  const rowLabel = (r: Row) => (
    <td className="sticky left-0 z-[1] bg-[var(--color-surface)] border-b border-r border-[var(--color-border)] px-2.5 py-1.5 align-top w-[190px] min-w-[190px] max-w-[190px]">
      {renaming && r.task && renaming.id === r.task.id ? (
        <form
          className="flex items-center gap-1"
          onSubmit={async (e) => { e.preventDefault(); if (await run(() => window.api.progressTasks.rename(renaming.id, renaming.name))) setRenaming(null); }}
        >
          <input autoFocus className="input text-xs py-1 px-1.5 w-full" value={renaming.name} maxLength={80} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(null); }} />
          <button type="submit" className="btn-primary btn-sm px-2">Save</button>
        </form>
      ) : (
        <div className={`group ${r.dim ? 'opacity-60' : ''}`}>
          <div className="flex items-start gap-1">
            <span className="text-xs font-semibold text-[var(--color-text)] leading-snug break-words min-w-0 flex-1" title={r.detail || r.label}>
              {r.label}
              {r.tag && <span className="ml-1 text-[10px] font-semibold text-[var(--color-text-secondary)]">{r.tag}</span>}
            </span>
            {r.task && canEdit && (
              <span className="flex items-center gap-0.5 shrink-0">
                <button type="button" className="p-0.5 rounded text-[var(--color-text-secondary)] hover:text-[var(--color-text)] hover:bg-[var(--color-hover)]" title="Rename" aria-label={`Rename ${r.label}`} onClick={() => setRenaming({ id: r.task!.id, name: r.task!.name })}>
                  <Pencil size={12} />
                </button>
                <button type="button" className="p-0.5 rounded text-[var(--color-text-secondary)] hover:text-red-600 hover:bg-red-50" title="Remove" aria-label={`Remove ${r.label}`} onClick={() => removeTask(r.task!)}>
                  <Trash2 size={12} />
                </button>
              </span>
            )}
          </div>
          {r.detail && <div className="text-[10px] text-[var(--color-text-secondary)] leading-snug line-clamp-2" title={r.detail}>{r.detail}</div>}
          {r.target && <div className="text-[10px] text-[var(--color-text-secondary)] mt-0.5">Goal: <span className="font-semibold">{r.target}</span></div>}
        </div>
      )}
    </td>
  );

  const cell = (r: Row, date: string) => {
    const c = r.cells.get(date);
    const isEditing = Boolean(editing && r.task && editing.task.id === r.task.id && editing.date === date);
    const body = c ? (
      <>
        <div className="text-xs font-bold text-[var(--color-text)] leading-tight">{c.main}</div>
        {c.sub && <div className="text-[10px] text-[var(--color-text-secondary)] leading-tight">{c.sub}</div>}
        {c.note && <div className="text-[10px] text-[var(--color-text-secondary)] leading-tight break-words">{c.note}</div>}
        {c.tag && <div className="text-[9px] uppercase tracking-wide text-[var(--color-text-secondary)] leading-tight">{c.tag}</div>}
        {c.met && <div className="text-[9px] font-semibold text-emerald-700 leading-tight">✓ goal met</div>}
      </>
    ) : (
      <span className="text-[var(--color-text-secondary)] opacity-40">{r.task && canEdit ? '+' : '·'}</span>
    );
    const base = `border-b border-r border-[var(--color-border)] align-top text-center min-w-[78px] max-w-[110px] ${c?.met ? 'bg-emerald-50' : ''}`;
    if (r.task && canEdit) {
      return (
        <td key={date} className={`${base} p-0 ${isEditing ? 'ring-2 ring-inset ring-teal-500' : ''}`}>
          <button
            type="button"
            className="w-full h-full min-h-[38px] px-1.5 py-1.5 hover:bg-[var(--color-hover)] transition-colors"
            data-progress-cell={`${r.key}:${date}`}
            title={`${r.label}, ${fullDay(date)}: click to ${c ? 'change' : 'fill in'}`}
            onClick={() => startEdit(r.task!, date)}
          >
            {body}
          </button>
        </td>
      );
    }
    return <td key={date} className={`${base} px-1.5 py-1.5`} data-progress-cell={`${r.key}:${date}`}>{body}</td>;
  };

  return (
    <div className="border-t border-[var(--color-border)] pt-3 order-4" data-progress-section>
      <div className={`flex items-center justify-between gap-2 ${open ? 'mb-2' : ''}`}>
        <button
          type="button"
          className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)] hover:text-[var(--color-text)] transition-colors flex items-center gap-1.5"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <TrendingUp size={13} className="text-teal-600" /> Progress
          <span className="font-normal normal-case text-[var(--color-text-secondary)]">({summary})</span>
        </button>
        {open && (
          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-md border border-[var(--color-border)] overflow-hidden" role="group" aria-label="Show progress as">
              {([['table', 'Table', Table2], ['graph', 'Graph', BarChart3]] as const).map(([key, label, Icon]) => (
                <button
                  key={key}
                  type="button"
                  className={`px-2 py-1 text-xs font-semibold flex items-center gap-1 ${view === key ? 'bg-[var(--color-primary)] text-white' : 'bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-hover)]'}`}
                  aria-pressed={view === key}
                  onClick={() => pickView(key)}
                >
                  <Icon size={12} /> {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {open && (
        <div>
          {rows.length === 0 && (
            <p className="text-xs text-[var(--color-text-secondary)] mb-2">
              Goal results show here once an evaluation or a signed note records them. You can also add your own skill or task (an app exercise, a home program item) and fill in a level and accuracy for each date.
            </p>
          )}

          {view === 'table' && rows.length > 0 && (
            <div ref={scroller} className="rounded-lg border border-[var(--color-border)] overflow-x-auto" data-progress-table>
              <table className="border-separate border-spacing-0 text-xs">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-[2] bg-[var(--color-surface)] border-b border-r border-[var(--color-border)] px-2.5 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">Goal / skill</th>
                    {dates.map((d, i) => (
                      <th key={d} className="border-b border-r border-[var(--color-border)] px-1.5 py-1.5 text-center font-semibold text-[var(--color-text)] whitespace-nowrap bg-[var(--color-surface)]">
                        {dayLabel(d)}
                        {(i === 0 || dates[i - 1].slice(0, 4) !== d.slice(0, 4)) && <div className="text-[9px] font-normal text-[var(--color-text-secondary)]">{d.slice(0, 4)}</div>}
                      </th>
                    ))}
                    <th className="border-b border-[var(--color-border)] bg-[var(--color-surface)] w-full" />
                  </tr>
                </thead>
                <tbody>
                  {goalRows.length > 0 && groupBand('Goals', 'From signed evaluations and notes')}
                  {goalRows.map((r) => (
                    <tr key={r.key} data-progress-row={r.key}>{rowLabel(r)}{dates.map((d) => cell(r, d))}<td className="border-b border-[var(--color-border)]" /></tr>
                  ))}
                  {taskRows.length > 0 && groupBand('Skills and tasks', canEdit ? 'Click a box to fill it in' : '')}
                  {taskRows.map((r) => (
                    <tr key={r.key} data-progress-row={r.key}>{rowLabel(r)}{dates.map((d) => cell(r, d))}<td className="border-b border-[var(--color-border)]" /></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {view === 'graph' && rows.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2" data-progress-graphs>
              {rows.map((r) => <MiniChart key={r.key} row={r} domain={domain} />)}
            </div>
          )}

          {/* Fill in one box */}
          {editing && view === 'table' && (
            <form
              className="mt-2 rounded-lg border-2 border-teal-400 bg-teal-50/40 p-2.5 flex flex-wrap items-end gap-2"
              data-progress-edit
              onSubmit={(e) => { e.preventDefault(); saveEdit(); }}
            >
              <div className="text-xs font-semibold text-[var(--color-text)] w-full">{editing.task.name} · {fullDay(editing.date)}</div>
              <label className="text-[11px] text-[var(--color-text-secondary)]">
                Level
                <input autoFocus className="input text-xs py-1 px-2 w-24 block mt-0.5" value={editing.level} maxLength={40} placeholder="3" onChange={(e) => setEditing({ ...editing, level: e.target.value })} />
              </label>
              <label className="text-[11px] text-[var(--color-text-secondary)]">
                Accuracy %
                <input className="input text-xs py-1 px-2 w-20 block mt-0.5" type="number" min={0} max={100} step="any" value={editing.accuracy} placeholder="90" onChange={(e) => setEditing({ ...editing, accuracy: e.target.value })} />
              </label>
              <label className="text-[11px] text-[var(--color-text-secondary)] flex-1 min-w-[160px]">
                Note (optional)
                <input className="input text-xs py-1 px-2 w-full block mt-0.5" value={editing.note} maxLength={200} placeholder="90% on 2nd try" onChange={(e) => setEditing({ ...editing, note: e.target.value })} />
              </label>
              <button type="submit" className="btn-primary btn-sm">Save</button>
              {editing.task.entries.some((x) => x.recorded_date === editing.date) && (
                <button type="button" className="btn-secondary btn-sm" onClick={clearEdit}>Clear this box</button>
              )}
              <button type="button" className="btn-ghost btn-sm" onClick={() => setEditing(null)}>Cancel</button>
            </form>
          )}

          {error && <p className="mt-2 text-xs text-red-600" role="alert">{error}</p>}

          {/* Add a row / a date */}
          {canEdit && (
            <div className="mt-2 flex flex-wrap items-center gap-2" data-progress-add>
              {adding ? (
                <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); addTask(); }}>
                  <input autoFocus className="input text-xs py-1 px-2 w-56" value={newName} maxLength={80} placeholder="Skill or task, e.g. CT Addition" onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setAdding(false); }} />
                  <button type="submit" className="btn-primary btn-sm" disabled={!newName.trim()}>Add</button>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => setAdding(false)}>Cancel</button>
                </form>
              ) : (
                <button type="button" className="btn-secondary btn-sm gap-1.5" onClick={() => { setAdding(true); setAddingDate(false); }}>
                  <Plus size={14} /> Add skill or task
                </button>
              )}
              {tasks.length > 0 && view === 'table' && (addingDate ? (
                <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); addDate(); }}>
                  <input autoFocus type="date" className="input text-xs py-1 px-2" value={newDate} max={todayISO()} onChange={(e) => setNewDate(e.target.value)} />
                  <button type="submit" className="btn-primary btn-sm">Add</button>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => setAddingDate(false)}>Cancel</button>
                </form>
              ) : (
                <button type="button" className="btn-secondary btn-sm gap-1.5" onClick={() => { setNewDate(todayISO()); setAddingDate(true); setAdding(false); }}>
                  <Plus size={14} /> Add date
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
