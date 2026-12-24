/** A chart's insurance visits, one row each: how far along it is, where it stands, and the next thing to do. */
import React, { useMemo } from 'react';
import type { BillingItem, BillingOverview, BillingStage } from '../../../shared/billingOverview';
import { explainDenial } from '../../../shared/denialCodes';
import { ago, age, money, plural, shortDay, toRows, weekDay, type BillingRow } from './billingView';

interface Props {
  data: BillingOverview;
  /** The buttons for the claim (or the lone visit) this row belongs to. */
  actions: (row: BillingRow) => React.ReactNode;
  /** Why a claim can't be made yet, if anything is missing. */
  problemOf: (row: BillingRow) => string | null;
  onOpenVisit: (item: BillingItem) => void;
  onOpenClaim: (row: BillingRow) => void;
  tools: React.ReactNode;
}

const TRACK = ['Note', 'Signed', 'Claim made', 'Sent', 'Paid'];
/** How many of the five steps are done at each stage. */
const DONE: Partial<Record<BillingStage, number>> = { note: 0, sign: 1, bill: 2, send: 3, wait: 4, deny: 3, paid: 5 };
const TONE: Partial<Record<BillingStage, string>> = { note: 'need', sign: 'need', bill: 'bill', send: 'bill', wait: 'wait', deny: 'deny', paid: 'paid' };

function standing(i: BillingItem, today: string): string {
  switch (i.stage) {
    case 'note': return 'Needs a note';
    case 'sign': return 'Needs your signature';
    case 'bill': return 'Ready for a claim';
    case 'send': return 'Claim made, not sent';
    case 'wait': return `${i.claimStatus || 'Sent'} ${ago(age(i, today))}, waiting on ${i.org || 'insurance'}`;
    case 'deny': return i.reason ? 'Sent back' : 'Denied';
    case 'paid': return `Paid ${money(i.amount)}${i.paidOn ? ` on ${shortDay(i.paidOn)}` : ''}`;
    default: return '';
  }
}

export default function ChartClaimsList({ data, actions, problemOf, onOpenVisit, onOpenClaim, tools }: Props) {
  const items = useMemo(() => data.items.filter((i) => i.lane === 'ins').sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key)), [data.items]);
  const rowOf = useMemo(() => {
    const map = new Map<string, BillingRow>();
    for (const r of toRows(data.items)) for (const i of r.items) map.set(i.key, r);
    return map;
  }, [data.items]);

  /** What the patient owes after the insurance paid, by claim. */
  const shareOf = (claimId: number | null) => (claimId ? data.items.find((x) => x.share && x.claim_id === claimId) : undefined);
  const count = (stages: BillingStage[]) => toRows(items.filter((i) => stages.includes(i.stage))).length;
  const todo = [
    [count(['note']), 'note to write', 'notes to write'],
    [count(['sign']), 'note to sign', 'notes to sign'],
    [count(['bill']), 'claim to make', 'claims to make'],
    [count(['send']), 'claim to send', 'claims to send'],
    [count(['deny']), 'denial to fix', 'denials to fix'],
    [data.items.filter((x) => x.share && x.stage === 'bill').length, 'patient share to invoice', 'patient shares to invoice'],
  ].filter(([n]) => (n as number) > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  const payer = items.find((i) => i.org)?.org;

  return (
    <section className="bv-card bv-visitlist" data-testid="chart-claims-list">
      <header>
        <div>
          <b>{payer || 'Insurance'}</b>
          <span className="bv-sub"> · {plural(items.length, 'visit')}</span>
        </div>
        <span className="bv-sub">{items.length === 0 ? '' : todo.length > 0 ? `Next up: ${todo.join(', ')}` : 'Nothing needs you right now.'}</span>
        <span className="tools">{tools}</span>
      </header>
      {items.length === 0 ? (
        <p className="bv-sub empty">No insurance visits yet. A visit shows up here once it is on the calendar or has a note.</p>
      ) : (
        <>
          <div className="bv-vrow head bv-sub" aria-hidden="true">
            <span>Visit</span><span>Note · signed · claim · sent · paid</span><span>Where it stands</span><span />
          </div>
          {items.map((i) => {
            const row = rowOf.get(i.key)!;
            const done = DONE[i.stage] ?? 0;
            const missing = i.stage === 'bill' ? problemOf(row) : null;
            const others = row.visits - 1;
            const denial = i.stage === 'deny' ? i.reason || explainDenial(i.codes)?.main?.info?.meaning || i.codes : null;
            const share = i.stage === 'paid' ? shareOf(i.claim_id) : undefined;
            // A claim's share shows on each of its visits; the button goes on the first one listed.
            const shareHere = share && items.find((x) => x.claim_id === i.claim_id) === i;
            const canOpen = !!(i.note_id || i.eval_id);
            return (
              <div key={i.key} className="bv-vrow" data-stage={i.stage}>
                <div>
                  {i.claim_id
                    ? <button type="button" className="bv-lnk day" onClick={() => onOpenClaim(row)} title="See the claim">{weekDay(i.date)}</button>
                    : canOpen
                    ? <button type="button" className="bv-lnk day" onClick={() => onOpenVisit(i)} title="Open the note">{weekDay(i.date)}</button>
                    : <b className="day">{weekDay(i.date)}</b>}
                  <div className="bv-sub">{i.label ? `${i.label} · ` : ''}{money(i.amount)}</div>
                </div>
                <div className="bv-track" role="img" aria-label={i.stage === 'deny' ? 'Sent, then denied' : `${done} of 5 steps done`}>
                  {TRACK.map((name, n) => (
                    <i key={name} title={name} className={i.stage === 'deny' && n === 3 ? 'bad' : n < done ? 'on' : ''} />
                  ))}
                </div>
                <div>
                  {i.claim_id || i.untracked ? (
                    <button type="button" className={`bv-pill ${TONE[i.stage]}`} onClick={() => onOpenClaim(row)} title="See the claim">
                      {standing(i, data.today)}
                    </button>
                  ) : <span className={`bv-pill ${TONE[i.stage]}`}>{standing(i, data.today)}</span>}
                  {(missing || denial || i.claim_number || shareHere) && (
                    <div className="bv-sub">
                      {missing && <span className="warn">Missing: {missing}</span>}
                      {denial && <span>{denial}</span>}
                      {!denial && i.claim_number && (
                        <span>Claim {i.claim_number}{i.method ? ` · ${i.method === 'edi' ? 'electronic' : i.method}` : ''}{others > 0 ? ` · with ${plural(others, 'other visit')}` : ''}</span>
                      )}
                      {shareHere && <span> · Patient’s share for this claim {money(share.amount)}{share.stage === 'bill' ? ', not invoiced' : share.stage === 'paid' ? ', paid' : ', invoiced'}</span>}
                    </div>
                  )}
                </div>
                <div className="acts">{actions(row)}{shareHere && share!.stage === 'bill' && actions(rowOf.get(share!.key)!)}</div>
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}
