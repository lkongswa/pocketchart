// Dashboard "Faxes out": what you faxed lately, whether it went through, and whether the signed
// copy came back. Intake packets and ABNs show "Waiting" until the signed copy is back — either a
// returned fax filed to the chart (the "Fax received" prompt links it) or "Got it" here when it
// came back some other way (in person, mail, email). Renders nothing when there's nothing to show.

import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { TrackedFax } from '../../shared/types';

const LIST_CAP = 6;
/** Waiting longer than this gets flagged. */
const OVERDUE_DAYS = 7;

function parseDate(raw?: string | null): Date | null {
  if (!raw) return null;
  const d = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T'));
  return isNaN(d.getTime()) ? null : d;
}

function shortDate(raw?: string | null): string {
  const d = parseDate(raw);
  return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
}

function daysSince(raw?: string | null): number {
  const d = parseDate(raw);
  if (!d) return 0;
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / 86400000));
}

function prettyFax(fax: string) {
  const d = String(fax || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : fax;
}

const cleanErr = (err: any, fallback: string) =>
  String(err?.message || fallback).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

type Kind = { tag: string; label: string };

function kindOf(f: TrackedFax): Kind {
  if (f.return_expected || f.sent_label) {
    if (f.abn_included && !f.sent_label.startsWith('Intake')) return { tag: 'ABN', label: 'Medicare ABN' };
    return { tag: f.abn_included ? 'Intake + ABN' : 'Intake', label: f.sent_label.replace(/^Intake packet: /, '').replace(/ \+ Medicare ABN \(CMS-R-131\)$/, '') || 'Intake packet' };
  }
  if (f.eval_id) {
    const t = f.eval_type === 'reassessment' ? 'Recert' : f.eval_type === 'discharge' ? 'Discharge' : 'Eval';
    return { tag: t, label: 'Evaluation / plan of care' };
  }
  if (f.note_id) {
    const t = f.note_type === 'progress_report' ? 'Progress' : f.note_type === 'discharge' ? 'Discharge' : 'Note';
    return { tag: t, label: f.note_type === 'progress_report' ? 'Progress report' : 'Note' };
  }
  return { tag: 'Doc', label: f.document_name || 'Document' };
}

type State =
  | { key: 'failed'; text: string }
  | { key: 'sending'; text: string }
  | { key: 'back'; text: string }
  | { key: 'waiting'; text: string; overdue: boolean }
  | { key: 'sent'; text: string };

function stateOf(f: TrackedFax): State {
  if (f.status === 'failed') return f.resent ? { key: 'sent', text: 'Failed · sent again' } : { key: 'failed', text: "Didn't go through" };
  // Came back signed: it obviously got there, whatever the last status check said.
  const back = f.returned_at || f.received_back_at;
  if (back) return { key: 'back', text: `Back ${shortDate(back)}` };
  if (f.status === 'queued' || f.status === 'sending') return { key: 'sending', text: 'Sending' };
  if (f.return_expected) {
    const n = daysSince(f.sent_at || f.created_at);
    return { key: 'waiting', text: n === 0 ? 'Waiting · sent today' : `Waiting · ${n} day${n === 1 ? '' : 's'}`, overdue: n >= OVERDUE_DAYS };
  }
  return { key: 'sent', text: `Sent ${shortDate(f.sent_at || f.created_at)}` };
}

/** Things to act on first: failed, then waiting (oldest first), then the rest by date. */
function rank(f: TrackedFax): number {
  const s = stateOf(f).key;
  return s === 'failed' ? 0 : s === 'waiting' ? 1 : s === 'sending' ? 2 : 3;
}

const STATE_STYLE: Record<State['key'], React.CSSProperties> = {
  failed: { background: 'var(--dh-bad-bg)', color: 'var(--dh-bad)' },
  sending: { background: 'var(--dh-info-bg)', color: 'var(--dh-info-fg)' },
  waiting: { background: 'var(--dh-wait-bg)', color: 'var(--dh-wait-fg)' },
  back: { background: 'var(--dh-done-bg)', color: 'var(--dh-done-fg)' },
  sent: { background: 'var(--dh-chip)', color: 'var(--dh-chip-fg)' },
};

const HOW_BACK = ['In person', 'By mail', 'By email', 'By fax'];

export default function FaxesOutCard({ className = '' }: { className?: string }) {
  const navigate = useNavigate();
  const [faxes, setFaxes] = useState<TrackedFax[] | null>(null);
  const [all, setAll] = useState(false);
  const [gotItFor, setGotItFor] = useState<number | null>(null);
  const [how, setHow] = useState(HOW_BACK[0]);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const rows = await window.api.fax.listTracked({ days: 30 });
      setFaxes(rows || []);
    } catch {
      setFaxes([]);
    }
  }, []);

  useEffect(() => {
    void load();
    // Delivery status is polled app-wide every few minutes; pick it up here.
    const t = window.setInterval(() => void load(), 60000);
    return () => window.clearInterval(t);
  }, [load]);

  if (!faxes || faxes.length === 0) return null;

  const sorted = [...faxes].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    const da = a.sent_at || a.created_at || '';
    const db = b.sent_at || b.created_at || '';
    return rank(a) === 1 ? da.localeCompare(db) : db.localeCompare(da);
  });
  const shown = all ? sorted : sorted.slice(0, LIST_CAP);
  const waiting = faxes.filter((f) => stateOf(f).key === 'waiting');
  const overdue = waiting.filter((f) => (stateOf(f) as any).overdue).length;
  const failed = faxes.filter((f) => stateOf(f).key === 'failed').length;

  const markBack = async (f: TrackedFax, returned: boolean) => {
    setBusy(f.id);
    setError(null);
    try {
      await window.api.fax.markReturned({ faxLogId: f.id, returned, note: returned ? how : undefined });
      setGotItFor(null);
      await load();
    } catch (err) {
      setError(cleanErr(err, 'Could not save that'));
    } finally {
      setBusy(null);
    }
  };

  const retry = async (f: TrackedFax) => {
    const ok = window.confirm(`Send this fax again to ${f.client_name || f.physician_name || 'the same number'} at ${prettyFax(f.fax_number)}?\n\nIt goes out exactly as it did the first time.`);
    if (!ok) return;
    setBusy(f.id);
    setError(null);
    try {
      await window.api.fax.retry(f.id);
      await load();
    } catch (err) {
      setError(cleanErr(err, 'The fax could not be sent'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={`card dash-card ${className}`} data-dash="faxes-out" data-testid="faxes-out-card">
      <div className="dash-ch">
        <h2>Faxes out</h2>
        {waiting.length > 0 && <span className={`dash-ct ${overdue ? 'bad' : ''}`}>{waiting.length} waiting</span>}
        {failed > 0 && <span className="dash-ct bad">{failed} failed</span>}
        <span className="sub">last 30 days · waiting = signed copy not back yet</span>
        <button type="button" className="link" onClick={() => navigate('/fax')}>Fax Center</button>
      </div>
      {error && <div className="px-3.5 py-2 text-xs text-red-700 bg-red-50 border-b border-red-200">{error}</div>}
      {shown.map((f) => {
        const k = kindOf(f);
        const st = stateOf(f);
        const to = f.physician_name || f.client_name || prettyFax(f.fax_number);
        const open = () => (f.client_id ? navigate(`/clients/${f.client_id}`) : navigate('/fax'));
        const canRetry = st.key === 'failed' && !!f.return_expected && !!f.document_id;
        return (
          <div key={f.id} data-testid={`fax-row-${f.id}`}>
            <div
              role="button"
              tabIndex={0}
              className="dash-row"
              onClick={open}
              onKeyDown={(e) => { if (e.key === 'Enter') open(); }}
              title={`${k.label} → ${to} · ${prettyFax(f.fax_number)}${f.error_message ? ` · ${f.error_message}` : ''}${f.return_note ? ` · came back ${f.return_note.toLowerCase()}` : ''}`}
            >
              <span className={`dash-type ${k.tag.startsWith('Intake') || k.tag === 'ABN' ? '' : 'ty-chart'}`}>{k.tag}</span>
              <span className="who">{f.client_name || to}</span>
              <span className={`what ${st.key === 'failed' ? 'bad' : ''}`}>
                {f.physician_name ? `to ${f.physician_name} · ` : ''}{k.label}
              </span>
              <span
                className="dash-type"
                style={{ ...STATE_STYLE[st.key], ...(st.key === 'waiting' && st.overdue ? { background: 'var(--dh-bad-bg)', color: 'var(--dh-bad)' } : {}) }}
                data-testid={`fax-state-${f.id}`}
              >
                {st.text}
              </span>
              {st.key === 'waiting' && (
                <button
                  type="button"
                  className="dash-go"
                  onClick={(e) => { e.stopPropagation(); setHow(HOW_BACK[0]); setGotItFor(gotItFor === f.id ? null : f.id); }}
                  data-testid={`fax-gotit-${f.id}`}
                >
                  Got it
                </button>
              )}
              {st.key === 'back' && f.returned_at && !f.received_back_at && (
                <button
                  type="button"
                  className="dash-go"
                  onClick={(e) => { e.stopPropagation(); void markBack(f, false); }}
                  disabled={busy === f.id}
                  title="Mark it as not back yet"
                >
                  Undo
                </button>
              )}
              {st.key === 'failed' && (
                canRetry ? (
                  <button type="button" className="dash-go" onClick={(e) => { e.stopPropagation(); void retry(f); }} disabled={busy === f.id} data-testid={`fax-retry-${f.id}`}>
                    {busy === f.id ? 'Sending…' : 'Retry'}
                  </button>
                ) : (
                  <button type="button" className="dash-go" onClick={(e) => { e.stopPropagation(); navigate('/fax'); }}>Fax Center</button>
                )
              )}
            </div>
            {gotItFor === f.id && (
              <div className="flex items-center gap-2 px-3.5 py-2 border-b border-[var(--dh-line)] bg-[var(--dh-soft)] text-xs" data-testid={`fax-gotit-form-${f.id}`}>
                <span className="text-[var(--color-text-secondary)]">Signed copy came back</span>
                <select className="input py-0.5 text-xs w-auto" value={how} onChange={(e) => setHow(e.target.value)} aria-label="How it came back">
                  {HOW_BACK.map((h) => <option key={h} value={h}>{h.toLowerCase()}</option>)}
                </select>
                <button type="button" className="btn-primary btn-sm ml-auto" onClick={() => void markBack(f, true)} disabled={busy === f.id} data-testid={`fax-gotit-save-${f.id}`}>
                  Mark as back
                </button>
                <button type="button" className="btn-secondary btn-sm" onClick={() => setGotItFor(null)}>Cancel</button>
              </div>
            )}
          </div>
        );
      })}
      {sorted.length > shown.length && (
        <button type="button" className="dash-more wide" onClick={() => setAll(true)}>See {sorted.length - shown.length} more</button>
      )}
      {waiting.length > 0 && (
        <div className="px-3.5 py-2 text-[11px] text-[var(--color-text-secondary)]">
          Add the signed copy to the client's documents when it comes back in person, by mail or by email.
        </div>
      )}
    </div>
  );
}
