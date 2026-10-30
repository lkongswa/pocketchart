/**
 * Recertification due-date rules, shared by the main process (eval signing +
 * backfill migration) and the renderer (Documentation Queue).
 *
 * A plan of care is certified for its recommended duration, capped at the
 * client's recert day threshold (90 days under the Medicare preset). When the
 * eval doesn't state a duration, the threshold alone applies.
 */

export const DEFAULT_RECERT_DAYS = 90;

/** How far ahead an upcoming recert starts showing up in the Documentation Queue. */
export const RECERT_UPCOMING_WINDOW_DAYS = 14;

/** Eval types that start a new certification period. Discharge evals don't. */
export function evalStartsCertPeriod(evalType: string | null | undefined): boolean {
  return !evalType || evalType === 'initial' || evalType === 'reassessment';
}

/**
 * Plan-of-care duration in days from the eval's `frequency_duration` text
 * (e.g. "2x/week for 12 weeks", "3x/week x 2 months"). Null when none is stated.
 */
export function planOfCareDays(contentJson: string | null | undefined): number | null {
  let text = '';
  try {
    text = String(JSON.parse(contentJson || '{}')?.frequency_duration || '');
  } catch {
    return null;
  }
  const weeks = text.match(/(\d+)\s*(?:weeks?|wks?)\b/i);
  if (weeks) return parseInt(weeks[1], 10) * 7;
  const months = text.match(/(\d+)\s*(?:months?|mos?)\b/i);
  if (months) return parseInt(months[1], 10) * 30;
  return null;
}

/** Adds days to a YYYY-MM-DD date without timezone drift. */
export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** Next recert due date (YYYY-MM-DD) for a cert period starting at `evalDate`. */
export function computeRecertDue(
  evalDate: string,
  contentJson: string | null | undefined,
  thresholdDays: number | null | undefined,
): string {
  const cap = thresholdDays && thresholdDays > 0 ? thresholdDays : DEFAULT_RECERT_DAYS;
  const poc = planOfCareDays(contentJson);
  return addDays(evalDate, poc && poc > 0 ? Math.min(poc, cap) : cap);
}
