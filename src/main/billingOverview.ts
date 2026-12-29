/**
 * billingOverview.ts — every visit's money, each in exactly one place, for the Billing screens.
 *
 * A visit is an appointment, its note and (sometimes) its evaluation counted once. Its money comes
 * from the furthest thing that exists for it: the claim or invoice it is on, otherwise the visit
 * itself. So the graph, the three tabs and their totals can never disagree or count a visit twice.
 *
 * Who pays: a visit for an agency is Contracts; otherwise the app-wide rule in billingOptions
 * (what was chosen for the visit, else insurance only when the patient has insurance on file).
 *
 * A W-2 job is an agency that pays through its payroll. Its visits still need their paperwork, but
 * they are never invoiced: once the paperwork is done the expected pay counts as paid.
 */
import { effectivePayer, hasInsuranceOnFile } from '../shared/billingOptions';
import { noteCptLines, splitVisitCharge, visitFeeTotal } from '../shared/claimChecks';
import { addMonths, monthKey } from '../shared/billingOverview';
import type { BillingItem, BillingLane, BillingOverview, BillingStage, BillingStep, ClaimMethod } from '../shared/billingOverview';
import { SQL_NOTE_FIRST_SIGNED, SQL_NOTE_ON_CLAIM_FORM } from './billingClaims';
import { loadPricingContext, priceVisits } from './invoicePricing';

const CLAIM_STAGE: Record<string, BillingStage> = {
  draft: 'send', ready: 'send', validated: 'send',
  submitted: 'wait', accepted: 'wait', acknowledged: 'wait', pending: 'wait', appeal_in_progress: 'wait', appealed: 'wait',
  rejected: 'deny', denied: 'deny',
  paid: 'paid',
};
const CLAIM_STATUS_WORD: Record<string, string> = {
  submitted: 'Sent', accepted: 'Processing', acknowledged: 'Processing', pending: 'Pending',
  appeal_in_progress: 'Appealing', appealed: 'Appealed',
};
const METHOD_WORD: Record<string, string> = { card: 'Card', cash: 'Cash', check: 'Check', stripe: 'Stripe', insurance: 'Insurance' };

const day = (v: unknown): string => String(v || '').slice(0, 10);
const dollars = (n: unknown) => { const v = Number(n) || 0; return `$${Number.isInteger(v) ? v : v.toFixed(2)}`; };

/** A claim's history, first to last. */
function claimSteps(c: any, stage: BillingStage, codes: string): BillingStep[] {
  const steps: BillingStep[] = [];
  const add = (at: unknown, what: string) => { if (at) steps.push({ at: String(at), what }); };
  // A claim that was mailed first and recorded here later would read backwards.
  if (!(c.submitted_at && day(c.created_at) > day(c.submitted_at) && !c.correction_notes)) add(c.created_at, 'Claim created');
  // Earlier tries: a denied claim that was fixed keeps when it was sent and denied.
  for (const line of String(c.correction_notes || '').split('\n')) {
    const m = /^(\d{4}-\d{2}-\d{2}\S*(?: \d{2}:\d{2}:\d{2})?) (sent|denied: ?(.*))$/.exec(line.trim());
    if (m) add(m[1], m[2] === 'sent' ? 'Claim sent' : `Denied ${m[3]}`.trim());
  }
  if (stage !== 'send') add(c.submitted_at, `Claim sent${c.submission_method === 'paper' ? ' on paper' : c.submission_method === 'edi' ? ' electronically' : ''}`);
  if (stage === 'wait' && c.status !== 'submitted') add(c.updated_at, CLAIM_STATUS_WORD[c.status] || 'Updated');
  if (stage === 'deny') add(c.denied_at, `Denied ${codes}`.trim());
  if (stage === 'paid') add(c.paid_at, `Insurance paid ${dollars(c.paid_amount)}`);
  return steps;
}

/** An invoice's history, first to last. */
function invoiceSteps(inv: any, markedSent: string | undefined, payments: any[]): BillingStep[] {
  const steps: BillingStep[] = [{ at: String(inv.created_at || inv.invoice_date), what: `Invoice ${inv.invoice_number || ''} created`.replace('  ', ' ') }];
  const link = inv.payment_link_sent_at;
  if (markedSent) steps.push({ at: markedSent, what: 'Marked as sent' });
  if (inv.emailed_at) steps.push({ at: inv.emailed_at, what: link === inv.emailed_at ? 'Invoice emailed with a Stripe link' : 'Invoice emailed' });
  if (link && link !== inv.emailed_at) steps.push({ at: link, what: 'Stripe link sent' });
  for (const p of payments) {
    if (!(p.amount > 0)) continue;
    // The payment date is what was typed; the time is only known when it was recorded that same day.
    const at = new Date(`${String(p.created_at || '').replace(' ', 'T')}Z`);
    const recordedSameDay = !Number.isNaN(at.getTime()) && at.toLocaleDateString('en-CA') === day(p.payment_date);
    const by = METHOD_WORD[p.payment_method];
    steps.push({ at: recordedSameDay ? p.created_at : p.payment_date, what: `Paid ${dollars(p.amount)}${by ? ` by ${by.toLowerCase().replace('stripe', 'Stripe')}` : ''}` });
  }
  return steps;
}

const same = (a: unknown, b: unknown) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const isSigned = (r: any) => !!(r && r.signed_at);
const isOff = (a: any) => a.status === 'cancelled' || a.status === 'no-show';

function groupBy<T, K>(list: T[], keyOf: (t: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const t of list) {
    const k = keyOf(t);
    const at = map.get(k);
    if (at) at.push(t); else map.set(k, [t]);
  }
  return map;
}

/** Splits a total across shares in whole cents, so the parts always add up to the total. */
export function splitCents(total: number, shares: number[]): number[] {
  const totalCents = Math.round(total * 100);
  const positive = shares.map((s) => Math.max(0, s));
  const weights = positive.some((s) => s > 0) ? positive : shares.map(() => 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  let given = 0;
  return weights.map((w) => {
    acc += w;
    const upTo = Math.round((totalCents * acc) / sum);
    const part = upTo - given;
    given = upTo;
    return part / 100;
  });
}

export function buildBillingOverview(db: any, today: string, clearinghouseConnected = false, clearinghouseTest = false, opts: { allPaid?: boolean } = {}): BillingOverview {
  const items: BillingItem[] = [];
  const push = (i: Partial<BillingItem> & Pick<BillingItem, 'key' | 'group' | 'lane' | 'stage' | 'date' | 'amount' | 'sessions'>): BillingItem => {
    const item: BillingItem = {
      who: '', org: '', client_id: null, entity_id: null, appointment_id: null, note_id: null, eval_id: null,
      invoice_id: null, claim_id: null, since: i.date, month: monthKey(i.date), ...i,
    };
    items.push(item);
    return item;
  };

  const clients = new Map<number, any>((db.prepare(
    'SELECT id, first_name, last_name, insurance_payer, default_cpt_code, deleted_at FROM clients',
  ).all() as any[]).map((c) => [c.id, c]));
  const entities = new Map<number, any>((db.prepare(
    'SELECT id, name, billing_cycle, billing_day, requires_notes, cancellation_fee, no_show_fee, is_w2, deleted_at FROM contracted_entities',
  ).all() as any[]).map((e) => [e.id, e]));
  const nameOf = (id: number | null | undefined) => {
    const c = id ? clients.get(id) : null;
    return c ? `${c.first_name || ''} ${c.last_name || ''}`.trim() : '';
  };
  const fees = db.prepare('SELECT cpt_code, amount, effective_date, default_units FROM fee_schedule WHERE deleted_at IS NULL').all() as any[];
  const entityFees = groupBy(
    db.prepare('SELECT entity_id, cpt_code, default_rate FROM entity_fee_schedules WHERE deleted_at IS NULL').all() as any[], (f) => f.entity_id as number);
  const entityRate = (entityId: number, code: string): number =>
    Number((entityFees.get(entityId) || []).find((f) => code && f.cpt_code === code)?.default_rate) || 0;
  const chargeOf = (note: any): number => {
    const lines = noteCptLines(note);
    if (lines.length === 0) return Number(note.charge_amount) || 0;
    return Math.round(splitVisitCharge(note, lines, fees).reduce((a, b) => a + b, 0) * 100) / 100;
  };

  // ── Claims ──
  const claims = db.prepare(`
    SELECT id, client_id, claim_number, payer_name, service_date_start, total_charge, status, submitted_at, created_at, paid_at,
           rejection_codes, rejection_reasons, paid_amount, patient_responsibility, submission_method, patient_invoice_id, denied_at, updated_at, correction_notes
    FROM claims WHERE deleted_at IS NULL AND COALESCE(status, 'draft') != 'void' ORDER BY id
  `).all() as any[];
  const claimLines = groupBy(
    db.prepare('SELECT claim_id, note_id, service_date, charge_amount FROM claim_lines ORDER BY claim_id, line_number').all() as any[], (l) => l.claim_id as number);
  const notesOnClaims = new Set<number>();
  const lastMethod: Record<string, ClaimMethod> = {};
  for (const c of claims) {
    for (const l of claimLines.get(c.id) || []) if (l.note_id) notesOnClaims.add(l.note_id);
    if (c.submission_method) lastMethod[String(c.payer_name || '').trim().toLowerCase()] = c.submission_method;
  }

  // ── Invoices ──
  const invoices = db.prepare(`
    SELECT id, client_id, entity_id, invoice_number, invoice_date, total_amount, status, emailed_at,
           stripe_payment_link_url, payment_link_sent_at, collect_by, created_at
    FROM invoices WHERE deleted_at IS NULL AND COALESCE(status, 'draft') != 'void' ORDER BY id
  `).all() as any[];
  const liveInvoices = new Set<number>(invoices.map((i) => i.id));
  const paymentsOn = groupBy(db.prepare(`
    SELECT invoice_id, amount, payment_method, payment_date, created_at FROM payments
    WHERE deleted_at IS NULL AND invoice_id IS NOT NULL ORDER BY payment_date, id
  `).all() as any[], (p) => p.invoice_id as number);
  const markedSent = new Map<number, string>((db.prepare(
    "SELECT entity_id AS id, MAX(timestamp) AS at FROM audit_log WHERE action_type = 'invoice_marked_sent' GROUP BY entity_id",
  ).all() as any[]).map((r) => [r.id, r.at]));
  const invoiceLines = groupBy((db.prepare(
    'SELECT id, invoice_id, note_id, appointment_id, service_date, amount FROM invoice_items ORDER BY invoice_id, id',
  ).all() as any[]).filter((l) => liveInvoices.has(l.invoice_id)), (l) => l.invoice_id as number);
  const notesOnInvoices = new Set<number>();
  const apptsOnInvoices = new Set<number>();
  for (const lines of invoiceLines.values()) {
    for (const l of lines) {
      if (l.note_id) notesOnInvoices.add(l.note_id);
      if (l.appointment_id) apptsOnInvoices.add(l.appointment_id);
    }
  }
  const claimByShareInvoice = new Map<number, any>();
  for (const c of claims) if (liveInvoices.has(c.patient_invoice_id)) claimByShareInvoice.set(c.patient_invoice_id, c);

  // ── Visits: each appointment with its note and evaluation ──
  const notes = db.prepare(`
    SELECT id, client_id, entity_id, date_of_service, note_type, signed_at, cpt_code, cpt_codes, units, charge_amount, rate_override,
           payer_type, patient_name, cms1500_generated_at,
           ${SQL_NOTE_FIRST_SIGNED} AS first_signed, ${SQL_NOTE_ON_CLAIM_FORM} AS on_form
    FROM notes n WHERE deleted_at IS NULL AND COALESCE(date_of_service, '') != '' ORDER BY date_of_service, id
  `).all() as any[];
  const evals = db.prepare(`
    SELECT id, client_id, eval_date, signed_at FROM evaluations
    WHERE deleted_at IS NULL AND COALESCE(eval_date, '') != '' ORDER BY eval_date, id
  `).all() as any[];
  const appts = db.prepare(`
    SELECT a.id, a.client_id, a.entity_id, a.entity_rate, a.scheduled_date, a.status, a.note_id, a.evaluation_id, a.payer_type,
           a.contract_invoice_id, COALESCE(NULLIF(cp.name, ''), NULLIF(a.patient_name, '')) AS patient_name
    FROM appointments a LEFT JOIN contractor_patients cp ON cp.id = a.contractor_patient_id
    WHERE a.deleted_at IS NULL AND a.scheduled_date <= ? ORDER BY a.scheduled_date, a.scheduled_time, a.id
  `).all(today) as any[];

  const noteById = new Map<number, any>(notes.map((n) => [n.id, n]));
  const signedAt = (noteId: number | null): string | undefined => (noteId && noteById.get(noteId)?.first_signed) || undefined;
  const evalById = new Map<number, any>(evals.map((e) => [e.id, e]));
  const notesByDay = groupBy(notes, (n) => day(n.date_of_service));
  const evalsByVisit = groupBy(evals, (e) => `${e.client_id}|${day(e.eval_date)}`);
  const freeNotes = new Set<number>(notes.map((n) => n.id));
  const apptNote = new Map<number, any>();
  for (const a of appts) {
    const n = a.note_id ? noteById.get(a.note_id) : null;
    if (n && freeNotes.has(n.id)) { freeNotes.delete(n.id); apptNote.set(a.id, n); }
  }
  for (const a of appts) {
    if (apptNote.has(a.id) || isOff(a)) continue;
    // A note written the same day without being linked. A patient can have an insurance visit and
    // a private-pay visit on one day, so the one with the same payer goes first.
    const sameDay = (notesByDay.get(day(a.scheduled_date)) || []).filter((n) => freeNotes.has(n.id)
      && (n.entity_id || null) === (a.entity_id || null)
      && (a.client_id ? n.client_id === a.client_id : !n.client_id && !!a.patient_name && same(n.patient_name, a.patient_name)));
    const twin = sameDay.find((n) => (n.payer_type === 'private') === (a.payer_type === 'private')) || sameDay[0];
    if (twin) { freeNotes.delete(twin.id); apptNote.set(a.id, twin); }
  }
  const visits: Array<{ appt: any | null; note: any | null; ev: any | null }> = [];
  const usedEvals = new Set<number>(appts.map((a) => a.evaluation_id).filter((id) => id && evalById.has(id)));
  for (const a of appts) {
    const note = apptNote.get(a.id) || null;
    let ev = a.evaluation_id ? evalById.get(a.evaluation_id) || null : null;
    if (!ev && !note && !isOff(a) && a.client_id) {
      ev = (evalsByVisit.get(`${a.client_id}|${day(a.scheduled_date)}`) || []).find((e) => !usedEvals.has(e.id)) || null;
      if (ev) usedEvals.add(ev.id);
    }
    visits.push({ appt: a, note, ev });
  }
  for (const n of notes) if (freeNotes.has(n.id)) visits.push({ appt: null, note: n, ev: null });
  for (const e of evals) if (!usedEvals.has(e.id)) visits.push({ appt: null, note: null, ev: e });
  // Days a client already has a visit note on, so an evaluation that day is not a second visit.
  const noteDays = new Set<string>(notes.filter((n) => n.client_id).map((n) => `${n.client_id}|${day(n.date_of_service)}`));

  // Private-pay amounts depend on the patient's discounts, so a patient's visits are priced together.
  const toPrice: Array<{ clientId: number; item: BillingItem; note: any }> = [];

  for (const { appt, note, ev } of visits) {
    const date = day(appt?.scheduled_date || note?.date_of_service || ev?.eval_date);
    const entityId: number | null = appt?.entity_id || note?.entity_id || null;
    const clientId: number | null = appt?.client_id || note?.client_id || ev?.client_id || null;
    const client = clientId ? clients.get(clientId) : null;
    if (clientId && (!client || client.deleted_at)) continue;
    if (note && note.note_type === 'non_billing') continue;
    if (note && note.note_type === 'discharge' && noteCptLines(note).length === 0) continue;
    const key = note ? `n${note.id}` : appt ? `a${appt.id}` : `e${ev.id}`;
    const base = {
      key, date, client_id: clientId, entity_id: entityId,
      appointment_id: appt?.id ?? null, note_id: note?.id ?? null, eval_id: ev?.id ?? null, signedAt: signedAt(note?.id ?? null),
    };

    // ── A visit for an agency ──
    if (entityId) {
      const entity = entities.get(entityId);
      if (!entity) continue;
      const who = appt?.patient_name || note?.patient_name || nameOf(clientId) || 'Patient';
      const invoiced = (!!appt && (liveInvoices.has(appt.contract_invoice_id) || apptsOnInvoices.has(appt.id)))
        || (!!note && notesOnInvoices.has(note.id));
      const bill = `con-${entityId}-${monthKey(date)}`;
      // A W-2 job: nothing to invoice, so no fees for missed visits and no "needs invoice".
      // Visits put on an invoice before the agency was marked W-2 stay with that invoice.
      const w2 = !!entity.is_w2 && !invoiced;
      if (appt && isOff(appt) && !note) {
        if (w2) continue;
        const fee = Number(appt.status === 'cancelled' ? entity.cancellation_fee : entity.no_show_fee) || 0;
        if (fee > 0 && !invoiced) {
          push({
            ...base, group: bill, lane: 'con', stage: 'bill', who, org: entity.name, amount: fee, sessions: 0,
            label: appt.status === 'cancelled' ? 'Cancellation fee' : 'No-show fee',
          });
        }
        continue;
      }
      if (!note && !ev && appt?.status !== 'completed') continue;
      const wantsNotes = !!entity.requires_notes;
      const stage: BillingStage = wantsNotes && !note && !ev ? 'note' : wantsNotes && !isSigned(note || ev) ? 'sign' : 'bill';
      if (invoiced && stage === 'bill') continue;
      const amount = Number(appt?.entity_rate) || Number(note?.rate_override)
        || entityRate(entityId, note ? noteCptLines(note)[0]?.code || '' : '') || Number(note?.charge_amount) || 0;
      if (w2) {
        const done = stage === 'bill';
        push({
          ...base, lane: 'con', who, org: entity.name, amount, sessions: 1, w2: true,
          ...(done
            ? { group: `w2-${entityId}-${monthKey(date)}`, stage: 'paid' as BillingStage, label: 'W-2, expected pay', paidOn: date }
            : { group: key, stage, label: 'W-2' }),
        });
        continue;
      }
      push({
        ...base, group: stage === 'bill' ? bill : key, lane: 'con', stage, who, org: entity.name,
        amount: invoiced ? 0 : amount, sessions: invoiced ? 0 : 1, alreadyBilled: invoiced || undefined,
      });
      continue;
    }

    // ── A visit for insurance or private pay ──
    if (!client || !clientId) continue;
    const onForm = !!note?.on_form;
    const onClaim = !!note && notesOnClaims.has(note.id);
    const invoiced = (!!note && notesOnInvoices.has(note.id)) || (!!appt && apptsOnInvoices.has(appt.id));
    const lane: BillingLane = onClaim || (onForm && !invoiced) ? 'ins'
      : invoiced ? 'pp'
        : effectivePayer(note?.payer_type ?? appt?.payer_type, hasInsuranceOnFile(client)) === 'insurance' ? 'ins' : 'pp';
    const billed = onClaim || invoiced;
    const visit = { ...base, lane, who: nameOf(clientId), org: lane === 'ins' ? String(client.insurance_payer || '').trim() : '' };
    const counts = { sessions: billed ? 0 : 1, alreadyBilled: billed || undefined };

    // An evaluation still waiting for a signature. It has no fee of its own (the visit note written
    // with it does), so it is listed without one.
    if (ev && !isSigned(ev)) {
      const counted = billed || !!note || noteDays.has(`${clientId}|${date}`);
      push({
        ...visit, key: `e${ev.id}`, group: `e${ev.id}`, stage: 'sign', note_id: null, amount: 0, label: 'Evaluation',
        sessions: counted ? 0 : 1, alreadyBilled: billed || undefined,
      });
    }
    if (!note) {
      if (ev || appt?.status !== 'completed') continue;
      const fee = fees.find((f) => f.cpt_code === client.default_cpt_code);
      const pretend = { id: -appt.id, date_of_service: date, cpt_code: client.default_cpt_code || '', units: fee?.default_units || 1 };
      const item = push({ ...visit, ...counts, group: key, stage: 'note', amount: billed ? 0 : visitFeeTotal(noteCptLines(pretend), fees) });
      if (!billed && lane === 'pp') toPrice.push({ clientId, item, note: pretend });
      continue;
    }
    if (!isSigned(note)) {
      const item = push({ ...visit, ...counts, group: key, stage: 'sign', amount: billed ? 0 : chargeOf(note) });
      if (!billed && lane === 'pp') toPrice.push({ clientId, item, note });
      continue;
    }
    if (billed) continue; // its money is on the claim or invoice below
    if (onForm) {
      push({
        ...visit, group: `form-${clientId}-${note.cms1500_generated_at}`, stage: 'wait', amount: chargeOf(note), sessions: 1,
        since: day(note.cms1500_generated_at), method: 'paper', claimStatus: 'Sent', untracked: true,
        steps: [{ at: note.cms1500_generated_at, what: 'Claim form made' }],
      });
      continue;
    }
    const item = push({ ...visit, group: `${lane}-${clientId}-${monthKey(date)}`, stage: 'bill', amount: chargeOf(note), sessions: 1,
      earlyForm: lane === 'ins' ? note.cms1500_generated_at || undefined : undefined });
    if (lane === 'pp') toPrice.push({ clientId, item, note });
  }

  for (const [clientId, list] of groupBy(toPrice, (x) => x.clientId)) {
    list.sort((a, b) => a.item.date.localeCompare(b.item.date));
    const priced = priceVisits(list.map((x) => x.note), loadPricingContext(db, clientId, null, today));
    const byNote = groupBy(priced.items, (l) => l.note_id);
    for (const x of list) x.item.amount = Math.round((byNote.get(x.note.id) || []).reduce((t, l) => t + l.amount, 0) * 100) / 100;
  }

  // ── Claims, split back into their visits ──
  const stepsOfClaim = new Map<number, BillingStep[]>();
  for (const c of claims) {
    const stage = CLAIM_STAGE[c.status || 'draft'] || 'wait';
    const started = day(c.service_date_start || c.created_at);
    const byVisit = groupBy(claimLines.get(c.id) || [], (l) => (l.note_id ? `n${l.note_id}` : `d${l.service_date}`));
    const list = byVisit.size > 0
      ? Array.from(byVisit, ([k, ls]) => ({
        k, note_id: (ls[0].note_id || null) as number | null, date: day(ls[0].service_date) || started,
        charge: ls.reduce((t, l) => t + (Number(l.charge_amount) || 0), 0),
      }))
      : [{ k: 'all', note_id: null, date: started, charge: 1 }];
    const parts = splitCents(Number(stage === 'paid' ? c.paid_amount : c.total_charge) || 0, list.map((v) => v.charge));
    let codes = '';
    try { codes = (JSON.parse(c.rejection_codes || '[]') as string[]).join(' '); } catch { /* none */ }
    let reason = '';
    try { reason = (JSON.parse(c.rejection_reasons || '[]') as string[]).join(' '); } catch { /* none */ }
    const steps = claimSteps(c, stage, codes);
    stepsOfClaim.set(c.id, steps);
    const from = { who: nameOf(c.client_id), client_id: c.client_id, claim_id: c.id, claim_number: c.claim_number || '', steps };
    list.forEach((v, i) => push({
      ...from, key: `claim-${c.id}-${v.k}`, group: `claim-${c.id}`, lane: 'ins', stage, org: c.payer_name || '',
      note_id: v.note_id, date: v.date, amount: parts[i], sessions: 1, signedAt: signedAt(v.note_id),
      method: c.submission_method || undefined, claimStatus: CLAIM_STATUS_WORD[c.status], codes: codes || undefined, reason: (stage === 'deny' && reason) || undefined,
      since: day(stage === 'send' ? c.created_at : stage === 'paid' ? c.paid_at || c.submitted_at || c.created_at : c.submitted_at || c.created_at),
      paidOn: stage === 'paid' ? day(c.paid_at) || undefined : undefined,
    }));

    // What the patient owes after the insurance paid, until it is on an invoice of its own.
    const share = Number(c.patient_responsibility) || 0;
    if (stage === 'paid' && share > 0 && !liveInvoices.has(c.patient_invoice_id)) {
      push({
        ...from, key: `share-${c.id}`, group: `share-${c.id}`, lane: 'pp', stage: 'bill', date: list[0].date, since: day(c.paid_at) || list[0].date,
        amount: share, sessions: 0, share: `Share after ${c.payer_name || 'insurance'}`,
      });
    }
  }

  // ── Invoices, split back into their visits ──
  for (const inv of invoices) {
    const lane: BillingLane = inv.entity_id ? 'con' : 'pp';
    const total = Number(inv.total_amount) || 0;
    const payments = paymentsOn.get(inv.id) || [];
    const lastPaid = payments.filter((p) => p.amount > 0).pop();
    const paidUp = inv.status === 'paid' || total <= 0;
    const paid = paidUp ? total : Math.min(Math.max(0, payments.reduce((t, p) => t + (Number(p.amount) || 0), 0)), total);
    const shareClaim = claimByShareInvoice.get(inv.id);
    const linkSent = !!inv.stripe_payment_link_url && !!inv.payment_link_sent_at;
    const open: BillingStage = lane === 'con' ? (inv.status === 'draft' ? 'send' : 'wait')
      : inv.collect_by === 'cash' ? 'cash' : linkSent ? 'link' : 'ask';
    const invoiced = day(inv.invoice_date);

    const byVisit = groupBy(invoiceLines.get(inv.id) || [], (l) => (l.note_id ? `n${l.note_id}` : l.appointment_id ? `a${l.appointment_id}`
      : l.service_date ? `d${day(l.service_date)}` : `i${l.id}`));
    const list = byVisit.size > 0
      ? Array.from(byVisit, ([k, ls]) => {
        const l = ls[0];
        // A visit counted on its claim, and a line that isn't a visit at all, add money but no session.
        const notAVisit = !!shareClaim || notesOnClaims.has(l.note_id) || (!l.note_id && !l.appointment_id && !l.service_date);
        return {
          k, note_id: (l.note_id || null) as number | null, appointment_id: (l.appointment_id || null) as number | null,
          date: day(l.service_date) || invoiced, amount: ls.reduce((t, x) => t + (Number(x.amount) || 0), 0), sessions: notAVisit ? 0 : 1,
        };
      })
      : [{ k: 'all', note_id: null, appointment_id: null, date: invoiced, amount: 1, sessions: 0 }];
    const weights = list.map((v) => v.amount);
    const paidParts = splitCents(paid, weights);
    const openParts = splitCents(total - paid, weights);
    const shared = {
      lane, who: nameOf(inv.client_id), org: inv.entity_id ? entities.get(inv.entity_id)?.name || 'Agency' : '',
      client_id: inv.client_id, entity_id: inv.entity_id, invoice_id: inv.id, invoice_number: inv.invoice_number || '',
      share: shareClaim ? `Share after ${shareClaim.payer_name || 'insurance'}` : undefined,
      hasStripeLink: !!inv.stripe_payment_link_url || undefined,
      steps: [...(shareClaim ? stepsOfClaim.get(shareClaim.id) || [] : []), ...invoiceSteps(inv, markedSent.get(inv.id), payments)],
      label: !paidUp && paid > 0 ? 'Part paid' : undefined,
    };
    list.forEach((v, i) => {
      const visit = { note_id: v.note_id, appointment_id: v.appointment_id, date: v.date, signedAt: signedAt(v.note_id) };
      if (!paidUp) {
        push({
          ...shared, ...visit, key: `inv-${inv.id}-${v.k}`, group: `inv-${inv.id}`, stage: open, amount: openParts[i], sessions: v.sessions,
          since: day(open === 'link' ? inv.payment_link_sent_at : open === 'wait' ? inv.emailed_at || invoiced : invoiced),
        });
      }
      if (paidUp || paid > 0) {
        push({
          ...shared, ...visit, key: `inv-${inv.id}-${v.k}-paid`, group: `inv-${inv.id}-paid`, stage: 'paid', amount: paidParts[i],
          sessions: paidUp ? v.sessions : 0, since: day(lastPaid?.payment_date) || invoiced,
          paidOn: day(lastPaid?.payment_date) || undefined, paidBy: METHOD_WORD[lastPaid?.payment_method],
        });
      }
    });
  }

  // Open work is kept however old it is. Paid visits only matter to the graph, which shows a year.
  const oldest = addMonths(monthKey(today), -11);
  return {
    today,
    items: opts.allPaid ? items : items.filter((i) => i.stage !== 'paid' || i.month >= oldest || monthKey(i.paidOn || '') >= oldest),
    entities: Array.from(entities.values()).filter((e) => !e.deleted_at)
      .map((e) => ({ id: e.id, name: e.name, billing_cycle: e.billing_cycle || 'monthly', billing_day: e.billing_day ?? 1, is_w2: !!e.is_w2 })),
    lastMethod,
    clearinghouseConnected,
    clearinghouseTest,
  };
}

/** Expected pay for the visits at W-2 jobs between two days, by agency. Never invoiced, so no invoice total has it. */
export function w2PayByEntity(db: any, from: string, to: string, today: string): Array<{ entity_id: number; entity_name: string; total: number; count: number }> {
  const visits = buildBillingOverview(db, today, false, false, { allPaid: true }).items
    .filter((i) => i.w2 && i.entity_id && i.date >= from && i.date <= to);
  return Array.from(groupBy(visits, (i) => i.entity_id as number), ([entity_id, list]) => ({
    entity_id, entity_name: list[0].org,
    total: Math.round(list.reduce((t, i) => t + i.amount, 0) * 100) / 100,
    count: list.reduce((t, i) => t + i.sessions, 0),
  })).sort((a, b) => b.total - a.total);
}
