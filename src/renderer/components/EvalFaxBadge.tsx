import React from 'react';
import { Send, CheckCheck, XCircle, Loader2 } from 'lucide-react';

/** Fax fields joined onto an eval by `evaluations:listAll`. */
export interface EvalFaxInfo {
  /** Latest outbound fax for this eval (null = never faxed). */
  fax_status?: string | null;
  fax_sent_at?: string | null;
  /** >0 when an inbound fax (signed copy) was linked back to the outbound send. */
  fax_received_back?: number;
  /** Number of non-failed outbound sends, and their dates (YYYY-MM-DD, newest first, comma-joined). */
  fax_count?: number;
  fax_sent_dates?: string | null;
}

/** Short date for a fax_log sent_at ("2026-09-24 14:03:00" or "2026-09-24" → "Sep 24"). */
function formatFaxDate(raw?: string | null): string {
  if (!raw) return '';
  const iso = raw.length === 10 ? `${raw}T12:00:00` : raw.replace(' ', 'T');
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** All send dates for the eval, newest first, e.g. ["Sep 2", "Aug 14"]. */
function faxDateList(item: EvalFaxInfo): string[] {
  const raw = (item.fax_sent_dates || '').split(',').map(s => s.trim()).filter(Boolean);
  const out = raw.map(formatFaxDate).filter(Boolean);
  if (out.length === 0 && item.fax_sent_at) {
    const one = formatFaxDate(item.fax_sent_at);
    if (one) out.push(one);
  }
  return out;
}

/** Fax column badge: Received (signed copy back) › Failed › Sending › Faxed › not faxed. */
export default function EvalFaxBadge({ item }: { item: EvalFaxInfo }) {
  const base = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap';
  if ((item.fax_received_back ?? 0) > 0) {
    return (
      <span className={`${base} bg-emerald-100 text-emerald-700`} title="Signed copy received back">
        <CheckCheck size={12} /> Received
      </span>
    );
  }
  const status = item.fax_status;
  if (!status) {
    return <span className="text-xs text-[var(--color-text-secondary)]/60">Not faxed</span>;
  }
  if (status === 'failed') {
    return (
      <span className={`${base} bg-red-100 text-red-700`} title="Last fax attempt failed">
        <XCircle size={12} /> Failed
      </span>
    );
  }
  if (status === 'queued' || status === 'sending') {
    return (
      <span className={`${base} bg-amber-100 text-amber-700`} title="Fax in progress">
        <Loader2 size={12} className="animate-spin" /> Sending
      </span>
    );
  }
  const dates = faxDateList(item);
  const count = item.fax_count || dates.length || 1;
  const title = dates.length > 1
    ? `Faxed ${count} times (${dates.join(', ')}) · awaiting signed copy`
    : `Faxed${dates[0] ? ' ' + dates[0] : ''} · awaiting signed copy`;
  return (
    <span className="inline-flex flex-col items-start gap-0.5 min-w-0" title={title}>
      <span className={`${base} bg-sky-100 text-sky-700`}>
        <Send size={12} /> Faxed{count > 1 ? ` ×${count}` : dates[0] ? ` ${dates[0]}` : ''}
      </span>
      {count > 1 && dates.length > 0 && (
        <span className="text-[10px] leading-tight text-[var(--color-text-secondary)] pl-1">
          {dates.join(' · ')}
        </span>
      )}
    </span>
  );
}

