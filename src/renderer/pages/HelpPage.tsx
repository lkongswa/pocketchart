import React, { useEffect, useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSectionColor } from '../hooks/useSectionColor';
import {
  HelpCircle,
  Check,
  Download,
  ExternalLink,
  Users,
  Calendar,
  FileText,
  ClipboardList,
  Target,
  Settings,
  Receipt,
  Search,
  Shield,
  FolderOpen,
  BookOpen,
  HardDrive,
  ChevronDown,
  DollarSign,
  Car,
  FileSpreadsheet,
  MessageSquare,
  Briefcase,
  CheckSquare,
  Scale,
  MessageCircle,
  Key,
} from 'lucide-react';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface HelpSectionData {
  id: string;
  icon: React.ReactNode;
  title: string;
  keywords: string[];          // extra terms the search can match on
  content: React.ReactNode;
}

/* ------------------------------------------------------------------ */
/*  Reusable styled helpers                                            */
/* ------------------------------------------------------------------ */

const B = ({ children }: { children: React.ReactNode }) => (
  <span className="text-sm font-medium text-[var(--color-text)]">{children}</span>
);

/** The picture guide on the website: connecting fax, email, texts and card payments. */
const GUIDE_URL = 'https://pocketchart.app/#setup';

function GuideBanner() {
  return (
    <div className="help-guide mb-6">
      <div className="flex-1 min-w-0">
        <h2>Quick start guide</h2>
        <p>Connect fax, email, text reminders and card payments. Follow the pictures, one step at a time.</p>
      </div>
      <div className="text-center">
        <button type="button" onClick={() => window.api.shell.openExternal(GUIDE_URL)}>
          Open the guide <ExternalLink size={18} aria-hidden="true" />
        </button>
        <small>Opens in your web browser</small>
      </div>
    </div>
  );
}

type StartStatus = Partial<Record<'practiceSetUp' | 'pinSet' | 'hasClient' | 'hasSignedNote' | 'hasBackup', boolean>>;

const START_STEPS: Array<{ done: keyof StartStatus; title: string; text: string; button: string; to: string; state?: object }> = [
  { done: 'practiceSetUp', title: 'Add your practice details', text: 'Your practice name and NPI print on your notes, superbills and invoices.', button: 'Open Settings', to: '/settings?section=practice-info' },
  { done: 'pinSet', title: 'Set a PIN', text: 'It locks PocketChart when you step away from your computer.', button: 'Set a PIN', to: '/settings?section=security' },
  { done: 'hasClient', title: 'Add your first client', text: 'Then book their visit on the Calendar.', button: 'Add a client', to: '/clients', state: { openNewClient: true } },
  { done: 'hasSignedNote', title: 'Write and sign a note', text: 'Press New Note next to a client. Signing locks the note.', button: 'Open Clients', to: '/clients' },
  { done: 'hasBackup', title: 'Make a backup', text: 'It saves your charts, notes, billing and uploaded documents in one file.', button: 'Back up', to: '/settings?section=backup-export' },
];

const PLACES: Array<{ title: string; color: string; items: Array<[string, string]> }> = [
  { title: 'Clinical', color: '#14b8a6', items: [['Dashboard', '/'], ['Clients', '/clients'], ['Calendar', '/calendar'], ['Documentation', '/documentation'], ['Intake Forms', '/intake-forms']] },
  { title: 'Business', color: '#2563eb', items: [['Billing', '/billing'], ['Fax Center', '/fax'], ['Contracted Agencies', '/entities'], ['Mileage', '/mileage'], ['Year-End Summary', '/reports']] },
  { title: 'Professional', color: '#8b5cf6', items: [['My Vault', '/vault']] },
];

const DASHBOARD_PARTS: Array<[string, string]> = [
  ['My day', "Today's visits"],
  ['To do', 'Notes, evaluations, recerts and progress reports to write or sign'],
  ['Running out', 'Authorizations, MD orders and charts about to lapse'],
  ['My tasks', 'Your own list'],
  ['Scratchpad', 'Quick notes to yourself'],
];

const START_WORDS = [
  'getting started welcome onboarding first launch setup navigation sidebar pin checklist dashboard',
  ...START_STEPS.map((x) => `${x.title} ${x.text}`),
  ...PLACES.map((x) => `${x.title} ${x.items.map(([label]) => label).join(' ')}`),
  ...DASHBOARD_PARTS.map((x) => x.join(' ')),
].join(' ').toLowerCase();

/** The first things to do, where things are, and what the Dashboard shows. */
function GettingStarted() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<StartStatus>({});
  const [checklistShown, setChecklistShown] = useState(false);
  useEffect(() => { window.api.onboarding.getStatus().then(setStatus).catch(() => {}); }, []);
  const next = START_STEPS.find((x) => !status[x.done]);

  return (
    <section className="mb-8">
      <div className="card overflow-hidden">
      <h2 className="card-head">Getting started</h2>
      <ol className="help-steps">
        {START_STEPS.map((x, i) => (
          <li key={x.title} className={status[x.done] ? 'done' : undefined}>
            <span className="help-num">{status[x.done] ? <Check size={18} aria-label="Done" /> : i + 1}</span>
            <div className="flex-1 min-w-0">
              <h3>{x.title}</h3>
              <p>{x.text}</p>
            </div>
            <button type="button" className={x === next ? 'btn-primary' : 'btn-secondary'} onClick={() => navigate(x.to, { state: x.state })}>{x.button}</button>
          </li>
        ))}
      </ol>
      </div>
      <p className="text-sm text-[var(--color-text-secondary)] mt-3">
        Your records stay on this computer. Nothing leaves it unless you send it or connect a service.
      </p>

      <div className="card mt-5 p-5">
        <h3 className="card-head">Where things are</h3>
        <div className="grid grid-cols-3 gap-6 mt-3">
          {PLACES.map((group) => (
            <div key={group.title} className="border-t-[3px] pt-2" style={{ borderColor: group.color }}>
              <h4 className="text-sm font-semibold mb-1">{group.title}</h4>
              {group.items.map(([label, to]) => (
                <button key={to} type="button" className="help-place" onClick={() => navigate(to)}>{label}</button>
              ))}
            </div>
          ))}
        </div>
        <h3 className="sub-head mt-6 text-sm font-bold">What the Dashboard shows</h3>
        <dl className="help-dl mt-2">
          {DASHBOARD_PARTS.map(([name, text]) => <React.Fragment key={name}><dt>{name}</dt><dd>{text}</dd></React.Fragment>)}
        </dl>
        <button
          type="button"
          className="mt-4 text-sm text-[var(--color-primary)] hover:underline inline-flex items-center gap-1.5"
          onClick={async () => {
            await window.api.settings.set('onboarding_checklist_dismissed', 'false');
            await window.api.settings.set('onboarding_checklist_all_done_seen', 'false');
            setChecklistShown(true);
          }}
        >
          <CheckSquare className="w-4 h-4" />
          {checklistShown ? 'The checklist is back on your Dashboard' : 'Show the setup checklist on my Dashboard'}
        </button>
      </div>
    </section>
  );
}

/** One topic: a row that opens to show its text. */
function HelpTopic({ section, startOpen }: { section: HelpSectionData; startOpen: boolean }) {
  const [isOpen, setIsOpen] = useState(startOpen);
  return (
    <div>
      <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className="help-row">
        {section.icon}
        <span className="flex-1">{section.title}</span>
        <ChevronDown className={`w-4 h-4 text-[var(--color-text-secondary)] transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      {isOpen && <div className="help-body">{section.content}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  All help sections                                                  */
/* ------------------------------------------------------------------ */

const allSections: HelpSectionData[] = [
  /* 2 — Licensing & Device Limits ----------------------------------- */
  {
    id: 'licensing-devices',
    icon: <Key className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Licensing & Device Limits',
    keywords: ['license', 'activation', 'device', 'limit', 'deactivate', 'key', 'pro', 'basic', 'subscription'],
    content: (
      <>
        <p>
          PocketChart requires a license key to unlock features. You can purchase a license
          from our website and activate it in <B>Settings → License & Activation</B>.
        </p>

        <p className="font-medium text-[var(--color-text)] mt-3">Device limits</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            Your license key can be active on up to <B>2 devices</B> at a time (for example,
            your office computer and a laptop).
          </li>
          <li>
            To move PocketChart to a new device, go to <B>Settings → License & Activation →
            Deactivate This Device</B> on the old computer first. This frees up an activation slot
            for the new one.
          </li>
          <li>
            If you no longer have access to an old device (lost, broken, or replaced),
            contact <B>support@pocketchart.app</B> and we can reset your activation remotely.
          </li>
        </ul>

        <p className="font-medium text-[var(--color-text)] mt-3">One version, everything included</p>
        <p>
          PocketChart comes as a single version. Your license — and the 6-month free trial —
          includes every feature: documentation, calendar, billing & invoices, contracted
          agencies, compliance tracking, My Vault, mileage tracking, communication
          log, and year-end summary.
        </p>

        <p className="font-medium text-[var(--color-text)] mt-3">Uninstalling without deactivating</p>
        <p>
          If you uninstall PocketChart or replace your computer without deactivating first,
          the activation slot stays consumed. You can either: (a) reinstall PocketChart on
          the old machine and deactivate through Settings, or (b) email{' '}
          <B>support@pocketchart.app</B> and we will reset your activation remotely.
        </p>
      </>
    ),
  },

  /* 3 — Security & Privacy ---------------------------------------- */
  {
    id: 'security-privacy',
    icon: <Shield className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Security, Privacy & Your Responsibilities',
    keywords: ['hipaa', 'pin', 'lock', 'password', 'timeout', 'auto-lock', 'privacy', 'encryption', 'backup', 'compliance', 'delete', 'soft delete', 'retention'],
    content: (
      <>
        <p>
          PocketChart stores all data locally on your device. While PocketChart provides tools to
          help protect client information, <B>you are ultimately responsible</B> for ensuring your
          use of this software complies with HIPAA, state regulations, and your organization's
          policies.
        </p>

        <p className="font-medium text-[var(--color-text)] mt-3">What PocketChart does:</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            <B>PIN Protection</B> — Set a 4-digit PIN in <B>Settings &gt; Security</B> to prevent
            unauthorized access when you step away from your computer.
          </li>
          <li>
            <B>Auto-Lock</B> — Configure an inactivity timeout (5, 10, 15, or 30 minutes) so
            PocketChart automatically locks itself and requires the PIN to re-enter.
          </li>
          <li>
            <B>Quick Lock</B> — Click the <B>PocketChart logo</B> in the sidebar (or press{' '}
            <B>Ctrl+L</B>) to instantly lock the app. The logo shows a lock icon on hover as
            a visual cue.
          </li>
          <li>
            <B>Data Retention</B> — When you delete a client, note, evaluation, goal, document, or
            appointment, PocketChart performs a <B>soft delete</B>. The record is hidden from the
            interface but retained in the database to comply with HIPAA record-retention guidelines
            (typically 6–7 years). Records are never permanently erased.
          </li>
          <li>
            <B>Signed Notes & Evaluations</B> — Once signed, clinical documentation is locked.
            Anything changed afterwards goes through <B>Amend</B>, which needs a reason and a
            new signature. The document then says at the bottom that it was amended, when, by
            whom and what changed, the version signed before is kept, and the amendment is
            recorded in the audit trail.
          </li>
          <li>
            <B>Local Storage</B> — Your database never leaves your machine unless you choose to
            place it in a cloud-synced folder.
          </li>
          <li>
            <B>No built-in encryption</B> — PocketChart does <B>not</B> encrypt its database or
            its backup files. The PIN keeps people out of the app, but the files on your computer
            are only as protected as the computer itself. Turn on full-disk encryption (see
            Device Security below).
          </li>
          <li>
            <B>PIN Recovery</B> — If you forget your PIN, click <B>Forgot PIN?</B> on the lock
            screen. PocketChart will create a recovery file in your data folder. Open the file,
            copy the 8-character code, and enter it to reset your PIN. This proves you have access
            to the computer's file system (the same level of access as the data itself). The code
            expires after 15 minutes.
          </li>
        </ul>

        <p className="font-medium text-[var(--color-text)] mt-3">What you are responsible for:</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            <B>Device Security</B> — Use a strong Windows/Mac login password, enable full-disk
            encryption (BitLocker on Windows, FileVault on Mac), and keep your operating system
            up to date. Full-disk encryption is what protects your client records if the
            computer is lost or stolen.
          </li>
          <li>
            <B>Regular Backups</B> — Use <B>Settings &gt; Backup & Export &gt; Export Database</B> on
            a regular schedule. Store backups in a secure, HIPAA-appropriate location.
          </li>
          <li>
            <B>Physical Security</B> — Do not leave your computer unattended and unlocked in public
            or shared spaces. Enable the auto-lock timeout.
          </li>
          <li>
            <B>Network Awareness</B> — If you place your data folder on a cloud drive (Google Drive,
            OneDrive, Dropbox) for backup, ensure your cloud account uses strong credentials and
            two-factor authentication. Understand that the data will then reside on that cloud
            provider's servers.
          </li>
          <li>
            <B>Compliance</B> — Consult your compliance officer, legal counsel, or professional
            association to confirm your overall workflow meets all applicable regulations.
          </li>
        </ul>

        <p className="font-medium text-[var(--color-text)] mt-3">Cloud backup guidance:</p>
        <p>
          PocketChart stores all data on your computer and never sends clinical data to external
          servers. If you want to back up your data to a cloud service, you may choose to place
          your PocketChart data folder inside a cloud-synced directory. Before doing so:
        </p>
        <ul className="list-disc list-inside space-y-1.5 ml-1 mt-1.5">
          <li>
            Your cloud provider must support HIPAA compliance (Google Workspace, Dropbox Business,
            Microsoft 365 Business, or similar business-tier plans).
          </li>
          <li>
            You must sign a <B>Business Associate Agreement (BAA)</B> with your cloud provider
            through their admin console.
          </li>
          <li>
            Apple iCloud does <B>not</B> support BAAs and should not be used to store clinical data.
          </li>
          <li>
            Free-tier cloud accounts (personal Gmail, free Dropbox, etc.) cannot be HIPAA-compliant.
          </li>
          <li>
            PocketChart will detect cloud-synced folders and provide guidance, but ultimately
            compliance is your responsibility.
          </li>
        </ul>

        <p className="font-medium text-[var(--color-text)] mt-3">Export security note:</p>
        <p>
          When you export PDFs, superbills, CMS-1500 forms, or database backups, these files are
          saved outside the PocketChart database. If your data folder is synced to a cloud service,
          exported files will also be synced. Ensure any location where you save exports meets the
          same HIPAA compliance standards as your main data storage.
        </p>
      </>
    ),
  },

  /* 3 — Regulatory Compliance & Direct Access ---------------------- */
  {
    id: 'regulatory-compliance',
    icon: <Scale className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Regulatory Compliance & Direct Access',
    keywords: ['direct access', 'referral', 'regulation', 'state law', 'practice act', 'physician', 'prescription', 'disclaimer', 'liability', 'compliance', 'payer', 'licensure'],
    content: (
      <>
        <p>
          PocketChart includes a <B>compliance engine</B> that checks your state's direct-access rules
          based on your discipline and practice state. When a referral may be required, PocketChart
          displays a prompt to help you stay on track.
        </p>

        <div className="mt-3 p-3 rounded-lg border border-amber-200 bg-amber-50/60">
          <p className="font-medium text-amber-800 text-sm mb-2">Important Disclaimer</p>
          <p className="text-amber-900 text-xs leading-relaxed">
            PocketChart's compliance prompts and direct-access rules are provided as
            <B> informational guidance only</B> and do not constitute legal advice. State practice
            acts, payer requirements, and direct-access regulations change frequently and vary by
            state, discipline, setting, and payer. <B>You are solely responsible</B> for verifying
            that your practice complies with all applicable state laws, licensure board requirements,
            payer contracts, and institutional policies. PocketChart makes no warranty that its
            built-in rules are current, complete, or applicable to your specific situation.
          </p>
        </div>

        <p className="font-medium text-[var(--color-text)] mt-3">What PocketChart does:</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            <B>State-based referral prompts</B> — Based on your state and discipline, PocketChart
            alerts you when a physician referral or order may be required before initiating treatment.
          </li>
          <li>
            <B>Compliance tracking</B> — Track visit limits, progress report intervals, and
            recertification deadlines per client.
          </li>
          <li>
            <B>Physician order tracking</B> — Monitor whether a current physician order is on file
            and when it needs to be renewed.
          </li>
          <li>
            <B>Conservative defaults</B> — When PocketChart is unsure about a state's rules, it
            defaults to requiring a referral to err on the side of caution.
          </li>
        </ul>

        <p className="font-medium text-[var(--color-text)] mt-3">What you are responsible for:</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            <B>Verifying state regulations</B> — Check your state's current practice act and any
            recent legislative changes that may affect direct-access rules.
          </li>
          <li>
            <B>Payer-specific requirements</B> — Some payers (e.g., Medicare, Medicaid, certain
            private insurers) have referral or authorization requirements that go beyond state law.
            These are your responsibility to follow.
          </li>
          <li>
            <B>Scope of practice</B> — Ensure you are practicing within the scope defined by your
            state licensure board and professional credentials.
          </li>
          <li>
            <B>Institutional policies</B> — If you work within a facility or agency, their policies
            may impose additional requirements beyond state and payer rules.
          </li>
          <li>
            <B>Consulting legal counsel</B> — For questions about specific regulatory situations,
            consult a healthcare attorney or your professional licensing board.
          </li>
        </ul>
      </>
    ),
  },

  /* 4 — Your Data: Backups, Uninstall & Reinstall ------------------ */
  {
    id: 'data-backup-uninstall',
    icon: <HardDrive className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Your Data: Backups, Uninstall & Reinstall',
    keywords: ['uninstall', 'reinstall', 'backup', 'restore', 'data', 'move', 'new computer', 'transfer', 'lost', 'where', 'folder', 'database', 'appdata', 'cloud', 'recovery'],
    content: (
      <>
        <p>
          Your PocketChart database and uploaded documents are stored in a <B>separate data folder</B> on
          your computer — they are <B>not</B> inside the PocketChart application itself. This means your
          data is safe even if the app is uninstalled.
        </p>

        <p className="font-medium text-[var(--color-text)] mt-3">Where is my data?</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            By default, your data is stored in your system's app-data folder (on Windows, typically{' '}
            <B>C:\Users\YourName\AppData\Roaming\PocketChart</B>).
          </li>
          <li>
            You can see (and change) the exact location anytime in <B>Settings &gt; Data Storage</B>.
          </li>
          <li>
            If you moved your data to a custom folder or a cloud-synced folder (Google Drive, OneDrive,
            Dropbox), your data lives in that location instead.
          </li>
        </ul>

        <p className="font-medium text-[var(--color-text)] mt-3">What happens if I uninstall PocketChart?</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            <B>Your data is NOT deleted.</B> Uninstalling only removes the application files. Your
            database, client documents, and settings remain untouched in the data folder.
          </li>
          <li>
            When you reinstall PocketChart, it automatically finds your existing data in the default
            location and picks up right where you left off.
          </li>
          <li>
            If you had moved your data to a custom location, go to <B>Settings &gt; Data Storage</B>{' '}
            after reinstalling and point PocketChart to that folder again.
          </li>
        </ul>

        <p className="font-medium text-[var(--color-text)] mt-3">Moving to a new computer</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            Use <B>Settings &gt; Backup & Export &gt; Export Database</B> to create a .pcbackup file
            on your old computer. This contains your whole database. The file is not encrypted, so move it on a drive you trust.
            It does <B>not</B> include uploaded files (attached PDFs, filed faxes). Those are in the{' '}
            <B>documents</B> folder inside your PocketChart data folder — copy that folder across too.
          </li>
          <li>
            Copy the .pcbackup file to the new computer via USB drive, cloud storage, or any file
            transfer method.
          </li>
          <li>
            Install PocketChart on the new computer. On the welcome screen, choose{' '}
            <B>Restore from Backup</B> and select your .pcbackup file.
          </li>
          <li>
            You can also restore from <B>Settings &gt; Backup & Export &gt; Restore Database from Backup</B>{' '}
            at any time after setup.
          </li>
        </ul>

        <p className="font-medium text-[var(--color-text)] mt-3">Importing specific clients</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            Use <B>Settings &gt; Backup & Export &gt; Import Clients from Backup</B> to bring specific
            clients (and all their notes, evaluations, goals, appointments, and billing data) from a
            backup into your current database.
          </li>
          <li>
            This is useful if you need to merge data from two PocketChart databases — for example,
            receiving client records from a colleague.
          </li>
          <li>
            Imported clients are added as new records; they will not overwrite any existing clients.
          </li>
        </ul>

        <p className="font-medium text-[var(--color-text)] mt-3">What if I lose my computer?</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            Install PocketChart on a new computer.
          </li>
          <li>
            On the welcome screen, choose <B>Restore from Backup</B>.
          </li>
          <li>
            Select your .pcbackup file. PocketChart checks it and shows what it holds before anything is replaced.
          </li>
          <li>
            Backups made by a much older, encrypted version ask for the passphrase from that time. Backups from current versions do not.
          </li>
        </ul>

        <div className="mt-2 p-3 bg-blue-50 rounded-lg border border-blue-200">
          <p className="text-xs text-blue-800">
            <B>Single-device use:</B> PocketChart is designed to be used on one computer at a time.
            Do not copy the database file to a second computer and work on both simultaneously —
            this creates two divergent medical records that cannot be merged. If you need to switch
            computers, always export your database from the old machine first, then set up the new
            machine with that export.
          </p>
        </div>

        <p className="font-medium text-[var(--color-text)] mt-3">Backup best practices</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            <B>Back up regularly</B> — at least weekly, or after every session day. Use{' '}
            <B>Export Database</B> in Settings. The .pcbackup file holds your whole database, the
            documents uploaded to charts (attached PDFs, filed faxes), agencies and My Vault, and
            your logo. It is not encrypted, so keep it somewhere secure.
          </li>
          <li>
            Store backup copies in a <B>separate location</B> from your computer (external drive,
            cloud storage, etc.) so you are protected if your hard drive fails.
          </li>
          <li>
            <B>Backup files are not encrypted.</B> Anyone who has a .pcbackup file can open your client
            records with it, so keep copies only on drives or cloud accounts that are themselves
            protected.
          </li>
          <li>
            If you choose to use a cloud-synced location for automatic off-site backup, your data
            will be transmitted to that provider's servers. Ensure you have a signed BAA and a
            business-tier account with the cloud provider before doing so. See the{' '}
            <B>Security, Privacy & Your Responsibilities</B> section above for details.
          </li>
        </ul>

        <p className="font-medium text-[var(--color-text)] mt-3">Solo practitioner continuity planning</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            As a solo practitioner, your PocketChart database may be the <B>only copy</B> of
            your clients' clinical records. HIPAA requires that patients can access their records
            even if you are unable to practice.
          </li>
          <li>
            <B>Designate a trusted person</B> (spouse, attorney, or practice successor) who knows
            the location of your database backups and how to access them in an emergency.
          </li>
          <li>
            Keep a current database backup in a <B>secure location separate from your primary
            computer</B> — such as an encrypted USB drive in a safe, or a HIPAA-compliant
            cloud folder with BAA.
          </li>
          <li>
            Consider documenting your PocketChart data location and PIN in your professional
            estate plan or succession documents.
          </li>
          <li>
            Remember: anyone with your .pcbackup file can restore your data. The backup <B>is</B> the
            continuity plan — keep it current, stored safely, and accessible to the right person.
          </li>
        </ul>
      </>
    ),
  },

  /* 4 — Managing Clients ------------------------------------------ */
  {
    id: 'managing-clients',
    icon: <Users className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Managing Clients',
    keywords: ['client', 'patient', 'add', 'edit', 'demographics', 'insurance', 'diagnosis', 'referring provider', 'status', 'active', 'discharged', 'hold', 'search'],
    content: (
      <ul className="list-disc list-inside space-y-1.5 ml-1">
        <li>
          Click <B>Add Client</B> on the Clients page to create a new record with demographics,
          diagnosis codes, insurance details, and referring provider information.
        </li>
        <li>
          Each client has a status: <B>Active</B>, <B>Discharged</B>, or <B>On Hold</B>. Change it
          with <B>Edit</B> on the client's chart as their care progresses.
        </li>
        <li>
          Use the search bar at the top of the Clients page to find clients by name. You can also
          filter the list by status or discipline.
        </li>
        <li>
          Click any client row to open their chart. It has three tabs: <B>Clinical</B>{' '}
          (evaluation, goals, notes, appointments and the communication log), <B>Billing</B>, and{' '}
          <B>Documents</B>. Each row in the list also has <B>New Note</B>, <B>New Eval</B> and{' '}
          <B>View Chart</B> buttons.
        </li>
        <li>
          Click <B>Edit</B> at the top of the chart to change a client's details. When something
          is still missing, a <B>Finish setup</B> line shows what is left (<B>Demographics</B>,{' '}
          <B>Insurance</B>, <B>Claims</B>) — click one to go straight to it.
        </li>
      </ul>
    ),
  },

  /* 4 — Client Documents ------------------------------------------ */
  {
    id: 'client-documents',
    icon: <FolderOpen className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Client Documents',
    keywords: ['upload', 'file', 'pdf', 'image', 'document', 'attachment', 'intake', 'referral', 'prescription', 'drag', 'drop', 'sort'],
    content: (
      <ul className="list-disc list-inside space-y-1.5 ml-1">
        <li>
          On a client's chart, go to the <B>Documents</B> tab and click <B>Upload</B> to add files
          such as referral letters, prescriptions, intake forms, and imaging reports.
        </li>
        <li>
          <B>Or drop a file anywhere on the chart</B>, from any tab. PocketChart files it under the
          kind it looks like (from its name and, for a PDF, its words) and tells you where it went.
          If it can't tell, the file goes under <B>Other</B>.
        </li>
        <li>
          <B>A filled-in intake form</B> — when you drop one of your own PDF forms that a client
          typed into, PocketChart offers the answers it found that the chart doesn't have yet.
          Tick the ones to keep; nothing is saved until you do. A scanned or handwritten form is
          filed but can't be read this way.
        </li>
        <li>
          Supported file types include PDFs, images (PNG, JPG), and common document formats.
          Files are stored locally alongside your database.
        </li>
        <li>
          A file added with <B>Upload</B> is filed as <B>Other</B>. Use the dropdown on its row to change the kind
          (for example Orders / Referrals, Intake / Consent Forms, Correspondence). For a signed
          plan of care, use <B>Upload POC</B> instead, so it is tracked under{' '}
          <B>Orders & Certifications</B>.
        </li>
        <li>
          Click the eye icon on a row to open the document. PDFs open in PocketChart's built-in
          viewer; other files open in their usual app. Documents remain on disk even if the client
          record is deleted (soft delete) to comply with retention policies.
        </li>
      </ul>
    ),
  },

  /* 5 — Calendar & Appointments ----------------------------------- */
  {
    id: 'calendar-appointments',
    icon: <Calendar className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Calendar & Appointments',
    keywords: ['schedule', 'appointment', 'drag', 'drop', 'day', 'week', 'month', 'view', 'session', 'reschedule', 'no-show', 'cancelled', 'confirmed', 'tentative', 'pencilled', 'status'],
    content: (
      <div className="space-y-3">
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            Open the <B>Calendar</B> page to see appointments in day, week, or month view. Switch
            views with the <B>Day</B>, <B>Week</B> and <B>Month</B> buttons at the top.
          </li>
          <li>
            Right-click a visit to set its status. <B>Confirmed</B> works like Scheduled and shows a
            green check; a visit also turns Confirmed when the client texts back yes to a reminder.
            <B> Tentative</B> is a pencilled-in hold with a dashed outline: it keeps the time slot,
            but sends no reminder and asks for no note or bill until you change its status.
          </li>
          <li>
            A visit and an admin block at the same time sit side by side, so neither hides the other.
          </li>
          <li>
            To jump to another date, click the date at the top of the calendar (or press <B>G</B>).
            Type a date like 3/14, or click a day. <B>Today</B> brings you back.
          </li>
          <li>
            Create a new appointment by clicking a time slot on the calendar, or with the{' '}
            <B>Appointment</B> button on the Dashboard. Select the client, date, time, and duration.
          </li>
          <li>
            Drag and drop appointments to reschedule them to a different time or day.
          </li>
          <li>
            Each appointment has a status: <B>Scheduled</B>, <B>Completed</B>, <B>Cancelled</B>, or{' '}
            <B>No-Show</B>. Mark the status after each session.
          </li>
          <li>
            The default session length can be changed in <B>Settings &gt; Session Defaults</B> (30,
            45, 50, or 60 minutes).
          </li>
        </ul>
        <p className="font-medium text-[var(--color-text)] mt-3">Payment Indicators on Calendar</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            <B>Green $ circle</B> — Payment received (the linked invoice is marked as paid).
          </li>
          <li>
            <B>Hollow $ circle</B> — A note exists for the appointment but payment has not yet been
            received.
          </li>
          <li>
            <B>No indicator</B> — The appointment has not yet been completed or there is no linked
            note.
          </li>
        </ul>
      </div>
    ),
  },

  /* 6 — Writing SOAP Notes ---------------------------------------- */
  {
    id: 'soap-notes',
    icon: <FileText className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Writing Clinical Notes',
    keywords: ['note', 'soap', 'dap', 'birp', 'subjective', 'objective', 'assessment', 'plan', 'data', 'intervention', 'response', 'behavior', 'cpt', 'sign', 'draft', 'phrase', 'note bank', 'format'],
    content: (
      <ul className="list-disc list-inside space-y-1.5 ml-1">
        <li>
          To create a new note, open a client's chart and click <B>+ Note</B> (or click{' '}
          <B>New Note</B> on their row in the Clients list). You can also start a note from an
          appointment on the Calendar.
        </li>
        <li>
          PocketChart supports three <B>note formats</B>: <B>SOAP</B> (Subjective, Objective,
          Assessment, Plan), <B>DAP</B> (Data, Assessment, Plan — common for MFT), and{' '}
          <B>BIRP</B> (Behavior, Intervention, Response, Plan). Choose your preferred format in{' '}
          <B>Settings &gt; Note Format</B>.
        </li>
        <li>
          The default format is based on your discipline (SOAP for PT/OT/ST, DAP for MFT), but you
          can change it at any time. All formats map to the same underlying data so switching
          formats does not affect existing notes.
        </li>
        <li>
          Add one or more <B>CPT codes</B> to each note for billing accuracy.
        </li>
        <li>
          Each section of the note has quick phrases and a <B>Note Bank</B> button. Click a phrase
          to insert it, saving time on repetitive documentation. Favorite the phrases you use
          most so they appear first.
        </li>
        <li>
          When finished, click <B>Sign & Finalize</B>. Signed notes are locked and cannot be
          edited, preserving a complete clinical record.
        </li>
        <li>
          To fix something after signing, open the signed note and click <B>Amend</B> (or
          right-click the note on the client's chart and choose <B>Amend</B>). Give a reason,
          make your changes in the note itself, then click <B>Sign amendment</B>. A short note
          at the bottom, on screen and in the PDF, says the note was amended, when, by whom, why
          and what changed. The version signed before is kept: click <B>View original</B> in
          that note to open it. An invoice or claim form already made for the visit is not
          changed.
        </li>
        <li>
          Progress reports and discharge summaries are amended the same way. If you change a
          goal’s result in one, that goal changes on the chart too, unless it was changed after
          the report was signed or a later report covers it; PocketChart tells you which goals
          changed. Amending a discharge summary does not change the client’s status by itself:
          afterwards you are asked whether the client should be active or discharged. Visit
          counts and progress report due dates are not reset by an amendment.
        </li>
        <li>
          Click <B>Save Draft</B> to keep a note unfinished and return to it later before signing.
        </li>
      </ul>
    ),
  },

  /* 7 — Evaluations ----------------------------------------------- */
  {
    id: 'evaluations',
    icon: <ClipboardList className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Evaluations',
    keywords: ['evaluation', 'initial', 're-evaluation', 'rom', 'mmt', 'balance', 'adl', 'fine motor', 'speech', 'sign'],
    content: (
      <ul className="list-disc list-inside space-y-1.5 ml-1">
        <li>
          Create an evaluation from a client's chart by clicking <B>New Eval</B> (also on their
          row in the Clients list). Evaluations are separate from SOAP notes and are used for
          initial and re-evaluation documentation.
        </li>
        <li>
          The evaluation form includes discipline-specific objective assessment fields (e.g., ROM,
          MMT, balance for PT; ADLs, fine motor for OT; speech fluency, language comprehension
          for ST; presenting problem, mental status, risk assessment, relationship dynamics for MFT).
        </li>
        <li>
          Fill in the relevant sections including history, prior level of function, objective
          measures, assessment, and plan of care.
        </li>
        <li>
          Once complete, click <B>Sign & Finalize</B>. Like notes, signed evaluations
          are locked to maintain documentation integrity.
        </li>
        <li>
          To change a signed evaluation, open it and click <B>Amend</B>. Give a reason, make the
          change, and click <B>Sign amendment</B>. A short note at the bottom of the evaluation
          and its PDF then says it was amended, when, by whom, why and what changed. The version
          signed before is kept: click <B>View original</B> in that note to open it.
        </li>
      </ul>
    ),
  },

  /* 8 — Goals ----------------------------------------------------- */
  {
    id: 'goals',
    icon: <Target className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Goals',
    keywords: ['goal', 'stg', 'ltg', 'short-term', 'long-term', 'met', 'discontinued', 'in progress', 'target date', 'goals bank', 'template'],
    content: (
      <ul className="list-disc list-inside space-y-1.5 ml-1">
        <li>
          Add goals with <B>Add Goal</B> on the client's chart. Each goal is categorized as a{' '}
          <B>Short-Term Goal (STG)</B> or <B>Long-Term Goal (LTG)</B> with a target date.
        </li>
        <li>
          Reusable goal templates live in <B>Settings &gt; Documentation Bank &gt; Goal
          Patterns</B>, organized by discipline and category (e.g., Articulation, Cognition,
          Mobility). Pick a pattern to quickly fill in a new goal.
        </li>
        <li>
          Track goal progress by updating the status: <B>Active</B>, <B>Met</B>,{' '}
          <B>Discontinued</B>, or <B>Modified</B>.
        </li>
        <li>
          Goals are visible on the client's chart and can be referenced when writing SOAP
          notes to document progress toward each goal.
        </li>
        <li>
          Add your own with <B>Create Custom Pattern</B> for goals you write often.
        </li>
      </ul>
    ),
  },

  /* 9 — Note Bank & Goals Bank ------------------------------------ */
  {
    id: 'documentation-banks',
    icon: <BookOpen className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Documentation Bank (Note Phrases & Goal Patterns)',
    keywords: ['documentation bank', 'note bank', 'goals bank', 'goal patterns', 'note phrases', 'template', 'phrase', 'favorite', 'category', 'reusable', 'custom'],
    content: (
      <ul className="list-disc list-inside space-y-1.5 ml-1">
        <li>
          The <B>Documentation Bank</B> is in <B>Settings &gt; Documentation Bank</B>. It has two
          tabs: <B>Goal Patterns</B> and <B>Note Phrases</B>. (Older versions had separate Note
          Bank and Goals Bank pages in the sidebar.)
        </li>
        <li>
          <B>Note Phrases</B> is a library of reusable SOAP phrases organized by discipline,
          section (Subjective, Objective, Assessment, Plan), and category. Use it to speed up note
          writing with consistent, professional language.
        </li>
        <li>
          Mark your most-used phrases as <B>Favorites</B> so they appear at the top of suggestions
          when writing notes.
        </li>
        <li>
          <B>Goal Patterns</B> stores reusable goal templates organized by discipline and category.
          Patterns can be applied directly when adding goals to a client.
        </li>
        <li>
          Both tabs come pre-loaded with common phrases and goals for PT, OT, ST, and MFT. You can
          add, edit, or delete entries to customize them for your practice.
        </li>
      </ul>
    ),
  },

  /* 10 — Settings & Data ------------------------------------------ */
  {
    id: 'settings-data',
    icon: <Settings className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Settings & Data',
    keywords: ['settings', 'practice', 'npi', 'tax id', 'license', 'discipline', 'logo', 'signature', 'backup', 'export', 'csv', 'zip', 'data', 'storage', 'cloud', 'version'],
    content: (
      <>
        <p>
          Settings are organized into collapsible sections. Click any section header to expand or
          collapse it.
        </p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            <B>Practice Information</B> — Enter your practice name, address, and phone number.
            Upload a <B>practice logo</B> (PNG or JPG, recommended 300 x 100 px) that will appear
            on superbills and exported documents.
          </li>
          <li>
            <B>Provider Information</B> — Enter your NPI number, Tax ID, license number, and
            license state. These appear on superbills.
          </li>
          <li>
            <B>Discipline</B> — Select your discipline (PT, OT, ST, MFT, or Multi-Discipline). This
            filters the Documentation Bank and evaluation fields to show only relevant content.
          </li>
          <li>
            <B>Session Defaults</B> — Set your preferred default session length (30, 45, 50, or 60
            minutes). This pre-fills the duration when creating new appointments.
          </li>
          <li>
            <B>Signature</B> — Enter your name and credentials (e.g., "PT, DPT") and draw your
            signature. This pre-fills the signature block on notes and evaluations.
          </li>
          <li>
            <B>Data Storage</B> — All data is stored in a local database on your computer. You can
            change the storage location or place it in a cloud-synced folder for off-site backup.
          </li>
          <li>
            <B>Backup & Export</B> — <B>Export Database</B> saves a full database backup (a
            .pcbackup file), <B>Export All Clients (CSV)</B> saves your client list as a
            spreadsheet, and <B>Export All Charts (PDFs)</B> saves every client's chart as a PDF
            into a folder you choose. Back up regularly.
          </li>
        </ul>
      </>
    ),
  },

  /* 11 — Superbills ----------------------------------------------- */
  {
    id: 'superbills',
    icon: <Receipt className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Superbills',
    keywords: ['superbill', 'billing', 'insurance', 'claim', 'reimbursement', 'pdf', 'cpt', 'npi', 'tax id', 'download'],
    content: (
      <ul className="list-disc list-inside space-y-1.5 ml-1">
        <li>
          A <B>superbill</B> is a summary document used to submit claims to insurance companies for
          reimbursement. PocketChart generates superbills as downloadable PDFs.
        </li>
        <li>
          To create a superbill, open a client's chart, go to the <B>Billing</B> tab, and under{' '}
          <B>Generate & send</B> click <B>Superbill</B>. Select the date range for the billing period.
        </li>
        <li>
          PocketChart automatically pulls in your practice information (name, NPI, Tax ID) and the
          client's diagnosis and insurance details.
        </li>
        <li>
          Review the notes and session dates in that range. Click <B>Generate All in Range</B>, or
          tick only the sessions you want and click <B>Generate Selected</B>.
        </li>
        <li>
          Click <B>Download PDF</B> to save the superbill. You can then print it or give it to the
          client to send to their insurance. PocketChart does not send superbills to insurers.
        </li>
      </ul>
    ),
  },

  /* 12 — Notes Overview --------------------------------------------- */
  {
    id: 'notes-overview',
    icon: <FileText className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Documentation Page',
    keywords: ['documentation', 'notes', 'overview', 'drafts', 'overdue', 'unsigned', 'missing', 'due', 'evals', 'recerts', 'progress reports'],
    content: (
      <div className="space-y-3">
        <p>
          The <B>Documentation</B> page (in the sidebar) shows notes, progress reports,
          evaluations and recerts for every client in one place.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>By client</B> — One row per person: Evaluation, Plan of care, then a box for each
            past visit. An empty dashed box is a document still owed; click it to start.
          </li>
          <li>
            <B>By note</B> — One line per document, grouped as due, drafts, and signed. Each line
            has the one button that moves it forward.
          </li>
          <li>
            <B>Needs something / All active</B> — Show only the clients with something to do, or
            everyone.
          </li>
          <li>
            <B>Missing notes</B> — Visits that do not yet have a note show up here automatically so
            nothing slips through the cracks.
          </li>
        </ul>
      </div>
    ),
  },

  /* 13 — Billing & Invoices (Pro) ----------------------------------- */
  {
    id: 'billing-invoices',
    icon: <DollarSign className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Billing & Invoices',
    keywords: ['billing', 'invoice', 'payment', 'stripe', 'fee schedule', 'charge', 'receipt', 'outstanding', 'claim', 'denied', 'denial code', 'insurance'],
    content: (
      <div className="space-y-3">
        <p>
          The <B>Billing & Invoices</B> module lets you manage your entire invoicing workflow
          without leaving PocketChart.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>Billing Dashboard</B> — A graph of each month's visits, colored by what still has to
            happen: a note or signature, a bill, or a payment. Click a color to list that work on the right.
          </li>
          <li>
            <B>Insurance, Private Pay, and Contracts</B> — Each tab lists its visits by step, from
            needing a note to paid, with a button for what to do next. Notes you open from Billing
            bring you back to it. Click the date under a row to see its history.
          </li>
          <li>
            <B>Claims</B> — On the <B>Insurance</B> tab, click <B>Create Claim</B>, then choose paper
            (CMS-1500) or electronic. When the insurance answers, click <B>Update Status</B>. A denied
            claim shows what its code means and how to fix it. See{' '}
            <B>Insurance Claims & Payment Reports</B> for each step.
          </li>
          <li>
            <B>Full lists</B> — <B>All Invoices</B>, <B>All Payments</B>, and <B>Analytics</B> are at the
            bottom of the Billing Dashboard. <B>Claim Preview</B> is on the Insurance tab, and{' '}
            <B>Stripe Payments</B> is on the Private Pay tab.
          </li>
          <li>
            <B>Fee schedule</B> — Define your standard rates per CPT code in <B>Settings &gt; Billing
            & Fees</B>. These rates auto-populate when creating invoices.
          </li>
          <li>
            <B>Create invoices from notes</B> — Generate an invoice directly from a signed note.
            CPT codes, units, and rates are pulled in automatically. When insurance pays for the
            visit, the note offers <B>Create Claim</B> instead.
          </li>
          <li>
            <B>Modifiers</B> — New notes start with GN for speech, GO for OT, or GP for PT. Click a
            modifier on the note to take it off. Medicare claims always carry it, even when a signed
            note does not.
          </li>
          <li>
            <B>Invoice statuses</B> — Track each invoice as <B>Draft</B>, <B>Sent</B>,{' '}
            <B>Partial</B>, <B>Paid</B>, <B>Overdue</B>, or <B>Void</B>.
          </li>
          <li>
            <B>Stripe integration</B> — Connect your Stripe account under <B>Stripe Payments</B> to accept online payments.
            Invoices are updated automatically when a payment is received.
          </li>
          <li>
            <B>Record payments</B> — Click <B>Record Payment</B> (under All Payments, or on
            the Billing tab of a client's chart) to record cash, check, or other payment types against
            an invoice.
          </li>
          <li>
            <B>PDF generation</B> — Download a professional PDF invoice to send to clients or
            insurance companies.
          </li>
        </ul>
      </div>
    ),
  },

  /* 13b — Insurance claims and payment reports (Pro) ----------------- */
  {
    id: 'insurance-claims',
    icon: <ClipboardList className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Insurance Claims & Payment Reports',
    keywords: ['claim', 'insurance', 'medicare', 'claim.md', 'clearinghouse', 'electronic', 'cms-1500', 'payer id', 'denied', 'denial', 'era', '835', 'payment report', 'remittance', 'check claim status', 'approve transmit', 'pending approval', 'coinsurance', 'deductible', 'written off', 'resend'],
    content: (
      <div className="space-y-3">
        <p>
          Every insurance visit moves through five steps: <B>note</B>, <B>signature</B>,{' '}
          <B>claim made</B>, <B>sent</B>, and <B>answered</B>. PocketChart shows where each visit is
          and gives you one button for what comes next.
        </p>

        <p><B>Where to work</B></p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>On a client's chart</B> — open the <B>Billing</B> tab. <B>Insurance claims</B> lists
            one row per visit, newest first, with five dots for the steps, the status in words, and
            the next button. <B>Next up</B> at the top counts what is waiting.
          </li>
          <li>
            <B>For every client at once</B> — go to <B>Billing</B>, then the <B>Insurance</B> tab.
          </li>
        </ul>

        <p><B>Making and sending a claim</B></p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>Create Claim</B> — a client's visits from the same month that are ready go on one
            claim. The window lists each visit with a tick box and its amount. Untick any visit you
            want to leave off; it stays under <B>Ready for a claim</B>.
          </li>
          <li>
            <B>Paper or electronic</B> — choose in the same window. Paper opens the CMS-1500 to
            print and mail. Electronic sends it through Claim.MD. <B>Save for Later</B> makes the
            claim without sending it.
          </li>
          <li>
            <B>Look before you send</B> — click a visit's date to open the claim. It lists the
            visits, codes and charges. <B>View Claim Form</B> shows the CMS-1500 as it would print
            today; looking at it sends nothing. To change something, click a visit's date to open
            its note. Closing the note brings you back to the Billing tab.
          </li>
          <li>
            <B>If something is missing</B> — a window in the middle of the screen lists each
            problem on its own line and stays until you close it. Nothing is sent until the list is
            clear.
          </li>
          <li>
            <B>Payer ID</B> — electronic claims need the insurance's Payer ID. Open the client,
            click <B>Edit</B>, and type the insurance's name in the Insurance section. PocketChart
            suggests matching Payer IDs from Claim.MD; click one to fill it in.
          </li>
          <li>
            <B>The amount billed</B> — a note's <B>Charge Amount</B> is what goes on the claim. If
            you leave it blank, the claim uses your fee schedule, and the note shows that amount
            under the box.
          </li>
        </ul>

        <p><B>Sending through Claim.MD</B></p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            Connect your Claim.MD account once in <B>Settings &gt; Electronic Claims</B>.
          </li>
          <li>
            <B>Claim.MD may hold your claim for approval.</B> A new claim can show in Claim.MD as{' '}
            <B>Pending Approval</B> until you click <B>Approve Transmit</B> there. Until you do,{' '}
            <B>Sent</B> in PocketChart means "at Claim.MD", not yet at the insurance. Use{' '}
            <B>View Claim</B> in Claim.MD to check it first. The hold is a Claim.MD account setting;
            their support can tell you how to turn it off if you want claims to go straight through.
          </li>
          <li>
            <B>Sent the wrong thing?</B> While a claim is still held, archive it in Claim.MD (for a
            claim that was never transmitted, that removes it). In PocketChart, click{' '}
            <B>Update Status</B>, choose <B>I haven't sent it yet</B>, then open the claim and click{' '}
            <B>Undo</B>. The visits go back to <B>Ready for a claim</B>.
          </li>
          <li>
            <B>One program per visit.</B> Never send the same visit from PocketChart and from
            another billing program. The insurance treats the second one as a duplicate.
          </li>
        </ul>

        <p><B>Hearing back</B></p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>Check Claim Status</B> — asks Claim.MD what is new. The answer opens in a window
            that stays until you close it. <B>Accepted</B> means the insurance has the claim and is
            processing it; payment usually follows in about two weeks for Medicare.
          </li>
          <li>
            <B>Paper claims, or no payment reports yet</B> — click <B>Update Status</B> and choose
            what happened. For a paid claim, type what the insurance paid and what the patient owes.
          </li>
        </ul>

        <p><B>Payment reports</B></p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            A payment report (also called an ERA or 835) is the insurance's statement of what it
            paid and why. The money goes to your bank either way; the report only explains it.
          </li>
          <li>
            <B>Turning them on</B> — in Claim.MD, under <B>Prov. Enrollment</B>, sign up for ERA with
            each insurance. An insurance sends your reports to one place only, so if another program
            receives them now, they stop arriving there once you switch.
          </li>
          <li>
            <B>What PocketChart does with one</B> — <B>Check Claim Status</B> picks up new reports. A
            waiting claim is marked <B>Paid</B>, with the patient's share, or <B>Denied</B>, with its
            codes. A claim you already answered by hand, or whose patient is already invoiced, is
            left as it is.
          </li>
          <li>
            <B>Reading one</B> — click the visit's date. <B>What the insurance said</B> gives one
            sentence, then <B>What to do</B> as numbered steps, then why each amount was paid, owed
            by the patient (deductible, coinsurance, copay), or written off. Write-offs marked
            "nothing to fix" are how insurance always works, such as the difference between your
            fee and their rate.
          </li>
          <li>
            <B>When a report doesn't match</B> — if the amount charged or the patient's name on the
            report differs from your claim, PocketChart changes nothing and tells you. Check it and
            use <B>Update Status</B>.
          </li>
          <li>
            <B>Payment Reports</B> — the button next to Check Claim Status lists every report.
            Claims sent from another program appear there marked <B>Not made in PocketChart</B>, so
            you can record them in that program.
          </li>
        </ul>

        <p><B>After the answer</B></p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>The patient's share</B> — a paid claim shows what the patient owes with an{' '}
            <B>Invoice</B> button. If a second insurance is involved, wait for it before you bill
            the patient.
          </li>
          <li>
            <B>A denied claim</B> — shows what its codes mean in plain words. <B>Fix and Resend</B>{' '}
            lets you correct the missing detail (or opens the visit or chart to fix it) and sends the
            same claim again.
          </li>
        </ul>
      </div>
    ),
  },

  /* 14 — Contracted Entities (Pro) ---------------------------------- */
  {
    id: 'contracted-entities',
    icon: <Briefcase className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Contracted Agencies',
    keywords: ['contractor', 'contracted agency', 'contracted agencies', 'entity', 'agency', 'contracts', 'home health', 'hospice', 'contract', 'batch invoice', 'w-2', 'w2', 'employee', 'payroll'],
    content: (
      <div className="space-y-3">
        <p>
          <B>Contracted Agencies</B> (under Business in the sidebar) lets you manage the companies
          and agencies you contract with (e.g., home health agencies, hospice providers, skilled
          nursing facilities).
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>Add a contracted agency</B> — Click <B>Add Contracted Agency</B> and store contact
            information, contract details, and notes for each agency you work with.
          </li>
          <li>
            <B>Per-agency fee schedules</B> — Set custom rates for each contracted agency that
            override your default fee schedule.
          </li>
          <li>
            <B>Per-agency documents</B> — Upload and manage contracts, agreements, and other
            documents specific to each agency.
          </li>
          <li>
            <B>Contracted visit notes</B> — Link notes and appointments to a contracted agency so
            you can track work performed for each company.
          </li>
          <li>
            <B>Rate auto-population</B> — When creating an invoice for a contracted visit, the
            agency's custom rates are used automatically.
          </li>
          <li>
            <B>Calendar purple coding</B> — Appointments linked to a contracted agency appear in
            purple on the calendar for easy visual identification.
          </li>
          <li>
            <B>Batch invoicing</B> — Generate a single invoice covering multiple visits for a
            contracted agency over a date range.
          </li>
          <li>
            <B>W-2 jobs</B> — If an agency pays you through its payroll, open the agency, click{' '}
            <B>Edit</B>, and turn on <B>W-2 job (no invoices)</B>. Its visits still ask for their
            notes and signatures but never for an invoice. Each visit's rate counts as expected
            pay in Billing and in the <B>W-2 Jobs</B> table on the Year-End Summary. PocketChart
            does not track the paychecks themselves.
          </li>
        </ul>
      </div>
    ),
  },

  /* 15 — Professional Vault (Pro) ----------------------------------- */
  {
    id: 'professional-vault',
    icon: <Shield className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'My Vault',
    keywords: ['vault', 'my vault', 'professional vault', 'credential', 'license', 'certification', 'expiration', 'credentialing', 'packet', 'baa'],
    content: (
      <div className="space-y-3">
        <p>
          <B>My Vault</B> (under Professional in the sidebar) is your central repository for
          licenses, certifications, insurance policies, and other professional documents.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>Central document repository</B> — Store all your professional documents in one
            organized location with categories and labels.
          </li>
          <li>
            <B>Predefined types</B> — Choose from common document types such as State License, NPI
            Confirmation, CPR Certification, Liability Insurance, and more.
          </li>
          <li>
            <B>Expiration tracking</B> — Set expiration dates on credentials and receive alerts as
            renewal deadlines approach.
          </li>
          <li>
            <B>Color-coded alerts</B> — Documents are color-coded by status: green for current,
            yellow for expiring soon, and red for expired.
          </li>
          <li>
            <B>Credentialing packet export</B> — Export a complete credentialing packet as a single
            PDF containing all your selected professional documents.
          </li>
          <li>
            <B>Cloud Storage & BAA</B> — If you use a cloud-synced data folder, PocketChart provides
            guidance on obtaining a Business Associate Agreement (BAA) from your cloud provider for
            HIPAA compliance.
          </li>
        </ul>
      </div>
    ),
  },

  /* 16 — Compliance Tracking (Pro) ---------------------------------- */
  {
    id: 'compliance-tracking',
    icon: <CheckSquare className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Compliance Tracking',
    keywords: ['compliance', 'medicare', 'progress report', 'recertification', 'authorization', 'visits', 'threshold'],
    content: (
      <div className="space-y-3">
        <p>
          <B>Compliance Tracking</B> helps you stay on top of visit limits, recertification
          deadlines, and documentation requirements for each client.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>Per-client compliance settings</B> — Configure compliance rules individually for each
            client based on their payer requirements. Open them with <B>Recert settings</B> on the
            client's chart.
          </li>
          <li>
            <B>Medicare presets</B> — Apply standard Medicare compliance rules with one click,
            including progress report intervals and recertification periods.
          </li>
          <li>
            <B>Visit counter</B> — Track the number of visits completed against authorized or
            expected totals for each certification period.
          </li>
          <li>
            <B>Progress report alerts</B> — Receive reminders when a progress report is due based on
            visit count or time interval thresholds.
          </li>
          <li>
            <B>Recertification tracking</B> — Track certification period start and end dates with
            alerts as the recertification deadline approaches.
          </li>
          <li>
            <B>Physician order tracking</B> — Monitor whether current physician orders are on file
            and when they need to be renewed.
          </li>
          <li>
            <B>Authorization tracking</B> — Track insurance authorizations including authorized visit
            counts, date ranges, and remaining visits.
          </li>
        </ul>

        <div className="mt-3 p-3 bg-amber-50 rounded-lg border border-amber-200">
          <p className="text-xs text-amber-800">
            <B>Important:</B> PocketChart ships with Medicare compliance thresholds current as of
            February 2026 (progress reports every 10 visits or 30 days; recertification every 90 days).
            CMS may update these requirements at any time. You can adjust thresholds per client in
            their compliance settings. Verify current CMS requirements at{' '}
            <button
              className="text-amber-700 underline hover:text-amber-900"
              onClick={() => window.api.shell.openExternal('https://www.cms.gov/Medicare/Billing/TherapyServices')}
            >
              cms.gov/Medicare/Billing/TherapyServices
            </button>{' '}
            and update your settings if needed.
          </p>
        </div>
      </div>
    ),
  },

  /* 17 — Mileage Tracking (Pro) ------------------------------------- */
  {
    id: 'mileage-tracking',
    icon: <Car className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Mileage Tracking',
    keywords: ['mileage', 'miles', 'drive', 'travel', 'reimbursement', 'irs', 'deductible', 'tax'],
    content: (
      <div className="space-y-3">
        <p>
          <B>Mileage Tracking</B> records your travel for client visits so you can claim
          reimbursements or tax deductions accurately.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>Calendar view</B> — View your logged trips on a monthly calendar alongside your
            appointments.
          </li>
          <li>
            <B>Adding trips</B> — Click <B>Add Trip</B> and enter the origin, destination, and miles driven.
            Trips can be linked to a specific appointment.
          </li>
          <li>
            <B>Reimbursable vs. non-reimbursable</B> — Categorize each trip as reimbursable (paid
            back by a contracted agency) or non-reimbursable (personal tax deduction).
          </li>
          <li>
            <B>Monthly summary</B> — See total miles, total reimbursable miles, and estimated
            deduction amount based on the current IRS mileage rate.
          </li>
          <li>
            <B>CSV export</B> — Click <B>Export CSV</B> to save your mileage log for tax preparation or
            submission to a contracted agency.
          </li>
          <li>
            <B>Agency linking</B> — Associate trips with a contracted agency for per-agency mileage
            reporting and reimbursement tracking.
          </li>
        </ul>
      </div>
    ),
  },

  /* 18 — Year-End Summary (Pro) ------------------------------------- */
  {
    id: 'year-end-summary',
    icon: <FileSpreadsheet className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Year-End Summary',
    keywords: ['year end', 'tax', 'summary', 'revenue', 'annual', 'report', 'csv', 'pdf'],
    content: (
      <div className="space-y-3">
        <p>
          The <B>Year-End Summary</B> compiles your annual practice data into a comprehensive report
          for tax preparation and business review.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>Revenue by contracted agency</B> — See total revenue earned from each contracted
            agency and from private-pay clients.
          </li>
          <li>
            <B>Mileage summary</B> — View total miles driven for the year, broken down by
            reimbursable and deductible categories.
          </li>
          <li>
            <B>Visits by contracted agency</B> — Review the total number of visits completed for each agency
            and overall for the year.
          </li>
          <li>
            <B>CSV / PDF export</B> — Export the year-end summary as a CSV spreadsheet or a
            formatted PDF report for your records or accountant.
          </li>
          <li>
            <B>Historical year selection</B> — Generate summaries for any previous year, not just the
            current one, to review past performance.
          </li>
        </ul>
      </div>
    ),
  },

  /* 19 — Communication Log (Pro) ------------------------------------ */
  {
    id: 'communication-log',
    icon: <MessageSquare className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Communication Log',
    keywords: ['communication', 'phone', 'email', 'fax', 'call', 'message', 'log', 'contact'],
    content: (
      <div className="space-y-3">
        <p>
          The <B>Communication Log</B> provides a timestamped record of all communications related
          to a client's care. This is not a messaging tool — it is a documentation log for liability
          and compliance purposes.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <B>Per-client log</B> — Each client has their own communication log at the bottom of
            the Clinical tab on their chart. Click <B>+ Add Entry</B> to log one.
          </li>
          <li>
            <B>Communication types</B> — Log entries as <B>Phone</B>, <B>Email</B>, <B>Fax</B>,{' '}
            <B>In-Person</B>, or <B>Other</B> to categorize the method of communication.
          </li>
          <li>
            <B>Direction</B> — Mark each entry as <B>Incoming</B> or <B>Outgoing</B> to track who
            initiated the communication.
          </li>
          <li>
            <B>Contact name</B> — Record who you communicated with (e.g., physician, case manager,
            family member, insurance representative).
          </li>
          <li>
            <B>Liability documentation</B> — Maintain a defensible record of all clinical
            communications including date, time, participants, and a summary of what was discussed.
          </li>
        </ul>
      </div>
    ),
  },

  /* 20 — Getting Help & Support Scope -------------------------------- */
  {
    id: 'support-scope',
    icon: <MessageCircle className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Getting Help & Support Scope',
    keywords: ['support', 'help', 'contact', 'email', 'question', 'compliance', 'legal', 'advice'],
    content: (
      <div className="space-y-3">
        <p>
          For technical support, feature questions, or bug reports, email{' '}
          <button
            className="text-[var(--color-primary)] underline hover:opacity-80"
            onClick={() => window.api.shell.openExternal('mailto:support@pocketchart.app')}
          >
            support@pocketchart.app
          </button>.
        </p>
        <div className="p-3 bg-red-50 rounded-lg border border-red-200">
          <p className="text-xs text-red-800">
            <B>Protect patient privacy:</B> When contacting support, please do not include patient
            names, dates of birth, diagnosis codes, or other Protected Health Information (PHI) in
            your message. If you need to share a screenshot, please blur or redact any
            patient-identifying information before sending.
          </p>
        </div>
        <div className="p-3 bg-amber-50 rounded-lg border border-amber-200">
          <p className="text-xs text-amber-800">
            <B>Please note:</B> PocketChart support can help with how the software works — installation,
            features, billing, and troubleshooting. We <B>cannot</B> provide guidance on clinical
            documentation practices, Medicare/Medicaid compliance questions, state regulatory
            requirements, HIPAA compliance for your practice, or legal advice of any kind. For these
            questions, please consult your compliance officer, licensing board, professional association,
            or legal counsel.
          </p>
        </div>
      </div>
    ),
  },

  {
    id: 'updates',
    icon: <Download className="w-5 h-5 text-[var(--color-primary)]" />,
    title: 'Updates',
    keywords: ['update', 'version', 'download', 'restart', 'new'],
    content: (
      <>
        <p>
          PocketChart checks for updates automatically when you launch the app. If an update is
          available, you will see a notification in the bottom-right corner of the screen.
        </p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>
            Click <B>Download Update</B>. PocketChart first backs up to your backup folder, uploaded
            documents included, or asks you to back up if it can&rsquo;t. You can continue working while it
            downloads.
          </li>
          <li>
            Once the download is complete, click <B>Restart Now</B> to apply the update, or choose
            "Later" and the update will be installed the next time you close and reopen PocketChart.
          </li>
          <li>
            Updates never affect your data. Your database and documents remain untouched.
          </li>
        </ul>
      </>
    ),
  },
];

/** How the topics are grouped on the page. A topic missing from here lands in the last group. */
const TOPIC_GROUPS: Array<{ title: string; ids: string[] }> = [
  { title: 'Clients and visits', ids: ['managing-clients', 'client-documents', 'calendar-appointments', 'communication-log'] },
  { title: 'Notes and goals', ids: ['soap-notes', 'evaluations', 'goals', 'documentation-banks', 'notes-overview', 'compliance-tracking'] },
  { title: 'Getting paid', ids: ['billing-invoices', 'insurance-claims', 'superbills', 'contracted-entities', 'mileage-tracking', 'year-end-summary'] },
  { title: 'Privacy and your data', ids: ['security-privacy', 'data-backup-uninstall', 'regulatory-compliance'] },
  { title: 'Your account and settings', ids: ['settings-data', 'licensing-devices', 'professional-vault', 'updates', 'support-scope'] },
];

/* ------------------------------------------------------------------ */
/*  Main Help page component                                           */
/* ------------------------------------------------------------------ */

export default function HelpPage() {
  const sectionColor = useSectionColor();
  const [searchQuery, setSearchQuery] = useState('');

  const query = searchQuery.trim().toLowerCase();
  const startMatches = query !== '' && START_WORDS.includes(query);
  const found = useMemo(() => allSections.filter((section) =>
    section.title.toLowerCase().includes(query)
    || section.keywords.some((kw) => kw.toLowerCase().includes(query))
    || extractText(section.content).toLowerCase().includes(query)), [query]);
  const groups = useMemo(() => TOPIC_GROUPS.map((group, i) => ({
    title: group.title,
    topics: [
      ...group.ids.map((id) => allSections.find((x) => x.id === id)).filter((x): x is HelpSectionData => !!x),
      ...(i === TOPIC_GROUPS.length - 1 ? allSections.filter((x) => !TOPIC_GROUPS.some((g) => g.ids.includes(x.id))) : []),
    ],
  })), []);

  return (
    <div className="p-6 max-w-4xl mx-auto">
      {/* Page Header */}
      <div className="page-header">
        <div className="flex items-center gap-3">
          <HelpCircle className="w-7 h-7" style={{ color: sectionColor.color }} />
          <h1 className="page-title">Help</h1>
        </div>
      </div>

      {/* Search Bar */}
      <div className="relative mb-6">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-secondary)]" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search help topics... (e.g. &quot;PIN&quot;, &quot;backup&quot;, &quot;superbill&quot;)"
          className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] text-sm text-[var(--color-text)] placeholder-[var(--color-text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/30 focus:border-[var(--color-primary)] transition-all"
        />
        {searchQuery && (
          <button
            onClick={() => setSearchQuery('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[var(--color-text-secondary)] hover:text-[var(--color-text)] transition-colors"
          >
            Clear
          </button>
        )}
      </div>

      {query ? (
        <>
          <p className="text-sm text-[var(--color-text-secondary)] mb-3" role="status">
            {found.length + (startMatches ? 1 : 0) === 0
              ? 'Nothing found. Try a different word.'
              : `Found in ${[startMatches && 'Getting started', found.length > 0 && `${found.length} ${found.length === 1 ? 'topic' : 'topics'}`].filter(Boolean).join(' and ')}`}
          </p>
          {startMatches && <GettingStarted />}
          {found.length > 0 && (
            <div className="card help-list mb-6">
              {found.map((x) => <HelpTopic key={`${x.id}-found`} section={x} startOpen={found.length <= 3} />)}
            </div>
          )}
        </>
      ) : (
        <>
          <GuideBanner />
          <GettingStarted />
          <h2 className="help-h2">All help topics</h2>
          {groups.map((group) => (
            <section key={group.title} className="card overflow-hidden mb-6">
              <h3 className="card-head">{group.title}</h3>
              <div className="help-list">
                {group.topics.map((x) => <HelpTopic key={x.id} section={x} startOpen={false} />)}
              </div>
            </section>
          ))}
        </>
      )}

      {/* Footer */}
      <div className="text-center text-xs text-[var(--color-text-secondary)] mt-8 pb-4">
        <p>PocketChart &mdash; Built for therapists, by therapists.</p>
        <p className="mt-1">
          Need more help? Reach out to us at{' '}
          <span className="text-[var(--color-primary)]">support@pocketchart.app</span>
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Utility: recursively extract text from React nodes for searching   */
/* ------------------------------------------------------------------ */

function extractText(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join(' ');
  if (React.isValidElement(node)) {
    const { children } = node.props as { children?: React.ReactNode };
    return extractText(children);
  }
  return '';
}
