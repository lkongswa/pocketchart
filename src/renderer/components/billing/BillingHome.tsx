/**
 * Billing: the dashboard and the three payer tabs, and what every button on them does.
 * Where each visit is comes from one place (window.api.billing.getOverview), and everything here
 * reloads it after a change, so a row moves to its next step by itself.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { monthKey } from '../../../shared/billingOverview';
import { explainDenial } from '../../../shared/denialCodes';
import type { BillingLane, BillingOverview, BillingStage } from '../../../shared/billingOverview';
import type { CMS1500ReadinessCheck, FeeScheduleEntry, Invoice, Practice } from '../../../shared/types';
import { computeClaimReadiness, useClaimSigner } from '../../hooks/useClaimReadiness';
import { useLocalPreference } from '../../hooks/useLocalPreference';
import BulkInvoiceSendModal from '../BulkInvoiceSendModal';
import { ClaimDetailsDialog, ClaimDialog, ProblemDialog, PaymentReportsDialog, ClaimStatusDialog, FixClaimDialog, FixDenialDialog, LookUpCodeDialog, RecordPaymentDialog } from './BillingDialogs';
import { stageTitle, type Landed } from './backToBilling';
import PayerTab, { type LaneState } from './PayerTab';
import ChartClaimsList from './ChartClaimsList';
import RevenueDashboard, { type DashState } from './RevenueDashboard';
import { FAMILIES, LANES, LANE_NAME, STEPS, errorText, lastStep, money, plural, shortDay, toRows, when, type BillingRow, type Family } from './billingView';

export type HomeTab = 'dashboard' | 'insurance' | 'private' | 'contracts';
const LANE_OF: Record<Exclude<HomeTab, 'dashboard'>, BillingLane> = { insurance: 'ins', private: 'pp', contracts: 'con' };
const TAB_OF: Record<BillingLane, HomeTab> = { ins: 'insurance', pp: 'private', con: 'contracts' };

interface Props {
  tab: HomeTab;
  params: URLSearchParams;
  /** Changes the address of this page: replace = same place in history. */
  go: (params: Record<string, string | null>, replace?: boolean) => void;
  practice: Practice | null;
  fees: FeeScheduleEntry[];
  stripeConnected: boolean;
  /** Goes up by one whenever something outside this screen changed the data. */
  reloadKey: number;
  guard: () => boolean;
  onToast: (message: string, bad?: boolean) => void;
  onChanged: () => void;
  onOpenInvoice: (id: number) => void;
  /** On a patient's chart: only this patient's insurance visits, shown small. */
  clientId?: number;
}

type Open =
  | { kind: 'claim'; rows: BillingRow[] }
  | { kind: 'status'; row: BillingRow; patientOwes?: boolean }
  | { kind: 'denied' | 'pay'; row: BillingRow }
  | { kind: 'fix'; row: BillingRow; problems: CMS1500ReadinessCheck[] }
  | { kind: 'lookup' }
  | { kind: 'details'; row: BillingRow }
  | { kind: 'email'; invoices: Invoice[] };

export default function BillingHome({ tab, params, go, practice, fees, stripeConnected, reloadKey, guard, onToast, onChanged, onOpenInvoice, clientId }: Props) {
  const navigate = useNavigate();
  const location = useLocation();
  // The visit a note page just came back from: shown at the top with where it is now.
  const [landed, setLanded] = useState<Landed | null>(null);
  const [marked, setMarked] = useState<number[]>([]); // notes of the row just worked on
  const signer = useClaimSigner();
  const [data, setData] = useState<BillingOverview | null>(null);
  const [waiting, setWaiting] = useState<any[]>([]); // patients with visits that need a claim, for the problem check
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const [unit, setUnit] = useLocalPreference<'amt' | 'n'>('billing.unit', 'amt');
  const [range, setRange] = useLocalPreference<3 | 6 | 12>('billing.range', 6);

  const load = useCallback(async () => {
    try {
      const [overview, unbilled] = await Promise.all([window.api.billing.getOverview(), window.api.cms1500.getUnbilledClients()]);
      setData(clientId ? { ...overview, items: overview.items.filter((i) => i.client_id === clientId && (i.lane === 'ins' || !!i.share)) } : overview);
      setWaiting(unbilled);
      setFailed(null);
    } catch (err) {
      console.error('Failed to load billing:', err);
      setFailed(errorText(err, 'Billing couldn’t load.'));
    }
  }, [clientId]);
  useEffect(() => { load(); }, [load, reloadKey]);

  // ── Problems that would get a claim sent back, by visit group ──
  const problems = useMemo(() => {
    const map = new Map<string, CMS1500ReadinessCheck[]>();
    if (!data) return map;
    const byId = new Map(waiting.map((w) => [w.id, w]));
    for (const row of toRows(data.items.filter((i) => i.lane === 'ins' && i.stage === 'bill'))) {
      const client = byId.get(row.first.client_id!);
      if (!client) continue;
      const ids = new Set(row.items.map((i) => i.note_id));
      const visits = client.unbilledNotes.filter((n: any) => ids.has(n.id));
      const fails = computeClaimReadiness(client._fullClient || client, practice, visits, { fees, signer }).checks.filter((c) => c.status === 'fail');
      if (fails.length > 0) map.set(row.id, fails);
    }
    return map;
  }, [data, waiting, practice, fees, signer]);
  const problemOf = useCallback((row: BillingRow): string | null => {
    const list = problems.get(row.id);
    if (!list) return null;
    // Just the first sentence: the Fix window has the rest.
    const first = (list[0].message || list[0].label).split('. ')[0].replace(/\.$/, '');
    return list.length === 1 ? first : `${first}, and ${list.length - 1} more`;
  }, [problems]);

  // ── Coming back from a note ──
  useEffect(() => {
    const from = (location.state as { landed?: Landed } | null)?.landed;
    if (!from || clientId) return;
    setLanded(from);
    setMarked(from.noteId ? [from.noteId] : []);
    document.querySelector('main')?.scrollTo(0, 0);
    navigate(`${location.pathname}${location.search}`, { replace: true }); // so Back and reload don't say it again
  }, [location, navigate]);
  const landedRow = useMemo(() => {
    if (!data || !landed) return null;
    const mine = data.items.filter((i) => (landed.noteId ? i.note_id === landed.noteId : !!landed.evalId && i.eval_id === landed.evalId));
    const at = mine.find((i) => i.stage !== 'paid') || mine[0];
    return at ? toRows(data.items.filter((i) => i.stage === at.stage && i.group === at.group))[0] : null;
  }, [data, landed]);
  useEffect(() => {
    if (!landedRow) return;
    if (landed?.claim) {
      // "Create Claim" on the note page: straight to the window for it.
      setLanded({ ...landed, claim: false });
      const fails = problems.get(landedRow.id);
      if (landedRow.first.lane === 'ins' && landedRow.first.stage === 'bill' && guard()) {
        setOpen(fails ? { kind: 'fix', row: landedRow, problems: fails } : { kind: 'claim', rows: [landedRow] });
      }
    }
    // The tab may be showing only the step the visit was in before.
    const step = params.get('step');
    const month = params.get('month');
    const { lane, stage } = landedRow.first;
    if (TAB_OF[lane] === tab && ((step && !step.split(',').includes(stage)) || (month && !landedRow.items.some((i) => i.month === month)))) go({ step: null, month: null }, true);
  }, [landedRow]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Actions ──
  const notesOf = (rows: BillingRow[]) => rows.flatMap((r) => r.items.map((i) => i.note_id)).filter((id): id is number => !!id);
  // Something that didn't work stays on screen until it is closed. Good news is a passing message.
  const [problem, setProblem] = useState<string | null>(null);
  // News worth reading slowly (what the insurance said): stays up until it is closed.
  const [news, setNews] = useState<string | null>(null);
  const [showReports, setShowReports] = useState(false);
  const say = (message: string, bad?: boolean) => { if (bad) setProblem(message); else onToast(message); };
  const done = (message: string, bad?: boolean) => {
    if (open && 'row' in open) setMarked(notesOf([open.row]));
    if (open?.kind === 'claim') setMarked(notesOf(open.rows));
    setOpen(null);
    if (message) say(message, bad);
    load();
    onChanged();
  };
  const checkAnswers = () => run(async () => {
    const r = await window.api.claims.checkAnswers();
    const { accepted, rejected } = r;
    const lines = [
      accepted > 0 && `${plural(accepted, 'claim')} accepted by the insurance. Now processing; payment usually follows in about two weeks.`,
      rejected > 0 && `${plural(rejected, 'claim')} sent back. Each one is marked Denied, with Fix and Resend.`,
      ...r.paid.map((c) => `${c.who}, ${c.claimNumber}: ${c.headline} Now marked Paid.`),
      ...r.denied.map((c) => `${c.who}, ${c.claimNumber}: ${c.headline} Now marked Denied. Click its date to see why and what to do.`),
      ...r.left.map((c) => `${c.who}, ${c.claimNumber}: a payment report arrived, and the claim was left as it is. ${c.headline}`),
      r.others > 0 && `${plural(r.others, 'payment')} on the reports ${r.others === 1 ? 'is' : 'are'} for claims not made in PocketChart. Open Payment Reports to see ${r.others === 1 ? 'it' : 'them'}.`,
      r.reportProblem && `Payment reports could not be read this time. ${r.reportProblem}`,
    ].filter(Boolean) as string[];
    setNews(lines.length > 0 ? lines.join('\n') : 'Nothing new from Claim.MD since the last check.');
    if (r.paid.length + r.denied.length + r.left.length > 0) { load(); onChanged(); }
  });
  const run = async (work: () => Promise<string | void>, rows: BillingRow[] = []) => {
    if (busy) return;
    setBusy(true);
    setMarked(notesOf(rows));
    try {
      const message = await work();
      if (message) onToast(message);
    } catch (err) {
      say(errorText(err), true);
    } finally {
      setBusy(false);
      load();
      onChanged();
    }
  };
  /** The dashboard can show part of a claim (one month of it). What gets done is always done to all of it. */
  const whole = (row: BillingRow): BillingRow =>
    toRows((data?.items || []).filter((i) => i.stage === row.first.stage && i.group === row.first.group))[0] || row;

  // Note pages come back here when they are done.
  const back = { state: { returnTo: clientId ? `/clients/${clientId}?tab=billing` : `${location.pathname}${location.search}` } };
  const writeNote = (r: BillingRow) => {
    const i = r.first;
    navigate(i.entity_id ? `/contractor-note/new?appointmentId=${i.appointment_id}` : `/clients/${i.client_id}/note/new?date=${i.date}&appointmentId=${i.appointment_id}`, back);
  };
  const openDraft = (r: BillingRow, toSign: boolean) => {
    const i = r.first;
    const state = { state: { ...back.state, toSign } };
    if (i.note_id) navigate(i.entity_id ? `/contractor-note/${i.note_id}` : `/clients/${i.client_id}/note/${i.note_id}`, state);
    else navigate(`/clients/${i.client_id}/eval/${i.eval_id}`, state);
  };
  /** A claim form that was printed and mailed before the note was signed: counts it as sent that day. */
  const alreadySent = (r: BillingRow) => run(async () => {
    const early = r.items.filter((i) => i.earlyForm);
    await window.api.claims.trackForm(early.map((i) => i.note_id!));
    return `${plural(early.length, 'visit')} moved to Sent.`;
  }, [r]);
  const invoice = (rows: BillingRow[]) => run(async () => {
    let made = 0;
    const errors: string[] = [];
    for (const r of rows) {
      const i = r.first;
      try {
        if (i.share) await window.api.billing.invoicePatientShare(i.claim_id!);
        else if (i.lane === 'con') {
          await window.api.contractedEntities.createInvoiceFromAppointments(
            i.entity_id!, r.items.filter((x) => x.appointment_id).map((x) => x.appointment_id!), data!.today, undefined,
            r.items.filter((x) => !x.appointment_id).map((x) => x.note_id!),
          );
        } else await window.api.billing.quickInvoice({ clientId: i.client_id!, noteIds: r.items.map((x) => x.note_id!) });
        made += 1;
      } catch (err) { errors.push(`${i.who || i.org}: ${errorText(err)}`); }
    }
    if (errors.length > 0) throw new Error([made > 0 ? `${plural(made, 'invoice')} created.` : '', ...errors].filter(Boolean).join(' '));
    return `${plural(made, 'invoice')} created. Now under Invoiced.`;
  }, rows);
  const email = async (rows: BillingRow[], withLink: boolean) => {
    if (withLink && !stripeConnected) {
      onToast('Connect Stripe first, then come back to send the link.', true);
      go({ tab: 'stripe' });
      return;
    }
    setBusy(true);
    try {
      const invoices: Invoice[] = [];
      for (const r of rows) {
        if (withLink) await window.api.stripe.createPaymentLink(r.first.invoice_id!, { markSent: false });
        invoices.push({ ...(await window.api.invoices.get(r.first.invoice_id!)), entity_name: r.first.entity_id ? r.first.org : undefined } as Invoice);
      }
      setOpen({ kind: 'email', invoices });
    } catch (err) { onToast(errorText(err), true); } finally { setBusy(false); }
  };
  const takeCard = (r: BillingRow) => {
    if (!stripeConnected) { onToast('Connect Stripe first, then come back to take the card.', true); go({ tab: 'stripe' }); return; }
    run(async () => {
      const link = await window.api.stripe.createPaymentLink(r.first.invoice_id!, { markSent: false });
      await window.api.shell.openExternal(link.url);
      return 'Stripe’s card page is open in your browser. Press Check Now once it’s paid.';
    }, [r]);
  };
  const checkStripe = (r: BillingRow) => run(async () => {
    const result = await window.api.stripe.checkPaymentStatus(r.first.invoice_id!);
    return result.status === 'paid' ? 'Stripe says it’s paid.' : 'Not paid yet.';
  }, [r]);
  const undo = (r: BillingRow) => run(async () => {
    if (r.first.claim_id && r.first.lane === 'ins') { await window.api.claims.undo(r.first.claim_id); return 'Claim removed. The visits are back under Needs claim.'; }
    await window.api.invoices.delete(r.first.invoice_id!);
    // An invoice for an insured patient's visit goes back to needing a claim, not an invoice.
    const ids = notesOf([r]);
    const now = (await window.api.billing.getOverview()).items.find((i) => i.note_id !== null && ids.includes(i.note_id) && !i.alreadyBilled);
    const place = now ? `${stageTitle(now.lane, now.stage)}${now.lane === r.first.lane ? '' : ` in ${LANE_NAME[now.lane]}`}` : 'Needs invoice';
    return `Invoice ${r.first.invoice_number} removed. ${r.visits === 1 ? 'The visit is' : 'The visits are'} back under ${place}.`;
  }, [r]);

  const openTab = (lane: BillingLane, color: Family | null, month: string | null) => {
    const on = color ? FAMILIES.find((f) => f.key === color)!.stages : [];
    const steps = STEPS[lane].map(([k]) => k).filter((k) => on.includes(k));
    go({ tab: TAB_OF[lane], step: steps.join(',') || null, month, color: null, payer: null, sort: null });
    document.querySelector('main')?.scrollTo(0, 0);
  };

  /** The buttons for one row. The dashboard gets the one that matters most; the tab gets them all. */
  const buttons = (shown: BillingRow, small: boolean): React.ReactNode => {
    const r = whole(shown);
    const i = r.first;
    const btn = (label: string, act: () => void, pri = false) => (
      <button key={label} type="button" className={`bv-btn sm ${pri ? 'pri' : ''}`} disabled={busy} onClick={() => { if (guard()) act(); }}>{label}</button>
    );
    const quiet = (label: string, act: () => void) => (
      <button key={label} type="button" className="bv-lnk" disabled={busy} onClick={() => { if (guard()) act(); }}>{label}</button>
    );
    const fails = problems.get(r.id);
    if (fails) return btn('Fix', () => setOpen({ kind: 'fix', row: r, problems: fails }));
    const untouched = i.label !== 'Part paid';
    switch (i.stage) {
      case 'note': return btn('Write Note', () => writeNote(r));
      case 'sign': return <>{quiet('Edit', () => openDraft(r, false))}{btn('Sign', () => openDraft(r, true))}</>;
      case 'bill': return i.lane === 'ins' ? <>
        {!small && r.items.some((x) => x.earlyForm) && quiet('Already Sent', () => alreadySent(r))}
        {btn('Create Claim', () => setOpen({ kind: 'claim', rows: [r] }))}
      </> : btn('Invoice', () => invoice([r]));
      case 'send':
        if (i.lane === 'ins') return <>{!small && quiet('Undo', () => undo(r))}{btn('Send Claim', () => setOpen({ kind: 'claim', rows: [r] }))}</>;
        return <>
          {!small && quiet('Undo', () => undo(r))}
          {!small && quiet('Mark Sent', () => run(async () => { await window.api.invoices.update(i.invoice_id!, { status: 'sent' }); return 'Marked as sent.'; }, [r]))}
          {btn('Send Invoice', () => email([r], false))}
        </>;
      case 'wait': return i.lane === 'ins' ? btn('Update Status', () => setOpen({ kind: 'status', row: r })) : btn('Record Payment', () => setOpen({ kind: 'pay', row: r }));
      case 'deny': {
        const owes = !!explainDenial(i.codes)?.patientOwes;
        return <>
          {!small && quiet('Update Status', () => setOpen({ kind: 'status', row: r }))}
          {owes ? btn('Bill Patient', () => setOpen({ kind: 'status', row: r, patientOwes: true }), !small) : btn('Fix and Resend', () => setOpen({ kind: 'denied', row: r }), !small)}
        </>;
      }
      case 'ask':
        if (small) return btn('Collect', () => openTab('pp', 'wait', null));
        return <>
          {untouched && quiet('Undo', () => undo(r))}
          {i.hasStripeLink && btn('Check Now', () => checkStripe(r))}
          {btn('Send Stripe Link', () => email([r], true))}
          {btn('Take Card', () => takeCard(r))}
          {btn('Cash or Check', () => run(async () => { await window.api.billing.setCollectBy(i.invoice_id!, 'cash'); return 'Moved to Cash or check.'; }, [r]))}
        </>;
      case 'link': return small ? btn('Check Now', () => checkStripe(r)) : <>{btn('Resend', () => email([r], true))}{btn('Check Now', () => checkStripe(r))}</>;
      case 'cash': return <>
        {!small && quiet('Change', () => run(async () => { await window.api.billing.setCollectBy(i.invoice_id!, null); return 'Pick how they’ll pay.'; }, [r]))}
        {!small && quiet('Email Invoice', () => email([r], false))}
        {btn('Record Payment', () => setOpen({ kind: 'pay', row: r }))}
      </>;
      default: return !small && i.claim_id && i.lane === 'ins' ? quiet('Change', () => setOpen({ kind: 'status', row: r })) : null;
    }
  };

  const sectionAction = (stage: BillingStage, rows: BillingRow[]): React.ReactNode => {
    // A visit whose claim form may already have been mailed is left for a person to decide.
    const ok = rows.filter((r) => !problems.has(r.id) && !r.items.some((i) => i.earlyForm));
    const lane = ok[0]?.first.lane;
    const all = (label: string, act: () => void) => <button type="button" className="bv-btn sm pri" disabled={busy} onClick={() => { if (guard()) act(); }}>{label}</button>;
    if (ok.length < 2) return null;
    if (stage === 'bill' && lane === 'ins') return all(ok.length < rows.length ? `Create ${ok.length} Claims` : 'Create All Claims', () => setOpen({ kind: 'claim', rows: ok }));
    if (stage === 'bill' && lane === 'pp') return all(`Invoice All ${ok.length}`, () => invoice(ok));
    if (stage === 'send' && lane === 'ins') return all('Send All Claims', () => setOpen({ kind: 'claim', rows: ok }));
    if (stage === 'send' && lane === 'con') return all('Send All Invoices', () => email(ok, false));
    return null;
  };

  const openRow = (r: BillingRow) => {
    const i = r.first;
    if (clientId) {
      // Already on the chart: a row opens its visit's note (or evaluation).
      if (r.visits === 1 && i.note_id) navigate(`/clients/${clientId}/note/${i.note_id}`, back);
      else if (r.visits === 1 && i.eval_id) navigate(`/clients/${clientId}/eval/${i.eval_id}`, back);
      return;
    }
    if (i.invoice_id && !i.entity_id) onOpenInvoice(i.invoice_id);
    else if (i.entity_id) navigate(`/entities/${i.entity_id}`);
    else if (i.client_id) navigate(`/clients/${i.client_id}`);
  };

  if (failed && !data) {
    return <div className="bv-card bv-clear" role="alert">{failed} <button type="button" className="bv-lnk" onClick={load}>Try again</button></div>;
  }
  if (!data) return <div className="bv-clear">Loading billing…</div>;

  const isMarked = (r: BillingRow) => r.items.some((i) => !!i.note_id && marked.includes(i.note_id));
  const param = (k: string) => params.get(k);
  const month = /^\d{4}-\d{2}$/.test(param('month') || '') ? param('month') : null;

  let screen: React.ReactNode;
  if (tab === 'dashboard') {
    const payer = param('payer');
    const color = param('color');
    const state: DashState = {
      unit, range,
      lane: LANES.includes(payer as BillingLane) ? (payer as BillingLane) : 'all',
      month: param('month') === 'all' ? null : month || monthKey(data.today),
      color: FAMILIES.some((f) => f.key === color) ? (color as Family) : null,
    };
    screen = (
      <>
        <RevenueDashboard
          data={data} state={state} problemOf={problemOf} actions={(r) => buttons(r, true)} onOpen={openTab}
          onChange={(next) => {
            if (next.unit) setUnit(next.unit);
            if (next.range) setRange(next.range);
            const s = { ...state, ...next };
            go({ tab: null, payer: s.lane === 'all' ? null : s.lane, month: s.month || 'all', color: s.color }, true);
          }}
        />
        <section className="bv-card bv-setrow">
          <b>Billing settings</b>
          <button type="button" className="bv-lnk" onClick={() => navigate('/settings?section=billing-fees')}>Fee Schedule</button>
          <button type="button" className="bv-lnk" onClick={() => navigate('/settings?section=discount-templates')}>Discounts</button>
          <button type="button" className="bv-lnk" onClick={() => navigate('/settings?section=cms1500')}>Claim Form (CMS-1500)</button>
          <span className="right">
            <button type="button" className="bv-lnk" onClick={() => go({ tab: 'invoices' })}>All Invoices</button>
            <button type="button" className="bv-lnk" onClick={() => go({ tab: 'payments' })}>All Payments</button>
            <button type="button" className="bv-lnk" onClick={() => go({ tab: 'analytics' })}>Analytics</button>
          </span>
        </section>
      </>
    );
  } else {
    const lane = LANE_OF[tab];
    const asked = (param('step') || '').split(',');
    const steps = STEPS[lane].map(([k]) => k).filter((k) => asked.includes(k));
    const state: LaneState = { steps: steps.length > 0 ? steps : null, month, sort: param('sort') === 'new' ? 'new' : 'old' };
    const tools = lane === 'ins' ? <>
          {data.clearinghouseConnected && <button type="button" className="bv-btn" disabled={busy} onClick={checkAnswers}>Check Claim Status</button>}
          {data.clearinghouseConnected && <button type="button" className="bv-btn" onClick={() => setShowReports(true)}>Payment Reports</button>}
          <button type="button" className="bv-btn" onClick={() => setOpen({ kind: 'lookup' })}>Look Up a Code</button>
        </> : null;
    const openVisit = (i: { note_id: number | null; eval_id: number | null }) => {
      if (i.note_id) navigate(`/clients/${clientId}/note/${i.note_id}`, back);
      else if (i.eval_id) navigate(`/clients/${clientId}/eval/${i.eval_id}`, back);
    };
    screen = clientId ? (
      <ChartClaimsList
        data={data} problemOf={problemOf} actions={(r) => buttons(r, true)} tools={tools}
        onOpenVisit={openVisit} onOpenClaim={(r) => setOpen({ kind: 'details', row: whole(r) })}
      />
    ) : (
      <PayerTab
        lane={lane} data={data} state={state} compact={!!clientId} problemOf={problemOf} actions={(r) => buttons(r, false)} sectionAction={sectionAction} onOpenRow={openRow} isMarked={isMarked}
        onChange={(next) => {
          const s = { ...state, ...next };
          go({ step: s.steps?.join(',') || null, month: s.month, sort: s.sort === 'new' ? 'new' : null }, true);
        }}
        tools={lane === 'ins' ? <>
          {data.clearinghouseConnected && <button type="button" className="bv-btn" disabled={busy} onClick={checkAnswers}>Check Claim Status</button>}
          {data.clearinghouseConnected && <button type="button" className="bv-btn" onClick={() => setShowReports(true)}>Payment Reports</button>}
          <button type="button" className="bv-btn" onClick={() => setOpen({ kind: 'lookup' })}>Look Up a Code</button>
          {!clientId && <button type="button" className="bv-btn" onClick={() => go({ tab: 'cms1500' })}>Claim Preview</button>}
        </> : lane === 'pp' ? <button type="button" className="bv-btn" onClick={() => go({ tab: 'stripe' })}>Stripe Payments</button> : null}
      />
    );
  }

  /** Goes to the visit's row, with nothing hiding it. */
  const showLanded = (r: BillingRow) => {
    go({ tab: TAB_OF[r.first.lane], step: null, month: null, color: null, payer: null, sort: null }, TAB_OF[r.first.lane] === tab);
    setMarked(notesOf([r]));
    setTimeout(() => document.querySelector('.bv .marked')?.scrollIntoView({ block: 'center' }), 150);
  };
  const landedNote = landedRow?.items.find((i) => i.note_id === landed?.noteId) || landedRow?.first;
  const last = landedRow && lastStep(landedRow);
  const strip = clientId || !landed || (!landedRow && !landed.done) ? null : (
    <section className="bv-landed" role="status" data-testid="billing-landed">
      <div>
        {landedRow && landedNote ? <>
          <b>{landedNote.who || landedNote.org}, {shortDay(landedNote.date)} visit</b>
          <span>
            {last && `${last.what} ${when(last.at, data.today)}. `}Now in {LANE_NAME[landedRow.first.lane]}, under <b>{stageTitle(landedRow.first.lane, landedRow.first.stage)}</b>.
          </span>
        </> : <b>{landed.done}</b>}
      </div>
      <span className="acts">
        {landedRow && <button type="button" className="bv-lnk" onClick={() => showLanded(landedRow)}>Show in List</button>}
        {landedRow && buttons(landedRow, true)}
        <button type="button" className="bv-lnk" onClick={() => { setLanded(null); setMarked([]); }}>Close</button>
      </span>
    </section>
  );

  return (
    <>
      {strip}
      {screen}
      {open?.kind === 'claim' && <ClaimDialog rows={open.rows} lastMethod={data.lastMethod} connected={data.clearinghouseConnected} test={data.clearinghouseTest} onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === 'status' && <ClaimStatusDialog row={open.row} patientOwes={open.patientOwes} onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === 'denied' && <FixDenialDialog row={open.row} connected={data.clearinghouseConnected} test={data.clearinghouseTest} onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === 'pay' && <RecordPaymentDialog row={open.row} today={data.today} onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === 'fix' && (
        <FixClaimDialog row={open.row} problems={open.problems} onClose={() => setOpen(null)} onDone={done} onAnyway={() => setOpen({ kind: 'claim', rows: [open.row] })} />
      )}
      {open?.kind === 'details' && (
        <ClaimDetailsDialog
          row={open.row} today={data.today} actions={buttons(open.row, false)} onClose={() => setOpen(null)}
          onOpenVisit={(noteId) => { setOpen(null); navigate(`/clients/${open.row.first.client_id}/note/${noteId}`, back); }}
        />
      )}
      {problem && <ProblemDialog text={problem} onClose={() => setProblem(null)} />}
      {news && <ProblemDialog title="Claim Status" text={news} onClose={() => setNews(null)} />}
      {showReports && <PaymentReportsDialog onClose={() => setShowReports(false)} onOpenClaim={(id) => { setShowReports(false); navigate(`/clients/${id}?tab=billing`); }} />}
      {open?.kind === 'lookup' && <LookUpCodeDialog onClose={() => setOpen(null)} />}
      {open?.kind === 'email' && <BulkInvoiceSendModal invoices={open.invoices} onClose={() => done('')} onSent={(sent) => { if (sent.length > 0) onToast(`${plural(sent.length, 'invoice')} sent (${money(open.invoices.filter((v) => sent.some((x) => x.id === v.id)).reduce((t, v) => t + v.total_amount, 0))}).`); }} />}
    </>
  );
}
