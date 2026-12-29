/** Types and small rules shared by the Billing screens and the main-process query behind them. */

export type BillingLane = 'ins' | 'pp' | 'con';

/**
 * Where a visit's money is right now. The order is the order the work gets done in.
 * note, sign: paperwork · bill: needs a claim or invoice · send: made, not sent yet
 * ask, link, cash: invoiced, by how they will pay · wait: sent, waiting · deny · paid
 */
export type BillingStage = 'note' | 'sign' | 'bill' | 'send' | 'ask' | 'link' | 'cash' | 'wait' | 'deny' | 'paid';

export type ClaimMethod = 'edi' | 'paper';

/** Something that happened to a claim or invoice, and when: a day, or a day and time. */
export interface BillingStep { at: string; what: string }

/** One visit (or one visit's share of an invoice), in exactly one stage. */
export interface BillingItem {
  key: string;
  /** Rows with the same group go on the same claim or invoice and show as one. */
  group: string;
  lane: BillingLane;
  stage: BillingStage;
  who: string;             // the patient ('' for an agency invoice with no patient on the line)
  org: string;             // the insurance, or the agency
  date: string;            // day of the visit, YYYY-MM-DD
  month: string;           // YYYY-MM, what the graph groups by
  since: string;           // the day the age counts from (visit, sent, or invoiced)
  amount: number;
  sessions: number;        // 0 for money that belongs to a visit counted somewhere else
  client_id: number | null;
  entity_id: number | null;
  appointment_id: number | null;
  note_id: number | null;
  eval_id: number | null;
  invoice_id: number | null;
  claim_id: number | null;
  invoice_number?: string;
  claim_number?: string;
  /** The visit is already on an invoice, so its money is counted there. Only the paperwork is left. */
  alreadyBilled?: boolean;
  /** 'Share after Medicare': what the patient owes once the insurance has paid. */
  share?: string;
  /** A visit at a W-2 job: never invoiced. Its amount is the expected pay, counted as paid once the paperwork is done. */
  w2?: boolean;
  /** Small extra words: 'Evaluation', 'No-show fee', 'Part paid', 'W-2'. */
  label?: string;
  method?: ClaimMethod;
  /** Sent, Processing, Pending. */
  claimStatus?: string;
  codes?: string;
  /** Why the clearinghouse sent it back, in its words. */
  reason?: string;
  paidBy?: string;
  paidOn?: string;
  /** A Stripe page exists for this invoice, whether or not the link has been sent. */
  hasStripeLink?: boolean;
  /** Visits put on a claim form before claims were tracked: made into a claim on first use. */
  untracked?: boolean;
  /** When the visit's note was signed. */
  signedAt?: string;
  /** When a claim form was made before the note was signed. It doesn't count, so the visit needs a claim. */
  earlyForm?: string;
  /** What has happened to its claim or invoice, first to last. */
  steps?: BillingStep[];
}

export interface BillingEntityInfo {
  id: number;
  name: string;
  billing_cycle: string;
  billing_day: number;
  is_w2: boolean;
}

export interface BillingOverview {
  today: string;
  items: BillingItem[];
  entities: BillingEntityInfo[];
  /** The way claims went to each insurance last time, by lower-cased name. */
  lastMethod: Record<string, ClaimMethod>;
  clearinghouseConnected: boolean;
  /** Connected to a practice account: claims sent there never reach an insurance. */
  clearinghouseTest: boolean;
}

export interface ClaimAnswer {
  status: 'ready' | 'sent' | 'processing' | 'pending' | 'paid' | 'denied';
  paidAmount?: number;
  patientAmount?: number;
  codes?: string;
}

export const monthKey = (date: string): string => String(date || '').slice(0, 7);

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

/** Days from one YYYY-MM-DD to another (0 when either is missing). */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${String(from).slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${String(to).slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86400000) : 0;
}

/**
 * When a month of contract visits should be invoiced, from the agency's billing cycle.
 * Monthly: the billing day of the month after. Weekly or every two weeks: the first billing
 * weekday after the last visit. Null when the agency's cycle is custom.
 */
export function contractInvoiceDue(entity: { billing_cycle?: string | null; billing_day?: number | null }, lastVisit: string): string | null {
  const cycle = entity.billing_cycle || 'monthly';
  const day = Number(entity.billing_day ?? 1);
  if (cycle === 'monthly') {
    const next = addMonths(monthKey(lastVisit), 1);
    const [y, m] = next.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${next}-${String(Math.min(Math.max(1, day || 1), last)).padStart(2, '0')}`;
  }
  if (cycle === 'weekly' || cycle === 'biweekly') {
    const d = new Date(`${lastVisit}T00:00:00Z`);
    const ahead = (((day % 7) - d.getUTCDay() + 7) % 7) || 7;
    d.setUTCDate(d.getUTCDate() + ahead + (cycle === 'biweekly' ? 7 : 0));
    return d.toISOString().slice(0, 10);
  }
  return null;
}

// ── Payment reports ──

/** One claim a check of the clearinghouse changed, for the "what came back" window. */
export interface ReportedClaimLine { who: string; claimNumber: string; headline: string; paid: number; patientOwes: number }

export interface ClaimCheckResult {
  accepted: number;
  rejected: number;
  /** Payment reports that arrived. */
  reports: number;
  paid: ReportedClaimLine[];
  denied: ReportedClaimLine[];
  /** Reported on, but left as they were. */
  left: ReportedClaimLine[];
  /** Claims on the reports that PocketChart didn't make. */
  others: number;
  /** Why the payment reports could not be read this time (the status check still counted). */
  reportProblem: string;
}

export interface PaymentReportRow { id: number; payer: string; check_number: string; pay_date: string; total: number; received_at: string }

export interface PaymentReportView {
  id: number; payer: string; checkNumber: string; payDate: string; total: number; receivedAt: string;
  payments: Array<{
    payer: string; checkNumber: string; payDate: string; method: string; total: number;
    claims: Array<{ claim: import('./paymentReport').RemitClaim; reading: import('./paymentReport').ClaimReading; /** Why the report may not be about this claim ('' when it agrees). */ mismatch: string; claimId: number | null; clientId: number | null; who: string }>;
  }>;
}
