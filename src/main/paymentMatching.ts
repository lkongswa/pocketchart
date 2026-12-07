/**
 * paymentMatching.ts — Pair payments with invoices.
 *
 * Payments imported from a CSV (and some recorded by hand) arrive with no invoice_id, so the
 * invoices they settle still look unpaid — which invites recording the same money twice.
 * This module:
 *   - recalculates an invoice's status from the payments attached to it,
 *   - suggests which invoice each unattached payment belongs to (by session date),
 *   - flags hand-recorded payments that look like duplicates of imported ones,
 *   - applies the user's confirmed matches/removals in one transaction.
 */

const CENTS = 0.005;

/** Imported payments carry this tag in their notes (see csvPaymentImport.executeImport). */
export const isCsvImported = (notes: string | null | undefined) => (notes || '').startsWith('[CSV Import');

/** Set invoice status from its attached payments: paid / partial / back to sent. Void + deleted untouched. */
export function recalcInvoiceStatus(db: any, invoiceId: number | null | undefined): void {
  if (!invoiceId) return;
  const inv = db.prepare('SELECT id, total_amount, status FROM invoices WHERE id = ? AND deleted_at IS NULL').get(invoiceId) as any;
  if (!inv || inv.status === 'void') return;
  const { paid } = db.prepare(
    'SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE invoice_id = ? AND deleted_at IS NULL'
  ).get(invoiceId) as any;

  let status = inv.status;
  if (inv.total_amount > 0 && paid >= inv.total_amount - CENTS) status = 'paid';
  else if (paid > CENTS) status = 'partial';
  else if (inv.status === 'paid' || inv.status === 'partial') status = 'sent';

  if (status !== inv.status) {
    db.prepare('UPDATE invoices SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, invoiceId);
  }
}

export interface MatchPayment {
  id: number;
  payment_date: string;
  amount: number;
  payment_method: string;
  reference_number: string;
  notes: string;
  invoice_id: number | null;
  is_csv: boolean;
}

export interface MatchInvoice {
  id: number;
  invoice_number: string;
  invoice_date: string;
  total_amount: number;
  status: string;
  first_service_date: string | null;
  last_service_date: string | null;
  session_count: number;
  applied: MatchPayment[];
  /** Applied hand-recorded payments that look like duplicates of the suggested imported ones. */
  suggested_removals: number[];
}

export interface MatchSuggestions {
  unapplied: Array<MatchPayment & { suggested_invoice_id: number | null; match_reason: string }>;
  invoices: MatchInvoice[];
}

const daysBetween = (a: string, b: string) =>
  Math.abs((new Date(a + 'T12:00:00').getTime() - new Date(b + 'T12:00:00').getTime()) / 86400000);

export function suggestMatches(db: any, clientId: number): MatchSuggestions {
  const toMatchPayment = (p: any): MatchPayment => ({
    id: p.id,
    payment_date: p.payment_date,
    amount: p.amount,
    payment_method: p.payment_method || 'other',
    reference_number: p.reference_number || '',
    notes: p.notes || '',
    invoice_id: p.invoice_id ?? null,
    is_csv: isCsvImported(p.notes),
  });

  const unappliedRows = db.prepare(`
    SELECT * FROM payments
    WHERE client_id = ? AND invoice_id IS NULL AND deleted_at IS NULL AND amount > 0
    ORDER BY payment_date, id
  `).all(clientId) as any[];

  const invoiceRows = db.prepare(`
    SELECT id, invoice_number, invoice_date, total_amount, status FROM invoices
    WHERE client_id = ? AND deleted_at IS NULL AND status != 'void'
    ORDER BY invoice_date, id
  `).all(clientId) as any[];

  const itemsStmt = db.prepare("SELECT service_date FROM invoice_items WHERE invoice_id = ? AND service_date IS NOT NULL AND service_date != ''");
  const appliedStmt = db.prepare('SELECT * FROM payments WHERE invoice_id = ? AND deleted_at IS NULL ORDER BY payment_date, id');

  // Per invoice: session dates as a multiset (two sessions on Sep 16 = two slots on Sep 16).
  const slots = new Map<number, Map<string, number>>();
  const invoices: MatchInvoice[] = invoiceRows.map((inv) => {
    const dates = (itemsStmt.all(inv.id) as any[]).map((r) => r.service_date as string).sort();
    const m = new Map<string, number>();
    for (const d of dates) m.set(d, (m.get(d) || 0) + 1);
    slots.set(inv.id, m);
    return {
      id: inv.id,
      invoice_number: inv.invoice_number,
      invoice_date: inv.invoice_date,
      total_amount: inv.total_amount,
      status: inv.status,
      first_service_date: dates[0] || null,
      last_service_date: dates[dates.length - 1] || null,
      session_count: dates.length,
      applied: (appliedStmt.all(inv.id) as any[]).map(toMatchPayment),
      suggested_removals: [],
    };
  });

  const take = (invoiceId: number, date: string) => {
    const m = slots.get(invoiceId)!;
    m.set(date, (m.get(date) || 0) - 1);
  };

  const unapplied = unappliedRows.map((row) => {
    const p = toMatchPayment(row);
    const d = p.payment_date;

    // 1. A session on that exact date that hasn't been claimed by another payment yet.
    let hit = invoices.find((inv) => (slots.get(inv.id)!.get(d) || 0) > 0);
    if (hit) { take(hit.id, d); return { ...p, suggested_invoice_id: hit.id, match_reason: 'Same day as a session' }; }

    // 2. Closest unclaimed session within a week (paid a few days before/after the visit).
    let best: { inv: MatchInvoice; date: string; gap: number } | null = null;
    for (const inv of invoices) {
      for (const [sd, left] of slots.get(inv.id)!) {
        if (left <= 0) continue;
        const gap = daysBetween(sd, d);
        if (gap <= 7 && (!best || gap < best.gap)) best = { inv, date: sd, gap };
      }
    }
    if (best) { take(best.inv.id, best.date); return { ...p, suggested_invoice_id: best.inv.id, match_reason: `${Math.round(best.gap)} day${Math.round(best.gap) === 1 ? '' : 's'} from a session` }; }

    // 3. Exact amount of an invoice whose balance is still open (e.g. one payment for a whole invoice).
    hit = invoices.find((inv) => {
      const appliedSum = inv.applied.reduce((s, a) => s + a.amount, 0);
      return Math.abs(inv.total_amount - p.amount) < CENTS && appliedSum < CENTS;
    });
    if (hit) return { ...p, suggested_invoice_id: hit.id, match_reason: 'Same amount as the invoice' };

    return { ...p, suggested_invoice_id: null, match_reason: '' };
  });

  // Duplicate check: if the suggested imported payments alone pay the invoice in full, any
  // hand-recorded payments already on it are almost certainly the same money entered twice.
  for (const inv of invoices) {
    const suggestedSum = unapplied.filter((u) => u.suggested_invoice_id === inv.id).reduce((s, u) => s + u.amount, 0);
    const handRecorded = inv.applied.filter((a) => !a.is_csv);
    const handSum = handRecorded.reduce((s, a) => s + a.amount, 0);
    if (suggestedSum > CENTS && handSum > CENTS
        && Math.abs(suggestedSum - inv.total_amount) < CENTS
        && handSum >= inv.total_amount - CENTS) {
      inv.suggested_removals = handRecorded.map((a) => a.id);
    }
  }

  return { unapplied, invoices };
}

// ─────────────────────────────────────────────────────────────────────────────
// Oldest-first ("balance forward") allocation
//
// Pour all of a client's payments, in payment-date order, into their billed sessions in
// service-date order. The most recent sessions are the ones left unpaid. A payment that
// straddles two invoices is split into one row per invoice (same date/method/reference),
// so every invoice's paid amount is exact and the client's totals never change.
// ─────────────────────────────────────────────────────────────────────────────

export interface OldestFirstSession {
  item_id: number;
  invoice_id: number;
  service_date: string;
  cpt_code: string;
  amount: number;   // effective charge (after the invoice's discount)
  paid: number;
  state: 'paid' | 'partial' | 'unpaid';
}

export interface OldestFirstInvoice {
  id: number;
  invoice_date: string;
  total_amount: number;
  first_service_date: string | null;
  last_service_date: string | null;
  session_count: number;
  paid_before: number;
  paid_after: number;
  status_before: string;
  status_after: 'paid' | 'partial' | 'unpaid';
}

export interface OldestFirstPlan {
  billed: number;
  collected: number;
  owed: number;          // billed - allocated (never negative)
  credit: number;        // payments left over after every session is paid
  sessions: OldestFirstSession[];
  invoices: OldestFirstInvoice[];
  /** Service dates that appear on more than one invoice — possibly billed twice. */
  duplicate_dates: Array<{ date: string; invoice_ids: number[] }>;
  splits: number;        // how many payments get split across invoices
  changes: number;       // payment rows whose invoice/amount would change (0 = already lined up)
  /** Internal: per payment, the (invoice, amount) parts + leftover. */
  allocations: Array<{ payment_id: number; parts: Array<{ invoice_id: number; amount: number }>; leftover: number }>;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function planOldestFirst(db: any, clientId: number): OldestFirstPlan {
  const invoices = db.prepare(`
    SELECT id, invoice_date, total_amount, status FROM invoices
    WHERE client_id = ? AND deleted_at IS NULL AND status != 'void'
  `).all(clientId) as any[];
  const invIds = new Set(invoices.map((i) => i.id));

  const itemRows = invoices.length
    ? db.prepare(`
        SELECT ii.id, ii.invoice_id, ii.service_date, ii.cpt_code, ii.amount, i.invoice_date
        FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
        WHERE i.client_id = ? AND i.deleted_at IS NULL AND i.status != 'void'
      `).all(clientId) as any[]
    : [];

  // Effective per-session charge: scale items so each invoice's items sum to its total (discounts).
  const sessions: OldestFirstSession[] = [];
  for (const inv of invoices) {
    const its = itemRows.filter((r) => r.invoice_id === inv.id);
    const raw = its.reduce((s, r) => s + (r.amount || 0), 0);
    if (its.length === 0) {
      // Invoice with no line items (manual fee) — treat the whole invoice as one charge.
      sessions.push({ item_id: -inv.id, invoice_id: inv.id, service_date: inv.invoice_date, cpt_code: '', amount: round2(inv.total_amount), paid: 0, state: 'unpaid' });
      continue;
    }
    let assigned = 0;
    its.forEach((r, idx) => {
      const amt = idx === its.length - 1
        ? round2(inv.total_amount - assigned)
        : round2(raw > 0 ? (r.amount || 0) * (inv.total_amount / raw) : inv.total_amount / its.length);
      assigned += amt;
      sessions.push({ item_id: r.id, invoice_id: inv.id, service_date: r.service_date || r.invoice_date, cpt_code: r.cpt_code || '', amount: amt, paid: 0, state: 'unpaid' });
    });
  }
  sessions.sort((a, b) => a.service_date.localeCompare(b.service_date) || a.invoice_id - b.invoice_id || a.item_id - b.item_id);

  const payments = db.prepare(`
    SELECT id, invoice_id, amount, payment_date FROM payments
    WHERE client_id = ? AND deleted_at IS NULL AND amount > 0
    ORDER BY payment_date, id
  `).all(clientId) as any[];
  // Refunds (negative rows) stay where they are; they still count toward their invoice.
  const refundsByInvoice = new Map<number, number>();
  for (const r of db.prepare('SELECT invoice_id, amount FROM payments WHERE client_id = ? AND deleted_at IS NULL AND amount < 0').all(clientId) as any[]) {
    if (r.invoice_id) refundsByInvoice.set(r.invoice_id, (refundsByInvoice.get(r.invoice_id) || 0) + r.amount);
  }

  // Greedy pour.
  const allocations = payments.map((p) => ({ payment_id: p.id, parts: [] as Array<{ invoice_id: number; amount: number }>, leftover: round2(p.amount) }));
  let pi = 0;
  for (const s of sessions) {
    let need = s.amount;
    while (need > CENTS && pi < allocations.length) {
      const a = allocations[pi];
      if (a.leftover <= CENTS) { pi++; continue; }
      const take = round2(Math.min(need, a.leftover));
      const last = a.parts[a.parts.length - 1];
      if (last && last.invoice_id === s.invoice_id) last.amount = round2(last.amount + take);
      else a.parts.push({ invoice_id: s.invoice_id, amount: take });
      a.leftover = round2(a.leftover - take);
      need = round2(need - take);
      s.paid = round2(s.paid + take);
    }
    s.state = s.paid >= s.amount - CENTS ? 'paid' : s.paid > CENTS ? 'partial' : 'unpaid';
  }
  // The pour decides how much each invoice SHOULD be paid. Which payment rows supply it is
  // chosen separately (below) to touch as few rows as possible — so re-running is a no-op.
  const paidAfter = new Map<number, number>();
  for (const a of allocations) for (const part of a.parts) paidAfter.set(part.invoice_id, round2((paidAfter.get(part.invoice_id) || 0) + part.amount));

  const paidBefore = new Map<number, number>();
  for (const p of payments) if (p.invoice_id && invIds.has(p.invoice_id)) paidBefore.set(p.invoice_id, (paidBefore.get(p.invoice_id) || 0) + p.amount);

  // Minimal-change assignment. Pass 1: a payment stays where it is if its invoice still has room.
  const room = new Map(paidAfter);
  const finalAlloc = payments.map((p) => ({ payment_id: p.id, parts: [] as Array<{ invoice_id: number; amount: number }>, leftover: round2(p.amount) }));
  payments.forEach((p, idx) => {
    if (!p.invoice_id) return;
    const r = room.get(p.invoice_id) || 0;
    if (r >= p.amount - CENTS) {
      finalAlloc[idx].parts.push({ invoice_id: p.invoice_id, amount: round2(p.amount) });
      finalAlloc[idx].leftover = 0;
      room.set(p.invoice_id, round2(r - p.amount));
    }
  });
  // Pass 2: everything else fills the remaining room, oldest invoice first, splitting if needed.
  const invOrder = [...new Set(sessions.map((s) => s.invoice_id))]; // sessions are date-sorted
  payments.forEach((p, idx) => {
    const a = finalAlloc[idx];
    if (a.parts.length) return;
    for (const invId of invOrder) {
      if (a.leftover <= CENTS) break;
      const r = room.get(invId) || 0;
      if (r <= CENTS) continue;
      const take = round2(Math.min(r, a.leftover));
      a.parts.push({ invoice_id: invId, amount: take });
      a.leftover = round2(a.leftover - take);
      room.set(invId, round2(r - take));
    }
  });
  allocations.splice(0, allocations.length, ...finalAlloc);

  const invOut: OldestFirstInvoice[] = invoices.map((inv): OldestFirstInvoice => {
    const ses = sessions.filter((s) => s.invoice_id === inv.id && s.item_id > 0);
    const dates = ses.map((s) => s.service_date).sort();
    const after = round2((paidAfter.get(inv.id) || 0) + (refundsByInvoice.get(inv.id) || 0));
    return {
      id: inv.id,
      invoice_date: inv.invoice_date,
      total_amount: inv.total_amount,
      first_service_date: dates[0] || null,
      last_service_date: dates[dates.length - 1] || null,
      session_count: ses.length,
      paid_before: round2((paidBefore.get(inv.id) || 0) + (refundsByInvoice.get(inv.id) || 0)),
      paid_after: after,
      status_before: inv.status,
      status_after: inv.total_amount > 0 && after >= inv.total_amount - CENTS ? 'paid' : after > CENTS ? 'partial' : 'unpaid',
    };
  }).sort((a, b) => (a.first_service_date || a.invoice_date).localeCompare(b.first_service_date || b.invoice_date));

  // Same service date on 2+ invoices
  const byDate = new Map<string, Set<number>>();
  for (const s of sessions) if (s.item_id > 0) {
    if (!byDate.has(s.service_date)) byDate.set(s.service_date, new Set());
    byDate.get(s.service_date)!.add(s.invoice_id);
  }
  const duplicate_dates = [...byDate].filter(([, ids]) => ids.size > 1).map(([date, ids]) => ({ date, invoice_ids: [...ids] })).sort((a, b) => a.date.localeCompare(b.date));

  // Would anything change? (a payment kept whole on its current invoice, or left unattached as-is, is no change)
  let changes = 0;
  let splits = 0;
  payments.forEach((p, idx) => {
    const a = allocations[idx];
    const pieces = a.parts.length + (a.leftover > CENTS ? 1 : 0);
    if (pieces > 1) splits++;
    const target = pieces > 1 ? -1 : a.parts.length === 1 ? a.parts[0].invoice_id : null;
    if (target !== (p.invoice_id ?? null)) changes++;
  });

  const billed = round2(sessions.reduce((s, x) => s + x.amount, 0));
  const collected = round2(payments.reduce((s, p) => s + p.amount, 0));
  const allocated = round2(sessions.reduce((s, x) => s + x.paid, 0));
  return {
    billed,
    collected,
    owed: round2(Math.max(0, billed - allocated)),
    credit: round2(allocations.reduce((s, a) => s + a.leftover, 0)),
    sessions,
    invoices: invOut,
    duplicate_dates,
    splits,
    changes,
    allocations,
  };
}

/** Re-plan server-side (never trust a stale preview) and write it: re-point / split payments, recalc statuses. */
export function applyOldestFirst(db: any, clientId: number): { moved: number; split: number } {
  let moved = 0;
  let split = 0;
  db.transaction(() => {
    const plan = planOldestFirst(db, clientId);
    const getP = db.prepare('SELECT * FROM payments WHERE id = ?');
    const setRow = db.prepare('UPDATE payments SET invoice_id = ?, amount = ? WHERE id = ?');
    const insertCopy = db.prepare(`
      INSERT INTO payments (client_id, invoice_id, payment_date, amount, payment_method, reference_number, stripe_payment_intent_id, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const audit = db.prepare(`
      INSERT INTO audit_log (entity_type, entity_id, action, new_values, client_id, amount, description)
      VALUES ('payment', ?, 'apply_oldest_first', ?, ?, ?, ?)
    `);

    for (const a of plan.allocations) {
      const p = getP.get(a.payment_id) as any;
      if (!p) continue;
      const pieces: Array<{ invoice_id: number | null; amount: number }> = [...a.parts];
      if (a.leftover > CENTS) pieces.push({ invoice_id: null, amount: a.leftover });
      if (pieces.length === 0) pieces.push({ invoice_id: null, amount: p.amount });

      const first = pieces[0];
      if ((p.invoice_id ?? null) === first.invoice_id && pieces.length === 1) continue; // already right
      setRow.run(first.invoice_id, first.amount, p.id);
      moved++;
      for (const piece of pieces.slice(1)) {
        insertCopy.run(
          p.client_id, piece.invoice_id, p.payment_date, piece.amount, p.payment_method,
          p.reference_number || '', p.stripe_payment_intent_id || null,
          `${p.notes ? p.notes + ' ' : ''}(part of $${round2(p.amount).toFixed(2)} payment #${p.id})`,
        );
      }
      if (pieces.length > 1) split++;
      audit.run(p.id, JSON.stringify({ from_invoice_id: p.invoice_id, pieces }), clientId, p.amount,
        `Payment of $${round2(p.amount).toFixed(2)} applied oldest-first${pieces.length > 1 ? ` (split ${pieces.length} ways)` : ''}`);
    }

    const allInv = db.prepare("SELECT id FROM invoices WHERE client_id = ? AND deleted_at IS NULL AND status != 'void'").all(clientId) as any[];
    for (const inv of allInv) recalcInvoiceStatus(db, inv.id);
  })();
  return { moved, split };
}

/** Apply confirmed matches and removals atomically, then fix up every touched invoice's status. */
export function applyMatches(
  db: any,
  clientId: number,
  data: { assignments: Array<{ paymentId: number; invoiceId: number | null }>; removePaymentIds: number[] }
): { matched: number; removed: number } {
  const touched = new Set<number>();
  const getPayment = db.prepare('SELECT id, invoice_id, amount FROM payments WHERE id = ? AND client_id = ? AND deleted_at IS NULL');
  const invoiceBelongs = db.prepare('SELECT id FROM invoices WHERE id = ? AND client_id = ? AND deleted_at IS NULL');
  const setInvoice = db.prepare('UPDATE payments SET invoice_id = ? WHERE id = ?');
  const softDelete = db.prepare('UPDATE payments SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?');
  const audit = db.prepare(`
    INSERT INTO audit_log (entity_type, entity_id, action, new_values, client_id, amount, description)
    VALUES ('payment', ?, ?, ?, ?, ?, ?)
  `);

  let matched = 0;
  let removed = 0;
  db.transaction(() => {
    for (const id of data.removePaymentIds || []) {
      const p = getPayment.get(id, clientId) as any;
      if (!p) continue;
      softDelete.run(id);
      if (p.invoice_id) touched.add(p.invoice_id);
      audit.run(id, 'delete', JSON.stringify({ reason: 'duplicate removed while matching payments', invoice_id: p.invoice_id }), clientId, p.amount, `Payment of $${p.amount} removed (duplicate)`);
      removed++;
    }
    const removedSet = new Set(data.removePaymentIds || []);
    for (const { paymentId, invoiceId } of data.assignments || []) {
      if (removedSet.has(paymentId)) continue;
      const p = getPayment.get(paymentId, clientId) as any;
      if (!p) continue;
      if (invoiceId && !invoiceBelongs.get(invoiceId, clientId)) continue;
      if ((p.invoice_id ?? null) === (invoiceId ?? null)) continue;
      setInvoice.run(invoiceId ?? null, paymentId);
      if (p.invoice_id) touched.add(p.invoice_id);
      if (invoiceId) touched.add(invoiceId);
      audit.run(paymentId, 'match', JSON.stringify({ from_invoice_id: p.invoice_id, to_invoice_id: invoiceId }), clientId, p.amount, `Payment of $${p.amount} matched to invoice #${invoiceId}`);
      matched++;
    }
    for (const invId of touched) recalcInvoiceStatus(db, invId);
  })();

  return { matched, removed };
}
