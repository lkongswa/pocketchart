// Help / Report a problem.
// Tappable pills for common problems + the user's own words + (optional)
// technical details. Never includes patient data: the only free text is what
// the user types, under a plain warning, and the exact report is shown before
// it is sent. See shared/problemReport.ts for what the technical part holds.

import React, { useEffect, useMemo, useState } from 'react';
import { isMac } from '../utils/platform';
import { useLocation, useNavigate } from 'react-router-dom';
import { X, LifeBuoy, RefreshCw, Copy, Check, Mail, ChevronDown, ChevronRight, AlertTriangle, BookOpen } from 'lucide-react';
import { scrubRoute, type ProblemDiagnostics } from '../../shared/problemReport';
import { deliverReport, reportForClipboard, SUPPORT_EMAIL, type DeliveryResult } from '../utils/reportDelivery';

interface Props {
  onClose: () => void;
}

interface SelfHelp {
  text: string;
  action?: { label: string; run: (nav: (to: string) => void) => void; icon?: React.ReactNode };
}

interface Pill {
  id: string;
  label: string;
  help?: SelfHelp;
}

const reload = () => window.location.reload();

const PILLS: Pill[] = [
  { id: 'button', label: "A button doesn't do anything",
    help: { text: 'Reloading often clears it. Anything you typed but did not save on this page will be lost.',
      action: { label: 'Reload PocketChart', run: reload, icon: <RefreshCw size={13} /> } } },
  { id: 'stuck', label: 'Page is stuck loading',
    help: { text: 'Reloading usually fixes this. Anything you typed but did not save on this page will be lost.',
      action: { label: 'Reload PocketChart', run: reload, icon: <RefreshCw size={13} /> } } },
  { id: 'note', label: "Can't save or sign a note" },
  { id: 'fax', label: "Fax didn't send",
    help: { text: 'The Fax page shows each fax and why it failed.',
      action: { label: 'Open Fax page', run: (nav) => nav('/fax') } } },
  { id: 'email', label: "Email or text didn't send",
    help: { text: 'Check that email and texting are still connected in Settings.',
      action: { label: 'Open Settings', run: (nav) => nav('/settings') } } },
  { id: 'pdf', label: 'Printout or PDF looks wrong' },
  { id: 'calendar', label: 'Calendar or appointments' },
  { id: 'billing', label: 'Billing or invoices' },
  { id: 'slow', label: 'App is slow' },
  { id: 'other', label: 'Something else' },
];

// Plain page names for the report. Routes never carry names, only ids, and
// ids are swapped for ":id" by scrubRoute().
function pageName(route: string): string {
  if (route === '/') return 'Dashboard';
  if (/^\/clients\/:id\/note/.test(route)) return 'Note';
  if (/^\/clients\/:id\/eval/.test(route)) return 'Evaluation';
  if (/^\/clients\/:id\/superbill/.test(route)) return 'Superbill';
  if (/^\/clients\/:id/.test(route)) return 'Client chart';
  if (/^\/contract-patients\//.test(route)) return 'Contract patient chart';
  if (/^\/contractor-note/.test(route)) return 'Contract note';
  if (/^\/entities\/:id/.test(route)) return 'Contracted agency';
  const names: Record<string, string> = {
    clients: 'Clients', documentation: 'Documentation', calendar: 'Calendar', billing: 'Billing',
    entities: 'Contracted agencies', vault: 'Vault', fax: 'Fax', 'intake-forms': 'Intake forms',
    mileage: 'Mileage', reports: 'Reports', help: 'Help', settings: 'Settings',
  };
  return names[route.split('/')[1]] ?? 'Other';
}

// Light check on what the user typed: flag things that look like patient details.
function looksLikePatientInfo(text: string): string | null {
  if (/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/.test(text)) return 'a date';
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(text)) return 'an email address';
  if (/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/.test(text)) return 'a phone number';
  if (/\b(dob|d\.o\.b|birthday|born on|mrn|member id|ssn)\b/i.test(text)) return 'patient details';
  return null;
}

export default function ReportProblemModal({ onClose }: Props) {
  const location = useLocation();
  const navigate = useNavigate();
  const [picked, setPicked] = useState<string[]>([]);
  const [words, setWords] = useState('');
  const [includeTech, setIncludeTech] = useState(true);
  const [showFull, setShowFull] = useState(false);
  const [diag, setDiag] = useState<ProblemDiagnostics | null>(null);
  const [copied, setCopied] = useState(false);
  const [sent, setSent] = useState<DeliveryResult | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    window.api.help.getDiagnostics().then(setDiag).catch(() => {});
  }, []);

  // Esc closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const page = useMemo(() => {
    const route = scrubRoute(location.pathname);
    return `${pageName(route)} (${route})`;
  }, [location.pathname]);

  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const pickedPills = PILLS.filter((p) => picked.includes(p.id));
  // One tip per distinct action (two pills can share "Reload").
  const tips = pickedPills.filter((p, i, arr) => p.help &&
    arr.findIndex((q) => q.help?.action?.label === p.help?.action?.label) === i);
  const warn = looksLikePatientInfo(words);
  const canSend = picked.length > 0 || words.trim().length > 0;

  const reportText = useMemo(() => {
    const lines: string[] = [];
    lines.push('PocketChart problem report');
    lines.push('');
    lines.push(`What's going on: ${pickedPills.map((p) => p.label).join('; ') || '(none picked)'}`);
    lines.push('');
    lines.push('What I was trying to do:');
    lines.push(words.trim() || '(left blank)');
    if (includeTech) {
      lines.push('');
      lines.push('--- Technical details (no patient data) ---');
      lines.push(`Version: ${diag?.appVersion ?? 'unknown'}`);
      lines.push(`Computer: ${diag?.os ?? 'unknown'}`);
      lines.push(`Page: ${page}`);
      const errs = diag?.recentErrors ?? [];
      if (errs.length === 0) {
        lines.push('Recent errors: none');
      } else {
        lines.push('Recent errors:');
        for (const e of errs) {
          const t = new Date(e.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
          lines.push(`  ${t}  ${e.where}: ${e.message}`);
        }
      }
    }
    return lines.join('\n');
  }, [pickedPills, words, includeTech, diag, page]);

  const subject = `PocketChart problem: ${pickedPills.map((p) => p.label).join(', ') || 'see details'}`.slice(0, 120);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reportForClipboard({ subject, body: reportText }));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked: user can still select the text */ }
  };

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    try {
      setSent(await deliverReport({ subject, body: reportText }));
    } catch {
      setSent({ ok: false, message: `That didn't work. Copy the report and email it to ${SUPPORT_EMAIL}.` });
    } finally {
      setSending(false);
    }
  };

  const errCount = diag?.recentErrors.length ?? 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative bg-[var(--color-surface)] rounded-xl shadow-xl w-full max-w-lg mx-4 max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="card-head modal-head flex items-center justify-between px-5 py-3.5 border-b border-[var(--color-border)]">
          <div className="flex items-center gap-2">
            <LifeBuoy className="w-5 h-5 text-[var(--color-primary)]" />
            <h2 className="text-base font-semibold text-[var(--color-text)]">Something not working?</h2>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-gray-100 transition-colors" aria-label="Close">
            <X className="w-5 h-5 text-[var(--color-text-secondary)]" />
          </button>
        </div>

        {sent ? (
          <div className="p-6 space-y-4 text-center">
            <Mail className="w-10 h-10 text-[var(--color-primary)] mx-auto" />
            <div>
              <h3 className="text-base font-semibold text-[var(--color-text)]">
                {sent.ok ? 'Your email should be open' : 'Almost there'}
              </h3>
              <p className="text-sm text-[var(--color-text-secondary)] mt-1">{sent.message}</p>
            </div>
            <div className="text-xs text-[var(--color-text-secondary)] bg-gray-50 border border-[var(--color-border)] rounded-lg p-3 text-left">
              Nothing opened? Copy the report and email it to <b className="text-[var(--color-text)]">{SUPPORT_EMAIL}</b>.
            </div>
            <div className="flex justify-center gap-2">
              <button className="btn-secondary flex items-center gap-1.5" onClick={copy}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? 'Copied' : 'Copy report'}
              </button>
              <button className="btn-primary" onClick={onClose}>Done</button>
            </div>
          </div>
        ) : (
          <>
            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Pills */}
              <div>
                <p className="text-sm font-medium text-[var(--color-text)] mb-2">What's going on? <span className="font-normal text-[var(--color-text-secondary)]">Pick any.</span></p>
                <div className="flex flex-wrap gap-1.5">
                  {PILLS.map((p) => {
                    const on = picked.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggle(p.id)}
                        aria-pressed={on}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                          on
                            ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]'
                            : 'bg-[var(--color-surface)] text-[var(--color-text)] border-[var(--color-border)] hover:border-[var(--color-primary)]/60'
                        }`}
                      >
                        {on && <Check size={11} className="inline -mt-0.5 mr-1" />}
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quick self-help */}
              {tips.length > 0 && (
                <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 space-y-2">
                  <p className="text-xs font-semibold text-sky-900">Try this first</p>
                  {tips.map((p) => (
                    <div key={p.id} className="flex items-center gap-3">
                      <p className="text-xs text-sky-900 flex-1">{p.help!.text}</p>
                      {p.help!.action && (
                        <button
                          type="button"
                          className="flex-shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white border border-sky-300 text-sky-800 hover:bg-sky-100"
                          onClick={() => { p.help!.action!.run((to) => { navigate(to); onClose(); }); }}
                        >
                          {p.help!.action.icon}
                          {p.help!.action.label}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Their words */}
              <div>
                <label className="text-sm font-medium text-[var(--color-text)] block mb-1.5" htmlFor="report-words">
                  What were you trying to do?
                </label>
                <textarea
                  id="report-words"
                  className="textarea w-full"
                  rows={4}
                  placeholder="For example: I clicked Sign on a progress note and nothing happened."
                  value={words}
                  onChange={(e) => setWords(e.target.value)}
                />
                <p className={`text-xs mt-1 flex items-start gap-1 ${warn ? 'text-amber-700' : 'text-[var(--color-text-secondary)]'}`}>
                  {warn && <AlertTriangle size={13} className="flex-shrink-0 mt-px" />}
                  {warn
                    ? `This looks like it has ${warn}. Please take out anything about a patient.`
                    : 'Please leave out patient names, birthdays and anything from a chart.'}
                </p>
              </div>

              {/* What gets sent */}
              <div className="rounded-lg border border-[var(--color-border)] p-3 space-y-2">
                <label className="flex items-start gap-2 text-sm text-[var(--color-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={includeTech}
                    onChange={(e) => setIncludeTech(e.target.checked)}
                  />
                  <span>
                    Include technical details
                    <span className="block text-xs text-[var(--color-text-secondary)]">
                      PocketChart version, {isMac ? 'macOS' : 'Windows'} version, which page you're on
                      {errCount > 0 ? `, and ${errCount} recent error${errCount > 1 ? 's' : ''}` : ''}.
                      Names, dates and numbers are taken out. No patient data.
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  className="flex items-center gap-1 text-xs text-[var(--color-primary)] hover:underline"
                  onClick={() => setShowFull((s) => !s)}
                >
                  {showFull ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  See exactly what gets sent
                </button>
                {showFull && (
                  <pre className="text-[11px] leading-snug whitespace-pre-wrap bg-gray-50 border border-[var(--color-border)] rounded-md p-2.5 max-h-48 overflow-auto text-[var(--color-text-secondary)] select-text">
                    {reportForClipboard({ subject, body: reportText })}
                  </pre>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center gap-2 px-5 py-3 border-t border-[var(--color-border)]">
              <button
                type="button"
                className="flex items-center gap-1 text-xs text-[var(--color-text-secondary)] hover:text-[var(--color-primary)]"
                onClick={() => { navigate('/help'); onClose(); }}
              >
                <BookOpen size={13} /> Help guide
              </button>
              <div className="flex-1" />
              <button type="button" className="btn-secondary flex items-center gap-1.5" onClick={copy} disabled={!canSend}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? 'Copied' : 'Copy report'}
              </button>
              <button type="button" className="btn-primary flex items-center gap-1.5" onClick={send} disabled={!canSend || sending}>
                <Mail size={14} />
                Email it to us
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
