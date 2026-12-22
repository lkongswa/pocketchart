import React, { useEffect, useState, useCallback } from 'react';
import { isMac } from '../utils/platform';
import { CalendarClock, CheckCircle, CheckCircle2, AlertTriangle, RefreshCw, Upload, Loader2, ChevronDown, ChevronRight } from 'lucide-react';
import type { CalendarSyncStatus, CalendarSyncSummary } from '../../shared/types';
import { syncToast } from '../utils/calendarSyncMessage';

/**
 * Settings → Calendar import. Paste Google Calendar's "Secret address in iCal format" (or any
 * calendar's iCal address) once; PocketChart reads it every few minutes while it's open. One way
 * only: nothing is ever written back. A one-off .ics file import uses the same rules.
 */

const cleanError = (err: any) =>
  (err?.message || 'That didn\'t work.').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function when(iso: string | null): string {
  if (!iso) return 'never';
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function summaryLine(s: CalendarSyncSummary | null | undefined, found?: number): string {
  if (!s) return found !== undefined ? `Found ${found} timed ${found === 1 ? 'event' : 'events'}.` : '';
  const parts: string[] = [];
  if (s.autoVisits) parts.push(`${s.autoVisits} added as visits (guest email matched a client)`);
  if (s.linkedExisting) parts.push(`${s.linkedExisting} matched visits already here`);
  if (s.newPending) parts.push(`${s.newPending} waiting for you on the calendar`);
  if (s.updated) parts.push(`${s.updated} updated`);
  if (s.cancelled) parts.push(`${s.cancelled} cancelled`);
  if (!parts.length) parts.push('nothing new');
  return `${found !== undefined ? `Found ${found} timed ${found === 1 ? 'event' : 'events'}: ` : ''}${parts.join(', ')}.`;
}

export default function CalendarImportSettings() {
  const [status, setStatus] = useState<CalendarSyncStatus | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState<'' | 'connect' | 'sync' | 'file' | 'disconnect'>('');
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [showHow, setShowHow] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  // A toast in the corner, so a click on Check now (far from the message line) visibly does something.
  const [toast, setToast] = useState<{ msg: string; kind: 'success' | 'error' } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);
  // Every result goes to the toast; errors also stay on the page.
  const say = (kind: 'ok' | 'error', text: string) => {
    setMessage({ kind, text });
    setToast({ msg: text, kind: kind === 'ok' ? 'success' : 'error' });
  };

  const load = useCallback(async () => {
    try { setStatus(await window.api.calendarSync.status()); } catch { /* shown as not connected */ }
  }, []);

  useEffect(() => {
    load();
    return window.api.calendarSync.onChanged(() => { load(); });
  }, [load]);

  const connect = async () => {
    setBusy('connect');
    setMessage(null);
    try {
      const r = await window.api.calendarSync.connect(url);
      setStatus(r);
      setUrl('');
      say('ok', `Connected${r.calendarName ? ` to "${r.calendarName}"` : ''}. ${summaryLine(r.summary, r.eventsFound)}`);
    } catch (err) {
      say('error', cleanError(err));
    } finally {
      setBusy('');
    }
  };

  const syncNow = async () => {
    setBusy('sync');
    setMessage(null);
    try {
      const r = await window.api.calendarSync.syncNow();
      setStatus(r);
      const t = syncToast(r);
      say(t.kind === 'success' ? 'ok' : 'error', t.msg);
    } catch (err) {
      say('error', cleanError(err));
    } finally {
      setBusy('');
    }
  };

  const importFile = async () => {
    setBusy('file');
    setMessage(null);
    try {
      const r = await window.api.calendarSync.importFile();
      if (!r.canceled) say('ok', `Imported ${r.fileName}. ${summaryLine(r.summary, r.eventsFound)}`);
      await load();
    } catch (err) {
      say('error', cleanError(err));
    } finally {
      setBusy('');
    }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    setMessage(null);
    try {
      setStatus(await window.api.calendarSync.disconnect());
      setConfirmDisconnect(false);
      say('ok', 'Disconnected. Visits and events already on your calendar stay.');
    } catch (err) {
      say('error', cleanError(err));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-4 text-sm" data-testid="calendar-import-settings">
      <p className="text-[var(--color-text-secondary)]">
        Bring bookings from Google Calendar (or Outlook, Apple, Calendly) into PocketChart. PocketChart only
        <strong> reads</strong> your calendar: it never adds, changes or deletes anything there.
      </p>

      {status?.connected ? (
        <div className="rounded-lg border border-[var(--color-border)] p-3 space-y-2">
          <div className="flex items-start gap-2">
            {status.lastError
              ? <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 flex-shrink-0" />
              : <CheckCircle className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0" />}
            <div className="flex-1 min-w-0">
              <div className="font-medium text-[var(--color-text)]">
                Connected{status.calendarName ? `: ${status.calendarName}` : ''}
              </div>
              <div className="text-xs text-[var(--color-text-secondary)]">
                Address {status.urlMasked} · last read {when(status.lastSuccessAt)} · checks every 5 minutes while PocketChart is open
              </div>
              {status.lastError && <div className="text-xs text-amber-700 mt-1">{status.lastError}</div>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary btn-sm inline-flex items-center gap-1" onClick={syncNow} disabled={!!busy}>
              {busy === 'sync' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Check now
            </button>
            {!confirmDisconnect ? (
              <button className="btn-secondary btn-sm" onClick={() => setConfirmDisconnect(true)} disabled={!!busy}>Disconnect</button>
            ) : (
              <span className="inline-flex items-center gap-2 text-xs">
                Stop reading this calendar? Visits already made stay.
                <button className="btn-secondary btn-sm text-red-600" onClick={disconnect} disabled={!!busy}>Disconnect</button>
                <button className="btn-secondary btn-sm" onClick={() => setConfirmDisconnect(false)}>Keep</button>
              </span>
            )}
          </div>
          <div className="pt-1 border-t border-[var(--color-border)]">
            <label className="text-xs text-[var(--color-text-secondary)]" htmlFor="cal-feed-url-replace">Replace the address (after resetting it in Google)</label>
            <div className="flex gap-2 mt-1">
              <input
                id="cal-feed-url-replace"
                type="password"
                className="input flex-1"
                placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics"
                value={url}
                autoComplete="off"
                onChange={(e) => setUrl(e.target.value)}
              />
              <button className="btn-secondary btn-sm" onClick={connect} disabled={!url.trim() || !!busy}>
                {busy === 'connect' ? 'Checking…' : 'Replace'}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <label className="label" htmlFor="cal-feed-url">Your calendar's secret iCal address</label>
          <div className="flex gap-2">
            <input
              id="cal-feed-url"
              type="password"
              className="input flex-1"
              placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics"
              value={url}
              autoComplete="off"
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && url.trim()) connect(); }}
              data-testid="calendar-feed-url"
            />
            <button className="btn-primary btn-sm inline-flex items-center gap-1" onClick={connect} disabled={!url.trim() || !!busy} data-testid="calendar-connect">
              {busy === 'connect' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarClock className="w-3.5 h-3.5" />} Connect
            </button>
          </div>
          <p className="text-xs text-[var(--color-text-secondary)]">
            This address works like a password: anyone who has it can see your whole calendar. PocketChart stores it encrypted on this computer.
          </p>
        </div>
      )}

      <button className="flex items-center gap-1 text-xs text-[var(--color-primary)] hover:underline" onClick={() => setShowHow((v) => !v)}>
        {showHow ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />} Where do I find the address in Google Calendar?
      </button>
      {showHow && (
        <ol className="list-decimal ml-5 space-y-1 text-xs text-[var(--color-text-secondary)]">
          <li>Open Google Calendar on a computer and click the gear → <strong>Settings</strong>.</li>
          <li>On the left, under <strong>Settings for my calendars</strong>, click the calendar your bookings go to.</li>
          <li>Scroll to <strong>Integrate calendar</strong> and copy <strong>Secret address in iCal format</strong>.</li>
          <li>Paste it above and click Connect.</li>
          <li>If the secret address is missing on a work account, your Google Workspace admin has turned off calendar sharing.</li>
          <li>If the address ever gets out, click <strong>Reset</strong> next to it in Google, then paste the new one here.</li>
        </ol>
      )}

      <div className="rounded-lg bg-gray-50 p-3 text-xs text-[var(--color-text-secondary)] space-y-1">
        <div className="font-medium text-[var(--color-text)]">What happens to each booking</div>
        <div>• A guest whose email matches a client: added as a visit for that client by itself (or matched to their visit already here).</div>
        <div>• Anything else shows as a dashed card on your calendar. Click it to make it a visit, add it as a non-client event, or skip it.</div>
        <div>• Moved or cancelled in your calendar: PocketChart follows, unless you've already written the note.</div>
        <div>• Overlaps another visit: flagged so you can sort it out. Nothing is dropped.</div>
        <div>• Video links (Google Meet, Zoom, …) come along, so the visit gets a Join button and reminders include the link.</div>
        <div>• All-day events (holidays, out of office) are skipped.</div>
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={status?.notify ?? true}
          onChange={async (e) => setStatus(await window.api.calendarSync.setNotify(e.target.checked))}
        />
        Show a {isMac ? 'Mac' : 'Windows'} notification when a booking needs a look (no names or times are shown)
      </label>

      <div className="pt-2 border-t border-[var(--color-border)]">
        <div className="font-medium text-[var(--color-text)] mb-1">One-time import from a file</div>
        <p className="text-xs text-[var(--color-text-secondary)] mb-2">
          Have an exported calendar file (.ics)? Import it once; the same rules apply. Importing it again won't make duplicates.
        </p>
        <button className="btn-secondary btn-sm inline-flex items-center gap-1" onClick={importFile} disabled={!!busy} data-testid="calendar-import-file">
          {busy === 'file' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} Import a .ics file…
        </button>
      </div>

      {message && (
        <p className={`text-xs ${message.kind === 'ok' ? 'text-emerald-700' : 'text-red-600'}`} data-testid="calendar-import-message">{message.text}</p>
      )}

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-[9999] flex items-center gap-2 px-4 py-3 rounded-lg shadow-lg text-sm font-medium text-white animate-fade-in max-w-md ${
            toast.kind === 'success' ? 'bg-emerald-600' : 'bg-red-600'
          }`}
          role="status"
          data-testid="calendar-import-toast"
        >
          {toast.kind === 'success' ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" /> : <AlertTriangle className="w-4 h-4 flex-shrink-0" />}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
