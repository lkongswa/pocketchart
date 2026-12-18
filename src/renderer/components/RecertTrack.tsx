import React, { useEffect, useRef, useState } from 'react';
import { Download, FileText, Mail, MoreHorizontal, Send, Shield } from 'lucide-react';
import type { ComplianceTracking, RecertSignatureStatus } from '@shared/types';
import { RECERT_UPCOMING_WINDOW_DAYS } from '../../shared/recert';
import { doctorName, doctorOffice, formatSpan } from '../../shared/certPeriods';
import CertSteps, { evalSteps, type CertStep, type StepFax } from './CertSteps';
import { StatChip, type StatTone } from './StoryBar';

/** The pieces of an evaluation the track needs. */
export interface TrackEval {
  id: number;
  eval_date: string;
  eval_type?: string | null;
  signed_at?: string | null;
  signature_typed?: string | null;
  content?: string | null;
}

interface RecertTrackProps {
  compliance: ComplianceTracking;
  /** Newest signed eval / re-eval — the one the current plan of care rests on. */
  governing: TrackEval | null;
  /** A re-eval that was started and not signed yet. */
  draft: TrackEval | null;
  physicianName: string;
  /** Faxes on record for the governing eval (shown in the Fax step's details). */
  fax?: StepFax | null;
  /** Start a new recert (opens the re-eval over the chart). */
  onStart?: () => void;
  /** Open the unsigned re-eval to finish it. */
  onOpenDraft?: (evalId: number) => void;
  onFax: () => void;
  /** Open, email or save the signed eval / recert this card is about. */
  onOpenDoc?: (evalId: number) => void;
  onEmail?: (evalId: number) => void;
  onPdf?: (evalId: number) => void;
  onAdvanceStatus: (status: RecertSignatureStatus) => void;
  onResetRecert: () => void;
  onSetDueDate: (dueDate: string) => void;
  onEditSettings: () => void;
}

export type Stage = 'start' | 'draft' | 'fax' | 'wait' | 'done';

/**
 * Where the card stands. 'start' and 'draft' are about the NEXT recert; 'fax', 'wait' and 'done'
 * are about the signed eval / recert the current cert rests on.
 */
export function recertStage(
  compliance: { next_recert_due?: string | null; recert_md_signature_status?: RecertSignatureStatus | null },
  hasGoverning: boolean,
  hasDraft: boolean,
): Stage {
  const dueIso = (compliance.next_recert_due || '').slice(0, 10);
  const dueNow = !!dueIso && daysFromToday(dueIso) <= RECERT_UPCOMING_WINDOW_DAYS;
  const status = compliance.recert_md_signature_status || 'not_sent';
  if (hasDraft) return 'draft';
  if (dueNow) return 'start';
  if (!hasGoverning) return 'done';
  return status === 'not_sent' ? 'fax' : status === 'sent' ? 'wait' : 'done';
}
type Tone = 'bad' | 'soon' | 'wait' | 'done';


const TONE_BOX: Record<Tone, string> = {
  bad: 'border-red-200 border-l-red-500 bg-red-50/40',
  soon: 'border-amber-200 border-l-amber-500 bg-amber-50/40',
  wait: 'border-amber-200 border-l-amber-400 bg-amber-50/30',
  done: 'border-emerald-200 border-l-emerald-500 bg-emerald-50/30',
};

/** Parses YYYY-MM-DD (or a longer ISO string) as a local date. */
const localDay = (iso: string): Date => new Date(iso.slice(0, 10) + 'T00:00:00');
const shortDate = (iso: string | null | undefined): string =>
  iso ? localDay(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
const longDate = (iso: string | null | undefined): string =>
  iso ? localDay(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
const daysFromToday = (iso: string): number => {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((localDay(iso).getTime() - today.getTime()) / 86400000);
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The plan-of-care steps on the client chart: which cert it is about, one headline, one button
 * for the next step, and four steps (Start → Sign → Fax → Doctor signs) that open their details. It follows the recert that is DUE,
 * not the last one that was signed, so it never reads "all done" and "overdue" at once.
 */
export default function RecertTrack({
  compliance, governing, draft, physicianName, fax,
  onStart, onOpenDraft, onFax, onOpenDoc, onEmail, onPdf, onAdvanceStatus, onResetRecert, onSetDueDate, onEditSettings,
}: RecertTrackProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const dueIso = (compliance.next_recert_due || '').slice(0, 10);
  const dueIn = dueIso ? daysFromToday(dueIso) : null;
  const status: RecertSignatureStatus = compliance.recert_md_signature_status || 'not_sent';
  const dueNow = dueIn !== null && dueIn <= RECERT_UPCOMING_WINDOW_DAYS;
  const doctor = doctorName(physicianName);
  const docWord = governing?.eval_type === 'reassessment' ? 'Recert' : 'Eval';

  const stage = recertStage(compliance, Boolean(governing), Boolean(draft));

  const dueWords = dueIn === null ? '' : dueIn < 0 ? `${plural(-dueIn, 'day')} overdue` : dueIn === 0 ? 'due today' : `due in ${plural(dueIn, 'day')}`;
  const dueTone: Tone = dueIn !== null && dueIn < 0 ? 'bad' : 'soon';

  let head = '';
  let sub = '';
  let tone: Tone = 'done';
  let button: { label: string; onClick: () => void } | null = null;

  if (stage === 'start') {
    head = dueIn !== null && dueIn < 0 ? 'Recert overdue' : 'Recert due';
    sub = dueIn !== null && dueIn < 0 ? plural(-dueIn, 'day') : dueIn === 0 ? 'today' : `in ${plural(dueIn ?? 0, 'day')}`;
    tone = dueTone;
    if (onStart) button = { label: 'Start recert', onClick: onStart };
  } else if (stage === 'draft' && draft) {
    head = 'Recert draft';
    sub = dueNow ? dueWords : `started ${shortDate(draft.eval_date)}`;
    tone = dueNow ? dueTone : 'soon';
    if (onOpenDraft) button = { label: 'Finish recert', onClick: () => onOpenDraft(draft.id) };
  } else if (stage === 'fax') {
    head = `${docWord} signed`;
    sub = 'not sent yet';
    tone = 'soon';
    button = { label: doctor ? `Fax to ${doctor}` : 'Fax to doctor', onClick: onFax };
  } else if (stage === 'wait') {
    head = `At ${doctorOffice(physicianName)}`;
    const sentIso = compliance.recert_md_signature_sent_at;
    const sentAgo = sentIso ? -daysFromToday(sentIso) : null;
    sub = sentAgo === null ? 'waiting for signature' : sentAgo <= 0 ? 'sent today' : `sent ${plural(sentAgo, 'day')} ago`;
    tone = 'wait';
    button = { label: 'Mark received', onClick: () => onAdvanceStatus('received') };
  } else {
    head = dueIso ? (governing && status === 'received' ? `Certified through ${shortDate(dueIso)}` : `Recert due ${shortDate(dueIso)}`) : 'Plan of care signed';
    tone = 'done';
  }

  // Which cert this card is about, and its four steps.
  const cycleIsGoverning = stage === 'fax' || stage === 'wait' || stage === 'done';
  const periodStart = (compliance.last_recert_date || governing?.eval_date || '').slice(0, 10);
  const span = periodStart && dueIso && dueIso >= periodStart ? formatSpan(periodStart, dueIso) : '';
  const ended = dueIn !== null && dueIn < 0;
  const who = doctor || 'the doctor';
  type Chip = { label: string; tone: StatTone };
  let which: { title: string; chips: Chip[] };
  const lastCertChip: Chip[] = span ? [{ label: `${ended ? 'Last cert' : 'Current cert'}: ${span}`, tone: ended ? 'red' : 'teal' }] : [];
  let steps: CertStep[];
  if (stage === 'start') {
    which = { title: 'Next recert', chips: lastCertChip };
    steps = [
      { label: 'Start', state: 'now', details: ['The recert has not been started.', dueIso ? `The ${ended ? 'last cert ended' : 'current cert ends'} ${longDate(dueIso)}.` : ''].filter(Boolean) },
      { label: 'Sign', state: 'todo', details: ['You sign the recert once it is written.'] },
      { label: 'Fax', state: 'todo', details: [`Sent to ${who} after you sign.`] },
      { label: 'Doctor signs', state: 'todo', details: [`${who} signs after you send it.`] },
    ];
  } else if (stage === 'draft' && draft) {
    which = { title: 'Recert draft', chips: [{ label: `Dated ${longDate(draft.eval_date)}`, tone: 'amber' }, ...lastCertChip] };
    steps = [
      { label: 'Start', state: 'done', note: shortDate(draft.eval_date), details: [`Recert draft dated ${longDate(draft.eval_date)}.`] },
      { label: 'Sign', state: 'now', details: ['Not signed yet. Open the draft to finish and sign it.'] },
      { label: 'Fax', state: 'todo', details: [`Sent to ${who} after you sign.`] },
      { label: 'Doctor signs', state: 'todo', details: [`${who} signs after you send it.`] },
    ];
  } else if (cycleIsGoverning && governing) {
    which = {
      title: ended ? 'Last cert' : 'Current cert',
      chips: [{ label: docWord, tone: 'neutral' }, { label: span || `Dated ${longDate(governing.eval_date)}`, tone: ended ? 'red' : 'teal' }],
    };
    steps = evalSteps({
      ev: governing,
      span: periodStart && dueIso ? { start: periodStart, end: dueIso } : null,
      doctor,
      fax,
      live: { status, sentAt: compliance.recert_md_signature_sent_at || null },
    });
  } else {
    which = { title: 'Current cert', chips: span ? [{ label: span, tone: 'teal' }] : [] };
    steps = ['Start', 'Sign', 'Fax', 'Doctor signs'].map((label) => ({ label, state: 'todo' as const, details: ['Nothing on record yet. This fills in when an evaluation is signed.'] }));
  }

  // The signed document this card is about (none while it is about the next recert).
  const doc = cycleIsGoverning && governing ? governing : null;
  const action = 'btn-secondary btn-sm gap-1.5 text-xs';

  const menuItem = 'w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50 text-[var(--color-text)]';

  return (
    <div className={`rounded-xl border border-l-4 px-3.5 py-3 ${TONE_BOX[tone]}`} data-recert-stage={stage}>
      <div className="flex items-center gap-2 flex-wrap mb-2" data-recert-which>
        <Shield size={15} className="text-teal-500 shrink-0" />
        <span className="text-sm font-bold text-[var(--color-text)]">{which.title}</span>
        {which.chips.map((c) => <StatChip key={c.label} tone={c.tone}>{c.label}</StatChip>)}
      </div>
      <div className="flex items-center gap-3 flex-wrap">
        <div className="min-w-0">
          <span className={`text-[15px] font-bold ${tone === 'bad' ? 'text-red-700' : 'text-[var(--color-text)]'}`}>{head}</span>
          {sub && <span className="text-[13px] text-[var(--color-text-secondary)]"> · {sub}</span>}
        </div>
        <div className="ml-auto flex items-center gap-2.5">
          {button && (
            <button type="button" className="btn-primary gap-1.5 max-w-[260px] truncate" onClick={button.onClick}>
              {button.label}
            </button>
          )}
          <div className="relative" ref={menuRef}>
            <button type="button" className="btn-ghost btn-sm px-1.5" title="Due date and settings" onClick={() => setMenuOpen(!menuOpen)}>
              <MoreHorizontal size={15} />
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-full mt-1 z-20 w-56 bg-white border border-[var(--color-border)] rounded-lg shadow-lg py-1">
                <label className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-[var(--color-text)]">
                  Recert due
                  <input
                    type="date"
                    className="text-xs border border-[var(--color-border)] rounded px-1 py-0.5"
                    value={dueIso}
                    onChange={(e) => { if (e.target.value) { onSetDueDate(e.target.value); setMenuOpen(false); } }}
                  />
                </label>
                {stage !== 'start' && stage !== 'draft' && onStart && (
                  <button type="button" className={menuItem} onClick={() => { setMenuOpen(false); onStart(); }}>Start a recert now</button>
                )}
                {stage === 'fax' && (
                  <button type="button" className={menuItem} title="Record that you sent it another way, without faxing" onClick={() => { setMenuOpen(false); onAdvanceStatus('sent'); }}>
                    Mark as sent, not faxed
                  </button>
                )}
                <button type="button" className={menuItem} onClick={() => { setMenuOpen(false); onResetRecert(); }}>Reset recert date to today</button>
                <button type="button" className={menuItem} onClick={() => { setMenuOpen(false); onEditSettings(); }}>Recert settings</button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="mt-2.5">
        <CertSteps steps={steps} />
      </div>
      {doc && (
        <div className="flex flex-wrap items-center gap-2 mt-2.5 pt-2.5 border-t border-black/[0.06]" data-recert-actions>
          {onOpenDoc && (
            <button type="button" className={action} onClick={() => onOpenDoc(doc.id)}>
              <FileText size={13} /> Open {docWord.toLowerCase()}
            </button>
          )}
          {stage !== 'fax' && (
            <button type="button" className={action} onClick={onFax}>
              <Send size={13} /> Fax again
            </button>
          )}
          {onEmail && (
            <button type="button" className={action} onClick={() => onEmail(doc.id)}>
              <Mail size={13} /> Email to client
            </button>
          )}
          {onPdf && (
            <button type="button" className={action} onClick={() => onPdf(doc.id)}>
              <Download size={13} /> Save PDF
            </button>
          )}
        </div>
      )}
    </div>
  );
}
