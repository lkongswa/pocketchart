/** Words, colors and small helpers shared by the Billing dashboard and the three payer tabs. */
import { daysBetween } from '../../../shared/billingOverview';
import type { BillingItem, BillingLane, BillingStage, BillingStep } from '../../../shared/billingOverview';

export const LANES: BillingLane[] = ['ins', 'pp', 'con'];
export const LANE_NAME: Record<BillingLane, string> = { ins: 'Insurance', pp: 'Private Pay', con: 'Contracts' };

/** The five colors a visit's money moves through, from the bottom of a bar to the top. */
export type Family = 'paid' | 'deny' | 'wait' | 'bill' | 'need';
export const FAMILIES: Array<{ key: Family; label: string; stages: BillingStage[] }> = [
  { key: 'paid', label: 'Paid', stages: ['paid'] },
  { key: 'deny', label: 'Denied', stages: ['deny'] },
  { key: 'wait', label: 'Awaiting payment', stages: ['ask', 'link', 'cash', 'wait'] },
  { key: 'bill', label: 'Not billed yet', stages: ['bill', 'send'] },
  { key: 'need', label: 'Needs note or signature', stages: ['note', 'sign'] },
];
export const familyOf = (stage: BillingStage): Family => FAMILIES.find((f) => f.stages.includes(stage))!.key;

/** Each tab's steps in the order the work gets done. */
export const STEPS: Record<BillingLane, Array<[BillingStage, string]>> = {
  ins: [['note', 'Needs note'], ['sign', 'Needs signature'], ['bill', 'Needs claim'], ['send', 'Ready to send'], ['wait', 'Sent'], ['deny', 'Denied'], ['paid', 'Paid']],
  pp: [['note', 'Needs note'], ['sign', 'Needs signature'], ['bill', 'Needs invoice'], ['ask', 'Collect payment'], ['link', 'Stripe link sent'], ['cash', 'Cash or check'], ['paid', 'Paid']],
  con: [['note', 'Needs note'], ['sign', 'Needs signature'], ['bill', 'Needs invoice'], ['send', 'Ready to send'], ['wait', 'Sent'], ['paid', 'Paid']],
};

/** The shaded blocks each tab is stacked in. */
export const BLOCKS: Record<BillingLane, Array<[string, BillingStage[]]>> = {
  ins: [['Documentation', ['note', 'sign', 'bill']], ['Claims', ['send', 'wait', 'deny']], ['Paid', ['paid']]],
  pp: [['Documentation', ['note', 'sign', 'bill']], ['Invoiced', ['ask', 'link', 'cash']], ['Paid', ['paid']]],
  con: [['Documentation', ['note', 'sign', 'bill']], ['Invoiced', ['send', 'wait']], ['Paid', ['paid']]],
};

export const HINT: Record<BillingLane, Partial<Record<BillingStage, string>>> = {
  ins: { bill: 'Notes are done.', wait: 'Waiting on insurance.', deny: 'Fix and resend.' },
  pp: { bill: 'Notes are done.', ask: 'Invoiced. Pick how they’ll pay.', link: 'Marks itself paid.', cash: 'Record it when it arrives.' },
  con: { wait: 'Waiting on the agency.' },
};

/** Every visit on one claim or invoice, shown and acted on as one row. */
export interface BillingRow {
  id: string;
  items: BillingItem[];
  first: BillingItem;
  amount: number;
  visits: number;
}

/** One row per claim or invoice, in the order their first visit appears. */
export function toRows(items: BillingItem[]): BillingRow[] {
  const map = new Map<string, BillingItem[]>();
  for (const i of items) {
    const k = `${i.stage}|${i.group}`;
    const at = map.get(k);
    if (at) at.push(i); else map.set(k, [i]);
  }
  return Array.from(map, ([id, list]) => ({ id, items: list, first: list[0], amount: total(list), visits: visitCount(list) }));
}

export const total = (items: BillingItem[]) => Math.round(items.reduce((t, i) => t + i.amount, 0) * 100) / 100;
export const sessions = (items: BillingItem[]) => items.reduce((t, i) => t + i.sessions, 0);
/** Visits on a claim or invoice, whether or not they are counted as sessions somewhere else. */
export const visitCount = (items: BillingItem[]) => new Set(items.map((i) => i.note_id ?? `${i.appointment_id ?? ''}${i.date}`)).size;

const whole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
/** $95, or $95.50 when there are cents. */
export const money = (n: number) => (Math.abs(n - Math.round(n)) < 0.005 ? whole : exact).format(n || 0);
/** Whole dollars, for the graph. */
export const dollars = (n: number) => whole.format(n || 0);
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const at = (date: string) => new Date(`${date.slice(0, 10)}T12:00:00`);
export const monthName = (month: string) => at(`${month}-01`).toLocaleDateString('en-US', { month: 'long' });
export const monthShort = (month: string) => at(`${month}-01`).toLocaleDateString('en-US', { month: 'short' });
export const monthYear = (month: string) => at(`${month}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
export const shortDay = (date: string) => at(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const weekDay = (date: string) => at(date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

export const age = (item: BillingItem, today: string) => Math.max(0, daysBetween(item.since, today));
export const ago = (days: number) => (days === 0 ? 'today' : `${plural(days, 'day')} ago`);

/** "Today, 3:42 PM", "Dec 16, 3:42 PM", or just the day when the time isn't known. */
export function when(stamp: string, today: string): string {
  const year = (d: Date) => (String(d.getFullYear()) === today.slice(0, 4) ? {} : { year: 'numeric' as const });
  if (/^\d{4}-\d{2}-\d{2}$/.test(stamp)) {
    const d = at(stamp);
    return stamp === today ? 'today' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...year(d) });
  }
  // Times without a zone come from the database, which keeps them in UTC.
  const d = new Date(/Z|[+-]\d{2}:?\d{2}$/.test(stamp) ? stamp : `${stamp.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString('en-CA') === today ? `today, ${time}` : `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...year(d) })}, ${time}`;
}

/** The last thing that happened to a row: its claim or invoice, else the signature on its newest note. */
export function lastStep(row: BillingRow): BillingStep | null {
  const steps = row.first.steps || [];
  if (steps.length > 0) return steps[steps.length - 1];
  const signed = row.items.map((i) => i.signedAt || '').sort().pop();
  return signed && row.first.stage === 'bill' ? { at: signed, what: row.visits > 1 ? 'Last note signed' : 'Note signed' } : null;
}

/** "needs note, needs signature and needs claim", for the "Showing…" line. */
export function listWords(words: string[]): string {
  const w = words.map((x, i) => (i === 0 ? x : x.charAt(0).toLowerCase() + x.slice(1)));
  return w.length < 2 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`;
}

/** Electron puts its own words in front of what went wrong. */
export function errorText(err: unknown, fallback = 'Something went wrong.'): string {
  const msg = String((err as any)?.message || '').replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(\w*Error):\s*/, '');
  return msg || fallback;
}
