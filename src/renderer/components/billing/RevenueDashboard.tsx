import React, { useMemo, useRef, useState } from 'react';
import { addMonths, monthKey } from '../../../shared/billingOverview';
import type { BillingItem, BillingLane, BillingOverview } from '../../../shared/billingOverview';
import {
  FAMILIES, LANES, LANE_NAME, dollars, monthName, monthShort, monthYear, money, plural, sessions, shortDay, toRows, total,
  type BillingRow, type Family,
} from './billingView';

export interface DashState {
  unit: 'amt' | 'n';
  range: 3 | 6 | 12;
  lane: BillingLane | 'all';
  /** The month in the side panel, or null for the whole range. */
  month: string | null;
  color: Family | null;
}

interface Props {
  data: BillingOverview;
  state: DashState;
  onChange: (next: Partial<DashState>) => void;
  /** Opens a payer tab showing only these steps, in this month (null = every month). */
  onOpen: (lane: BillingLane, color: Family, month: string | null) => void;
  /** The small buttons for a row in the side panel. */
  actions: (row: BillingRow) => React.ReactNode;
  problemOf: (row: BillingRow) => string | null;
}

function Toggle<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: Array<[T, string]>; onPick: (v: T) => void }) {
  return (
    <div className="bv-seg" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={String(v)} type="button" className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onPick(v)}>{text}</button>
      ))}
    </div>
  );
}

/** Round steps for the scale, so there are never more than four lines. */
const STEPS_AMT = [50, 100, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000, 100000];
const STEPS_N = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500];

export default function RevenueDashboard({ data, state, onChange, onOpen, actions, problemOf }: Props) {
  const { unit, range, lane, month, color } = state;
  const thisMonth = monthKey(data.today);
  const months = useMemo(() => Array.from({ length: range }, (_, i) => addMonths(thisMonth, i - range + 1)), [range, thisMonth]);
  const mine = useMemo(() => data.items.filter((i) => lane === 'all' || i.lane === lane), [data.items, lane]);
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const measure = (items: BillingItem[], u: 'amt' | 'n') => (u === 'amt' ? total(items) : sessions(items));
  const show = (n: number) => (unit === 'amt' ? dollars(n) : String(n));
  // month → color → its visits
  const cells = useMemo(() => {
    const map = new Map<string, Map<Family, BillingItem[]>>();
    for (const m of months) map.set(m, new Map(FAMILIES.map((f) => [f.key, [] as BillingItem[]])));
    for (const i of mine) map.get(i.month)?.get(FAMILIES.find((f) => f.stages.includes(i.stage))!.key)!.push(i);
    return map;
  }, [mine, months]);
  const cell = (m: string, f: Family) => cells.get(m)?.get(f) || [];
  const shown = FAMILIES.filter((f) => f.key !== 'deny' || lane === 'all' || lane === 'ins');
  const topDown = shown.slice().reverse();
  const monthTotal = (m: string) => shown.reduce((t, f) => t + measure(cell(m, f.key), unit), 0);
  const peak = Math.max(...months.map(monthTotal), 0);
  const steps = unit === 'amt' ? STEPS_AMT : STEPS_N;
  const step = steps.find((s) => peak / s <= 4) || Math.ceil(peak / 4);
  const max = Math.max(step, Math.ceil(peak / step) * step);
  const older = mine.filter((i) => i.stage !== 'paid' && i.month < months[0]);

  const pick = (m: string | null, f: Family | null) => {
    onChange({ month: m, color: f });
    panelRef.current?.scrollTo?.(0, 0);
  };

  // ── Side panel ──
  const sel = month ? [month] : months;
  const of = (f: Family) => sel.flatMap((m) => cell(m, f));
  const everything = shown.flatMap((f) => of(f.key));
  const billed = [...of('paid'), ...of('wait'), ...of('deny')];
  const rowsOf = (f: Family, l?: BillingLane) => toRows(of(f).filter((i) => !l || i.lane === l).sort((a, b) => a.since.localeCompare(b.since)));
  const panelName = month ? monthName(month) : range === 12 ? 'Last 12 months' : `Last ${range} months`;

  const line = (row: BillingRow, withLane: boolean) => {
    const i = row.first;
    const problem = problemOf(row);
    const n = row.visits;
    const what = i.share ? 'Their share' : i.label && n === 1 ? i.label : n > 1 ? plural(n, 'session') : shortDay(i.date);
    return (
      <div className="bv-pit" key={row.id}>
        <div>
          <strong>{i.lane === 'con' && !['note', 'sign'].includes(i.stage) ? i.org : i.who || i.org}</strong>
          <span className="bv-sub">
            {withLane && `${LANE_NAME[i.lane]} · `}
            {problem ? <span className="bv-bad">{problem}</span> : <>{i.codes && `${i.codes} · `}{what}{row.amount > 0 && ` · ${money(row.amount)}`}</>}
          </span>
        </div>
        {actions(row)}
      </div>
    );
  };

  let body: React.ReactNode;
  if (color === 'paid') {
    body = <div className="bv-clear"><b>{plural(sessions(of('paid')), 'session')} paid.</b> Nothing to do.</div>;
  } else if (color) {
    const most = lane === 'all' ? 3 : 10; // one payer has the whole list to itself
    const parts = LANES.map((l) => {
      const rows = rowsOf(color, l);
      if (rows.length === 0) return null;
      return (
        <section key={l}>
          <h3 className={`bv-grp t-${color}`}>{LANE_NAME[l]}<span>{money(rows.reduce((t, r) => t + r.amount, 0))}</span></h3>
          {rows.slice(0, most).map((r) => line(r, false))}
          <button type="button" className="bv-more" onClick={() => onOpen(l, color, month)}>
            {rows.length > most ? `Open all ${rows.length} in ${LANE_NAME[l]}` : `Open in ${LANE_NAME[l]}`}
          </button>
        </section>
      );
    }).filter(Boolean);
    body = parts.length > 0 ? parts : <div className="bv-clear">Cleared. Nothing left here.</div>;
  } else {
    const parts = topDown.filter((f) => f.key !== 'paid').map((f) => {
      const rows = rowsOf(f.key);
      if (rows.length === 0) return null;
      return (
        <section key={f.key}>
          <h3 className={`bv-grp t-${f.key}`}><i className={`bv-dot c-${f.key}`} />{f.label}<span>{money(rows.reduce((t, r) => t + r.amount, 0))}</span></h3>
          {rows.slice(0, 3).map((r) => line(r, lane === 'all'))}
          {rows.length > 3 && <button type="button" className="bv-more" onClick={() => pick(month, f.key)}>Show all {rows.length}</button>}
        </section>
      );
    }).filter(Boolean);
    body = parts.length > 0 ? parts
      : everything.length > 0 ? <div className="bv-clear"><b>All paid.</b> Nothing left to clear.</div>
        : <div className="bv-clear">No visits.</div>;
  }

  return (
    <section className="bv-card bv-rev" data-testid="billing-dashboard">
      <div className="bv-graph">
        <div className="bv-headrow">
          <h2>Revenue</h2>
          <Toggle label="Show" value={unit} options={[['amt', 'Dollars'], ['n', 'Sessions']]} onPick={(v) => onChange({ unit: v })} />
          <Toggle
            label="Time" value={range} options={[[3, '3 months'], [6, '6 months'], [12, '1 year']]}
            onPick={(v) => onChange({ range: v, color: null, month: month && month >= addMonths(thisMonth, 1 - v) ? month : thisMonth })}
          />
        </div>
        <div style={{ marginTop: 12 }}>
          <Toggle
            label="Payer" value={lane} options={[['all', 'All'], ...LANES.map((l) => [l, LANE_NAME[l]] as [BillingLane, string])]}
            onPick={(v) => onChange({ lane: v, color: null })}
          />
        </div>

        <div className={`bv-keys k${shown.length}`}>
          {topDown.map((f) => (
            <button key={f.key} type="button" className={!month && color === f.key ? 'on' : ''} onClick={() => pick(null, f.key)}>
              <span><i className={`bv-dot c-${f.key}`} />{f.label}</span>
              <b>{show(months.reduce((t, m) => t + measure(cell(m, f.key), unit), 0))}</b>
            </button>
          ))}
        </div>

        <div className="bv-plot" onMouseLeave={() => setTip(null)}>
          {Array.from({ length: Math.round(max / step) }, (_, i) => (i + 1) * step).map((g) => (
            <div key={g} className="bv-grid" style={{ bottom: `${(g / max) * 100}%` }}><span>{show(g)}</span></div>
          ))}
          {months.map((m) => {
            const parts = topDown.map((f) => ({ f, n: measure(cell(m, f.key), unit) })).filter((p) => p.n > 0);
            const allPaid = parts.length === 1 && parts[0].f.key === 'paid' && shown.every((f) => f.key === 'paid' || cell(m, f.key).length === 0);
            return (
              <div key={m} className={`bv-mon ${month === m ? 'on' : ''}`}>
                {parts.length > 0 && (
                  <button type="button" className="tot" tabIndex={-1} aria-hidden="true" onClick={() => pick(m, null)}>
                    {allPaid && range < 12 && <em>All paid</em>}{show(monthTotal(m))}
                  </button>
                )}
                {parts.map(({ f, n }, i) => {
                  const text = `${monthName(m)}: ${show(n)} ${f.label.toLowerCase()}`;
                  return (
                    <button
                      key={f.key} type="button" aria-label={text}
                      className={`s c-${f.key} ${i === 0 ? 'top' : ''} ${color && color !== f.key && (!month || month === m) ? 'dim' : ''}`}
                      style={{ height: `max(7px, ${(n / max) * 100}%)` }}
                      onClick={() => pick(m, f.key)}
                      onMouseMove={(e) => setTip({ text, x: e.clientX, y: e.clientY })}
                      onMouseLeave={() => setTip(null)}
                    />
                  );
                })}
                <button type="button" className="x" aria-label={`Show ${monthYear(m)}`} onClick={() => pick(m, null)}>{monthShort(m)}</button>
              </div>
            );
          })}
          {tip && <div className="bv-tip" style={{ left: Math.min(tip.x + 14, window.innerWidth - 260), top: tip.y - 34 }}>{tip.text}</div>}
        </div>

        <details className="bv-table">
          <summary>See as a table</summary>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th>Month</th>{topDown.map((f) => <th key={f.key} className="r">{f.label}</th>)}<th className="r">Total</th></tr></thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m}>
                    <td>{monthYear(m)}</td>
                    {topDown.map((f) => <td key={f.key} className="r">{show(measure(cell(m, f.key), unit))}</td>)}
                    <td className="r"><b>{show(monthTotal(m))}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        {older.length > 0 && (
          <p className="bv-sub" style={{ marginTop: 8 }}>
            {plural(toRows(older).length, 'older item')} from before {monthYear(months[0])} {toRows(older).length === 1 ? 'is' : 'are'} still open
            {total(older) > 0 ? ` (${money(total(older))})` : ''}. {lane === 'all' ? 'See the payer tabs.' : `See the ${LANE_NAME[lane]} tab.`}
          </p>
        )}
      </div>

      <aside className="bv-panel" aria-label={`Work for ${panelName}`}>
        <div className="bv-phead">
          <div className="bv-headrow">
            <h2>{panelName}{color ? `: ${FAMILIES.find((f) => f.key === color)!.label}` : ''}</h2>
            {(color || !month) && (
              <button type="button" className="bv-lnk" onClick={() => pick(month || thisMonth, null)}>Show all of {monthName(month || thisMonth)}</button>
            )}
          </div>
          <div className="bv-trio">
            {([['Completed', everything], ['Billed', billed], ['Paid', of('paid')]] as Array<[string, BillingItem[]]>).map(([label, list]) => (
              <div key={label}>
                <span className="bv-sub">{label}</span>
                <b>{dollars(total(list))}</b>
                <span className="bv-sub">{plural(sessions(list), 'session')}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="bv-pbody" ref={panelRef}>{body}</div>
      </aside>
    </section>
  );
}
