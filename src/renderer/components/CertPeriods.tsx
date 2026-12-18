import React, { useState } from 'react';
import { ChevronRight, Clock, Download, FileText, Mail, Plus, Send, Shield, Trash2 } from 'lucide-react';
import { formatSpan, type CertSpan } from '../../shared/certPeriods';
import CertSteps, { type CertStep } from './CertSteps';

/** The fields of an evaluation this list needs. */
export interface CertListEval {
  id: number;
  eval_date: string;
  eval_type?: string | null;
  signed_at?: string | null;
}

interface CertPeriodsProps<E extends CertListEval> {
  /** Oldest first, as buildCertTimeline returns them. */
  spans: CertSpan[];
  /** Every evaluation on the chart: drafts and signed. */
  evaluations: E[];
  today: string;
  /** Doctor-signature note for a signed eval's period, e.g. "Doctor signed" — null when unknown. */
  statusFor?: (span: CertSpan) => { label: string; tone: 'green' | 'sky' | 'amber' } | null;
  /** Start → Sign → Fax → Doctor signs for one signed eval / recert, shown when its row is opened. */
  stepsFor?: (ev: E, span?: CertSpan) => CertStep[];
  onOpenEval: (ev: E) => void;
  /** Start (or finish) the recert that covers this gap. */
  onFillGap: (gap: CertSpan) => void;
  /** A recert draft already exists, so a gap opens it instead of starting another. */
  hasRecertDraft?: boolean;
  /** The signed eval already shown in the current-cert card above: left out here, and the list is titled "Past cert periods". */
  hideEvalId?: number | null;
  onStartRecert: () => void;
  onNewEval: () => void;
  onFax: (ev: E) => void;
  onEmail: (ev: E) => void;
  onPdf?: (ev: E) => void;
  onDeleteDraft: (ev: E) => void;
  /** The draft whose delete button is waiting for its second click. */
  deletingEvalId?: number | null;
  onContextMenu?: (e: React.MouseEvent, ev: E) => void;
}

const TONE = { green: 'text-emerald-700', sky: 'text-sky-700', amber: 'text-amber-700' };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const day = (iso: string) => iso.slice(0, 10);
const shortDate = (iso: string) =>
  new Date(day(iso) + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

type Row<E> =
  | { key: string; date: string; rank: number; kind: 'gap'; span: CertSpan }
  | { key: string; date: string; rank: number; kind: 'eval'; ev: E; span?: CertSpan };

/**
 * Evaluations and the cert periods they start, as one list on the client chart (newest first).
 * A signed eval / recert shows the dates it covers and opens in place to its own steps and
 * actions; a stretch with no cert on file is a dashed row that starts the recert for it; a draft
 * is a dashed row that opens to finish. Everything on a row sits next to its dates.
 */
export default function CertPeriods<E extends CertListEval>({
  spans, evaluations, today, statusFor, stepsFor, onOpenEval, onFillGap, hasRecertDraft, hideEvalId, onStartRecert, onNewEval,
  onFax, onEmail, onPdf, onDeleteDraft, deletingEvalId, onContextMenu,
}: CertPeriodsProps<E>) {
  const [showAll, setShowAll] = useState(false);
  /** The signed row that is open, showing its steps and actions. */
  const [openId, setOpenId] = useState<number | null>(null);

  const periodByEval = new Map<number, CertSpan>();
  spans.forEach((s) => { if (s.kind === 'period' && s.evalId != null) periodByEval.set(s.evalId, s); });

  const rows: Row<E>[] = [
    ...spans.filter((s) => s.kind === 'gap').map((s): Row<E> => ({ key: `gap-${s.start}`, date: s.start, rank: 1, kind: 'gap', span: s })),
    ...evaluations.filter((ev) => ev.id !== hideEvalId).map((ev): Row<E> => ({ key: `eval-${ev.id}`, date: day(ev.eval_date || ''), rank: ev.signed_at ? 2 : 0, kind: 'eval', ev, span: periodByEval.get(ev.id) })),
  ].sort((a, b) => b.date.localeCompare(a.date) || a.rank - b.rank);
  if (rows.length === 0 && hideEvalId == null) return null;
  const LIMIT = 4;
  const shown = showAll ? rows : rows.slice(0, LIMIT);
  const typeWord = (ev: E) => (ev.eval_type === 'reassessment' ? 'Recert' : ev.eval_type === 'discharge' ? 'Discharge' : 'Eval');

  return (
    <div data-cert-periods>
      <div className="flex items-center justify-between mb-1.5 min-h-[26px]">
        <div className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)] flex items-center gap-1.5">
          <Shield size={13} className="text-teal-500" /> {hideEvalId != null ? 'Past cert periods' : 'Cert periods'}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className="btn-ghost btn-sm gap-1 text-xs" onClick={onStartRecert} title="Start a recert (reassessment)">
            <Plus size={12} /> Recert
          </button>
          <button type="button" className="btn-ghost btn-sm gap-1 text-xs" onClick={onNewEval} title="Start a new evaluation">
            <Plus size={12} /> Eval
          </button>
        </div>
      </div>

      {rows.length === 0 && (
        <p className="text-xs text-[var(--color-text-secondary)]" data-cert-none>None before the current cert.</p>
      )}
      <div className="space-y-1.5">
        {shown.map((row) => {
          // ── No cert on file: a dashed row that starts the recert for it ──
          if (row.kind === 'gap') {
            const g = row.span;
            return (
              <button
                key={row.key}
                type="button"
                data-cert-gap
                className="w-full flex items-center gap-2 rounded-lg border-[1.5px] border-dashed border-red-300 bg-red-50/40 px-3 py-2 text-left text-xs text-red-700 hover:bg-red-50 hover:border-red-400 transition-colors"
                title={hasRecertDraft ? 'Open the recert draft' : 'Start the recert for these dates'}
                onClick={() => onFillGap(g)}
              >
                <Plus size={13} strokeWidth={2.6} className="shrink-0" />
                <span className="font-semibold text-[13px] whitespace-nowrap">
                  {g.open ? `${formatSpan(g.start, g.start).replace(/, \d{4}$/, '')} – today` : formatSpan(g.start, g.end)}
                </span>
                <span className="whitespace-nowrap">No cert · {g.visits.length === 0 ? 'no visits' : plural(g.visits.length, 'visit')}</span>
                <span className="ml-1 rounded-md bg-red-600 text-white font-semibold px-2 py-0.5 whitespace-nowrap">{hasRecertDraft ? 'Finish recert' : 'Add recert'}</span>
              </button>
            );
          }

          const { ev, span } = row;
          const open = () => onOpenEval(ev);
          const rowProps = {
            role: 'button' as const,
            tabIndex: 0,
            onClick: open,
            onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } },
            onContextMenu: onContextMenu ? (e: React.MouseEvent) => { e.preventDefault(); onContextMenu(e, ev); } : undefined,
          };

          // ── A draft: dashed, opens to finish ──
          if (!ev.signed_at) {
            return (
              <div
                key={row.key}
                {...rowProps}
                data-cert-draft
                className="flex items-center gap-2 rounded-lg border-[1.5px] border-dashed border-amber-400 bg-amber-50/40 px-3 py-2 text-xs text-amber-800 cursor-pointer hover:bg-amber-50 transition-colors"
                title="Open this draft"
              >
                <Clock size={13} className="shrink-0" />
                <span className="font-semibold text-[13px] whitespace-nowrap">{typeWord(ev)} draft</span>
                <span className="whitespace-nowrap">{ev.eval_date ? shortDate(ev.eval_date) : ''}</span>
                <span className="ml-1 rounded-md bg-amber-500 text-white font-semibold px-2 py-0.5 whitespace-nowrap">Finish</span>
                <button
                  type="button"
                  className={`ml-2 inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ${deletingEvalId === ev.id ? 'bg-red-600 text-white' : 'text-red-600 hover:bg-red-50'}`}
                  title={deletingEvalId === ev.id ? 'Click again to delete this draft' : 'Delete this draft'}
                  onClick={(e) => { e.stopPropagation(); onDeleteDraft(ev); }}
                >
                  <Trash2 size={13} /> {deletingEvalId === ev.id ? 'Click again to delete' : 'Delete'}
                </button>
              </div>
            );
          }

          // ── A signed eval / recert and the dates it covers: opens in place ──
          const isCurrent = !!span && today >= span.start && today <= span.end;
          const status = span ? statusFor?.(span) ?? null : null;
          const isOpen = openId === ev.id;
          const word = typeWord(ev);
          const toggle = () => setOpenId(isOpen ? null : ev.id);
          const action = 'btn-secondary btn-sm gap-1.5 text-xs';
          return (
            <div
              key={row.key}
              data-cert-period
              className={`rounded-lg border text-xs transition-colors ${
                isCurrent ? 'border-teal-300 bg-teal-50/40' : 'border-[var(--color-border)] bg-white'
              }`}
            >
              <div
                role="button"
                tabIndex={0}
                aria-expanded={isOpen}
                data-cert-row
                className={`flex items-center gap-2 px-3 py-2 cursor-pointer rounded-lg ${isCurrent ? 'hover:bg-teal-50' : 'hover:bg-gray-50'}`}
                title={isOpen ? 'Hide the steps' : `Show the steps and actions for this ${word.toLowerCase()}`}
                onClick={toggle}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } }}
                onContextMenu={rowProps.onContextMenu}
              >
                <ChevronRight size={15} className={`shrink-0 text-[var(--color-text-secondary)] transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                <span className="font-semibold text-[13px] text-[var(--color-text)] whitespace-nowrap">
                  {span ? formatSpan(span.start, span.end) : shortDate(ev.eval_date)}
                </span>
                <span className="text-[var(--color-text-secondary)]">{word}</span>
                {isCurrent && <span className="rounded-full bg-teal-600 text-white font-semibold px-1.5 py-px text-[10px]">Now</span>}
                {status && <span className={`font-semibold whitespace-nowrap ${TONE[status.tone]}`}>· {status.label}</span>}
              </div>
              {isOpen && (
                <div className="px-3 pb-3 pt-1 border-t border-[var(--color-border)]" data-cert-row-open>
                  {stepsFor && (
                    <div className="max-w-xl">
                      <CertSteps steps={stepsFor(ev, span)} />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 mt-2.5">
                    <button type="button" className="btn-primary btn-sm gap-1.5 text-xs" onClick={() => onOpenEval(ev)}>
                      <FileText size={13} /> Open {word.toLowerCase()}
                    </button>
                    <button type="button" className={action} onClick={() => onFax(ev)}>
                      <Send size={13} /> Fax to doctor
                    </button>
                    <button type="button" className={action} onClick={() => onEmail(ev)}>
                      <Mail size={13} /> Email to client
                    </button>
                    {onPdf && (
                      <button type="button" className={action} onClick={() => onPdf(ev)}>
                        <Download size={13} /> Save PDF
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {rows.length > LIMIT && (
        <button type="button" className="mt-1.5 text-[11px] font-semibold text-[var(--color-primary)] hover:underline" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}
