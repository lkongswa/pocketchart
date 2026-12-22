import type { CalendarSyncStatus, CalendarSyncSummary } from '../../shared/types';

/** "Google Calendar" when the connected address is Google's, else plain "your calendar". */
export function calendarLabel(status: Pick<CalendarSyncStatus, 'urlMasked'> | null | undefined): string {
  return /google\.com/i.test(status?.urlMasked || '') ? 'Google Calendar' : 'your calendar';
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One short line saying what a calendar check changed, for a toast. */
export function syncResultLine(summary: CalendarSyncSummary | null | undefined): string {
  if (!summary) return 'nothing new';
  const parts: string[] = [];
  const visits = (summary.autoVisits || 0) + (summary.linkedExisting || 0);
  if (visits) parts.push(plural(visits, 'visit added', 'visits added'));
  if (summary.newPending) parts.push(`${summary.newPending} to look at`);
  if (summary.updated) parts.push(`${summary.updated} changed`);
  if (summary.cancelled) parts.push(`${summary.cancelled} cancelled`);
  return parts.length ? parts.join(', ') : 'nothing new';
}

/** The toast for a "check now" result: { msg, kind }. */
export function syncToast(
  r: (CalendarSyncStatus & { result?: { ok?: boolean; error?: string; busy?: boolean; summary?: CalendarSyncSummary } }) | null,
): { msg: string; kind: 'success' | 'error' } {
  const label = calendarLabel(r);
  if (!r || !r.connected) return { msg: 'No calendar is connected. Connect one in Settings → Calendar Import.', kind: 'error' };
  if (r.result?.busy) return { msg: `Already checking ${label}…`, kind: 'success' };
  if (r.result?.ok === false) return { msg: r.result.error || `${label[0].toUpperCase()}${label.slice(1)} couldn't be read.`, kind: 'error' };
  const name = label === 'your calendar' ? 'Calendar' : label;
  return { msg: `${name} checked: ${syncResultLine(r.result?.summary)}.`, kind: 'success' };
}
