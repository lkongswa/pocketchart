import React, { useEffect, useState, useCallback } from 'react';
import { X, CalendarClock, Video, AlertTriangle, UserCheck, CalendarPlus, EyeOff, Link2, Check, ChevronRight, Mail } from 'lucide-react';
import type { CalendarEventDetail, CalendarReviewRow } from '../../../shared/types';

/**
 * The "From your calendar" window. Two views:
 *  - one event: what it is, who it might be, and what to do with it (make it a visit, make it a
 *    non-client event, say it's an existing visit, or ignore it);
 *  - the list: everything waiting, plus visits that overlap another visit.
 * PocketChart only reads the calendar; nothing here changes Google.
 */

export type CalendarWindowState = { kind: 'event'; id: number } | { kind: 'review' } | null;

interface Props {
  state: CalendarWindowState;
  onClose: () => void;
  onOpen: (state: CalendarWindowState) => void;
  /** Open the visit form filled in from this event (client picked when we can tell). */
  onMakeVisit: (detail: CalendarEventDetail, clientId: number | null) => void;
  /** Jump the calendar to a date. */
  onShowDate: (date: string) => void;
  /** Something changed: reload the calendar. */
  onChanged: () => void;
}

function fmtDate(d: string): string {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
function fmtTime(t: string): string {
  const [h, m] = t.split(':').map(Number);
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${h12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
function endTime(t: string, mins: number): string {
  const [h, m] = t.split(':').map(Number);
  const total = h * 60 + m + mins;
  return fmtTime(`${Math.floor(total / 60) % 24}:${total % 60}`);
}
const apptName = (a: any) => (a?.first_name ? `${a.first_name} ${a.last_name || ''}`.trim() : (a?.patient_name || a?.contractor_patient_name || a?.entity_name || 'a visit'));

export default function CalendarImportWindow({ state, onClose, onOpen, onMakeVisit, onShowDate, onChanged }: Props) {
  const [detail, setDetail] = useState<CalendarEventDetail | null>(null);
  const [rows, setRows] = useState<CalendarReviewRow[]>([]);
  const [eventTitle, setEventTitle] = useState('');
  const [askEventTitle, setAskEventTitle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    if (state?.kind === 'event') {
      const d = await window.api.calendarSync.get(state.id);
      setDetail(d);
      setEventTitle(d?.title || '');
      setAskEventTitle(false);
    } else if (state?.kind === 'review') {
      setRows(await window.api.calendarSync.review());
    }
  }, [state]);

  useEffect(() => { load().catch(() => setError('Couldn\'t load this. Try again.')); }, [load]);

  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state, onClose]);

  if (!state) return null;

  const run = async (fn: () => Promise<unknown>, closeAfter = true) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      onChanged();
      if (closeAfter) onClose();
      else await load();
    } catch (err: any) {
      setError(err?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || 'That didn\'t work.');
    } finally {
      setBusy(false);
    }
  };

  const pending = rows.filter((r) => r.state === 'pending');
  const overlapping = rows.filter((r) => r.state === 'visit');

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      data-testid="calendar-import-window"
    >
      <div className="bg-white rounded-lg shadow-xl w-[30rem] max-w-[95vw] max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-border)]">
          <div className="flex items-center gap-2 min-w-0">
            <CalendarClock className="w-4 h-4 text-amber-600 flex-shrink-0" />
            <h3 className="text-sm font-semibold text-[var(--color-text)] truncate">
              {state.kind === 'review' ? 'From your calendar' : 'From your calendar'}
            </h3>
          </div>
          <button className="p-1 rounded hover:bg-gray-100 text-[var(--color-text-secondary)]" onClick={onClose} aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-4 py-3 text-sm">
          {error && <p className="mb-2 text-xs text-red-600">{error}</p>}

          {state.kind === 'event' && !detail && <p className="text-[var(--color-text-secondary)]">Loading…</p>}

          {state.kind === 'event' && detail && (
            <div className="space-y-3">
              <div>
                <div className="font-semibold text-[var(--color-text)] break-words">{detail.title || '(no title)'}</div>
                <div className="text-xs text-[var(--color-text-secondary)]">
                  {fmtDate(detail.start_date)} · {fmtTime(detail.start_time)}–{endTime(detail.start_time, detail.duration_minutes)} ({detail.duration_minutes} min)
                </div>
                {detail.guests.length > 0 && (
                  <div className="mt-1 text-xs text-[var(--color-text-secondary)] flex items-start gap-1">
                    <Mail className="w-3.5 h-3.5 mt-px flex-shrink-0" />
                    <span className="break-all">{detail.guests.map((g) => (g.name ? `${g.name} <${g.email}>` : g.email)).join(', ')}</span>
                  </div>
                )}
                {detail.meeting_link && (
                  <button
                    type="button"
                    className="mt-1 inline-flex items-center gap-1 text-xs text-teal-700 hover:underline"
                    onClick={() => window.api.shell.openExternal(detail.meeting_link!)}
                  >
                    <Video className="w-3.5 h-3.5" /> {detail.meeting_link.replace(/^https:\/\//, '')}
                  </button>
                )}
                {detail.state !== 'pending' && (
                  <p className="mt-2 text-xs text-[var(--color-text-secondary)]">
                    {detail.state === 'ignored' ? 'You chose to skip this one.' : detail.state === 'removed' ? 'This was cancelled or deleted in your calendar.' : 'This is already on your PocketChart calendar.'}
                  </p>
                )}
              </div>

              {detail.overlaps.length > 0 && (
                <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex gap-2" data-testid="calendar-overlap-warning">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0 text-amber-600" />
                  <div>
                    <div className="font-semibold">Overlaps {detail.overlaps.length === 1 ? 'a visit' : `${detail.overlaps.length} visits`}</div>
                    {detail.overlaps.map((a: any) => (
                      <div key={a.id}>{fmtTime(a.scheduled_time)}–{endTime(a.scheduled_time, a.duration_minutes)} · {apptName(a)}</div>
                    ))}
                  </div>
                </div>
              )}

              {detail.state === 'pending' && detail.sameTime && (
                <div className="rounded-md border border-[var(--color-border)] px-3 py-2 text-xs">
                  <div className="text-[var(--color-text-secondary)]">Same time as a visit already in PocketChart:</div>
                  <div className="font-medium text-[var(--color-text)]">{fmtTime(detail.sameTime.scheduled_time)} · {apptName(detail.sameTime)}</div>
                  <button
                    className="mt-1.5 btn-secondary btn-sm inline-flex items-center gap-1"
                    disabled={busy}
                    onClick={() => run(() => window.api.calendarSync.linkVisit(detail.id, detail.sameTime!.id))}
                  >
                    <Link2 className="w-3.5 h-3.5" /> It's that visit
                  </button>
                </div>
              )}

              {(detail.state === 'pending' || detail.state === 'event' || detail.state === 'ignored') && (
                <div className="space-y-1.5">
                  {detail.suggestions.map((s) => (
                    <button
                      key={s.id}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-md bg-teal-500 text-white hover:bg-teal-600 text-left disabled:opacity-50"
                      disabled={busy}
                      onClick={() => onMakeVisit(detail, s.id)}
                      data-testid="calendar-make-visit-for"
                    >
                      <UserCheck className="w-4 h-4 flex-shrink-0" />
                      <span className="flex-1 min-w-0 truncate">Visit for {s.name}</span>
                      <span className="text-[10px] opacity-80">{s.why === 'email' ? 'email matches' : 'name in title'}</span>
                    </button>
                  ))}
                  <button
                    className={`w-full flex items-center gap-2 px-3 py-2 rounded-md text-left disabled:opacity-50 ${detail.suggestions.length ? 'border border-[var(--color-border)] hover:bg-gray-50' : 'bg-teal-500 text-white hover:bg-teal-600'}`}
                    disabled={busy}
                    onClick={() => onMakeVisit(detail, null)}
                    data-testid="calendar-make-visit"
                  >
                    <CalendarPlus className="w-4 h-4 flex-shrink-0" />
                    <span className="flex-1">{detail.suggestions.length ? 'Visit for someone else…' : 'Make it a visit…'}</span>
                    <span className="text-[10px] opacity-70">pick or add the client</span>
                  </button>
                  {detail.state !== 'event' && (!askEventTitle ? (
                    <button
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-md border border-[var(--color-border)] hover:bg-gray-50 text-left disabled:opacity-50"
                      disabled={busy}
                      onClick={() => setAskEventTitle(true)}
                      data-testid="calendar-make-event"
                    >
                      <CalendarClock className="w-4 h-4 flex-shrink-0 text-slate-500" />
                      <span className="flex-1">Not a client visit: add it as an event</span>
                    </button>
                  ) : (
                    <div className="rounded-md border border-[var(--color-border)] px-3 py-2">
                      <label className="text-xs text-[var(--color-text-secondary)]" htmlFor="cal-event-title">Event name on your PocketChart calendar</label>
                      <div className="flex gap-2 mt-1">
                        <input
                          id="cal-event-title"
                          className="input flex-1"
                          value={eventTitle}
                          maxLength={200}
                          autoFocus
                          onChange={(e) => setEventTitle(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter' && eventTitle.trim()) run(() => window.api.calendarSync.makeEvent(detail.id, eventTitle.trim())); }}
                        />
                        <button
                          className="btn-primary btn-sm"
                          disabled={busy || !eventTitle.trim()}
                          onClick={() => run(() => window.api.calendarSync.makeEvent(detail.id, eventTitle.trim()))}
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  ))}
                  {detail.state === 'pending' && (
                    <button
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-left text-[var(--color-text-secondary)] hover:bg-gray-50 disabled:opacity-50"
                      disabled={busy}
                      onClick={() => run(() => window.api.calendarSync.ignore(detail.id))}
                      data-testid="calendar-ignore"
                    >
                      <EyeOff className="w-4 h-4 flex-shrink-0" />
                      <span className="flex-1">Skip it (don't put it on my PocketChart calendar)</span>
                    </button>
                  )}
                </div>
              )}

              <p className="text-[11px] text-[var(--color-text-secondary)]">
                PocketChart only reads your calendar. If this booking moves or is cancelled there, PocketChart follows.
              </p>
            </div>
          )}

          {state.kind === 'review' && (
            <div className="space-y-4">
              {pending.length === 0 && overlapping.length === 0 && (
                <p className="text-[var(--color-text-secondary)]">Nothing to look at. New calendar bookings show up here when PocketChart can't tell who they're for.</p>
              )}
              {pending.length > 0 && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)] mb-1">Waiting for you ({pending.length})</div>
                  <div className="divide-y divide-[var(--color-border)] border border-[var(--color-border)] rounded-md">
                    {pending.map((r) => (
                      <button
                        key={r.id}
                        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-amber-50"
                        onClick={() => onOpen({ kind: 'event', id: r.id })}
                        data-testid="calendar-review-row"
                      >
                        <div className="w-28 flex-shrink-0 text-xs text-[var(--color-text-secondary)]">
                          {fmtDate(r.start_date)}<br />{fmtTime(r.start_time)}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="truncate font-medium text-[var(--color-text)]">{r.title || '(no title)'}</div>
                          {r.overlaps > 0 && (
                            <div className="text-[11px] text-amber-700 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> Overlaps a visit</div>
                          )}
                        </div>
                        {r.meeting_link && <Video className="w-3.5 h-3.5 text-teal-600 flex-shrink-0" />}
                        <ChevronRight className="w-4 h-4 text-[var(--color-text-secondary)] flex-shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {overlapping.length > 0 && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)] mb-1">Overlapping visits ({overlapping.length})</div>
                  <div className="divide-y divide-[var(--color-border)] border border-amber-300 rounded-md">
                    {overlapping.map((r: any) => (
                      <div key={r.id} className="flex items-center gap-2 px-3 py-2" data-testid="calendar-overlap-row">
                        <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                        <div className="flex-1 min-w-0">
                          <div className="truncate text-[var(--color-text)]">
                            <span className="font-medium">{r.first_name ? `${r.first_name} ${r.last_name || ''}` : (r.title || 'A visit')}</span>
                            {' '}overlaps {r.overlaps === 1 ? 'another visit' : `${r.overlaps} visits`}
                          </div>
                          <div className="text-xs text-[var(--color-text-secondary)]">{fmtDate(r.appt_date)} · {fmtTime(r.appt_time)} · came in from your calendar</div>
                        </div>
                        <button className="btn-secondary btn-sm" onClick={() => { onShowDate(r.appt_date); onClose(); }}>Show</button>
                        <button
                          className="btn-secondary btn-sm inline-flex items-center gap-1"
                          disabled={busy}
                          title="Keep both and stop flagging this one"
                          onClick={() => run(() => window.api.calendarSync.okOverlap(r.id), false)}
                        >
                          <Check className="w-3.5 h-3.5" /> It's fine
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {state.kind === 'event' && (
          <div className="px-4 py-2 border-t border-[var(--color-border)] flex justify-between items-center">
            <button className="text-xs text-[var(--color-primary)] hover:underline" onClick={() => onOpen({ kind: 'review' })}>
              Everything from your calendar
            </button>
            <button className="btn-secondary btn-sm" onClick={onClose}>Close</button>
          </div>
        )}
      </div>
    </div>
  );
}
