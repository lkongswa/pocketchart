import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, CalendarPlus, CheckCircle, ShieldAlert, UserPlus } from 'lucide-react';
import type { Appointment, Client, SentMessage } from '../../shared/types';
import { openAppointmentDoc } from '../utils/appointmentDoc';
import type { DocAction, EvalRow } from '../utils/documentationData';
import { loadDashboard, type DashboardData } from '../utils/dashboardData';
import { MyDayCard, RunningOutCard, TodoBoardCard } from '../components/DashboardCards';
import { ScratchpadCard, TasksCard } from '../components/DashboardWorkspace';
import FaxSendModal from '../components/FaxSendModal';
import SignatureLogModal from '../components/SignatureLogModal';
import ReviewPromptCard from '../components/ReviewPromptCard';
import OnboardingChecklist from '../components/OnboardingChecklist';
import SentMessagesCard from '../components/SentMessagesCard';
import FaxesOutCard from '../components/FaxesOutCard';

/**
 * Dashboard — what you need when you sit down:
 *
 *   My day (today's visits, in columns)   |   To do (board: type × how far along)
 *   Running out   |   My tasks   |   Scratchpad
 *
 * Everything on it opens in one click. Data and rules: utils/dashboardData.ts
 * (which builds on the Documentation page's utils/documentationData.ts).
 */

const BACKUP_REMINDER_DAYS = 7;

type Toast = { msg: string; kind: 'success' | 'error' };

const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [sentMessages, setSentMessages] = useState<SentMessage[]>([]);

  // Backup status in the header: quiet unless a backup is overdue.
  const [backup, setBackup] = useState<{ days: number | null; overdue: boolean; known: boolean }>({ days: null, overdue: false, known: false });
  const [backupFolder, setBackupFolder] = useState<string | null>(null);
  const [quickBackupLoading, setQuickBackupLoading] = useState(false);
  const [quickBackupSuccess, setQuickBackupSuccess] = useState(false);

  const [integrityIssues, setIntegrityIssues] = useState<{ tamperedNotes: number[]; tamperedEvals: number[] } | null>(null);
  const [reviewEligible, setReviewEligible] = useState(false);
  const [reviewMilestone, setReviewMilestone] = useState<string | null>(null);
  const [faxTarget, setFaxTarget] = useState<EvalRow | null>(null);
  const [logTarget, setLogTarget] = useState<EvalRow | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const showToast = (msg: string, kind: Toast['kind'] = 'success') => {
    setToast({ msg, kind });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), kind === 'error' ? 7000 : 4000);
  };

  /** `silent` refreshes in place (a full reload would unmount an open pop-up). */
  const load = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      setData(await loadDashboard());
      setLoadError(false);
    } catch (err) {
      console.error('Failed to load dashboard data:', err);
      if (!silent) setLoadError(true);
    } finally {
      setLoading(false);
    }
    // Receipt for reminders + invoice / intake emails (the card hides when empty).
    try {
      setSentMessages(await window.api.messages.listSent({ limit: 8 }));
    } catch {
      setSentMessages([]);
    }
  };

  useEffect(() => {
    void load();
    void checkBackup();
    void runIntegrityCheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A pop-out window just closed — a note was probably finished or signed there.
  useEffect(() => {
    const off = window.api.appWindows?.onClosed?.(() => { void load(true); });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Review prompt: wait 30 seconds before checking eligibility (don't ambush on launch)
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const result = await window.api.reviewPrompts.checkEligible();
        if (result.eligible) {
          setReviewEligible(true);
          setReviewMilestone(result.milestone);
        }
      } catch {
        // Never break the dashboard over a review prompt
      }
    }, 30000);
    return () => clearTimeout(timer);
  }, []);

  const checkBackup = async () => {
    try {
      const lastBackup = await window.api.settings.get('last_backup_date');
      const folder = await window.api.settings.get('backup_folder');
      setBackupFolder(folder || null);
      if (!lastBackup) {
        // Never backed up — only worth raising once there is something to lose.
        const clients: Client[] = await window.api.clients.list();
        setBackup({ days: null, overdue: clients.length > 0, known: true });
      } else {
        const days = Math.max(0, Math.floor((Date.now() - new Date(lastBackup).getTime()) / 86400000));
        setBackup({ days, overdue: days >= BACKUP_REMINDER_DAYS, known: true });
      }
    } catch {
      // Don't break the dashboard over the backup status
    }
  };

  const handleQuickBackup = async () => {
    try {
      setQuickBackupLoading(true);
      let succeeded = true;
      if (backupFolder) {
        // quickBackup has no cancel path — saves to the designated folder.
        await window.api.backup.quickBackup();
      } else {
        // exportManual returns null when the user cancels the save dialog.
        succeeded = Boolean(await window.api.backup.exportManual());
      }
      if (succeeded) {
        setBackup({ days: 0, overdue: false, known: true });
        setQuickBackupSuccess(true);
        setTimeout(() => setQuickBackupSuccess(false), 5000);
      }
    } catch (err: any) {
      console.error('Quick backup failed:', err);
      if (err?.message?.includes('BACKUP_FOLDER_NOT_FOUND') || err?.message?.includes('BACKUP_FOLDER_NOT_WRITABLE')) {
        navigate('/settings');
      } else {
        showToast('Backup did not finish. Try again from Settings.', 'error');
      }
    } finally {
      setQuickBackupLoading(false);
    }
  };

  const runIntegrityCheck = async () => {
    try {
      const results = await (window as any).api.integrity.runCheck();
      if (results.tamperedNotes.length > 0 || results.tamperedEvals.length > 0) {
        setIntegrityIssues({ tamperedNotes: results.tamperedNotes, tamperedEvals: results.tamperedEvals });
      }
    } catch {
      // Don't break the dashboard over an integrity check
    }
  };

  /** One click → you're in the document (or the fax / signature-log pop-up). */
  const run = (action?: DocAction) => {
    if (!action) return;
    if (action.kind === 'nav') navigate(action.to);
    else if (action.kind === 'appt') void openAppointmentDoc(action.appt, navigate);
    else if (action.kind === 'fax') setFaxTarget(action.evalRow);
    else setLogTarget(action.evalRow);
  };

  const popOut = async (route: string) => {
    try {
      await window.api.appWindows.open(route);
    } catch (err) {
      console.error('Failed to open window:', err);
      showToast('Could not open a new window.', 'error');
    }
  };

  const openCalendar = (date: string) => navigate('/calendar', { state: { date, view: 'week' } });
  const openDocumentation = () => navigate('/documentation');

  // Manual (re)send of an appointment reminder from the upcoming-visits list.
  const handleSendReminder = async (appt: Appointment) => {
    const name = appt.first_name || 'client';
    try {
      const res = await window.api.reminders.sendForAppointment(appt.id);
      if (res.success) {
        const via = res.channel === 'sms' ? ' via text' : res.channel === 'email' ? ' via email' : '';
        showToast(`Reminder sent to ${name}${via}.`);
      } else {
        showToast(res.error || 'Could not send reminder.', 'error');
      }
      await load(true);
    } catch (err: any) {
      showToast(err?.message || 'Could not send reminder.', 'error');
    }
  };

  if (loading && !data) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[400px]">
        <div className="text-[var(--color-text-secondary)]">Loading dashboard...</div>
      </div>
    );
  }

  const todayLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  const backupText = quickBackupLoading ? 'Backing up…'
    : backup.days === null ? 'No backup yet · Back up now'
    : backup.days === 0 ? 'Backed up today'
    : `Last backup ${backup.days} day${backup.days === 1 ? '' : 's'} ago · Back up now`;

  return (
    <div className="p-8 dash">
      {/* Integrity warning (critical security alert — stays full-width up top) */}
      {integrityIssues && (
        <div className="mb-6 flex items-start gap-3 p-4 rounded-lg border border-red-300 bg-red-50 text-sm">
          <ShieldAlert size={20} className="text-red-600 flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-medium text-red-800">
              {integrityIssues.tamperedNotes.length + integrityIssues.tamperedEvals.length} signed document(s) have been modified outside of PocketChart.
            </p>
            <p className="text-red-700 mt-1">
              This may indicate database tampering. Signed documents should only be changed through PocketChart's amendment process. Contact support if you did not make these changes.
            </p>
          </div>
        </div>
      )}

      {quickBackupSuccess && (
        <div className="mb-6 flex items-center gap-3 p-4 rounded-lg border border-emerald-300 bg-emerald-50 text-sm">
          <CheckCircle size={20} className="text-emerald-600 flex-shrink-0" />
          <p className="text-emerald-800 font-medium">Backup completed successfully.</p>
        </div>
      )}

      <OnboardingChecklist />

      <div className="dash-head">
        <h1 className="page-title mb-0">Dashboard</h1>
        <span className="date">{todayLabel}</span>
        {backup.known && (
          <button
            type="button"
            className={`dash-backup ${backup.overdue ? 'overdue' : ''}`}
            onClick={handleQuickBackup}
            disabled={quickBackupLoading}
            title={backupFolder ? `Back up now to ${backupFolder}` : 'Back up now — you choose where to save it'}
          >
            {backup.overdue && <span className="dot" />}
            {backupText}
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={() => navigate('/calendar', { state: { newAppointment: true } })}>
          <CalendarPlus size={16} className="mr-2" />
          Appointment
        </button>
        <button type="button" className="btn-primary" onClick={() => navigate('/clients', { state: { openNewClient: true } })}>
          <UserPlus size={16} className="mr-2" />
          New client
        </button>
      </div>

      {loadError || !data ? (
        <div className="card dash-card">
          <div className="dash-empty">
            Could not load today's visits and documents.{' '}
            <button type="button" className="text-[var(--color-primary)] font-semibold" onClick={() => void load()}>Try again</button>
          </div>
        </div>
      ) : (
        <div className="dash-grid2">
          <MyDayCard
            data={data}
            onRun={run}
            onPop={popOut}
            onCalendar={openCalendar}
            onDocumentation={openDocumentation}
            onSendReminder={handleSendReminder}
          />
          <TodoBoardCard data={data} onRun={run} onPop={popOut} onDocumentation={openDocumentation} />
        </div>
      )}

      <div className="dash-grid3">
        <RunningOutCard items={data?.watch || []} onGo={(to) => navigate(to)} />
        <TasksCard />
        <ScratchpadCard />
      </div>

      {/* Faxes sent lately and signed copies still to come back (renders nothing when empty) */}
      <FaxesOutCard className="mt-4 max-w-3xl" />

      {/* Receipt for reminders + invoice / intake emails (renders nothing when empty) */}
      {sentMessages.length > 0 && (
        <div className="mt-4 max-w-3xl">
          <SentMessagesCard messages={sentMessages} />
        </div>
      )}

      {faxTarget && (
        <FaxSendModal
          isOpen
          onClose={() => setFaxTarget(null)}
          clientId={faxTarget.client_id}
          documentId={faxTarget.id}
          docType="eval"
          referringPhysicianId={faxTarget.referring_physician_id ?? null}
          referringPhysicianName={faxTarget.referring_physician || ''}
          referringFax={faxTarget.referring_fax || ''}
          onSent={(info) => {
            void load(true);
            const who = info.recipientName || info.faxNumber || 'physician';
            showToast(`Fax queued to ${who}. Status will update once the fax service confirms delivery.`);
          }}
        />
      )}
      {logTarget && (
        <SignatureLogModal
          evalId={logTarget.id}
          onClose={() => { setLogTarget(null); void load(true); }}
          onChanged={() => void load(true)}
        />
      )}

      {/* Milestone review prompt — floating popup (bottom-right), unobtrusive */}
      {reviewEligible && reviewMilestone && (
        <ReviewPromptCard milestone={reviewMilestone} onComplete={() => setReviewEligible(false)} />
      )}

      {toast && (
        <div
          role="status"
          className={`fixed bottom-4 right-4 z-[9999] max-w-md flex items-center gap-2 px-4 py-3 rounded-lg shadow-lg text-sm font-medium text-white animate-fade-in ${
            toast.kind === 'success' ? 'bg-emerald-600' : 'bg-red-600'
          }`}
        >
          {toast.kind === 'success' ? <CheckCircle className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
};

export default DashboardPage;
