import React, { useState } from 'react';
import { Check, Clock, Minus } from 'lucide-react';
import type { RecertSignatureStatus } from '@shared/types';
import { formatSpan } from '../../shared/certPeriods';

/**
 * done    – finished (green check)
 * now     – your move (teal, numbered)
 * waiting – out of your hands, e.g. at the doctor's office (amber clock)
 * todo    – not reached yet (grey, dashed)
 * none    – an older cert with nothing on record for this step (grey dash)
 */
export type StepState = 'done' | 'now' | 'waiting' | 'todo' | 'none';

export interface CertStep {
  label: string;
  state: StepState;
  /** Short text under the label, e.g. "Dec 11" or "waiting". */
  note?: string;
  /** What clicking the step shows. */
  details: string[];
}

const day = (iso: string) => iso.slice(0, 10);
/** YYYY-MM-DD (or the start of a longer string) as a local date. */
const dateOnly = (iso: string) => new Date(day(iso) + 'T00:00:00');
/** A timestamp as the local day it happened; a plain date as that date. */
const stampDate = (stamp: string) => (stamp.length > 10 ? new Date(stamp) : dateOnly(stamp));
const fmt = (d: Date, year: boolean) =>
  isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', year ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
const short = (iso?: string | null) => (iso ? fmt(dateOnly(iso), false) : '');
const long = (iso?: string | null) => (iso ? fmt(dateOnly(iso), true) : '');
const stampShort = (stamp?: string | null) => (stamp ? fmt(stampDate(stamp), false) : '');
const stampLong = (stamp?: string | null) => (stamp ? fmt(stampDate(stamp), true) : '');
const daysAgo = (stamp: string): number => {
  const d = stampDate(stamp);
  const now = new Date();
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.max(0, Math.round((b - a) / 86400000));
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export interface StepEval {
  eval_date: string;
  eval_type?: string | null;
  signed_at?: string | null;
  signature_typed?: string | null;
  content?: string | null;
}

export interface StepFax {
  count: number;
  lastSentAt: string | null;
  lastStatus?: string | null;
  receivedBack: boolean;
}

const FAX_STATUS: Record<string, string> = {
  queued: 'queued', sending: 'sending', sent: 'sent', delivered: 'delivered', failed: 'failed',
};

/**
 * The four steps of one signed eval / recert: Start → Sign → Fax → Doctor signs.
 * `live` is set only for the document recert tracking currently follows; older ones show
 * what is on record (faxes sent from PocketChart, signed copies that came back by fax).
 */
export function evalSteps({ ev, span, doctor, fax, live }: {
  ev: StepEval;
  span?: { start: string; end: string } | null;
  /** Already worded for a sentence, e.g. "Dr. Marsh". */
  doctor: string;
  fax?: StepFax | null;
  live?: { status: RecertSignatureStatus; sentAt: string | null } | null;
}): CertStep[] {
  const word = ev.eval_type === 'reassessment' ? 'Recert' : 'Evaluation';
  const who = doctor || 'the doctor';
  let content: any = null;
  try { content = JSON.parse(ev.content || '{}'); } catch { /* history lines are skipped */ }

  const start: CertStep = {
    label: 'Start', state: 'done', note: short(ev.eval_date),
    details: [`${word} dated ${long(ev.eval_date)}.`, span ? `Covers ${formatSpan(span.start, span.end)}.` : ''],
  };
  if (Array.isArray(content?.date_corrections)) {
    for (const c of content.date_corrections) start.details.push(`Date corrected ${stampLong(c.corrected_at)}: was ${long(c.from)}. Reason: ${c.reason || ''}`);
  }

  const sign: CertStep = {
    label: 'Sign', state: 'done', note: stampShort(ev.signed_at),
    details: [`You signed it ${stampLong(ev.signed_at)}${ev.signature_typed ? ` as ${ev.signature_typed}` : ''}.`],
  };
  if (Array.isArray(content?.amendments)) {
    for (const a of content.amendments) {
      sign.details.push(`Amended ${stampLong(a.amended_at)}${a.signature_typed ? ` by ${a.signature_typed}` : ''}${a.previous?.signed_at ? ` (version before it signed ${stampLong(a.previous.signed_at)})` : ''}. Reason: ${a.reason || ''}`);
    }
  }

  const faxLine = fax && fax.count > 0
    ? `${plural(fax.count, 'fax')} sent from PocketChart${fax.lastSentAt ? `, the last on ${stampLong(fax.lastSentAt)}` : ''}${fax.lastStatus && FAX_STATUS[fax.lastStatus] ? ` (${FAX_STATUS[fax.lastStatus]})` : ''}.`
    : '';

  let faxStep: CertStep;
  let doctorStep: CertStep;
  if (live) {
    if (live.status === 'not_sent') {
      faxStep = { label: 'Fax', state: 'now', details: [`Not sent to ${who} yet.`, faxLine] };
      doctorStep = { label: 'Doctor signs', state: 'todo', details: [`${who} signs after you send it.`] };
    } else {
      faxStep = {
        label: 'Fax', state: 'done', note: stampShort(live.sentAt),
        details: [live.sentAt ? `Sent to ${who} ${stampLong(live.sentAt)}.` : `Sent to ${who}.`, faxLine],
      };
      doctorStep = live.status === 'received'
        ? { label: 'Doctor signs', state: 'done', details: [`Signed copy from ${who} marked received.`] }
        : {
            label: 'Doctor signs', state: 'waiting', note: 'waiting',
            details: [live.sentAt
              ? `Waiting for ${who} to sign. Sent ${stampLong(live.sentAt)} (${daysAgo(live.sentAt) === 0 ? 'today' : `${plural(daysAgo(live.sentAt), 'day')} ago`}).`
              : `Waiting for ${who} to sign.`],
          };
    }
  } else {
    faxStep = fax && fax.count > 0
      ? { label: 'Fax', state: 'done', note: stampShort(fax.lastSentAt), details: [faxLine] }
      : { label: 'Fax', state: 'none', note: 'none on record', details: ['No fax from PocketChart is on record for this one.'] };
    doctorStep = fax?.receivedBack
      ? { label: 'Doctor signs', state: 'done', details: ['A signed copy came back by fax.'] }
      : { label: 'Doctor signs', state: 'none', note: 'none on record', details: ['No signed copy is on record for this one.'] };
  }

  return [start, sign, faxStep, doctorStep].map((s) => ({ ...s, details: s.details.filter(Boolean) }));
}

const CIRCLE: Record<StepState, string> = {
  done: 'bg-emerald-500 text-white',
  now: 'bg-teal-600 text-white ring-4 ring-teal-200',
  waiting: 'bg-amber-100 text-amber-700 border-2 border-amber-400',
  todo: 'bg-white border-2 border-dashed border-gray-300 text-gray-400',
  none: 'bg-white border-2 border-dashed border-gray-300 text-gray-400',
};
const LABEL: Record<StepState, string> = {
  done: 'font-semibold text-emerald-700',
  now: 'font-bold text-[var(--color-text)]',
  waiting: 'font-bold text-amber-700',
  todo: 'font-semibold text-gray-400',
  none: 'font-semibold text-gray-400',
};
const LINE: Record<StepState, string> = {
  done: 'border-t-2 border-emerald-400',
  now: 'border-t-2 border-emerald-400',
  waiting: 'border-t-2 border-dashed border-amber-400',
  todo: 'border-t-2 border-dashed border-gray-300',
  none: 'border-t-2 border-dashed border-gray-300',
};

/** The step row. Click a step to see what is on record for it. */
export default function CertSteps({ steps }: { steps: CertStep[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const shown = open !== null ? steps[open] : null;
  return (
    <div data-cert-steps>
      <div className="grid" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((step, i) => (
          <button
            key={step.label}
            type="button"
            data-cert-step={step.state}
            aria-expanded={open === i}
            title={`${step.label}: show details`}
            className={`relative text-center px-1 pt-1 pb-0.5 rounded-lg transition-colors hover:bg-black/[0.04] ${open === i ? 'bg-black/[0.05]' : ''}`}
            onClick={() => setOpen(open === i ? null : i)}
          >
            {i > 0 && <span className={`absolute top-[17px] right-1/2 w-full ${LINE[step.state]}`} />}
            <span className={`relative z-[1] inline-flex items-center justify-center w-7 h-7 rounded-full text-xs font-bold ${CIRCLE[step.state]}`}>
              {step.state === 'done' ? <Check size={14} /> : step.state === 'waiting' ? <Clock size={14} /> : step.state === 'none' ? <Minus size={13} /> : i + 1}
            </span>
            <div className={`text-xs mt-1 ${LABEL[step.state]}`}>{step.label}</div>
            <div className={`text-[10.5px] min-h-[14px] ${step.state === 'waiting' ? 'text-amber-700' : 'text-gray-400'}`}>{step.note || ''}</div>
          </button>
        ))}
      </div>
      {shown && (
        <div className="mt-1.5 rounded-lg border border-[var(--color-border)] bg-white px-3 py-2 text-xs text-[var(--color-text)] space-y-0.5" data-cert-step-detail>
          <div className="font-semibold">{shown.label}</div>
          {shown.details.length > 0
            ? shown.details.map((line, i) => <div key={i} className="text-[var(--color-text-secondary)]">{line}</div>)
            : <div className="text-[var(--color-text-secondary)]">Nothing on record yet.</div>}
        </div>
      )}
    </div>
  );
}
