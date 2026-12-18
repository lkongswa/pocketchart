/**
 * Certification periods as a plain timeline: every signed eval / recert starts a period
 * (its date through its recert due date), and any days between two periods — or after the
 * last one — are a gap with no cert on file. Used by the client chart and the recert form.
 */
import { addDays, computeRecertDue, evalStartsCertPeriod } from './recert';

export interface CertEval {
  id: number;
  eval_date: string;
  eval_type?: string | null;
  signed_at?: string | null;
  content?: string | null;
}

export interface CertSpan {
  kind: 'period' | 'gap';
  /** First and last day, both included (YYYY-MM-DD). */
  start: string;
  end: string;
  /** Periods only: the eval that started it. */
  evalId?: number;
  isRecert?: boolean;
  /** Gaps only: runs up to today because no recert has been signed yet. */
  open?: boolean;
  /** Dates of visits that fall inside this span. */
  visits: string[];
}

const day = (iso: string) => iso.slice(0, 10);

/**
 * @param evals        every evaluation on the chart (unsigned and discharge evals are ignored)
 * @param thresholdDays the client's recert day threshold (90 when unset)
 * @param current      the live period from compliance tracking — its due date wins for the
 *                     newest period, because the clinician can change it by hand
 * @param visitDates   dates of visits (notes / kept appointments), any order, repeats allowed
 * @param today        YYYY-MM-DD
 */
export function buildCertTimeline(
  evals: CertEval[],
  thresholdDays: number | null | undefined,
  current: { last_recert_date?: string | null; next_recert_due?: string | null } | null | undefined,
  visitDates: string[],
  today: string,
): CertSpan[] {
  const starts = evals
    .filter((e) => e.signed_at && e.eval_date && evalStartsCertPeriod(e.eval_type))
    .map((e) => ({ ...e, eval_date: day(e.eval_date) }))
    .sort((a, b) => a.eval_date.localeCompare(b.eval_date) || a.id - b.id);
  if (starts.length === 0) return [];

  const visits = Array.from(new Set(visitDates.filter(Boolean).map(day))).sort();
  const visitsIn = (from: string, to: string) => visits.filter((v) => v >= from && v <= to);

  const spans: CertSpan[] = [];
  starts.forEach((ev, i) => {
    const next = starts[i + 1];
    const isLast = !next;
    let end = computeRecertDue(ev.eval_date, ev.content, thresholdDays);
    if (isLast && current?.next_recert_due && current.last_recert_date && day(current.last_recert_date) === ev.eval_date) {
      end = day(current.next_recert_due);
    }
    // A recert signed before the old period ran out takes over from its own date.
    if (next && next.eval_date <= end) end = addDays(next.eval_date, -1);
    if (end >= ev.eval_date) {
      spans.push({ kind: 'period', start: ev.eval_date, end, evalId: ev.id, isRecert: ev.eval_type === 'reassessment', visits: visitsIn(ev.eval_date, end) });
    }
    const gapStart = addDays(end, 1);
    if (next) {
      const gapEnd = addDays(next.eval_date, -1);
      if (gapEnd >= gapStart) spans.push({ kind: 'gap', start: gapStart, end: gapEnd, visits: visitsIn(gapStart, gapEnd) });
    } else if (today >= gapStart) {
      spans.push({ kind: 'gap', start: gapStart, end: today, open: true, visits: visitsIn(gapStart, today) });
    }
  });
  return spans;
}

/** "Aug 7 – Nov 5, 2026" (the year is shown once when both ends share it). */
export function formatSpan(start: string, end: string): string {
  const d = (iso: string) => new Date(iso.slice(0, 10) + 'T00:00:00');
  const md = (iso: string) => d(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const mdy = (iso: string) => d(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  if (start === end) return mdy(start);
  return start.slice(0, 4) === end.slice(0, 4) ? `${md(start)} – ${mdy(end)}` : `${mdy(start)} – ${mdy(end)}`;
}

/**
 * How to name the referring doctor in a sentence: "Marsh" → "Dr. Marsh",
 * "Jane Marsh, MD" → "Dr. Jane Marsh". A name that already says "Dr.", carries other
 * credentials (NP, PA…) or is a clinic is left as typed.
 */
export function doctorName(raw: string | null | undefined): string {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!name) return '';
  if (/^(dr\.?|doctor)\s+/i.test(name)) return name.replace(/^(dr\.?|doctor)\s+/i, 'Dr. ');
  const md = name.match(/^(.*?),?\s+(?:M\.?D\.?|D\.?O\.?)$/);
  if (md && md[1].trim()) return `Dr. ${md[1].trim()}`;
  if (name.includes(',') || /\b(NP|PA|PA-C|APRN|FNP|ARNP|DNP|CNP|RN|PhD|DPM|DDS|DMD|OD|DC)\b/.test(name)) return name;
  if (isPlaceName(name)) return name;
  return `Dr. ${name}`;
}

const isPlaceName = (name: string) =>
  /\b(clinic|center|centre|medical|health|hospital|associates|group|practice|office|care|physicians)\b/i.test(name);

/** Where a faxed document is waiting: "Dr. Marsh’s office", "the office of Kim Lee, NP", "Lakeside Clinic". */
export function doctorOffice(raw: string | null | undefined): string {
  const name = doctorName(raw);
  if (!name) return 'the doctor’s office';
  if (name.startsWith('Dr. ')) return `${name}’s office`;
  return isPlaceName(name) ? name : `the office of ${name}`;
}
