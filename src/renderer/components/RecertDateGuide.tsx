import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle, X } from 'lucide-react';
import { addDays } from '../../shared/recert';
import { buildCertTimeline, formatSpan, type CertEval, type CertSpan } from '../../shared/certPeriods';

/** What a recert's date does to cert coverage. Null until the chart's data has loaded. */
export interface RecertDateInfo {
  evalDate: string;
  /** The cert period this recert follows. */
  prev: CertSpan | null;
  /** The period this recert would start (null when a later-dated one already covers it all). */
  mine: CertSpan | null;
  /** Days right before this recert with no cert on file. */
  gap: CertSpan | null;
  /** An eval / recert already dated after this one. */
  later: CertSpan | null;
  /** Dated on or before this day, no gap is left. */
  noGapBy: string;
  /** The last visit before the earlier cert ran out — the likely reassessment day. */
  suggest: string | null;
  /** Visit dates around the end of the earlier cert. */
  picks: string[];
}

const todayIso = () => {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};
const shortDay = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const gapSentence = (gap: CertSpan) =>
  `${formatSpan(gap.start, gap.end)} would have no cert on file${gap.visits.length > 0 ? ` (${plural(gap.visits.length, 'visit')})` : ' (no visits)'}.`;

/**
 * Loads the chart's signed evals and visits, and works out what the recert's date does:
 * the period it starts, any days left with no cert on file, and the visit to date it for.
 * Pass a null clientId to switch it off (initial evals, signed documents).
 */
export function useRecertDateInfo(
  clientId: number | null,
  evalDate: string,
  frequencyDuration: string | undefined,
  recertDays: number,
  /** Leave this eval out of the timeline: the signed one whose date is being corrected. */
  excludeEvalId?: number,
): RecertDateInfo | null {
  const [evals, setEvals] = useState<CertEval[]>([]);
  const [current, setCurrent] = useState<{ last_recert_date?: string | null; next_recert_due?: string | null } | null>(null);
  const [visitDates, setVisitDates] = useState<string[]>([]);

  useEffect(() => {
    if (clientId == null) return;
    let cancelled = false;
    const today = todayIso();
    Promise.all([
      window.api.evaluations.listByClient(clientId),
      window.api.compliance.getByClient(clientId).catch(() => null),
      window.api.appointments.list({ clientId }).catch(() => []),
      window.api.notes.listByClient(clientId).catch(() => []),
    ]).then(([evalList, comp, appts, notes]) => {
      if (cancelled) return;
      setEvals((evalList || []) as unknown as CertEval[]);
      setCurrent(comp as any);
      setVisitDates([
        ...((notes || []) as any[]).map((n) => n.date_of_service),
        ...((appts || []) as any[]).filter((a) => a.status !== 'cancelled' && a.status !== 'tentative' && a.scheduled_date <= today).map((a) => a.scheduled_date),
      ].filter(Boolean).map((d: string) => d.slice(0, 10)));
    }).catch(() => { /* this is a help, never a blocker */ });
    return () => { cancelled = true; };
  }, [clientId]);

  return useMemo(() => {
    if (clientId == null || !/^2\d{3}-\d{2}-\d{2}$/.test(evalDate || '')) return null;
    const today = todayIso();
    const visits = Array.from(new Set(visitDates)).sort();
    const others = excludeEvalId == null ? evals : evals.filter((e) => e.id !== excludeEvalId);
    // The cert periods already on the chart, and the one this recert follows.
    const base = buildCertTimeline(others, recertDays, current, visitDates, today).filter((s) => s.kind === 'period');
    if (base.length === 0) return null;
    const prev = [...base].reverse().find((p) => p.start < evalDate) ?? null;
    // The same timeline with this recert signed on the chosen date.
    const draft: CertEval = { id: Number.MAX_SAFE_INTEGER, eval_date: evalDate, eval_type: 'reassessment', signed_at: 'draft',
      content: JSON.stringify({ frequency_duration: frequencyDuration || '' }) };
    const newest = base[base.length - 1];
    const withDraft = buildCertTimeline([...others, draft], recertDays, evalDate >= newest.start ? null : current, visitDates, today);
    const at = withDraft.findIndex((s) => s.kind === 'period' && s.evalId === draft.id);
    const mine = at >= 0 ? withDraft[at] : null;
    const gap = at > 0 && withDraft[at - 1].kind === 'gap' ? withDraft[at - 1] : null;
    const later = base.find((p) => p.start > evalDate) ?? null;
    const noGapBy = prev ? addDays(prev.end, 1) : evalDate;
    const suggest = prev ? [...visits].reverse().find((v) => v <= noGapBy && v > prev.start) ?? null : null;
    // Visits from two weeks before that cert ended, up to today.
    const picks = prev ? visits.filter((v) => v >= addDays(prev.end, -14) && v > prev.start && v <= today).slice(0, 8) : [];
    return { evalDate, prev, mine, gap, later, noGapBy, suggest, picks };
  }, [clientId, evals, current, visitDates, evalDate, frequencyDuration, recertDays, excludeEvalId]);
}

function DateChips({ info, onPickDate, skip }: { info: RecertDateInfo; onPickDate: (d: string) => void; skip?: string | null }) {
  const chips = info.picks.filter((d) => d !== skip);
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {chips.map((d) => (
        <button
          key={d}
          type="button"
          className={`rounded-md border px-2 py-0.5 text-xs font-semibold transition-colors ${
            d === info.evalDate
              ? 'bg-slate-800 border-slate-800 text-white'
              : d <= info.noGapBy
                ? 'bg-white border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                : 'bg-white border-[var(--color-border)] text-[var(--color-text)] hover:bg-gray-100'
          }`}
          title={d <= info.noGapBy ? 'No gap with this date' : 'Leaves a shorter gap'}
          onClick={() => onPickDate(d)}
        >
          {shortDay(d)}
        </button>
      ))}
    </div>
  );
}

/**
 * Sits under the date on a recert: the cert before it, what the chosen date covers,
 * and — when it leaves a gap — the visit to date it for instead.
 */
export default function RecertDateGuide({ info, onPickDate }: { info: RecertDateInfo | null; onPickDate: (date: string) => void }) {
  if (!info) return null;
  const { prev, mine, gap, later, suggest } = info;
  const laterDay = later ? new Date(later.start + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';

  return (
    <div className="mt-3 rounded-lg border border-[var(--color-border)] bg-gray-50/60 px-3 py-2.5 text-xs space-y-1.5 max-w-xl" data-recert-date-guide>
      {prev && (
        <div className="text-[var(--color-text-secondary)]">
          Cert before this: <span className="font-semibold text-[var(--color-text)]">{formatSpan(prev.start, prev.end)}</span>
        </div>
      )}
      {mine ? (
        <div className="text-[var(--color-text-secondary)]">
          This recert: <span className="font-semibold text-[var(--color-text)]">{formatSpan(mine.start, mine.end)}</span>
          {later && <span> · then the one dated {laterDay} takes over</span>}
        </div>
      ) : later && (
        <div className="flex items-start gap-1.5 text-amber-700">
          <AlertTriangle size={13} className="shrink-0 mt-px" />
          <span>Another eval or recert is already dated {laterDay}, so this one would not cover any days.</span>
        </div>
      )}
      {gap ? (
        <div className="flex items-start gap-1.5 text-red-700 font-medium" data-recert-gap>
          <AlertTriangle size={13} className="shrink-0 mt-px" />
          <span>{gapSentence(gap)}</span>
        </div>
      ) : mine && prev && (
        <div className="flex items-center gap-1.5 text-emerald-700 font-medium" data-recert-no-gap>
          <CheckCircle size={13} className="shrink-0" /> No gap before this recert.
        </div>
      )}
      {gap && (suggest || info.picks.length > 0) && (
        <div className="pt-1 space-y-1.5">
          {suggest && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[var(--color-text)]">Your last visit before that cert ended was <strong>{shortDay(suggest)}</strong>.</span>
              <button type="button" className="btn-primary btn-sm" onClick={() => onPickDate(suggest)}>
                Date it {shortDay(suggest)}
              </button>
            </div>
          )}
          <div className="text-[var(--color-text-secondary)]">
            {suggest ? 'Or another visit:' : 'Date the recert the day you did the reassessment:'}
          </div>
          <DateChips info={info} onPickDate={onPickDate} skip={suggest} />
          <div className="text-[var(--color-text-tertiary)]">Green dates leave no gap. Goal due dates move with the recert date.</div>
        </div>
      )}
    </div>
  );
}

/**
 * Asked when "Sign" is clicked on a recert whose date leaves a gap in certification:
 * offer the last visit before the cert ended, or sign with the date as it is.
 */
export function RecertGapPrompt({ info, onPickDate, onKeep, onClose }: {
  info: RecertDateInfo;
  onPickDate: (date: string) => void;
  onKeep: () => void;
  onClose: () => void;
}) {
  const { gap, suggest } = info;
  if (!gap) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" data-recert-gap-prompt>
      <div className="bg-[var(--color-surface)] rounded-xl shadow-xl max-w-lg w-full mx-4 overflow-hidden">
        <div className="flex items-center justify-between px-6 pt-5 pb-2">
          <h2 className="text-lg font-semibold text-[var(--color-text)]">This date leaves a gap in certification</h2>
          <button onClick={onClose} className="p-1 rounded hover:bg-gray-100 text-[var(--color-text-secondary)]" title="Go back">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="px-6 py-3 space-y-3 text-sm">
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50/60 px-3 py-2.5 text-red-700 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{gapSentence(gap)}</span>
          </div>
          {suggest ? (
            <p className="text-[var(--color-text)]">
              Your last visit before the cert ended was <strong>{shortDay(suggest)}</strong>. Date this recert for that visit?
            </p>
          ) : (
            <p className="text-[var(--color-text)]">If you did the reassessment at an earlier visit, date the recert for that visit.</p>
          )}
          {info.picks.filter((d) => d !== suggest).length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs text-[var(--color-text-secondary)]">{suggest ? 'Or another visit:' : 'Visits around then:'}</div>
              <DateChips info={info} onPickDate={onPickDate} skip={suggest} />
            </div>
          )}
          <p className="text-xs text-[var(--color-text-secondary)]">Goal due dates move with the recert date.</p>
        </div>
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-[var(--color-border)]">
          <button onClick={onKeep} className="btn-secondary">Keep {shortDay(info.evalDate)}</button>
          {suggest && (
            <button onClick={() => onPickDate(suggest)} className="btn-primary">Date it {shortDay(suggest)}</button>
          )}
        </div>
      </div>
    </div>
  );
}
