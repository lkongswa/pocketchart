import React, { useEffect, useMemo, useState } from 'react';
import { addMonths, contractInvoiceDue, monthKey } from '../../../shared/billingOverview';
import type { BillingItem, BillingLane, BillingOverview, BillingStage } from '../../../shared/billingOverview';
import {
  BLOCKS, HINT, STEPS, age, ago, dollars, familyOf, listWords, money, monthName, monthShort, monthYear, plural, shortDay, toRows, total, weekDay, when,
  type BillingRow,
} from './billingView';
import { CodeBadges, CodeMeaning, SentBack } from './DenialCodeText';
import RowHistory from './RowHistory';

export interface LaneState {
  steps: BillingStage[] | null; // null = every step
  month: string | null;
  sort: 'old' | 'new';
}

interface Props {
  lane: BillingLane;
  data: BillingOverview;
  state: LaneState;
  onChange: (next: Partial<LaneState>) => void;
  actions: (row: BillingRow) => React.ReactNode;
  /** The button that does a whole section at once. */
  sectionAction: (stage: BillingStage, rows: BillingRow[]) => React.ReactNode;
  problemOf: (row: BillingRow) => string | null;
  onOpenRow: (row: BillingRow) => void;
  /** The row to point out: the one just worked on. */
  isMarked: (row: BillingRow) => boolean;
  tools: React.ReactNode;
  /** One patient's rows on their chart: no search, no empty steps, and rows named by visit, not patient. */
  compact?: boolean;
}

const FIRST = 25; // rows shown before "Show all"
const CYCLE: Record<string, string> = { weekly: 'Weekly', biweekly: 'Every 2 weeks', monthly: 'Monthly' };
const WAY = { edi: 'Electronic', paper: 'Paper' };

export default function PayerTab({ lane, data, state, onChange, actions, sectionAction, problemOf, onOpenRow, isMarked, tools, compact }: Props) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<BillingStage>>(new Set());
  useEffect(() => { setQuery(''); setOpen(new Set()); }, [lane]);
  const { steps: only, month, sort } = state;
  const thisMonth = monthKey(data.today);
  const steps = STEPS[lane];
  const title = (k: BillingStage) => (k !== 'paid' ? steps.find((s) => s[0] === k)![1] : month ? `Paid for ${monthName(month)} visits` : compact ? 'Paid' : `Paid in ${monthName(thisMonth)}`);
  /** What a row is called: the patient, or on the patient's own chart, how many visits it is. */
  const nameOf = (r: BillingRow, fallback: string) => (compact ? (r.visits === 1 ? 'Visit' : plural(r.visits, 'visit')) : r.first.who || fallback);

  // Each step's rows. A claim or invoice with any visit in the chosen month stays whole, because it is paid as a whole.
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = {} as Record<BillingStage, BillingRow[]>;
    const dir = sort === 'old' ? 1 : -1;
    for (const [k] of steps) {
      const items = data.items.filter((i) => i.lane === lane && i.stage === k).sort((a, b) => a.date.localeCompare(b.date));
      out[k] = toRows(items)
        .filter((r) => (k === 'paid' && !month ? compact || monthKey(r.first.paidOn || r.first.since) === thisMonth : !month || r.items.some((i) => i.month === month)))
        .filter((r) => !q || r.items.some((i) => `${i.who} ${i.org} ${i.invoice_number || ''} ${i.claim_number || ''}`.toLowerCase().includes(q)))
        .sort((a, b) => dir * ((a.first.since || a.first.date).localeCompare(b.first.since || b.first.date) || a.first.who.localeCompare(b.first.who)));
    }
    return out;
  }, [data.items, lane, steps, month, sort, query, thisMonth, compact]);

  const sumOf = (k: BillingStage) => rows[k].reduce((t, r) => t + r.amount, 0);
  const peak = Math.max(...steps.map(([k]) => sumOf(k)), 1);
  const visible = (k: BillingStage) => !only || only.includes(k);
  const months = useMemo(() => {
    const set = new Set(data.items.filter((i) => i.lane === lane).map((i) => i.month));
    for (let n = 0; n < 6; n++) set.add(addMonths(thisMonth, -n));
    if (month) set.add(month);
    return Array.from(set).sort().reverse();
  }, [data.items, lane, thisMonth, month]);

  const late = (days: number, limit = 21) => <span className={days >= limit ? 'bv-late' : ''}>{ago(days)}</span>;
  const row = (r: BillingRow, name: string, detail: React.ReactNode) => (
    <div className={`bv-row ${isMarked(r) ? 'marked' : ''}`} key={r.id} data-testid="billing-row">
      <button type="button" className="bv-name" onClick={() => onOpenRow(r)}>{name}</button>
      <div className="d bv-sub">{detail}<RowHistory row={r} today={data.today} /></div>
      <div className="amt">{r.first.alreadyBilled ? '' : money(r.amount)}</div>
      <div className="acts">{actions(r)}</div>
    </div>
  );

  /** "4 visits in November", or the two months it covers. */
  const visitsIn = (r: BillingRow) => {
    const ms = Array.from(new Set(r.items.map((i) => i.month))).sort();
    const when = ms.length === 1 ? monthName(ms[0]) : `${monthShort(ms[0])} to ${monthShort(ms[ms.length - 1])}`;
    return r.visits === 1 ? shortDay(r.first.date) : `${plural(r.visits, 'visit')} in ${when}`;
  };

  const paperwork = (list: BillingRow[]) => {
    const days = new Map<string, BillingRow[]>();
    for (const r of list) days.set(r.first.date, [...(days.get(r.first.date) || []), r]);
    return Array.from(days, ([date, rs]) => {
      const old = age(rs[0].first, data.today);
      return (
        <div key={date}>
          <div className="bv-date">
            {weekDay(date)}{date.slice(0, 4) !== data.today.slice(0, 4) && `, ${date.slice(0, 4)}`}
            {old >= 14 && <span className="bv-late"> {old} days ago</span>}
          </div>
          {rs.map((r) => row(r, nameOf(r, 'Patient'), [r.first.org, r.first.label, r.first.alreadyBilled && 'already billed'].filter(Boolean).join(' · ')))}
        </div>
      );
    });
  };

  const contracts = (k: BillingStage, list: BillingRow[]) => {
    const byMonth = new Map<string, BillingRow[]>();
    for (const r of list) byMonth.set(r.first.month, [...(byMonth.get(r.first.month) || []), r]);
    return Array.from(byMonth, ([m, rs]) => (
      <div key={m}>
        <div className="bv-month">
          <span>{m.slice(0, 4) === data.today.slice(0, 4) ? monthName(m) : monthYear(m)}</span>
          <span className="bv-sub">{plural(rs.reduce((t, r) => t + r.visits, 0), 'visit')} · {money(rs.reduce((t, r) => t + r.amount, 0))}</span>
        </div>
        {rs.map((r) => {
          if (k !== 'bill') {
            return row(r, r.first.org, <>
              {plural(r.visits, 'visit')} · {r.first.invoice_number} · {k === 'wait' ? 'sent' : 'created'} {late(age(r.first, data.today))}{r.first.label && ` · ${r.first.label}`}
            </>);
          }
          const entity = data.entities.find((e) => e.id === r.first.entity_id);
          const due = entity ? contractInvoiceDue(entity, r.items[r.items.length - 1].date) : null;
          const cycle = entity ? CYCLE[entity.billing_cycle] : '';
          return (
            <React.Fragment key={r.id}>
              {row(r, r.first.org, <>
                {plural(r.visits, 'visit')}
                {due && (due < data.today ? <> · <span className="bv-late">Was due {shortDay(due)}</span></> : ` · ${cycle}, due ${shortDay(due)}`)}
              </>)}
              <div className="bv-visits">
                {r.items.map((i) => (
                  <div key={i.key}><span>{shortDay(i.date)}</span><span>{i.who}{i.label && ` (${i.label.toLowerCase()})`}</span><span>{i.amount > 0 ? money(i.amount) : 'No rate'}</span></div>
                ))}
              </div>
            </React.Fragment>
          );
        })}
      </div>
    ));
  };

  const denied = (list: BillingRow[]) => list.map((r) => (
    <div className={`bv-denied ${isMarked(r) ? 'marked' : ''}`} key={r.id} data-testid="billing-row">
      <div>
        <button type="button" className="bv-name" onClick={() => onOpenRow(r)}>{nameOf(r, '')}</button>{' '}
        <span className="bv-sub">{r.first.org} · {visitsIn(r)} · {money(r.amount)} · sent {late(age(r.first, data.today))}</span>
        <div style={{ marginTop: 6 }}><CodeBadges text={r.first.codes} /></div>
        <CodeMeaning text={r.first.codes} />
        {r.first.reason && <SentBack reason={r.first.reason} />}
        <div className="bv-sub"><RowHistory row={r} today={data.today} /></div>
      </div>
      <div className="acts">{actions(r)}</div>
    </div>
  ));

  const detail = (k: BillingStage, r: BillingRow): React.ReactNode => {
    const i = r.first;
    const days = age(i, data.today);
    const org = i.org && lane !== 'con' ? `${i.org} · ` : ''; // a contract row is already named after the agency
    const part = i.label ? ` · ${i.label}` : '';
    switch (k) {
      case 'bill': {
        const problem = problemOf(r);
        if (problem) return <span className="bv-bad">{problem}</span>;
        const early = r.items.find((x) => x.earlyForm);
        if (early) return <>{org}{visitsIn(r)}<div className="bv-late">A claim form was made {when(early.earlyForm!, data.today)}, before this note was signed. Create a new one, unless you already sent it.</div></>;
        if (i.share) return i.share;
        const dates = r.items.map((x) => shortDay(x.date));
        return <>{org}{dates.length > 6 ? visitsIn(r) : dates.join(', ')}{days >= 14 && <> · <span className="bv-late">oldest {days} days</span></>}</>;
      }
      case 'send': return <><span className="bv-pill way">{WAY[i.method || 'paper']}</span> {org}{visitsIn(r)}</>;
      case 'wait': return <><span className="bv-pill">{i.claimStatus || 'Sent'}</span> {i.method && <span className="bv-pill way">{WAY[i.method]}</span>} {org}{visitsIn(r)} · sent {late(days)}</>;
      case 'link': return <>{i.share || visitsIn(r)} · link sent {late(days)}{part}</>;
      case 'paid': return <>{org}{i.share || visitsIn(r)}{i.paidBy && ` · ${i.paidBy}`}{part}</>;
      default: return <>{i.share || visitsIn(r)} · invoiced {late(days)}{part}</>;
    }
  };

  const section = (k: BillingStage) => {
    const all = rows[k];
    const list = open.has(k) ? all : all.slice(0, FIRST);
    const hint = HINT[lane][k];
    return (
      <section key={k} data-testid={`step-${k}`}>
        <div className={`bv-sh t-${familyOf(k)}`}>
          <i className={`bv-dot c-${familyOf(k)}`} />
          <h3>{title(k)}</h3>
          <span className="n">{all.length}</span>
          {hint && all.length > 0 && <span className="bv-sub">{hint}</span>}
          {sectionAction(k, all)}
        </div>
        {all.length === 0 ? <div className="bv-clear">{k === 'paid' ? 'Nothing yet' : 'All clear'}</div>
          : k === 'note' || k === 'sign' ? paperwork(list)
            : k === 'deny' ? denied(list)
              : lane === 'con' && k !== 'paid' ? contracts(k, list)
                : list.map((r) => row(r, lane === 'con' ? r.first.org || 'Invoice' : nameOf(r, 'Invoice'), detail(k, r)))}
        {list.length < all.length && (
          <button type="button" className="bv-more" onClick={() => setOpen(new Set([...open, k]))}>Show all {all.length}</button>
        )}
      </section>
    );
  };

  return (
    <div className={`lane-${lane}`} data-testid={`billing-${lane}`}>
      <section className="bv-card bv-mini" aria-label="Progress">
        {steps.map(([k, label]) => {
          const on = !!only?.includes(k);
          const n = sumOf(k);
          return (
            <button key={k} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => onChange({ steps: on && only!.length === 1 ? null : [k] })}>
              <div className="well">
                <b>{dollars(n)}</b>
                <i className={`c-${familyOf(k)}`} style={{ height: n > 0 ? Math.max(4, (n / peak) * 44) : 0 }} />
              </div>
              <span>{k === 'paid' ? (month ? `Paid for ${monthShort(month)}` : compact ? 'Paid' : `Paid in ${monthShort(thisMonth)}`) : label}</span>
            </button>
          );
        })}
      </section>

      <div className="bv-bar">
        {!compact && <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={lane === 'con' ? 'Find an agency or patient' : 'Find a patient'} aria-label="Search" />}
        <select value={month || ''} onChange={(e) => onChange({ month: e.target.value || null })} aria-label="Month">
          <option value="">All months</option>
          {months.map((m) => <option key={m} value={m}>{monthYear(m)}</option>)}
        </select>
        <select value={sort} onChange={(e) => onChange({ sort: e.target.value as 'old' | 'new' })} aria-label="Sort">
          <option value="old">Oldest first</option>
          <option value="new">Newest first</option>
        </select>
        <div className="right">{tools}</div>
      </div>

      {(only || month) && (
        <div className="bv-only">
          <span>Showing {only ? listWords(steps.filter(([k]) => only.includes(k)).map(([k, label]) => (k === 'paid' ? 'Paid' : label))) : 'everything'}{month ? ` in ${monthYear(month)}` : ''}</span>
          <button type="button" className="bv-lnk" onClick={() => onChange({ steps: null, month: null })}>Show everything</button>
        </div>
      )}

      {compact && steps.every(([k]) => rows[k].length === 0) && (
        <div className="bv-clear">{month || only ? 'Nothing here for what is showing.' : 'No insurance visits yet. A visit shows up here once it is on the calendar or has a note.'}</div>
      )}
      {BLOCKS[lane].map(([name, ks]) => {
        const inBlock = ks.filter(visible).filter((k) => !compact || rows[k].length > 0);
        return inBlock.length > 0 && <section className="bv-block" key={name}><h2>{name}</h2>{inBlock.map(section)}</section>;
      })}
    </div>
  );
}

export type { BillingItem };
