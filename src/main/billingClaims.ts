/**
 * billingClaims.ts — a claim's life, from the visits it is made of to the insurance's answer.
 * Each function takes the open database and throws a plain sentence when it can't do what was asked.
 */
import { claimModifiers, noteCptLines, splitVisitCharge } from '../shared/claimChecks';
import { parseDenialCodes } from '../shared/denialCodes';
import type { DenialFixField } from '../shared/denialCodes';
import type { ClaimAnswer, ClaimMethod } from '../shared/billingOverview';
import { parse835, readClaim, type ClaimReport, type RemitClaim } from '../shared/paymentReport';

/** SQL test for "this note is already on a claim" (n = notes alias). */
export const SQL_NOTE_ON_LIVE_CLAIM = `EXISTS (
  SELECT 1 FROM claim_lines clm_line JOIN claims clm ON clm.id = clm_line.claim_id
  WHERE clm_line.note_id = n.id AND clm.deleted_at IS NULL AND COALESCE(clm.status, 'draft') != 'void')`;

/** SQL test for "this note is signed" (n = notes alias). A saved draft stores an empty text here, not NULL. */
export const SQL_NOTE_SIGNED = "COALESCE(n.signed_at, '') != ''";

/** SQL for when the note was first signed (n = notes alias). An amendment signs a note again; its first signature is kept there. */
export const SQL_NOTE_FIRST_SIGNED = `COALESCE((
  SELECT MIN(NULLIF(CASE WHEN json_valid(am.original_text) THEN json_extract(am.original_text, '$.signed_at') END, ''))
  FROM note_amendments am WHERE am.note_id = n.id), NULLIF(n.signed_at, ''))`;

/**
 * SQL test for "a claim form was made from this finished note" (n = notes alias). A form made while
 * the note was still a draft does not count: the visit needs a claim once it is signed.
 */
export const SQL_NOTE_ON_CLAIM_FORM = `(COALESCE(n.cms1500_generated_at, '') != '' AND ${SQL_NOTE_SIGNED}
  AND COALESCE(julianday(n.cms1500_generated_at) >= julianday(${SQL_NOTE_FIRST_SIGNED}), 1))`;

/** What the note screens need to know about claims, read with the note (n = notes alias). */
export const SQL_NOTE_CLAIM_COLUMNS = `(${SQL_NOTE_ON_CLAIM_FORM} OR ${SQL_NOTE_ON_LIVE_CLAIM}) AS on_claim_form,
  CASE WHEN COALESCE(n.cms1500_generated_at, '') != '' AND NOT ${SQL_NOTE_ON_CLAIM_FORM} AND NOT ${SQL_NOTE_ON_LIVE_CLAIM}
    THEN n.cms1500_generated_at END AS early_claim_form`;

const NOT_SENT = ['draft', 'ready', 'validated'];
const cents = (n: number) => Math.round(n * 100) / 100;
const marks = (ids: unknown[]) => ids.map(() => '?').join(',');

function getClaim(db: any, claimId: number): any {
  const claim = db.prepare('SELECT * FROM claims WHERE id = ? AND deleted_at IS NULL').get(claimId);
  if (!claim) throw new Error('That claim no longer exists.');
  return claim;
}

export function claimNoteIds(db: any, claimId: number): number[] {
  return (db.prepare('SELECT DISTINCT note_id FROM claim_lines WHERE claim_id = ? AND note_id IS NOT NULL').all(claimId) as any[]).map((r) => r.note_id);
}

function liveInvoice(db: any, invoiceId: number | null | undefined): boolean {
  return !!invoiceId && !!db.prepare("SELECT 1 AS x FROM invoices WHERE id = ? AND deleted_at IS NULL AND status != 'void'").get(invoiceId);
}

function nextClaimNumber(db: any): string {
  const prefix = `PC-${new Date().getFullYear()}-`;
  const used = (db.prepare('SELECT claim_number FROM claims WHERE claim_number LIKE ?').all(`${prefix}%`) as any[])
    .map((r) => parseInt(String(r.claim_number).slice(prefix.length), 10) || 0);
  return `${prefix}${String(Math.max(0, ...used) + 1).padStart(4, '0')}`;
}

/** Writes the claim's lines from its visit notes: one line per billing code, priced the way the claim form prices it. */
function writeLines(db: any, claimId: number, notes: any[]): number {
  const fees = db.prepare('SELECT cpt_code, amount, effective_date FROM fee_schedule WHERE deleted_at IS NULL').all() as any[];
  db.prepare('DELETE FROM claim_lines WHERE claim_id = ?').run(claimId);
  const insert = db.prepare(`
    INSERT INTO claim_lines (claim_id, note_id, line_number, service_date, cpt_code, modifiers, units, charge_amount, diagnosis_pointers, place_of_service)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const client = db.prepare('SELECT c.* FROM clients c JOIN claims k ON k.client_id = c.id WHERE k.id = ?').get(claimId);
  let n = 1;
  let total = 0;
  for (const note of notes) {
    const codes = noteCptLines(note);
    const lines = codes.length > 0 ? codes : [{ code: '', units: 1 }];
    const charges = codes.length > 0 ? splitVisitCharge(note, codes, fees) : [Number(note.charge_amount) || 0];
    let pointers: unknown = [1];
    try { pointers = JSON.parse(note.diagnosis_pointers || '[1]'); } catch { /* first diagnosis */ }
    lines.forEach((l, i) => {
      total += charges[i];
      insert.run(claimId, note.id, n++, note.date_of_service || '', l.code, JSON.stringify(claimModifiers(note, client)), l.units || 1,
        cents(charges[i]), JSON.stringify(pointers), note.place_of_service || '11');
    });
  }
  return cents(total);
}

function loadNotes(db: any, ids: number[]): any[] {
  if (ids.length === 0) return [];
  return db.prepare(`SELECT * FROM notes WHERE id IN (${marks(ids)}) AND deleted_at IS NULL ORDER BY date_of_service, id`).all(...ids);
}

export function createClaim(db: any, clientId: number, noteIds: number[], method: ClaimMethod | null = null): any {
  if (!noteIds?.length) throw new Error('No visits were chosen.');
  const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(clientId) as any;
  if (!client) throw new Error('Client not found');
  const notes = loadNotes(db, noteIds).filter((n) => n.client_id === clientId && n.signed_at && n.payer_type !== 'private' && n.note_type !== 'non_billing');
  if (notes.length === 0) throw new Error('No signed notes found that can go on an insurance claim (private-pay visits are left off).');
  const taken = db.prepare(`SELECT n.date_of_service AS d FROM notes n WHERE n.id IN (${marks(notes)}) AND ${SQL_NOTE_ON_LIVE_CLAIM}`)
    .all(...notes.map((n) => n.id)) as any[];
  if (taken.length > 0) throw new Error(`The visit on ${taken[0].d} is already on a claim.`);

  return db.transaction(() => {
    const dates = notes.map((n) => n.date_of_service).sort();
    const result = db.prepare(`
      INSERT INTO claims (client_id, claim_number, payer_name, payer_id, service_date_start, service_date_end, total_charge, status, submission_method)
      VALUES (?, ?, ?, ?, ?, ?, 0, 'draft', ?)
    `).run(clientId, nextClaimNumber(db), client.insurance_payer || '', client.insurance_payer_id || '', dates[0], dates[dates.length - 1], method);
    const claimId = Number(result.lastInsertRowid);
    db.prepare('UPDATE claims SET total_charge = ? WHERE id = ?').run(writeLines(db, claimId, notes), claimId);
    return getClaim(db, claimId);
  })();
}

/** Visits put on a claim form before claims were tracked: gives them a claim, as sent on paper that day. */
export function trackClaimForm(db: any, noteIds: number[]): any {
  const first = loadNotes(db, noteIds)[0];
  if (!first?.cms1500_generated_at) throw new Error('These visits are not on a claim form.');
  return db.transaction(() => {
    const claim = createClaim(db, first.client_id, noteIds, 'paper');
    db.prepare("UPDATE claims SET status = 'submitted', submitted_at = ? WHERE id = ?").run(first.cms1500_generated_at, claim.id);
    return getClaim(db, claim.id);
  })();
}

/** Brings an unsent claim up to date with its visits and the patient's insurance, so a fix made in the chart is on it. */
export function refreshClaim(db: any, claimId: number): void {
  const claim = getClaim(db, claimId);
  if (!NOT_SENT.includes(claim.status || 'draft')) return;
  const notes = loadNotes(db, claimNoteIds(db, claimId));
  if (notes.length === 0) return;
  const client = db.prepare('SELECT insurance_payer, insurance_payer_id FROM clients WHERE id = ?').get(claim.client_id) as any;
  db.transaction(() => {
    db.prepare('UPDATE claims SET total_charge = ?, payer_name = ?, payer_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(writeLines(db, claimId, notes), client?.insurance_payer || claim.payer_name, client?.insurance_payer_id || claim.payer_id, claimId);
  })();
}

export function markClaimSent(db: any, claimId: number, method: ClaimMethod, clearinghouseClaimId?: string): any {
  const claim = getClaim(db, claimId);
  if (!NOT_SENT.includes(claim.status || 'draft')) throw new Error('This claim was already sent.');
  const now = new Date().toISOString();
  const ids = claimNoteIds(db, claimId);
  return db.transaction(() => {
    db.prepare(`
      UPDATE claims SET status = 'submitted', submitted_at = ?, submission_method = ?, clearinghouse_claim_id = COALESCE(?, clearinghouse_claim_id),
        rejection_codes = '[]', rejection_reasons = '[]', denied_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(now, method, clearinghouseClaimId || null, claimId);
    // The same mark Claim Preview leaves: the visit is on a claim, so it can't be moved to private pay.
    if (ids.length) db.prepare(`UPDATE notes SET cms1500_generated_at = ? WHERE id IN (${marks(ids)})`).run(now, ...ids);
    return getClaim(db, claimId);
  })();
}

/** Takes back a claim that has not gone out: its visits need a claim again. */
export function undoClaim(db: any, claimId: number): void {
  const claim = getClaim(db, claimId);
  if (!NOT_SENT.includes(claim.status || 'draft')) throw new Error('This claim was already sent, so it can’t be taken back.');
  const ids = claimNoteIds(db, claimId);
  db.transaction(() => {
    db.prepare('UPDATE claims SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(claimId);
    if (ids.length) db.prepare(`UPDATE notes SET cms1500_generated_at = NULL WHERE id IN (${marks(ids)})`).run(...ids);
  })();
}

/** Records what the insurance said. */
export function answerClaim(db: any, claimId: number, answer: ClaimAnswer): any {
  const claim = getClaim(db, claimId);
  const total = Number(claim.total_charge) || 0;
  if (liveInvoice(db, claim.patient_invoice_id)) {
    throw new Error('The patient has already been invoiced for their share of this claim. Delete that invoice first.');
  }
  const set = (status: string, extra: Record<string, unknown> = {}) => {
    const cols: Record<string, unknown> = {
      status, paid_amount: 0, patient_responsibility: 0, adjustment_amount: 0, paid_at: null, denied_at: null, rejection_codes: '[]', rejection_reasons: '[]', ...extra,
    };
    const names = Object.keys(cols);
    db.prepare(`UPDATE claims SET ${names.map((k) => `${k} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .run(...names.map((k) => cols[k]), claimId);
  };
  const now = new Date().toISOString();
  if (answer.status === 'ready') set('ready', { submitted_at: null });
  else if (answer.status === 'sent') set('submitted');
  else if (answer.status === 'processing') set('acknowledged');
  else if (answer.status === 'pending') set('pending');
  else if (answer.status === 'denied') {
    const codes = parseDenialCodes(answer.codes).map((t) => t.label);
    if (codes.length === 0) throw new Error('Type the code from the insurance, like CO-197.');
    set('denied', { denied_at: now, rejection_codes: JSON.stringify(codes) });
  } else if (answer.status === 'paid') {
    const paid = cents(Number(answer.paidAmount));
    const patient = cents(Number(answer.patientAmount) || 0);
    if (answer.paidAmount == null || !Number.isFinite(paid) || paid < 0 || patient < 0) throw new Error('Type how much the insurance paid.');
    if (cents(paid + patient) > total) throw new Error(`That adds up to more than the claim ($${total.toFixed(2)}).`);
    set('paid', { paid_amount: paid, patient_responsibility: patient, adjustment_amount: cents(total - paid - patient), paid_at: now });
  } else throw new Error('Unknown answer');
  return getClaim(db, claimId);
}

interface ClaimNews {
  claimNumber: string;
  clearinghouseClaimId: string;
  messages: Array<{ id: number; accepted: boolean; rejected: boolean; text: string }>;
}

/**
 * Puts the clearinghouse's answers on the claims they belong to. The newest one counts. Only claims
 * still waiting are changed, so a claim already marked paid or denied stays as it is.
 */
export function applyClaimNews(db: any, news: ClaimNews[]): { accepted: any[]; rejected: any[] } {
  const accepted: any[] = [];
  const rejected: any[] = [];
  const byClaim = new Map<number, ClaimNews['messages']>();
  for (const n of news) {
    const claim = db.prepare(`
      SELECT id FROM claims WHERE deleted_at IS NULL AND submission_method = 'edi' AND status IN ('submitted', 'acknowledged', 'pending')
        AND ((? != '' AND clearinghouse_claim_id = ?) OR (COALESCE(clearinghouse_claim_id, '') = '' AND ? != '' AND claim_number = ?))
    `).get(n.clearinghouseClaimId, n.clearinghouseClaimId, n.claimNumber, n.claimNumber) as any;
    if (claim) byClaim.set(claim.id, [...(byClaim.get(claim.id) || []), ...n.messages]);
  }
  for (const [id, messages] of byClaim) {
    const said = messages.filter((m) => m.accepted || m.rejected).sort((a, b) => a.id - b.id);
    const last = said[said.length - 1];
    if (!last) continue;
    if (last.rejected) {
      // The reasons since the last time it was accepted, each once
      const from = said.map((m) => m.accepted).lastIndexOf(true) + 1;
      const reasons = Array.from(new Set(said.slice(from).map((m) => m.text.trim()).filter(Boolean)));
      db.prepare("UPDATE claims SET status = 'rejected', denied_at = ?, rejection_codes = '[]', rejection_reasons = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(new Date().toISOString(), JSON.stringify(reasons), id);
      rejected.push(getClaim(db, id));
    } else if (getClaim(db, id).status === 'submitted') {
      db.prepare("UPDATE claims SET status = 'acknowledged', acknowledged_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(new Date().toISOString(), id);
      accepted.push(getClaim(db, id));
    }
  }
  return { accepted, rejected };
}

export interface ReportedClaim { claim: any; paid: number; patientOwes: number; headline: string }

export interface PaymentReportResult {
  paid: ReportedClaim[];
  denied: ReportedClaim[];
  /** Read and kept on the claim, but the claim was left as it is (already answered, taken back, or the patient already invoiced). */
  left: ReportedClaim[];
  /** Claims on the reports that PocketChart didn't make (sent from another program). */
  others: number;
  reports: number;
}

/** The claim a report line is about: the number PocketChart put on it comes back unchanged. */
export function claimForReport(db: any, c: RemitClaim): any {
  const number = c.claimNumber.trim();
  if (!number) return null;
  const found = db.prepare('SELECT * FROM claims WHERE deleted_at IS NULL AND UPPER(claim_number) = UPPER(?)').all(number) as any[];
  // Two claims with one number: no telling which is meant, so neither is touched.
  return found.length === 1 ? found[0] : null;
}

/**
 * Why a report can't be trusted to mark this claim by itself ('' when it can): the number matched,
 * but the amount charged or the patient's name is not what PocketChart sent.
 */
export function reportMismatch(db: any, claim: any, c: RemitClaim): string {
  const total = Number(claim.total_charge) || 0;
  if (Math.abs(total - c.charged) > 0.005) return `The report is for a $${c.charged.toFixed(2)} claim, and this claim is $${total.toFixed(2)}.`;
  const client = db.prepare('SELECT last_name FROM clients WHERE id = ?').get(claim.client_id) as any;
  // Letters only, so O'Brien and OBRIEN agree. No name on either side can't be checked, so it isn't trusted.
  const letters = (v: unknown): string => String(v || '').toUpperCase().replace(/[^A-Z]/g, '');
  const last = letters(client?.last_name);
  const theirs = letters(c.patientLast);
  if (!last || !theirs) return 'The report does not name the patient, so it could not be checked against this claim.';
  if (last !== theirs) return 'The patient’s name on the report is not this patient’s.';
  return '';
}

/**
 * Keeps each payment report, and marks the claims it answers: paid (with what the patient owes) or
 * denied (with the codes). Only a claim still waiting is changed, and never one whose patient share
 * is already on an invoice. A report already kept is not read twice.
 */
export function applyPaymentReports(db: any, reports: Array<{ id: string; file: string }>): PaymentReportResult {
  const out: PaymentReportResult = { paid: [], denied: [], left: [], others: 0, reports: 0 };
  for (const report of reports) {
    if (db.prepare('SELECT 1 AS x FROM payment_reports WHERE era_id = ?').get(report.id)) continue;
    const remits = parse835(report.file);
    // Kept as read only when it really was. Stopping here means the next check asks for it again.
    if (remits.length === 0) throw new Error(`Payment report ${report.id} from Claim.MD came back empty or unreadable, so nothing was changed. Open it in Claim.MD, and send a problem report if it looks fine there.`);
    const first = remits[0];
    db.prepare('INSERT INTO payment_reports (era_id, payer, check_number, pay_date, total, content) VALUES (?, ?, ?, ?, ?, ?)')
      .run(report.id, first?.payer || '', first?.checkNumber || '', first?.payDate || '', cents(remits.reduce((t, r) => t + r.total, 0)), report.file);
    out.reports += 1;
    for (const remit of remits) {
      for (const c of remit.claims) {
        const claim = claimForReport(db, c);
        if (!claim) { out.others += 1; continue; }
        const reading = readClaim(c, remit.payer);
        const kept: ClaimReport = { payer: remit.payer, checkNumber: remit.checkNumber, payDate: remit.payDate, method: remit.method, claim: c };
        const said = (row: any, why = ''): ReportedClaim => ({ claim: row, paid: reading.paid, patientOwes: reading.patientOwes, headline: [why, reading.headline].filter(Boolean).join(' ') });
        const waiting = ['submitted', 'acknowledged', 'pending'].includes(claim.status);
        const total = Number(claim.total_charge) || 0;
        // The same rule as typing it in: paid plus the patient's share can't be more than the claim.
        // A report that may be for someone else is never put on this claim. It stays in Payment Reports.
        const notTheirs = reportMismatch(db, claim, c);
        if (!notTheirs) db.prepare('UPDATE claims SET payment_report = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(JSON.stringify(kept), claim.id);
        const mismatch = notTheirs
          || (reading.outcome === 'paid' && cents(Math.max(0, reading.paid) + Math.max(0, reading.patientOwes)) > total ? 'The report adds up to more than the claim.' : '');
        if (!waiting || mismatch || reading.outcome === 'reversed' || liveInvoice(db, claim.patient_invoice_id)) {
          out.left.push(said(getClaim(db, claim.id), mismatch && `${mismatch} Check it by hand with Update Status.`));
          continue;
        }
        if (c.payerClaimNumber) db.prepare('UPDATE claims SET payer_claim_number = ? WHERE id = ?').run(c.payerClaimNumber, claim.id);
        const when = remit.payDate ? `${remit.payDate}T12:00:00.000Z` : new Date().toISOString();
        if (reading.outcome === 'denied') {
          const codes = parseDenialCodes(reading.codes).map((t) => t.label);
          db.prepare("UPDATE claims SET status = 'denied', denied_at = ?, rejection_codes = ?, rejection_reasons = ?, paid_amount = 0, patient_responsibility = 0, adjustment_amount = 0, paid_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
            .run(when, JSON.stringify(codes), codes.length > 0 ? '[]' : JSON.stringify([reading.headline]), claim.id);
          out.denied.push(said(getClaim(db, claim.id)));
        } else {
          const paid = cents(Math.max(0, reading.paid));
          const patient = cents(Math.max(0, reading.patientOwes));
          db.prepare("UPDATE claims SET status = 'paid', paid_amount = ?, patient_responsibility = ?, adjustment_amount = ?, paid_at = ?, denied_at = NULL, rejection_codes = '[]', rejection_reasons = '[]', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
            .run(paid, patient, cents(Math.max(0, total - paid - patient)), when, claim.id);
          out.paid.push(said(getClaim(db, claim.id)));
        }
      }
    }
  }
  return out;
}

/** The chart fields a denial can be fixed in from Billing. Nothing else can be written this way. */
const FIX_COLUMNS: string[] = ['referring_npi', 'referring_physician', 'insurance_member_id', 'prior_auth_number'];

/** Saves the missing detail to the patient's chart and puts the denied claim back in Ready to send. */
export function fixDeniedClaim(db: any, claimId: number, fix: { field?: DenialFixField; value?: string }): any {
  const claim = getClaim(db, claimId);
  if (!['denied', 'rejected'].includes(claim.status)) throw new Error('This claim is not denied.');
  const value = String(fix.value || '').trim();
  if (fix.field && fix.field !== 'visit' && value) {
    if (!FIX_COLUMNS.includes(fix.field)) throw new Error('Unknown detail');
    if (fix.field === 'referring_npi' && !/^\d{10}$/.test(value)) throw new Error('An NPI is 10 digits.');
    db.prepare(`UPDATE clients SET ${fix.field} = ? WHERE id = ?`).run(value, claim.client_id);
  }
  let codes = '';
  try { codes = (JSON.parse(claim.rejection_codes || '[]') as string[]).join(' '); } catch { /* none */ }
  // Sending it again replaces these times, so they are kept here for the claim's history.
  const line = `${claim.submitted_at ? `${claim.submitted_at} sent\n` : ''}${claim.denied_at || ''} denied: ${codes}`.trim();
  db.prepare("UPDATE claims SET status = 'ready', correction_notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .run([claim.correction_notes, line].filter(Boolean).join('\n'), claimId);
  refreshClaim(db, claimId);
  return getClaim(db, claimId);
}

/** Invoices the patient for what they owe after the insurance paid. One line, and no visit is billed twice. */
export function invoicePatientShare(db: any, claimId: number, invoiceNumber: string, today: string): any {
  const claim = getClaim(db, claimId);
  const amount = Number(claim.patient_responsibility) || 0;
  if (claim.status !== 'paid' || amount <= 0) throw new Error('The patient doesn’t owe anything on this claim.');
  if (liveInvoice(db, claim.patient_invoice_id)) throw new Error('The patient has already been invoiced for this claim.');
  const dates = (db.prepare('SELECT DISTINCT service_date AS d FROM claim_lines WHERE claim_id = ? ORDER BY service_date').all(claimId) as any[])
    .map((r) => new Date(`${r.d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
  const description = `Your share after ${claim.payer_name || 'insurance'}: ${dates.length === 1 ? 'visit' : 'visits'} on ${dates.join(', ')}`;
  return db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO invoices (client_id, invoice_number, invoice_date, subtotal, discount_amount, total_amount, status, notes)
      VALUES (?, ?, ?, ?, 0, ?, 'sent', '')
    `).run(claim.client_id, invoiceNumber, today, amount, amount);
    const invoiceId = Number(result.lastInsertRowid);
    db.prepare("INSERT INTO invoice_items (invoice_id, description, cpt_code, service_date, units, unit_price, amount) VALUES (?, ?, '', ?, 1, ?, ?)")
      .run(invoiceId, description, claim.service_date_start, amount, amount);
    db.prepare('UPDATE claims SET patient_invoice_id = ? WHERE id = ?').run(invoiceId, claimId);
    return db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  })();
}
