import './bootstrap'; // MUST be first — sets userData path before any DB / electron-store import
import { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, powerMonitor, Tray, Menu, screen, net, Notification } from 'electron';
import path from 'path';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import { initDatabase, getDatabase, closeDatabase, getDataPath, setDataPath, resetDataPath, getDefaultDataPath, isDatabaseEncrypted, databaseFileExists, migrateToEncrypted, decryptToPlaintext, runQuickCheck, runIntegrityCheck, validateBackupFile, getBackupClients, restoreFullDatabase, snapshotDatabase, isPlaintextDbFile, importSelectedClients, getCurrentDbSummary } from './database';
import { setupEncryption, unlockWithPassphrase, unlockWithRecoveryKey, changePassphrase, regenerateRecoveryKey, verifyPassphrase, keystoreExists, loadKeystore, clearKeystore, unlockFromExternalKeystore, replaceKeystoreForRestore } from './keystore';
import type { KeystoreData } from './keystore';
import { seedDemoData } from './seedDemoData';
import { jsPDF } from 'jspdf';
import { PDFDocument as PDFLibDocument, PDFTextField, PDFDropdown, PDFRadioGroup } from 'pdf-lib';
import { v4 as uuidv4 } from 'uuid';
import archiver from 'archiver';
import AdmZip from 'adm-zip';
import { addBackupFiles, extractBackupFiles, isDocumentFile, putBackFiles, storedFilePath } from './backupFiles';
import { createAppZoom } from './appZoom';
import { autoUpdater } from 'electron-updater';
import Stripe from 'stripe';
import { requiresReferral as checkDirectAccess, getAllRules as getDirectAccessRules } from '../shared/directAccessRules';
import { detectCloudStorage } from './cloudDetection';
import { generateCMS1500, assembleCMS1500Data, renderCMS1500Pages, generateAlignmentTestPage } from './cms1500Generator';
import type { CMS1500Options, CMS1500PrintMode } from './cms1500Generator';
import { parseCSVFile, autoDetectColumns as autoDetectCSVColumns, matchClients as matchCSVClients, prepareImportRows, executeImport as executeCSVImport } from './csvPaymentImport';
import type { CSVColumnMapping, CSVPaymentRow } from './csvPaymentImport';
import type { AppTier, NoteFormat, DischargeData, DischargeGoalStatus, SignatureLog, NoteAmendment } from '../shared/types';
import { describeEvalChanges } from './amendChanges';
import { amendSignedNote, listNoteAmendments as listNoteAmendmentsFrom, reportGoalRows } from './noteAmend';
import { generateIntakePdf } from './intakeFormGenerator';
import { assembleIntakePacket, checkIntakePdf, listPdfFields, type PacketPart } from './intakeOwnPdf';
import { CHART_FIELD_KEYS, buildFieldValues, guessFieldMap, type PdfFieldInfo, type PdfFieldMap } from '../shared/intakeAutofill';
import { guessDocumentCategory, readIntakeAnswers, sharesFormBoxes, type IntakeAnswer } from '../shared/documentSort';
import { abnProblems, fillAbn, readAbnTemplate } from './abnForm';
import { buildNotePdf, buildEvalPdf, buildBulkNotesPdf, buildSignatureLogPdf } from './notePdfGenerator';
import { allTimeSegments, totalSegmentMinutes } from '../shared/timeSegments';
import { listUnbilledSessions } from './unbilledSessions';
import { buildBillingOverview, w2PayByEntity } from './billingOverview';
import { readIcs } from './calendarFeed/icsParse';
import { applyInstances, calendarOwner, refreshOverlap, reviewRows, reviewCount, overlappingVisits } from './calendarFeed/calendarSync';
import { loadPricingContext, priceVisits, restoreDiscountUse } from './invoicePricing';
import { applyClaimNews,
  SQL_NOTE_CLAIM_COLUMNS, SQL_NOTE_ON_CLAIM_FORM, SQL_NOTE_ON_LIVE_CLAIM, SQL_NOTE_SIGNED, answerClaim, claimNoteIds, createClaim, fixDeniedClaim, invoicePatientShare, markClaimSent, refreshClaim, trackClaimForm, undoClaim,
} from './billingClaims';
import type { ClaimAnswer, ClaimMethod } from '../shared/billingOverview';
import { applyPaymentReports, claimForReport, reportMismatch, type PaymentReportResult, type ReportedClaim } from './billingClaims';
import { parse835, readClaim } from '../shared/paymentReport';
import type { DenialFixField } from '../shared/denialCodes';
import { recalcInvoiceStatus, suggestMatches as suggestPaymentMatches, applyMatches as applyPaymentMatches, planOldestFirst, applyOldestFirst } from './paymentMatching';
import type { NoteRow, EvalRow, PatientInfo, EntityInfo, GoalInfo } from './notePdfGenerator';
import { DEFAULT_INTAKE_TEMPLATES } from '../shared/intakeTemplates';
import { SQL_NOTE_IS_CLAIMABLE } from '../shared/billingOptions';
import { addDays, computeRecertDue, DEFAULT_RECERT_DAYS, evalStartsCertPeriod } from '../shared/recert';
import { readSecondaryDx } from '../shared/dxCheck';
import { scrubForReport, type ProblemErrorEntry, type ProblemDiagnostics } from '../shared/problemReport';
import { FaxRouter, matchFaxToClient, normalizeFaxNumber, receivedFaxName, type FaxProviderType } from './fax';
import { MessagingRouter, sendDueReminders, sendReminderForAppointment, DEFAULT_REMINDER_TEMPLATES, DEFAULT_INVOICE_EMAIL_TEMPLATE, mergeInvoiceTemplate, buildInvoiceEmailHtml, DEFAULT_INTAKE_EMAIL_TEMPLATE, mergeIntakeTemplate, buildIntakeEmailHtml, buildDocumentsEmailHtml, type EmailProviderType, type SmsProviderType } from './messaging';
import { NOTE_FORMAT_SECTIONS, DISCHARGE_REASON_LABELS, DISCHARGE_GOAL_STATUS_LABELS, DISCHARGE_RECOMMENDATION_LABELS, INVOICE_COLUMNS, ENTITY_INVOICE_DEFAULT_COLUMNS, CLIENT_INVOICE_DEFAULT_COLUMNS, parseInvoiceColumns, entityInvoiceColumns, clientCcList, LOCATION_TAG_COLOR_COUNT } from '../shared/types';
import type { InvoiceColumnKey } from '../shared/types';
import { ClearinghouseRouter } from './clearinghouse';
import { serializeXml } from './clearinghouse/xml';
import { coverageRequest, readCoverage } from './coverage';
import { emptyCoverage } from '../shared/coverage';
import { interpretLicenseValidation, isInconclusiveLicenseCheck, type LicenseValidationResult } from './licenseValidation';
import { activatePolarLicense, deactivatePolarLicense, getPolarActivationLimit, licenseProviderForKey, validatePolarLicense } from './polarLicense';
import { buildClaim837, claim837Problems } from './edi837Generator';

// ── Secure Storage Helpers ──
// Uses Electron's safeStorage API which leverages OS credential storage:
// - Windows: Credential Manager (DPAPI)
// - macOS: Keychain
// - Linux: Secret Service API / libsecret

/**
 * Encrypts a string using Electron's safeStorage API
 * Returns base64-encoded encrypted data for storage in SQLite
 */
function encryptSecure(plaintext: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    console.warn('Secure storage not available, falling back to obfuscation');
    // Basic obfuscation fallback (NOT secure, but better than plaintext)
    return Buffer.from(plaintext).toString('base64') + '.fallback';
  }
  const encrypted = safeStorage.encryptString(plaintext);
  return encrypted.toString('base64');
}

/**
 * Decrypts a string that was encrypted with encryptSecure()
 */
function decryptSecure(encryptedBase64: string): string {
  // Check for fallback encoding
  if (encryptedBase64.endsWith('.fallback')) {
    const base64Data = encryptedBase64.slice(0, -9);
    return Buffer.from(base64Data, 'base64').toString('utf-8');
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Cannot decrypt: secure storage not available');
  }
  const encrypted = Buffer.from(encryptedBase64, 'base64');
  return safeStorage.decryptString(encrypted);
}

/**
 * Masks a secret string for display (e.g., API keys)
 * Shows first 7 chars and last 4 chars: sk_live_...1234
 */
function maskSecret(secret: string): string {
  if (!secret || secret.length < 16) return '••••••••';
  return `${secret.slice(0, 7)}...${secret.slice(-4)}`;
}

let mainWindow: BrowserWindow | null = null;
let splashWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

// ── Tiny non-PHI UI prefs, readable before the encrypted DB unlocks ──
// (settings in the DB aren't available until the passphrase is entered, but the
// tray is created at app startup — so its prefs live in a plain JSON sidecar.)
function uiPrefsPath() {
  return path.join(app.getPath('userData'), 'ui-prefs.json');
}
// The standard PocketChart zoom: slightly zoomed out (~69%) so more of the chart
// fits on screen — per Lyda's preferred density. Users can change it any time
// (ctrl+wheel or the top-bar control); their choice persists in ui-prefs.json.
const DEFAULT_ZOOM_LEVEL = -2;

interface UiPrefs {
  closeToTray?: boolean;
  zoomLevel?: number;
  windowBounds?: { x: number; y: number; width: number; height: number };
  windowMaximized?: boolean;
  openAtLogin?: boolean;
}
function readUiPrefs(): UiPrefs {
  try {
    return JSON.parse(fs.readFileSync(uiPrefsPath(), 'utf8'));
  } catch {
    return {};
  }
}
function writeUiPrefs(prefs: UiPrefs) {
  try {
    fs.writeFileSync(uiPrefsPath(), JSON.stringify(prefs));
  } catch { /* non-critical */ }
}

// One zoom level for the whole app (see appZoom.ts for why it must be re-applied).
const appZoom = createAppZoom(
  readUiPrefs().zoomLevel ?? DEFAULT_ZOOM_LEVEL,
  (zoomLevel) => writeUiPrefs({ ...readUiPrefs(), zoomLevel }),
);

const isDev = process.env.NODE_ENV === 'development';
const FORCE_PRO = false;

// (userData isolation moved to ./bootstrap so it runs before DB import — see bootstrap.ts)

// ── Auto-Updater Configuration ──
autoUpdater.autoDownload = false;       // Don't download until user says yes
autoUpdater.autoInstallOnAppQuit = true; // Install on next restart after download

// TEST-ONLY feed override. When PC_UPDATE_FEED is set (NEVER in production),
// point the updater at a local/generic feed and allow "updating" to a lower
// version. This lets the full check→download→verify→install flow be exercised
// repeatedly against already-signed builds without cutting a new release —
// the primary use is validating the Authenticode publisher-name check. Inert
// whenever the env var is absent, so it has zero effect on shipped builds.
if (process.env.PC_UPDATE_FEED) {
  autoUpdater.setFeedURL({ provider: 'generic', url: process.env.PC_UPDATE_FEED });
  autoUpdater.allowDowngrade = true;
  console.warn(`[updater] TEST feed override active → ${process.env.PC_UPDATE_FEED} (allowDowngrade=true)`);
}

// ── IPC Error Wrapper ──
// Wraps every handler in try/catch so malformed args or DB errors
// return a structured error instead of crashing the main process.
// Recent errors for "Help / Report a problem". In memory only, never written
// to disk, and every message is scrubbed of anything patient-like before it is
// stored (see shared/problemReport.ts). Holds the last 10.
const SUPPORT_EMAIL = 'support@pocketchart.app';
const recentProblemErrors: ProblemErrorEntry[] = [];
function recordProblemError(where: string, err: unknown): void {
  try {
    const raw = err instanceof Error ? err.message : String(err);
    recentProblemErrors.push({ at: new Date().toISOString(), where: where.slice(0, 60), message: scrubForReport(raw) });
    if (recentProblemErrors.length > 10) recentProblemErrors.shift();
  } catch { /* never let error bookkeeping throw */ }
}

function safeHandle(
  channel: string,
  handler: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => any
): void {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await handler(event, ...args);
    } catch (err: any) {
      console.error(`[IPC Error] ${channel}:`, err);
      recordProblemError(channel, err);
      throw new Error(err?.message || 'An unexpected error occurred');
    }
  });
}

function createSplashWindow() {
  const iconPath = app.isPackaged
    ? path.join(path.dirname(app.getPath('exe')), 'icon.ico')
    : path.join(__dirname, '../../build/icon.ico');

  splashWindow = new BrowserWindow({
    width: 340,
    height: 400,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    icon: iconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const splashHtml = `
    <!DOCTYPE html>
    <html>
    <head>
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          display: flex;
          align-items: center;
          justify-content: center;
          height: 100vh;
          background: transparent;
          -webkit-app-region: drag;
          user-select: none;
        }
        .splash {
          background: white;
          border-radius: 20px;
          padding: 48px 40px;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 24px;
          box-shadow: 0 20px 60px rgba(0,0,0,0.15), 0 0 0 1px rgba(0,0,0,0.05);
        }
        .icon {
          width: 72px;
          height: 72px;
          border-radius: 18px;
          background: #0d9488;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .icon svg {
          width: 36px;
          height: 36px;
          color: white;
          fill: none;
          stroke: currentColor;
          stroke-width: 2;
          stroke-linecap: round;
          stroke-linejoin: round;
        }
        .title {
          font-size: 22px;
          font-weight: 700;
          color: #1a1a2e;
          letter-spacing: -0.3px;
        }
        .subtitle {
          font-size: 13px;
          color: #6b7280;
          margin-top: -16px;
        }
        .loader {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .loader-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #0d9488;
          animation: pulse 1.4s ease-in-out infinite;
        }
        .loader-dot:nth-child(2) { animation-delay: 0.2s; }
        .loader-dot:nth-child(3) { animation-delay: 0.4s; }
        @keyframes pulse {
          0%, 80%, 100% { opacity: 0.3; transform: scale(0.8); }
          40% { opacity: 1; transform: scale(1); }
        }
        .status {
          font-size: 12px;
          color: #9ca3af;
        }
      </style>
    </head>
    <body>
      <div class="splash">
        <div class="icon">
          <svg viewBox="0 0 24 24">
            <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/>
            <rect x="9" y="3" width="6" height="4" rx="2"/>
            <path d="M9 14l2 2 4-4"/>
          </svg>
        </div>
        <div class="title">PocketChart</div>
        <div class="subtitle">Therapy Notes</div>
        <div class="loader">
          <div class="loader-dot"></div>
          <div class="loader-dot"></div>
          <div class="loader-dot"></div>
        </div>
        <div class="status">Loading your practice data...</div>
      </div>
    </body>
    </html>
  `;

  splashWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml)}`);
  splashWindow.center();

  splashWindow.on('closed', () => {
    splashWindow = null;
  });
}

// Right-click context menu: spellcheck suggestions + standard clipboard actions.
// Electron shows NO context menu by default, so without this there's no
// right-click cut/copy/paste anywhere and no way to accept a spelling fix.
function wireContextMenu(win: BrowserWindow) {
  win.webContents.session.setSpellCheckerLanguages(['en-US']);
  win.webContents.on('context-menu', (_event, params) => {
    const template: Electron.MenuItemConstructorOptions[] = [];
    for (const suggestion of (params.dictionarySuggestions || []).slice(0, 5)) {
      template.push({ label: suggestion, click: () => win.webContents.replaceMisspelling(suggestion) });
    }
    if (params.misspelledWord) {
      template.push({
        label: `Add "${params.misspelledWord}" to dictionary`,
        click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      });
      template.push({ type: 'separator' });
    }
    if (params.isEditable) {
      template.push(
        { role: 'cut', enabled: params.selectionText.length > 0 },
        { role: 'copy', enabled: params.selectionText.length > 0 },
        { role: 'paste' },
        { type: 'separator' },
        { role: 'selectAll' },
      );
    } else if (params.selectionText) {
      template.push({ role: 'copy' });
    }
    if (template.length) Menu.buildFromTemplate(template).popup({ window: win });
  });
}

function createWindow() {
  const iconPath = app.isPackaged
    ? path.join(path.dirname(app.getPath('exe')), 'icon.ico')
    : path.join(__dirname, '../../build/icon.ico');

  // Restore the last window size/position if it still lands on a connected display.
  const savedBounds = readUiPrefs().windowBounds;
  const boundsVisible = savedBounds && screen.getAllDisplays().some((d) =>
    savedBounds.x < d.workArea.x + d.workArea.width &&
    savedBounds.x + savedBounds.width > d.workArea.x &&
    savedBounds.y < d.workArea.y + d.workArea.height &&
    savedBounds.y + savedBounds.height > d.workArea.y
  );

  mainWindow = new BrowserWindow({
    width: boundsVisible ? savedBounds!.width : 1400,
    height: boundsVisible ? savedBounds!.height : 900,
    ...(boundsVisible ? { x: savedBounds!.x, y: savedBounds!.y } : {}),
    // Small minimums on purpose: below ~1024px of content width the layout keeps
    // its shape and the content pane scrolls (see AppLayout) rather than crushing.
    minWidth: 480,
    minHeight: 360,
    icon: iconPath,
    title: isDev ? 'PocketChart [DEV] — test data only' : 'PocketChart',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
    show: false,
  });
  if (readUiPrefs().windowMaximized) mainWindow.maximize();

  // Persist bounds (debounced) so the next launch reopens where this one left off.
  let boundsSaveTimer: ReturnType<typeof setTimeout> | null = null;
  const saveWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const maximized = mainWindow.isMaximized();
    writeUiPrefs({
      ...readUiPrefs(),
      windowMaximized: maximized,
      // getNormalBounds = the un-maximized rect, so restoring maximized→unmaximize behaves.
      windowBounds: mainWindow.getNormalBounds(),
    });
  };
  const scheduleSaveWindowState = () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(saveWindowState, 500);
  };
  mainWindow.on('resize', scheduleSaveWindowState);
  mainWindow.on('move', scheduleSaveWindowState);
  mainWindow.on('maximize', scheduleSaveWindowState);
  mainWindow.on('unmaximize', scheduleSaveWindowState);

  // Right-click context menu + spellcheck (shared with pop-out note windows).
  wireContextMenu(mainWindow);

  if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  // Launched at login (tray option): stay hidden in the tray instead of popping the window.
  const startMinimized = process.argv.includes('--start-minimized');
  mainWindow.once('ready-to-show', () => {
    // Brief delay so the splash feels intentional, not flickery
    setTimeout(() => {
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.close();
      }
      if (!startMinimized) mainWindow?.show();
    }, startMinimized ? 0 : 800);
  });

  // Intercept all navigation attempts and open external URLs in system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Open external URLs in the default system browser
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
      return { action: 'deny' }; // Prevent Electron from opening a new window
    }
    return { action: 'allow' };
  });

  // Also handle clicks on links with target="_blank" or navigation away from app
  mainWindow.webContents.on('will-navigate', (event, url) => {
    // If navigating away from our app, open in external browser instead
    const appUrl = isDev ? 'http://localhost:3000' : 'file://';
    if (!url.startsWith(appUrl)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  // Zoom persists across launches, page changes and switching windows.
  appZoom.attach(mainWindow);

  // Closing the window quits the app. Close-to-tray is opt-in from the tray menu
  // ("Keep running in tray when window closes"): only then does X hide instead.
  mainWindow.on('close', (e) => {
    if (!isQuitting && tray && readUiPrefs().closeToTray === true) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function showMainWindow() {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } else {
    createWindow();
  }
}

function createTray() {
  const iconPath = app.isPackaged
    ? path.join(path.dirname(app.getPath('exe')), 'icon.ico')
    : path.join(__dirname, '../../build/icon.ico');
  try {
    tray = new Tray(iconPath);
  } catch {
    return; // missing icon shouldn't break startup
  }
  tray.setToolTip(isDev ? 'PocketChart [DEV]' : 'PocketChart');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open PocketChart', click: showMainWindow },
    { type: 'separator' },
    {
      label: 'Keep running in tray when window closes',
      type: 'checkbox',
      checked: readUiPrefs().closeToTray === true,
      click: (item) => writeUiPrefs({ ...readUiPrefs(), closeToTray: item.checked }),
    },
    {
      label: 'Start with Windows (in tray)',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      enabled: app.isPackaged, // meaningless in dev — it would register electron.exe
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--start-minimized'] });
        writeUiPrefs({ ...readUiPrefs(), openAtLogin: item.checked });
      },
    },
    { type: 'separator' },
    { label: 'Close App', click: () => { isQuitting = true; app.quit(); } },
  ]));
  tray.on('click', showMainWindow);
  tray.on('double-click', showMainWindow);
}

// Single instance: launching the shortcut while the app is hidden in the tray
// should surface the existing window, never start a second process on the DB.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}
app.on('second-instance', () => {
  showMainWindow();
});

// Any quit path (tray menu, auto-updater install, OS shutdown) must bypass close-to-tray.
app.on('before-quit', () => {
  isQuitting = true;
});

// ── UI zoom control (top-bar buttons; ctrl+wheel and the View menu are in appZoom.ts) ──
ipcMain.handle('zoom:get', () => ({
  level: appZoom.get(),
  defaultLevel: DEFAULT_ZOOM_LEVEL,
}));
ipcMain.handle('zoom:set', (_event, level: number) => appZoom.set(level));

// ── Pop-out windows (bulk note "bang out" flow) ──
// Opens an app route in its own smaller window: same preload/session, DB stays in
// the main process, so the child renders straight into the requested page.
const childWindows = new Set<BrowserWindow>();
ipcMain.handle('appWindows:open', (_event, route: string) => {
  if (typeof route !== 'string' || !route.startsWith('/')) throw new Error('Invalid route');
  const iconPath = app.isPackaged
    ? path.join(path.dirname(app.getPath('exe')), 'icon.ico')
    : path.join(__dirname, '../../build/icon.ico');
  const offset = (childWindows.size % 8) * 28; // cascade so stacked windows stay grabbable
  const win = new BrowserWindow({
    width: 1000,
    height: 760,
    x: 80 + offset,
    y: 50 + offset,
    minWidth: 480,
    minHeight: 360,
    icon: iconPath,
    title: 'PocketChart',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });
  // ?childWindow=1 → the renderer skips the initial PIN gate (spawned from an
  // already-unlocked session) — idle/suspend locking still applies.
  if (isDev) {
    win.loadURL(`http://localhost:3000/?childWindow=1#${route}`);
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: route, query: { childWindow: '1' } });
  }
  win.webContents.once('did-finish-load', () => {
    // The one-shot db:ready broadcast happened at startup — replay it for late windows.
    if (dbStartupComplete) win.webContents.send('db:ready');
  });
  appZoom.attach(win);
  wireContextMenu(win);
  childWindows.add(win);
  win.on('closed', () => {
    childWindows.delete(win);
    // Nudge the main window so dashboards/queues refresh their counts —
    // the user likely just finished (or signed) a note in the pop-out.
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('appWindows:closed');
    }
  });
  return true;
});

app.whenReady().then(() => {
  appZoom.installMenu();
  createSplashWindow();

  // Phase 1: Register encryption IPC handlers BEFORE the DB is open.
  // These allow the renderer to check encryption status and provide the passphrase.
  registerEncryptionIpcHandlers();

  // The main window loads and the renderer determines what screen to show:
  // - First run (no DB): onboarding with passphrase setup
  // - Existing encrypted DB: passphrase entry screen
  // - Existing unencrypted DB: migration screen
  // Once the passphrase is provided via IPC, completeDbStartup() is called
  // which inits the DB and registers all data IPC handlers.
  createWindow();
  createTray();

  // Check for updates after a short delay (don't block startup)
  if (!isDev) {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch((err) => {
        console.log('Auto-update check failed (offline or no releases):', err?.message);
      });
    }, 5000);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });

  // Lock the app when system suspends (laptop lid closed) or screen locks
  powerMonitor.on('suspend', () => {
    mainWindow?.webContents.send('system:lock');
  });
  powerMonitor.on('lock-screen', () => {
    mainWindow?.webContents.send('system:lock');
  });
});

// ── Encryption IPC Handlers (registered before DB is open) ──

let dbStartupComplete = false;

/**
 * Called after the renderer provides the correct passphrase.
 * Registers all data IPC handlers and signals the renderer that the DB is ready.
 */
function completeDbStartup() {
  if (dbStartupComplete) return; // prevent double-registration
  dbStartupComplete = true;
  registerIpcHandlers();
  mainWindow?.webContents.send('db:ready');
}

function registerEncryptionIpcHandlers() {
  // Determine the current encryption state for the renderer.
  // V2 LAUNCH: Encryption UI is bypassed. The DB always opens as plaintext.
  // If we find an encrypted DB from a previous session, auto-decrypt it first.
  // All encryption backend code remains in place for future re-enablement.
  ipcMain.handle('encryption:getStatus', (event) => {
    // A reload or a pop-out window asks again. The database is already open: opening it a second
    // time leaks a connection that keeps the file locked, which breaks restore. The main window
    // still needs db:ready after a reload, because that is what brings the PIN lock back.
    if (dbStartupComplete) {
      if (event.sender === mainWindow?.webContents) event.sender.send('db:ready');
      return { needsSetup: false, needsPassphrase: false, needsMigration: false };
    }

    const dbExists = databaseFileExists();
    const hasKeystore = keystoreExists();
    const isEncrypted = dbExists ? isDatabaseEncrypted() : false;

    console.log('[encryption:getStatus] V2 bypass mode', { dbExists, hasKeystore, isEncrypted });

    if (!dbExists) {
      // Fresh install — needs onboarding (practice info + PIN, no passphrase)
      // Clean up any orphaned keystore
      if (hasKeystore) {
        try { clearKeystore(); } catch {}
      }
      return { needsSetup: true, needsPassphrase: false, needsMigration: false };
    }

    // DB exists — check if it's encrypted
    // V2: Encryption was never released to users, so an encrypted DB is only from dev/testing.
    // Delete it and start fresh rather than attempting complex decryption.
    if (isEncrypted) {
      console.log('[encryption:getStatus] Found encrypted DB — deleting for V2 plaintext mode (dev data only)...');
      try {
        const dbDir = getDataPath();
        const dbFile = require('path').join(dbDir, 'pocketchart.db');
        for (const suffix of ['', '-wal', '-shm', '.decrypting', '.encrypting']) {
          const f = dbFile + suffix;
          if (require('fs').existsSync(f)) {
            try { require('fs').unlinkSync(f); } catch {}
          }
        }
        if (hasKeystore) {
          try { clearKeystore(); } catch {}
        }
        console.log('[encryption:getStatus] Encrypted DB removed. Treating as fresh install.');
      } catch (err: any) {
        console.error('[encryption:getStatus] Failed to remove encrypted DB:', err);
      }
      return { needsSetup: true, needsPassphrase: false, needsMigration: false };
    }

    // DB exists and is plaintext — just open it and complete startup
    try {
      initDatabase(); // No key = plaintext
      completeDbStartup();
      // Clean up any orphaned keystore
      if (hasKeystore) {
        try { clearKeystore(); } catch {}
      }
    } catch (err: any) {
      console.error('[encryption:getStatus] Failed to open plaintext DB:', err);
    }
    return { needsSetup: false, needsPassphrase: false, needsMigration: false };
  });

  // First-time setup: create DB.
  // V2 BYPASS: Create a plaintext DB (no encryption). The passphrase parameter
  // is accepted but ignored — the handler signature stays the same for compatibility.
  // Also exposed as encryption:setupPlaintext for the V2 onboarding flow.
  ipcMain.handle('encryption:setup', (_event, _passphrase: string) => {
    if (!dbStartupComplete) {
      initDatabase(); // No key = plaintext
      completeDbStartup();
    }
    return { success: true, recoveryKey: '' };
  });

  // V2: Plaintext DB setup (no passphrase needed at all)
  // Idempotent — safe to call multiple times (e.g., practice step then PIN step)
  ipcMain.handle('encryption:setupPlaintext', () => {
    if (!dbStartupComplete) {
      initDatabase(); // No key = plaintext
      completeDbStartup();
    }
    return { success: true };
  });

  // Unlock existing encrypted DB with passphrase.
  // V2 BYPASS: If the DB is encrypted, decrypt it to plaintext permanently,
  // clear the keystore, and open as plaintext. This is a one-time migration.
  ipcMain.handle('encryption:unlock', (_event, passphrase: string) => {
    try {
      // V2: This handler should rarely be called since encrypted DBs are auto-deleted.
      // Kept for safety — unlocks with passphrase, opens as plaintext.
      const masterKeyHex = unlockWithPassphrase(passphrase);
      initDatabase(masterKeyHex);
      completeDbStartup();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message || 'Incorrect passphrase' };
    }
  });

  // Unlock with recovery key (forgot passphrase flow)
  // V2 BYPASS: Same as above — decrypt to plaintext permanently.
  ipcMain.handle('encryption:unlockWithRecovery', (_event, recoveryKey: string) => {
    try {
      // V2: Rarely called since encrypted DBs are auto-deleted on startup.
      const masterKeyHex = unlockWithRecoveryKey(recoveryKey);
      initDatabase(masterKeyHex);
      completeDbStartup();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message || 'Incorrect recovery key' };
    }
  });

  // Change passphrase (re-wraps master key, no DB change)
  ipcMain.handle('encryption:changePassphrase', (_event, currentPassphrase: string, newPassphrase: string) => {
    try {
      changePassphrase(currentPassphrase, newPassphrase);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  // Generate new recovery key (invalidates old one)
  ipcMain.handle('encryption:regenerateRecoveryKey', (_event, passphrase: string) => {
    try {
      const newRecoveryKey = regenerateRecoveryKey(passphrase);
      return { success: true, recoveryKey: newRecoveryKey };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  // Verify passphrase correctness (for Settings page)
  ipcMain.handle('encryption:verifyPassphrase', (_event, passphrase: string) => {
    return verifyPassphrase(passphrase);
  });

  // Migrate existing unencrypted DB to encrypted
  ipcMain.handle('encryption:migrateAndSetup', (_event, passphrase: string) => {
    try {
      const { masterKeyHex, recoveryKey } = setupEncryption(passphrase);
      migrateToEncrypted(masterKeyHex);
      initDatabase(masterKeyHex);
      completeDbStartup();
      return { success: true, recoveryKey };
    } catch (err: any) {
      return { success: false, error: err.message || 'Migration failed' };
    }
  });

  // ── Restore IPC Handlers (available before DB is open) ──

  ipcMain.handle('restore:pickFile', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Select PocketChart Backup',
      filters: [
        { name: 'PocketChart Backup', extensions: ['pcbackup', 'db'] },
      ],
      properties: ['openFile'],
    });
    if (canceled || !filePaths?.[0]) return null;
    return filePaths[0];
  });

  // Backups made since V2 aren't encrypted, so the screens only ask for a passphrase when this is true.
  ipcMain.handle('restore:needsPassphrase', (_event, filePath: string) => {
    let tempDir: string | null = null;
    try {
      const extracted = extractBackupArchive(filePath);
      tempDir = extracted.tempDir;
      return !isPlaintextDbFile(extracted.dbPath);
    } finally {
      cleanupTempDir(tempDir);
    }
  });

  ipcMain.handle('restore:validateAndSummarize', (_event, filePath: string, passphrase: string) => {
    let tempDir: string | null = null;
    try {
      const extracted = extractBackupArchive(filePath);
      tempDir = extracted.tempDir;

      const masterKeyHex = resolveBackupKey(extracted, passphrase);

      const stats = fs.statSync(filePath);
      const summary = validateBackupFile(extracted.dbPath, masterKeyHex);

      if (!summary.validationPassed) {
        return { error: 'Backup file failed validation — it may be corrupt or not a PocketChart database.' };
      }

      if (!summary.isCompatible) {
        return { error: `This backup was created with a newer version of PocketChart (schema v${summary.schemaVersion}). Please update PocketChart first.` };
      }

      return {
        summary: {
          ...summary,
          filePath,
          fileSize: stats.size,
          fileModified: stats.mtime.toISOString(),
          isEncrypted: !!masterKeyHex,
          currentSchemaVersion: 40,
        },
      };
    } catch (err: any) {
      return { error: err.message || 'Failed to validate backup' };
    } finally {
      cleanupTempDir(tempDir);
    }
  });

  ipcMain.handle('restore:execute', (_event, filePath: string, passphrase: string) => {
    let tempDir: string | null = null;
    try {
      const extracted = extractBackupArchive(filePath, true);
      tempDir = extracted.tempDir;

      const masterKeyHex = resolveBackupKey(extracted, passphrase);

      assertRestorable(extracted.dbPath, masterKeyHex);

      // Auto-backup current DB if it exists. If that fails, stop: nothing has been replaced yet.
      const currentDbPath = path.join(getDataPath(), 'pocketchart.db');
      if (fs.existsSync(currentDbPath)) {
        const backupName = `pocketchart_pre_restore_backup_${Date.now()}.db`;
        snapshotDatabase(path.join(getDataPath(), backupName));
      }

      // Close existing DB if open
      try { closeDatabase(); } catch {}

      // Copy backup over current
      restoreFullDatabase(extracted.dbPath);
      const files = restoreBackupFiles(extracted.filesDir);

      // Encrypted backup: re-wrap the master key with the passphrase and a new recovery key
      const recoveryKey = masterKeyHex ? replaceKeystoreForRestore(masterKeyHex, passphrase) : undefined;

      // Open restored DB and run migrations
      initDatabase(masterKeyHex);
      completeDbStartup();

      return { success: true, recoveryKey, ...files };
    } catch (err: any) {
      return { success: false, error: err.message || 'Restore failed' };
    } finally {
      cleanupTempDir(tempDir);
    }
  });
}

// ── Auto-Updater Events ──
// Forward update events to the renderer so we can show UI notifications
autoUpdater.on('update-available', (info) => {
  console.log('Update available:', info.version);
  mainWindow?.webContents.send('update:available', {
    version: info.version,
    releaseNotes: info.releaseNotes,
    releaseDate: info.releaseDate,
  });
});

autoUpdater.on('update-not-available', () => {
  console.log('App is up to date');
  mainWindow?.webContents.send('update:not-available');
});

autoUpdater.on('download-progress', (progress) => {
  mainWindow?.webContents.send('update:download-progress', {
    percent: Math.round(progress.percent),
    transferred: progress.transferred,
    total: progress.total,
  });
});

autoUpdater.on('update-downloaded', (info) => {
  console.log('Update downloaded:', info.version);
  mainWindow?.webContents.send('update:downloaded', {
    version: info.version,
  });
});

autoUpdater.on('error', (err) => {
  const message = err?.message || String(err) || 'Unknown updater error';
  console.error('Auto-updater error:', message);
  // Forward to renderer so the UI can show a real diagnosis instead of a generic spinner.
  mainWindow?.webContents.send('update:error', { message });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    closeDatabase();
    app.quit();
  }
});

// ── Session & Audit ──
const sessionId = crypto.randomUUID();
const deviceIdentifier = os.hostname();

// ── Backup Archive Helper ──

/**
 * Extract a backup file and return the database path + optional keystore data.
 * Supports both .pcbackup (zip) and legacy .db formats.
 *
 * @returns { dbPath, keystoreData, tempDir } — tempDir should be cleaned up by the caller
 */
function extractBackupArchive(filePath: string, withFiles = false): {
  dbPath: string;
  keystoreData: KeystoreData | null;
  tempDir: string | null;
  /** With withFiles: a folder holding the backup's documents and logo, or null when it has none. */
  filesDir: string | null;
} {
  // Try to detect zip format by reading first bytes
  let isZip = false;
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    // ZIP magic number: PK\x03\x04
    isZip = buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04;
  } catch {
    isZip = false;
  }

  if (isZip) {
    const zip = new AdmZip(filePath);
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocketchart-restore-'));

    // Extract DB file
    const dbEntry = zip.getEntry('pocketchart.db');
    if (!dbEntry) {
      throw new Error('Backup archive does not contain pocketchart.db');
    }
    zip.extractEntryTo(dbEntry, tempDir, false, true);
    const extractedDbPath = path.join(tempDir, 'pocketchart.db');

    // Extract keystore (optional — might not exist in older backups)
    let keystoreData: KeystoreData | null = null;
    const keystoreEntry = zip.getEntry('keystore.json');
    if (keystoreEntry) {
      try {
        const jsonStr = keystoreEntry.getData().toString('utf-8');
        keystoreData = JSON.parse(jsonStr) as KeystoreData;
      } catch {
        keystoreData = null;
      }
    }

    // Documents and the logo (backups made since v1.13). Only names that stay inside the folder are written.
    const filesDir = withFiles ? extractBackupFiles(zip, path.join(tempDir, 'files')) : null;

    return { dbPath: extractedDbPath, keystoreData, tempDir, filesDir };
  }

  // Legacy .db file — no keystore bundled
  return { dbPath: filePath, keystoreData: null, tempDir: null, filesDir: null };
}

/**
 * Write a .pcbackup: a zip with a complete copy of the database, the documents uploaded to charts,
 * agencies and My Vault, the practice logo, and the keystore if there is one.
 */
async function writeBackupArchive(filePath: string): Promise<void> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocketchart-backup-'));
  // Written under another name and renamed at the end, so a backup that stops partway (full disk,
  // unplugged drive) never looks like a good one or replaces one.
  const partial = `${filePath}.partial`;
  try {
    const snapshotPath = path.join(tempDir, 'pocketchart.db');
    snapshotDatabase(snapshotPath);
    await new Promise<void>((resolve, reject) => {
      const output = fs.createWriteStream(partial);
      const archive = archiver('zip', { zlib: { level: 1 } });
      output.on('close', () => resolve());
      output.on('error', (err: Error) => reject(err));
      archive.on('error', (err: Error) => reject(err));
      archive.pipe(output);
      archive.file(snapshotPath, { name: 'pocketchart.db' });
      addBackupFiles(archive, getDataPath());
      const keystoreData = loadKeystore();
      if (keystoreData) {
        archive.append(JSON.stringify(keystoreData, null, 2), { name: 'keystore.json' });
      }
      archive.finalize();
    });
    fs.renameSync(partial, filePath);
  } catch (err) {
    try { fs.rmSync(partial, { force: true }); } catch { /* the drive may be gone */ }
    throw err;
  } finally {
    cleanupTempDir(tempDir);
  }
}

/**
 * The key for a backup's database: '' when the backup isn't encrypted, which is every backup
 * made since V2. Only old encrypted backups need the passphrase.
 */
function resolveBackupKey(extracted: { dbPath: string; keystoreData: KeystoreData | null }, passphrase: string): string {
  if (isPlaintextDbFile(extracted.dbPath)) return '';
  if (extracted.keystoreData) return unlockFromExternalKeystore(extracted.keystoreData, passphrase);
  if (keystoreExists()) return unlockWithPassphrase(passphrase);
  throw new Error('This backup is encrypted and its key is not in the file, so it cannot be opened.');
}

/** Refuse a backup that is damaged or too new. Runs before anything current is replaced. */
function assertRestorable(dbPath: string, masterKeyHex: string): void {
  const check = validateBackupFile(dbPath, masterKeyHex);
  if (!check.validationPassed) throw new Error('This backup is incomplete or not a PocketChart database, so nothing was changed.');
  if (!check.isCompatible) throw new Error(`This backup was made by a newer version of PocketChart (schema v${check.schemaVersion}). Please update PocketChart first.`);
}

/**
 * Clean up a temporary directory created by extractBackupArchive.
 */
function cleanupTempDir(tempDir: string | null): void {
  if (!tempDir) return;
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
}

/**
 * After a full restore: puts the backup's documents and logo into the data folder. The database is
 * already restored by then, so a problem here is reported, not thrown.
 */
function restoreBackupFiles(filesDir: string | null): { filesAdded: number; filesProblem?: string } {
  if (!filesDir) return { filesAdded: 0 };
  let added = 0;
  let failed = 0;
  try {
    ({ added, failed } = putBackFiles(filesDir, getDataPath()));
  } catch (err: any) {
    console.error('[Restore] Documents could not be put back:', err?.message);
    failed = 1;
  }
  if (!failed) return { filesAdded: added };
  const filesProblem = 'Your records were restored, but some documents could not be copied back. Check that your disk has free space, then restore the same backup again. Files that are already back are left alone.';
  // Said here, before the restart that follows a restore from Settings would hide it.
  dialog.showErrorBox('Some documents were not restored', filesProblem);
  return { filesAdded: added, filesProblem };
}

/** A saved timestamp as the local date and time it happened ("Dec 19, 2026, 3:10 PM"). */
function formatStamp(stamp: unknown): string {
  const d = stamp ? new Date(String(stamp)) : null;
  return d && !isNaN(d.getTime())
    ? d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '';
}

function registerIpcHandlers() {
  const db = getDatabase();

  // ── Fax Router (multi-provider abstraction) ──
  const faxRouter = new FaxRouter();
  try {
    faxRouter.initialize(db, decryptSecure, encryptSecure);
  } catch (err) {
    console.error('[FaxRouter] Failed to initialize (non-fatal):', err);
  }

  // ── Messaging Router (email now; SMS later) ──
  const messagingRouter = new MessagingRouter();
  try {
    messagingRouter.initialize(db, decryptSecure, encryptSecure);
  } catch (err) {
    console.error('[MessagingRouter] Failed to initialize (non-fatal):', err);
  }

  // ── Clearinghouse Router (multi-provider abstraction) ──
  const clearinghouseRouter = new ClearinghouseRouter();
  try {
    clearinghouseRouter.initialize(db, decryptSecure);
  } catch (err) {
    console.error('[ClearinghouseRouter] Failed to initialize (non-fatal):', err);
  }

  // ── Audit Log Helper ──
  function auditLog(params: {
    actionType: string;
    entityType: string;
    entityId?: number | null;
    clientId?: number | null;
    detail?: Record<string, any> | null;
    contentHash?: string | null;
  }) {
    try {
      // Build hash chain: each entry includes a hash linking to the previous entry
      const previousEntry = db.prepare(
        'SELECT id, entry_hash FROM audit_log WHERE entry_hash IS NOT NULL ORDER BY id DESC LIMIT 1'
      ).get() as { id: number; entry_hash: string } | undefined;
      const previousHash = previousEntry?.entry_hash || 'GENESIS';
      const now = new Date().toISOString();
      const entryContent = JSON.stringify({
        actionType: params.actionType,
        entityType: params.entityType,
        entityId: params.entityId ?? null,
        clientId: params.clientId ?? null,
        timestamp: now,
      });
      const entryHash = crypto.createHash('sha256')
        .update(previousHash + entryContent)
        .digest('hex');

      // `action` is a legacy NOT-NULL column from migration v13; mirror actionType
      // into it so the constraint is satisfied without a table-recreate migration.
      db.prepare(`
        INSERT INTO audit_log (timestamp, user_id, user_role, session_id, action, action_type,
          entity_type, entity_id, client_id, detail, content_hash, device_identifier, entry_hash)
        VALUES (datetime('now'), 1, 'owner', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        sessionId,
        params.actionType,
        params.actionType,
        params.entityType,
        params.entityId ?? null,
        params.clientId ?? null,
        params.detail ? JSON.stringify(params.detail) : null,
        params.contentHash ?? null,
        deviceIdentifier,
        entryHash
      );
    } catch (err) {
      console.error('Audit log write failed:', err);
    }
  }

  /** Compute SHA-256 of canonical JSON for content integrity */
  function computeContentHash(content: Record<string, any>): string {
    const canonical = JSON.stringify(content, Object.keys(content).sort());
    return crypto.createHash('sha256').update(canonical).digest('hex');
  }

  // ── App Info ──
  safeHandle('app:getVersion', () => {
    return app.getVersion();
  });

  // ── Help / Report a problem ──
  // Only technical context: version, Windows version, and scrubbed recent errors.
  safeHandle('help:getDiagnostics', (): ProblemDiagnostics => {
    return {
      appVersion: app.getVersion(),
      os: `${os.type() === 'Windows_NT' ? 'Windows' : os.type()} ${os.release()}`,
      recentErrors: recentProblemErrors.slice(-5),
    };
  });
  // Errors the page itself hit (crashes, unhandled promise failures).
  safeHandle('help:recordPageError', (_event, message: unknown) => {
    recordProblemError('page', message);
  });
  // Opens the user's email app with the report filled in. The recipient is
  // fixed here, so the page can't use this to email anyone else. Windows caps
  // mailto links at roughly 2,000 characters, so a long report is cut short
  // (the Copy button in the panel always has the full text).
  safeHandle('help:openReportEmail', async (_event, data: { subject: string; body: string }) => {
    const subject = String(data?.subject ?? '').slice(0, 150);
    let body = String(data?.body ?? '');
    const build = (b: string) => `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(b)}`;
    const note = '\n\n(Cut short. Use Copy in PocketChart for the full report.)';
    if (build(body).length > 1900) {
      while (body.length > 0 && build(body + note).length > 1900) body = body.slice(0, -50);
      body += note;
    }
    await shell.openExternal(build(body));
    return true;
  });

  // ── Auto-Update IPC ──
  safeHandle('update:check', async () => {
    if (isDev) return { updateAvailable: false };
    try {
      const result = await autoUpdater.checkForUpdates();
      return { updateAvailable: !!result?.updateInfo };
    } catch {
      return { updateAvailable: false };
    }
  });

  // Two copies are made before an update: a quick safety copy of the database beside the live one
  // (no documents, same computer, so it never counts as a backup), then the real backup into the
  // user's backup folder. When the real one can't be made, nothing is downloaded: the pop-up asks,
  // and calls again with backup 'made' (they saved one by hand) or 'declined'.
  safeHandle('update:download', async (_event, opts?: { backup?: 'made' | 'declined' }) => {
    const backupDir = getDataPath();
    const srcDb = path.join(backupDir, 'pocketchart.db');
    const backupName = `pocketchart_pre_update_${new Date().toISOString().slice(0, 10)}.db`;
    const backupDest = path.join(backupDir, backupName);

    try {
      if (!fs.existsSync(srcDb)) {
        throw new Error('Database file not found');
      }
      snapshotDatabase(backupDest); // throws if the copy is incomplete
      const destStat = fs.statSync(backupDest);
      console.log('Pre-update safety copy verified:', backupDest, `(${destStat.size} bytes)`);
    } catch (backupErr: any) {
      console.error('Pre-update safety copy FAILED:', backupErr);
      // A real backup they just saved somewhere else is better than this copy, so it's enough.
      if (opts?.backup !== 'made') {
        mainWindow?.webContents.send('update:backup-failed', { message: backupErr?.message || 'Backup failed' });
        throw new Error(`Backup required before update. Backup failed: ${backupErr.message}`);
      }
    }

    if (!opts?.backup) {
      try {
        await backUpToFolder('before_update');
      } catch (err: any) {
        const reason = err?.message === 'NO_BACKUP_FOLDER' ? 'no-folder'
          : err?.message === 'BACKUP_FOLDER_NOT_FOUND' || err?.message === 'BACKUP_FOLDER_NOT_WRITABLE' ? 'unreachable' : 'failed';
        if (reason === 'failed') console.error('Backup before update failed:', err);
        return { needsBackup: reason };
      }
    }
    mainWindow?.webContents.send('update:backup-complete');

    // Now attempt the actual download. Surface download
    // failures as their own state so we don't blame the backup step.
    try {
      await autoUpdater.downloadUpdate();
      return {};
    } catch (downloadErr: any) {
      const message = downloadErr?.message || String(downloadErr) || 'Update download failed';
      console.error('Update download FAILED:', message);
      mainWindow?.webContents.send('update:download-failed', { message });
      throw new Error(`Download failed: ${message}`);
    }
  });

  safeHandle('update:install', () => {
    autoUpdater.quitAndInstall(false, true);
  });

  // ── Practice ──
  safeHandle('practice:get', () => {
    return db.prepare('SELECT * FROM practice WHERE id = 1').get() || null;
  });

  safeHandle('practice:save', (_event, data) => {
    const existing = db.prepare('SELECT * FROM practice WHERE id = 1').get() as any;
    if (existing) {
      // Merge: only overwrite fields that are actually provided in `data`
      db.prepare(`
        UPDATE practice SET name=?, address=?, city=?, state=?, zip=?, phone=?, npi=?, tax_id=?,
        license_number=?, license_state=?, discipline=?, taxonomy_code=? WHERE id=1
      `).run(
        data.name ?? existing.name ?? '', data.address ?? existing.address ?? '',
        data.city ?? existing.city ?? '', data.state ?? existing.state ?? '',
        data.zip ?? existing.zip ?? '', data.phone ?? existing.phone ?? '',
        data.npi ?? existing.npi ?? '', data.tax_id ?? existing.tax_id ?? '',
        data.license_number ?? existing.license_number ?? '', data.license_state ?? existing.license_state ?? '',
        data.discipline ?? existing.discipline ?? 'PT', data.taxonomy_code ?? existing.taxonomy_code ?? ''
      );
    } else {
      db.prepare(`
        INSERT INTO practice (id, name, address, city, state, zip, phone, npi, tax_id,
        license_number, license_state, discipline, taxonomy_code)
        VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        data.name || '', data.address || '', data.city || '', data.state || '',
        data.zip || '', data.phone || '', data.npi || '', data.tax_id || '',
        data.license_number || '', data.license_state || '', data.discipline || 'PT',
        data.taxonomy_code || ''
      );
    }
    return db.prepare('SELECT * FROM practice WHERE id = 1').get();
  });

  // ── Clients ──
  safeHandle('clients:list', (_event, filters?: { status?: string; discipline?: string; search?: string }) => {
    let query = 'SELECT * FROM clients WHERE deleted_at IS NULL';
    const params: any[] = [];

    if (filters?.status) {
      query += ' AND status = ?';
      params.push(filters.status);
    }
    if (filters?.discipline) {
      query += ' AND discipline = ?';
      params.push(filters.discipline);
    }
    if (filters?.search) {
      // Third clause matches a typed FULL name ("Jane Doe") — without it a full-name
      // search finds nobody and the calendar quick-add offers to create a duplicate chart.
      query += " AND (first_name LIKE ? OR last_name LIKE ? OR (first_name || ' ' || last_name) LIKE ?)";
      params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
    }

    query += ' ORDER BY last_name, first_name';
    return db.prepare(query).all(...params);
  });

  safeHandle('clients:get', (_event, id: number) => {
    return db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(id);
  });

  safeHandle('clients:create', (_event, data) => {
    const result = db.prepare(`
      INSERT INTO clients (first_name, last_name, dob, phone, email, address, city, state, zip, gender, mrn,
        primary_dx_code, primary_dx_description, secondary_dx, default_cpt_code,
        insurance_payer, insurance_member_id, insurance_group, insurance_payer_id,
        subscriber_relationship, subscriber_first_name, subscriber_last_name, subscriber_dob,
        referring_physician, referring_npi, referring_physician_qualifier,
        referring_fax, referring_physician_id, referral_source,
        onset_date, onset_qualifier, employment_related, auto_accident, auto_accident_state,
        other_accident, claim_accept_assignment, patient_signature_source, insured_signature_source,
        prior_auth_number, additional_claim_info, service_facility_name, service_facility_npi,
        status, discipline,
        send_appointment_reminders, reminder_channel, sms_consent_at, additional_emails,
        default_place_of_service, default_modifiers, fax)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.first_name, data.last_name, data.dob, data.phone, data.email, data.address,
      data.city || '', data.state || '', data.zip || '', data.gender || '', data.mrn || '',
      data.primary_dx_code, data.primary_dx_description, data.secondary_dx || '[]',
      data.default_cpt_code, data.insurance_payer, data.insurance_member_id,
      data.insurance_group, data.insurance_payer_id || '',
      data.subscriber_relationship || '18', data.subscriber_first_name || '',
      data.subscriber_last_name || '', data.subscriber_dob || '',
      data.referring_physician, data.referring_npi,
      data.referring_physician_qualifier || 'DN',
      data.referring_fax || '', data.referring_physician_id || null,
      data.referral_source || '',
      data.onset_date || '', data.onset_qualifier || '431',
      data.employment_related || 'N', data.auto_accident || 'N', data.auto_accident_state || '',
      data.other_accident || 'N', data.claim_accept_assignment || 'Y',
      data.patient_signature_source || 'SOF', data.insured_signature_source || 'SOF',
      data.prior_auth_number || '', data.additional_claim_info || '',
      data.service_facility_name || '', data.service_facility_npi || '',
      data.status || 'active', data.discipline,
      data.send_appointment_reminders ? 1 : 0, data.reminder_channel || 'sms', data.sms_consent_at || null,
      data.additional_emails || '',
      data.default_place_of_service || '', data.default_modifiers || '',
      String(data.fax || '').trim()
    );
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(result.lastInsertRowid) as any;
    auditLog({ actionType: 'client_created', entityType: 'client', entityId: client.id, clientId: client.id });
    return client;
  });

  safeHandle('clients:update', (_event, id: number, data) => {
    // Track which fields changed for audit trail
    const before = db.prepare('SELECT * FROM clients WHERE id = ?').get(id) as any;
    const auditKeys = ['first_name','last_name','dob','phone','email','address','city','state','zip','gender',
      'primary_dx_code','primary_dx_description','default_cpt_code','insurance_payer','insurance_member_id',
      'insurance_group','insurance_payer_id','subscriber_relationship','subscriber_first_name','subscriber_last_name',
      'subscriber_dob','referring_physician','referring_npi','referring_physician_qualifier','referral_source',
      'onset_date','onset_qualifier','employment_related','auto_accident','auto_accident_state','other_accident',
      'claim_accept_assignment','patient_signature_source','insured_signature_source','prior_auth_number',
      'additional_claim_info','service_facility_name','service_facility_npi','status','discipline',
      'default_place_of_service','default_modifiers'];
    const changedFields: string[] = [];
    if (before) {
      for (const key of auditKeys) {
        if (before[key] !== data[key]) changedFields.push(key);
      }
      if (data.fax !== undefined && (before.fax || '') !== String(data.fax || '').trim()) changedFields.push('fax');
    }

    db.prepare(`
      UPDATE clients SET first_name=?, last_name=?, dob=?, phone=?, email=?, address=?,
        city=?, state=?, zip=?, gender=?, mrn=?,
        primary_dx_code=?, primary_dx_description=?, secondary_dx=?, default_cpt_code=?,
        insurance_payer=?, insurance_member_id=?, insurance_group=?, insurance_payer_id=?,
        subscriber_relationship=?, subscriber_first_name=?, subscriber_last_name=?, subscriber_dob=?,
        referring_physician=?, referring_npi=?, referring_physician_qualifier=?,
        referring_fax=?, referring_physician_id=?, referral_source=?,
        onset_date=?, onset_qualifier=?, employment_related=?, auto_accident=?, auto_accident_state=?,
        other_accident=?, claim_accept_assignment=?, patient_signature_source=?, insured_signature_source=?,
        prior_auth_number=?, additional_claim_info=?, service_facility_name=?, service_facility_npi=?,
        status=?, discipline=?,
        send_appointment_reminders=?, reminder_channel=?, sms_consent_at=?, additional_emails=?,
        default_place_of_service=?, default_modifiers=?, fax=?,
        updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND deleted_at IS NULL
    `).run(
      data.first_name, data.last_name, data.dob, data.phone, data.email, data.address,
      data.city || '', data.state || '', data.zip || '', data.gender || '', data.mrn || '',
      data.primary_dx_code, data.primary_dx_description, data.secondary_dx || '[]',
      data.default_cpt_code, data.insurance_payer, data.insurance_member_id,
      data.insurance_group, data.insurance_payer_id || '',
      data.subscriber_relationship || '18', data.subscriber_first_name || '',
      data.subscriber_last_name || '', data.subscriber_dob || '',
      data.referring_physician, data.referring_npi,
      data.referring_physician_qualifier || 'DN',
      data.referring_fax || '', data.referring_physician_id || null,
      data.referral_source || '',
      data.onset_date || '', data.onset_qualifier || '431',
      data.employment_related || 'N', data.auto_accident || 'N', data.auto_accident_state || '',
      data.other_accident || 'N', data.claim_accept_assignment || 'Y',
      data.patient_signature_source || 'SOF', data.insured_signature_source || 'SOF',
      data.prior_auth_number || '', data.additional_claim_info || '',
      data.service_facility_name || '', data.service_facility_npi || '',
      data.status, data.discipline,
      data.send_appointment_reminders ? 1 : 0, data.reminder_channel || 'sms', data.sms_consent_at || null,
      data.additional_emails ?? before?.additional_emails ?? '',
      data.default_place_of_service ?? before?.default_place_of_service ?? '',
      data.default_modifiers ?? before?.default_modifiers ?? '',
      // Callers that don't send a fax number leave the one on file alone.
      data.fax !== undefined ? String(data.fax || '').trim() : (before?.fax ?? ''),
      id
    );

    if (changedFields.length > 0) {
      auditLog({ actionType: 'client_modified', entityType: 'client', entityId: id, clientId: id, detail: { fields_changed: changedFields } });
    }

    // ── Audit: specific event when diagnosis changes (critical for clinical audit trail) ──
    if (before && before.primary_dx_code !== data.primary_dx_code) {
      auditLog({ actionType: 'diagnosis_changed', entityType: 'client', entityId: id, clientId: id,
        detail: { old_code: before.primary_dx_code || '', old_description: before.primary_dx_description || '',
                  new_code: data.primary_dx_code || '', new_description: data.primary_dx_description || '' } });
    }

    return db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
  });

  // Soft delete: sets deleted_at timestamp instead of hard deleting
  safeHandle('clients:delete', (_event, id: number) => {
    const signedNotes = (db.prepare(
      "SELECT COUNT(*) as count FROM notes WHERE client_id = ? AND signed_at IS NOT NULL AND deleted_at IS NULL"
    ).get(id) as any)?.count || 0;
    const signedEvals = (db.prepare(
      "SELECT COUNT(*) as count FROM evaluations WHERE client_id = ? AND signed_at IS NOT NULL AND deleted_at IS NULL"
    ).get(id) as any)?.count || 0;
    db.prepare(
      "UPDATE clients SET status = 'discharged', deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL"
    ).run(id);
    auditLog({ actionType: 'client_archived', entityType: 'client', entityId: id, clientId: id, detail: { signedNotes, signedEvals } });
    return true;
  });

  safeHandle('clients:canRemove', (_event, id: number) => {
    const notes = (db.prepare(
      "SELECT COUNT(*) as count FROM notes WHERE client_id = ? AND deleted_at IS NULL"
    ).get(id) as any)?.count || 0;
    const evals = (db.prepare(
      "SELECT COUNT(*) as count FROM evaluations WHERE client_id = ? AND deleted_at IS NULL"
    ).get(id) as any)?.count || 0;
    const appts = (db.prepare(
      "SELECT COUNT(*) as count FROM appointments WHERE client_id = ? AND deleted_at IS NULL"
    ).get(id) as any)?.count || 0;
    const goals = (db.prepare(
      "SELECT COUNT(*) as count FROM goals WHERE client_id = ? AND deleted_at IS NULL"
    ).get(id) as any)?.count || 0;
    const hasClinicalData = notes + evals + appts + goals > 0;
    return { canRemove: !hasClinicalData, notes, evals, appts, goals };
  });

  safeHandle('clients:remove', (_event, id: number) => {
    // Safety check: only allow removal if no clinical data
    const notes = (db.prepare(
      "SELECT COUNT(*) as count FROM notes WHERE client_id = ? AND deleted_at IS NULL"
    ).get(id) as any)?.count || 0;
    const evals = (db.prepare(
      "SELECT COUNT(*) as count FROM evaluations WHERE client_id = ? AND deleted_at IS NULL"
    ).get(id) as any)?.count || 0;
    const appts = (db.prepare(
      "SELECT COUNT(*) as count FROM appointments WHERE client_id = ? AND deleted_at IS NULL"
    ).get(id) as any)?.count || 0;
    const goals = (db.prepare(
      "SELECT COUNT(*) as count FROM goals WHERE client_id = ? AND deleted_at IS NULL"
    ).get(id) as any)?.count || 0;

    if (notes + evals + appts + goals > 0) {
      throw new Error('Cannot remove a client with clinical records. Use discharge instead.');
    }

    const removeOp = db.transaction(() => {
      // Soft-delete the client
      db.prepare(
        "UPDATE clients SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL"
      ).run(id);

      // Revert any linked waitlist entry back to 'waiting'
      db.prepare(
        "UPDATE waitlist SET status = 'waiting', converted_client_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE converted_client_id = ? AND deleted_at IS NULL"
      ).run(id);
    });
    removeOp();

    auditLog({ actionType: 'client_removed', entityType: 'client', entityId: id, clientId: id, detail: { reason: 'empty_chart_removal' } });
    return true;
  });

  // ── Goals ──
  safeHandle('goals:listByClient', (_event, clientId: number) => {
    return db.prepare(
      'SELECT * FROM goals WHERE client_id = ? AND deleted_at IS NULL ORDER BY created_at DESC'
    ).all(clientId);
  });

  safeHandle('goals:create', (_event, data) => {
    const result = db.prepare(`
      INSERT INTO goals (client_id, goal_text, goal_type, category, status, target_date,
        measurement_type, baseline, target, baseline_value, target_value, instrument,
        pattern_id, components_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(data.client_id, data.goal_text, data.goal_type, data.category,
      data.status || 'active', data.target_date,
      data.measurement_type || 'percentage',
      data.baseline || 0, data.target || 0,
      data.baseline_value || '', data.target_value || '',
      data.instrument || '',
      data.pattern_id || '', data.components_json || '');
    const goal = db.prepare('SELECT * FROM goals WHERE id = ?').get(result.lastInsertRowid) as any;
    auditLog({ actionType: 'goal_created', entityType: 'goal', entityId: goal.id, clientId: data.client_id });
    return goal;
  });

  safeHandle('goals:update', (_event, id: number, data) => {
    const before = db.prepare('SELECT * FROM goals WHERE id = ?').get(id) as any;
    const isEstablished = before?.source_document_id != null;

    if (isEstablished) {
      // Established goals: only status, met_date and the target date can change.
      // The target date moves when a recert extends the plan of care; the goal's
      // wording and measures stay locked.
      db.prepare(`
        UPDATE goals SET status=?, met_date=?, target_date=COALESCE(?, target_date)
        WHERE id=? AND deleted_at IS NULL
      `).run(data.status, data.met_date, data.target_date ?? null, id);
    } else {
      // Pending goals: allow full updates including measurement fields
      db.prepare(`
        UPDATE goals SET goal_text=?, goal_type=?, category=?, status=?, target_date=?, met_date=?,
          measurement_type=?, baseline=?, target=?, baseline_value=?, target_value=?, instrument=?,
          pattern_id=?, components_json=?
        WHERE id=? AND deleted_at IS NULL
      `).run(data.goal_text, data.goal_type, data.category, data.status,
        data.target_date, data.met_date,
        data.measurement_type ?? before?.measurement_type ?? 'percentage',
        data.baseline ?? before?.baseline ?? 0, data.target ?? before?.target ?? 0,
        data.baseline_value ?? before?.baseline_value ?? '',
        data.target_value ?? before?.target_value ?? '',
        data.instrument ?? before?.instrument ?? '',
        data.pattern_id ?? before?.pattern_id ?? '',
        data.components_json ?? before?.components_json ?? '',
        id);
    }

    const goal = db.prepare('SELECT * FROM goals WHERE id = ?').get(id) as any;

    // Determine specific audit action
    if (data.status === 'met' && before?.status !== 'met') {
      auditLog({ actionType: 'goal_met', entityType: 'goal', entityId: id, clientId: before?.client_id });
    } else if (data.status === 'discontinued' && before?.status !== 'discontinued') {
      auditLog({ actionType: 'goal_discontinued', entityType: 'goal', entityId: id, clientId: before?.client_id });
    } else {
      auditLog({ actionType: 'goal_modified', entityType: 'goal', entityId: id, clientId: before?.client_id });
    }

    return goal;
  });

  // Soft delete — blocked for established goals
  safeHandle('goals:delete', (_event, id: number) => {
    const goal = db.prepare('SELECT client_id, source_document_id FROM goals WHERE id = ?').get(id) as any;
    if (goal?.source_document_id != null) {
      throw new Error('Cannot delete an established goal. Change its status to discontinued instead.');
    }
    db.prepare('UPDATE goals SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL').run(id);
    auditLog({ actionType: 'goal_discontinued', entityType: 'goal', entityId: id, clientId: goal?.client_id });
    return true;
  });

  // Tag a goal as established by a signed document
  safeHandle('goals:tagSource', (_event, goalId: number, docId: number, docType: string) => {
    db.prepare(
      'UPDATE goals SET source_document_id = ?, source_document_type = ? WHERE id = ? AND source_document_id IS NULL'
    ).run(docId, docType, goalId);
    return true;
  });

  // ── Goal Progress History ──

  safeHandle('goals:getProgressHistory', (_event, goalId: number) => {
    return db.prepare(`
      SELECT id, goal_id, recorded_date, measurement_type, value, numeric_value,
             instrument, source_type, source_document_id
      FROM goal_progress_history
      WHERE goal_id = ? AND deleted_at IS NULL
      ORDER BY recorded_date ASC, id ASC
    `).all(goalId);
  });

  safeHandle('goals:getProgressHistoryBatch', (_event, goalIds: number[]) => {
    if (!goalIds.length) return {};
    const placeholders = goalIds.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT id, goal_id, recorded_date, measurement_type, value, numeric_value,
             instrument, source_type, source_document_id
      FROM goal_progress_history
      WHERE goal_id IN (${placeholders}) AND deleted_at IS NULL
      ORDER BY recorded_date ASC, id ASC
    `).all(...goalIds) as any[];

    const result: Record<number, any[]> = {};
    for (const row of rows) {
      if (!result[row.goal_id]) result[row.goal_id] = [];
      result[row.goal_id].push(row);
    }
    return result;
  });

  safeHandle('goals:addProgressEntry', (_event, data: {
    goal_id: number;
    client_id: number;
    recorded_date: string;
    measurement_type: string;
    value: string;
    numeric_value: number;
    instrument?: string;
    source_type: string;
    source_document_id: number;
  }) => {
    // Prevent duplicates: check if entry already exists for this goal + source document
    const existing = db.prepare(`
      SELECT id FROM goal_progress_history
      WHERE goal_id = ? AND source_document_id = ? AND source_type = ? AND deleted_at IS NULL
    `).get(data.goal_id, data.source_document_id, data.source_type) as any;

    if (existing) {
      db.prepare(`
        UPDATE goal_progress_history
        SET value = ?, numeric_value = ?, recorded_date = ?, measurement_type = ?, instrument = ?
        WHERE id = ?
      `).run(data.value, data.numeric_value, data.recorded_date,
             data.measurement_type, data.instrument || '', existing.id);
      return { id: existing.id };
    }

    const result = db.prepare(`
      INSERT INTO goal_progress_history
        (goal_id, client_id, recorded_date, measurement_type, value, numeric_value, instrument, source_type, source_document_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(data.goal_id, data.client_id, data.recorded_date,
           data.measurement_type, data.value, data.numeric_value,
           data.instrument || '', data.source_type, data.source_document_id);

    return { id: result.lastInsertRowid };
  });

  // ── Progress over time: skills / tasks tracked beside the goals ──
  // Each task has at most one entry per date: a level, an accuracy (percent) and a short note.

  safeHandle('progressTasks:listByClient', (_event, clientId: number) => {
    const tasks = db.prepare(
      'SELECT id, client_id, name, position, created_at FROM progress_tasks WHERE client_id = ? AND deleted_at IS NULL ORDER BY position, id'
    ).all(clientId) as any[];
    const entries = db.prepare(
      'SELECT id, task_id, recorded_date, level, accuracy, note FROM progress_task_entries WHERE client_id = ? AND deleted_at IS NULL ORDER BY recorded_date, id'
    ).all(clientId) as any[];
    return tasks.map((t) => ({ ...t, entries: entries.filter((e) => e.task_id === t.id) }));
  });

  safeHandle('progressTasks:create', (_event, data: { client_id: number; name: string }) => {
    const name = String(data?.name || '').trim().slice(0, 80);
    if (!name) throw new Error('Give the skill or task a name.');
    const client = db.prepare('SELECT id FROM clients WHERE id = ? AND deleted_at IS NULL').get(data.client_id) as any;
    if (!client) throw new Error('Client not found');
    const last = db.prepare('SELECT MAX(position) AS p FROM progress_tasks WHERE client_id = ? AND deleted_at IS NULL').get(data.client_id) as any;
    const result = db.prepare('INSERT INTO progress_tasks (client_id, name, position) VALUES (?, ?, ?)').run(data.client_id, name, (last?.p ?? -1) + 1);
    auditLog({ actionType: 'progress_task_created', entityType: 'progress_task', entityId: Number(result.lastInsertRowid), clientId: data.client_id, detail: { name } });
    return { id: Number(result.lastInsertRowid), client_id: data.client_id, name, position: (last?.p ?? -1) + 1, entries: [] };
  });

  safeHandle('progressTasks:rename', (_event, id: number, rawName: string) => {
    const name = String(rawName || '').trim().slice(0, 80);
    if (!name) throw new Error('Give the skill or task a name.');
    const task = db.prepare('SELECT id, client_id, name FROM progress_tasks WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!task) throw new Error('Skill or task not found');
    db.prepare('UPDATE progress_tasks SET name = ? WHERE id = ?').run(name, id);
    auditLog({ actionType: 'progress_task_renamed', entityType: 'progress_task', entityId: id, clientId: task.client_id, detail: { from: task.name, to: name } });
    return { id, name };
  });

  safeHandle('progressTasks:delete', (_event, id: number) => {
    const task = db.prepare('SELECT id, client_id, name FROM progress_tasks WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!task) throw new Error('Skill or task not found');
    const remove = db.transaction(() => {
      db.prepare("UPDATE progress_task_entries SET deleted_at = datetime('now') WHERE task_id = ? AND deleted_at IS NULL").run(id);
      db.prepare("UPDATE progress_tasks SET deleted_at = datetime('now') WHERE id = ?").run(id);
    });
    remove();
    auditLog({ actionType: 'progress_task_deleted', entityType: 'progress_task', entityId: id, clientId: task.client_id, detail: { name: task.name } });
    return { success: true };
  });

  // Save what was done on one date. An entry with nothing in it is removed.
  safeHandle('progressTasks:saveEntry', (_event, data: { task_id: number; recorded_date: string; level?: string; accuracy?: number | null; note?: string }) => {
    const task = db.prepare('SELECT id, client_id FROM progress_tasks WHERE id = ? AND deleted_at IS NULL').get(data?.task_id) as any;
    if (!task) throw new Error('Skill or task not found');
    const date = String(data.recorded_date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(date + 'T00:00:00').getTime())) throw new Error('Pick a full date.');
    const level = String(data.level || '').trim().slice(0, 40);
    const note = String(data.note || '').trim().slice(0, 200);
    const hasAccuracy = data.accuracy !== null && data.accuracy !== undefined && String(data.accuracy) !== '';
    const accuracy = hasAccuracy ? Number(data.accuracy) : null;
    if (accuracy !== null && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100)) throw new Error('Accuracy is a percent from 0 to 100.');

    const existing = db.prepare(
      'SELECT id FROM progress_task_entries WHERE task_id = ? AND recorded_date = ? AND deleted_at IS NULL'
    ).get(task.id, date) as any;
    const empty = !level && !note && accuracy === null;
    if (empty) {
      if (existing) db.prepare("UPDATE progress_task_entries SET deleted_at = datetime('now') WHERE id = ?").run(existing.id);
      return null;
    }
    let entryId: number;
    if (existing) {
      db.prepare('UPDATE progress_task_entries SET level = ?, accuracy = ?, note = ? WHERE id = ?').run(level, accuracy, note, existing.id);
      entryId = existing.id;
    } else {
      entryId = Number(db.prepare(
        'INSERT INTO progress_task_entries (task_id, client_id, recorded_date, level, accuracy, note) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(task.id, task.client_id, date, level, accuracy, note).lastInsertRowid);
    }
    return { id: entryId, task_id: task.id, recorded_date: date, level, accuracy, note };
  });

  // ── Staged Goals ──

  safeHandle('stagedGoals:listByClient', (_event, clientId: number) => {
    return db.prepare(
      "SELECT * FROM staged_goals WHERE client_id = ? AND status = 'staged' AND deleted_at IS NULL ORDER BY flagged_at DESC"
    ).all(clientId);
  });

  safeHandle('stagedGoals:listAllByClient', (_event, clientId: number) => {
    return db.prepare(
      'SELECT * FROM staged_goals WHERE client_id = ? AND deleted_at IS NULL ORDER BY flagged_at DESC'
    ).all(clientId);
  });

  safeHandle('stagedGoals:create', (_event, data: any) => {
    const result = db.prepare(`
      INSERT INTO staged_goals (client_id, goal_text, goal_type, category, rationale, flagged_from_note_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(data.client_id, data.goal_text, data.goal_type || 'STG',
      data.category || '', data.rationale || '', data.flagged_from_note_id || null);
    return db.prepare('SELECT * FROM staged_goals WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('stagedGoals:update', (_event, id: number, data: any) => {
    db.prepare(`
      UPDATE staged_goals SET goal_text=?, goal_type=?, category=?, rationale=?
      WHERE id=? AND deleted_at IS NULL
    `).run(data.goal_text, data.goal_type, data.category, data.rationale, id);
    return db.prepare('SELECT * FROM staged_goals WHERE id = ?').get(id);
  });

  safeHandle('stagedGoals:promote', (_event, id: number, noteId: number) => {
    const staged = db.prepare('SELECT * FROM staged_goals WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!staged) throw new Error('Staged goal not found');

    const goalResult = db.prepare(`
      INSERT INTO goals (client_id, goal_text, goal_type, category, status, target_date)
      VALUES (?, ?, ?, ?, 'active', '')
    `).run(staged.client_id, staged.goal_text, staged.goal_type, staged.category);

    const goalId = goalResult.lastInsertRowid;

    db.prepare(`
      UPDATE staged_goals
      SET status = 'promoted', promoted_at = datetime('now'),
          promoted_in_note_id = ?, promoted_to_goal_id = ?
      WHERE id = ?
    `).run(noteId, goalId, id);

    return {
      stagedGoal: db.prepare('SELECT * FROM staged_goals WHERE id = ?').get(id),
      goal: db.prepare('SELECT * FROM goals WHERE id = ?').get(goalId),
    };
  });

  safeHandle('stagedGoals:dismiss', (_event, id: number, reason?: string) => {
    db.prepare(`
      UPDATE staged_goals
      SET status = 'dismissed', dismissed_at = datetime('now'), dismiss_reason = ?
      WHERE id = ? AND deleted_at IS NULL
    `).run(reason || '', id);
    return db.prepare('SELECT * FROM staged_goals WHERE id = ?').get(id);
  });

  // ── Progress Report Goals ──

  safeHandle('progressReportGoals:listByNote', (_event, noteId: number) => {
    return db.prepare(
      'SELECT * FROM progress_report_goals WHERE note_id = ? AND deleted_at IS NULL ORDER BY id'
    ).all(noteId);
  });

  safeHandle('progressReportGoals:upsert', (_event, noteId: number, goals: any[]) => {
    db.prepare("UPDATE progress_report_goals SET deleted_at = datetime('now') WHERE note_id = ?").run(noteId);

    const insert = db.prepare(`
      INSERT INTO progress_report_goals (note_id, goal_id, status_at_report, performance_data,
        clinical_notes, goal_text_snapshot, is_new_goal, is_staged_promotion, staged_goal_id,
        baseline_snapshot, target_snapshot,
        measurement_type, current_value, current_numeric, baseline_value_snapshot, target_value_snapshot)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const txn = db.transaction(() => {
      for (const g of goals) {
        insert.run(noteId, g.goal_id, g.status_at_report || 'progressing',
          g.performance_data || '', g.clinical_notes || '', g.goal_text_snapshot || '',
          g.is_new_goal ? 1 : 0, g.is_staged_promotion ? 1 : 0, g.staged_goal_id || null,
          g.baseline_snapshot ?? 0, g.target_snapshot ?? 0,
          g.measurement_type || '', g.current_value || '', g.current_numeric ?? 0,
          g.baseline_value_snapshot || '', g.target_value_snapshot || '');
      }
    });
    txn();

    return db.prepare('SELECT * FROM progress_report_goals WHERE note_id = ? AND deleted_at IS NULL ORDER BY id').all(noteId);
  });

  safeHandle('progressReportGoals:getLastForGoal', (_event, goalId: number) => {
    return db.prepare(`
      SELECT prg.*, n.date_of_service as note_date
      FROM progress_report_goals prg
      JOIN notes n ON n.id = prg.note_id
      WHERE prg.goal_id = ?
        AND prg.deleted_at IS NULL
        AND n.signed_at IS NOT NULL
        AND n.deleted_at IS NULL
      ORDER BY n.date_of_service DESC
      LIMIT 1
    `).get(goalId) || null;
  });

  // ── Notes ──
  safeHandle('notes:list', (_event, filters?: { clientId?: number; entityId?: number }) => {
    let query = 'SELECT * FROM notes WHERE deleted_at IS NULL';
    const params: any[] = [];
    if (filters?.clientId) {
      query += ' AND client_id = ?';
      params.push(filters.clientId);
    }
    if (filters?.entityId) {
      query += ' AND entity_id = ?';
      params.push(filters.entityId);
    }
    query += ' ORDER BY date_of_service DESC';
    return db.prepare(query).all(...params);
  });

  safeHandle('notes:listByClient', (_event, clientId: number) => {
    return db.prepare(
      `SELECT n.*, ${SQL_NOTE_CLAIM_COLUMNS} FROM notes n WHERE n.client_id = ? AND n.deleted_at IS NULL ORDER BY n.date_of_service DESC`
    ).all(clientId);
  });

  // Unified note listing for cross-cutting views (Notes/PRs overview, Dashboard stats).
  // Returns BOTH regular client notes AND contractor notes in one query, enriched with
  // the subject's name and a source_type discriminator so the UI can render + route
  // each one correctly without N+1 lookups.
  safeHandle('notes:listAll', () => {
    return db.prepare(`
      SELECT
        n.*,
        c.first_name as client_first_name,
        c.last_name as client_last_name,
        cp.name as contractor_patient_name,
        e.name as entity_name,
        CASE WHEN n.contractor_patient_id IS NOT NULL THEN 'contractor' ELSE 'client' END as source_type
      FROM notes n
      LEFT JOIN clients c ON n.client_id = c.id
      LEFT JOIN contractor_patients cp ON n.contractor_patient_id = cp.id
      LEFT JOIN contracted_entities e ON n.entity_id = e.id
      WHERE n.deleted_at IS NULL
      ORDER BY n.date_of_service DESC, n.created_at DESC
    `).all();
  });

  safeHandle('notes:get', (_event, id: number) => {
    return db.prepare(`SELECT n.*, ${SQL_NOTE_CLAIM_COLUMNS} FROM notes n WHERE n.id = ? AND n.deleted_at IS NULL`).get(id);
  });

  // ── Note PDF generation ─────────────────────────────────────────────
  // Hydrates a note with patient/entity/practice/goals, then builds a downloadable PDF.
  // Works for both client SOAP notes and contractor notes (the note's contractor_patient_id
  // and entity_id discriminate which join branch we take).
  function loadNoteForPdf(noteId: number, earlierVersion?: Record<string, any>, beforeAmendmentId?: number): {
    note: NoteRow;
    patient: PatientInfo | null;
    entity: EntityInfo | null;
    goals: GoalInfo[];
    amendments: NoteAmendment[];
    /** A progress report's or discharge summary's goal rows (as signed in that version). */
    reportGoals: any[];
  } | null {
    const current = db.prepare(`
      SELECT n.*, cp.name as contractor_patient_name, e.name as entity_name
      FROM notes n
      LEFT JOIN contractor_patients cp ON n.contractor_patient_id = cp.id
      LEFT JOIN contracted_entities e ON n.entity_id = e.id
      WHERE n.id = ? AND n.deleted_at IS NULL
    `).get(noteId) as NoteRow & { entity_id?: number | null; client_id?: number | null } | undefined;
    if (!current) return null;
    // An earlier signed version (kept by an amendment) prints with the values it had then.
    const note = earlierVersion ? { ...current, ...earlierVersion } as typeof current : current;
    if (earlierVersion && earlierVersion.entity_id !== current.entity_id) {
      note.entity_name = earlierVersion.entity_id
        ? (db.prepare('SELECT name FROM contracted_entities WHERE id = ?').get(earlierVersion.entity_id) as any)?.name || ''
        : '';
    }

    let patient: PatientInfo | null = null;
    if (note.client_id) {
      patient = db.prepare('SELECT first_name, last_name, dob, mrn FROM clients WHERE id = ?').get(note.client_id) as PatientInfo | undefined ?? null;
    } else if ((note as any).contractor_patient_id) {
      const cp = db.prepare('SELECT name, dob, mrn FROM contractor_patients WHERE id = ?').get((note as any).contractor_patient_id) as { name?: string; dob?: string; mrn?: string } | undefined;
      if (cp) {
        const parts = (cp.name || '').trim().split(/\s+/);
        patient = {
          first_name: parts.slice(0, -1).join(' '),
          last_name: parts.slice(-1)[0] || '',
          dob: cp.dob,
          mrn: cp.mrn,
        };
      }
    }

    const entity: EntityInfo | null = note.entity_name ? { name: note.entity_name } : null;

    // Resolve goals_addressed
    let goals: GoalInfo[] = [];
    try {
      const ids: number[] = JSON.parse(note.goals_addressed || '[]');
      if (Array.isArray(ids) && ids.length > 0) {
        const placeholders = ids.map(() => '?').join(',');
        const rows = db.prepare(
          `SELECT id, goal_text, category FROM goals WHERE id IN (${placeholders})`
        ).all(...ids) as Array<{ id: number; goal_text: string; category?: string }>;
        // Preserve input order
        const byId = new Map(rows.map(r => [r.id, r]));
        goals = ids
          .map(id => byId.get(id))
          .filter((r): r is { id: number; goal_text: string; category?: string } => Boolean(r))
          .map(r => ({ id: r.id, text: r.goal_text, category: r.category }));
      }
    } catch { /* ignore */ }

    const isReport = note.note_type === 'progress_report' || note.note_type === 'discharge';
    const reportGoals = !isReport ? []
      : earlierVersion ? (Array.isArray(earlierVersion.report_goals) ? earlierVersion.report_goals : [])
      : reportGoalRows(db, noteId);
    return { note, patient, entity, goals, amendments: listNoteAmendments(noteId, beforeAmendmentId), reportGoals };
  }

  safeHandle('notes:generatePdf', (_event, noteId: number) => {
    const loaded = loadNoteForPdf(noteId);
    if (!loaded) throw new Error('Note not found');
    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() || null;
    return buildNotePdf({
      note: loaded.note,
      patient: loaded.patient,
      practice,
      entity: loaded.entity,
      goals: loaded.goals,
      amendments: loaded.amendments,
      reportGoals: loaded.reportGoals,
      logoBase64: getLogoBase64(),
    });
  });

  safeHandle('notes:generateBulkPdf', (_event, noteIds: number[]) => {
    if (!Array.isArray(noteIds) || noteIds.length === 0) throw new Error('No notes specified');
    const loaded = noteIds.map((noteId) => loadNoteForPdf(noteId)).filter((x): x is NonNullable<ReturnType<typeof loadNoteForPdf>> => x !== null);
    if (loaded.length === 0) throw new Error('No valid notes found');

    // Verify all notes belong to the same patient (client_id OR contractor_patient_id).
    // Mixing patients in one packet would be a privacy issue.
    const firstNote = loaded[0].note as any;
    const sameClient = firstNote.client_id;
    const sameCp = firstNote.contractor_patient_id;
    for (const { note } of loaded) {
      const n = note as any;
      if (sameClient && n.client_id !== sameClient) throw new Error('All notes must belong to the same patient');
      if (sameCp && n.contractor_patient_id !== sameCp) throw new Error('All notes must belong to the same patient');
    }

    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() || null;
    const goalsByNoteId: Record<number, GoalInfo[]> = {};
    const amendmentsByNoteId: Record<number, NoteAmendment[]> = {};
    const reportGoalsByNoteId: Record<number, any[]> = {};
    for (const { note, goals, amendments, reportGoals } of loaded) {
      goalsByNoteId[note.id] = goals; amendmentsByNoteId[note.id] = amendments; reportGoalsByNoteId[note.id] = reportGoals;
    }

    return buildBulkNotesPdf({
      notes: loaded.map(l => l.note),
      patient: loaded[0].patient,
      practice,
      entity: loaded[0].entity,
      goalsByNoteId,
      amendmentsByNoteId,
      reportGoalsByNoteId,
      logoBase64: getLogoBase64(),
    });
  });

  safeHandle('notes:savePdf', async (_event, data: { base64Pdf: string; filename: string }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Save Note PDF',
      defaultPath: data.filename,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, Buffer.from(data.base64Pdf, 'base64'));
    return filePath;
  });

  // ── Who pays for a visit (v86) ──
  // 'insurance' | 'private' | null. Null = not chosen: the visit follows the patient.
  const cleanPayerType = (v: unknown): 'insurance' | 'private' | null =>
    v === 'insurance' || v === 'private' ? v : null;
  const cleanAbnDate = (v: unknown): string | null =>
    typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  // The ABN belongs to a private-pay visit only; an insurance visit never carries one.
  const payerFields = (data: any): { payer: 'insurance' | 'private' | null; abn: number; abnDate: string | null } => {
    const payer = cleanPayerType(data?.payer_type);
    const abn = payer === 'private' && data?.abn_on_file ? 1 : 0;
    return { payer, abn, abnDate: abn ? cleanAbnDate(data?.abn_date) : null };
  };
  // A private-pay note is never offered for, put on, or marked as billed on an insurance claim.
  const NOT_PRIVATE_PAY = "COALESCE(payer_type, 'insurance') != 'private'";
  const ALREADY_ON_CLAIM_FORM = 'A claim form has already been made for this visit, so it cannot be changed to private pay.';

  // Who pays is saved beside the note rather than inside the big INSERT/UPDATE, and only when the
  // caller sent it: other screens that save a note without these fields leave them as they are.
  const saveNotePayer = (noteId: number, data: any): void => {
    if (!data || data.payer_type === undefined) return;
    const pf = payerFields(data);
    const row = db.prepare(`SELECT ${SQL_NOTE_CLAIM_COLUMNS} FROM notes n WHERE n.id = ?`).get(noteId) as any;
    if (pf.payer === 'private' && row?.on_claim_form) return; // already on a claim: keep it as it is
    db.prepare('UPDATE notes SET payer_type = ?, abn_on_file = ?, abn_date = ? WHERE id = ?')
      .run(pf.payer, pf.abn, pf.abnDate, noteId);
  };

  // Change who pays on a note that is already saved (signed or not). It is billing information,
  // not clinical content, so a signed note can still be corrected; every change is audited.
  safeHandle('notes:setPayer', (_event, noteId: number, data: { payer_type: string | null; abn_on_file?: boolean | number; abn_date?: string | null }) => {
    const note = db.prepare(`SELECT n.id, n.client_id, n.payer_type, ${SQL_NOTE_CLAIM_COLUMNS} FROM notes n WHERE n.id = ? AND n.deleted_at IS NULL`).get(noteId) as any;
    if (!note) throw new Error('Note not found');
    const pf = payerFields(data);
    if (pf.payer === 'private' && note.on_claim_form) throw new Error(ALREADY_ON_CLAIM_FORM);
    db.prepare('UPDATE notes SET payer_type = ?, abn_on_file = ?, abn_date = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(pf.payer, pf.abn, pf.abnDate, noteId);
    auditLog({ actionType: 'note_payer_changed', entityType: 'note', entityId: noteId, clientId: note.client_id,
      detail: { from: note.payer_type ?? null, to: pf.payer, abn_on_file: !!pf.abn, abn_date: pf.abnDate } });
    return db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId);
  });

  // ── Amending a SIGNED note ──────────────────────────────────────────
  // Visit notes, progress reports and discharge summaries: see noteAmend.ts for what an
  // amendment keeps, changes and leaves alone. The amendment prints at the bottom of the note
  // (screen and PDF) and goes in the audit log.
  function listNoteAmendments(noteId: number, beforeAmendmentId?: number): NoteAmendment[] {
    return listNoteAmendmentsFrom(db, noteId, beforeAmendmentId);
  }

  safeHandle('notes:listAmendments', (_event, noteId: number) => listNoteAmendments(noteId));

  safeHandle('notes:amend', (_event, id: number, data: any, reason: string) => {
    const done = amendSignedNote(db, id, data, reason, computeContentHash);
    auditLog({ actionType: 'note_amended', entityType: 'note', entityId: id, clientId: done.clientId, contentHash: done.hash,
      detail: { amendment_id: done.amendmentId, reason: String(reason || '').trim(), changes: done.changes,
        previous_signed_at: done.previousSignedAt, previous_content_hash: done.previousHash,
        ...(done.goalsFollowed.length ? { goals_changed: done.goalsFollowed } : {}),
        ...(done.goalsLeftAlone.length ? { goals_left_alone: done.goalsLeftAlone } : {}) } });
    for (const g of done.goalsFollowed) {
      auditLog({ actionType: g.to === 'met' ? 'goal_met' : g.to === 'discontinued' ? 'goal_discontinued' : 'goal_modified',
        entityType: 'goal', entityId: g.goal_id, clientId: done.clientId,
        detail: { source: 'note_amended', note_id: id, amendment_id: done.amendmentId, from: g.from, to: g.to } });
    }
    return {
      note: db.prepare('SELECT * FROM notes WHERE id = ?').get(id),
      amendments: listNoteAmendments(id),
      goals_changed: done.goalsFollowed,
      goals_left_alone: done.goalsLeftAlone,
    };
  });

  // The note as it was signed before an amendment, as a PDF (the "View original" link).
  safeHandle('notes:generateVersionPdf', (_event, noteId: number, amendmentId: number) => {
    const row = db.prepare('SELECT * FROM note_amendments WHERE id = ? AND note_id = ?').get(amendmentId, noteId) as any;
    if (!row) throw new Error('Amendment not found.');
    let earlier: any = null;
    try { earlier = JSON.parse(row.original_text || ''); } catch { earlier = null; }
    if (!earlier || typeof earlier !== 'object') throw new Error('The earlier version of this note was not kept, so it cannot be shown.');
    const loaded = loadNoteForPdf(noteId, earlier, amendmentId);
    if (!loaded) throw new Error('Note not found');
    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() || null;
    const built = buildNotePdf({
      note: loaded.note,
      patient: loaded.patient,
      practice,
      entity: loaded.entity,
      goals: loaded.goals,
      amendments: loaded.amendments,
      reportGoals: loaded.reportGoals,
      versionNote: `EARLIER VERSION. This is the note as it was signed before the amendment of ${formatStamp(row.signed_at)}.`,
      logoBase64: getLogoBase64(),
    });
    return { base64Pdf: built.base64Pdf, filename: built.filename.replace(/\.pdf$/i, '_earlier-version.pdf') };
  });

  safeHandle('notes:create', (_event, data) => {
    // Auto-stamp rendering provider NPI from practice settings if not provided
    let renderingNpi = data.rendering_provider_npi || '';
    if (!renderingNpi) {
      const practice = db.prepare('SELECT npi FROM practice WHERE id = 1').get() as any;
      if (practice?.npi) renderingNpi = practice.npi;
    }

    const result = db.prepare(`
      INSERT INTO notes (client_id, date_of_service, time_in, time_out, units, cpt_code,
        subjective, objective, assessment, plan, goals_addressed, goal_progress, signed_at,
        cpt_codes, signature_image, signature_typed, rendering_provider_npi,
        cpt_modifiers, charge_amount, place_of_service, diagnosis_pointers,
        entity_id, rate_override, rate_override_reason,
        frequency_per_week, duration_weeks, frequency_notes, note_type, patient_name,
        progress_report_data, discharge_data)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.client_id, data.date_of_service, data.time_in, data.time_out, data.units,
      data.cpt_code, data.subjective, data.objective, data.assessment, data.plan,
      data.goals_addressed || '[]', data.goal_progress || '{}', data.signed_at,
      data.cpt_codes || '[]', data.signature_image || '', data.signature_typed || '',
      renderingNpi,
      data.cpt_modifiers || '[]', data.charge_amount || 0,
      data.place_of_service || '11', data.diagnosis_pointers || '[1]',
      data.entity_id || null, data.rate_override || null, data.rate_override_reason || '',
      data.frequency_per_week || null, data.duration_weeks || null,
      data.frequency_notes || '', data.note_type || 'soap', data.patient_name || '',
      data.progress_report_data || '', data.discharge_data || ''
    );
    saveNotePayer(Number(result.lastInsertRowid), data);

    const note = db.prepare('SELECT * FROM notes WHERE id = ?').get(result.lastInsertRowid) as any;

    // Audit logging
    if (data.signed_at) {
      const hash = computeContentHash({ subjective: data.subjective, objective: data.objective, assessment: data.assessment, plan: data.plan });
      db.prepare('UPDATE notes SET content_hash = ? WHERE id = ?').run(hash, note.id);
      auditLog({ actionType: 'note_created', entityType: 'note', entityId: note.id, clientId: data.client_id, contentHash: hash });
      auditLog({ actionType: 'note_signed', entityType: 'note', entityId: note.id, clientId: data.client_id, contentHash: hash });
    } else {
      auditLog({ actionType: 'note_created', entityType: 'note', entityId: note.id, clientId: data.client_id });
    }

    // If note is signed, update compliance tracking
    if (data.signed_at && data.client_id) {
      try {
        const compliance = db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(data.client_id) as any;
        if (compliance?.tracking_enabled) {
          // ── Audit: log compliance override if signing while overdue ──
          const todayStr = new Date().toISOString().slice(0, 10);
          if (data.note_type !== 'progress_report' && data.note_type !== 'discharge') {
            if (compliance.visits_since_last_progress >= compliance.progress_visit_threshold && compliance.progress_visit_threshold > 0) {
              auditLog({ actionType: 'compliance_override', entityType: 'note', entityId: note.id, clientId: data.client_id,
                detail: { reason: 'progress_report_overdue', visits: compliance.visits_since_last_progress, threshold: compliance.progress_visit_threshold, note_type: data.note_type || 'soap' } });
            }
            if (compliance.next_recert_due && compliance.next_recert_due <= todayStr) {
              auditLog({ actionType: 'compliance_override', entityType: 'note', entityId: note.id, clientId: data.client_id,
                detail: { reason: 'recert_overdue', recert_due: compliance.next_recert_due, note_type: data.note_type || 'soap' } });
            }
          }

          if (data.note_type === 'progress_report') {
            // Progress report: reset counter and update dates
            const now = new Date().toISOString().slice(0, 10);
            db.prepare(`
              UPDATE compliance_tracking
              SET visits_since_last_progress = 0,
                  last_progress_date = ?,
                  next_progress_due = date(?, '+' || progress_day_threshold || ' days'),
                  updated_at = CURRENT_TIMESTAMP
              WHERE client_id = ?
            `).run(now, now, data.client_id);
          } else if (data.note_type === 'discharge') {
            // Discharge: close out compliance tracking entirely
            db.prepare(`
              UPDATE compliance_tracking
              SET tracking_enabled = 0, updated_at = CURRENT_TIMESTAMP
              WHERE client_id = ?
            `).run(data.client_id);
            // Dismiss any remaining staged goals
            db.prepare(`
              UPDATE staged_goals
              SET status = 'dismissed', dismissed_at = datetime('now'), dismiss_reason = 'Client discharged'
              WHERE client_id = ? AND status = 'staged'
            `).run(data.client_id);
            // Set client status to discharged
            db.prepare(`
              UPDATE clients SET status = 'discharged', updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND deleted_at IS NULL
            `).run(data.client_id);
          } else {
            db.prepare(`
              UPDATE compliance_tracking
              SET visits_since_last_progress = visits_since_last_progress + 1,
                  updated_at = CURRENT_TIMESTAMP
              WHERE client_id = ?
            `).run(data.client_id);
          }
        }
        // Discharge handling even if compliance not enabled
        if (data.note_type === 'discharge' && !compliance?.tracking_enabled) {
          try {
            db.prepare(`
              UPDATE staged_goals SET status = 'dismissed', dismissed_at = datetime('now'), dismiss_reason = 'Client discharged'
              WHERE client_id = ? AND status = 'staged'
            `).run(data.client_id);
            db.prepare(`
              UPDATE clients SET status = 'discharged', updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND deleted_at IS NULL
            `).run(data.client_id);
          } catch { /* graceful */ }
        }
      } catch { /* compliance tracking may not exist yet */ }

      // ── Audit: authorization exceeded check ──
      try {
        const activeAuth = db.prepare(`SELECT * FROM authorizations WHERE client_id = ? AND status = 'active' AND deleted_at IS NULL ORDER BY end_date DESC LIMIT 1`).get(data.client_id) as any;
        if (activeAuth && activeAuth.units_used >= activeAuth.units_approved && activeAuth.units_approved > 0) {
          auditLog({ actionType: 'authorization_exceeded', entityType: 'note', entityId: note.id, clientId: data.client_id,
            detail: { units_used: activeAuth.units_used, units_approved: activeAuth.units_approved, auth_number: activeAuth.auth_number } });
        }
      } catch { /* graceful */ }

      // ── Audit: late documentation check ──
      try {
        if (data.date_of_service) {
          const dos = new Date(data.date_of_service);
          const signedAt = new Date();
          const diffDays = Math.floor((signedAt.getTime() - dos.getTime()) / (1000 * 60 * 60 * 24));
          if (diffDays > 7) {
            auditLog({ actionType: 'late_documentation', entityType: 'note', entityId: note.id, clientId: data.client_id,
              detail: { date_of_service: data.date_of_service, signed_date: signedAt.toISOString().slice(0, 10), days_late: diffDays } });
          }
        }
      } catch { /* graceful */ }
    }

    return note;
  });

  safeHandle('notes:update', (_event, id: number, data) => {
    // Check if this update is adding a signature (going from unsigned to signed)
    const existingNote = db.prepare('SELECT signed_at, client_id FROM notes WHERE id = ?').get(id) as any;
    const isNewlySignedNote = !existingNote?.signed_at && data.signed_at;

    // Block draft-save overwrites on already-signed notes (race condition protection)
    if (existingNote?.signed_at && !data.signed_at) {
      // An auto-save with no signed_at is trying to overwrite a signed note — skip it
      return db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
    }

    db.prepare(`
      UPDATE notes SET date_of_service=?, time_in=?, time_out=?, units=?, cpt_code=?,
        subjective=?, objective=?, assessment=?, plan=?, goals_addressed=?, goal_progress=?, signed_at=?,
        cpt_codes=?, signature_image=?, signature_typed=?,
        cpt_modifiers=?, charge_amount=?, place_of_service=?, diagnosis_pointers=?,
        rendering_provider_npi=?,
        entity_id=?, rate_override=?, rate_override_reason=?,
        frequency_per_week=?, duration_weeks=?, frequency_notes=?, note_type=?,
        patient_name=?, progress_report_data=?, discharge_data=?,
        updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND deleted_at IS NULL
    `).run(
      data.date_of_service, data.time_in, data.time_out, data.units, data.cpt_code,
      data.subjective, data.objective, data.assessment, data.plan,
      data.goals_addressed || '[]', data.goal_progress || '{}', data.signed_at,
      data.cpt_codes || '[]', data.signature_image || '', data.signature_typed || '',
      data.cpt_modifiers || '[]', data.charge_amount || 0,
      data.place_of_service || '11', data.diagnosis_pointers || '[1]',
      data.rendering_provider_npi || '',
      data.entity_id || null, data.rate_override || null, data.rate_override_reason || '',
      data.frequency_per_week || null, data.duration_weeks || null,
      data.frequency_notes || '', data.note_type || 'soap',
      data.patient_name || '', data.progress_report_data || '', data.discharge_data || '',
      id
    );
    saveNotePayer(id, data);

    // Audit logging
    const clientId = existingNote?.client_id || data.client_id;
    if (isNewlySignedNote) {
      const hash = computeContentHash({ subjective: data.subjective, objective: data.objective, assessment: data.assessment, plan: data.plan });
      db.prepare('UPDATE notes SET content_hash = ? WHERE id = ?').run(hash, id);
      auditLog({ actionType: 'note_signed', entityType: 'note', entityId: id, clientId, contentHash: hash });
    } else {
      auditLog({ actionType: 'note_draft_saved', entityType: 'note', entityId: id, clientId });
    }

    // If note was just signed, update compliance tracking
    if (isNewlySignedNote && existingNote?.client_id) {
      try {
        const compliance = db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(existingNote.client_id) as any;
        if (compliance?.tracking_enabled) {
          // ── Audit: log compliance override if signing while overdue ──
          const todayStr = new Date().toISOString().slice(0, 10);
          if (data.note_type !== 'progress_report' && data.note_type !== 'discharge') {
            if (compliance.visits_since_last_progress >= compliance.progress_visit_threshold && compliance.progress_visit_threshold > 0) {
              auditLog({ actionType: 'compliance_override', entityType: 'note', entityId: id, clientId: existingNote.client_id,
                detail: { reason: 'progress_report_overdue', visits: compliance.visits_since_last_progress, threshold: compliance.progress_visit_threshold, note_type: data.note_type || 'soap' } });
            }
            if (compliance.next_recert_due && compliance.next_recert_due <= todayStr) {
              auditLog({ actionType: 'compliance_override', entityType: 'note', entityId: id, clientId: existingNote.client_id,
                detail: { reason: 'recert_overdue', recert_due: compliance.next_recert_due, note_type: data.note_type || 'soap' } });
            }
          }

          if (data.note_type === 'progress_report') {
            // Progress report: reset counter and update dates
            const now = new Date().toISOString().slice(0, 10);
            db.prepare(`
              UPDATE compliance_tracking
              SET visits_since_last_progress = 0,
                  last_progress_date = ?,
                  next_progress_due = date(?, '+' || progress_day_threshold || ' days'),
                  updated_at = CURRENT_TIMESTAMP
              WHERE client_id = ?
            `).run(now, now, existingNote.client_id);
          } else if (data.note_type === 'discharge') {
            // Discharge: close out compliance tracking entirely
            db.prepare(`
              UPDATE compliance_tracking
              SET tracking_enabled = 0, updated_at = CURRENT_TIMESTAMP
              WHERE client_id = ?
            `).run(existingNote.client_id);
            // Dismiss any remaining staged goals
            db.prepare(`
              UPDATE staged_goals
              SET status = 'dismissed', dismissed_at = datetime('now'), dismiss_reason = 'Client discharged'
              WHERE client_id = ? AND status = 'staged'
            `).run(existingNote.client_id);
            // Set client status to discharged
            db.prepare(`
              UPDATE clients SET status = 'discharged', updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND deleted_at IS NULL
            `).run(existingNote.client_id);
          } else {
            db.prepare(`
              UPDATE compliance_tracking
              SET visits_since_last_progress = visits_since_last_progress + 1,
                  updated_at = CURRENT_TIMESTAMP
              WHERE client_id = ?
            `).run(existingNote.client_id);
          }
        }
        // Discharge handling even if compliance not enabled
        if (data.note_type === 'discharge' && !compliance?.tracking_enabled) {
          try {
            db.prepare(`
              UPDATE staged_goals SET status = 'dismissed', dismissed_at = datetime('now'), dismiss_reason = 'Client discharged'
              WHERE client_id = ? AND status = 'staged'
            `).run(existingNote.client_id);
            db.prepare(`
              UPDATE clients SET status = 'discharged', updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND deleted_at IS NULL
            `).run(existingNote.client_id);
          } catch { /* graceful */ }
        }
      } catch { /* compliance tracking may not exist yet */ }

      // ── Audit: authorization exceeded check ──
      try {
        const activeAuth = db.prepare(`SELECT * FROM authorizations WHERE client_id = ? AND status = 'active' AND deleted_at IS NULL ORDER BY end_date DESC LIMIT 1`).get(existingNote.client_id) as any;
        if (activeAuth && activeAuth.units_used >= activeAuth.units_approved && activeAuth.units_approved > 0) {
          auditLog({ actionType: 'authorization_exceeded', entityType: 'note', entityId: id, clientId: existingNote.client_id,
            detail: { units_used: activeAuth.units_used, units_approved: activeAuth.units_approved, auth_number: activeAuth.auth_number } });
        }
      } catch { /* graceful */ }

      // ── Audit: late documentation check ──
      try {
        if (data.date_of_service) {
          const dos = new Date(data.date_of_service);
          const signedAt = new Date();
          const diffDays = Math.floor((signedAt.getTime() - dos.getTime()) / (1000 * 60 * 60 * 24));
          if (diffDays > 7) {
            auditLog({ actionType: 'late_documentation', entityType: 'note', entityId: id, clientId: existingNote.client_id,
              detail: { date_of_service: data.date_of_service, signed_date: signedAt.toISOString().slice(0, 10), days_late: diffDays } });
          }
        }
      } catch { /* graceful */ }
    }

    return db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
  });

  // Soft delete — blocked for signed notes
  safeHandle('notes:delete', (_event, id: number) => {
    const note = db.prepare('SELECT signed_at, client_id FROM notes WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!note) throw new Error('Note not found');
    if (note.signed_at) {
      auditLog({
        actionType: 'signed_document_delete_attempted',
        entityType: 'note',
        entityId: id,
        clientId: note.client_id,
        detail: {
          document_type: 'note',
          signed_at: note.signed_at,
        },
      });
      throw new Error('Cannot delete a signed note. Signed documents are part of the permanent medical record.');
    }
    db.prepare('UPDATE notes SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL').run(id);
    // Clear note_id on any appointment that referenced this deleted note
    db.prepare('UPDATE appointments SET note_id = NULL WHERE note_id = ? AND deleted_at IS NULL').run(id);
    auditLog({ actionType: 'note_deleted', entityType: 'note', entityId: id, clientId: note.client_id });
    return true;
  });

  // Episode summary for discharge auto-population
  safeHandle('notes:getEpisodeSummary', (_event, clientId: number) => {
    const firstEval = db.prepare(
      'SELECT eval_date FROM evaluations WHERE client_id = ? AND deleted_at IS NULL ORDER BY eval_date ASC LIMIT 1'
    ).get(clientId) as any;

    const firstNote = db.prepare(
      'SELECT date_of_service FROM notes WHERE client_id = ? AND deleted_at IS NULL ORDER BY date_of_service ASC LIMIT 1'
    ).get(clientId) as any;

    const visitCount = db.prepare(
      'SELECT COUNT(*) as count FROM notes WHERE client_id = ? AND signed_at IS NOT NULL AND deleted_at IS NULL'
    ).get(clientId) as any;

    const freqData = db.prepare(
      'SELECT frequency_per_week, duration_weeks, frequency_notes FROM notes WHERE client_id = ? AND frequency_per_week IS NOT NULL AND deleted_at IS NULL ORDER BY date_of_service DESC LIMIT 1'
    ).get(clientId) as any;

    const client = db.prepare(
      'SELECT primary_dx_code, primary_dx_description, discipline FROM clients WHERE id = ?'
    ).get(clientId) as any;

    return {
      start_of_care: firstEval?.eval_date || firstNote?.date_of_service || null,
      total_visits: visitCount?.count || 0,
      frequency_per_week: freqData?.frequency_per_week || null,
      duration_weeks: freqData?.duration_weeks || null,
      frequency_notes: freqData?.frequency_notes || '',
      primary_dx_code: client?.primary_dx_code || '',
      primary_dx_description: client?.primary_dx_description || '',
      discipline: client?.discipline || '',
    };
  });

  // Check for unbilled notes (for discharge final invoice prompt)
  safeHandle('notes:getUnbilledForClient', (_event, clientId: number) => {
    return db.prepare(`
      SELECT n.id, n.date_of_service, n.cpt_code, n.charge_amount, n.entity_id
      FROM notes n
      WHERE n.client_id = ? AND ${SQL_NOTE_SIGNED} AND n.deleted_at IS NULL
        AND n.charge_amount > 0
        AND n.id NOT IN (SELECT DISTINCT note_id FROM invoice_items WHERE note_id IS NOT NULL)
        AND (n.entity_id IS NULL OR n.entity_id NOT IN (SELECT id FROM contracted_entities WHERE is_w2 = 1))
      ORDER BY n.date_of_service DESC
    `).all(clientId);
  });

  // Billed note IDs (note appears on an invoice) — drives the Documentation kanban "Billed" column
  safeHandle('notes:getBilledIdsForClient', (_event, clientId: number) => {
    return (db.prepare(`
      SELECT n.id
      FROM notes n
      WHERE n.client_id = ? AND n.deleted_at IS NULL
        AND n.id IN (
          SELECT DISTINCT ii.note_id FROM invoice_items ii
          JOIN invoices i ON i.id = ii.invoice_id AND i.deleted_at IS NULL AND i.status != 'void'
          WHERE ii.note_id IS NOT NULL
        )
    `).all(clientId) as Array<{ id: number }>).map((r) => r.id);
  });

  // ── Evaluations ──
  safeHandle('evaluations:listByClient', (_event, clientId: number) => {
    return db.prepare(
      'SELECT * FROM evaluations WHERE client_id = ? AND deleted_at IS NULL ORDER BY eval_date DESC'
    ).all(clientId);
  });

  safeHandle('evaluations:get', (_event, id: number) => {
    return db.prepare('SELECT * FROM evaluations WHERE id = ? AND deleted_at IS NULL').get(id);
  });

  // versionIndex: build the PDF of the version an amendment replaced (content.amendments[versionIndex].previous).
  const buildEvalPdfFor = (evalId: number, versionIndex?: number) => {
    const current = db.prepare('SELECT * FROM evaluations WHERE id = ? AND deleted_at IS NULL').get(evalId) as EvalRow & { client_id?: number | null } | undefined;
    if (!current) throw new Error('Evaluation not found');
    let evaluation = current;
    let versionNote: string | null = null;
    if (versionIndex != null) {
      let all: any[] = [];
      try { all = JSON.parse(current.content || '{}')?.amendments || []; } catch { all = []; }
      const amendment = Array.isArray(all) ? all[versionIndex] : null;
      const earlier = amendment?.previous;
      if (!earlier || typeof earlier.content !== 'object' || !earlier.content) {
        throw new Error('The earlier version of this document was not kept in a form that can be shown.');
      }
      evaluation = {
        ...current,
        eval_date: earlier.eval_date || current.eval_date,
        signed_at: earlier.signed_at || '',
        signature_typed: earlier.signature_typed || '',
        content: JSON.stringify({ ...earlier.content, amendments: all.slice(0, versionIndex) }),
      } as typeof current;
      versionNote = `EARLIER VERSION. This is the document as it was signed before the amendment of ${formatStamp(amendment.amended_at)}.`;
    }

    let patient: PatientInfo | null = null;
    if (evaluation.client_id) {
      patient = db.prepare('SELECT first_name, last_name, dob, mrn FROM clients WHERE id = ?').get(evaluation.client_id) as PatientInfo | undefined ?? null;
    }
    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() || null;

    // Referring / certifying MD for the physician-signature block: eval's linked physician
    // record → client's linked physician → free-text referring physician on client/eval.
    let evalContent: any = {};
    try { evalContent = JSON.parse(evaluation.content || '{}'); } catch { /* keep empty */ }
    let physician: { name?: string; npi?: string } | null = null;
    const lookupPhysician = (id: number | null | undefined) => {
      if (!id) return null;
      const row = db.prepare('SELECT name, npi FROM physicians WHERE id = ?').get(id) as { name?: string; npi?: string } | undefined;
      return row?.name ? { name: row.name, npi: row.npi || '' } : null;
    };
    physician = lookupPhysician(evalContent.referral_physician_id);
    if (evaluation.client_id) {
      const c = db.prepare('SELECT referring_physician, referring_npi, referring_physician_id FROM clients WHERE id = ?').get(evaluation.client_id) as
        { referring_physician?: string; referring_npi?: string; referring_physician_id?: number | null } | undefined;
      if (!physician) physician = lookupPhysician(c?.referring_physician_id);
      if (!physician) {
        const name = c?.referring_physician?.trim() || String(evalContent.referral_source || '').trim();
        if (name) physician = { name, npi: c?.referring_npi || evalContent.referral_physician_npi || '' };
      }
    }

    // The certification period this eval / recert covers: its date through its recert due date.
    // For the document recert tracking follows, the tracked due date wins (it can be set by hand).
    let certPeriod: { from: string; through: string } | null = null;
    const certFrom = String(evaluation.eval_date || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(certFrom) && evalStartsCertPeriod(evaluation.eval_type)) {
      const tracking = evaluation.client_id
        ? db.prepare('SELECT last_recert_date, next_recert_due, recert_day_threshold FROM compliance_tracking WHERE client_id = ?')
            .get(evaluation.client_id) as { last_recert_date?: string | null; next_recert_due?: string | null; recert_day_threshold?: number | null } | undefined
        : undefined;
      let through = computeRecertDue(certFrom, evaluation.content, tracking?.recert_day_threshold);
      const trackedDue = String(tracking?.next_recert_due || '').slice(0, 10);
      if (evaluation.signed_at && trackedDue >= certFrom && String(tracking?.last_recert_date || '').slice(0, 10) === certFrom) through = trackedDue;
      certPeriod = { from: certFrom, through };
    }

    // The client's diagnoses as they stand now, primary first.
    const diagnoses: Array<{ code?: string; description?: string }> = [];
    if (evaluation.client_id) {
      const dx = db.prepare('SELECT primary_dx_code, primary_dx_description, secondary_dx FROM clients WHERE id = ?').get(evaluation.client_id) as
        { primary_dx_code?: string | null; primary_dx_description?: string | null; secondary_dx?: string | null } | undefined;
      if (dx?.primary_dx_code || dx?.primary_dx_description) {
        diagnoses.push({ code: dx.primary_dx_code || '', description: dx.primary_dx_description || '' });
      }
      try {
        const more = JSON.parse(dx?.secondary_dx || '[]');
        if (Array.isArray(more)) {
          for (const d of more) {
            if (d && (d.code || d.description)) diagnoses.push({ code: String(d.code || ''), description: String(d.description || '') });
          }
        }
      } catch { /* secondary diagnoses are skipped if they cannot be read */ }
    }

    const built = buildEvalPdf({
      evaluation,
      patient,
      practice,
      physician,
      certPeriod,
      diagnoses,
      versionNote,
      logoBase64: getLogoBase64(),
    });
    return versionNote ? { base64Pdf: built.base64Pdf, filename: built.filename.replace(/\.pdf$/i, '_earlier-version.pdf') } : built;
  };

  safeHandle('evaluations:generatePdf', (_event, evalId: number) => buildEvalPdfFor(evalId));

  // The evaluation / recert as it was signed before an amendment (the "View original" link).
  safeHandle('evaluations:generateVersionPdf', (_event, evalId: number, versionIndex: number) => {
    const index = Number(versionIndex);
    if (!Number.isInteger(index) || index < 0) throw new Error('Amendment not found.');
    return buildEvalPdfFor(evalId, index);
  });

  // ── Physician signature tracking (per eval): fax attempts + follow-up contacts + audit PDF ──
  const loadSignatureLog = (evalId: number): SignatureLog => {
    const ev = db.prepare(`
      SELECT e.id, e.client_id, e.eval_date, e.eval_type, e.signed_at, e.signature_typed, e.content,
             c.first_name, c.last_name, c.referring_physician, c.referring_npi, c.referring_fax, c.referring_physician_id
      FROM evaluations e JOIN clients c ON c.id = e.client_id
      WHERE e.id = ? AND e.deleted_at IS NULL
    `).get(evalId) as any;
    if (!ev) throw new Error('Evaluation not found');

    let content: any = {};
    try { content = JSON.parse(ev.content || '{}'); } catch { /* keep empty */ }

    // Physician: eval's linked record → client's linked record → free text on client/eval
    let physician: { name: string; npi: string; fax: string } | null = null;
    const byId = (id: number | null | undefined) => {
      if (!id) return null;
      const p = db.prepare('SELECT name, npi, fax_number FROM physicians WHERE id = ?').get(id) as any;
      return p?.name ? { name: p.name, npi: p.npi || '', fax: p.fax_number || '' } : null;
    };
    physician = byId(content.referral_physician_id) || byId(ev.referring_physician_id);
    if (!physician) {
      const name = (ev.referring_physician || '').trim() || String(content.referral_source || '').trim();
      if (name) physician = { name, npi: ev.referring_npi || content.referral_physician_npi || '', fax: ev.referring_fax || '' };
    }

    const faxAttempts = db.prepare(`
      SELECT fl.id, fl.sent_at, fl.created_at, fl.fax_number, fl.status, fl.pages, fl.error_message, fl.fax_provider,
             p.name AS physician_name,
             (SELECT MIN(COALESCE(inb.received_at, inb.created_at)) FROM fax_log inb
               WHERE inb.linked_outbound_fax_id = fl.id AND inb.direction = 'inbound') AS received_back_at
      FROM fax_log fl
      LEFT JOIN physicians p ON p.id = fl.physician_id
      WHERE fl.eval_id = ? AND fl.direction = 'outbound'
      ORDER BY COALESCE(fl.sent_at, fl.created_at) ASC, fl.id ASC
    `).all(evalId) as SignatureLog['faxAttempts'];

    const followups = db.prepare(`
      SELECT * FROM communication_log
      WHERE eval_id = ? AND deleted_at IS NULL
      ORDER BY communication_date ASC, id ASC
    `).all(evalId) as SignatureLog['followups'];

    let complianceStatus: string | null = null;
    try {
      const ct = db.prepare('SELECT recert_md_signature_status, tracking_enabled FROM compliance_tracking WHERE client_id = ?').get(ev.client_id) as any;
      if (ct?.tracking_enabled) complianceStatus = ct.recert_md_signature_status || null;
    } catch { /* table may not exist on very old DBs */ }

    return {
      eval: {
        id: ev.id,
        client_id: ev.client_id,
        client_name: `${ev.first_name || ''} ${ev.last_name || ''}`.trim(),
        eval_date: ev.eval_date,
        eval_type: ev.eval_type || 'initial',
        signed_at: ev.signed_at || null,
        signature_typed: ev.signature_typed || '',
      },
      physician,
      faxAttempts,
      followups,
      complianceStatus,
    };
  };

  safeHandle('evaluations:signatureLog', (_event, evalId: number) => loadSignatureLog(evalId));

  safeHandle('evaluations:addSignatureFollowup', (_event, data: {
    evalId: number; clientId: number; communication_date?: string; type: string; contact_name?: string; summary: string;
  }) => {
    if (!data?.summary?.trim()) throw new Error('Follow-up summary is required');
    const result = db.prepare(`
      INSERT INTO communication_log (client_id, eval_id, communication_date, type, direction, contact_name, summary)
      VALUES (?, ?, ?, ?, 'outgoing', ?, ?)
    `).run(
      data.clientId, data.evalId,
      data.communication_date || new Date().toISOString(),
      data.type || 'phone', (data.contact_name || '').trim(), data.summary.trim()
    );
    return db.prepare('SELECT * FROM communication_log WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('evaluations:signatureLogPdf', (_event, evalId: number) => {
    const log = loadSignatureLog(evalId);
    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() || null;
    return buildSignatureLogPdf({ log, practice, logoBase64: getLogoBase64() });
  });

  /** Compliance row for the client, created with defaults if missing (same as compliance:getByClient). */
  function ensureComplianceRow(clientId: number): any {
    let row = db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId) as any;
    if (!row) {
      db.prepare('INSERT INTO compliance_tracking (client_id) VALUES (?)').run(clientId);
      row = db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId);
    }
    return row;
  }

  /**
   * A signed initial eval / re-eval starts a new certification period: last recert =
   * eval date, next due = eval date + plan-of-care duration (capped at the client's
   * recert threshold). An older eval signed late never moves a newer period backwards.
   * The user can still override the due date (compliance:setRecertDue).
   */
  function applyRecertFromSignedEval(evalId: number) {
    try {
      updateRecertFromEval(evalId);
    } catch (err) {
      // Never block signing on a compliance bookkeeping failure.
      console.error('[recert] failed to update recert dates from eval', evalId, err);
    }
  }

  function updateRecertFromEval(evalId: number) {
    const ev =db.prepare('SELECT id, client_id, eval_date, eval_type, content FROM evaluations WHERE id = ?').get(evalId) as any;
    if (!ev?.eval_date || !evalStartsCertPeriod(ev.eval_type)) return;
    const row = ensureComplianceRow(ev.client_id);
    if (row.last_recert_date && row.last_recert_date > ev.eval_date) return;
    const due = computeRecertDue(ev.eval_date, ev.content, row.recert_day_threshold);
    db.prepare(`
      UPDATE compliance_tracking
      SET last_recert_date = ?,
          next_recert_due = ?,
          recert_md_signature_received = 0,
          recert_md_signature_status = 'not_sent',
          recert_md_signature_sent_at = NULL,
          recert_eval_cleared = 0,
          updated_at = CURRENT_TIMESTAMP
      WHERE client_id = ?
    `).run(ev.eval_date, due, ev.client_id);
    auditLog({ actionType: 'recert_due_changed', entityType: 'compliance', clientId: ev.client_id,
      detail: { previous_due: row.next_recert_due || null, new_due: due, source: 'eval_signed', eval_id: ev.id } });
  }

  safeHandle('evaluations:create', (_event, data) => {
    const result = db.prepare(`
      INSERT INTO evaluations (client_id, eval_date, discipline, content, signed_at,
        signature_image, signature_typed, eval_type)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(data.client_id, data.eval_date, data.discipline, data.content, data.signed_at,
      data.signature_image || '', data.signature_typed || '', data.eval_type || 'initial');
    const evalRecord = db.prepare('SELECT * FROM evaluations WHERE id = ?').get(result.lastInsertRowid) as any;

    // Audit logging
    if (data.signed_at) {
      const hash = computeContentHash(JSON.parse(data.content || '{}'));
      db.prepare('UPDATE evaluations SET content_hash = ? WHERE id = ?').run(hash, evalRecord.id);
      auditLog({ actionType: 'eval_created', entityType: 'evaluation', entityId: evalRecord.id, clientId: data.client_id, contentHash: hash });
      auditLog({ actionType: 'eval_signed', entityType: 'evaluation', entityId: evalRecord.id, clientId: data.client_id, contentHash: hash });
      applyRecertFromSignedEval(evalRecord.id);
    } else {
      auditLog({ actionType: 'eval_created', entityType: 'evaluation', entityId: evalRecord.id, clientId: data.client_id });
    }

    return evalRecord;
  });

  safeHandle('evaluations:update', (_event, id: number, data) => {
    const existingEval = db.prepare('SELECT signed_at, client_id FROM evaluations WHERE id = ?').get(id) as any;
    const isNewlySigned = !existingEval?.signed_at && data.signed_at;

    // Block draft-save overwrites on already-signed evaluations (race condition protection)
    if (existingEval?.signed_at && !data.signed_at) {
      return db.prepare('SELECT * FROM evaluations WHERE id = ?').get(id);
    }

    db.prepare(`
      UPDATE evaluations SET eval_date=?, discipline=?, content=?, signed_at=?,
        signature_image=?, signature_typed=?, eval_type=COALESCE(?, eval_type),
        updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND deleted_at IS NULL
    `).run(data.eval_date, data.discipline, data.content, data.signed_at,
      data.signature_image || '', data.signature_typed || '', data.eval_type || null, id);

    // Audit logging
    const clientId = existingEval?.client_id || data.client_id;
    if (isNewlySigned) {
      const hash = computeContentHash(JSON.parse(data.content || '{}'));
      db.prepare('UPDATE evaluations SET content_hash = ? WHERE id = ?').run(hash, id);
      auditLog({ actionType: 'eval_signed', entityType: 'evaluation', entityId: id, clientId, contentHash: hash });
      applyRecertFromSignedEval(id);

      // NOTE: Compliance visit counter is NOT incremented here.
      // If the eval has an attached session note, notes:create handles the +1.
      // If not, the frontend explicitly calls compliance:incrementVisit.
      // This prevents double-counting when an eval auto-creates a signed SOAP note.
    } else {
      auditLog({ actionType: 'eval_draft_saved', entityType: 'evaluation', entityId: id, clientId });
    }

    return db.prepare('SELECT * FROM evaluations WHERE id = ?').get(id);
  });

  /**
   * After a signed eval / recert changed (date correction or amendment): recert tracking follows,
   * but only when that document started the period being tracked. Tracking then points at the
   * newest signed cert-starting eval. An amendment also puts the doctor's signature back to
   * "not sent" when the amended document is that newest one, because it has to be faxed again.
   * Returns the new due date, or null when tracking was left alone. Call inside a transaction.
   */
  function repointRecertTracking(ev: any, tracking: any, oldDate: string, resetDoctorSignature: boolean): string | null {
    if (!tracking || !ev?.client_id || !evalStartsCertPeriod(ev.eval_type)) return null;
    if (String(tracking.last_recert_date || '').slice(0, 10) !== oldDate) return null;
    const signed = db.prepare(`
      SELECT id, eval_date, eval_type, content FROM evaluations
      WHERE client_id = ? AND signed_at IS NOT NULL AND signed_at != '' AND deleted_at IS NULL
      ORDER BY eval_date DESC, id DESC
    `).all(ev.client_id) as any[];
    const newest = signed.find((e) => e.eval_date && evalStartsCertPeriod(e.eval_type));
    if (!newest) return null;
    const due = computeRecertDue(newest.eval_date, newest.content, tracking.recert_day_threshold);
    db.prepare('UPDATE compliance_tracking SET last_recert_date = ?, next_recert_due = ?, updated_at = CURRENT_TIMESTAMP WHERE client_id = ?')
      .run(String(newest.eval_date).slice(0, 10), due, ev.client_id);
    if (resetDoctorSignature && newest.id === ev.id) {
      db.prepare(`
        UPDATE compliance_tracking
        SET recert_md_signature_received = 0, recert_md_signature_status = 'not_sent', recert_md_signature_sent_at = NULL
        WHERE client_id = ?
      `).run(ev.client_id);
    }
    return due;
  }

  // Amend a SIGNED evaluation / recert: the clinician edits the document and signs it again.
  // A reason is required. The version that was signed before (its date, signature time, typed
  // signature, content hash and content) is kept inside the document (content.amendments), is
  // named on its PDF, and the amendment goes in the audit log. Nothing is deleted.
  safeHandle('evaluations:amend', (_event, id: number, data: any, reason: string) => {
    const ev = db.prepare('SELECT * FROM evaluations WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!ev) throw new Error('Evaluation not found.');
    if (!ev.signed_at) throw new Error('This document is not signed yet. Edit the draft instead.');
    const why = String(reason || '').trim();
    if (!why) throw new Error('A reason is required to amend a signed document.');
    if (!data?.signed_at) throw new Error('An amendment has to be signed.');
    const newDate = String(data.eval_date || '').slice(0, 10);
    if (!/^2\d{3}-\d{2}-\d{2}$/.test(newDate)) throw new Error('Enter a full date.');
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (newDate > today) throw new Error('The date cannot be in the future.');

    let next: any;
    try { next = JSON.parse(data.content || ''); } catch { next = null; }
    if (!next || typeof next !== 'object') throw new Error('The amended document could not be read, so nothing was saved.');
    // The earlier version: parsed when possible, otherwise kept as the raw text.
    let prev: any;
    try { prev = JSON.parse(ev.content || '{}'); } catch { prev = null; }
    const { amendments: earlier, ...prevBody } = (prev && typeof prev === 'object' ? prev : {}) as Record<string, any>;
    const oldDate = String(ev.eval_date || '').slice(0, 10);

    // The history is the backend's to keep: whatever the form sent for these two is replaced.
    if (Array.isArray(prevBody.date_corrections)) next.date_corrections = prevBody.date_corrections;
    else delete next.date_corrections;
    delete next.amendments;
    // What changed, in plain words, from the signed values and the new ones.
    const changes = describeEvalChanges(prev && typeof prev === 'object' ? prevBody : null, next, oldDate, newDate,
      ev.discipline, data.discipline || ev.discipline);
    if (changes.length === 0) throw new Error('Nothing was changed, so there is nothing to amend.');
    next.amendments = [
      ...(Array.isArray(earlier) ? earlier : []),
      {
        amended_at: now.toISOString(),
        reason: why,
        signature_typed: String(data.signature_typed || ''),
        changes,
        previous: {
          eval_date: oldDate,
          signed_at: ev.signed_at,
          signature_typed: ev.signature_typed || '',
          content_hash: ev.content_hash || null,
          content: prev && typeof prev === 'object' ? prevBody : String(ev.content || ''),
        },
      },
    ];
    const hash = computeContentHash(next);
    const tracking = ev.client_id ? ensureComplianceRow(ev.client_id) : null;

    let newDue: string | null = null;
    db.transaction(() => {
      db.prepare(`
        UPDATE evaluations SET eval_date = ?, discipline = ?, content = ?, signed_at = ?,
          signature_image = ?, signature_typed = ?, content_hash = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(newDate, data.discipline || ev.discipline, JSON.stringify(next), data.signed_at,
        data.signature_image || '', data.signature_typed || '', hash, id);
      newDue = repointRecertTracking(ev, tracking, oldDate, true);
    })();

    auditLog({ actionType: 'eval_amended', entityType: 'evaluation', entityId: id, clientId: ev.client_id, contentHash: hash,
      detail: { reason: why, changes, previous_date: oldDate, new_date: newDate, previous_signed_at: ev.signed_at, previous_content_hash: ev.content_hash || null } });
    if (newDue !== null) {
      auditLog({ actionType: 'recert_due_changed', entityType: 'compliance', clientId: ev.client_id,
        detail: { previous_due: tracking?.next_recert_due || null, new_due: newDue, source: 'eval_amended', eval_id: id } });
    }
    return db.prepare('SELECT * FROM evaluations WHERE id = ?').get(id);
  });

  // Correct the date of a SIGNED evaluation / recert. The document stays signed and its clinical
  // content is not opened for editing: only the date changes, a reason is required, and the old
  // date, new date, reason and time are kept on the document (content.date_corrections, printed
  // on its PDF) and in the audit log. Goal due dates that were lined up with the old date move
  // with it, and recert tracking follows when this document started the current cert period.
  safeHandle('evaluations:correctDate', (_event, id: number, newDate: string, reason: string) => {
    const ev = db.prepare('SELECT * FROM evaluations WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!ev) throw new Error('Evaluation not found.');
    if (!ev.signed_at) throw new Error('This document is not signed yet. Change the date on the draft instead.');
    const why = String(reason || '').trim();
    if (!/^2\d{3}-\d{2}-\d{2}$/.test(String(newDate || ''))) throw new Error('Enter a full date.');
    if (!why) throw new Error('A reason is required to correct the date of a signed document.');
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (newDate > today) throw new Error('The date cannot be in the future.');
    const oldDate = String(ev.eval_date || '').slice(0, 10);
    if (newDate === oldDate) return ev;

    let content: any;
    try { content = JSON.parse(ev.content || '{}'); } catch { content = null; }
    if (!content || typeof content !== 'object') throw new Error('This document could not be read, so its date was not changed.');

    const tracking = ev.client_id ? ensureComplianceRow(ev.client_id) : null;
    const days = tracking?.recert_day_threshold > 0 ? tracking.recert_day_threshold : DEFAULT_RECERT_DAYS;
    const fromDue = /^\d{4}-\d{2}-\d{2}$/.test(oldDate) ? addDays(oldDate, days) : '';
    const toDue = addDays(newDate, days);
    if (fromDue && Array.isArray(content.goal_entries)) {
      content.goal_entries = content.goal_entries.map((g: any) => (g && g.target_date === fromDue ? { ...g, target_date: toDue } : g));
    }
    content.date_corrections = [
      ...(Array.isArray(content.date_corrections) ? content.date_corrections : []),
      { from: oldDate, to: newDate, reason: why, corrected_at: now.toISOString() },
    ];
    const hash = computeContentHash(content);

    let goalsMoved = 0;
    let newDue: string | null = null;
    db.transaction(() => {
      db.prepare('UPDATE evaluations SET eval_date = ?, content = ?, content_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(newDate, JSON.stringify(content), hash, id);

      const goalIds: number[] = Array.isArray(content.created_goal_ids) ? content.created_goal_ids.filter((g: any) => Number.isInteger(g) && g > 0) : [];
      if (fromDue && ev.client_id) {
        const moveGoal = db.prepare("UPDATE goals SET target_date = ? WHERE id = ? AND client_id = ? AND target_date = ? AND status = 'active' AND deleted_at IS NULL");
        for (const gid of goalIds) goalsMoved += moveGoal.run(toDue, gid, ev.client_id, fromDue).changes;
      }

      newDue = repointRecertTracking(ev, tracking, oldDate, false);
    })();

    auditLog({ actionType: 'eval_date_corrected', entityType: 'evaluation', entityId: id, clientId: ev.client_id, contentHash: hash,
      detail: { previous_date: oldDate, new_date: newDate, reason: why, goals_moved: goalsMoved, previous_content_hash: ev.content_hash || null } });
    if (newDue !== null) {
      auditLog({ actionType: 'recert_due_changed', entityType: 'compliance', clientId: ev.client_id,
        detail: { previous_due: tracking?.next_recert_due || null, new_due: newDue, source: 'eval_date_corrected', eval_id: id } });
    }
    return db.prepare('SELECT * FROM evaluations WHERE id = ?').get(id);
  });

  // Soft delete — blocked for signed evaluations
  safeHandle('evaluations:delete', (_event, id: number) => {
    const evalRecord = db.prepare('SELECT signed_at, client_id FROM evaluations WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!evalRecord) throw new Error('Evaluation not found');
    if (evalRecord.signed_at) {
      auditLog({
        actionType: 'signed_document_delete_attempted',
        entityType: 'evaluation',
        entityId: id,
        clientId: evalRecord.client_id,
        detail: {
          document_type: 'evaluation',
          signed_at: evalRecord.signed_at,
        },
      });
      throw new Error('Cannot delete a signed evaluation. Signed documents are part of the permanent medical record.');
    }
    db.prepare('UPDATE evaluations SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL').run(id);
    // Clear evaluation_id on any appointment that referenced this deleted eval
    db.prepare('UPDATE appointments SET evaluation_id = NULL WHERE evaluation_id = ? AND deleted_at IS NULL').run(id);
    auditLog({ actionType: 'evaluation_deleted', entityType: 'evaluation', entityId: id, clientId: evalRecord.client_id });
    return true;
  });

  // Create reassessment — pre-populate from most recent signed eval
  safeHandle('evaluations:createReassessment', (_event, clientId: number) => {
    const lastEval = db.prepare(`
      SELECT * FROM evaluations
      WHERE client_id = ? AND signed_at IS NOT NULL AND signed_at != '' AND deleted_at IS NULL
      ORDER BY eval_date DESC LIMIT 1
    `).get(clientId) as any;

    if (!lastEval) {
      return { priorContent: null, activeGoals: [] };
    }

    let priorContent = null;
    try { priorContent = JSON.parse(lastEval.content); } catch {}

    const activeGoals = db.prepare(`
      SELECT * FROM goals
      WHERE client_id = ? AND status = 'active' AND deleted_at IS NULL
      ORDER BY created_at ASC
    `).all(clientId);

    return { priorContent, activeGoals, priorEvalId: lastEval.id };
  });

  // Count incomplete (unsigned) evals
  safeHandle('evaluations:countIncomplete', () => {
    const result = db.prepare(
      'SELECT COUNT(*) as count FROM evaluations WHERE (signed_at IS NULL OR signed_at = \'\') AND deleted_at IS NULL'
    ).get() as any;
    return result?.count || 0;
  });

  // List all incomplete (unsigned) evals with client info
  // Both eval lists carry the latest outbound fax status for the eval + whether a signed
  // copy was linked back (inbound fax matched to that outbound) — drives the Fax column.
  safeHandle('evaluations:listIncomplete', () => {
    return db.prepare(`
      SELECT e.*, c.first_name, c.last_name, c.discipline AS client_discipline,
        c.referring_physician_id, c.referring_physician, c.referring_fax,
        (SELECT fl.status FROM fax_log fl WHERE fl.eval_id = e.id AND fl.direction = 'outbound'
           ORDER BY fl.created_at DESC LIMIT 1) AS fax_status,
        (SELECT fl.sent_at FROM fax_log fl WHERE fl.eval_id = e.id AND fl.direction = 'outbound'
           ORDER BY fl.created_at DESC LIMIT 1) AS fax_sent_at,
        (SELECT COUNT(*) FROM fax_log inb JOIN fax_log ob ON inb.linked_outbound_fax_id = ob.id
           WHERE ob.eval_id = e.id AND inb.direction = 'inbound') AS fax_received_back,
        (SELECT COUNT(*) FROM fax_log fl WHERE fl.eval_id = e.id AND fl.direction = 'outbound' AND fl.status != 'failed') AS fax_count,
        (SELECT GROUP_CONCAT(d, ',') FROM (
           SELECT substr(COALESCE(fl.sent_at, fl.created_at), 1, 10) AS d FROM fax_log fl
           WHERE fl.eval_id = e.id AND fl.direction = 'outbound' AND fl.status != 'failed'
           ORDER BY COALESCE(fl.sent_at, fl.created_at) DESC)) AS fax_sent_dates
      FROM evaluations e
      JOIN clients c ON c.id = e.client_id AND c.deleted_at IS NULL
      WHERE (e.signed_at IS NULL OR e.signed_at = '') AND e.deleted_at IS NULL
      ORDER BY e.eval_date DESC
    `).all();
  });

  safeHandle('evaluations:listAll', () => {
    return db.prepare(`
      SELECT e.*, c.first_name, c.last_name, c.discipline AS client_discipline,
        c.referring_physician_id, c.referring_physician, c.referring_fax,
        (SELECT fl.status FROM fax_log fl WHERE fl.eval_id = e.id AND fl.direction = 'outbound'
           ORDER BY fl.created_at DESC LIMIT 1) AS fax_status,
        (SELECT fl.sent_at FROM fax_log fl WHERE fl.eval_id = e.id AND fl.direction = 'outbound'
           ORDER BY fl.created_at DESC LIMIT 1) AS fax_sent_at,
        (SELECT COUNT(*) FROM fax_log inb JOIN fax_log ob ON inb.linked_outbound_fax_id = ob.id
           WHERE ob.eval_id = e.id AND inb.direction = 'inbound') AS fax_received_back,
        (SELECT COUNT(*) FROM fax_log fl WHERE fl.eval_id = e.id AND fl.direction = 'outbound' AND fl.status != 'failed') AS fax_count,
        (SELECT GROUP_CONCAT(d, ',') FROM (
           SELECT substr(COALESCE(fl.sent_at, fl.created_at), 1, 10) AS d FROM fax_log fl
           WHERE fl.eval_id = e.id AND fl.direction = 'outbound' AND fl.status != 'failed'
           ORDER BY COALESCE(fl.sent_at, fl.created_at) DESC)) AS fax_sent_dates
      FROM evaluations e
      JOIN clients c ON c.id = e.client_id AND c.deleted_at IS NULL
      WHERE e.deleted_at IS NULL
      ORDER BY e.eval_date DESC
    `).all();
  });

  // ── Appointments ──
  const apptSelectQuery = `
    SELECT a.*,
      c.first_name, c.last_name, c.discipline as client_discipline,
      e.name as entity_name, e.requires_notes as entity_requires_notes, e.is_w2 as entity_is_w2,
      cp.name as contractor_patient_name,
      lt.color_index as location_color,
      c.insurance_payer as client_insurance_payer,
      (SELECT x.id FROM external_events x WHERE x.appointment_id = a.id AND x.state = 'visit' LIMIT 1) as external_event_id
    FROM appointments a
    LEFT JOIN clients c ON a.client_id = c.id AND c.deleted_at IS NULL
    LEFT JOIN contracted_entities e ON a.entity_id = e.id
    LEFT JOIN contractor_patients cp ON a.contractor_patient_id = cp.id AND cp.deleted_at IS NULL
    LEFT JOIN location_tags lt ON lt.key = LOWER(a.location_note)
    WHERE a.deleted_at IS NULL
  `;

  // Location note = a few words (city and/or zip) shown on the calendar. Trimmed and capped.
  const cleanLocationNote = (v: unknown): string =>
    (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, 40);

  // Each place gets one colour the first time it is typed, and keeps it: the colour used
  // least so far, so different places stay different while there are colours to spare.
  // The key matches SQLite's LOWER() (ASCII only) because the list query joins on it.
  const ensureLocationTag = (note: string): void => {
    const key = note.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
    if (!key) return;
    if (db.prepare('SELECT 1 FROM location_tags WHERE key = ?').get(key)) return;
    const counts = new Array(LOCATION_TAG_COLOR_COUNT).fill(0);
    const used = db.prepare('SELECT color_index, COUNT(*) AS n FROM location_tags GROUP BY color_index').all() as { color_index: number; n: number }[];
    for (const u of used) if (u.color_index >= 0 && u.color_index < counts.length) counts[u.color_index] = u.n;
    let pick = 0;
    for (let i = 1; i < counts.length; i++) if (counts[i] < counts[pick]) pick = i;
    db.prepare('INSERT OR IGNORE INTO location_tags (key, color_index) VALUES (?, ?)').run(key, pick);
  };

  // A video-visit link as typed: trimmed, 'https://' added to a bare address, '' → NULL.
  const cleanMeetingLink = (v: unknown): string | null => {
    let s = typeof v === 'string' ? v.trim() : '';
    if (!s) return null;
    if (!/^https?:\/\//i.test(s) && /^[\w-]+(\.[\w-]+)+(\/|$)/.test(s)) s = `https://${s}`;
    return s.slice(0, 500);
  };

  // Location suggestions for the visit form: where this person was last seen, plus every
  // location already in use (most recent first) so the same place is always spelled the same.
  safeHandle('appointments:locationHints', (_event, who?: { clientId?: number | null; contractorPatientId?: number | null }) => {
    const lastFor = (column: 'client_id' | 'contractor_patient_id', id: number): string => {
      const row = db.prepare(`
        SELECT location_note FROM appointments
        WHERE ${column} = ? AND deleted_at IS NULL AND TRIM(COALESCE(location_note, '')) != ''
        ORDER BY scheduled_date DESC, scheduled_time DESC LIMIT 1
      `).get(id) as { location_note: string } | undefined;
      return row?.location_note || '';
    };
    let last = '';
    if (who?.contractorPatientId) last = lastFor('contractor_patient_id', who.contractorPatientId);
    else if (who?.clientId) last = lastFor('client_id', who.clientId);
    const all = (db.prepare(`
      SELECT location_note, MAX(scheduled_date) AS last_used FROM appointments
      WHERE deleted_at IS NULL AND TRIM(COALESCE(location_note, '')) != ''
      GROUP BY LOWER(TRIM(location_note))
      ORDER BY last_used DESC LIMIT 60
    `).all() as { location_note: string }[]).map((r) => r.location_note);
    return { last, all };
  });

  safeHandle('appointments:list', (_event, filters?: { startDate?: string; endDate?: string; clientId?: number }) => {
    let query = apptSelectQuery;
    const params: any[] = [];

    if (filters?.startDate) {
      query += ' AND a.scheduled_date >= ?';
      params.push(filters.startDate);
    }
    if (filters?.endDate) {
      query += ' AND a.scheduled_date <= ?';
      params.push(filters.endDate);
    }
    if (filters?.clientId) {
      query += ' AND a.client_id = ?';
      params.push(filters.clientId);
    }

    query += ' ORDER BY a.scheduled_date, a.scheduled_time';
    return db.prepare(query).all(...params);
  });

  safeHandle('appointments:create', (_event, data) => {
    ensureLocationTag(cleanLocationNote(data.location_note));
    const pf = payerFields(data);
    const result = db.prepare(`
      INSERT INTO appointments (client_id, scheduled_date, scheduled_time, duration_minutes, status, entity_id, entity_rate, patient_name, visit_type, session_type, contractor_patient_id, service_modality, location_note, payer_type, abn_on_file, abn_date, meeting_link)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(data.client_id || null, data.scheduled_date, data.scheduled_time,
      data.duration_minutes || 60, data.status || 'scheduled',
      data.entity_id || null, data.entity_rate || null, data.patient_name || '',
      data.visit_type || 'O', data.session_type || 'visit',
      data.contractor_patient_id || null, data.service_modality || '',
      cleanLocationNote(data.location_note), pf.payer, pf.abn, pf.abnDate, cleanMeetingLink(data.meeting_link));
    return db.prepare(apptSelectQuery + ' AND a.id = ?').get(result.lastInsertRowid);
  });

  // The most recent signed ABN recorded for this patient (on a note or a visit), so a new
  // private-pay visit can start with it instead of asking again. One ABN can cover a course of care.
  safeHandle('appointments:lastAbn', (_event, clientId: number) => {
    if (!clientId) return null;
    const row = db.prepare(`
      SELECT abn_date FROM (
        SELECT abn_date FROM notes
          WHERE client_id = ? AND deleted_at IS NULL AND abn_on_file = 1 AND abn_date IS NOT NULL
        UNION ALL
        SELECT abn_date FROM appointments
          WHERE client_id = ? AND deleted_at IS NULL AND abn_on_file = 1 AND abn_date IS NOT NULL
      ) ORDER BY abn_date DESC LIMIT 1
    `).get(clientId, clientId) as { abn_date: string } | undefined;
    return row ? { abn_date: row.abn_date } : null;
  });

  // Batch create for recurring appointments
  safeHandle('appointments:createBatch', (_event, items: any[]) => {
    const insert = db.prepare(`
      INSERT INTO appointments (client_id, scheduled_date, scheduled_time, duration_minutes, status, entity_id, entity_rate, patient_name, visit_type, session_type, contractor_patient_id, service_modality, location_note, payer_type, abn_on_file, abn_date, meeting_link)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const created: any[] = [];
    const txn = db.transaction(() => {
      for (const data of items) {
        ensureLocationTag(cleanLocationNote(data.location_note));
        const pf = payerFields(data);
        const result = insert.run(
          data.client_id || null, data.scheduled_date, data.scheduled_time,
          data.duration_minutes || 60, data.status || 'scheduled',
          data.entity_id || null, data.entity_rate || null, data.patient_name || '',
          data.visit_type || 'O', data.session_type || 'visit',
          data.contractor_patient_id || null, data.service_modality || '',
          cleanLocationNote(data.location_note), pf.payer, pf.abn, pf.abnDate, cleanMeetingLink(data.meeting_link)
        );
        const row = db.prepare(apptSelectQuery + ' AND a.id = ?').get(result.lastInsertRowid);
        if (row) created.push(row);
      }
    });
    txn();
    return created;
  });

  safeHandle('appointments:update', (_event, id: number, data) => {
    // Merge against the existing row so callers that send a partial payload don't
    // clobber fields they never touched. Two concrete hazards this guards against:
    //   1. contractor_patient_id was previously NEVER written here, so editing a
    //      contractor appointment's patient updated the free-text patient_name but
    //      left the FK pointing at the OLD patient — a silent desync.
    //   2. The appointment modal's save payload omits note_id/evaluation_id; binding
    //      `undefined` throws in better-sqlite3, and coercing it to NULL would unlink
    //      the appointment's note/eval. Preserving the existing value avoids both.
    const existing = db.prepare('SELECT * FROM appointments WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!existing) return null;
    // For a field the caller explicitly provided (even as null), use it; otherwise
    // fall back to the current stored value.
    const pick = (key: string, fallbackEmpty = false) =>
      data[key] !== undefined ? data[key] : (fallbackEmpty ? (existing[key] ?? '') : existing[key]);
    ensureLocationTag(cleanLocationNote(pick('location_note', true)));
    // Who pays: only touched when the caller sent it, so drag-moves and status changes keep it.
    const pf = payerFields({
      payer_type: pick('payer_type'), abn_on_file: pick('abn_on_file'), abn_date: pick('abn_date'),
    });

    db.prepare(`
      UPDATE appointments SET client_id=?, scheduled_date=?, scheduled_time=?,
        duration_minutes=?, status=?, note_id=?, entity_id=?, entity_rate=?, patient_name=?,
        visit_type=?, session_type=?, evaluation_id=?, service_modality=?, contractor_patient_id=?,
        location_note=?, payer_type=?, abn_on_file=?, abn_date=?, meeting_link=?
      WHERE id=? AND deleted_at IS NULL
    `).run(
      pick('client_id') || null,
      pick('scheduled_date'),
      pick('scheduled_time'),
      pick('duration_minutes'),
      pick('status'),
      pick('note_id') ?? null,
      pick('entity_id') || null,
      pick('entity_rate') ?? null,
      pick('patient_name', true) || '',
      pick('visit_type') || 'O',
      pick('session_type') || 'visit',
      pick('evaluation_id') ?? null,
      pick('service_modality', true) || '',
      pick('contractor_patient_id') ?? null,
      cleanLocationNote(pick('location_note', true)),
      pf.payer, pf.abn, pf.abnDate,
      cleanMeetingLink(pick('meeting_link')),
      id
    );
    return db.prepare(apptSelectQuery + ' AND a.id = ?').get(id);
  });

  // Soft delete
  safeHandle('appointments:delete', (_event, id: number) => {
    const appt = db.prepare('SELECT client_id FROM appointments WHERE id = ?').get(id) as any;
    db.prepare('UPDATE appointments SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL').run(id);
    auditLog({ actionType: 'appointment_deleted', entityType: 'appointment', entityId: id, clientId: appt?.client_id });
    return true;
  });

  // Link evaluation to appointment (set evaluation_id and mark completed)
  safeHandle('appointments:linkEval', (_event, appointmentId: number, evaluationId: number) => {
    db.prepare(`
      UPDATE appointments SET evaluation_id = ?, status = 'completed'
      WHERE id = ? AND deleted_at IS NULL
    `).run(evaluationId, appointmentId);
    return true;
  });

  // Link note to appointment (set note_id and mark completed)
  safeHandle('appointments:linkNote', (_event, appointmentId: number, noteId: number) => {
    db.prepare(`
      UPDATE appointments SET note_id = ?, status = 'completed'
      WHERE id = ? AND deleted_at IS NULL
    `).run(noteId, appointmentId);
    return true;
  });

  // ── Note Bank ──
  safeHandle('noteBank:list', (_event, filters?: { discipline?: string; section?: string; category?: string }) => {
    let query = 'SELECT * FROM note_bank WHERE 1=1';
    const params: any[] = [];

    if (filters?.discipline) {
      query += ' AND (discipline = ? OR discipline = ?)';
      params.push(filters.discipline, 'ALL');
    }
    if (filters?.section) {
      query += ' AND section = ?';
      params.push(filters.section);
    }
    if (filters?.category) {
      query += ' AND category = ?';
      params.push(filters.category);
    }

    query += ' ORDER BY is_favorite DESC, phrase';
    return db.prepare(query).all(...params);
  });

  safeHandle('noteBank:create', (_event, data) => {
    const result = db.prepare(`
      INSERT INTO note_bank (discipline, category, section, phrase, is_default, is_favorite)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(data.discipline, data.category, data.section, data.phrase,
      data.is_default ? 1 : 0, data.is_favorite ? 1 : 0);
    return db.prepare('SELECT * FROM note_bank WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('noteBank:update', (_event, id: number, data) => {
    db.prepare(`
      UPDATE note_bank SET discipline=?, category=?, section=?, phrase=?, is_favorite=?
      WHERE id=?
    `).run(data.discipline, data.category, data.section, data.phrase,
      data.is_favorite ? 1 : 0, id);
    return db.prepare('SELECT * FROM note_bank WHERE id = ?').get(id);
  });

  safeHandle('noteBank:delete', (_event, id: number) => {
    db.prepare('DELETE FROM note_bank WHERE id = ?').run(id);
    return true;
  });

  safeHandle('noteBank:toggleFavorite', (_event, id: number) => {
    requireTier('pro');
    db.prepare('UPDATE note_bank SET is_favorite = NOT is_favorite WHERE id = ?').run(id);
    return db.prepare('SELECT * FROM note_bank WHERE id = ?').get(id);
  });

  safeHandle('noteBank:getCategories', (_event, discipline: string) => {
    const rows = db.prepare(
      `SELECT DISTINCT category FROM note_bank
       WHERE (discipline = ? OR discipline = 'ALL')
       AND category IS NOT NULL AND category != ''
       ORDER BY category COLLATE NOCASE`
    ).all(discipline) as { category: string }[];
    return rows.map(r => r.category);
  });

  // ── Pattern Overrides ──
  safeHandle('patternOverrides:list', () => {
    const rows = db.prepare('SELECT * FROM pattern_overrides').all() as any[];
    return rows.map(r => ({
      ...r,
      custom_options: JSON.parse(r.custom_options || '[]'),
      removed_options: JSON.parse(r.removed_options || '[]'),
    }));
  });

  safeHandle('patternOverrides:upsert', (_event, patternId: string, componentKey: string, customOptions: string[], removedOptions: string[]) => {
    db.prepare(`
      INSERT INTO pattern_overrides (pattern_id, component_key, custom_options, removed_options)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(pattern_id, component_key)
      DO UPDATE SET custom_options = excluded.custom_options, removed_options = excluded.removed_options
    `).run(patternId, componentKey, JSON.stringify(customOptions), JSON.stringify(removedOptions));
    const row = db.prepare('SELECT * FROM pattern_overrides WHERE pattern_id = ? AND component_key = ?').get(patternId, componentKey) as any;
    return { ...row, custom_options: JSON.parse(row.custom_options || '[]'), removed_options: JSON.parse(row.removed_options || '[]') };
  });

  safeHandle('patternOverrides:delete', (_event, patternId: string, componentKey: string) => {
    db.prepare('DELETE FROM pattern_overrides WHERE pattern_id = ? AND component_key = ?').run(patternId, componentKey);
    return true;
  });

  safeHandle('patternOverrides:deleteAll', (_event, patternId: string) => {
    db.prepare('DELETE FROM pattern_overrides WHERE pattern_id = ?').run(patternId);
    return true;
  });

  // ── Custom Patterns ──
  safeHandle('customPatterns:list', () => {
    return db.prepare('SELECT * FROM custom_patterns WHERE deleted_at IS NULL ORDER BY discipline, category, label').all();
  });

  safeHandle('customPatterns:create', (_event, data: any) => {
    const result = db.prepare(`
      INSERT INTO custom_patterns (discipline, category, label, icon, measurement_type, chips_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      data.discipline, data.category || '', data.label, data.icon || '',
      data.measurement_type || 'percentage', JSON.stringify(data.chips || [])
    );
    return db.prepare('SELECT * FROM custom_patterns WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('customPatterns:update', (_event, id: number, data: any) => {
    db.prepare(`
      UPDATE custom_patterns SET label=?, category=?, icon=?, measurement_type=?, chips_json=?
      WHERE id=? AND deleted_at IS NULL
    `).run(
      data.label, data.category || '', data.icon || '',
      data.measurement_type || 'percentage', JSON.stringify(data.chips || []),
      id
    );
    return db.prepare('SELECT * FROM custom_patterns WHERE id = ?').get(id);
  });

  safeHandle('customPatterns:delete', (_event, id: number) => {
    db.prepare("UPDATE custom_patterns SET deleted_at = datetime('now') WHERE id = ?").run(id);
    return true;
  });

  // ── Settings ──
  safeHandle('settings:get', (_event, key: string) => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as any;
    return row?.value || null;
  });

  safeHandle('settings:set', (_event, key: string, value: string) => {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);

    // Audit log: EULA acceptance during onboarding
    if (key === 'terms_accepted') {
      auditLog({
        actionType: 'eula_accepted',
        entityType: 'system',
        entityId: null,
        detail: {
          eula_version: '1.0',
          accepted_at: value,
          acceptance_method: 'in_app_onboarding',
        },
      });
    }

    return true;
  });

  // ── Security ──
  safeHandle('security:isPinEnabled', () => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('pin_hash') as any;
    return !!row?.value;
  });

  safeHandle('security:setPin', (_event, newPin: string, currentPin?: string) => {
    if (!/^\d{4}$/.test(newPin)) {
      return { success: false, error: 'PIN must be exactly 4 digits' };
    }

    const existingHash = (db.prepare('SELECT value FROM settings WHERE key = ?').get('pin_hash') as any)?.value;
    if (existingHash) {
      if (!currentPin) {
        return { success: false, error: 'Current PIN is required to change PIN' };
      }
      const existingSalt = (db.prepare('SELECT value FROM settings WHERE key = ?').get('pin_salt') as any)?.value;
      const checkHash = crypto.createHmac('sha256', existingSalt).update(currentPin).digest('hex');
      if (checkHash !== existingHash) {
        return { success: false, error: 'Current PIN is incorrect' };
      }
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.createHmac('sha256', salt).update(newPin).digest('hex');

    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('pin_salt', salt);
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('pin_hash', hash);

    return { success: true };
  });

  safeHandle('security:verifyPin', (_event, pin: string) => {
    const hashRow = (db.prepare('SELECT value FROM settings WHERE key = ?').get('pin_hash') as any);
    const saltRow = (db.prepare('SELECT value FROM settings WHERE key = ?').get('pin_salt') as any);

    if (!hashRow?.value || !saltRow?.value) return false;

    const checkHash = crypto.createHmac('sha256', saltRow.value).update(pin).digest('hex');
    return checkHash === hashRow.value;
  });

  safeHandle('security:removePin', (_event, currentPin: string) => {
    const hashRow = (db.prepare('SELECT value FROM settings WHERE key = ?').get('pin_hash') as any);
    const saltRow = (db.prepare('SELECT value FROM settings WHERE key = ?').get('pin_salt') as any);

    if (!hashRow?.value || !saltRow?.value) {
      return { success: false, error: 'No PIN is currently set' };
    }

    const checkHash = crypto.createHmac('sha256', saltRow.value).update(currentPin).digest('hex');
    if (checkHash !== hashRow.value) {
      return { success: false, error: 'Incorrect PIN' };
    }

    db.prepare('DELETE FROM settings WHERE key = ?').run('pin_hash');
    db.prepare('DELETE FROM settings WHERE key = ?').run('pin_salt');

    return { success: true };
  });

  // --- PIN Recovery ---
  // Generates a recovery token file in the data folder. The user must open it,
  // read the code, and type it back in to prove they own the file system.
  safeHandle('security:requestPinReset', () => {
    const token = crypto.randomBytes(4).toString('hex').toUpperCase(); // 8-char hex code
    const recoveryPath = path.join(path.dirname(dbPath), 'PIN_RECOVERY.txt');
    const content = [
      '=== PocketChart PIN Recovery ===',
      '',
      `Your recovery code is:  ${token}`,
      '',
      'Enter this code in PocketChart to reset your PIN.',
      'This file will be automatically deleted after the reset.',
      '',
      `Generated: ${new Date().toLocaleString()}`,
    ].join('\n');
    fs.writeFileSync(recoveryPath, content, 'utf-8');

    // Store token hash so we can verify it later without storing it in plaintext in the DB
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_recovery_token', ?)").run(tokenHash);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_recovery_expires', ?)").run(
      (Date.now() + 15 * 60 * 1000).toString() // expires in 15 minutes
    );

    // Open the folder so the user can find the file easily
    shell.showItemInFolder(recoveryPath);

    return { success: true, filePath: recoveryPath };
  });

  safeHandle('security:verifyRecoveryToken', (_event, token: string) => {
    const storedHash = (db.prepare("SELECT value FROM settings WHERE key = 'pin_recovery_token'").get() as any)?.value;
    const expiresStr = (db.prepare("SELECT value FROM settings WHERE key = 'pin_recovery_expires'").get() as any)?.value;

    if (!storedHash || !expiresStr) {
      return { success: false, error: 'No recovery request found. Please start over.' };
    }

    const expires = parseInt(expiresStr, 10);
    if (Date.now() > expires) {
      // Clean up expired token
      db.prepare("DELETE FROM settings WHERE key IN ('pin_recovery_token', 'pin_recovery_expires')").run();
      return { success: false, error: 'Recovery code has expired. Please request a new one.' };
    }

    const inputHash = crypto.createHash('sha256').update(token.toUpperCase().trim()).digest('hex');
    if (inputHash !== storedHash) {
      return { success: false, error: 'Incorrect recovery code. Check the file and try again.' };
    }

    // Token is valid — remove PIN and clean up
    db.prepare("DELETE FROM settings WHERE key IN ('pin_hash', 'pin_salt', 'pin_recovery_token', 'pin_recovery_expires')").run();

    // Delete the recovery file
    const recoveryPath = path.join(path.dirname(dbPath), 'PIN_RECOVERY.txt');
    try { fs.unlinkSync(recoveryPath); } catch { /* file may already be gone */ }

    return { success: true };
  });

  safeHandle('security:getTimeoutMinutes', () => {
    const row = (db.prepare('SELECT value FROM settings WHERE key = ?').get('auto_timeout_minutes') as any);
    return row?.value ? parseInt(row.value, 10) : 0;
  });

  safeHandle('security:setTimeoutMinutes', (_event, minutes: number) => {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('auto_timeout_minutes', minutes.toString());
    return true;
  });

  // ── Secure Credentials ──
  // Store sensitive data (API keys, etc.) using OS-level encryption

  safeHandle('secureStorage:isAvailable', () => {
    return safeStorage.isEncryptionAvailable();
  });

  safeHandle('secureStorage:set', (_event, key: string, value: string) => {
    const encrypted = encryptSecure(value);
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(`secure_${key}`, encrypted);
    return true;
  });

  safeHandle('secureStorage:get', (_event, key: string) => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(`secure_${key}`) as any;
    if (!row?.value) return null;
    try {
      return decryptSecure(row.value);
    } catch (err) {
      console.error('Failed to decrypt secure setting:', err);
      return null;
    }
  });

  safeHandle('secureStorage:getMasked', (_event, key: string) => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(`secure_${key}`) as any;
    if (!row?.value) return null;
    try {
      const decrypted = decryptSecure(row.value);
      return maskSecret(decrypted);
    } catch (err) {
      console.error('Failed to decrypt secure setting for masking:', err);
      return null;
    }
  });

  safeHandle('secureStorage:delete', (_event, key: string) => {
    db.prepare('DELETE FROM settings WHERE key = ?').run(`secure_${key}`);
    return true;
  });

  safeHandle('secureStorage:exists', (_event, key: string) => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(`secure_${key}`) as any;
    return !!row?.value;
  });

  // ── Shell (open external links in default system browser) ──
  safeHandle('shell:openExternal', async (_event, url: string) => {
    // Only allow http/https URLs for security — plus a plain mailto to our own
    // support address (the Help page's contact link).
    if (url.startsWith('http://') || url.startsWith('https://') || url === `mailto:${SUPPORT_EMAIL}`) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  // ── Review Prompt System ──

  safeHandle('review-prompts:check-eligible', () => {
    // Gate check: look at most recent review_prompts row
    const lastPrompt = db.prepare(
      'SELECT * FROM review_prompts ORDER BY created_at DESC LIMIT 1'
    ).get() as any;

    if (lastPrompt) {
      // If dismissed, review_site, or feedback → never show again
      if (['dismissed', 'review_site', 'feedback'].includes(lastPrompt.action)) {
        return { eligible: false, milestone: null };
      }
      // If remind_later, must be >90 days ago
      if (lastPrompt.action === 'remind_later') {
        const promptedDate = new Date(lastPrompt.prompted_at);
        const daysSince = (Date.now() - promptedDate.getTime()) / (1000 * 60 * 60 * 24);
        if (daysSince < 90) {
          return { eligible: false, milestone: null };
        }
      }
    }

    // Milestone 1: 50th signed note
    const signedNotes = (db.prepare(
      'SELECT COUNT(*) as count FROM notes WHERE signed_at IS NOT NULL AND deleted_at IS NULL'
    ).get() as any).count;
    if (signedNotes >= 50) {
      return { eligible: true, milestone: '50_notes_signed' };
    }

    // Milestone 2: 30 days since first signed note
    const firstNote = db.prepare(
      'SELECT MIN(signed_at) as first FROM notes WHERE signed_at IS NOT NULL AND deleted_at IS NULL'
    ).get() as any;
    if (firstNote?.first) {
      const daysSinceFirst = (Date.now() - new Date(firstNote.first).getTime()) / (1000 * 60 * 60 * 24);
      if (daysSinceFirst >= 30) {
        return { eligible: true, milestone: '30_days_active' };
      }
    }

    // Milestone 3: First invoice generated
    const invoiceCount = (db.prepare(
      'SELECT COUNT(*) as count FROM invoices WHERE deleted_at IS NULL'
    ).get() as any).count;
    if (invoiceCount >= 1) {
      return { eligible: true, milestone: 'first_invoice' };
    }

    // Milestone 4: 100th appointment
    const apptCount = (db.prepare(
      'SELECT COUNT(*) as count FROM appointments WHERE deleted_at IS NULL'
    ).get() as any).count;
    if (apptCount >= 100) {
      return { eligible: true, milestone: '100_appointments' };
    }

    return { eligible: false, milestone: null };
  });

  safeHandle('review-prompts:record', (_event, data: { rating: number | null; action: string }) => {
    const result = db.prepare(
      "INSERT INTO review_prompts (prompted_at, rating, action) VALUES (datetime('now'), ?, ?)"
    ).run(data.rating, data.action);
    return { id: result.lastInsertRowid };
  });

  // ── Stripe Payment Integration ──

  // Helper to get decrypted Stripe API key
  const getStripeClient = (): Stripe | null => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('secure_stripe_secret_key') as any;
    if (!row?.value) return null;

    try {
      const stripeKey = decryptSecure(row.value);
      if (!stripeKey) return null;
      return new Stripe(stripeKey);
    } catch (err) {
      console.error('Failed to initialize Stripe client:', err);
      return null;
    }
  };

  // Create or get Stripe customer for a client
  safeHandle('stripe:getOrCreateCustomer', async (_event, clientId: number) => {
    const stripe = getStripeClient();
    if (!stripe) throw new Error('Stripe API key not configured');

    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId) as any;
    if (!client) throw new Error('Client not found');

    // If customer already exists, return it
    if (client.stripe_customer_id) {
      return { customerId: client.stripe_customer_id, created: false };
    }

    // Create new Stripe customer
    const customer = await stripe.customers.create({
      email: client.email || undefined,
      name: `${client.first_name} ${client.last_name}`,
      phone: client.phone || undefined,
      metadata: {
        pocketchart_client_id: clientId.toString(),
      },
    });

    // Save customer ID to database
    db.prepare('UPDATE clients SET stripe_customer_id = ? WHERE id = ?')
      .run(customer.id, clientId);

    return { customerId: customer.id, created: true };
  });

  // Create a Payment Link for an invoice
  // markSent: the link is about to be copied or opened for the patient. Billing passes false while
  // it is only being put in an email, so "Stripe link sent" is never shown for one that wasn't.
  safeHandle('stripe:createPaymentLink', async (_event, invoiceId: number, options?: { markSent?: boolean }) => {
    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId) as any;
    if (!invoice) throw new Error('Invoice not found');

    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(invoice.client_id) as any;
    if (!client) throw new Error('Client not found');

    const markSent = () => {
      if (options?.markSent !== false) db.prepare('UPDATE invoices SET payment_link_sent_at = ?, collect_by = NULL WHERE id = ?').run(new Date().toISOString(), invoiceId);
    };
    const alreadyPaid = (db.prepare('SELECT COALESCE(SUM(amount), 0) AS t FROM payments WHERE invoice_id = ? AND deleted_at IS NULL').get(invoiceId) as any).t as number;
    const amountInCents = Math.round((invoice.total_amount - Math.max(0, alreadyPaid)) * 100);
    if (amountInCents <= 0) throw new Error('There is nothing left to pay on this invoice.');

    // If payment link already exists and invoice not yet paid, return existing. Once part of the
    // invoice is paid, the old link would charge too much, so it is turned off and replaced.
    const replaceLink = invoice.stripe_payment_link_id && alreadyPaid > 0 && invoice.status !== 'paid';
    if (invoice.stripe_payment_link_url && invoice.status !== 'paid' && !replaceLink) {
      markSent();
      return {
        url: invoice.stripe_payment_link_url,
        id: invoice.stripe_payment_link_id,
        existing: true
      };
    }
    const stripe = getStripeClient();
    if (!stripe) throw new Error('Connect Stripe first, under Stripe Payments.');
    if (replaceLink) await stripe.paymentLinks.update(invoice.stripe_payment_link_id, { active: false });

    // Ensure customer exists in Stripe
    let customerId = client.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: client.email || undefined,
        name: `${client.first_name} ${client.last_name}`,
        metadata: { pocketchart_client_id: client.id.toString() },
      });
      customerId = customer.id;
      db.prepare('UPDATE clients SET stripe_customer_id = ? WHERE id = ?')
        .run(customerId, client.id);
    }

    // Create a one-time price for what is left on this invoice
    const price = await stripe.prices.create({
      currency: 'usd',
      unit_amount: amountInCents,
      product_data: {
        name: `Invoice ${invoice.invoice_number}`,
        metadata: {
          pocketchart_invoice_id: invoiceId.toString(),
        },
      },
    });

    // Create the payment link
    const paymentLink = await stripe.paymentLinks.create({
      line_items: [{ price: price.id, quantity: 1 }],
      metadata: {
        pocketchart_invoice_id: invoiceId.toString(),
        pocketchart_client_id: client.id.toString(),
      },
      after_completion: {
        type: 'hosted_confirmation',
        hosted_confirmation: {
          custom_message: `Thank you for your payment! Invoice ${invoice.invoice_number} has been paid.`,
        },
      },
    });

    // Store the payment link in the database
    db.prepare(`
      UPDATE invoices SET
        stripe_payment_link_id = ?,
        stripe_payment_link_url = ?
      WHERE id = ?
    `).run(paymentLink.id, paymentLink.url, invoiceId);
    markSent();

    return { url: paymentLink.url, id: paymentLink.id, existing: false };
  });

  // Check payment status for an invoice (polling-based)
  safeHandle('stripe:checkPaymentStatus', async (_event, invoiceId: number) => {
    const stripe = getStripeClient();
    if (!stripe) throw new Error('Stripe API key not configured');

    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId) as any;
    if (!invoice) throw new Error('Invoice not found');

    // If already marked as paid, no need to check
    if (invoice.status === 'paid') {
      return { status: 'paid', alreadyRecorded: true };
    }

    // If no payment link exists, nothing to check
    if (!invoice.stripe_payment_link_id) {
      return { status: 'no_payment_link' };
    }

    // Check for completed checkout sessions associated with this payment link
    const sessions = await stripe.checkout.sessions.list({
      payment_link: invoice.stripe_payment_link_id,
      limit: 5,
    });

    for (const session of sessions.data) {
      if (session.payment_status === 'paid') {
        // Check if we've already recorded this payment
        const existingPayment = db.prepare(
          'SELECT id FROM payments WHERE stripe_payment_intent_id = ?'
        ).get(session.payment_intent as string);

        if (!existingPayment) {
          // Record the payment
          db.prepare(`
            INSERT INTO payments (
              client_id, invoice_id, payment_date, amount,
              payment_method, stripe_payment_intent_id, notes
            ) VALUES (?, ?, ?, ?, 'stripe', ?, ?)
          `).run(
            invoice.client_id,
            invoiceId,
            new Date().toISOString().slice(0, 10),
            session.amount_total ? session.amount_total / 100 : invoice.total_amount,
            session.payment_intent,
            'Paid via Stripe Payment Link'
          );

          // Update invoice status to paid
          recalcInvoiceStatus(db, invoiceId);

          // Log the payment
          db.prepare(`
            INSERT INTO audit_log (entity_type, entity_id, action, client_id, amount, description)
            VALUES ('payment', ?, 'stripe_payment_received', ?, ?, ?)
          `).run(
            invoiceId,
            invoice.client_id,
            invoice.total_amount,
            `Payment received via Stripe for Invoice ${invoice.invoice_number}`
          );
        }

        return {
          status: 'paid',
          paymentIntentId: session.payment_intent,
          amountPaid: session.amount_total ? session.amount_total / 100 : invoice.total_amount
        };
      }
    }

    return { status: 'pending' };
  });

  // Check ALL outstanding payment links at once (for background polling)
  safeHandle('stripe:checkAllPendingPayments', async () => {
    const stripe = getStripeClient();
    if (!stripe) return { checked: 0, paid: [] };

    const pendingInvoices = db.prepare(`
      SELECT id, invoice_number, stripe_payment_link_id, client_id, total_amount
      FROM invoices
      WHERE status NOT IN ('paid', 'void')
      AND stripe_payment_link_id IS NOT NULL
    `).all() as any[];

    const paidInvoices: any[] = [];

    for (const invoice of pendingInvoices) {
      try {
        const sessions = await stripe.checkout.sessions.list({
          payment_link: invoice.stripe_payment_link_id,
          limit: 5,
        });

        for (const session of sessions.data) {
          if (session.payment_status === 'paid') {
            const existingPayment = db.prepare(
              'SELECT id FROM payments WHERE stripe_payment_intent_id = ?'
            ).get(session.payment_intent as string);

            if (!existingPayment) {
              db.prepare(`
                INSERT INTO payments (
                  client_id, invoice_id, payment_date, amount,
                  payment_method, stripe_payment_intent_id, notes
                ) VALUES (?, ?, ?, ?, 'stripe', ?, ?)
              `).run(
                invoice.client_id,
                invoice.id,
                new Date().toISOString().slice(0, 10),
                session.amount_total ? session.amount_total / 100 : invoice.total_amount,
                session.payment_intent,
                'Paid via Stripe Payment Link'
              );

              recalcInvoiceStatus(db, invoice.id);

              db.prepare(`
                INSERT INTO audit_log (entity_type, entity_id, action, client_id, amount, description)
                VALUES ('payment', ?, 'stripe_payment_received', ?, ?, ?)
              `).run(
                invoice.id,
                invoice.client_id,
                invoice.total_amount,
                `Payment received via Stripe for Invoice ${invoice.invoice_number}`
              );

              paidInvoices.push({
                invoiceId: invoice.id,
                invoiceNumber: invoice.invoice_number,
                amount: invoice.total_amount,
              });
            }
          }
        }
      } catch (err) {
        console.error(`Failed to check payment for invoice ${invoice.id}:`, err);
      }
    }

    return { checked: pendingInvoices.length, paid: paidInvoices };
  });

  // ── License (Lemon Squeezy Integration) ──

  const getSetting = (key: string): string | null => {
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value || null;
  };

  const setSetting = (key: string, value: string) => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(key, value);
  };

  const deleteSetting = (key: string) => {
    db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  };

  // ── 6-Month Free Trial (180 days, everyone; was 30 days through v1.9.2) ──
  // Counted from install_date, so installs already in or past a 30-day trial get the longer one too.
  // Record install_date on first launch (never overwrite)
  const TRIAL_DAYS = 180;
  if (!getSetting('install_date')) {
    setSetting('install_date', new Date().toISOString());
  }

  /**
   * Calculates the effective tier considering trial status.
   * PocketChart is ONE version with everything (the Basic / Pro split ended with v1.9.1),
   * so the answer is only ever 'pro' (full access) or 'unlicensed':
   * - Any stored license — including an old 'basic' one — gets everything.
   * - Unlicensed and within the trial window (TRIAL_DAYS) gets everything.
   * - Unlicensed and trial expired, return 'unlicensed'.
   * 'basic' stays in AppTier only because older installs have it stored.
   */
  function getEffectiveTier(): { effectiveTier: AppTier; trialActive: boolean; trialExpired: boolean; trialDaysRemaining: number } {
    const storedTier = (getSetting('app_tier') || 'unlicensed') as AppTier;

    // If user has a real license, no trial logic needed — every license is the full version
    if (storedTier !== 'unlicensed') {
      return { effectiveTier: 'pro', trialActive: false, trialExpired: false, trialDaysRemaining: 0 };
    }

    // Calculate trial status
    const installDate = getSetting('install_date');
    if (!installDate) {
      // Shouldn't happen (set above), but guard anyway
      return { effectiveTier: 'unlicensed', trialActive: false, trialExpired: false, trialDaysRemaining: 0 };
    }

    const installed = new Date(installDate);
    const now = new Date();
    const daysSinceInstall = Math.floor((now.getTime() - installed.getTime()) / (1000 * 60 * 60 * 24));
    const daysRemaining = Math.max(0, TRIAL_DAYS - daysSinceInstall);

    if (daysRemaining > 0) {
      // Active trial — the whole app, same as a license
      return { effectiveTier: 'pro', trialActive: true, trialExpired: false, trialDaysRemaining: daysRemaining };
    } else {
      // Trial expired
      return { effectiveTier: 'unlicensed', trialActive: false, trialExpired: true, trialDaysRemaining: 0 };
    }
  }

  /**
   * Validate a license key against the Lemon Squeezy API.
   * Returns the product variant name to determine tier (basic vs pro).
   */
  async function validateLemonSqueezyLicense(licenseKey: string): Promise<LicenseValidationResult> {
    try {
      const response = await fetch('https://api.lemonsqueezy.com/v1/licenses/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          license_key: licenseKey,
          instance_name: os.hostname(),
        }),
      });

      const data = await response.json() as any;

      // Only an explicit verdict on the key (valid / expired / disabled) counts.
      // Error bodies, "not found", or a retired license server come back as
      // 'unverifiable' so an activated license is never taken away by them.
      const result = interpretLicenseValidation(data);
      if (result.error === 'unverifiable') {
        console.warn(`License server gave no verdict (HTTP ${response.status}); keeping stored license`);
      }
      return result;
    } catch (err: any) {
      console.warn('Lemon Squeezy validation failed (offline?):', err?.message);
      // Network failure or a non-JSON reply — caller should use cached state
      return { valid: false, tier: 'unlicensed', subscriptionStatus: null, subscriptionExpiresAt: null, error: 'network_error' };
    }
  }

  /**
   * Re-check the stored key with the store that issued it.
   * Two stores: Polar (keys start with POCKETCHART-, sold from late 2026; see polarLicense.ts)
   * and Lemon Squeezy (older keys). The store is saved as 'license_provider' when a key
   * activates; installs activated before that setting existed are Lemon Squeezy.
   */
  function validateStoredLicense(licenseKey: string): Promise<LicenseValidationResult> {
    if (licenseProviderForKey(licenseKey, getSetting('license_provider')) === 'polar') {
      return validatePolarLicense(licenseKey, getSetting('license_instance_id'));
    }
    return validateLemonSqueezyLicense(licenseKey);
  }

  /**
   * Activate a license key via the Lemon Squeezy /activate endpoint.
   * This registers this machine as an instance (counts toward the device limit).
   */
  async function activateLemonSqueezyLicense(licenseKey: string): Promise<{
    valid: boolean;
    tier: AppTier;
    subscriptionStatus: string | null;
    subscriptionExpiresAt: string | null;
    instanceId: string | null;
    activationLimit: number | null;
    activationUsage: number | null;
    error?: string;
  }> {
    try {
      const response = await fetch('https://api.lemonsqueezy.com/v1/licenses/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          license_key: licenseKey,
          instance_name: os.hostname(),
        }),
      });

      const data = await response.json() as any;

      // Check for activation limit reached
      if (!response.ok && data.error) {
        if (data.error === 'This license key has reached its activation limit.' ||
            (data.meta?.activation_usage >= data.meta?.activation_limit)) {
          return {
            valid: false,
            tier: 'unlicensed',
            subscriptionStatus: null,
            subscriptionExpiresAt: null,
            instanceId: null,
            activationLimit: data.meta?.activation_limit || 2,
            activationUsage: data.meta?.activation_usage || null,
            error: 'activation_limit_reached',
          };
        }
        return {
          valid: false,
          tier: 'unlicensed',
          subscriptionStatus: null,
          subscriptionExpiresAt: null,
          instanceId: null,
          activationLimit: null,
          activationUsage: null,
          error: data.error,
        };
      }

      if (!data.activated) {
        return {
          valid: false,
          tier: 'unlicensed',
          subscriptionStatus: null,
          subscriptionExpiresAt: null,
          instanceId: null,
          activationLimit: null,
          activationUsage: null,
          error: data.error || 'Activation failed',
        };
      }

      // Determine tier from product/variant name (same logic as validate)
      const productName = (data.meta?.product_name || '').toLowerCase();
      const variantName = (data.meta?.variant_name || '').toLowerCase();
      let tier: AppTier = 'basic';
      if (productName.includes('pro') || variantName.includes('pro')) {
        tier = 'pro';
      }

      // Subscription status (same logic as validate)
      let subscriptionStatus: string | null = null;
      let subscriptionExpiresAt: string | null = null;

      if (data.license_key?.status === 'active') {
        subscriptionStatus = 'active';
      } else if (data.license_key?.status === 'expired') {
        subscriptionStatus = 'expired';
        if (tier === 'pro') tier = 'basic';
      } else if (data.license_key?.status === 'disabled') {
        subscriptionStatus = 'cancelled';
        if (tier === 'pro') tier = 'basic';
      }

      if (data.license_key?.expires_at) {
        subscriptionExpiresAt = data.license_key.expires_at;
      }

      return {
        valid: true,
        tier,
        subscriptionStatus,
        subscriptionExpiresAt,
        instanceId: data.instance?.id || null,
        activationLimit: data.meta?.activation_limit || null,
        activationUsage: data.meta?.activation_usage || null,
      };
    } catch (err: any) {
      console.warn('Lemon Squeezy activation failed (offline?):', err?.message);
      return {
        valid: false,
        tier: 'unlicensed',
        subscriptionStatus: null,
        subscriptionExpiresAt: null,
        instanceId: null,
        activationLimit: null,
        activationUsage: null,
        error: 'network_error',
      };
    }
  }

  safeHandle('license:getStatus', () => {
    // In development mode or when FORCE_PRO is enabled, grant Pro tier access for testing
    if (isDev || FORCE_PRO) {
      return {
        tier: 'pro' as AppTier,
        licenseKey: 'DEV_MODE',
        activatedAt: new Date().toISOString(),
        subscriptionStatus: 'active' as const,
        subscriptionExpiresAt: null,
        lastValidatedAt: new Date().toISOString(),
        trialActive: false,
        trialExpired: false,
        trialDaysRemaining: 0,
      };
    }

    const { effectiveTier, trialActive, trialExpired, trialDaysRemaining } = getEffectiveTier();
    const licenseKey = getSetting('license_key');
    const activatedAt = getSetting('license_activated_at');
    const subscriptionStatus = getSetting('subscription_status') as 'active' | 'expired' | 'cancelled' | null;
    const subscriptionExpiresAt = getSetting('subscription_expires_at');
    const lastValidatedAt = getSetting('last_license_validation');

    return {
      tier: effectiveTier,
      licenseKey,
      activatedAt,
      subscriptionStatus,
      subscriptionExpiresAt,
      lastValidatedAt,
      trialActive,
      trialExpired,
      trialDaysRemaining,
    };
  });

  safeHandle('license:activate', async (_event, enteredKey: string) => {
    // Register this device with the store the key came from
    const licenseKey = String(enteredKey || '').trim();
    const provider = licenseProviderForKey(licenseKey);
    const result = provider === 'polar'
      ? await activatePolarLicense(licenseKey, os.hostname())
      : await activateLemonSqueezyLicense(licenseKey);

    if (result.error === 'network_error') {
      return {
        success: false,
        tier: 'unlicensed' as AppTier,
        error: 'Unable to validate license. Please check your internet connection and try again.',
      };
    }

    if (result.error === 'activation_limit_reached') {
      return {
        success: false,
        tier: 'unlicensed' as AppTier,
        error: `This license key is already active on ${result.activationUsage} of ${result.activationLimit} allowed devices. Please deactivate one of your other devices first, then try again.`,
      };
    }

    if (!result.valid) {
      return { success: false, tier: 'unlicensed' as AppTier, error: result.error || 'Invalid license key' };
    }

    // Store license info including instance_id
    setSetting('license_key', licenseKey);
    setSetting('license_provider', provider);
    setSetting('app_tier', result.tier);
    setSetting('license_activated_at', new Date().toISOString());
    setSetting('last_license_validation', new Date().toISOString());
    if (result.instanceId) {
      setSetting('license_instance_id', result.instanceId);
    }
    if (result.subscriptionStatus) {
      setSetting('subscription_status', result.subscriptionStatus);
    }
    if (result.subscriptionExpiresAt) {
      setSetting('subscription_expires_at', result.subscriptionExpiresAt);
    }

    return { success: true, tier: result.tier };
  });

  safeHandle('license:deactivate', async () => {
    const licenseKey = getSetting('license_key');
    const instanceId = getSetting('license_instance_id');

    // Tell the store to free this device's activation slot
    if (licenseKey && instanceId && licenseProviderForKey(licenseKey, getSetting('license_provider')) === 'polar') {
      // Never throws — the user can still deactivate locally when offline
      await deactivatePolarLicense(licenseKey, instanceId);
    } else if (licenseKey && instanceId) {
      try {
        await fetch('https://api.lemonsqueezy.com/v1/licenses/deactivate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            license_key: licenseKey,
            instance_id: instanceId,
          }),
        });
      } catch (err: any) {
        // Log but don't block — user should still be able to deactivate locally
        // The activation slot will be freed on next validation or can be
        // managed through Lemon Squeezy dashboard
        console.warn('Failed to deactivate with Lemon Squeezy:', err?.message);
      }
    }

    // Clear local settings regardless of API result
    deleteSetting('license_key');
    deleteSetting('license_provider');
    setSetting('app_tier', 'unlicensed');
    deleteSetting('license_activated_at');
    deleteSetting('license_instance_id');
    deleteSetting('subscription_status');
    deleteSetting('subscription_expires_at');
    deleteSetting('last_license_validation');

    return { success: true, tier: 'unlicensed' as AppTier };
  });

  safeHandle('license:getActivationInfo', async () => {
    const licenseKey = getSetting('license_key');
    if (!licenseKey) {
      return { activationUsage: 0, activationLimit: 2 };
    }

    if (licenseProviderForKey(licenseKey, getSetting('license_provider')) === 'polar') {
      // Polar reports how many computers a key allows, not how many it is on
      const limit = await getPolarActivationLimit(licenseKey, getSetting('license_instance_id'));
      return { activationUsage: null, activationLimit: limit ?? 2, countUnknown: limit !== null };
    }

    // Use validate (not activate) to check current usage without consuming a slot
    try {
      const response = await fetch('https://api.lemonsqueezy.com/v1/licenses/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ license_key: licenseKey }),
      });
      const data = await response.json() as any;
      return {
        activationUsage: data.meta?.activation_usage ?? null,
        activationLimit: data.meta?.activation_limit ?? 2,
      };
    } catch {
      return { activationUsage: null, activationLimit: 2 };
    }
  });

  // Background re-validation: check license every 7-14 days
  async function backgroundLicenseValidation() {
    const licenseKey = getSetting('license_key');
    if (!licenseKey) return;

    const lastValidated = getSetting('last_license_validation');
    if (lastValidated) {
      const daysSinceValidation = (Date.now() - new Date(lastValidated).getTime()) / (1000 * 60 * 60 * 24);
      if (daysSinceValidation < 7) return; // Re-validate every 7 days minimum
    }

    const result = await validateStoredLicense(licenseKey);

    if (isInconclusiveLicenseCheck(result)) {
      // Offline, or the server gave no verdict — check grace period (30 days)
      if (lastValidated) {
        const daysSince = (Date.now() - new Date(lastValidated).getTime()) / (1000 * 60 * 60 * 24);
        if (daysSince > 30) {
          console.warn('License validation grace period expired (30 days offline)');
          // Don't downgrade yet, but flag for user notification
          setSetting('license_grace_expired', 'true');
        }
      }
      return;
    }

    if (result.valid) {
      setSetting('app_tier', result.tier);
      setSetting('last_license_validation', new Date().toISOString());
      deleteSetting('license_grace_expired');
      if (result.subscriptionStatus) {
        setSetting('subscription_status', result.subscriptionStatus);
      }
      if (result.subscriptionExpiresAt) {
        setSetting('subscription_expires_at', result.subscriptionExpiresAt);
      }
    } else {
      // The server explicitly said the key expired or was disabled — use the tier
      // from validation ('basic'). Anything less explicit returned above.
      setSetting('app_tier', result.tier);
      if (result.subscriptionStatus) {
        setSetting('subscription_status', result.subscriptionStatus);
      } else {
        deleteSetting('subscription_status');
      }
      if (result.subscriptionExpiresAt) {
        setSetting('subscription_expires_at', result.subscriptionExpiresAt);
      } else {
        deleteSetting('subscription_expires_at');
      }
    }
  }

  // Startup validation: always validate on every app launch (no day-gate).
  // Runs after a short delay so the window is already up & network is likely ready.
  async function startupLicenseValidation() {
    const licenseKey = getSetting('license_key');
    if (!licenseKey) return;

    const result = await validateStoredLicense(licenseKey);

    if (isInconclusiveLicenseCheck(result)) {
      // Offline, or the server gave no verdict — keep the cached tier; grace period handled by background check
      return;
    }

    // Apply the result (same logic as backgroundLicenseValidation)
    setSetting('app_tier', result.tier);
    setSetting('last_license_validation', new Date().toISOString());
    if (result.valid) {
      deleteSetting('license_grace_expired');
    }
    if (result.subscriptionStatus) {
      setSetting('subscription_status', result.subscriptionStatus);
    } else {
      deleteSetting('subscription_status');
    }
    if (result.subscriptionExpiresAt) {
      setSetting('subscription_expires_at', result.subscriptionExpiresAt);
    } else {
      deleteSetting('subscription_expires_at');
    }

    // Notify the renderer so the UI reflects the updated tier immediately
    const wins = BrowserWindow.getAllWindows();
    for (const w of wins) {
      w.webContents.send('license:tierChanged', result.tier);
    }
  }

  // Run startup validation after 5 seconds (window up, network ready)
  setTimeout(() => startupLicenseValidation(), 5000);

  // Background re-validation every 6 hours (the 7-day gate still applies for the periodic check)
  const licenseIntervalId = setInterval(() => backgroundLicenseValidation(), 6 * 60 * 60 * 1000);

  // ── Graceful shutdown: close DB + clear intervals ──
  app.on('before-quit', () => {
    clearInterval(licenseIntervalId);
    closeDatabase();
  });

  // ── Tier-Gated Helper ──
  function requireTier(requiredTier: 'basic' | 'pro'): void {
    if (FORCE_PRO) return; // Bypass tier check when workshopping Pro features
    const { effectiveTier } = getEffectiveTier();
    const tierRank = { unlicensed: 0, basic: 1, pro: 2 };
    if (tierRank[effectiveTier] < tierRank[requiredTier]) {
      throw new Error('This feature needs an active PocketChart license. Activate one in Settings to use it.');
    }
  }

  // ── Backup & Export ──
  const dbPath = path.join(getDataPath(), 'pocketchart.db');

  safeHandle('backup:exportManual', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export Database Backup',
      defaultPath: `pocketchart_backup_${new Date().toISOString().slice(0, 10)}.pcbackup`,
      filters: [
        { name: 'PocketChart Backup', extensions: ['pcbackup'] },
        { name: 'SQLite Database (legacy)', extensions: ['db'] },
      ],
    });
    if (canceled || !filePath) return null;

    if (filePath.endsWith('.pcbackup')) {
      await writeBackupArchive(filePath);
    } else {
      // Legacy .db export
      snapshotDatabase(filePath);
    }

    // Stamp the last backup date so the dashboard can show reminders
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('last_backup_date', ?)").run(new Date().toISOString());
    auditLog({ actionType: 'bulk_export_performed', entityType: 'backup', detail: { export_type: 'database', format: filePath.endsWith('.pcbackup') ? 'pcbackup' : 'legacy_db' } });
    return filePath;
  });

  // ── Designated Backup Folder ──

  /** Delete old backup files beyond the retention limit. Only targets files matching our naming pattern. */
  function cleanupOldBackups(folder: string, maxKeep: number): { deletedCount: number } {
    const pattern = /^pocketchart_backup_\d{4}-\d{2}-\d{2}_\d{4}\.pcbackup$/;
    const allFiles = fs.readdirSync(folder)
      .filter((f: string) => pattern.test(f))
      .sort()     // ISO dates sort lexicographically
      .reverse(); // newest first
    const toDelete = allFiles.slice(maxKeep);
    let deletedCount = 0;
    for (const file of toDelete) {
      try {
        fs.unlinkSync(path.join(folder, file));
        deletedCount++;
      } catch (err) {
        console.error(`[Backup Cleanup] Failed to delete ${file}:`, err);
      }
    }
    return { deletedCount };
  }

  safeHandle('backup:pickBackupFolder', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Choose Backup Folder',
      properties: ['openDirectory'],
    });
    if (canceled || !filePaths?.[0]) return null;
    const folderPath = filePaths[0];
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('backup_folder', ?)").run(folderPath);
    const cloud = detectCloudStorage(folderPath);
    return { folderPath, cloud };
  });

  safeHandle('backup:clearBackupFolder', async () => {
    db.prepare("DELETE FROM settings WHERE key = 'backup_folder'").run();
    return true;
  });

  /** The real backup, into the folder chosen in Settings: Back Up Now, and before an update. */
  async function backUpToFolder(method: 'quick_backup' | 'before_update'): Promise<{ filePath: string; deletedCount: number }> {
    // 1. Read designated folder
    const row = db.prepare("SELECT value FROM settings WHERE key = 'backup_folder'").get() as any;
    const backupFolder = row?.value;
    if (!backupFolder) throw new Error('NO_BACKUP_FOLDER');

    // 2. Validate folder
    if (!fs.existsSync(backupFolder)) throw new Error('BACKUP_FOLDER_NOT_FOUND');
    try { fs.accessSync(backupFolder, fs.constants.W_OK); } catch { throw new Error('BACKUP_FOLDER_NOT_WRITABLE'); }

    // 3. Generate timestamped filename
    const now = new Date();
    const datePart = now.toISOString().slice(0, 10);
    const timePart = now.toTimeString().slice(0, 5).replace(':', '');
    const filename = `pocketchart_backup_${datePart}_${timePart}.pcbackup`;
    const filePath = path.join(backupFolder, filename);

    // 4. Create zip archive (same as exportManual)
    await writeBackupArchive(filePath);

    // 5. Stamp last backup date
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('last_backup_date', ?)").run(now.toISOString());

    // 6. Retention cleanup
    const retentionRow = db.prepare("SELECT value FROM settings WHERE key = 'backup_retention_count'").get() as any;
    const maxKeep = parseInt(retentionRow?.value || '10', 10);
    const cleanup = cleanupOldBackups(backupFolder, maxKeep);

    // 7. Audit log
    auditLog({ actionType: 'bulk_export_performed', entityType: 'backup', detail: { export_type: 'database', format: 'pcbackup', method, deleted_count: cleanup.deletedCount } });

    return { filePath, deletedCount: cleanup.deletedCount };
  }

  safeHandle('backup:quickBackup', () => backUpToFolder('quick_backup'));

  safeHandle('backup:getDbPath', () => {
    return dbPath;
  });

  safeHandle('backup:exportClientPdf', (_event, { clientId }: { clientId: number }) => {
    const pdfBuffer = buildClientChartPdf(clientId);
    auditLog({ actionType: 'chart_exported', entityType: 'client', entityId: clientId, clientId, detail: { export_type: 'clinical' } });
    return pdfBuffer.toString('base64');
  });

  safeHandle('backup:exportAllChartsPdf', async () => {
    const clients = db.prepare('SELECT * FROM clients WHERE deleted_at IS NULL ORDER BY last_name, first_name').all() as any[];
    if (clients.length === 0) throw new Error('No clients to export');

    const today = new Date().toISOString().slice(0, 10);
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Choose Export Folder',
      properties: ['openDirectory'],
    });
    if (canceled || !filePaths?.[0]) return null;

    const exportRoot = path.join(filePaths[0], `PocketChart_Export_${today}`);
    fs.mkdirSync(exportRoot, { recursive: true });

    const noteFormatVal = (db.prepare("SELECT value FROM settings WHERE key = 'note_format'").get() as any)?.value || 'SOAP';
    const pdfSections = NOTE_FORMAT_SECTIONS[noteFormatVal as NoteFormat].filter((s: any) => s.label !== '(unused)');
    let totalDocs = 0;

    for (let ci = 0; ci < clients.length; ci++) {
      const client = clients[ci];
      const safeLast = (client.last_name || 'Unknown').replace(/[^a-zA-Z0-9_-]/g, '');
      const safeFirst = (client.first_name || 'Unknown').replace(/[^a-zA-Z0-9_-]/g, '');
      const clientDir = path.join(exportRoot, `${safeLast}_${safeFirst}`);
      fs.mkdirSync(clientDir, { recursive: true });

      // Send progress to renderer
      mainWindow?.webContents.send('export:progress', {
        current: ci + 1,
        total: clients.length,
        clientName: `${client.first_name} ${client.last_name}`,
      });

      // Export evaluations as individual PDFs
      const evals = db.prepare('SELECT * FROM evaluations WHERE client_id = ? AND deleted_at IS NULL ORDER BY eval_date DESC').all(client.id) as any[];
      for (const evalItem of evals) {
        try {
          const pdfBuffer = buildSingleEvalPdf(client, evalItem);
          const dateStr = evalItem.eval_date || 'undated';
          fs.writeFileSync(path.join(clientDir, `Evaluation_${dateStr}.pdf`), pdfBuffer);
          totalDocs++;
        } catch (err) {
          console.error(`Failed to generate eval PDF for client ${client.id}, eval ${evalItem.id}:`, err);
        }
      }

      // Export notes as individual PDFs
      const notes = db.prepare('SELECT * FROM notes WHERE client_id = ? AND deleted_at IS NULL ORDER BY date_of_service DESC').all(client.id) as any[];
      for (const note of notes) {
        try {
          const pdfBuffer = buildSingleNotePdf(client, note, pdfSections);
          const dateStr = note.date_of_service || 'undated';
          let docType = 'SOAP';
          if (note.note_type === 'progress_report') docType = 'Progress_Report';
          else if (note.note_type === 'discharge') docType = 'Discharge_Summary';
          fs.writeFileSync(path.join(clientDir, `${docType}_${dateStr}.pdf`), pdfBuffer);
          totalDocs++;
        } catch (err) {
          console.error(`Failed to generate note PDF for client ${client.id}, note ${note.id}:`, err);
        }
      }

      // If client has no docs, export their chart summary as a single PDF
      if (evals.length === 0 && notes.length === 0) {
        try {
          const pdfBuffer = buildClientChartPdf(client.id);
          fs.writeFileSync(path.join(clientDir, `Client_Summary.pdf`), pdfBuffer);
          totalDocs++;
        } catch (err) {
          console.error(`Failed to generate summary PDF for client ${client.id}:`, err);
        }
      }
    }

    return { path: exportRoot, clientCount: clients.length, documentCount: totalDocs };
  });

  safeHandle('backup:savePdf', async (_event, { base64Pdf, defaultFilename }: { base64Pdf: string; defaultFilename: string }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Save Client Chart PDF',
      defaultPath: defaultFilename,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return null;
    const buffer = Buffer.from(base64Pdf, 'base64');
    fs.writeFileSync(filePath, buffer);
    return filePath;
  });

  safeHandle('backup:exportCsv', async () => {
    const clients = db.prepare('SELECT * FROM clients WHERE deleted_at IS NULL ORDER BY last_name, first_name').all() as any[];

    const headers = ['first_name', 'last_name', 'dob', 'phone', 'email', 'discipline', 'status', 'primary_dx_code', 'primary_dx_description', 'created_at'];
    const escapeCsv = (val: any): string => {
      const str = val == null ? '' : String(val);
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const rows = [headers.join(',')];
    for (const client of clients) {
      rows.push(headers.map((h) => escapeCsv(client[h])).join(','));
    }
    const csvContent = rows.join('\n');

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export All Clients (CSV)',
      defaultPath: `pocketchart_clients_${new Date().toISOString().slice(0, 10)}.csv`,
      filters: [{ name: 'CSV File', extensions: ['csv'] }],
    });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, csvContent, 'utf-8');
    return filePath;
  });

  // ── Superbill ──

  function buildSuperbillPdf(client: any, notesData: any[], practice: any, paymentTotal: number = 0): { base64Pdf: string; filename: string } {
    const doc = new jsPDF({ unit: 'pt', format: 'letter' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginLeft = 40;
    const marginRight = 40;
    const maxWidth = pageWidth - marginLeft - marginRight;
    let y = 40;

    const checkPageBreak = (needed: number) => {
      if (y + needed > pageHeight - 60) {
        doc.addPage();
        y = 40;
      }
    };

    // ── Header: Practice Info with Logo ──
    let textStartX = marginLeft;
    const logoData = getLogoBase64();
    if (logoData) {
      try {
        const logoFormat = logoData.includes('image/png') ? 'PNG' : 'JPEG';
        doc.addImage(logoData, logoFormat, marginLeft, y - 6, 48, 48);
        textStartX = marginLeft + 56;
      } catch { /* skip logo */ }
    }

    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(PDF_COLORS.heading[0], PDF_COLORS.heading[1], PDF_COLORS.heading[2]);
    doc.text(practice?.name || 'Practice Name', textStartX, y);
    y += 14;
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(PDF_COLORS.label[0], PDF_COLORS.label[1], PDF_COLORS.label[2]);
    if (practice?.address) {
      const addrLine = [practice.address, practice.city, practice.state, practice.zip].filter(Boolean).join(', ');
      doc.text(addrLine, textStartX, y);
      y += 11;
    }
    if (practice?.phone) {
      doc.text(`Phone: ${practice.phone}`, textStartX, y);
      y += 11;
    }

    const npiTaxParts: string[] = [];
    if (practice?.npi) npiTaxParts.push(`NPI: ${practice.npi}`);
    if (practice?.tax_id) npiTaxParts.push(`Tax ID: ${practice.tax_id}`);
    if (npiTaxParts.length > 0) {
      doc.text(npiTaxParts.join('  |  '), textStartX, y);
      y += 11;
    }

    // Make sure y is past the logo
    if (logoData) y = Math.max(y, 90);
    y += 4;
    doc.setLineWidth(1.5);
    doc.setDrawColor(PDF_COLORS.accent[0], PDF_COLORS.accent[1], PDF_COLORS.accent[2]);
    doc.line(marginLeft, y, pageWidth - marginRight, y);
    doc.setDrawColor(0, 0, 0);
    doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);
    y += 16;
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('SUPERBILL / STATEMENT OF SERVICES', marginLeft, y);
    y += 20;

    // ── Client Info Section ──
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Patient Information', marginLeft, y);
    y += 14;

    doc.setFontSize(9);
    const clientInfoLeft = marginLeft;
    const clientInfoRight = pageWidth / 2 + 20;

    doc.setFont('helvetica', 'bold');
    doc.text('Name: ', clientInfoLeft, y);
    doc.setFont('helvetica', 'normal');
    doc.text(`${client.first_name} ${client.last_name}`, clientInfoLeft + doc.getTextWidth('Name: '), y);

    if (client.dob) {
      doc.setFont('helvetica', 'bold');
      doc.text('DOB: ', clientInfoRight, y);
      doc.setFont('helvetica', 'normal');
      doc.text(client.dob, clientInfoRight + doc.getTextWidth('DOB: '), y);
    }
    y += 13;

    if (client.address) {
      doc.setFont('helvetica', 'bold');
      doc.text('Address: ', clientInfoLeft, y);
      doc.setFont('helvetica', 'normal');
      doc.text(client.address, clientInfoLeft + doc.getTextWidth('Address: '), y);
      y += 13;
    }

    y += 6;

    // ── Insurance Info Section (skip entirely if no insurance data) ──
    if (client.insurance_payer || client.insurance_member_id) {
      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.text('Insurance Information', marginLeft, y);
      y += 14;
      doc.setFontSize(9);

      if (client.insurance_payer) {
        doc.setFont('helvetica', 'bold');
        doc.text('Payer: ', clientInfoLeft, y);
        doc.setFont('helvetica', 'normal');
        doc.text(client.insurance_payer, clientInfoLeft + doc.getTextWidth('Payer: '), y);
        y += 13;
      }

      if (client.insurance_member_id) {
        doc.setFont('helvetica', 'bold');
        doc.text('Member ID: ', clientInfoLeft, y);
        doc.setFont('helvetica', 'normal');
        doc.text(client.insurance_member_id, clientInfoLeft + doc.getTextWidth('Member ID: '), y);
        y += 13;
      }
    }

    if (client.insurance_group) {
      doc.setFont('helvetica', 'bold');
      doc.text('Group #: ', clientInfoRight, y);
      doc.setFont('helvetica', 'normal');
      doc.text(client.insurance_group, clientInfoRight + doc.getTextWidth('Group #: '), y);
    }
    y += 18;

    doc.setLineWidth(0.5);
    doc.line(marginLeft, y, pageWidth - marginRight, y);
    y += 14;

    // ── Diagnosis Codes ──
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Diagnosis Codes', marginLeft, y);
    y += 14;
    doc.setFontSize(9);

    let dxIndex = 1;
    if (client.primary_dx_code) {
      doc.setFont('helvetica', 'bold');
      doc.text(`Dx ${dxIndex}: `, marginLeft, y);
      doc.setFont('helvetica', 'normal');
      const dxText = `${client.primary_dx_code}${client.primary_dx_description ? ' - ' + client.primary_dx_description : ''}`;
      doc.text(dxText, marginLeft + doc.getTextWidth(`Dx ${dxIndex}: `), y);
      y += 13;
      dxIndex++;
    }

    for (const sdx of readSecondaryDx(client.secondary_dx)) {
      checkPageBreak(14);
      doc.setFont('helvetica', 'bold');
      doc.text(`Dx ${dxIndex}: `, marginLeft, y);
      doc.setFont('helvetica', 'normal');
      doc.text([sdx.code, sdx.description].filter(Boolean).join(' - '), marginLeft + doc.getTextWidth(`Dx ${dxIndex}: `), y);
      y += 13;
      dxIndex++;
    }

    y += 8;

    // ── Services Table ──
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Services Rendered', marginLeft, y);
    y += 16;

    const colRight = pageWidth - marginRight; // right edge for right-aligned Charge column
    const colDate = marginLeft;
    const colCpt = marginLeft + 105;
    const colUnits = marginLeft + 200;
    const colDx = marginLeft + 250;
    const colTimeIn = marginLeft + 355;
    const money = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n || 0);

    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.setFillColor(240, 240, 240);
    doc.rect(marginLeft, y - 10, maxWidth, 14, 'F');
    doc.text('Date of Service', colDate, y);
    doc.text('CPT Code', colCpt, y);
    doc.text('Units', colUnits, y);
    doc.text('Diagnosis Ptr', colDx, y);
    doc.text('Time', colTimeIn, y);
    doc.text('Charge', colRight, y, { align: 'right' });
    y += 16;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);

    const sortedNotes = [...notesData].sort(
      (a, b) => new Date(a.date_of_service).getTime() - new Date(b.date_of_service).getTime()
    );

    for (let i = 0; i < sortedNotes.length; i++) {
      const note = sortedNotes[i];
      checkPageBreak(18);

      if (i % 2 === 0) {
        doc.setFillColor(250, 250, 250);
        doc.rect(marginLeft, y - 10, maxWidth, 14, 'F');
      }

      doc.text(note.date_of_service || '--', colDate, y);
      doc.text(note.cpt_code || client.default_cpt_code || '--', colCpt, y);
      doc.text(String(note.units || '1'), colUnits, y);

      const dxPointer = client.primary_dx_code ? '1' : '--';
      doc.text(dxPointer, colDx, y);

      const timeStr = (note.time_in && note.time_out) ? `${note.time_in}-${note.time_out}` : '--';
      doc.text(timeStr, colTimeIn, y);

      const charge = (note.charge_amount != null && note.charge_amount !== 0)
        ? note.charge_amount
        : (client.charge_amount || 0);
      doc.text(money(charge), colRight, y, { align: 'right' });

      y += 16;
    }

    const totalCharged = sortedNotes.reduce((sum: number, n: any) =>
      sum + ((n.charge_amount != null && n.charge_amount !== 0) ? n.charge_amount : (client.charge_amount || 0)), 0);
    const balance = totalCharged - (paymentTotal || 0);

    y += 4;
    doc.setLineWidth(0.5);
    doc.line(marginLeft, y, pageWidth - marginRight, y);
    y += 14;
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.text(`Total Sessions: ${sortedNotes.length}`, marginLeft, y);

    const totalUnits = sortedNotes.reduce((sum: number, n: any) => sum + (n.units || 1), 0);
    doc.text(`Total Units: ${totalUnits}`, colCpt, y);
    doc.text(`Total Charged: ${money(totalCharged)}`, colRight, y, { align: 'right' });
    y += 14;
    // Payments received + balance (payments passed in from the caller for the same period)
    doc.setFont('helvetica', 'normal');
    doc.text(`Total Paid: ${money(paymentTotal || 0)}`, colRight, y, { align: 'right' });
    y += 13;
    doc.setFont('helvetica', 'bold');
    doc.text(`Balance: ${money(balance)}`, colRight, y, { align: 'right' });
    y += 24;

    // ── Referring Physician ──
    checkPageBreak(50);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Referring Physician', marginLeft, y);
    y += 14;
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');

    if (client.referring_physician) {
      doc.text(`Name: ${client.referring_physician}`, marginLeft, y);
      y += 13;
    }
    if (client.referring_npi) {
      doc.text(`NPI: ${client.referring_npi}`, marginLeft, y);
      y += 13;
    }
    y += 14;

    // ── Provider Signature ──
    checkPageBreak(70);
    doc.setLineWidth(0.5);
    doc.line(marginLeft, y, pageWidth - marginRight, y);
    y += 20;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Provider Attestation', marginLeft, y);
    y += 16;

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text('I certify that the services listed above were medically necessary and were personally rendered', marginLeft, y);
    y += 12;
    doc.text('by me or under my direct supervision.', marginLeft, y);
    y += 30;

    doc.setLineWidth(0.5);
    doc.line(marginLeft, y, marginLeft + 250, y);
    y += 14;
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');

    const providerLine = practice?.name || 'Provider Name';
    const credentialParts: string[] = [];
    if (practice?.discipline) credentialParts.push(practice.discipline);
    if (practice?.license_number && practice?.license_state) {
      credentialParts.push(`Lic# ${practice.license_number} (${practice.license_state})`);
    }
    const fullProviderLine = credentialParts.length > 0
      ? `${providerLine}, ${credentialParts.join(', ')}`
      : providerLine;
    doc.text(fullProviderLine, marginLeft, y);
    y += 13;
    if (practice?.npi) {
      doc.text(`NPI: ${practice.npi}`, marginLeft, y);
      y += 13;
    }

    y += 10;
    doc.setLineWidth(0.5);
    doc.line(marginLeft, y, marginLeft + 150, y);
    y += 14;
    doc.text('Date', marginLeft, y);

    // Add confidentiality footer to all pages
    const sbTotalPages = doc.getNumberOfPages();
    for (let i = 1; i <= sbTotalPages; i++) {
      doc.setPage(i);
      doc.setFontSize(7);
      doc.setTextColor(128, 128, 128);
      doc.text(
        'This document contains confidential health information. Unauthorized disclosure is prohibited.',
        pageWidth / 2,
        pageHeight - 20,
        { align: 'center' }
      );
      if (sbTotalPages > 1) {
        doc.text(`Page ${i} of ${sbTotalPages}`, pageWidth / 2, pageHeight - 12, { align: 'center' });
      }
      doc.setTextColor(0, 0, 0);
    }

    const dateStr = new Date().toISOString().slice(0, 10);
    const filename = `Superbill_${client.last_name}_${client.first_name}_${dateStr}.pdf`;

    const pdfOutput = doc.output('arraybuffer');
    const base64Pdf = Buffer.from(pdfOutput).toString('base64');

    return { base64Pdf, filename };
  }

  // ── Client Account Statement ──
  // Account-level: lists charges (sessions) and payments over a period with a running balance.
  function buildStatementPdf(
    client: any, practice: any,
    charges: Array<{ date: string; cpt: string; amount: number }>,
    payments: Array<{ date: string; method: string; reference: string; amount: number }>,
    startDate: string, endDate: string,
  ): { base64Pdf: string; filename: string } {
    const doc = new jsPDF({ unit: 'pt', format: 'letter' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginLeft = 40;
    const marginRight = 40;
    const maxWidth = pageWidth - marginLeft - marginRight;
    const colRight = pageWidth - marginRight;
    const money = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n || 0);
    let y = 40;
    const checkPageBreak = (needed: number) => { if (y + needed > pageHeight - 50) { doc.addPage(); y = 40; } };

    // Header: practice + logo
    let textStartX = marginLeft;
    const logoData = getLogoBase64();
    if (logoData) {
      try {
        doc.addImage(logoData, logoData.includes('image/png') ? 'PNG' : 'JPEG', marginLeft, y - 6, 48, 48);
        textStartX = marginLeft + 56;
      } catch { /* skip logo */ }
    }
    doc.setFontSize(14); doc.setFont('helvetica', 'bold');
    doc.setTextColor(PDF_COLORS.heading[0], PDF_COLORS.heading[1], PDF_COLORS.heading[2]);
    doc.text(practice?.name || 'Practice Name', textStartX, y); y += 14;
    doc.setFontSize(8.5); doc.setFont('helvetica', 'normal');
    doc.setTextColor(PDF_COLORS.label[0], PDF_COLORS.label[1], PDF_COLORS.label[2]);
    if (practice?.address) { doc.text([practice.address, practice.city, practice.state, practice.zip].filter(Boolean).join(', '), textStartX, y); y += 11; }
    if (practice?.phone) { doc.text(`Phone: ${practice.phone}`, textStartX, y); y += 11; }
    const idParts: string[] = [];
    if (practice?.npi) idParts.push(`NPI: ${practice.npi}`);
    if (practice?.tax_id) idParts.push(`Tax ID: ${practice.tax_id}`);
    if (idParts.length) { doc.text(idParts.join('  |  '), textStartX, y); y += 11; }
    if (logoData) y = Math.max(y, 90);
    y += 4;
    doc.setLineWidth(1.5);
    doc.setDrawColor(PDF_COLORS.accent[0], PDF_COLORS.accent[1], PDF_COLORS.accent[2]);
    doc.line(marginLeft, y, pageWidth - marginRight, y);
    doc.setDrawColor(0, 0, 0);
    doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);
    y += 16;

    doc.setFontSize(14); doc.setFont('helvetica', 'bold');
    doc.text('STATEMENT OF ACCOUNT', marginLeft, y); y += 16;
    doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    doc.text(`Statement Period: ${startDate} to ${endDate}`, marginLeft, y); y += 12;
    doc.setFont('helvetica', 'bold');
    doc.text(`Patient: ${client.first_name} ${client.last_name}`, marginLeft, y);
    if (client.dob) doc.text(`DOB: ${client.dob}`, pageWidth / 2 + 20, y);
    y += 22;

    // Charges
    const charged = charges.reduce((s, c) => s + (c.amount || 0), 0);
    doc.setFontSize(10); doc.setFont('helvetica', 'bold');
    doc.text('Charges', marginLeft, y); y += 14;
    doc.setFontSize(8); doc.setFillColor(240, 240, 240);
    doc.rect(marginLeft, y - 10, maxWidth, 14, 'F');
    doc.text('Date', marginLeft, y); doc.text('CPT', marginLeft + 120, y); doc.text('Amount', colRight, y, { align: 'right' });
    y += 15;
    doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    if (charges.length === 0) { doc.text('No charges in this period.', marginLeft, y); y += 14; }
    charges.forEach((c, i) => {
      checkPageBreak(16);
      if (i % 2 === 0) { doc.setFillColor(250, 250, 250); doc.rect(marginLeft, y - 10, maxWidth, 14, 'F'); }
      doc.text(c.date || '--', marginLeft, y);
      doc.text(c.cpt || '--', marginLeft + 120, y);
      doc.text(money(c.amount), colRight, y, { align: 'right' });
      y += 15;
    });
    y += 2; doc.setFont('helvetica', 'bold');
    doc.text(`Total Charges: ${money(charged)}`, colRight, y, { align: 'right' }); y += 22;

    // Payments
    const paid = payments.reduce((s, p) => s + (p.amount || 0), 0);
    checkPageBreak(60);
    doc.setFontSize(10); doc.setFont('helvetica', 'bold');
    doc.text('Payments', marginLeft, y); y += 14;
    doc.setFontSize(8); doc.setFillColor(240, 240, 240);
    doc.rect(marginLeft, y - 10, maxWidth, 14, 'F');
    doc.text('Date', marginLeft, y); doc.text('Method', marginLeft + 120, y); doc.text('Reference', marginLeft + 250, y); doc.text('Amount', colRight, y, { align: 'right' });
    y += 15;
    doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    if (payments.length === 0) { doc.text('No payments in this period.', marginLeft, y); y += 14; }
    payments.forEach((p, i) => {
      checkPageBreak(16);
      if (i % 2 === 0) { doc.setFillColor(250, 250, 250); doc.rect(marginLeft, y - 10, maxWidth, 14, 'F'); }
      doc.text(p.date || '--', marginLeft, y);
      doc.text(p.method || '--', marginLeft + 120, y);
      doc.text((p.reference || '--').slice(0, 24), marginLeft + 250, y);
      doc.text(money(p.amount), colRight, y, { align: 'right' });
      y += 15;
    });
    y += 2; doc.setFont('helvetica', 'bold');
    doc.text(`Total Payments: ${money(paid)}`, colRight, y, { align: 'right' }); y += 20;

    // Balance summary
    checkPageBreak(40);
    doc.setLineWidth(0.5);
    doc.line(marginLeft, y, pageWidth - marginRight, y); y += 16;
    doc.setFontSize(11); doc.setFont('helvetica', 'bold');
    doc.text('Balance Due', marginLeft, y);
    doc.text(money(charged - paid), colRight, y, { align: 'right' });

    const dateStr = new Date().toISOString().slice(0, 10);
    const filename = `Statement_${client.last_name}_${client.first_name}_${dateStr}.pdf`;
    const pdfOutput = doc.output('arraybuffer');
    return { base64Pdf: Buffer.from(pdfOutput).toString('base64'), filename };
  }

  // Gather a client's charges (sessions w/ charge_amount) + payments for a statement.
  const gatherStatementData = (clientId: number, startDate: string, endDate: string) => {
    const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(clientId) as any;
    const noteRows = db.prepare(
      `SELECT date_of_service, cpt_code, charge_amount FROM notes
       WHERE client_id = ? AND date_of_service >= ? AND date_of_service <= ? AND deleted_at IS NULL
       ORDER BY date_of_service`
    ).all(clientId, startDate, endDate) as any[];
    const charges = noteRows.map((n) => ({
      date: n.date_of_service,
      cpt: n.cpt_code || (client?.default_cpt_code || ''),
      amount: (n.charge_amount != null && n.charge_amount !== 0) ? n.charge_amount : (client?.charge_amount || 0),
    }));
    const payRows = db.prepare(
      `SELECT payment_date, amount, payment_method, reference_number FROM payments
       WHERE client_id = ? AND deleted_at IS NULL AND payment_date >= ? AND payment_date <= ?
       ORDER BY payment_date`
    ).all(clientId, startDate, endDate) as any[];
    const payments = payRows.map((p) => ({
      date: p.payment_date, method: p.payment_method || '', reference: p.reference_number || '', amount: p.amount || 0,
    }));
    return { client, charges, payments };
  };

  safeHandle('statement:generate', (_event, data: { clientId: number; startDate: string; endDate: string }) => {
    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() || {};
    const { client, charges, payments } = gatherStatementData(data.clientId, data.startDate, data.endDate);
    if (!client) throw new Error('Client not found');
    return buildStatementPdf(client, practice, charges, payments, data.startDate, data.endDate);
  });

  safeHandle('statement:save', async (_event, data: { base64Pdf: string; filename: string }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Save Statement PDF',
      defaultPath: data.filename,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return false;
    fs.writeFileSync(filePath, Buffer.from(data.base64Pdf, 'base64'));
    return true;
  });

  // Sum a client's payments within a date range (for superbill/statement Paid + Balance).
  const sumClientPayments = (clientId: number, start: string, end: string): number => {
    if (!start || !end) return 0;
    const rows = db.prepare(
      'SELECT amount FROM payments WHERE client_id = ? AND deleted_at IS NULL AND payment_date >= ? AND payment_date <= ?'
    ).all(clientId, start, end) as any[];
    return rows.reduce((s, r) => s + (r.amount || 0), 0);
  };

  safeHandle('superbill:generate', (_event, data: { clientId: number; noteIds: number[]; practiceInfo?: any }) => {
    const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(data.clientId) as any;
    if (!client) throw new Error('Client not found');

    const practice = data.practiceInfo || db.prepare('SELECT * FROM practice WHERE id = 1').get() || {};

    if (!data.noteIds || data.noteIds.length === 0) {
      throw new Error('No note IDs provided');
    }
    const placeholders = data.noteIds.map(() => '?').join(',');
    const notesData = db.prepare(
      `SELECT * FROM notes WHERE id IN (${placeholders}) AND client_id = ? AND deleted_at IS NULL ORDER BY date_of_service`
    ).all(...data.noteIds, data.clientId) as any[];

    const dates = notesData.map((n) => n.date_of_service).filter(Boolean).sort();
    const paymentTotal = dates.length ? sumClientPayments(data.clientId, dates[0], dates[dates.length - 1]) : 0;
    return buildSuperbillPdf(client, notesData, practice, paymentTotal);
  });

  safeHandle('superbill:save', async (_event, data: { base64Pdf: string; filename: string }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Save Superbill PDF',
      defaultPath: data.filename,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return false;
    const buffer = Buffer.from(data.base64Pdf, 'base64');
    fs.writeFileSync(filePath, buffer);
    return true;
  });

  safeHandle('superbill:generateBulk', (_event, data: { clientId: number; startDate: string; endDate: string }) => {
    const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(data.clientId) as any;
    if (!client) throw new Error('Client not found');

    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() || {};

    const notesData = db.prepare(
      `SELECT * FROM notes WHERE client_id = ? AND date_of_service >= ? AND date_of_service <= ? AND deleted_at IS NULL ORDER BY date_of_service`
    ).all(data.clientId, data.startDate, data.endDate) as any[];

    if (notesData.length === 0) {
      throw new Error('No notes found in the specified date range');
    }

    const paymentTotal = sumClientPayments(data.clientId, data.startDate, data.endDate);
    return buildSuperbillPdf(client, notesData, practice, paymentTotal);
  });

  // ── CMS-1500 Claim Form ──

  // Helper to read CMS-1500 print options from settings
  function getCMS1500Options(): CMS1500Options {
    const printMode = (db.prepare("SELECT value FROM settings WHERE key = 'cms1500_print_mode'")
      .get() as any)?.value || 'full';
    const offsetX = parseFloat(
      (db.prepare("SELECT value FROM settings WHERE key = 'cms1500_offset_x'")
        .get() as any)?.value || '0'
    );
    const offsetY = parseFloat(
      (db.prepare("SELECT value FROM settings WHERE key = 'cms1500_offset_y'")
        .get() as any)?.value || '0'
    );
    return {
      printMode: printMode as CMS1500PrintMode,
      offsetX,
      offsetY,
    };
  }

  // What the claim form needs besides the client and the visits: the fee schedule (to split a
  // visit's charge between its codes) and the clinician's name for item 31.
  function getClaimExtras() {
    const fees = db.prepare('SELECT cpt_code, amount, effective_date FROM fee_schedule WHERE deleted_at IS NULL').all() as any[];
    const setting = (key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as any)?.value || '';
    return {
      fees,
      signer: { name: setting('signature_name'), credentials: setting('signature_credentials') },
      groupNpi: setting('group_npi'),
    };
  }

  safeHandle('cms1500:generate', (_event, data: { clientId: number; noteIds: number[]; printMode?: 'full' | 'data-only' }) => {
    const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(data.clientId) as any;
    if (!client) throw new Error('Client not found');

    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() || {};

    if (!data.noteIds || data.noteIds.length === 0) {
      throw new Error('No note IDs provided');
    }
    const placeholders = data.noteIds.map(() => '?').join(',');
    const notesData = db.prepare(
      `SELECT * FROM notes WHERE id IN (${placeholders}) AND client_id = ? AND deleted_at IS NULL AND ${NOT_PRIVATE_PAY} ORDER BY date_of_service`
    ).all(...data.noteIds, data.clientId) as any[];
    if (notesData.length === 0) {
      throw new Error('These visits are marked private pay, so there is nothing to put on an insurance claim form.');
    }

    const cms1500Data = assembleCMS1500Data({ client, practice, notes: notesData, ...getClaimExtras() });
    const options = getCMS1500Options();
    if (data.printMode) options.printMode = data.printMode;
    const base64Pdf = generateCMS1500(cms1500Data, options);

    const dateStr = new Date().toISOString().slice(0, 10);
    const filename = `CMS1500_${client.last_name}_${client.first_name}_${dateStr}.pdf`;

    return { base64Pdf, filename };
  });

  safeHandle('cms1500:save', async (_event, data: { base64Pdf: string; filename: string }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Save CMS-1500 PDF',
      defaultPath: data.filename,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return null;
    const buffer = Buffer.from(data.base64Pdf, 'base64');
    fs.writeFileSync(filePath, buffer);
    return filePath;
  });

  safeHandle('cms1500:openPreview', async (_event, data: { base64Pdf: string; filename: string }) => {
    const tempDir = path.join(os.tmpdir(), 'pocketchart-preview');
    if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });
    // Sanitize filename — remove characters illegal in Windows paths
    const safeFilename = data.filename.replace(/[<>:"/\\|?*]/g, '_');
    const tempPath = path.join(tempDir, safeFilename);
    fs.writeFileSync(tempPath, Buffer.from(data.base64Pdf, 'base64'));
    await shell.openPath(tempPath);
    return tempPath;
  });

  safeHandle('cms1500:getUnbilledClients', () => {
    // Clients with at least one signed note that belongs on an insurance claim and is not on one
    // yet. Private-pay and non-billing notes are never offered here.
    const clients = db.prepare(`
      SELECT DISTINCT c.* FROM clients c
      INNER JOIN notes n ON n.client_id = c.id
      WHERE c.deleted_at IS NULL
        AND n.deleted_at IS NULL
        AND ${SQL_NOTE_SIGNED}
        AND NOT ${SQL_NOTE_ON_CLAIM_FORM}
        AND ${SQL_NOTE_IS_CLAIMABLE}
        AND (n.payer_type = 'insurance' OR TRIM(COALESCE(c.insurance_payer, '')) != '')
        AND NOT ${SQL_NOTE_ON_LIVE_CLAIM}
      ORDER BY c.last_name, c.first_name
    `).all() as any[];

    return clients.map((client: any) => {
      const unbilledNotes = db.prepare(`
        SELECT n.id, n.date_of_service, n.cpt_code, n.cpt_codes, n.cpt_modifiers, n.units, n.charge_amount, n.signed_at, n.time_in
        FROM notes n
        WHERE n.client_id = ? AND n.deleted_at IS NULL
          AND ${SQL_NOTE_SIGNED}
          AND NOT ${SQL_NOTE_ON_CLAIM_FORM}
          AND ${SQL_NOTE_IS_CLAIMABLE}
          AND NOT ${SQL_NOTE_ON_LIVE_CLAIM}
        ORDER BY n.date_of_service, n.time_in
      `).all(client.id) as any[];

      // Shown for reference only ("1 private-pay visit is not offered here"): the private-pay
      // visits that share a day with a note on this list, so a split day reads as a whole.
      const privatePayNotes = db.prepare(`
        SELECT n.id, n.date_of_service, n.cpt_code, n.cpt_codes, n.charge_amount, n.signed_at, n.time_in,
               n.abn_on_file, n.abn_date
        FROM notes n
        WHERE n.client_id = ? AND n.deleted_at IS NULL
          AND ${SQL_NOTE_SIGNED}
          AND n.payer_type = 'private'
          AND n.date_of_service IN (
            SELECT n2.date_of_service FROM notes n2
            WHERE n2.client_id = n.client_id AND n2.deleted_at IS NULL AND COALESCE(n2.signed_at, '') != ''
              AND n2.cms1500_generated_at IS NULL
              AND COALESCE(n2.payer_type, 'insurance') != 'private'
              AND COALESCE(n2.note_type, 'soap') != 'non_billing'
          )
        ORDER BY n.date_of_service, n.time_in
      `).all(client.id) as any[];

      return {
        id: client.id,
        first_name: client.first_name,
        last_name: client.last_name,
        insurance_payer: client.insurance_payer || '',
        insurance_member_id: client.insurance_member_id || '',
        primary_dx_code: client.primary_dx_code || '',
        unbilledNoteCount: unbilledNotes.length,
        unbilledNotes,
        privatePayNotes,
        // Pass full client for renderer-side readiness computation
        _fullClient: client,
      };
    });
  });

  safeHandle('cms1500:generateBulk', (_event, data: {
    entries: Array<{ clientId: number; noteIds: number[] }>;
    outputMode: 'combined' | 'separate';
    printMode?: 'full' | 'data-only';
  }) => {
    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() || {};
    const options = getCMS1500Options();
    if (data.printMode) options.printMode = data.printMode;
    const results: Array<{ base64Pdf: string; filename: string; clientId: number }> = [];
    const allNoteIds: number[] = [];
    const dateStr = new Date().toISOString().slice(0, 10);

    if (data.outputMode === 'combined') {
      // Create a single jsPDF document with all clients' CMS-1500 forms
      const { jsPDF } = require('jspdf');
      const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
      let firstClient = true;

      for (const entry of data.entries) {
        const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(entry.clientId) as any;
        if (!client || !entry.noteIds.length) continue;

        const placeholders = entry.noteIds.map(() => '?').join(',');
        const notesData = db.prepare(
          `SELECT * FROM notes n WHERE id IN (${placeholders}) AND client_id = ? AND deleted_at IS NULL AND ${SQL_NOTE_SIGNED} AND ${NOT_PRIVATE_PAY} ORDER BY date_of_service`
        ).all(...entry.noteIds, entry.clientId) as any[];
        if (!notesData.length) continue;

        const cms1500Data = assembleCMS1500Data({ client, practice, notes: notesData, ...getClaimExtras() });

        if (!firstClient) doc.addPage();
        firstClient = false;

        renderCMS1500Pages(doc, cms1500Data, options);
        allNoteIds.push(...notesData.map((n: any) => n.id));
      }

      if (!firstClient) {
        const base64Pdf = doc.output('datauristring').split(',')[1];
        results.push({ base64Pdf, filename: `CMS1500_Batch_${dateStr}.pdf`, clientId: 0 });
      }
    } else {
      // Generate separate PDFs per client
      for (const entry of data.entries) {
        const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(entry.clientId) as any;
        if (!client || !entry.noteIds.length) continue;

        const placeholders = entry.noteIds.map(() => '?').join(',');
        const notesData = db.prepare(
          `SELECT * FROM notes n WHERE id IN (${placeholders}) AND client_id = ? AND deleted_at IS NULL AND ${SQL_NOTE_SIGNED} AND ${NOT_PRIVATE_PAY} ORDER BY date_of_service`
        ).all(...entry.noteIds, entry.clientId) as any[];
        if (!notesData.length) continue;

        const cms1500Data = assembleCMS1500Data({ client, practice, notes: notesData, ...getClaimExtras() });
        const base64Pdf = generateCMS1500(cms1500Data, options);

        results.push({
          base64Pdf,
          filename: `CMS1500_${client.last_name}_${client.first_name}_${dateStr}.pdf`,
          clientId: entry.clientId,
        });
        allNoteIds.push(...notesData.map((n: any) => n.id));
      }
    }

    return { pdfs: results, notesMarked: allNoteIds };
  });

  safeHandle('cms1500:markBilled', (_event, noteIds: number[]) => {
    if (!noteIds.length) return;
    const now = new Date().toISOString();
    const placeholders = noteIds.map(() => '?').join(',');
    db.prepare(`UPDATE notes SET cms1500_generated_at = ? WHERE id IN (${placeholders}) AND ${NOT_PRIVATE_PAY}`).run(now, ...noteIds);
  });

  safeHandle('cms1500:clearBilled', (_event, noteIds: number[]) => {
    if (!noteIds.length) return;
    const placeholders = noteIds.map(() => '?').join(',');
    db.prepare(`UPDATE notes SET cms1500_generated_at = NULL WHERE id IN (${placeholders})`).run(...noteIds);
  });

  safeHandle('cms1500:saveBulk', async (_event, data: { pdfs: Array<{ base64Pdf: string; filename: string }> }) => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Choose Folder for CMS-1500 PDFs',
      properties: ['openDirectory'],
    });
    if (canceled || !filePaths?.[0]) return null;

    const folder = filePaths[0];
    for (const pdf of data.pdfs) {
      const buffer = Buffer.from(pdf.base64Pdf, 'base64');
      fs.writeFileSync(path.join(folder, pdf.filename), buffer);
    }
    return folder;
  });

  safeHandle('cms1500:generateAlignmentTest', () => {
    const options = getCMS1500Options();
    const base64Pdf = generateAlignmentTestPage(options);
    return {
      base64Pdf,
      filename: 'CMS1500_Alignment_Test.pdf',
    };
  });

  // ── Storage Location ──
  safeHandle('storage:getDataPath', () => {
    return getDataPath();
  });

  safeHandle('storage:setDataPath', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Choose Data Storage Location',
      properties: ['openDirectory'],
    });
    if (canceled || filePaths.length === 0) return null;

    const newDir = filePaths[0];
    const cloud = detectCloudStorage(newDir);
    const currentDir = getDataPath();
    const currentDbPath = path.join(currentDir, 'pocketchart.db');

    if (fs.existsSync(currentDbPath)) {
      const newDbPath = path.join(newDir, 'pocketchart.db');
      snapshotDatabase(newDbPath);
    }

    const logoFiles = fs.readdirSync(currentDir).filter(f => f.startsWith('practice_logo.'));
    for (const logoFile of logoFiles) {
      fs.copyFileSync(path.join(currentDir, logoFile), path.join(newDir, logoFile));
    }

    const docsDir = path.join(currentDir, 'documents');
    if (fs.existsSync(docsDir)) {
      copyDirSync(docsDir, path.join(newDir, 'documents'));
    }

    setDataPath(newDir);
    return { newPath: newDir, cloud };
  });

  // Cloud detection for any path (read-only check)
  safeHandle('storage:detectCloud', (_event: any, folderPath: string) => {
    return detectCloudStorage(folderPath);
  });

  safeHandle('storage:getDefaultPath', () => {
    return getDefaultDataPath();
  });

  safeHandle('storage:resetDataPath', () => {
    resetDataPath();
    return getDefaultDataPath();
  });

  // ── Practice Logo ──
  safeHandle('logo:upload', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Select Practice Logo',
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
      properties: ['openFile'],
    });
    if (canceled || filePaths.length === 0) return null;

    const selectedFile = filePaths[0];
    const ext = path.extname(selectedFile).toLowerCase();
    const dataDir = getDataPath();
    const destFilename = `practice_logo${ext}`;
    const destPath = path.join(dataDir, destFilename);

    const existingLogos = fs.readdirSync(dataDir).filter(f => f.startsWith('practice_logo.'));
    for (const old of existingLogos) {
      fs.unlinkSync(path.join(dataDir, old));
    }

    fs.copyFileSync(selectedFile, destPath);
    return destPath;
  });

  safeHandle('logo:get', () => {
    const dataDir = getDataPath();
    const files = fs.readdirSync(dataDir).filter(f => f.startsWith('practice_logo.'));
    if (files.length === 0) return null;
    return path.join(dataDir, files[0]);
  });

  safeHandle('logo:getBase64', () => {
    const dataDir = getDataPath();
    const files = fs.readdirSync(dataDir).filter(f => f.startsWith('practice_logo.'));
    if (files.length === 0) return null;

    const filePath = path.join(dataDir, files[0]);
    const ext = path.extname(files[0]).toLowerCase().replace('.', '');
    const mimeType = ext === 'png' ? 'image/png' : 'image/jpeg';
    const fileBuffer = fs.readFileSync(filePath);
    return `data:${mimeType};base64,${fileBuffer.toString('base64')}`;
  });

  safeHandle('logo:remove', () => {
    const dataDir = getDataPath();
    const files = fs.readdirSync(dataDir).filter(f => f.startsWith('practice_logo.'));
    for (const f of files) {
      fs.unlinkSync(path.join(dataDir, f));
    }
    return true;
  });

  // ── Client Documents ──
  safeHandle('documents:upload', async (_event, data: {
    clientId: number;
    category?: string;
    certification_period_start?: string;
    certification_period_end?: string;
    received_date?: string;
    sent_date?: string;
    physician_name?: string;
  }) => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Upload Document',
      filters: [
        { name: 'Documents', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'doc', 'docx', 'txt'] },
      ],
      properties: ['openFile'],
    });
    if (canceled || filePaths.length === 0) return null;

    const selectedFile = filePaths[0];
    const originalName = path.basename(selectedFile);
    const ext = path.extname(selectedFile);
    const fileStats = fs.statSync(selectedFile);
    const fileType = ext.toLowerCase().replace('.', '');
    const uuidName = `${uuidv4()}${ext}`;

    const dataDir = getDataPath();
    const clientDocsDir = path.join(dataDir, 'documents', String(data.clientId));
    fs.mkdirSync(clientDocsDir, { recursive: true });

    const destPath = path.join(clientDocsDir, uuidName);
    fs.copyFileSync(selectedFile, destPath);

    const result = db.prepare(`
      INSERT INTO client_documents (client_id, filename, original_name, file_type, file_size, category,
        certification_period_start, certification_period_end, received_date, sent_date, physician_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.clientId, uuidName, originalName, fileType, fileStats.size, data.category || 'other',
      data.certification_period_start || '', data.certification_period_end || '',
      data.received_date || '', data.sent_date || '', data.physician_name || ''
    );

    return db.prepare('SELECT * FROM client_documents WHERE id = ?').get(result.lastInsertRowid);
  });

  // Upload document from a file path directly (for drag-and-drop)
  safeHandle('documents:uploadFromPath', (_event, data: {
    clientId: number;
    filePath: string;
    category?: string;
  }) => {
    checkDroppedFile(data.filePath);

    const originalName = path.basename(data.filePath);
    const ext = path.extname(data.filePath);
    const fileStats = fs.statSync(data.filePath);
    const fileType = ext.toLowerCase().replace('.', '');
    const uuidName = `${uuidv4()}${ext}`;

    const dataDir = getDataPath();
    const clientDocsDir = path.join(dataDir, 'documents', String(data.clientId));
    fs.mkdirSync(clientDocsDir, { recursive: true });

    const destPath = path.join(clientDocsDir, uuidName);
    fs.copyFileSync(data.filePath, destPath);

    const result = db.prepare(`
      INSERT INTO client_documents (client_id, filename, original_name, file_type, file_size, category)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(data.clientId, uuidName, originalName, fileType, fileStats.size, data.category || 'other');

    return db.prepare('SELECT * FROM client_documents WHERE id = ?').get(result.lastInsertRowid);
  });

  // A file dropped anywhere on a chart. PocketChart files it under the kind it can tell it is
  // (see shared/documentSort.ts) and, for a filled-in intake form, sends back the answers that
  // differ from the chart. Those are only saved if the practice ticks them.
  safeHandle('documents:dropIn', async (_event, data: { clientId: number; filePath: string; text?: string }) => {
    checkDroppedFile(data.filePath);

    const originalName = path.basename(data.filePath);
    const ext = path.extname(data.filePath);
    const fileStats = fs.statSync(data.filePath);
    const fileType = ext.toLowerCase().replace('.', '');

    // The PDF's fill-in boxes and what is typed in them (none for a scan or a locked PDF).
    const fieldNames: string[] = [];
    const boxValues: Record<string, string> = {};
    if (fileType === 'pdf' && fileStats.size <= 25 * 1024 * 1024) {
      try {
        const pdf = await PDFLibDocument.load(new Uint8Array(fs.readFileSync(data.filePath)));
        for (const field of pdf.getForm().getFields()) {
          const name = field.getName();
          if (!name) continue;
          fieldNames.push(name);
          try {
            const typed = field instanceof PDFTextField ? field.getText()
              : field instanceof PDFDropdown ? field.getSelected().join(', ')
              : field instanceof PDFRadioGroup ? field.getSelected()
              : '';
            if (typed && typed.trim()) boxValues[name] = typed;
          } catch { /* a box that can't be read is left out */ }
        }
      } catch { /* not readable as a form: sorted by its name and words only */ }
    }

    // Is it one of the practice's own intake forms? Then its checked box map is used to read it.
    let formMap: PdfFieldMap | null = null;
    if (fieldNames.length > 0) {
      const forms = db.prepare('SELECT pdf_fields, pdf_field_map FROM intake_form_templates WHERE pdf_fields IS NOT NULL').all() as any[];
      for (const form of forms) {
        const boxes = parseJson<PdfFieldInfo[]>(form.pdf_fields, []).map((f) => f.name);
        if (sharesFormBoxes(fieldNames, boxes)) formMap = { ...(formMap || {}), ...parseJson<PdfFieldMap>(form.pdf_field_map, {}) };
      }
    }

    const guess = guessDocumentCategory({
      fileName: originalName,
      text: String(data.text || '').slice(0, 20000),
      fieldNames,
      matchesIntakeForm: !!formMap,
    });

    const uuidName = `${uuidv4()}${ext}`;
    const clientDocsDir = path.join(getDataPath(), 'documents', String(data.clientId));
    fs.mkdirSync(clientDocsDir, { recursive: true });
    fs.copyFileSync(data.filePath, path.join(clientDocsDir, uuidName));
    const result = db.prepare(`
      INSERT INTO client_documents (client_id, filename, original_name, file_type, file_size, category)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(data.clientId, uuidName, originalName, fileType, fileStats.size, guess.category);

    let answers: IntakeAnswer[] = [];
    if (guess.category === 'intake_form' && Object.keys(boxValues).length > 0) {
      const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(data.clientId) as any;
      if (client) answers = readIntakeAnswers(boxValues, client, formMap);
    }

    return {
      document: db.prepare('SELECT * FROM client_documents WHERE id = ?').get(result.lastInsertRowid),
      sortedFrom: guess.from,
      answers,
    };
  });

  safeHandle('documents:updateMeta', (_event, data: {
    documentId: number;
    certification_period_start?: string;
    certification_period_end?: string;
    received_date?: string;
    sent_date?: string;
    physician_name?: string;
    category?: string;
  }) => {
    const doc = db.prepare('SELECT * FROM client_documents WHERE id = ? AND deleted_at IS NULL').get(data.documentId) as any;
    if (!doc) throw new Error('Document not found');

    db.prepare(`
      UPDATE client_documents SET
        certification_period_start = ?,
        certification_period_end = ?,
        received_date = ?,
        sent_date = ?,
        physician_name = ?,
        category = ?
      WHERE id = ?
    `).run(
      data.certification_period_start ?? doc.certification_period_start,
      data.certification_period_end ?? doc.certification_period_end,
      data.received_date ?? doc.received_date,
      data.sent_date ?? doc.sent_date,
      data.physician_name ?? doc.physician_name,
      data.category ?? doc.category,
      data.documentId
    );

    return db.prepare('SELECT * FROM client_documents WHERE id = ?').get(data.documentId);
  });

  safeHandle('documents:list', (_event, data: { clientId: number }) => {
    return db.prepare(
      'SELECT * FROM client_documents WHERE client_id = ? AND deleted_at IS NULL ORDER BY created_at DESC'
    ).all(data.clientId);
  });

  const NOT_OPENABLE = 'This kind of file can\'t be opened from PocketChart.';

  /** The file behind an agency or My Vault document, checked and ready to open. */
  const openableFile = (folder: 'entity_documents' | 'vault_documents', doc: any): string => {
    const filePath = storedFilePath(getDataPath(), folder, doc);
    if (!isDocumentFile(filePath)) throw new Error(NOT_OPENABLE);
    if (!fs.existsSync(filePath)) throw new Error(`File missing on disk: ${doc.original_name || doc.filename}`);
    return filePath;
  };

  /** Dropped files skip the file picker, so the kinds it allows are checked here. */
  const checkDroppedFile = (filePath: string): void => {
    if (!filePath || !fs.existsSync(filePath)) throw new Error('File not found');
    if (!isDocumentFile(filePath) || !fs.statSync(filePath).isFile()) {
      throw new Error('PocketChart takes PDF, PNG, JPG, Word and text files.');
    }
  };
  safeHandle('documents:open', (_event, data: { documentId: number }) => {
    const doc = db.prepare('SELECT * FROM client_documents WHERE id = ? AND deleted_at IS NULL').get(data.documentId) as any;
    if (!doc) throw new Error('Document not found');

    const dataDir = getDataPath();
    const filePath = path.join(dataDir, 'documents', String(doc.client_id), path.basename(String(doc.filename || '')));
    if (!isDocumentFile(filePath)) throw new Error(NOT_OPENABLE);
    return shell.openPath(filePath);
  });

  // Soft delete for documents
  safeHandle('documents:delete', (_event, data: { documentId: number }) => {
    const doc = db.prepare('SELECT * FROM client_documents WHERE id = ? AND deleted_at IS NULL').get(data.documentId) as any;
    if (!doc) throw new Error('Document not found');

    // Don't delete the file — soft delete only. File stays for HIPAA retention.
    db.prepare('UPDATE client_documents SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(data.documentId);
    auditLog({ actionType: 'document_deleted', entityType: 'document', entityId: data.documentId, clientId: doc.client_id, detail: { filename: doc.filename } });
    return true;
  });

  safeHandle('documents:getPath', (_event, data: { documentId: number }) => {
    const doc = db.prepare('SELECT * FROM client_documents WHERE id = ? AND deleted_at IS NULL').get(data.documentId) as any;
    if (!doc) throw new Error('Document not found');

    const dataDir = getDataPath();
    return path.join(dataDir, 'documents', String(doc.client_id), doc.filename);
  });

  // ══════════════════════════════════════════════════════════════════════════
  // BUILT-IN PDF VIEWER / EDITOR
  // Stored PDFs are handed to the viewer as bytes: no temp copies, no system PDF app.
  // Edits are saved as a NEW document whose edited_from_id points at the original; the
  // original (part of the medical record) is never changed.
  // ══════════════════════════════════════════════════════════════════════════

  type PdfDocRef = { kind: 'client' | 'entity' | 'vault' | 'intakeTemplate'; id: number };
  const PDF_AUDIT_ENTITY: Record<PdfDocRef['kind'], string> = {
    client: 'document', entity: 'entity_document', vault: 'vault_document', intakeTemplate: 'intake_form_template',
  };

  const resolvePdfDoc = (ref: PdfDocRef): {
    row: any; name: string; filePath: string | null; bytes: Buffer | null; clientId: number | null; canEdit: boolean;
  } => {
    const id = Number(ref?.id);
    switch (ref?.kind) {
      case 'client': {
        const row = db.prepare('SELECT * FROM client_documents WHERE id = ? AND deleted_at IS NULL').get(id) as any;
        if (!row) throw new Error('Document not found');
        const filePath = path.join(getDataPath(), 'documents', String(row.client_id), row.filename);
        return { row, name: row.original_name || row.filename, filePath, bytes: null, clientId: row.client_id, canEdit: true };
      }
      case 'entity': {
        requireTier('pro');
        const row = db.prepare('SELECT * FROM entity_documents WHERE id = ? AND deleted_at IS NULL').get(id) as any;
        if (!row) throw new Error('Document not found');
        return { row, name: row.original_name || row.filename, filePath: storedFilePath(getDataPath(), 'entity_documents', row), bytes: null, clientId: null, canEdit: true };
      }
      case 'vault': {
        requireTier('pro');
        const row = db.prepare('SELECT * FROM vault_documents WHERE id = ? AND deleted_at IS NULL').get(id) as any;
        if (!row) throw new Error('Document not found');
        return { row, name: row.original_name || row.filename, filePath: storedFilePath(getDataPath(), 'vault_documents', row), bytes: null, clientId: null, canEdit: true };
      }
      case 'intakeTemplate': {
        const row = db.prepare('SELECT id, name, pdf_data, pdf_filename FROM intake_form_templates WHERE id = ?').get(id) as any;
        if (!row?.pdf_data) throw new Error('This form has no PDF');
        return { row, name: row.pdf_filename || `${row.name || 'Intake form'}.pdf`, filePath: null, bytes: Buffer.from(row.pdf_data), clientId: null, canEdit: false };
      }
      default:
        throw new Error('Unknown document');
    }
  };

  const readPdfDocBytes = (doc: ReturnType<typeof resolvePdfDoc>): Buffer => {
    if (doc.bytes) return doc.bytes;
    if (!doc.filePath || !fs.existsSync(doc.filePath)) throw new Error(`File missing on disk: ${doc.name}`);
    return fs.readFileSync(doc.filePath);
  };

  const pdfAudit = (actionType: string, ref: PdfDocRef, doc: ReturnType<typeof resolvePdfDoc>, detail: Record<string, any> = {}) => {
    if (ref.kind === 'intakeTemplate') return; // blank practice form, not part of anyone's record
    auditLog({ actionType, entityType: PDF_AUDIT_ENTITY[ref.kind], entityId: ref.id, clientId: doc.clientId, detail: { filename: doc.name, ...detail } });
  };

  const isPdfBytes = (b: Buffer) => b.length > 5 && b.subarray(0, 1024).includes(Buffer.from('%PDF-'));

  safeHandle('pdfViewer:load', (_event, ref: PdfDocRef) => {
    const doc = resolvePdfDoc(ref);
    const bytes = readPdfDocBytes(doc);
    pdfAudit('document_viewed', ref, doc);
    let editedFromName: string | null = null;
    if (doc.row.edited_from_id) {
      const table = ref.kind === 'client' ? 'client_documents' : ref.kind === 'entity' ? 'entity_documents' : 'vault_documents';
      const from = db.prepare(`SELECT original_name, filename FROM ${table} WHERE id = ?`).get(doc.row.edited_from_id) as any;
      editedFromName = from ? (from.original_name || from.filename) : null;
    }
    return { bytes: new Uint8Array(bytes), name: doc.name, canEdit: doc.canEdit, clientId: doc.clientId, editedFromName };
  });

  /** Save the viewer's edits as a new document beside the original. Returns the new row. */
  safeHandle('pdfViewer:saveEdited', (_event, args: { ref: PdfDocRef; bytes: Uint8Array }) => {
    const doc = resolvePdfDoc(args.ref);
    if (!doc.canEdit) throw new Error('This PDF cannot be saved back to PocketChart');
    const buf = Buffer.from(args.bytes);
    if (!isPdfBytes(buf)) throw new Error('The edited file is not a valid PDF');

    const base = String(doc.name).replace(/\.pdf$/i, '').replace(/ \(edited [^)]*\)$/i, '');
    const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const row = doc.row;
    let newName = `${base} (edited ${today}).pdf`;
    // A second edit the same day gets the time too, so the two copies can be told apart.
    const nameTaken =
      args.ref.kind === 'client' ? db.prepare('SELECT 1 FROM client_documents WHERE client_id = ? AND original_name = ? AND deleted_at IS NULL').get(row.client_id, newName)
      : args.ref.kind === 'entity' ? db.prepare('SELECT 1 FROM entity_documents WHERE entity_id = ? AND original_name = ? AND deleted_at IS NULL').get(row.entity_id, newName)
      : db.prepare('SELECT 1 FROM vault_documents WHERE original_name = ? AND deleted_at IS NULL').get(newName);
    if (nameTaken) {
      const time = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      newName = `${base} (edited ${today}, ${time}).pdf`;
    }
    let newId: number;

    if (args.ref.kind === 'client') {
      const dir = path.join(getDataPath(), 'documents', String(row.client_id));
      fs.mkdirSync(dir, { recursive: true });
      const uuidName = `${uuidv4()}.pdf`;
      fs.writeFileSync(path.join(dir, uuidName), buf);
      newId = Number(db.prepare(`
        INSERT INTO client_documents (client_id, filename, original_name, file_type, file_size, category, notes,
          certification_period_start, certification_period_end, received_date, sent_date, physician_name, edited_from_id)
        VALUES (?, ?, ?, 'pdf', ?, ?, '', ?, ?, ?, ?, ?, ?)
      `).run(
        row.client_id, uuidName, newName, buf.length, row.category || 'other',
        row.certification_period_start || '', row.certification_period_end || '',
        row.received_date || '', row.sent_date || '', row.physician_name || '', row.id,
      ).lastInsertRowid);
    } else if (args.ref.kind === 'entity') {
      const dir = path.join(getDataPath(), 'entity_documents');
      fs.mkdirSync(dir, { recursive: true });
      const filename = `entity_${row.entity_id}_${uuidv4()}.pdf`;
      const dest = path.join(dir, filename);
      fs.writeFileSync(dest, buf);
      newId = Number(db.prepare(`
        INSERT INTO entity_documents (entity_id, filename, original_name, file_path, category, expiration_date, notes, appointment_id, edited_from_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(row.entity_id, filename, newName, dest, row.category || 'other', row.expiration_date ?? null, row.notes || '', row.appointment_id ?? null, row.id).lastInsertRowid);
    } else {
      const dir = path.join(getDataPath(), 'vault_documents');
      fs.mkdirSync(dir, { recursive: true });
      const filename = `vault_${uuidv4()}.pdf`;
      const dest = path.join(dir, filename);
      fs.writeFileSync(dest, buf);
      newId = Number(db.prepare(`
        INSERT INTO vault_documents (document_type, custom_label, filename, original_name, file_path,
          issue_date, expiration_date, reminder_days_before, notes, edited_from_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        row.document_type, row.custom_label ?? null, filename, newName, dest,
        row.issue_date ?? null, row.expiration_date ?? null, row.reminder_days_before ?? 60, row.notes || '', row.id,
      ).lastInsertRowid);
    }

    pdfAudit('document_edited_copy_saved', args.ref, doc, { new_document_id: newId, new_filename: newName });
    const table = args.ref.kind === 'client' ? 'client_documents' : args.ref.kind === 'entity' ? 'entity_documents' : 'vault_documents';
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(newId);
  });

  /** "Save a copy…": write the PDF (as shown, including unsaved edits) wherever the user picks. */
  safeHandle('pdfViewer:saveCopy', async (_event, args: { ref?: PdfDocRef | null; bytes: Uint8Array; name: string }) => {
    const buf = Buffer.from(args.bytes);
    if (!isPdfBytes(buf)) throw new Error('Not a valid PDF');
    const safeName = String(args.name || 'document.pdf').replace(/[^\w. ()-]+/g, '_');
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Save a copy',
      defaultPath: path.join(app.getPath('documents'), /\.pdf$/i.test(safeName) ? safeName : `${safeName}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, buf);
    if (args.ref) pdfAudit('document_exported', args.ref, resolvePdfDoc(args.ref), { via: 'pdf_viewer_save_copy' });
    return filePath;
  });

  safeHandle('pdfViewer:logPrint', (_event, ref: PdfDocRef) => {
    pdfAudit('document_printed', ref, resolvePdfDoc(ref));
    return true;
  });

  /** "Open in another app": the old behaviour, kept as a fallback. */
  safeHandle('pdfViewer:openExternal', async (_event, ref: PdfDocRef) => {
    const doc = resolvePdfDoc(ref);
    let target = doc.filePath;
    if (!target) {
      const tmpDir = path.join(app.getPath('temp'), 'pocketchart-intake-forms');
      fs.mkdirSync(tmpDir, { recursive: true });
      const safeName = String(doc.name).replace(/[^\w. -]+/g, '_');
      target = path.join(tmpDir, `${ref.id}-${/\.pdf$/i.test(safeName) ? safeName : safeName + '.pdf'}`);
      fs.writeFileSync(target, readPdfDocBytes(doc));
    }
    pdfAudit('document_opened_external', ref, doc);
    const err = await shell.openPath(target);
    if (err) throw new Error(err);
    return true;
  });

  /** Pick another PDF to add its pages ("Add pages…"). */
  safeHandle('pdfViewer:pickPdf', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Add pages from a PDF',
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths.length) return null;
    const buf = fs.readFileSync(filePaths[0]);
    if (!isPdfBytes(buf)) throw new Error('That file is not a PDF');
    return { bytes: new Uint8Array(buf), name: path.basename(filePaths[0]) };
  });

  // ══════════════════════════════════════════════════════════════════════════
  // GOOD FAITH ESTIMATE (No Surprises Act)
  // ══════════════════════════════════════════════════════════════════════════

  safeHandle('gfe:generate', (_event, data: {
    clientId: number;
    servicePeriodStart: string;
    servicePeriodEnd: string;
    lineItems: Array<{ description: string; cpt_code: string; quantity: number; rate: number; total: number }>;
    diagnosisCodes: string[];
  }) => {
    const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(data.clientId) as any;
    if (!client) throw new Error('Client not found');
    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() as any || {};

    const estimatedTotal = data.lineItems.reduce((sum, li) => sum + li.total, 0);

    // Mark any existing active GFE for this client as superseded
    const existingActive = db.prepare(
      'SELECT id FROM good_faith_estimates WHERE client_id = ? AND status = ? AND deleted_at IS NULL'
    ).all(data.clientId, 'active') as any[];

    for (const old of existingActive) {
      db.prepare('UPDATE good_faith_estimates SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run('superseded', old.id);
      auditLog({
        actionType: 'gfe_superseded',
        entityType: 'good_faith_estimate',
        entityId: old.id,
        clientId: data.clientId,
        detail: { superseded_by: 'new_gfe' },
      });
    }

    // Generate the PDF
    const { base64Pdf, filename } = buildGfePdf(client, practice, data);

    // Save PDF to client documents
    const dataDir = getDataPath();
    const clientDocsDir = path.join(dataDir, 'documents', String(data.clientId));
    fs.mkdirSync(clientDocsDir, { recursive: true });

    const uuidName = `${uuidv4()}.pdf`;
    const destPath = path.join(clientDocsDir, uuidName);
    const buffer = Buffer.from(base64Pdf, 'base64');
    fs.writeFileSync(destPath, buffer);

    const docNotes = `Good Faith Estimate — ${data.servicePeriodStart} to ${data.servicePeriodEnd} — Estimated total: ${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(estimatedTotal)}`;

    const docResult = db.prepare(`
      INSERT INTO client_documents (client_id, filename, original_name, file_type, file_size, category, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.clientId, uuidName, filename, 'pdf', buffer.length, 'good_faith_estimate', docNotes
    );
    const documentId = docResult.lastInsertRowid as number;

    // Save structured GFE record
    const gfeResult = db.prepare(`
      INSERT INTO good_faith_estimates (client_id, document_id, service_period_start, service_period_end,
        estimated_total, line_items, diagnosis_codes, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active')
    `).run(
      data.clientId, documentId, data.servicePeriodStart, data.servicePeriodEnd,
      estimatedTotal, JSON.stringify(data.lineItems), JSON.stringify(data.diagnosisCodes)
    );

    // Update superseded records with the new ID
    const newGfeId = gfeResult.lastInsertRowid as number;
    for (const old of existingActive) {
      // Update the audit detail with actual new ID
      auditLog({
        actionType: 'gfe_superseded',
        entityType: 'good_faith_estimate',
        entityId: old.id,
        clientId: data.clientId,
        detail: { superseded_by: newGfeId },
      });
    }

    auditLog({
      actionType: 'gfe_created',
      entityType: 'good_faith_estimate',
      entityId: newGfeId,
      clientId: data.clientId,
      detail: {
        estimated_total: estimatedTotal,
        service_period: `${data.servicePeriodStart} to ${data.servicePeriodEnd}`,
        line_item_count: data.lineItems.length,
      },
    });

    return {
      gfeId: newGfeId,
      documentId,
      base64Pdf,
      filename,
      estimatedTotal,
    };
  });

  safeHandle('gfe:save', async (_event, data: { base64Pdf: string; filename: string }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Save Good Faith Estimate PDF',
      defaultPath: data.filename,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return false;
    const buffer = Buffer.from(data.base64Pdf, 'base64');
    fs.writeFileSync(filePath, buffer);
    return true;
  });

  safeHandle('gfe:list', (_event, clientId: number) => {
    return db.prepare(
      'SELECT * FROM good_faith_estimates WHERE client_id = ? AND deleted_at IS NULL ORDER BY created_at DESC'
    ).all(clientId);
  });

  safeHandle('gfe:get', (_event, id: number) => {
    return db.prepare('SELECT * FROM good_faith_estimates WHERE id = ? AND deleted_at IS NULL').get(id);
  });

  // ══════════════════════════════════════════════════════════════════════════
  // V2/V3 BILLING IPC HANDLERS
  // ══════════════════════════════════════════════════════════════════════════

  // ── Fee Schedule ──
  safeHandle('feeSchedule:list', () => {
    return db.prepare('SELECT * FROM fee_schedule WHERE deleted_at IS NULL ORDER BY cpt_code').all();
  });

  safeHandle('feeSchedule:get', (_event, id: number) => {
    return db.prepare('SELECT * FROM fee_schedule WHERE id = ? AND deleted_at IS NULL').get(id);
  });

  safeHandle('feeSchedule:create', (_event, data: any) => {
    const result = db.prepare(`
      INSERT INTO fee_schedule (cpt_code, description, default_units, amount, effective_date)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      data.cpt_code,
      data.description || '',
      data.default_units || 1,
      data.amount || 0,
      data.effective_date || null
    );
    return db.prepare('SELECT * FROM fee_schedule WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('feeSchedule:update', (_event, id: number, data: any) => {
    db.prepare(`
      UPDATE fee_schedule SET
        cpt_code = COALESCE(?, cpt_code),
        description = COALESCE(?, description),
        default_units = COALESCE(?, default_units),
        amount = COALESCE(?, amount),
        effective_date = COALESCE(?, effective_date)
      WHERE id = ? AND deleted_at IS NULL
    `).run(data.cpt_code, data.description, data.default_units, data.amount, data.effective_date, id);
    return db.prepare('SELECT * FROM fee_schedule WHERE id = ?').get(id);
  });

  safeHandle('feeSchedule:delete', (_event, id: number) => {
    db.prepare('UPDATE fee_schedule SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
    auditLog({ actionType: 'fee_schedule_deleted', entityType: 'fee_schedule', entityId: id });
    return true;
  });

  safeHandle('feeSchedule:reset', (_event, discipline: string) => {
    const { resetFeeSchedule } = require('./seed');
    resetFeeSchedule(db, discipline);
    return { success: true };
  });

  // ── Invoice number generation ──
  const generateInvoiceNumber = (): string => {
    const now = new Date();
    const prefix = `INV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const lastInvoice = db.prepare(
      `SELECT invoice_number FROM invoices WHERE invoice_number LIKE ? ORDER BY invoice_number DESC LIMIT 1`
    ).get(`${prefix}-%`) as any;
    let seq = 1;
    if (lastInvoice) {
      const parts = lastInvoice.invoice_number.split('-');
      const lastSeq = parseInt(parts[2], 10);
      if (!isNaN(lastSeq)) seq = lastSeq + 1;
    }
    return `${prefix}-${String(seq).padStart(3, '0')}`;
  };

  /** A W-2 job pays through its payroll, so nothing for it can be put on a new invoice. */
  const refuseW2Invoice = (entityId: unknown): void => {
    if (!entityId) return;
    const e = db.prepare('SELECT name, is_w2 FROM contracted_entities WHERE id = ?').get(entityId) as any;
    if (e?.is_w2) throw new Error(`${e.name} is a W-2 job, so its visits aren't invoiced.`);
  };
  /** The same refusal, decided by the agency each note or visit itself belongs to, whatever the screen sent. */
  const refuseW2Visits = (noteIds: unknown[] = [], appointmentIds: unknown[] = []): void => {
    const ofNote = db.prepare('SELECT entity_id FROM notes WHERE id = ?');
    const ofAppt = db.prepare('SELECT entity_id FROM appointments WHERE id = ?');
    for (const id of noteIds) if (id) refuseW2Invoice((ofNote.get(id) as any)?.entity_id);
    for (const id of appointmentIds) if (id) refuseW2Invoice((ofAppt.get(id) as any)?.entity_id);
  };

  // ── Invoices ──
  safeHandle('invoices:list', (_event, filters?: { clientId?: number; entityId?: number; status?: string; startDate?: string; endDate?: string }) => {
    // first/last service date + line count let invoice cards show "Oct 2 – Nov 6 · 38 sessions"
    let query = `SELECT i.*, GROUP_CONCAT(DISTINCT ii.cpt_code) as cpt_summary,
        (SELECT MIN(NULLIF(x.service_date, '')) FROM invoice_items x WHERE x.invoice_id = i.id) as first_service_date,
        (SELECT MAX(NULLIF(x.service_date, '')) FROM invoice_items x WHERE x.invoice_id = i.id) as last_service_date,
        (SELECT COUNT(*) FROM invoice_items x WHERE x.invoice_id = i.id) as item_count
      FROM invoices i
      LEFT JOIN invoice_items ii ON ii.invoice_id = i.id AND ii.cpt_code != ''
      WHERE i.deleted_at IS NULL`;
    const params: any[] = [];

    if (filters?.clientId) {
      query += ' AND i.client_id = ?';
      params.push(filters.clientId);
    }
    if (filters?.entityId) {
      query += ' AND i.entity_id = ?';
      params.push(filters.entityId);
    }
    if (filters?.status) {
      query += ' AND i.status = ?';
      params.push(filters.status);
    }
    if (filters?.startDate) {
      query += ' AND i.invoice_date >= ?';
      params.push(filters.startDate);
    }
    if (filters?.endDate) {
      query += ' AND i.invoice_date <= ?';
      params.push(filters.endDate);
    }

    query += ' GROUP BY i.id ORDER BY i.invoice_date DESC';
    return db.prepare(query).all(...params);
  });

  safeHandle('invoices:get', (_event, id: number) => {
    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!invoice) throw new Error('Invoice not found');
    const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(id);
    return { ...invoice, items };
  });

  safeHandle('invoices:create', (_event, data: any, items: any[]) => {
    refuseW2Invoice(data.entity_id);
    refuseW2Visits((items || []).map((i) => i?.note_id), (items || []).map((i) => i?.appointment_id));
    const invoiceNumber = generateInvoiceNumber();
    const result = db.prepare(`
      INSERT INTO invoices (client_id, entity_id, invoice_number, invoice_date, due_date, subtotal, discount_amount, total_amount, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.client_id || null,
      data.entity_id || null,
      invoiceNumber,
      data.invoice_date || new Date().toISOString().slice(0, 10),
      data.due_date || null,
      data.subtotal || 0,
      data.discount_amount || 0,
      data.total_amount || 0,
      data.status || 'draft',
      data.notes || ''
    );
    const invoiceId = result.lastInsertRowid;

    // Insert line items. appointment_id links a line to the visit it bills (visits billed
    // without a note) — that link is what marks the appointment as invoiced.
    const insertItem = db.prepare(`
      INSERT INTO invoice_items (invoice_id, note_id, appointment_id, description, cpt_code, dx_code, service_date, units, unit_price, amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const markApptDone = db.prepare(
      "UPDATE appointments SET status = 'completed' WHERE id = ? AND status IN ('scheduled', 'confirmed', 'tentative') AND scheduled_date <= date('now', 'localtime')"
    );
    for (const item of items || []) {
      insertItem.run(
        invoiceId,
        item.note_id || null,
        item.appointment_id || null,
        item.description || '',
        item.cpt_code || '',
        (item as any).dx_code || '',
        item.service_date || '',
        item.units || 1,
        item.unit_price || 0,
        item.amount || 0
      );
      // Billing a past visit implies it happened — mark it done if it was left "scheduled".
      if (item.appointment_id) markApptDone.run(item.appointment_id);
    }

    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId) as any;

    // Audit log
    db.prepare(`
      INSERT INTO audit_log (entity_type, entity_id, action, new_values, client_id, amount, description)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      'invoice',
      invoiceId,
      'create',
      JSON.stringify({ invoice_number: invoiceNumber, status: 'draft', items_count: (items || []).length }),
      data.client_id,
      data.total_amount || 0,
      `Invoice ${invoiceNumber} created for $${data.total_amount || 0}`
    );

    return invoice;
  });

  safeHandle('invoices:update', (_event, id: number, data: any) => {
    const was = db.prepare('SELECT status, client_id FROM invoices WHERE id = ?').get(id) as any;
    db.prepare(`
      UPDATE invoices SET
        invoice_date = COALESCE(?, invoice_date),
        due_date = COALESCE(?, due_date),
        subtotal = COALESCE(?, subtotal),
        discount_amount = COALESCE(?, discount_amount),
        total_amount = COALESCE(?, total_amount),
        status = COALESCE(?, status),
        notes = COALESCE(?, notes),
        service_period_start = COALESCE(?, service_period_start),
        service_period_end = COALESCE(?, service_period_end),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND deleted_at IS NULL
    `).run(data.invoice_date, data.due_date, data.subtotal, data.discount_amount, data.total_amount, data.status, data.notes, data.service_period_start ?? null, data.service_period_end ?? null, id);
    // Billing shows when this happened.
    if (data.status === 'sent' && was && was.status !== 'sent') auditLog({ actionType: 'invoice_marked_sent', entityType: 'invoice', entityId: id, clientId: was.client_id });
    return db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
  });

  // Replace the line items on an invoice. Used by the entity-invoice edit flow:
  // user can uncheck/remove items (clears the linked appointment's contract_invoice_id),
  // edit service_date/amount, then save. Recomputes subtotal + total.
  safeHandle('invoices:replaceItems', (_event, invoiceId: number, items: Array<{ id?: number; appointment_id?: number | null; description?: string; cpt_code?: string; dx_code?: string; service_date?: string; units?: number; unit_price?: number; amount?: number }>) => {
    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ? AND deleted_at IS NULL').get(invoiceId) as any;
    if (!invoice) throw new Error('Invoice not found');

    const tx = db.transaction(() => {
      // Existing appointment links before replacement
      const existingApptIds = new Set(
        (db.prepare('SELECT appointment_id FROM invoice_items WHERE invoice_id = ? AND appointment_id IS NOT NULL').all(invoiceId) as any[])
          .map((r) => r.appointment_id as number)
      );
      const keptApptIds = new Set(
        items.map((it) => it.appointment_id).filter((x): x is number => typeof x === 'number')
      );

      // Wipe and reinsert (simpler and avoids id-shifting bugs)
      db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(invoiceId);
      const insert = db.prepare(`
        INSERT INTO invoice_items (invoice_id, appointment_id, description, cpt_code, dx_code, service_date, units, unit_price, amount)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      let subtotal = 0;
      for (const it of items) {
        const units = it.units ?? 1;
        const unitPrice = it.unit_price ?? it.amount ?? 0;
        const amount = it.amount ?? units * unitPrice;
        subtotal += amount;
        insert.run(
          invoiceId,
          it.appointment_id ?? null,
          it.description ?? '',
          it.cpt_code ?? '',
          it.dx_code ?? '',
          it.service_date ?? null,
          units,
          unitPrice,
          amount
        );
      }

      // For appts that were on the invoice but got removed, clear their link
      for (const apptId of existingApptIds) {
        if (!keptApptIds.has(apptId)) {
          db.prepare('UPDATE appointments SET contract_invoice_id = NULL WHERE id = ?').run(apptId);
        }
      }
      // For kept appts, make sure link is set (in case it had been cleared somehow)
      for (const apptId of keptApptIds) {
        db.prepare('UPDATE appointments SET contract_invoice_id = ? WHERE id = ?').run(invoiceId, apptId);
      }

      // Recompute totals: keep existing discount_amount; total = subtotal - discount
      const discount = invoice.discount_amount || 0;
      db.prepare(`
        UPDATE invoices SET subtotal = ?, total_amount = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `).run(subtotal, Math.max(0, subtotal - discount), invoiceId);
    });
    tx();

    return db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  });

  // "Un-invoice": void the invoice so its sessions (notes / appointments) can be billed again.
  // Payments that were on it are released to the client's account as unapplied credit — they're
  // never deleted — so "Apply payments" can put them on whatever invoice replaces this one.
  safeHandle('invoices:uninvoice', (_event, id: number) => {
    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!invoice) throw new Error('Invoice not found');
    let released = { count: 0, amount: 0 };
    db.transaction(() => {
      const pays = db.prepare('SELECT id, amount FROM payments WHERE invoice_id = ? AND deleted_at IS NULL').all(id) as any[];
      released = { count: pays.length, amount: Math.round(pays.reduce((s, p) => s + p.amount, 0) * 100) / 100 };
      db.prepare('UPDATE payments SET invoice_id = NULL WHERE invoice_id = ? AND deleted_at IS NULL').run(id);
      db.prepare('UPDATE appointments SET contract_invoice_id = NULL WHERE contract_invoice_id = ?').run(id);
      db.prepare("UPDATE invoices SET status = 'void', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
    })();
    const sessions = (db.prepare('SELECT COUNT(*) AS n FROM invoice_items WHERE invoice_id = ?').get(id) as any)?.n || 0;
    auditLog({
      actionType: 'invoice_uninvoiced', entityType: 'invoice', entityId: id, clientId: invoice.client_id,
      detail: { invoice_number: invoice.invoice_number, total: invoice.total_amount, sessions, payments_released: released.count, amount_released: released.amount },
    });
    return { sessions, paymentsReleased: released.count, amountReleased: released.amount };
  });

  safeHandle('invoices:delete', (_event, id: number) => {
    const invoice = db.prepare('SELECT client_id, invoice_number, discount_usage, deleted_at FROM invoices WHERE id = ?').get(id) as any;
    if (invoice && !invoice.deleted_at) restoreDiscountUse(db, invoice.discount_usage);
    // Clear contract_invoice_id on appointments directly linked by the FK
    db.prepare('UPDATE appointments SET contract_invoice_id = NULL WHERE contract_invoice_id = ?').run(id);
    // Also clear via invoice_items.appointment_id for any remaining links
    const linkedApptIds = (db.prepare('SELECT appointment_id FROM invoice_items WHERE invoice_id = ? AND appointment_id IS NOT NULL').all(id) as any[]).map((r: any) => r.appointment_id);
    if (linkedApptIds.length > 0) {
      const clearAppt = db.prepare('UPDATE appointments SET contract_invoice_id = NULL WHERE id = ?');
      for (const apptId of linkedApptIds) { clearAppt.run(apptId); }
    }
    db.prepare('UPDATE invoices SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
    auditLog({ actionType: 'invoice_deleted', entityType: 'invoice', entityId: id, clientId: invoice?.client_id, detail: { invoice_number: invoice?.invoice_number } });
    return true;
  });

  // Format an invoice date (YYYY-MM-DD) for human-facing email copy. Falls back to the
  // raw string if unparseable.
  const formatInvoiceDate = (s: string): string => {
    if (!s) return '';
    const d = new Date(s + 'T12:00:00');
    if (Number.isNaN(d.getTime())) return s;
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  };

  // Build an invoice PDF + load the related records (invoice / items / client / entity /
  // practice). Shared by the download (invoices:generatePdf) and email (invoices:email) flows.
  const buildInvoicePdfData = (invoiceId: number) => {
    const invoice = db.prepare('SELECT * FROM invoices WHERE id = ? AND deleted_at IS NULL').get(invoiceId) as any;
    if (!invoice) throw new Error('Invoice not found');

    // Enrich items with appointment / patient data (name, session type, MRN, DX, time).
    // dx_code: stored on the item wins; otherwise fall back to client.primary_dx_code.
    const items = db.prepare(`
      SELECT ii.*,
        COALESCE(NULLIF(cp.name, ''), NULLIF(c.first_name || ' ' || c.last_name, ' '), NULLIF(a.patient_name, ''), '') as patient_name,
        COALESCE(NULLIF(cp.mrn, ''), NULLIF(c.mrn, ''), '') as mrn,
        COALESCE(NULLIF(ii.dx_code, ''), NULLIF(c.primary_dx_code, ''), '') as dx_code_resolved,
        a.session_type,
        a.scheduled_time as service_time,
        a.service_modality
      FROM invoice_items ii
      LEFT JOIN appointments a ON ii.appointment_id = a.id
      LEFT JOIN contractor_patients cp ON a.contractor_patient_id = cp.id
      LEFT JOIN clients c ON c.id = a.client_id
      WHERE ii.invoice_id = ?
      ORDER BY ii.service_date ASC, ii.id ASC
    `).all(invoiceId) as any[];

    const client = invoice.client_id ? db.prepare('SELECT * FROM clients WHERE id = ?').get(invoice.client_id) as any : null;
    const entity = invoice.entity_id ? db.prepare('SELECT * FROM contracted_entities WHERE id = ?').get(invoice.entity_id) as any : null;
    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() as any;

    // Payments applied to this invoice — printed as "Payments Received" with the balance due.
    const payments = db.prepare(`
      SELECT id, payment_date, amount, payment_method, reference_number, notes
      FROM payments WHERE invoice_id = ? AND deleted_at IS NULL
      ORDER BY payment_date ASC, id ASC
    `).all(invoiceId) as any[];

    const { base64Pdf, filename } = buildInvoicePdf(invoice, items, client, practice, entity, payments);
    return { base64Pdf, filename, invoice, items, client, entity, practice };
  };

  // Generate invoice PDF
  safeHandle('invoices:generatePdf', async (_event, invoiceId: number) => {
    const { base64Pdf, filename } = buildInvoicePdfData(invoiceId);
    return { base64Pdf, filename };
  });

  // ── Invoice email ──
  // Prepare: merge the saved Invoice Email template with this invoice's fields and return
  // prefilled (editable) subject/body + recipient for the send dialog. Read-only.
  safeHandle('invoices:prepareEmail', async (_event, invoiceId: number) => {
    const { invoice, client, entity, filename } = buildInvoicePdfData(invoiceId);
    const getSetting = (k: string): string | null => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as any)?.value ?? null;
    const tplSubject = getSetting('invoice_email_subject') ?? DEFAULT_INVOICE_EMAIL_TEMPLATE.subject;
    const tplBody = getSetting('invoice_email_body') ?? DEFAULT_INVOICE_EMAIL_TEMPLATE.body;
    const practiceRow = db.prepare('SELECT name FROM practice WHERE id = 1').get() as any;
    const practiceName = (practiceRow?.name || 'Your Practice').toString();

    // Recipient + greeting differ for agency (entity) vs client invoices.
    let recipient = '';
    let contactName = 'there';
    let billToName = '';
    if (entity) {
      recipient = (entity.contact_email || '').trim();
      contactName = (entity.contact_name || '').trim() || (entity.name || '').trim() || 'there';
      billToName = entity.name || '';
    } else if (client) {
      recipient = (client.email || '').trim();
      contactName = (client.first_name || '').trim() || 'there';
      billToName = `${client.first_name || ''} ${client.last_name || ''}`.trim();
    }
    // CC extra addresses flagged for receipts — the agency's billing CCs for entity invoices,
    // or the client's (spouse/parent) for client invoices.
    const ccReceipts = entity
      ? clientCcList(entity.additional_emails, 'receipts')
      : client ? clientCcList(client.additional_emails, 'receipts') : '';

    const total = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(invoice.total_amount || 0);
    const fields: Record<string, string> = {
      entity: billToName,
      contact: contactName,
      invoice_number: invoice.invoice_number || '',
      invoice_date: formatInvoiceDate(invoice.invoice_date),
      due_date: invoice.due_date ? formatInvoiceDate(invoice.due_date) : 'upon receipt',
      total,
      practice: practiceName,
    };

    const merged = mergeInvoiceTemplate(tplBody, fields, false);
    const payLink: string = !entity && invoice.status !== 'paid' ? invoice.stripe_payment_link_url || '' : '';

    return {
      emailConfigured: messagingRouter.isEmailConfigured(),
      fromAddress: messagingRouter.getEmailFromAddress(),
      to: recipient,
      cc: ccReceipts,
      billToName,
      subject: mergeInvoiceTemplate(tplSubject, fields, true),
      bodyText: payLink && !merged.includes(payLink) ? `${merged.trimEnd()}\n\nPay online: ${payLink}` : merged,
      paymentLink: payLink || null,
      filename,
      invoiceNumber: invoice.invoice_number || '',
      total,
      alreadyEmailedAt: invoice.emailed_at || null,
      alreadyEmailedTo: invoice.emailed_to || null,
    };
  });

  // Send: build the PDF, wrap the (possibly edited) body in the styled HTML shell, attach
  // the PDF, send via the user's own email provider, then stamp emailed_at/_to and promote
  // a draft invoice to 'sent'.
  safeHandle('invoices:email', async (_event, args: { invoiceId: number; to: string; cc?: string; subject: string; bodyText: string }) => {
    requireTier('pro');
    const provider = messagingRouter.getEmailProvider(); // throws if not configured
    const to = (args.to || '').trim();
    if (!to) throw new Error('No recipient email address');

    const { base64Pdf, filename, invoice } = buildInvoicePdfData(args.invoiceId);
    const practiceRow = db.prepare('SELECT name FROM practice WHERE id = 1').get() as any;
    const practiceName = (practiceRow?.name || 'Your Practice').toString();
    const total = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(invoice.total_amount || 0);

    const bodyHtml = buildInvoiceEmailHtml({
      practiceName,
      bodyText: args.bodyText || '',
      invoiceNumber: invoice.invoice_number || '',
      invoiceDate: formatInvoiceDate(invoice.invoice_date),
      dueDate: invoice.due_date ? formatInvoiceDate(invoice.due_date) : '',
      total,
    });

    const result = await provider.sendEmail({
      to,
      cc: (args.cc || '').trim() || undefined,
      fromName: practiceName,
      subject: (args.subject || '').trim() || `Invoice ${invoice.invoice_number}`,
      bodyText: args.bodyText || '',
      bodyHtml,
      attachments: [{ fileName: filename, contentBase64: base64Pdf, contentType: 'application/pdf' }],
    });

    let newStatus = invoice.status;
    let emailedAt: string | null = null;
    if (result.success) {
      emailedAt = new Date().toISOString();
      // Promote draft → sent (never downgrade paid/partial/void).
      if (invoice.status === 'draft') {
        newStatus = 'sent';
        db.prepare('UPDATE invoices SET status = ?, emailed_at = ?, emailed_to = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run('sent', emailedAt, to, args.invoiceId);
      } else {
        db.prepare('UPDATE invoices SET emailed_at = ?, emailed_to = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(emailedAt, to, args.invoiceId);
      }
      if (invoice.stripe_payment_link_url && (args.bodyText || '').includes(invoice.stripe_payment_link_url)) {
        db.prepare('UPDATE invoices SET payment_link_sent_at = ?, collect_by = NULL WHERE id = ?').run(emailedAt, args.invoiceId);
      }
    }

    auditLog({
      actionType: result.success ? 'invoice_emailed' : 'invoice_email_failed',
      entityType: 'invoice',
      entityId: args.invoiceId,
      clientId: invoice.client_id || null,
      detail: { to, invoice_number: invoice.invoice_number, entity_id: invoice.entity_id || null, success: result.success, error: result.error || undefined },
    });

    return { success: result.success, error: result.error, status: newStatus, emailedAt, emailedTo: result.success ? to : null };
  });

  // Invoice email template config (Settings → Invoice Email). Subject + body are plain text
  // with {merge} fields; the HTML shell + attachment are added at send time.
  safeHandle('invoiceEmail:getConfig', () => {
    const getSetting = (k: string): string | null => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as any)?.value ?? null;
    return {
      subject: getSetting('invoice_email_subject') ?? DEFAULT_INVOICE_EMAIL_TEMPLATE.subject,
      body: getSetting('invoice_email_body') ?? DEFAULT_INVOICE_EMAIL_TEMPLATE.body,
    };
  });

  safeHandle('invoiceEmail:saveConfig', (_event, cfg: { subject?: string; body?: string }) => {
    requireTier('pro');
    const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    if (typeof cfg.subject === 'string') upsert.run('invoice_email_subject', cfg.subject);
    if (typeof cfg.body === 'string') upsert.run('invoice_email_body', cfg.body);
    return { success: true };
  });

  safeHandle('invoices:savePdf', async (_event, data: { base64Pdf: string; filename: string }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Save Invoice PDF',
      defaultPath: data.filename,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return null;
    const buffer = Buffer.from(data.base64Pdf, 'base64');
    fs.writeFileSync(filePath, buffer);
    return filePath;
  });

  // Get invoice status for notes (which notes are invoiced and paid)
  // Also detects invoices created from appointments (via quickInvoiceFromAppointment)
  safeHandle('invoices:noteStatuses', (_event) => {
    const map: Record<number, { invoice_id: number; invoice_number: string; status: string }> = {};

    // 1) Direct note → invoice linkage
    const noteRows = db.prepare(`
      SELECT ii.note_id, i.id as invoice_id, i.invoice_number, i.status
      FROM invoice_items ii
      JOIN invoices i ON i.id = ii.invoice_id AND i.deleted_at IS NULL AND i.status != 'void'
      WHERE ii.note_id IS NOT NULL
    `).all() as Array<{ note_id: number; invoice_id: number; invoice_number: string; status: string }>;
    for (const row of noteRows) {
      map[row.note_id] = { invoice_id: row.invoice_id, invoice_number: row.invoice_number, status: row.status };
    }

    // 2) Appointment → invoice linkage (for invoices created from pipeline $ button)
    // Match notes to appointments by client_id + date, then check if that appointment has an invoice
    const apptRows = db.prepare(`
      SELECT n.id as note_id, i.id as invoice_id, i.invoice_number, i.status
      FROM notes n
      JOIN appointments a ON a.client_id = n.client_id AND a.scheduled_date = n.date_of_service AND a.deleted_at IS NULL
      JOIN invoice_items ii ON ii.appointment_id = a.id
      JOIN invoices i ON i.id = ii.invoice_id AND i.deleted_at IS NULL AND i.status != 'void'
      WHERE n.deleted_at IS NULL AND ${SQL_NOTE_SIGNED}
    `).all() as Array<{ note_id: number; invoice_id: number; invoice_number: string; status: string }>;
    for (const row of apptRows) {
      if (!map[row.note_id]) {
        map[row.note_id] = { invoice_id: row.invoice_id, invoice_number: row.invoice_number, status: row.status };
      }
    }

    return map;
  });

  safeHandle('invoices:generateFromNotes', (_event, clientId: number, noteIds: number[], entityId?: number) => {
    refuseW2Invoice(entityId);
    refuseW2Visits(noteIds);
    // Guard: check if any of these notes (or their linked appointments) already have an invoice
    for (const nid of noteIds) {
      // Check direct note linkage
      const directInvoice = db.prepare(`
        SELECT i.invoice_number FROM invoice_items ii
        JOIN invoices i ON i.id = ii.invoice_id AND i.deleted_at IS NULL AND i.status != 'void'
        WHERE ii.note_id = ?
      `).get(nid) as any;
      if (directInvoice) {
        throw new Error(`Note already has invoice ${directInvoice.invoice_number}`);
      }
      // Check appointment linkage (invoice created via pipeline $ button)
      const apptInvoice = db.prepare(`
        SELECT i.invoice_number FROM notes n
        JOIN appointments a ON a.client_id = n.client_id AND a.scheduled_date = n.date_of_service AND a.deleted_at IS NULL
        JOIN invoice_items ii ON ii.appointment_id = a.id
        JOIN invoices i ON i.id = ii.invoice_id AND i.deleted_at IS NULL AND i.status != 'void'
        WHERE n.id = ? AND n.deleted_at IS NULL
      `).get(nid) as any;
      if (apptInvoice) {
        throw new Error(`Session already invoiced (${apptInvoice.invoice_number})`);
      }
    }

    const feeSchedule = db.prepare('SELECT * FROM fee_schedule WHERE deleted_at IS NULL').all() as any[];
    const feeMap = new Map(feeSchedule.map(f => [f.cpt_code, f]));

    // If entity, also load entity fee schedule for rate overrides
    let entityFeeMap = new Map<string, any>();
    if (entityId) {
      const entityFees = db.prepare('SELECT * FROM entity_fee_schedules WHERE entity_id = ? AND deleted_at IS NULL').all(entityId) as any[];
      entityFeeMap = new Map(entityFees.filter(f => f.cpt_code).map(f => [f.cpt_code, f]));
    }

    // Load active client discounts (for non-entity invoices)
    let activeDiscounts: any[] = [];
    if (clientId && !entityId) {
      // Auto-expire past-due discounts
      db.prepare(`
        UPDATE client_discounts SET status = 'expired', updated_at = CURRENT_TIMESTAMP
        WHERE client_id = ? AND status = 'active' AND end_date IS NOT NULL AND end_date < date('now') AND deleted_at IS NULL
      `).run(clientId);
      activeDiscounts = db.prepare(
        "SELECT * FROM client_discounts WHERE client_id = ? AND status = 'active' AND deleted_at IS NULL ORDER BY created_at DESC"
      ).all(clientId) as any[];
    }

    const placeholders = noteIds.map(() => '?').join(',');
    // Support fetching by entity_id or client_id
    let noteQuery: string;
    let noteParams: any[];
    if (entityId) {
      noteQuery = `SELECT * FROM notes WHERE id IN (${placeholders}) AND entity_id = ? AND deleted_at IS NULL`;
      noteParams = [...noteIds, entityId];
    } else {
      noteQuery = `SELECT * FROM notes WHERE id IN (${placeholders}) AND client_id = ? AND deleted_at IS NULL`;
      noteParams = [...noteIds, clientId];
    }
    const notes = db.prepare(noteQuery).all(...noteParams) as any[];

    let subtotal = 0;
    let discountAmount = 0;
    const items: any[] = [];
    // Track usage per discount: discountId → sessions applied this invoice
    const discountUsage = new Map<number, number>();

    for (const note of notes) {
      // Parse cpt_codes JSON to support multiple CPT lines per note
      let cptLines: { code: string; units: number }[] = [];
      try {
        const parsed = JSON.parse(note.cpt_codes || '[]');
        if (Array.isArray(parsed) && parsed.length > 0) {
          cptLines = parsed.filter((l: any) => l.code && l.code.trim());
        }
      } catch { /* ignore parse errors */ }

      // Fallback to single cpt_code if cpt_codes is empty/invalid
      if (cptLines.length === 0) {
        cptLines = [{ code: note.cpt_code || '', units: note.units || 1 }];
      }

      // Create one invoice item per CPT line
      for (const cptLine of cptLines) {
        const lineCode = cptLine.code;
        const lineUnits = cptLine.units || 1;

        // Base rate: Entity fee → Note override → Global fee schedule → Charge amount
        const entityFee = entityFeeMap.get(lineCode);
        const fee = feeMap.get(lineCode);
        let unitPrice = entityFee?.default_rate || note.rate_override || fee?.amount || note.charge_amount || 0;
        const basePrice = unitPrice;

        // Apply active client discounts — try session-based first, then persistent
        if (activeDiscounts.length > 0) {
          let applied = false;

          // 1) Try session-based discounts (package / flat_rate) — first one with remaining sessions wins
          for (const disc of activeDiscounts) {
            if (applied) break;
            const usedSoFar = discountUsage.get(disc.id) || 0;

            if (disc.discount_type === 'package') {
              const remaining = disc.total_sessions - (disc.sessions_used + usedSoFar);
              if (remaining > 0) {
                const packageRate = (disc.paid_sessions * disc.session_rate) / disc.total_sessions;
                unitPrice = packageRate;
                discountUsage.set(disc.id, usedSoFar + 1);
                applied = true;
              }
            } else if (disc.discount_type === 'flat_rate') {
              const remaining = disc.flat_rate_sessions
                ? disc.flat_rate_sessions - (disc.flat_rate_sessions_used + usedSoFar)
                : Infinity;
              if (remaining > 0) {
                unitPrice = disc.flat_rate;
                discountUsage.set(disc.id, usedSoFar + 1);
                applied = true;
              }
            }
          }

          // 2) If no session-based discount applied, apply persistent discounts (stack them)
          if (!applied) {
            for (const disc of activeDiscounts) {
              if (disc.discount_type === 'persistent') {
                if (disc.discount_percent) {
                  unitPrice = unitPrice * (1 - disc.discount_percent / 100);
                } else if (disc.discount_fixed) {
                  unitPrice = Math.max(0, unitPrice - disc.discount_fixed);
                }
              }
            }
          }

          discountAmount += (basePrice - unitPrice) * lineUnits;
        }

        const amount = unitPrice * lineUnits;
        subtotal += amount;
        items.push({
          note_id: note.id,
          description: entityFee?.description || fee?.description || `Service on ${note.date_of_service}`,
          cpt_code: lineCode,
          service_date: note.date_of_service,
          units: lineUnits,
          unit_price: Math.round(unitPrice * 100) / 100,
          amount: Math.round(amount * 100) / 100,
        });
      }
    }

    // Increment discount usage for session-based discounts
    for (const disc of activeDiscounts) {
      const sessionsApplied = discountUsage.get(disc.id) || 0;
      if (sessionsApplied > 0) {
        if (disc.discount_type === 'package') {
          const newUsed = disc.sessions_used + sessionsApplied;
          const newStatus = newUsed >= disc.total_sessions ? 'exhausted' : 'active';
          db.prepare('UPDATE client_discounts SET sessions_used = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
            .run(newUsed, newStatus, disc.id);
        } else if (disc.discount_type === 'flat_rate') {
          const newUsed = disc.flat_rate_sessions_used + sessionsApplied;
          const newStatus = disc.flat_rate_sessions && newUsed >= disc.flat_rate_sessions ? 'exhausted' : 'active';
          db.prepare('UPDATE client_discounts SET flat_rate_sessions_used = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
            .run(newUsed, newStatus, disc.id);
        }
      }
    }

    // Build invoice notes with discount info
    let invoiceNotes = '';
    const appliedLabels = activeDiscounts.filter(d => {
      if (d.discount_type === 'persistent') return true;
      return (discountUsage.get(d.id) || 0) > 0;
    }).map(d => d.label || d.discount_type);
    if (appliedLabels.length > 0) {
      invoiceNotes = `Discounts applied: ${appliedLabels.join(', ')}`;
    }

    const invoiceNumber = generateInvoiceNumber();
    const totalAmount = Math.round(subtotal * 100) / 100;
    const result = db.prepare(`
      INSERT INTO invoices (client_id, entity_id, invoice_number, invoice_date, subtotal, discount_amount, total_amount, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?)
    `).run(clientId || null, entityId || null, invoiceNumber, new Date().toISOString().slice(0, 10),
      totalAmount + Math.round(discountAmount * 100) / 100, Math.round(discountAmount * 100) / 100, totalAmount, invoiceNotes);
    const invoiceId = result.lastInsertRowid;

    const insertItem = db.prepare(`
      INSERT INTO invoice_items (invoice_id, note_id, description, cpt_code, service_date, units, unit_price, amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of items) {
      insertItem.run(invoiceId, item.note_id, item.description, item.cpt_code, item.service_date, item.units, item.unit_price, item.amount);
    }

    return db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  });

  // Create a fee invoice (late cancel / no-show)
  safeHandle('invoices:createFeeInvoice', (_event, data: { client_id?: number; entity_id?: number; description: string; amount: number; service_date: string }) => {
    refuseW2Invoice(data.entity_id);
    const invoiceNumber = generateInvoiceNumber();
    const result = db.prepare(`
      INSERT INTO invoices (client_id, entity_id, invoice_number, invoice_date, subtotal, total_amount, status)
      VALUES (?, ?, ?, ?, ?, ?, 'draft')
    `).run(data.client_id || null, data.entity_id || null, invoiceNumber, new Date().toISOString().slice(0, 10), data.amount, data.amount);
    const invoiceId = result.lastInsertRowid;
    db.prepare(`
      INSERT INTO invoice_items (invoice_id, description, service_date, units, unit_price, amount)
      VALUES (?, ?, ?, 1, ?, ?)
    `).run(invoiceId, data.description, data.service_date, data.amount, data.amount);
    return db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  });

  // ── Billing dashboard and tabs ──

  // Today on this computer. (toISOString is already tomorrow in the evening in the US.)
  const localToday = (): string => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  // Claim.MD is the only clearinghouse that can really send today; the others are placeholders.

  safeHandle('billing:getOverview', () => buildBillingOverview(db, localToday(), clearinghouseRouter.isConfigured(), clearinghouseRouter.isConfigured() && clearinghouseRouter.getProvider().testAccount));

  // 'cash': the patient will pay by cash or check. null: not decided.
  safeHandle('billing:setCollectBy', (_event, invoiceId: number, by: 'cash' | null) => {
    db.prepare('UPDATE invoices SET collect_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL').run(by === 'cash' ? 'cash' : null, invoiceId);
    return true;
  });

  // The patient's own share of a claim the insurance has paid.
  safeHandle('billing:invoicePatientShare', (_event, claimId: number) => {
    const invoice = invoicePatientShare(db, claimId, generateInvoiceNumber(), localToday());
    auditLog({ actionType: 'patient_share_invoiced', entityType: 'invoice', entityId: invoice.id, clientId: invoice.client_id, detail: { claimId, amount: invoice.total_amount } });
    return invoice;
  });

  // ── Revenue Pipeline ──

  safeHandle('billing:getPipelineData', async (_event, options?: { paidDays?: number }) => {
    const paidDays = options?.paidDays || 30;
    const paidCutoff = new Date();
    paidCutoff.setDate(paidCutoff.getDate() - paidDays);
    const paidCutoffStr = paidCutoff.toISOString().slice(0, 10);

    // Column 1: Completed appointments without a note
    // Also detect if already billed (via invoice_items.appointment_id) and get default CPT
    const needsNote = db.prepare(`
      SELECT
        a.id as appointment_id,
        a.client_id,
        a.scheduled_date,
        a.visit_type,
        a.entity_id,
        c.first_name,
        c.last_name,
        c.default_cpt_code,
        e.name as entity_name,
        CAST(julianday('now') - julianday(a.scheduled_date) AS INTEGER) as days_old,
        CASE WHEN EXISTS (
          SELECT 1 FROM invoice_items ii
          JOIN invoices i ON i.id = ii.invoice_id AND i.status != 'void' AND i.deleted_at IS NULL
          WHERE ii.appointment_id = a.id
        ) THEN 1 ELSE 0 END as already_billed,
        (SELECT i.id FROM invoice_items ii
          JOIN invoices i ON i.id = ii.invoice_id AND i.status != 'void' AND i.deleted_at IS NULL
          WHERE ii.appointment_id = a.id
          LIMIT 1) as billed_invoice_id
      FROM appointments a
      LEFT JOIN clients c ON c.id = a.client_id AND c.deleted_at IS NULL
      LEFT JOIN contracted_entities e ON e.id = a.entity_id
      WHERE a.status = 'completed'
        AND a.deleted_at IS NULL
        AND a.note_id IS NULL
        AND a.evaluation_id IS NULL
        AND c.id IS NOT NULL
      ORDER BY a.scheduled_date DESC
    `).all();

    // Column 2: Unsigned notes (drafts)
    const needsSignature = db.prepare(`
      SELECT
        n.id as note_id,
        n.note_type,
        n.client_id,
        n.date_of_service,
        n.cpt_code,
        n.cpt_codes,
        n.units,
        n.charge_amount,
        n.entity_id,
        c.first_name,
        c.last_name,
        e.name as entity_name,
        CAST(julianday('now') - julianday(n.date_of_service) AS INTEGER) as days_old
      FROM notes n
      LEFT JOIN clients c ON c.id = n.client_id AND c.deleted_at IS NULL
      LEFT JOIN contracted_entities e ON e.id = n.entity_id
      WHERE (n.signed_at IS NULL OR n.signed_at = '')
        AND n.deleted_at IS NULL
        AND c.id IS NOT NULL
      ORDER BY n.date_of_service DESC
    `).all();

    // Also get unsigned evaluations
    const unsignedEvals = db.prepare(`
      SELECT
        ev.id as eval_id,
        'evaluation' as note_type,
        ev.client_id,
        ev.eval_date as date_of_service,
        c.first_name,
        c.last_name,
        CAST(julianday('now') - julianday(ev.eval_date) AS INTEGER) as days_old
      FROM evaluations ev
      LEFT JOIN clients c ON c.id = ev.client_id AND c.deleted_at IS NULL
      WHERE (ev.signed_at IS NULL OR ev.signed_at = '')
        AND ev.deleted_at IS NULL
        AND c.id IS NOT NULL
      ORDER BY ev.eval_date DESC
    `).all();

    // Column 3: Signed notes without an invoice
    const readyToBill = db.prepare(`
      SELECT
        n.id as note_id,
        n.note_type,
        n.client_id,
        n.date_of_service,
        n.cpt_code,
        n.cpt_codes,
        n.units,
        n.charge_amount,
        n.signed_at,
        n.entity_id,
        c.first_name,
        c.last_name,
        e.name as entity_name,
        CAST(julianday('now') - julianday(n.signed_at) AS INTEGER) as days_uninvoiced
      FROM notes n
      LEFT JOIN clients c ON c.id = n.client_id AND c.deleted_at IS NULL
      LEFT JOIN contracted_entities e ON e.id = n.entity_id
      WHERE n.signed_at IS NOT NULL AND n.signed_at != ''
        AND n.deleted_at IS NULL
        AND c.id IS NOT NULL
        AND n.id NOT IN (
          SELECT DISTINCT ii.note_id
          FROM invoice_items ii
          JOIN invoices i ON i.id = ii.invoice_id
          WHERE ii.note_id IS NOT NULL
            AND i.status != 'void'
            AND i.deleted_at IS NULL
        )
      ORDER BY n.signed_at DESC
    `).all();

    // Column 4: Unpaid invoices (excluding drafts and void)
    const awaitingPayment = db.prepare(`
      SELECT
        i.id as invoice_id,
        i.invoice_number,
        i.client_id,
        i.invoice_date,
        i.total_amount,
        i.status,
        i.stripe_payment_link_url,
        i.entity_id,
        c.first_name,
        c.last_name,
        e.name as entity_name,
        CAST(julianday('now') - julianday(i.invoice_date) AS INTEGER) as days_since_sent
      FROM invoices i
      LEFT JOIN clients c ON c.id = i.client_id AND c.deleted_at IS NULL
      LEFT JOIN contracted_entities e ON e.id = i.entity_id
      WHERE i.status IN ('sent', 'outstanding', 'partial', 'overdue')
        AND i.deleted_at IS NULL
      ORDER BY i.invoice_date DESC
    `).all();

    // Draft invoices (for the "unsent drafts" indicator in column 3)
    const draftInvoices = db.prepare(`
      SELECT
        i.id as invoice_id,
        i.invoice_number,
        i.client_id,
        i.total_amount,
        c.first_name,
        c.last_name
      FROM invoices i
      LEFT JOIN clients c ON c.id = i.client_id AND c.deleted_at IS NULL
      WHERE i.status = 'draft'
        AND i.deleted_at IS NULL
      ORDER BY i.created_at DESC
    `).all();

    // Column 5: Recently paid
    const paid = db.prepare(`
      SELECT
        i.id as invoice_id,
        i.invoice_number,
        i.client_id,
        i.total_amount,
        i.entity_id,
        c.first_name,
        c.last_name,
        e.name as entity_name,
        p.payment_date,
        p.payment_method
      FROM invoices i
      LEFT JOIN clients c ON c.id = i.client_id AND c.deleted_at IS NULL
      LEFT JOIN contracted_entities e ON e.id = i.entity_id
      LEFT JOIN payments p ON p.invoice_id = i.id AND p.deleted_at IS NULL
      WHERE i.status = 'paid'
        AND i.deleted_at IS NULL
        AND p.payment_date >= ?
      ORDER BY p.payment_date DESC
    `).all(paidCutoffStr);

    return {
      needsNote,
      needsSignature: [...needsSignature, ...unsignedEvals],
      readyToBill,
      awaitingPayment,
      draftInvoices,
      paid,
    };
  });

  safeHandle('billing:quickInvoice', async (_event, data: {
    clientId: number;
    noteIds: number[];
    entityId?: number;
  }) => {
    const { clientId, noteIds, entityId } = data;
    refuseW2Invoice(entityId);
    refuseW2Visits(noteIds);

    if (clientId && !entityId) {
      db.prepare(`
        UPDATE client_discounts SET status = 'expired', updated_at = CURRENT_TIMESTAMP
        WHERE client_id = ? AND status = 'active' AND end_date IS NOT NULL AND end_date < date('now', 'localtime') AND deleted_at IS NULL
      `).run(clientId);
    }

    const placeholders = noteIds.map(() => '?').join(',');
    const already = db.prepare(`
      SELECT i.invoice_number, ii.service_date FROM invoice_items ii
      JOIN invoices i ON i.id = ii.invoice_id AND i.deleted_at IS NULL AND i.status != 'void'
      WHERE ii.note_id IN (${placeholders}) LIMIT 1
    `).get(...noteIds) as any;
    if (already) throw new Error(`The visit on ${already.service_date} is already on invoice ${already.invoice_number}.`);
    const notes = db.prepare(
      `SELECT * FROM notes WHERE id IN (${placeholders}) AND deleted_at IS NULL ORDER BY date_of_service, id`
    ).all(...noteIds) as any[];

    const priced = priceVisits(notes, loadPricingContext(db, clientId, entityId, localToday()));
    const { items, discountUsage, activeDiscounts, discountAmount } = priced;

    // Increment discount usage
    for (const disc of activeDiscounts) {
      const sessionsApplied = discountUsage.get(disc.id) || 0;
      if (sessionsApplied > 0) {
        if (disc.discount_type === 'package') {
          const newUsed = disc.sessions_used + sessionsApplied;
          const newStatus = newUsed >= disc.total_sessions ? 'exhausted' : 'active';
          db.prepare('UPDATE client_discounts SET sessions_used = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(newUsed, newStatus, disc.id);
        } else if (disc.discount_type === 'flat_rate') {
          const newUsed = disc.flat_rate_sessions_used + sessionsApplied;
          const newStatus = disc.flat_rate_sessions && newUsed >= disc.flat_rate_sessions ? 'exhausted' : 'active';
          db.prepare('UPDATE client_discounts SET flat_rate_sessions_used = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(newUsed, newStatus, disc.id);
        }
      }
    }

    const invoiceNotes = priced.discountNote;
    const invoiceNumber = generateInvoiceNumber();
    const totalAmount = priced.total;
    // Quick invoice starts as 'sent' — the act of clicking "Bill Now" implies intent to collect
    const result = db.prepare(`
      INSERT INTO invoices (client_id, entity_id, invoice_number, invoice_date, subtotal, discount_amount, total_amount, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', ?)
    `).run(clientId || null, entityId || null, invoiceNumber, localToday(),
      totalAmount + Math.round(discountAmount * 100) / 100, Math.round(discountAmount * 100) / 100, totalAmount, invoiceNotes);
    const invoiceId = result.lastInsertRowid;
    if (discountUsage.size > 0) {
      db.prepare('UPDATE invoices SET discount_usage = ? WHERE id = ?').run(JSON.stringify(Array.from(discountUsage)), invoiceId);
    }

    const insertItem = db.prepare(`
      INSERT INTO invoice_items (invoice_id, note_id, description, cpt_code, service_date, units, unit_price, amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of items) {
      insertItem.run(invoiceId, item.note_id, item.description, item.cpt_code, item.service_date, item.units, item.unit_price, item.amount);
    }

    return db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  });

  // Every unbilled past session for a private-pay client — signed notes, draft notes and
  // calendar-only visits in ONE list (note + its appointment = one session). Feeds "Sessions to
  // bill" in the invoice modal and the chart's Ready-to-invoice column. See unbilledSessions.ts.
  safeHandle('billing:unbilledSessions', (_event, clientId: number) => {
    return listUnbilledSessions(db, clientId);
  });

  // Bill from appointment without a note — uses client's default_cpt_code + fee schedule
  safeHandle('billing:quickInvoiceFromAppointment', async (_event, data: {
    appointmentId: number;
    clientId: number;
    entityId?: number;
    cptCode?: string;
  }) => {
    const { appointmentId, clientId, entityId } = data;
    refuseW2Invoice(entityId);
    refuseW2Visits([], [appointmentId]);

    // Guard: check if this appointment already has an invoice
    const existingInvoice = db.prepare(`
      SELECT i.invoice_number FROM invoice_items ii
      JOIN invoices i ON i.id = ii.invoice_id AND i.deleted_at IS NULL AND i.status != 'void'
      WHERE ii.appointment_id = ?
    `).get(appointmentId) as any;
    if (existingInvoice) {
      throw new Error(`Appointment already invoiced (${existingInvoice.invoice_number})`);
    }

    // Get appointment
    const appointment = db.prepare('SELECT * FROM appointments WHERE id = ? AND deleted_at IS NULL').get(appointmentId) as any;
    if (!appointment) throw new Error('Appointment not found');

    // Use provided CPT code or fall back to client's default
    let cptCode = data.cptCode;
    if (!cptCode) {
      const client = db.prepare('SELECT default_cpt_code FROM clients WHERE id = ? AND deleted_at IS NULL').get(clientId) as any;
      cptCode = client?.default_cpt_code;
    }
    if (!cptCode) throw new Error('No CPT code provided and client has no default CPT code.');

    // Look up fee schedule for rate
    const feeSchedule = db.prepare('SELECT * FROM fee_schedule WHERE deleted_at IS NULL').all() as any[];
    const feeMap = new Map(feeSchedule.map((f: any) => [f.cpt_code, f]));

    let entityFeeMap = new Map<string, any>();
    if (entityId) {
      const entityFees = db.prepare('SELECT * FROM entity_fee_schedules WHERE entity_id = ? AND deleted_at IS NULL').all(entityId) as any[];
      entityFeeMap = new Map(entityFees.filter((f: any) => f.cpt_code).map((f: any) => [f.cpt_code, f]));
    }

    const entityFee = entityFeeMap.get(cptCode);
    const fee = feeMap.get(cptCode);
    const unitPrice = entityFee?.default_rate || fee?.amount || 0;
    const units = fee?.default_units || 1;

    if (unitPrice === 0) throw new Error(`No rate found for CPT ${cptCode} in fee schedule.`);

    // Load active client discounts
    let activeDiscounts: any[] = [];
    let discountAmount = 0;
    let finalPrice = unitPrice;

    if (clientId && !entityId) {
      db.prepare(`
        UPDATE client_discounts SET status = 'expired', updated_at = CURRENT_TIMESTAMP
        WHERE client_id = ? AND status = 'active' AND end_date IS NOT NULL AND end_date < date('now') AND deleted_at IS NULL
      `).run(clientId);
      activeDiscounts = db.prepare(
        "SELECT * FROM client_discounts WHERE client_id = ? AND status = 'active' AND deleted_at IS NULL ORDER BY created_at DESC"
      ).all(clientId) as any[];

      if (activeDiscounts.length > 0) {
        let applied = false;
        for (const disc of activeDiscounts) {
          if (applied) break;
          if (disc.discount_type === 'package') {
            const remaining = disc.total_sessions - disc.sessions_used;
            if (remaining > 0) {
              finalPrice = (disc.paid_sessions * disc.session_rate) / disc.total_sessions;
              db.prepare('UPDATE client_discounts SET sessions_used = sessions_used + 1, status = CASE WHEN sessions_used + 1 >= total_sessions THEN \'exhausted\' ELSE \'active\' END, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(disc.id);
              applied = true;
            }
          } else if (disc.discount_type === 'flat_rate') {
            const remaining = disc.flat_rate_sessions ? disc.flat_rate_sessions - disc.flat_rate_sessions_used : Infinity;
            if (remaining > 0) {
              finalPrice = disc.flat_rate;
              db.prepare('UPDATE client_discounts SET flat_rate_sessions_used = flat_rate_sessions_used + 1, status = CASE WHEN flat_rate_sessions IS NOT NULL AND flat_rate_sessions_used + 1 >= flat_rate_sessions THEN \'exhausted\' ELSE \'active\' END, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(disc.id);
              applied = true;
            }
          }
        }
        if (!applied) {
          for (const disc of activeDiscounts) {
            if (disc.discount_type === 'persistent') {
              if (disc.discount_percent) finalPrice = finalPrice * (1 - disc.discount_percent / 100);
              else if (disc.discount_fixed) finalPrice = Math.max(0, finalPrice - disc.discount_fixed);
            }
          }
        }
        discountAmount = (unitPrice - finalPrice) * units;
      }
    }

    const amount = Math.round(finalPrice * units * 100) / 100;
    const subtotal = Math.round((unitPrice * units) * 100) / 100;
    const discRounded = Math.round(discountAmount * 100) / 100;

    let invoiceNotes = '';
    const appliedLabels = activeDiscounts.filter(d => d.discount_type === 'persistent' || d.discount_type === 'package' || d.discount_type === 'flat_rate').map(d => d.label || d.discount_type);
    if (appliedLabels.length > 0 && discRounded > 0) {
      invoiceNotes = `Discounts applied: ${appliedLabels.join(', ')}`;
    }

    const invoiceNumber = generateInvoiceNumber();
    const description = entityFee?.description || fee?.description || `Service on ${appointment.scheduled_date}`;

    const result = db.prepare(`
      INSERT INTO invoices (client_id, entity_id, invoice_number, invoice_date, subtotal, discount_amount, total_amount, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', ?)
    `).run(clientId, entityId || null, invoiceNumber, new Date().toISOString().slice(0, 10),
      subtotal, discRounded, amount, invoiceNotes);
    const invoiceId = result.lastInsertRowid;

    db.prepare(`
      INSERT INTO invoice_items (invoice_id, appointment_id, description, cpt_code, service_date, units, unit_price, amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(invoiceId, appointmentId, description, cptCode, appointment.scheduled_date, units, Math.round(finalPrice * 100) / 100, amount);

    return db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  });

  // ── Payments ──
  safeHandle('payments:list', (_event, filters?: { clientId?: number; startDate?: string; endDate?: string }) => {
    let query = 'SELECT * FROM payments WHERE deleted_at IS NULL';
    const params: any[] = [];

    if (filters?.clientId) {
      query += ' AND client_id = ?';
      params.push(filters.clientId);
    }
    if (filters?.startDate) {
      query += ' AND payment_date >= ?';
      params.push(filters.startDate);
    }
    if (filters?.endDate) {
      query += ' AND payment_date <= ?';
      params.push(filters.endDate);
    }

    query += ' ORDER BY payment_date DESC';
    return db.prepare(query).all(...params);
  });

  safeHandle('payments:create', (_event, data: any) => {
    const result = db.prepare(`
      INSERT INTO payments (client_id, invoice_id, payment_date, amount, payment_method, reference_number, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.client_id,
      data.invoice_id || null,
      data.payment_date || new Date().toISOString().slice(0, 10),
      data.amount,
      data.payment_method || 'other',
      data.reference_number || '',
      data.notes || ''
    );
    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(result.lastInsertRowid) as any;

    // Audit log
    db.prepare(`
      INSERT INTO audit_log (entity_type, entity_id, action, new_values, client_id, amount, description)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      'payment',
      payment.id,
      'create',
      JSON.stringify({ payment_method: data.payment_method, invoice_id: data.invoice_id }),
      data.client_id,
      data.amount,
      `Payment recorded: $${data.amount} via ${data.payment_method || 'other'}`
    );

    recalcInvoiceStatus(db, payment.invoice_id);
    return payment;
  });

  safeHandle('payments:update', (_event, id: number, data: any) => {
    const before = db.prepare('SELECT invoice_id FROM payments WHERE id = ?').get(id) as any;
    db.prepare(`
      UPDATE payments SET invoice_id = ?, notes = ? WHERE id = ? AND deleted_at IS NULL
    `).run(data.invoice_id ?? null, data.notes ?? '', id);
    recalcInvoiceStatus(db, before?.invoice_id);
    recalcInvoiceStatus(db, data.invoice_id);
    return db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
  });

  // Unattached payments for a client + suggested invoice for each (by session date), and
  // hand-recorded payments that look like duplicates of imported ones. See paymentMatching.ts.
  safeHandle('payments:suggestMatches', (_event, clientId: number) => {
    return suggestPaymentMatches(db, clientId);
  });

  safeHandle('payments:applyMatches', (_event, clientId: number, data: { assignments: Array<{ paymentId: number; invoiceId: number | null }>; removePaymentIds: number[] }) => {
    return applyPaymentMatches(db, clientId, data);
  });

  // Removed (soft-deleted) payments for a client — so nothing removed is ever "lost", and can be restored.
  safeHandle('payments:listRemoved', (_event, clientId: number) => {
    return db.prepare(`
      SELECT id, payment_date, amount, payment_method, reference_number, notes, deleted_at
      FROM payments WHERE client_id = ? AND deleted_at IS NOT NULL
      ORDER BY deleted_at DESC, payment_date DESC
    `).all(clientId);
  });

  // Restore comes back unattached (its old invoice may be void now) — "Apply payments" places it.
  safeHandle('payments:restore', (_event, id: number) => {
    const p = db.prepare('SELECT * FROM payments WHERE id = ? AND deleted_at IS NOT NULL').get(id) as any;
    if (!p) throw new Error('Payment not found');
    db.prepare('UPDATE payments SET deleted_at = NULL, invoice_id = NULL WHERE id = ?').run(id);
    auditLog({ actionType: 'payment_restored', entityType: 'payment', entityId: id, clientId: p.client_id, detail: { amount: p.amount, payment_date: p.payment_date, was_invoice_id: p.invoice_id } });
    return true;
  });

  // Oldest-first: pour every payment into sessions by service date; newest sessions stay unpaid.
  safeHandle('payments:planOldestFirst', (_event, clientId: number) => {
    const { allocations, ...preview } = planOldestFirst(db, clientId);
    return preview;
  });

  safeHandle('payments:applyOldestFirst', (_event, clientId: number) => {
    return applyOldestFirst(db, clientId);
  });

  safeHandle('payments:refund', (_event, id: number) => {
    const payment = db.prepare('SELECT * FROM payments WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!payment) throw new Error('Payment not found');

    // Create a negative refund entry
    const result = db.prepare(`
      INSERT INTO payments (client_id, invoice_id, payment_date, amount, payment_method, reference_number, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      payment.client_id,
      payment.invoice_id,
      new Date().toISOString().slice(0, 10),
      -payment.amount,
      payment.payment_method,
      `REFUND-${payment.reference_number || payment.id}`,
      `Refund of payment #${payment.id}`
    );
    const refund = db.prepare('SELECT * FROM payments WHERE id = ?').get(result.lastInsertRowid) as any;

    // If linked to an invoice, revert its status
    if (payment.invoice_id) {
      const remainingPaid = db.prepare(
        'SELECT COALESCE(SUM(amount), 0) as total FROM payments WHERE invoice_id = ? AND deleted_at IS NULL'
      ).get(payment.invoice_id) as any;
      const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(payment.invoice_id) as any;
      if (invoice) {
        const newStatus = remainingPaid.total <= 0 ? 'sent' : remainingPaid.total < invoice.total_amount ? 'partial' : 'paid';
        db.prepare('UPDATE invoices SET status = ? WHERE id = ?').run(newStatus, payment.invoice_id);
      }
    }

    // Audit log
    db.prepare(`
      INSERT INTO audit_log (entity_type, entity_id, action, new_values, client_id, amount, description)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run('payment', refund.id, 'refund', JSON.stringify({ original_payment_id: id }), payment.client_id, -payment.amount, `Refund of $${payment.amount}`);

    return refund;
  });

  safeHandle('payments:delete', (_event, id: number) => {
    const p = db.prepare('SELECT * FROM payments WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    db.prepare('UPDATE payments SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
    if (p) {
      // Un-recording a payment reopens its invoice (paid → partial/sent).
      recalcInvoiceStatus(db, p.invoice_id);
      db.prepare(`
        INSERT INTO audit_log (entity_type, entity_id, action, new_values, client_id, amount, description)
        VALUES ('payment', ?, 'delete', ?, ?, ?, ?)
      `).run(id, JSON.stringify({ invoice_id: p.invoice_id }), p.client_id, p.amount, `Payment of $${p.amount} removed`);
    }
    return true;
  });

  // ── CSV Payment Import ──

  safeHandle('csvImport:pickFile', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Select CSV Payment File',
      filters: [
        { name: 'CSV Files', extensions: ['csv', 'tsv', 'txt'] },
      ],
      properties: ['openFile'],
    });
    if (canceled || !filePaths?.[0]) return null;
    return filePaths[0];
  });

  safeHandle('csvImport:parseFile', (_event, filePath: string) => {
    return parseCSVFile(filePath);
  });

  safeHandle('csvImport:autoDetectColumns', (_event, headers: string[], sampleRows?: Record<string, string>[]) => {
    return autoDetectCSVColumns(headers, Array.isArray(sampleRows) ? sampleRows : []);
  });

  safeHandle('csvImport:matchClients', (_event, data: { filePath: string; mapping: CSVColumnMapping }) => {
    const clients = db.prepare(
      "SELECT id, first_name, last_name FROM clients WHERE deleted_at IS NULL ORDER BY last_name, first_name"
    ).all() as Array<{ id: number; first_name: string; last_name: string }>;
    return matchCSVClients(data.filePath, data.mapping, clients);
  });

  safeHandle('csvImport:prepareRows', (_event, data: {
    filePath: string;
    mapping: CSVColumnMapping;
    clientMatches: Record<string, number>;
    fixedClientId?: number;
  }) => {
    return prepareImportRows(data.filePath, data.mapping, data.clientMatches, db, data.fixedClientId);
  });

  safeHandle('csvImport:execute', (_event, data: { rows: CSVPaymentRow[]; skipDuplicates: boolean }) => {
    return executeCSVImport(data.rows, db, data.skipDuplicates);
  });

  // ── Authorizations ──
  safeHandle('authorizations:listByClient', (_event, clientId: number) => {
    return db.prepare(
      'SELECT * FROM authorizations WHERE client_id = ? AND deleted_at IS NULL ORDER BY start_date DESC'
    ).all(clientId);
  });

  safeHandle('authorizations:create', (_event, data: any) => {
    const result = db.prepare(`
      INSERT INTO authorizations (client_id, payer_name, payer_id, auth_number, start_date, end_date, units_approved, units_used, cpt_codes, status, notes, approved_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.client_id,
      data.payer_name || '',
      data.payer_id || '',
      data.auth_number,
      data.start_date || null,
      data.end_date || null,
      data.units_approved || 0,
      data.units_used || 0,
      JSON.stringify(data.cpt_codes || []),
      data.status || 'active',
      data.notes || '',
      data.approved_by || ''
    );
    return db.prepare('SELECT * FROM authorizations WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('authorizations:update', (_event, id: number, data: any) => {
    db.prepare(`
      UPDATE authorizations SET
        payer_name = COALESCE(?, payer_name),
        payer_id = COALESCE(?, payer_id),
        auth_number = COALESCE(?, auth_number),
        start_date = COALESCE(?, start_date),
        end_date = COALESCE(?, end_date),
        units_approved = COALESCE(?, units_approved),
        units_used = COALESCE(?, units_used),
        cpt_codes = COALESCE(?, cpt_codes),
        status = COALESCE(?, status),
        notes = COALESCE(?, notes),
        approved_by = COALESCE(?, approved_by),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND deleted_at IS NULL
    `).run(
      data.payer_name,
      data.payer_id,
      data.auth_number,
      data.start_date,
      data.end_date,
      data.units_approved,
      data.units_used,
      data.cpt_codes ? JSON.stringify(data.cpt_codes) : null,
      data.status,
      data.notes,
      data.approved_by,
      id
    );
    return db.prepare('SELECT * FROM authorizations WHERE id = ?').get(id);
  });

  safeHandle('authorizations:delete', (_event, id: number) => {
    db.prepare('UPDATE authorizations SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
    return true;
  });

  // ── Claims (V3) ──
  safeHandle('claims:list', (_event, filters?: { clientId?: number; status?: string; startDate?: string; endDate?: string }) => {
    let query = `SELECT c.*, (cl.first_name || ' ' || cl.last_name) AS client_name
      FROM claims c
      LEFT JOIN clients cl ON c.client_id = cl.id
      WHERE c.deleted_at IS NULL`;
    const params: any[] = [];

    if (filters?.clientId) {
      query += ' AND c.client_id = ?';
      params.push(filters.clientId);
    }
    if (filters?.status) {
      query += ' AND c.status = ?';
      params.push(filters.status);
    }
    if (filters?.startDate) {
      query += ' AND c.service_date_start >= ?';
      params.push(filters.startDate);
    }
    if (filters?.endDate) {
      query += ' AND c.service_date_end <= ?';
      params.push(filters.endDate);
    }

    query += ' ORDER BY c.created_at DESC';
    return db.prepare(query).all(...params);
  });

  safeHandle('claims:get', (_event, id: number) => {
    const claim = db.prepare(`
      SELECT c.*, (cl.first_name || ' ' || cl.last_name) AS client_name
      FROM claims c
      LEFT JOIN clients cl ON c.client_id = cl.id
      WHERE c.id = ? AND c.deleted_at IS NULL
    `).get(id) as any;
    if (!claim) throw new Error('Claim not found');
    const lines = db.prepare('SELECT * FROM claim_lines WHERE claim_id = ? ORDER BY line_number').all(id);
    // This claim's part of its payment report, with what it means.
    try {
      const kept = claim.payment_report ? JSON.parse(claim.payment_report) : null;
      claim.report = kept ? { ...kept, reading: readClaim(kept.claim, kept.payer) } : null;
    } catch { claim.report = null; }
    delete claim.payment_report;
    return { ...claim, lines };
  });

  safeHandle('claims:create', (_event, data: any, lines: any[]) => {
    // Sequential claim number: PC-YYYY-NNNN
    const year = new Date().getFullYear();
    const lastClaim = db.prepare("SELECT claim_number FROM claims WHERE claim_number LIKE ? ORDER BY id DESC LIMIT 1")
      .get(`PC-${year}-%`) as any;
    let seq = 1;
    if (lastClaim?.claim_number) {
      const parts = lastClaim.claim_number.split('-');
      seq = (parseInt(parts[2], 10) || 0) + 1;
    }
    const claimNumber = `PC-${year}-${String(seq).padStart(4, '0')}`;
    const result = db.prepare(`
      INSERT INTO claims (client_id, claim_number, payer_name, payer_id, service_date_start, service_date_end, total_charge, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.client_id,
      claimNumber,
      data.payer_name || '',
      data.payer_id || '',
      data.service_date_start || '',
      data.service_date_end || '',
      data.total_charge || 0,
      data.status || 'draft'
    );
    const claimId = result.lastInsertRowid;

    const insertLine = db.prepare(`
      INSERT INTO claim_lines (claim_id, note_id, line_number, service_date, cpt_code, modifiers, units, charge_amount, diagnosis_pointers, place_of_service)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let lineNum = 1;
    for (const line of lines || []) {
      insertLine.run(
        claimId,
        line.note_id || null,
        lineNum++,
        line.service_date || '',
        line.cpt_code || '',
        JSON.stringify(line.modifiers || []),
        line.units || 1,
        line.charge_amount || 0,
        JSON.stringify(line.diagnosis_pointers || [1]),
        line.place_of_service || '11'
      );
    }

    return db.prepare('SELECT * FROM claims WHERE id = ?').get(claimId);
  });

  safeHandle('claims:update', (_event, id: number, data: any) => {
    db.prepare(`
      UPDATE claims SET
        payer_name = COALESCE(?, payer_name),
        payer_id = COALESCE(?, payer_id),
        service_date_start = COALESCE(?, service_date_start),
        service_date_end = COALESCE(?, service_date_end),
        total_charge = COALESCE(?, total_charge),
        status = COALESCE(?, status),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND deleted_at IS NULL
    `).run(data.payer_name, data.payer_id, data.service_date_start, data.service_date_end, data.total_charge, data.status, id);
    return db.prepare('SELECT * FROM claims WHERE id = ?').get(id);
  });

  safeHandle('claims:delete', (_event, id: number) => {
    db.prepare('UPDATE claims SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
    return true;
  });

  // ── Claims: Create from Notes (V3 Insurance) ──
  safeHandle('claims:createFromNotes', (_event, clientId: number, noteIds: number[], method?: ClaimMethod) => {
    requireTier('pro');
    if (!noteIds || noteIds.length === 0) throw new Error('No notes selected');

    const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(clientId) as any;
    if (!client) throw new Error('Client not found');

    const made = createClaim(db, clientId, noteIds, method === 'edi' || method === 'paper' ? method : null);
    const claimId = made.id;
    auditLog({ actionType: 'claim_created_from_notes', entityType: 'claim', entityId: claimId, clientId, detail: { claimNumber: made.claim_number, noteCount: noteIds.length, totalCharge: made.total_charge } });

    const claim = db.prepare(`
      SELECT c.*, (cl.first_name || ' ' || cl.last_name) AS client_name
      FROM claims c LEFT JOIN clients cl ON c.client_id = cl.id WHERE c.id = ?
    `).get(claimId);
    return claim;
  });

  // ── Claims: Generate 837P EDI ──
  const build837 = (claimId: number): { ediContent: string; claimNumber: string } => {
    const claim = db.prepare('SELECT * FROM claims WHERE id = ? AND deleted_at IS NULL').get(claimId) as any;
    if (!claim) throw new Error('Claim not found');

    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(claim.client_id) as any;
    if (!client) throw new Error('Client not found');

    const practice = db.prepare('SELECT * FROM practice LIMIT 1').get() as any;
    if (!practice) throw new Error('Practice not configured');

    const noteIds = claimNoteIds(db, claimId);
    const notes = noteIds.length > 0
      ? db.prepare(`SELECT * FROM notes WHERE id IN (${noteIds.map(() => '?').join(',')}) AND deleted_at IS NULL AND ${NOT_PRIVATE_PAY} ORDER BY date_of_service, id`).all(...noteIds) as any[]
      : [];

    const params = {
      client, practice, notes, claimNumber: claim.claim_number, ...getClaimExtras(),
      // A claim the insurance already answered goes back as a replacement for the one it has.
      replacesPayerClaim: claim.correction_notes ? claim.payer_claim_number || '' : '',
    };
    const problems = claim837Problems(params);
    if (problems.length > 0) throw new Error(problems.join(' '));

    // Every file gets the next number
    const settingsRow = db.prepare("SELECT value FROM settings WHERE key = 'edi_control_number'").get() as any;
    let controlNumber = settingsRow ? parseInt(settingsRow.value, 10) || 1 : 1;
    const envelope = clearinghouseRouter.isConfigured()
      ? clearinghouseRouter.getProvider().envelope
      : { senderId: practice.npi || '', receiverId: client.insurance_payer_id || '', receiverName: client.insurance_payer || '' };
    const ediContent = buildClaim837(params, envelope, controlNumber);

    // Store EDI content and update status
    db.prepare(`
      UPDATE claims SET edi_837_content = ?, status = 'validated', validated_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(ediContent, claimId);

    // Increment control number
    controlNumber++;
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('edi_control_number', ?)").run(String(controlNumber));

    auditLog({ actionType: 'claim_837p_generated', entityType: 'claim', entityId: Number(claimId), clientId: claim.client_id, detail: { claimNumber: claim.claim_number, controlNumber } });

    return { ediContent, claimNumber: claim.claim_number };
  };
  safeHandle('claims:generate837P', (_event, claimId: number) => {
    requireTier('pro');
    return build837(claimId);
  });

  // ── Claims: the steps in Billing > Insurance ──
  const claimLog = (actionType: string, claim: any, detail: Record<string, unknown> = {}) =>
    auditLog({ actionType, entityType: 'claim', entityId: claim.id, clientId: claim.client_id, detail: { claimNumber: claim.claim_number, ...detail } });

  // Visits put on a claim form before claims were tracked get a claim the first time they are updated.
  safeHandle('claims:trackForm', (_event, noteIds: number[]) => {
    requireTier('pro');
    const claim = trackClaimForm(db, noteIds);
    claimLog('claim_tracked', claim);
    return claim;
  });

  // One PDF with a CMS-1500 for each claim. Nothing is marked as sent here.
  safeHandle('claims:printForms', (_event, claimIds: number[]) => {
    requireTier('pro');
    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() || {};
    const options = getCMS1500Options();
    const { jsPDF } = require('jspdf');
    const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
    let pages = 0;
    let filename = '';
    for (const claimId of claimIds) {
      refreshClaim(db, claimId);
      const claim = db.prepare('SELECT * FROM claims WHERE id = ? AND deleted_at IS NULL').get(claimId) as any;
      const client = claim && db.prepare('SELECT * FROM clients WHERE id = ?').get(claim.client_id) as any;
      const ids = claimNoteIds(db, claimId);
      const notes = ids.length ? db.prepare(`SELECT * FROM notes WHERE id IN (${ids.map(() => '?').join(',')}) AND deleted_at IS NULL AND ${NOT_PRIVATE_PAY} ORDER BY date_of_service`).all(...ids) as any[] : [];
      if (!client || notes.length === 0) throw new Error(`Claim ${claim?.claim_number || claimId} has no visits to print.`);
      if (pages++ > 0) doc.addPage();
      renderCMS1500Pages(doc, assembleCMS1500Data({ client, practice, notes, ...getClaimExtras() }), options);
      filename = `CMS1500_${client.last_name}_${client.first_name}_${localToday()}.pdf`;
    }
    if (pages === 0) throw new Error('No claims were chosen.');
    return { base64Pdf: doc.output('datauristring').split(',')[1], filename: pages === 1 ? filename : `CMS1500_Batch_${localToday()}.pdf` };
  });

  // With no clearinghouse connected, "electronic" means saving the claim file to upload by hand.
  // Returns the claims whose file was saved ([] when the save window was cancelled).
  safeHandle('claims:saveFiles', async (_event, claimIds: number[]) => {
    requireTier('pro');
    const files = claimIds.map((id) => {
      refreshClaim(db, id);
      let built: { ediContent: string; claimNumber: string };
      try { built = build837(id); } catch (err: any) {
        const who = db.prepare("SELECT cl.first_name || ' ' || cl.last_name AS name FROM claims c JOIN clients cl ON cl.id = c.client_id WHERE c.id = ?").get(id) as any;
        throw new Error(`${who?.name || 'This claim'}: ${err?.message || err}`);
      }
      const { ediContent, claimNumber } = built;
      return { id, name: `Claim_${claimNumber}.837`, ediContent };
    });
    if (files.length === 1) {
      const { canceled, filePath } = await dialog.showSaveDialog({ title: 'Save the Claim File', defaultPath: files[0].name, filters: [{ name: 'Electronic claim (837)', extensions: ['837', 'txt'] }] });
      if (canceled || !filePath) return [];
      fs.writeFileSync(filePath, files[0].ediContent, 'utf8');
    } else {
      const { canceled, filePaths } = await dialog.showOpenDialog({ title: 'Choose a Folder for the Claim Files', properties: ['openDirectory', 'createDirectory'] });
      if (canceled || !filePaths[0]) return [];
      for (const f of files) fs.writeFileSync(path.join(filePaths[0], f.name), f.ediContent, 'utf8');
    }
    return files.map((f) => f.id);
  });

  safeHandle('claims:markSent', (_event, claimIds: number[], method: ClaimMethod) => {
    requireTier('pro');
    for (const id of claimIds) claimLog('claim_marked_sent', markClaimSent(db, id, method === 'edi' ? 'edi' : 'paper'), { method });
    return true;
  });

  // Sends through the clearinghouse. The claim only moves to Sent when the clearinghouse takes it.
  const sendingNow = new Set<number>();
  safeHandle('claims:submitElectronic', async (_event, claimId: number) => {
    requireTier('pro');
    const provider = clearinghouseRouter.getProvider();
    if (sendingNow.has(claimId)) throw new Error('This claim is already being sent.');
    sendingNow.add(claimId);
    try {
      const before = db.prepare('SELECT status FROM claims WHERE id = ? AND deleted_at IS NULL').get(claimId) as any;
      if (!before) throw new Error('That claim no longer exists.');
      if (!['draft', 'ready', 'validated'].includes(before.status || 'draft')) throw new Error('This claim was already sent.');
      refreshClaim(db, claimId);
      const { ediContent, claimNumber } = build837(claimId);
      const result = await provider.submitClaim(ediContent, claimNumber);
      if (result.success) claimLog('claim_submitted', markClaimSent(db, claimId, 'edi', result.clearinghouseClaimId), { clearinghouseClaimId: result.clearinghouseClaimId, testAccount: provider.testAccount });
      return { success: result.success, message: result.message };
    } finally { sendingNow.delete(claimId); }
  });

  // Asks the clearinghouse what it and the insurances have said since last time.
  safeHandle('claims:checkAnswers', async () => {
    requireTier('pro');
    const changed = await clearinghouseRouter.collectAnswers(db, (news) => applyClaimNews(db, news.claims));
    for (const c of [...changed.accepted, ...changed.rejected]) claimLog('claim_status_set', c, { status: c.status, from: 'clearinghouse' });
    // Payment reports come from a separate list. If that list can't be read, the status check still counts.
    let reports: PaymentReportResult = { paid: [], denied: [], left: [], others: 0, reports: 0 };
    let reportProblem = '';
    try {
      reports = await clearinghouseRouter.collectPaymentReports(db, (news) => applyPaymentReports(db, news.reports));
    } catch (err: any) { reportProblem = String(err?.message || err); }
    for (const r of [...reports.paid, ...reports.denied]) claimLog('claim_status_set', r.claim, { status: r.claim.status, paid: r.claim.paid_amount, patient: r.claim.patient_responsibility, from: 'payment_report' });
    for (const r of reports.left) claimLog('claim_payment_report_attached', r.claim, { status: r.claim.status, outcome: 'left', from: 'payment_report' });
    const who = (clientId: number) => { const c = db.prepare('SELECT first_name, last_name FROM clients WHERE id = ?').get(clientId) as any; return c ? `${c.first_name} ${c.last_name}`.trim() : ''; };
    const told = (list: ReportedClaim[]) => list.map((r) => ({ who: who(r.claim.client_id), claimNumber: r.claim.claim_number || '', headline: r.headline, paid: r.paid, patientOwes: r.patientOwes }));
    return {
      accepted: changed.accepted.length, rejected: changed.rejected.length,
      reports: reports.reports, paid: told(reports.paid), denied: told(reports.denied), left: told(reports.left), others: reports.others, reportProblem,
    };
  });

  // The payment reports kept so far, newest first.
  safeHandle('claims:paymentReports', () => {
    requireTier('pro');
    return db.prepare('SELECT id, payer, check_number, pay_date, total, received_at FROM payment_reports ORDER BY id DESC LIMIT 200').all();
  });

  // One report, claim by claim, in plain words. A claim PocketChart didn't make is listed too, so it can be posted by hand elsewhere.
  safeHandle('claims:paymentReport', (_event, id: number) => {
    requireTier('pro');
    const row = db.prepare('SELECT * FROM payment_reports WHERE id = ?').get(id) as any;
    if (!row) throw new Error('That payment report is no longer here.');
    auditLog({ actionType: 'payment_report_viewed', entityType: 'payment_report', entityId: id, detail: { checkNumber: row.check_number } });
    const payments = parse835(row.content).map((remit) => ({
      payer: remit.payer, checkNumber: remit.checkNumber, payDate: remit.payDate, method: remit.method, total: remit.total,
      claims: remit.claims.map((c) => {
        const mine = claimForReport(db, c);
        const client = mine && db.prepare('SELECT first_name, last_name FROM clients WHERE id = ?').get(mine.client_id) as any;
        return { claim: c, reading: readClaim(c, remit.payer), mismatch: mine ? reportMismatch(db, mine, c) : '', claimId: mine?.id || null, clientId: mine?.client_id || null, who: client ? `${client.first_name} ${client.last_name}`.trim() : '' };
      }),
    }));
    return { id: row.id, payer: row.payer, checkNumber: row.check_number, payDate: row.pay_date, total: row.total, receivedAt: row.received_at, payments };
  });

  safeHandle('claims:answer', (_event, claimId: number, answer: ClaimAnswer) => {
    requireTier('pro');
    const claim = answerClaim(db, claimId, answer);
    claimLog('claim_status_set', claim, { status: claim.status, paid: claim.paid_amount, patient: claim.patient_responsibility, codes: claim.rejection_codes });
    return claim;
  });

  safeHandle('claims:fixDenied', (_event, claimId: number, fix: { field?: DenialFixField; value?: string }) => {
    requireTier('pro');
    const claim = fixDeniedClaim(db, claimId, fix || {});
    claimLog('claim_fixed', claim, { field: fix?.field });
    return claim;
  });

  safeHandle('claims:undo', (_event, claimId: number) => {
    const claim = db.prepare('SELECT * FROM claims WHERE id = ?').get(claimId) as any;
    undoClaim(db, claimId);
    if (claim) claimLog('claim_undone', claim);
    return true;
  });

  // ── Clearinghouse ──

  safeHandle('clearinghouse:connect', async (_event, type: string, credentials: Record<string, string>) => {
    requireTier('pro');
    const result = await clearinghouseRouter.connect(type, credentials, db, encryptSecure);
    auditLog({ actionType: 'clearinghouse_connection_test', entityType: 'settings', entityId: 0, detail: { provider: type, success: result.success } });
    return result;
  });

  safeHandle('clearinghouse:getStatus', () => {
    const provider = clearinghouseRouter.isConfigured() ? clearinghouseRouter.getProvider() : null;
    return { connected: !!provider, testAccount: !!provider?.testAccount, accountNumber: provider?.envelope.senderId || '' };
  });

  safeHandle('clearinghouse:disconnect', () => {
    requireTier('pro');
    clearinghouseRouter.disconnect(db);
    auditLog({ actionType: 'clearinghouse_provider_removed', entityType: 'settings', entityId: 0, detail: {} });
    return true;
  });

  safeHandle('clearinghouse:findPayers', async (_event, name: string) => {
    requireTier('pro');
    if (String(name || '').trim().length < 2) throw new Error('Type at least 2 letters of the insurance name.');
    return clearinghouseRouter.getProvider().findPayers(String(name).trim());
  });

  // ── Eligibility Checks ──
  safeHandle('eligibilityChecks:listByClient', (_event, clientId: number) => {
    requireTier('pro');
    return db.prepare('SELECT * FROM eligibility_checks WHERE client_id = ? ORDER BY check_date DESC').all(clientId);
  });

  safeHandle('eligibilityChecks:getLatest', (_event, clientId: number) => {
    requireTier('pro');
    return db.prepare('SELECT * FROM eligibility_checks WHERE client_id = ? ORDER BY check_date DESC, id DESC LIMIT 1').get(clientId) || null;
  });

  // Asks the insurance, through the clearinghouse, whether the patient is covered today. Each check
  // is kept, the plan's refusals too, so the chart shows when coverage was checked and what it said.
  safeHandle('eligibilityChecks:run', async (_event, clientId: number) => {
    requireTier('pro');
    if (!clearinghouseRouter.isConfigured()) throw new Error('Connect Claim.MD in Settings > Electronic Claims to check coverage.');
    const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(clientId) as any;
    if (!client) throw new Error('Client not found');
    const practice = db.prepare('SELECT * FROM practice LIMIT 1').get() as any;
    const date = localToday();
    const request = coverageRequest({ client, practice, date });
    if ('missing' in request) throw new Error(`To check coverage, add ${request.missing.join(', ')}.`);
    const provider = clearinghouseRouter.getProvider();
    const answer = await provider.checkCoverage(request.fields);
    if (!answer.answered && !answer.refused) throw new Error(answer.message);
    const summary = answer.answered ? readCoverage(answer.root, client.insurance_payer || '') : { ...emptyCoverage(), status: 'refused' as const, message: answer.message };
    const row = db.prepare(`
      INSERT INTO eligibility_checks (client_id, payer_name, payer_id, check_date, service_date, status, message, summary, raw_response,
        plan_name, plan_type, coverage_active, copay_amount, coinsurance_percent, deductible_total, deductible_met,
        therapy_visits_allowed, therapy_visits_remaining, auth_required, benefit_period_start, benefit_period_end, parsed_benefits)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}')
    `).run(
      clientId, client.insurance_payer || '', client.insurance_payer_id || '', new Date().toISOString(), date, summary.status, summary.message,
      JSON.stringify(summary), answer.answered ? serializeXml(answer.root) : null,
      summary.otherPlan?.name || summary.planName || null, summary.planKind, summary.status === 'active' ? 1 : 0, summary.copay, summary.coinsurance,
      summary.deductible?.total ?? null,
      summary.deductible?.total != null && summary.deductible.left != null ? summary.deductible.total - summary.deductible.left : null,
      summary.visits?.perYear ?? null, summary.visits?.left ?? null, summary.mentionsAuth ? 1 : 0, summary.planStart || null, summary.planEnd || null,
    );
    auditLog({ actionType: 'coverage_checked', entityType: 'client', entityId: clientId, clientId, detail: { status: summary.status, payer: client.insurance_payer || '', testAccount: provider.testAccount } });
    return db.prepare('SELECT * FROM eligibility_checks WHERE id = ?').get(row.lastInsertRowid);
  });

  // ── Denial Codes ──
  safeHandle('denialCodes:lookup', (_event, code: string) => {
    return db.prepare('SELECT * FROM denial_codes WHERE code = ?').get(code) || null;
  });

  safeHandle('denialCodes:listCommon', () => {
    return db.prepare('SELECT * FROM denial_codes WHERE common_in_therapy = 1 ORDER BY code').all();
  });

  // ── Payers ──
  safeHandle('payers:list', () => {
    return db.prepare('SELECT * FROM payers ORDER BY name').all();
  });

  safeHandle('payers:create', (_event, data: any) => {
    const result = db.prepare(`
      INSERT INTO payers (name, edi_payer_id, clearinghouse, enrollment_required, enrollment_status, enrollment_date, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.name,
      data.edi_payer_id || '',
      data.clearinghouse || '',
      data.enrollment_required ? 1 : 0,
      data.enrollment_status || 'not_started',
      data.enrollment_date || null,
      data.notes || ''
    );
    return db.prepare('SELECT * FROM payers WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('payers:update', (_event, id: number, data: any) => {
    db.prepare(`
      UPDATE payers SET
        name = COALESCE(?, name),
        edi_payer_id = COALESCE(?, edi_payer_id),
        clearinghouse = COALESCE(?, clearinghouse),
        enrollment_required = COALESCE(?, enrollment_required),
        enrollment_status = COALESCE(?, enrollment_status),
        enrollment_date = COALESCE(?, enrollment_date),
        notes = COALESCE(?, notes)
      WHERE id = ?
    `).run(
      data.name,
      data.edi_payer_id,
      data.clearinghouse,
      data.enrollment_required !== undefined ? (data.enrollment_required ? 1 : 0) : null,
      data.enrollment_status,
      data.enrollment_date,
      data.notes,
      id
    );
    return db.prepare('SELECT * FROM payers WHERE id = ?').get(id);
  });

  safeHandle('payers:delete', (_event, id: number) => {
    const payer = db.prepare('SELECT name FROM payers WHERE id = ?').get(id) as any;
    db.prepare('DELETE FROM payers WHERE id = ?').run(id);
    auditLog({ actionType: 'payer_deleted', entityType: 'payer', entityId: id, detail: { name: payer?.name } });
    return true;
  });

  // ── Onboarding ──
  safeHandle('onboarding:getStatus', () => {
    const practice = db.prepare('SELECT name, npi FROM practice LIMIT 1').get() as any;
    const pinHash = db.prepare("SELECT value FROM settings WHERE key = 'pin_hash'").get() as any;
    const clientCount = (db.prepare('SELECT COUNT(*) as count FROM clients WHERE deleted_at IS NULL').get() as any)?.count || 0;
    const noteCount = (db.prepare('SELECT COUNT(*) as count FROM notes WHERE deleted_at IS NULL').get() as any)?.count || 0;
    const signedNoteCount = (db.prepare('SELECT COUNT(*) as count FROM notes WHERE signed_at IS NOT NULL AND deleted_at IS NULL').get() as any)?.count || 0;
    const lastBackup = db.prepare("SELECT value FROM settings WHERE key = 'last_backup_date'").get() as any;

    return {
      practiceSetUp: !!(practice?.name && practice?.npi),
      pinSet: !!pinHash?.value,
      hasClient: clientCount > 0,
      hasNote: noteCount > 0,
      hasSignedNote: signedNoteCount > 0,
      hasBackup: !!lastBackup?.value,
    };
  });

  // ── Audit Log ──
  safeHandle('auditLog:list', (_event, filters?: {
    entityType?: string;
    entityId?: number;
    clientId?: number;
    actionType?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
    offset?: number;
  }) => {
    let whereClause = ' WHERE 1=1';
    const params: any[] = [];

    if (filters?.entityType) {
      whereClause += ' AND entity_type = ?';
      params.push(filters.entityType);
    }
    if (filters?.entityId) {
      whereClause += ' AND entity_id = ?';
      params.push(filters.entityId);
    }
    if (filters?.clientId) {
      whereClause += ' AND client_id = ?';
      params.push(filters.clientId);
    }
    if (filters?.actionType) {
      whereClause += ' AND action_type = ?';
      params.push(filters.actionType);
    }
    if (filters?.startDate) {
      whereClause += ' AND created_at >= ?';
      params.push(filters.startDate);
    }
    if (filters?.endDate) {
      whereClause += ' AND created_at <= ?';
      params.push(filters.endDate);
    }

    // Total count for pagination
    const countRow = db.prepare('SELECT COUNT(*) as total FROM audit_log' + whereClause).get(...params) as any;
    const total = countRow?.total || 0;

    let query = `SELECT audit_log.*,
        (SELECT TRIM(COALESCE(c.first_name, '') || ' ' || COALESCE(c.last_name, '')) FROM clients c WHERE c.id = audit_log.client_id) AS client_name
      FROM audit_log` + whereClause + ' ORDER BY created_at DESC, id DESC';

    const limit = filters?.limit || 50;
    query += ' LIMIT ?';
    params.push(limit);

    if (filters?.offset) {
      query += ' OFFSET ?';
      params.push(filters.offset);
    }

    const rows = db.prepare(query).all(...params);
    return { rows, total };
  });

  safeHandle('auditLog:create', (_event, data: {
    entityType: string;
    entityId?: number;
    action: string;
    oldValues?: any;
    newValues?: any;
    clientId?: number;
    amount?: number;
    description?: string;
  }) => {
    const result = db.prepare(`
      INSERT INTO audit_log (entity_type, entity_id, action, old_values, new_values, client_id, amount, description)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.entityType,
      data.entityId || null,
      data.action,
      data.oldValues ? JSON.stringify(data.oldValues) : null,
      data.newValues ? JSON.stringify(data.newValues) : null,
      data.clientId || null,
      data.amount || null,
      data.description || null
    );
    return db.prepare('SELECT * FROM audit_log WHERE id = ?').get(result.lastInsertRowid);
  });

  // Log warning dismissals from renderer (uses the proper hash-chained auditLog helper)
  safeHandle('auditLog:logWarningDismissal', (_event, data: {
    actionType: string;
    detail: Record<string, any>;
  }) => {
    auditLog({
      actionType: data.actionType,
      entityType: 'system',
      entityId: null,
      detail: data.detail,
    });
    return true;
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Data Integrity Checks ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('integrity:runCheck', () => {
    const results = {
      notes: 0,
      evaluations: 0,
      tamperedNotes: [] as number[],
      tamperedEvals: [] as number[],
    };

    // Check signed notes
    const signedNotes = db.prepare(
      'SELECT id, content_hash, subjective, objective, assessment, plan FROM notes WHERE signed_at IS NOT NULL AND content_hash IS NOT NULL AND deleted_at IS NULL'
    ).all() as any[];
    for (const note of signedNotes) {
      const expected = computeContentHash({
        subjective: note.subjective,
        objective: note.objective,
        assessment: note.assessment,
        plan: note.plan,
      });
      if (expected !== note.content_hash) {
        results.tamperedNotes.push(note.id);
        auditLog({
          actionType: 'integrity_violation_detected',
          entityType: 'note',
          entityId: note.id,
          detail: { expected_hash: note.content_hash, actual_hash: expected },
        });
      }
      results.notes++;
    }

    // Check signed evaluations
    const signedEvals = db.prepare(
      'SELECT id, content_hash, content FROM evaluations WHERE signed_at IS NOT NULL AND content_hash IS NOT NULL AND deleted_at IS NULL'
    ).all() as any[];
    for (const ev of signedEvals) {
      const expected = computeContentHash(JSON.parse(ev.content || '{}'));
      if (expected !== ev.content_hash) {
        results.tamperedEvals.push(ev.id);
        auditLog({
          actionType: 'integrity_violation_detected',
          entityType: 'evaluation',
          entityId: ev.id,
          detail: { expected_hash: ev.content_hash, actual_hash: expected },
        });
      }
      results.evaluations++;
    }

    return results;
  });

  safeHandle('integrity:verifyAuditChain', () => {
    const entries = db.prepare(
      'SELECT id, entry_hash, action_type, entity_type, entity_id, client_id, timestamp FROM audit_log WHERE entry_hash IS NOT NULL ORDER BY id ASC'
    ).all() as any[];

    if (entries.length === 0) return { intact: true, checked: 0 };

    let previousHash = 'GENESIS';
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const entryContent = JSON.stringify({
        actionType: entry.action_type,
        entityType: entry.entity_type,
        entityId: entry.entity_id ?? null,
        clientId: entry.client_id ?? null,
        timestamp: entry.timestamp,
      });
      const expectedHash = crypto.createHash('sha256')
        .update(previousHash + entryContent)
        .digest('hex');

      if (expectedHash !== entry.entry_hash) {
        return {
          intact: false,
          checked: entries.length,
          breakAtId: entry.id,
          breakAtIndex: i,
        };
      }
      previousHash = entry.entry_hash;
    }

    return { intact: true, checked: entries.length };
  });

  safeHandle('integrity:startupCheck', () => {
    const timestamp = new Date().toISOString();

    // 1. Always run quick_check
    const quickCheckResult = runQuickCheck();
    const quickCheckPassed = quickCheckResult === 'ok';

    auditLog({
      actionType: quickCheckPassed ? 'integrity_quick_check_passed' : 'integrity_quick_check_failed',
      entityType: 'system',
      detail: { result: quickCheckResult },
    });

    // 2. Run full integrity_check if >7 days since last run (or never run)
    let fullCheckPassed: boolean | undefined;
    let fullCheckResult: string | undefined;
    let fullCheckRan = false;

    const lastFullCheck = getSetting('last_integrity_check');
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const shouldRunFull = !lastFullCheck || (Date.now() - new Date(lastFullCheck).getTime()) > sevenDaysMs;

    if (shouldRunFull) {
      fullCheckResult = runIntegrityCheck();
      fullCheckPassed = fullCheckResult === 'ok';
      fullCheckRan = true;

      auditLog({
        actionType: fullCheckPassed ? 'integrity_full_check_passed' : 'integrity_full_check_failed',
        entityType: 'system',
        detail: { result: fullCheckResult },
      });

      // Update last check timestamp
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('last_integrity_check', ?)").run(timestamp);
    }

    return {
      quickCheckPassed,
      quickCheckResult,
      fullCheckPassed,
      fullCheckResult,
      fullCheckRan,
      timestamp,
    };
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Restore & Import (Post-DB) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('restore:getCurrentSummary', () => {
    return getCurrentDbSummary();
  });

  safeHandle('restore:getPendingRecoveryKey', () => {
    const tempKeyPath = path.join(getDataPath(), '.pending_recovery_key');
    try {
      if (fs.existsSync(tempKeyPath)) {
        return fs.readFileSync(tempKeyPath, 'utf-8');
      }
    } catch {}
    return null;
  });

  safeHandle('restore:clearPendingRecoveryKey', () => {
    const tempKeyPath = path.join(getDataPath(), '.pending_recovery_key');
    try {
      if (fs.existsSync(tempKeyPath)) {
        fs.unlinkSync(tempKeyPath);
      }
    } catch {}
  });

  safeHandle('restore:getBackupClients', (_event, filePath: string, passphrase: string) => {
    let tempDir: string | null = null;
    try {
      const extracted = extractBackupArchive(filePath);
      tempDir = extracted.tempDir;

      const masterKeyHex = resolveBackupKey(extracted, passphrase);

      const clients = getBackupClients(extracted.dbPath, masterKeyHex);

      // Also get basic backup info
      const stats = fs.statSync(filePath);
      const vResult = validateBackupFile(extracted.dbPath, masterKeyHex);

      return {
        clients,
        backupInfo: {
          filePath,
          fileModified: stats.mtime.toISOString(),
          schemaVersion: vResult.schemaVersion,
        },
      };
    } catch (err: any) {
      return { error: err.message || 'Failed to read backup clients' };
    } finally {
      cleanupTempDir(tempDir);
    }
  });

  safeHandle('restore:importClients', (_event, filePath: string, passphrase: string, clientIds: number[]) => {
    let tempDir: string | null = null;
    try {
      const extracted = extractBackupArchive(filePath, true);
      tempDir = extracted.tempDir;

      const masterKeyHex = resolveBackupKey(extracted, passphrase);

      const result = importSelectedClients(extracted.dbPath, masterKeyHex, clientIds, extracted.filesDir);

      if (result.success) {
        auditLog({
          actionType: 'client_import_from_backup',
          entityType: 'system',
          detail: {
            source: filePath,
            clientsImported: result.clients,
            notesImported: result.notes,
            evalsImported: result.evaluations,
            goalsImported: result.goals,
          },
        });
      }

      return result;
    } catch (err: any) {
      return {
        success: false,
        clients: 0, notes: 0, evaluations: 0, goals: 0, appointments: 0,
        documents: 0, documentFilesMissing: 0, invoices: 0, payments: 0, entities: 0,
        warnings: [`Import failed: ${err.message || 'Unknown error'}`],
      };
    } finally {
      cleanupTempDir(tempDir);
    }
  });

  // Settings restore — triggers app restart
  safeHandle('restore:executeFromSettings', async (_event, filePath: string, passphrase: string) => {
    let tempDir: string | null = null;
    let closed = false;
    try {
      const extracted = extractBackupArchive(filePath, true);
      tempDir = extracted.tempDir;

      const masterKeyHex = resolveBackupKey(extracted, passphrase);

      assertRestorable(extracted.dbPath, masterKeyHex);

      // Auto-backup current DB. If that fails, stop: nothing has been replaced yet.
      const currentDbPath = path.join(getDataPath(), 'pocketchart.db');
      if (fs.existsSync(currentDbPath)) {
        const backupName = `pocketchart_pre_restore_backup_${Date.now()}.db`;
        snapshotDatabase(path.join(getDataPath(), backupName));
      }

      // Close, restore, replace keystore
      closed = true;
      closeDatabase();
      restoreFullDatabase(extracted.dbPath);
      const files = restoreBackupFiles(extracted.filesDir);
      if (masterKeyHex) {
        // Store recovery key in a temp file so it can be shown after restart
        const recoveryKey = replaceKeystoreForRestore(masterKeyHex, passphrase);
        const tempKeyPath = path.join(getDataPath(), '.pending_recovery_key');
        fs.writeFileSync(tempKeyPath, recoveryKey, 'utf-8');
      }

      auditLog({
        actionType: 'database_restored_from_settings',
        entityType: 'system',
        detail: { source: filePath, filesAdded: files.filesAdded, filesProblem: files.filesProblem },
      });

      // Schedule restart
      setTimeout(() => {
        app.relaunch();
        app.exit(0);
      }, 500);

      return { success: true };
    } catch (err: any) {
      if (closed) {
        // The database is closed, so nothing in this window can save any more: restart on the data in place.
        setTimeout(() => {
          app.relaunch();
          app.exit(0);
        }, 6000);
        return { success: false, error: `${err.message || 'Restore failed'}. PocketChart will restart in a few seconds.` };
      }
      return { success: false, error: err.message || 'Restore failed' };
    } finally {
      cleanupTempDir(tempDir);
    }
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Contracted Entities (Pro Only) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('contractedEntities:list', () => {
    requireTier('pro');
    return db.prepare('SELECT * FROM contracted_entities WHERE deleted_at IS NULL ORDER BY name').all();
  });

  safeHandle('contractedEntities:get', (_event, id: number) => {
    requireTier('pro');
    return db.prepare('SELECT * FROM contracted_entities WHERE id = ? AND deleted_at IS NULL').get(id);
  });

  safeHandle('contractedEntities:create', (_event, data: any) => {
    requireTier('pro');
    const result = db.prepare(`
      INSERT INTO contracted_entities (name, contact_name, contact_last_name, contact_email, contact_phone, additional_emails,
        billing_address_street, billing_address_city, billing_address_state, billing_address_zip,
        default_note_type, notes, requires_notes, billing_cycle, billing_day, invoice_columns,
        baa_on_file, baa_signed_date, cancellation_fee, no_show_fee, goals_on_every_note, default_cpt_code, is_w2)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.name, data.contact_name || '', data.contact_last_name || '', data.contact_email || '', data.contact_phone || '',
      data.additional_emails || '',
      data.billing_address_street || '', data.billing_address_city || '',
      data.billing_address_state || '', data.billing_address_zip || '',
      data.default_note_type || 'soap', data.notes || '',
      data.requires_notes ? 1 : 0, data.billing_cycle || 'monthly', data.billing_day || 1,
      data.invoice_columns ?? null,
      data.baa_on_file ? 1 : 0, data.baa_signed_date ?? null,
      data.cancellation_fee ?? null, data.no_show_fee ?? null,
      data.goals_on_every_note ? 1 : 0,
      (data.default_cpt_code || '').trim(),
      data.is_w2 ? 1 : 0
    );
    return db.prepare('SELECT * FROM contracted_entities WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('contractedEntities:update', (_event, id: number, data: any) => {
    requireTier('pro');
    const fields: string[] = [];
    const values: any[] = [];
    const allowed = ['name', 'contact_name', 'contact_last_name', 'contact_email', 'contact_phone', 'additional_emails',
      'billing_address_street', 'billing_address_city', 'billing_address_state', 'billing_address_zip',
      'default_note_type', 'notes', 'requires_notes', 'billing_cycle', 'billing_day', 'invoice_columns',
      'baa_on_file', 'baa_signed_date', 'cancellation_fee', 'no_show_fee', 'goals_on_every_note', 'default_cpt_code', 'is_w2'];
    for (const key of allowed) {
      if (data[key] !== undefined) {
        fields.push(`${key} = ?`);
        values.push(key === 'requires_notes' || key === 'baa_on_file' || key === 'goals_on_every_note' || key === 'is_w2' ? (data[key] ? 1 : 0) : data[key]);
      }
    }
    if (fields.length === 0) throw new Error('No fields to update');
    fields.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);
    const wasW2 = data.is_w2 !== undefined ? !!(db.prepare('SELECT is_w2 FROM contracted_entities WHERE id = ?').get(id) as any)?.is_w2 : false;
    db.prepare(`UPDATE contracted_entities SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    if (data.is_w2 !== undefined && wasW2 !== !!data.is_w2) {
      auditLog({ actionType: data.is_w2 ? 'entity_marked_w2' : 'entity_unmarked_w2', entityType: 'contracted_entity', entityId: id });
    }
    return db.prepare('SELECT * FROM contracted_entities WHERE id = ?').get(id);
  });

  safeHandle('contractedEntities:delete', (_event, id: number) => {
    requireTier('pro');
    const entity = db.prepare('SELECT name FROM contracted_entities WHERE id = ?').get(id) as any;
    db.prepare("UPDATE contracted_entities SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
    auditLog({ actionType: 'entity_deleted', entityType: 'contracted_entity', entityId: id, detail: { name: entity?.name } });
    return true;
  });

  // Entity Fee Schedules
  safeHandle('contractedEntities:listFeeSchedule', (_event, entityId: number) => {
    requireTier('pro');
    return db.prepare('SELECT * FROM entity_fee_schedules WHERE entity_id = ? AND deleted_at IS NULL ORDER BY service_type').all(entityId);
  });

  safeHandle('contractedEntities:createFeeScheduleEntry', (_event, data: any) => {
    requireTier('pro');
    const result = db.prepare(`
      INSERT INTO entity_fee_schedules (entity_id, service_type, cpt_code, description, default_rate, unit, effective_date, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(data.entity_id, data.service_type, data.cpt_code || '', data.description || '', data.default_rate,
      data.unit || 'per_visit', data.effective_date || '', data.notes || '');
    return db.prepare('SELECT * FROM entity_fee_schedules WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('contractedEntities:updateFeeScheduleEntry', (_event, id: number, data: any) => {
    requireTier('pro');
    const fields: string[] = [];
    const values: any[] = [];
    const allowed = ['service_type', 'cpt_code', 'description', 'default_rate', 'unit', 'effective_date', 'notes'];
    for (const key of allowed) {
      if (data[key] !== undefined) {
        fields.push(`${key} = ?`);
        values.push(data[key]);
      }
    }
    if (fields.length === 0) throw new Error('No fields to update');
    values.push(id);
    db.prepare(`UPDATE entity_fee_schedules SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return db.prepare('SELECT * FROM entity_fee_schedules WHERE id = ?').get(id);
  });

  safeHandle('contractedEntities:deleteFeeScheduleEntry', (_event, id: number) => {
    requireTier('pro');
    db.prepare("UPDATE entity_fee_schedules SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
    return true;
  });

  // List appointments for a contracted entity (for invoicing view).
  // NOTE: An appointment is only "invoiced" if its contract_invoice_id points at a
  // LIVE (non-soft-deleted) invoice. We coalesce stale FKs to NULL in the SELECT so
  // the UI never has to know the difference, and the filter conditions stay simple.
  safeHandle('contractedEntities:listAppointments', (_event, entityId: number, filters?: { startDate?: string; endDate?: string; invoiced?: boolean }) => {
    requireTier('pro');
    let query = `
      SELECT a.*,
        CASE WHEN i.id IS NOT NULL AND i.deleted_at IS NULL
             THEN a.contract_invoice_id
             ELSE NULL END as contract_invoice_id,
        c.first_name, c.last_name, c.discipline as client_discipline,
        e.name as entity_name, e.requires_notes as entity_requires_notes
      FROM appointments a
      LEFT JOIN invoices i ON i.id = a.contract_invoice_id
      LEFT JOIN clients c ON a.client_id = c.id AND c.deleted_at IS NULL
      LEFT JOIN contracted_entities e ON a.entity_id = e.id
      WHERE a.deleted_at IS NULL AND a.entity_id = ?
    `;
    const params: any[] = [entityId];
    if (filters?.startDate) { query += ' AND a.scheduled_date >= ?'; params.push(filters.startDate); }
    if (filters?.endDate)   { query += ' AND a.scheduled_date <= ?'; params.push(filters.endDate); }
    // Treat appointments linked to soft-deleted invoices as uninvoiced.
    if (filters?.invoiced === false) { query += ' AND (a.contract_invoice_id IS NULL OR i.deleted_at IS NOT NULL)'; }
    if (filters?.invoiced === true)  { query += ' AND a.contract_invoice_id IS NOT NULL AND i.deleted_at IS NULL'; }
    query += ' ORDER BY a.scheduled_date DESC, a.scheduled_time';
    return db.prepare(query).all(...params);
  });

  // Generate an invoice from a set of contractor appointments
  safeHandle('contractedEntities:createInvoiceFromAppointments', (_event, entityId: number, appointmentIds: number[], invoiceDate: string, dueDate?: string, noteIds: number[] = []) => {
    requireTier('pro');
    refuseW2Invoice(entityId);
    refuseW2Visits(noteIds, appointmentIds);
    if (!appointmentIds.length && !noteIds.length) throw new Error('No appointments selected');
    const onLiveInvoice = db.prepare(`
      SELECT i.invoice_number FROM invoices i LEFT JOIN invoice_items ii ON ii.invoice_id = i.id
      WHERE i.deleted_at IS NULL AND i.status != 'void' AND (ii.appointment_id = ? OR ii.note_id = ? OR i.id = ?) LIMIT 1
    `);

    const appts = appointmentIds.map((id) =>
      db.prepare('SELECT * FROM appointments WHERE id = ? AND entity_id = ? AND deleted_at IS NULL').get(id, entityId) as any
    ).filter(Boolean);

    const entityFee = db.prepare('SELECT default_rate FROM entity_fee_schedules WHERE entity_id = ? AND cpt_code = ? AND deleted_at IS NULL');
    const noteRate = (n: any): number => n ? n.rate_override || (entityFee.get(entityId, n.cpt_code || '') as any)?.default_rate || n.charge_amount || 0 : 0;
    for (const a of appts) {
      const taken = onLiveInvoice.get(a.id, a.note_id ?? null, a.contract_invoice_id ?? null) as any;
      if (taken) throw new Error(`The visit on ${a.scheduled_date} is already on invoice ${taken.invoice_number}.`);
      // No rate saved on the appointment: use the note's, the same amount Billing shows.
      if (!a.entity_rate && a.note_id) a.entity_rate = noteRate(db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(a.note_id));
    }
    // A signed note for this agency that was written without an appointment is a visit too.
    const looseNotes = noteIds.map((id) => db.prepare('SELECT * FROM notes WHERE id = ? AND entity_id = ? AND deleted_at IS NULL').get(id, entityId) as any)
      .filter((n) => n && !onLiveInvoice.get(null, n.id, null));
    for (const n of looseNotes) {
      const c = n.client_id ? db.prepare('SELECT first_name, last_name FROM clients WHERE id = ?').get(n.client_id) as any : null;
      appts.push({
        id: null, loose_note_id: n.id, note_id: n.id, status: 'completed', scheduled_date: n.date_of_service,
        patient_name: n.patient_name || (c ? `${c.first_name} ${c.last_name}`.trim() : ''),
        entity_rate: noteRate(n),
      });
    }

    if (!appts.length) throw new Error('No valid appointments found');

    // Cancelled / no-show visits bill the contract's flat fee (or $0), not the service rate.
    const entityRow = db.prepare('SELECT cancellation_fee, no_show_fee, default_cpt_code FROM contracted_entities WHERE id = ?').get(entityId) as any;
    const effRate = (a: any): number =>
      a.status === 'cancelled' ? (entityRow?.cancellation_fee ?? 0)
      : a.status === 'no-show' ? (entityRow?.no_show_fee ?? 0)
      : (a.entity_rate || 0);

    const total = appts.reduce((sum: number, a: any) => sum + effRate(a), 0);

    // Generate a unique contractor invoice number: PC-<year>-<seq>.
    // Base the sequence on the highest existing PC-<year>-* number — NOT on the
    // single latest invoice, whose trailing digits are unreliable (client invoices
    // use an INV-YYYYMM-NNN scheme whose counter resets monthly). Soft-deleted rows
    // still reserve their number via the UNIQUE index, so scan ALL rows, and bump
    // past any collision as a safety net against legacy/duplicate data.
    const prefix = `PC-${new Date().getFullYear()}-`;
    const lastPc = db.prepare(
      `SELECT invoice_number FROM invoices WHERE invoice_number LIKE ?
       ORDER BY CAST(substr(invoice_number, ?) AS INTEGER) DESC LIMIT 1`
    ).get(`${prefix}%`, prefix.length + 1) as any;
    let nextNum = 1;
    if (lastPc?.invoice_number) {
      const m = lastPc.invoice_number.match(/(\d+)$/);
      if (m) nextNum = parseInt(m[1], 10) + 1;
    }
    let invoiceNumber = `${prefix}${String(nextNum).padStart(4, '0')}`;
    const numberExists = db.prepare('SELECT 1 FROM invoices WHERE invoice_number = ?');
    while (numberExists.get(invoiceNumber)) {
      nextNum += 1;
      invoiceNumber = `${prefix}${String(nextNum).padStart(4, '0')}`;
    }

    // Default the service period to the calendar month(s) the sessions fall in. Whole-month
    // bounds (1st → last day) so a typical monthly batch reads "May 2026"; editable afterward.
    const svcDates = appts.map((a: any) => a.scheduled_date).filter(Boolean).sort();
    let periodStart: string | null = null;
    let periodEnd: string | null = null;
    if (svcDates.length) {
      const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
      const monthEnd = (d: string) => {
        const y = parseInt(d.slice(0, 4), 10);
        const mo = parseInt(d.slice(5, 7), 10);
        const lastDay = new Date(y, mo, 0).getDate(); // day 0 of next month = last day of this one
        return `${d.slice(0, 7)}-${String(lastDay).padStart(2, '0')}`;
      };
      periodStart = monthStart(svcDates[0]);
      periodEnd = monthEnd(svcDates[svcDates.length - 1]);
    }

    const result = db.prepare(`
      INSERT INTO invoices (entity_id, invoice_number, invoice_date, due_date, subtotal, discount_amount, total_amount, status, notes, service_period_start, service_period_end)
      VALUES (?, ?, ?, ?, ?, 0, ?, 'draft', '', ?, ?)
    `).run(entityId, invoiceNumber, invoiceDate, dueDate || null, total, total, periodStart, periodEnd);
    const invoiceId = result.lastInsertRowid;

    const insertItem = db.prepare(`
      INSERT INTO invoice_items (invoice_id, appointment_id, note_id, description, cpt_code, service_date, units, unit_price, amount)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    // The visit's note CPT wins (it may have been changed per visit); else the patient's
    // own code; else the contract's code.
    const noteCpt = db.prepare("SELECT cpt_code FROM notes WHERE id = ? AND deleted_at IS NULL");
    const patientCpt = db.prepare("SELECT default_cpt_code FROM contractor_patients WHERE id = ?");

    for (const appt of appts) {
      const patientLabel = appt.patient_name?.trim() || '';
      const rate = effRate(appt);
      const isFeeOnly = appt.status === 'cancelled' || appt.status === 'no-show';
      const cpt = isFeeOnly ? '' : ((appt.note_id ? (noteCpt.get(appt.note_id) as any)?.cpt_code : '')
        || (appt.contractor_patient_id ? (patientCpt.get(appt.contractor_patient_id) as any)?.default_cpt_code : '')
        || entityRow?.default_cpt_code || '');
      insertItem.run(invoiceId, appt.id, appt.loose_note_id ?? null, patientLabel, cpt, appt.scheduled_date, rate, rate);
    }

    // Mark appointments as invoiced
    const updateAppt = db.prepare('UPDATE appointments SET contract_invoice_id = ? WHERE id = ?');
    for (const appt of appts) { if (appt.id) updateAppt.run(invoiceId, appt.id); }

    return db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Contractor Patients (Pro Only) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('contractorPatients:list', (_event, entityId: number) => {
    requireTier('pro');
    return db.prepare('SELECT * FROM contractor_patients WHERE entity_id = ? AND deleted_at IS NULL ORDER BY name ASC').all(entityId);
  });

  // Cross-cutting view: all contractor patients in the system, joined with their entity
  // name + visit stats.
  //
  // VISIT DEFINITION: a past (or today) appointment that's not cancelled/no-show/tentative. The
  // date alone is the signal "did they show up" — we don't require status='completed'
  // (most contractor visits get billed without attaching a per-visit note, so they
  // stay in 'scheduled' status forever) and we don't require an invoice (the appt
  // happened whether you've billed it yet or not). This matches the user's mental
  // model: "person came to a session = visit".
  //
  // UPCOMING DEFINITION: future appointment still Scheduled or Confirmed. Today's
  // appointments fall in 'visit', not 'upcoming'.
  safeHandle('contractorPatients:listAll', () => {
    requireTier('pro');
    return db.prepare(`
      SELECT
        cp.*,
        e.name as entity_name,
        (
          SELECT MAX(a.scheduled_date)
          FROM appointments a
          WHERE a.contractor_patient_id = cp.id
            AND a.deleted_at IS NULL
            AND a.status NOT IN ('cancelled', 'no-show', 'tentative')
            AND a.scheduled_date <= date('now', 'localtime')
        ) as last_visit_date,
        (
          SELECT COUNT(*)
          FROM appointments a
          WHERE a.contractor_patient_id = cp.id
            AND a.deleted_at IS NULL
            AND a.status NOT IN ('cancelled', 'no-show', 'tentative')
            AND a.scheduled_date <= date('now', 'localtime')
        ) as visit_count,
        (
          SELECT COUNT(*)
          FROM appointments a
          WHERE a.contractor_patient_id = cp.id
            AND a.deleted_at IS NULL
            AND a.status IN ('scheduled', 'confirmed')
            AND a.scheduled_date > date('now', 'localtime')
        ) as upcoming_count
      FROM contractor_patients cp
      LEFT JOIN contracted_entities e ON cp.entity_id = e.id
      WHERE cp.deleted_at IS NULL
      ORDER BY cp.name ASC
    `).all();
  });

  safeHandle('contractorPatients:get', (_event, id: number) => {
    requireTier('pro');
    return db.prepare('SELECT * FROM contractor_patients WHERE id = ? AND deleted_at IS NULL').get(id);
  });

  safeHandle('contractorPatients:create', (_event, data: any) => {
    requireTier('pro');
    const result = db.prepare(`
      INSERT INTO contractor_patients (entity_id, name, phone, address, dob, mrn, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(data.entity_id, data.name || '', data.phone || '', data.address || '', data.dob || '', data.mrn || '', data.notes || '');
    return db.prepare('SELECT * FROM contractor_patients WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('contractorPatients:update', (_event, id: number, data: any) => {
    requireTier('pro');
    const allowed = ['name', 'phone', 'address', 'dob', 'mrn', 'notes', 'default_cpt_code'];
    const fields = Object.keys(data).filter(k => allowed.includes(k));
    if (!fields.length) throw new Error('No valid fields to update');
    const set = fields.map(f => `${f} = ?`).join(', ');
    db.prepare(`UPDATE contractor_patients SET ${set} WHERE id = ?`).run(...fields.map(f => data[f]), id);
    return db.prepare('SELECT * FROM contractor_patients WHERE id = ?').get(id);
  });

  safeHandle('contractorPatients:delete', (_event, id: number) => {
    requireTier('pro');
    db.prepare('UPDATE contractor_patients SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
    return true;
  });

  // ── Contractor Notes — thin wrappers over the notes table ──

  safeHandle('contractorNotes:list', (_event, contractorPatientId: number) => {
    requireTier('pro');
    return db.prepare(`
      SELECT n.*, cp.name as contractor_patient_name, e.name as entity_name
      FROM notes n
      LEFT JOIN contractor_patients cp ON n.contractor_patient_id = cp.id
      LEFT JOIN contracted_entities e ON n.entity_id = e.id
      WHERE n.contractor_patient_id = ? AND n.deleted_at IS NULL
      ORDER BY n.date_of_service DESC
    `).all(contractorPatientId);
  });

  // One contract note with its patient and agency names. Get, create and update all return
  // this, so the note page keeps showing the names after an autosave.
  const contractorNoteById = (id: number | bigint) => db.prepare(`
      SELECT n.*, cp.name as contractor_patient_name, e.name as entity_name
      FROM notes n
      LEFT JOIN contractor_patients cp ON n.contractor_patient_id = cp.id
      LEFT JOIN contracted_entities e ON n.entity_id = e.id
      WHERE n.id = ? AND n.deleted_at IS NULL
    `).get(id);

  safeHandle('contractorNotes:get', (_event, id: number) => {
    requireTier('pro');
    return contractorNoteById(id);
  });

  safeHandle('contractorNotes:create', (_event, data: any) => {
    requireTier('pro');
    const noteType = ['evaluation', 'discharge'].includes(data.note_type) ? data.note_type : 'soap';
    const result = db.prepare(`
      INSERT INTO notes (contractor_patient_id, entity_id, patient_name, date_of_service, time_in, time_out,
        extra_time_segments,
        subjective, objective, assessment, plan, medical_history, interventions_provided,
        long_term_goals, short_term_goals, session_goals,
        note_type, discharge_data, signed_at, signature_typed, cpt_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.contractor_patient_id || null,
      data.entity_id || null,
      data.patient_name || '',
      data.date_of_service,
      data.time_in || null,
      data.time_out || null,
      data.extra_time_segments || '',
      data.subjective || '',
      data.objective || '',
      data.assessment || '',
      data.plan || '',
      data.medical_history || '',
      data.interventions_provided || '',
      data.long_term_goals || '',
      data.short_term_goals || '',
      data.session_goals || '',
      noteType,
      data.discharge_data || '',
      data.signed_at || null,
      data.signature_typed || '',
      // CPT: what the note sent, else this patient's own code, else the contract's required code.
      (data.cpt_code ?? '') || (data.contractor_patient_id
        ? ((db.prepare('SELECT default_cpt_code FROM contractor_patients WHERE id = ?').get(data.contractor_patient_id) as any)?.default_cpt_code || '')
        : '') || (data.entity_id
        ? ((db.prepare('SELECT default_cpt_code FROM contracted_entities WHERE id = ?').get(data.entity_id) as any)?.default_cpt_code || '')
        : '')
    );
    // Link note back to appointment if provided
    if (data.appointment_id) {
      db.prepare('UPDATE appointments SET note_id = ? WHERE id = ?').run(result.lastInsertRowid, data.appointment_id);
    }
    return contractorNoteById(result.lastInsertRowid);
  });

  safeHandle('contractorNotes:update', (_event, id: number, data: any) => {
    requireTier('pro');
    const allowed = ['subjective', 'objective', 'assessment', 'plan', 'time_in', 'time_out', 'extra_time_segments', 'signed_at', 'signature_typed', 'patient_name', 'medical_history', 'interventions_provided', 'long_term_goals', 'short_term_goals', 'session_goals', 'note_type', 'discharge_data', 'cpt_code'];
    const fields = Object.keys(data).filter(k => allowed.includes(k));
    if (!fields.length) throw new Error('No valid fields to update');
    const set = fields.map(f => `${f} = ?`).join(', ') + ', updated_at = CURRENT_TIMESTAMP';
    db.prepare(`UPDATE notes SET ${set} WHERE id = ?`).run(...fields.map(f => data[f]), id);
    return contractorNoteById(id);
  });

  // Compute episode-summary defaults for a contractor discharge from existing history:
  // attended (completed) visit count, first visit / last visit dates, and discipline.
  safeHandle('contractorNotes:dischargeDefaults', (_event, contractorPatientId: number) => {
    requireTier('pro');
    if (!contractorPatientId) return { total_visits: 0, start_of_care: '', last_visit: '', discipline: '' };
    const completed = db.prepare(
      "SELECT scheduled_date AS d FROM appointments WHERE contractor_patient_id = ? AND status = 'completed' AND scheduled_date IS NOT NULL"
    ).all(contractorPatientId) as Array<{ d: string }>;
    // Documented visits (notes) as a fallback source of dates / count when appts aren't marked completed.
    const noteRows = db.prepare(
      "SELECT date_of_service AS d FROM notes WHERE contractor_patient_id = ? AND deleted_at IS NULL AND note_type != 'discharge' AND date_of_service IS NOT NULL"
    ).all(contractorPatientId) as Array<{ d: string }>;

    const apptDates = completed.map(r => r.d).filter(Boolean).sort();
    const noteDates = noteRows.map(r => r.d).filter(Boolean).sort();
    const allDates = [...apptDates, ...noteDates].sort();

    // Prefer completed-appointment count as the true attended-visit tally; fall back to note count.
    const total_visits = apptDates.length > 0 ? apptDates.length : noteDates.length;
    const start_of_care = allDates[0] || '';
    const last_visit = allDates.length ? allDates[allDates.length - 1] : '';

    const practice = db.prepare('SELECT discipline FROM practice WHERE id = 1').get() as any;
    return { total_visits, start_of_care, last_visit, discipline: practice?.discipline || '' };
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Entity Documents (Pro Only) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('entityDocuments:list', (_event, entityId: number) => {
    requireTier('pro');
    return db.prepare('SELECT * FROM entity_documents WHERE entity_id = ? AND deleted_at IS NULL ORDER BY uploaded_at DESC').all(entityId);
  });

  safeHandle('entityDocuments:upload', async (_event, data: { entityId: number; category?: string; appointmentId?: number }) => {
    requireTier('pro');
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: data.category === 'route_sheet' ? 'Upload Route Sheet' : 'Upload Agency Document',
      properties: ['openFile'],
      filters: [
        { name: 'Documents', extensions: ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'txt'] },
      ],
    });
    if (canceled || !filePaths?.length) return null;

    const sourcePath = filePaths[0];
    const originalName = path.basename(sourcePath);
    const ext = path.extname(originalName);
    const filename = `entity_${data.entityId}_${uuidv4()}${ext}`;
    const docsDir = path.join(getDataPath(), 'entity_documents');
    fs.mkdirSync(docsDir, { recursive: true });
    const destPath = path.join(docsDir, filename);
    fs.copyFileSync(sourcePath, destPath);

    const result = db.prepare(`
      INSERT INTO entity_documents (entity_id, filename, original_name, file_path, category, notes, appointment_id)
      VALUES (?, ?, ?, ?, ?, '', ?)
    `).run(data.entityId, filename, originalName, destPath, data.category || 'other', data.appointmentId ?? null);
    return db.prepare('SELECT * FROM entity_documents WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('entityDocuments:uploadFromPath', (_event, data: { entityId: number; filePath: string; category?: string; appointmentId?: number }) => {
    requireTier('pro');
    checkDroppedFile(data.filePath);
    const sourcePath = data.filePath;
    const originalName = path.basename(sourcePath);
    const ext = path.extname(originalName);
    const filename = `entity_${data.entityId}_${uuidv4()}${ext}`;
    const docsDir = path.join(getDataPath(), 'entity_documents');
    fs.mkdirSync(docsDir, { recursive: true });
    const destPath = path.join(docsDir, filename);
    fs.copyFileSync(sourcePath, destPath);

    const result = db.prepare(`
      INSERT INTO entity_documents (entity_id, filename, original_name, file_path, category, notes, appointment_id)
      VALUES (?, ?, ?, ?, ?, '', ?)
    `).run(data.entityId, filename, originalName, destPath, data.category || 'other', data.appointmentId ?? null);
    return db.prepare('SELECT * FROM entity_documents WHERE id = ?').get(result.lastInsertRowid);
  });

  // Read an entity document as a base64 attachment (used to attach route sheets to note emails).
  safeHandle('entityDocuments:readAsAttachment', (_event, documentId: number) => {
    requireTier('pro');
    const doc = db.prepare('SELECT * FROM entity_documents WHERE id = ? AND deleted_at IS NULL').get(documentId) as any;
    if (!doc) throw new Error('Document not found');
    const filePath = openableFile('entity_documents', doc);
    const ext = path.extname(filePath).toLowerCase();
    const mime: Record<string, string> = {
      '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
      '.doc': 'application/msword',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.txt': 'text/plain',
    };
    return {
      fileName: doc.original_name || doc.filename,
      contentBase64: fs.readFileSync(filePath).toString('base64'),
      contentType: mime[ext] || 'application/octet-stream',
    };
  });

  safeHandle('entityDocuments:open', (_event, documentId: number) => {
    requireTier('pro');
    const doc = db.prepare('SELECT * FROM entity_documents WHERE id = ?').get(documentId) as any;
    if (!doc) throw new Error('Document not found');
    const filePath = openableFile('entity_documents', doc);
    shell.openPath(filePath);
    return filePath;
  });

  safeHandle('entityDocuments:delete', (_event, documentId: number) => {
    requireTier('pro');
    const doc = db.prepare('SELECT entity_id, filename FROM entity_documents WHERE id = ?').get(documentId) as any;
    db.prepare("UPDATE entity_documents SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?").run(documentId);
    auditLog({ actionType: 'entity_document_deleted', entityType: 'entity_document', entityId: documentId, detail: { entity_id: doc?.entity_id, filename: doc?.filename } });
    return true;
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Professional Vault (Pro Only) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('vault:list', () => {
    requireTier('pro');
    return db.prepare('SELECT * FROM vault_documents WHERE deleted_at IS NULL ORDER BY document_type, uploaded_at DESC').all();
  });

  safeHandle('vault:upload', async (_event, data: {
    documentType: string; customLabel?: string; expirationDate?: string;
    issueDate?: string; reminderDaysBefore?: number;
  }) => {
    requireTier('pro');
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Upload Credential Document',
      properties: ['openFile'],
      filters: [
        { name: 'Documents', extensions: ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'txt'] },
      ],
    });
    if (canceled || !filePaths?.length) return null;

    const sourcePath = filePaths[0];
    const originalName = path.basename(sourcePath);
    const ext = path.extname(originalName);
    const filename = `vault_${uuidv4()}${ext}`;
    const vaultDir = path.join(getDataPath(), 'vault_documents');
    fs.mkdirSync(vaultDir, { recursive: true });
    const destPath = path.join(vaultDir, filename);
    fs.copyFileSync(sourcePath, destPath);

    const result = db.prepare(`
      INSERT INTO vault_documents (document_type, custom_label, filename, original_name, file_path,
        issue_date, expiration_date, reminder_days_before, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')
    `).run(
      data.documentType, data.customLabel || null, filename, originalName, destPath,
      data.issueDate || null, data.expirationDate || null, data.reminderDaysBefore ?? 60
    );
    return db.prepare('SELECT * FROM vault_documents WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('vault:update', (_event, id: number, data: any) => {
    requireTier('pro');
    const fields: string[] = [];
    const values: any[] = [];
    const allowed = ['document_type', 'custom_label', 'issue_date', 'expiration_date',
      'reminder_days_before', 'notes'];
    for (const key of allowed) {
      if (data[key] !== undefined) {
        fields.push(`${key} = ?`);
        values.push(data[key]);
      }
    }
    if (fields.length === 0) throw new Error('No fields to update');
    fields.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);
    db.prepare(`UPDATE vault_documents SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return db.prepare('SELECT * FROM vault_documents WHERE id = ?').get(id);
  });

  safeHandle('vault:delete', (_event, id: number) => {
    requireTier('pro');
    const doc = db.prepare('SELECT document_type, original_name FROM vault_documents WHERE id = ?').get(id) as any;
    db.prepare("UPDATE vault_documents SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
    auditLog({ actionType: 'vault_document_deleted', entityType: 'vault_document', entityId: id, detail: { document_type: doc?.document_type, filename: doc?.original_name } });
    return true;
  });

  safeHandle('vault:open', (_event, id: number) => {
    requireTier('pro');
    const doc = db.prepare('SELECT * FROM vault_documents WHERE id = ?').get(id) as any;
    if (!doc) throw new Error('Document not found');
    const filePath = openableFile('vault_documents', doc);
    shell.openPath(filePath);
    return filePath;
  });

  safeHandle('vault:getExpiringDocuments', () => {
    requireTier('pro');
    // Return documents that are expired or expiring within their reminder window
    return db.prepare(`
      SELECT * FROM vault_documents
      WHERE deleted_at IS NULL
        AND expiration_date IS NOT NULL
        AND date(expiration_date) <= date('now', '+' || reminder_days_before || ' days')
        -- an edited copy (PDF editor) stands in for its original: remind once, not twice
        AND NOT EXISTS (SELECT 1 FROM vault_documents v2 WHERE v2.edited_from_id = vault_documents.id AND v2.deleted_at IS NULL)
      ORDER BY expiration_date ASC
    `).all();
  });

  safeHandle('vault:exportCredentialingPacket', async (_event, documentIds: number[]) => {
    requireTier('pro');
    if (!documentIds?.length) throw new Error('No documents selected');

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export Credentialing Packet',
      defaultPath: `credentialing_packet_${new Date().toISOString().slice(0, 10)}.zip`,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });
    if (canceled || !filePath) return null;

    const output = fs.createWriteStream(filePath);
    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.pipe(output);

    for (const docId of documentIds) {
      const doc = db.prepare('SELECT * FROM vault_documents WHERE id = ? AND deleted_at IS NULL').get(docId) as any;
      const stored = doc && storedFilePath(getDataPath(), 'vault_documents', doc);
      if (stored && fs.existsSync(stored)) {
        archive.file(stored, { name: doc.original_name || doc.filename });
      }
    }

    await archive.finalize();
    return filePath;
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Compliance Tracking (Basic + Pro) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('compliance:getByClient', (_event, clientId: number) => {
    requireTier('basic');
    let record = db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId) as any;
    if (!record) {
      // Auto-create compliance tracking for the client with defaults
      const result = db.prepare(`
        INSERT INTO compliance_tracking (client_id) VALUES (?)
      `).run(clientId);
      record = db.prepare('SELECT * FROM compliance_tracking WHERE id = ?').get(result.lastInsertRowid);
    }
    return record;
  });

  safeHandle('compliance:updateSettings', (_event, clientId: number, data: any) => {
    requireTier('basic');
    // Ensure record exists and capture before-state for audit
    let record = db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId) as any;
    if (!record) {
      db.prepare('INSERT INTO compliance_tracking (client_id) VALUES (?)').run(clientId);
      record = db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId) as any;
    }

    const fields: string[] = [];
    const values: any[] = [];
    const allowed = ['tracking_enabled', 'compliance_preset', 'progress_visit_threshold',
      'progress_day_threshold', 'recert_day_threshold', 'physician_order_required',
      'physician_order_expiration', 'physician_order_document_id'];
    for (const key of allowed) {
      if (data[key] !== undefined) {
        fields.push(`${key} = ?`);
        values.push(data[key]);
      }
    }
    if (fields.length > 0) {
      fields.push('updated_at = CURRENT_TIMESTAMP');
      values.push(clientId);
      db.prepare(`UPDATE compliance_tracking SET ${fields.join(', ')} WHERE client_id = ?`).run(...values);
    }

    // ── Audit: log when compliance tracking is disabled ──
    if (record?.tracking_enabled && data.tracking_enabled === 0) {
      auditLog({ actionType: 'compliance_tracking_disabled', entityType: 'compliance', clientId,
        detail: { previous_preset: record.compliance_preset || 'unknown' } });
    }

    return db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId);
  });

  safeHandle('compliance:incrementVisit', (_event, clientId: number) => {
    requireTier('basic');
    db.prepare(`
      UPDATE compliance_tracking
      SET visits_since_last_progress = visits_since_last_progress + 1,
          updated_at = CURRENT_TIMESTAMP
      WHERE client_id = ?
    `).run(clientId);
    return db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId);
  });

  safeHandle('compliance:setVisitCount', (_event, clientId: number, count: number) => {
    requireTier('basic');
    db.prepare(`
      UPDATE compliance_tracking
      SET visits_since_last_progress = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE client_id = ?
    `).run(Math.max(0, Math.floor(count)), clientId);
    return db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId);
  });

  safeHandle('compliance:resetProgressCounter', (_event, clientId: number) => {
    requireTier('basic');
    const now = new Date().toISOString().slice(0, 10);
    db.prepare(`
      UPDATE compliance_tracking
      SET visits_since_last_progress = 0,
          last_progress_date = ?,
          next_progress_due = date(?, '+' || progress_day_threshold || ' days'),
          updated_at = CURRENT_TIMESTAMP
      WHERE client_id = ?
    `).run(now, now, clientId);
    return db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId);
  });

  safeHandle('compliance:resetRecertCounter', (_event, clientId: number) => {
    requireTier('basic');
    const now = new Date().toISOString().slice(0, 10);
    db.prepare(`
      UPDATE compliance_tracking
      SET last_recert_date = ?,
          next_recert_due = date(?, '+' || recert_day_threshold || ' days'),
          recert_md_signature_received = 0,
          recert_md_signature_status = 'not_sent',
          recert_md_signature_sent_at = NULL,
          recert_eval_cleared = 0,
          updated_at = CURRENT_TIMESTAMP
      WHERE client_id = ?
    `).run(now, now, clientId);
    return db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId);
  });

  // Manual override of the auto-computed recert due date (set when an eval is signed).
  safeHandle('compliance:setRecertDue', (_event, clientId: number, dueDate: string) => {
    requireTier('basic');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate || '')) throw new Error('Invalid recert due date');
    const before = ensureComplianceRow(clientId);
    db.prepare(`
      UPDATE compliance_tracking
      SET next_recert_due = ?,
          last_recert_date = COALESCE(last_recert_date, ?),
          updated_at = CURRENT_TIMESTAMP
      WHERE client_id = ?
    `).run(dueDate, new Date().toISOString().slice(0, 10), clientId);
    auditLog({ actionType: 'recert_due_changed', entityType: 'compliance', clientId,
      detail: { previous_due: before.next_recert_due || null, new_due: dueDate, source: 'manual' } });
    return db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId);
  });

  safeHandle('compliance:listRecertsDue', (_event, throughDate: string) => {
    requireTier('basic');
    return db.prepare(`
      SELECT ct.client_id, c.first_name, c.last_name, ct.next_recert_due, ct.last_recert_date,
        ct.recert_md_signature_status, ct.recert_md_signature_sent_at
      FROM compliance_tracking ct
      JOIN clients c ON c.id = ct.client_id
      WHERE ct.tracking_enabled = 1 AND c.deleted_at IS NULL AND c.status = 'active'
        AND ct.next_recert_due IS NOT NULL AND ct.next_recert_due <= ?
      ORDER BY ct.next_recert_due
    `).all(throughDate);
  });

  safeHandle('compliance:updateSignatureStatus', (_event, clientId: number, status: string) => {
    requireTier('basic');
    const allowed = ['not_sent', 'sent', 'received'];
    if (!allowed.includes(status)) {
      throw new Error(`Invalid signature status: ${status}`);
    }

    const fields: string[] = ['recert_md_signature_status = ?', 'updated_at = CURRENT_TIMESTAMP'];
    const values: any[] = [status];

    if (status === 'sent') {
      fields.push('recert_md_signature_sent_at = ?');
      values.push(new Date().toISOString());
    }
    if (status === 'received') {
      fields.push('recert_md_signature_received = 1');
    }
    if (status === 'not_sent') {
      fields.push('recert_md_signature_sent_at = NULL');
      fields.push('recert_md_signature_received = 0');
    }

    values.push(clientId);
    db.prepare(`UPDATE compliance_tracking SET ${fields.join(', ')} WHERE client_id = ?`).run(...values);
    return db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId);
  });

  safeHandle('compliance:clearEvalGate', (_event, clientId: number, cleared: boolean) => {
    requireTier('basic');
    db.prepare(`UPDATE compliance_tracking SET recert_eval_cleared = ?, updated_at = CURRENT_TIMESTAMP WHERE client_id = ?`)
      .run(cleared ? 1 : 0, clientId);
    return db.prepare('SELECT * FROM compliance_tracking WHERE client_id = ?').get(clientId);
  });

  safeHandle('compliance:getAlerts', () => {
    requireTier('basic');
    const alerts: any[] = [];
    const records = db.prepare(`
      SELECT ct.*, c.first_name, c.last_name
      FROM compliance_tracking ct
      JOIN clients c ON c.id = ct.client_id
      WHERE ct.tracking_enabled = 1
        AND c.deleted_at IS NULL
        AND c.status = 'active'
    `).all() as any[];

    const today = new Date().toISOString().slice(0, 10);

    for (const r of records) {
      const clientName = `${r.first_name} ${r.last_name}`;
      const visitPct = r.progress_visit_threshold > 0
        ? r.visits_since_last_progress / r.progress_visit_threshold
        : 0;

      // Progress report alerts
      if (r.visits_since_last_progress >= r.progress_visit_threshold) {
        alerts.push({
          client_id: r.client_id, client_name: clientName,
          alert_type: 'progress_overdue',
          detail: `${r.visits_since_last_progress}/${r.progress_visit_threshold} visits — progress report overdue`,
          visits_count: r.visits_since_last_progress, threshold: r.progress_visit_threshold,
        });
      } else if (visitPct >= 0.8) {
        alerts.push({
          client_id: r.client_id, client_name: clientName,
          alert_type: 'progress_due',
          detail: `${r.visits_since_last_progress}/${r.progress_visit_threshold} visits — progress report due soon`,
          visits_count: r.visits_since_last_progress, threshold: r.progress_visit_threshold,
        });
      }

      // Day-based progress check
      if (r.next_progress_due && r.next_progress_due <= today) {
        alerts.push({
          client_id: r.client_id, client_name: clientName,
          alert_type: 'progress_overdue',
          detail: `Progress report overdue since ${r.next_progress_due}`,
        });
      }

      // Recertification alerts
      if (r.next_recert_due) {
        if (r.next_recert_due <= today) {
          alerts.push({
            client_id: r.client_id, client_name: clientName,
            alert_type: 'recert_overdue',
            detail: `Recertification overdue since ${r.next_recert_due}`,
          });
        } else {
          // Check if within 14 days
          const recertDate = new Date(r.next_recert_due);
          const daysUntil = (recertDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24);
          if (daysUntil <= 14) {
            alerts.push({
              client_id: r.client_id, client_name: clientName,
              alert_type: 'recert_due',
              detail: `Recertification due ${r.next_recert_due} (${Math.ceil(daysUntil)} days)`,
            });
          }
        }
      }
    }

    return alerts;
  });

  safeHandle('compliance:getDueItems', (_event, clientId: number) => {
    requireTier('basic');
    // Similar to getAlerts but for a single client
    const r = db.prepare(`
      SELECT ct.*, c.first_name, c.last_name
      FROM compliance_tracking ct
      JOIN clients c ON c.id = ct.client_id
      WHERE ct.client_id = ?
    `).get(clientId) as any;

    if (!r) return [];

    const alerts: any[] = [];
    const today = new Date().toISOString().slice(0, 10);
    const clientName = `${r.first_name} ${r.last_name}`;

    if (r.visits_since_last_progress >= r.progress_visit_threshold) {
      alerts.push({ client_id: clientId, client_name: clientName, alert_type: 'progress_overdue',
        detail: `${r.visits_since_last_progress}/${r.progress_visit_threshold} visits`, visits_count: r.visits_since_last_progress, threshold: r.progress_visit_threshold });
    } else if (r.progress_visit_threshold > 0 && r.visits_since_last_progress / r.progress_visit_threshold >= 0.8) {
      alerts.push({ client_id: clientId, client_name: clientName, alert_type: 'progress_due',
        detail: `${r.visits_since_last_progress}/${r.progress_visit_threshold} visits`, visits_count: r.visits_since_last_progress, threshold: r.progress_visit_threshold });
    }

    if (r.next_recert_due && r.next_recert_due <= today) {
      alerts.push({ client_id: clientId, client_name: clientName, alert_type: 'recert_overdue', detail: `Overdue since ${r.next_recert_due}` });
    }

    return alerts;
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Basic Alerts (Basic + Pro) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('dashboard:getBasicAlerts', () => {
    requireTier('basic');
    const today = new Date().toISOString().slice(0, 10);

    // Unsigned notes
    const unsignedNotes = db.prepare(`
      SELECT n.id, n.client_id, n.date_of_service, n.created_at,
        c.first_name || ' ' || c.last_name AS client_name
      FROM notes n
      JOIN clients c ON c.id = n.client_id
      WHERE n.signed_at IS NULL AND n.deleted_at IS NULL AND c.deleted_at IS NULL
      ORDER BY n.date_of_service DESC
    `).all();

    // Compliance alerts (progress reports + recertifications)
    const complianceAlerts: any[] = [];
    const complianceRecords = db.prepare(`
      SELECT ct.*, c.first_name, c.last_name
      FROM compliance_tracking ct
      JOIN clients c ON c.id = ct.client_id
      WHERE ct.tracking_enabled = 1 AND c.deleted_at IS NULL AND c.status = 'active'
    `).all() as any[];

    for (const r of complianceRecords) {
      const clientName = `${r.first_name} ${r.last_name}`;
      const visitPct = r.progress_visit_threshold > 0
        ? r.visits_since_last_progress / r.progress_visit_threshold
        : 0;

      // Visit-based progress report
      if (r.visits_since_last_progress >= r.progress_visit_threshold) {
        complianceAlerts.push({ client_id: r.client_id, client_name: clientName, alert_type: 'progress_overdue',
          detail: `${r.visits_since_last_progress}/${r.progress_visit_threshold} visits — progress report overdue` });
      } else if (visitPct >= 0.8) {
        complianceAlerts.push({ client_id: r.client_id, client_name: clientName, alert_type: 'progress_due',
          detail: `${r.visits_since_last_progress}/${r.progress_visit_threshold} visits — progress report due soon` });
      }

      // Day-based progress
      if (r.next_progress_due && r.next_progress_due <= today) {
        complianceAlerts.push({ client_id: r.client_id, client_name: clientName, alert_type: 'progress_overdue',
          detail: `Progress report overdue since ${r.next_progress_due}` });
      }

      // Recertification
      if (r.next_recert_due) {
        if (r.next_recert_due <= today) {
          complianceAlerts.push({ client_id: r.client_id, client_name: clientName, alert_type: 'recert_overdue',
            detail: `Recertification overdue since ${r.next_recert_due}` });
        } else {
          const daysUntil = (new Date(r.next_recert_due).getTime() - Date.now()) / (1000 * 60 * 60 * 24);
          if (daysUntil <= 14) {
            complianceAlerts.push({ client_id: r.client_id, client_name: clientName, alert_type: 'recert_due',
              detail: `Recertification due ${r.next_recert_due} (${Math.ceil(daysUntil)} days)` });
          }
        }
      }
    }

    // Expiring physician orders (within 30 days)
    const expiringOrders = db.prepare(`
      SELECT ct.client_id, ct.physician_order_expiration,
        c.first_name || ' ' || c.last_name AS client_name
      FROM compliance_tracking ct
      JOIN clients c ON c.id = ct.client_id
      WHERE ct.physician_order_required = 1
        AND ct.physician_order_expiration IS NOT NULL
        AND date(ct.physician_order_expiration) <= date('now', '+30 days')
        AND c.deleted_at IS NULL AND c.status = 'active'
      ORDER BY ct.physician_order_expiration
    `).all();

    // Authorization alerts (>80% used or <30 days remaining)
    const authorizationAlerts = db.prepare(`
      SELECT a.*, c.first_name || ' ' || c.last_name AS client_name
      FROM authorizations a
      JOIN clients c ON c.id = a.client_id
      WHERE a.deleted_at IS NULL AND a.status = 'active'
        AND (
          (a.units_approved > 0 AND CAST(a.units_used AS REAL) / a.units_approved >= 0.8)
          OR (a.end_date IS NOT NULL AND date(a.end_date) <= date('now', '+30 days'))
        )
      ORDER BY a.end_date
    `).all();

    // Incomplete charts — only critical status (missing DOB or diagnosis) for active clients
    const activeClients = db.prepare(`
      SELECT id, first_name, last_name, dob, primary_dx_code
      FROM clients
      WHERE deleted_at IS NULL AND status = 'active'
        AND (dob IS NULL OR dob = '' OR primary_dx_code IS NULL OR primary_dx_code = '')
      ORDER BY last_name, first_name
    `).all() as any[];

    const incompleteCharts = activeClients.map((c: any) => {
      const missingFields: string[] = [];
      if (!c.dob) missingFields.push('Date of Birth');
      if (!c.primary_dx_code) missingFields.push('Primary Diagnosis');
      return { clientId: c.id, clientName: `${c.first_name} ${c.last_name}`, missingFields };
    });

    return { unsignedNotes, complianceAlerts, expiringOrders, authorizationAlerts, incompleteCharts };
  });

  // Outstanding balance for dashboard stat card (no Pro gate)
  safeHandle('dashboard:getOutstandingBalance', () => {
    const outstanding = (db.prepare(`
      SELECT COALESCE(SUM(total_amount), 0) AS total
      FROM invoices
      WHERE status NOT IN ('paid', 'void') AND deleted_at IS NULL
    `).get() as any).total;

    const unpaidCount = (db.prepare(`
      SELECT COUNT(*) AS cnt
      FROM invoices
      WHERE status NOT IN ('paid', 'void') AND deleted_at IS NULL
    `).get() as any).cnt;

    return { outstanding, unpaidCount };
  });

  // Breakdown of where outstanding money sits: agency/contract invoices vs individual-client
  // invoices, how much is overdue, plus signed client sessions not yet on any invoice (money
  // earned but never billed). Powers the collapsible Outstanding Balance panel on the dashboard.
  safeHandle('dashboard:getOutstandingBreakdown', () => {
    const sumRow = (sql: string): { amount: number; count: number } => {
      const r = db.prepare(sql).get() as any;
      return { amount: r?.amount || 0, count: r?.count || 0 };
    };

    // Unpaid = any non-paid, non-void invoice (matches getOutstandingBalance's total).
    const UNPAID = "status NOT IN ('paid', 'void') AND deleted_at IS NULL";

    const contract = sumRow(`
      SELECT COALESCE(SUM(total_amount), 0) AS amount, COUNT(*) AS count
      FROM invoices WHERE ${UNPAID} AND entity_id IS NOT NULL
    `);
    const individual = sumRow(`
      SELECT COALESCE(SUM(total_amount), 0) AS amount, COUNT(*) AS count
      FROM invoices WHERE ${UNPAID} AND entity_id IS NULL
    `);
    const overdue = sumRow(`
      SELECT COALESCE(SUM(total_amount), 0) AS amount, COUNT(*) AS count
      FROM invoices WHERE ${UNPAID} AND due_date IS NOT NULL AND due_date < date('now')
    `);

    // Signed individual-client sessions (notes) not attached to any live invoice — earned but unbilled.
    const unbilled = sumRow(`
      SELECT COUNT(*) AS count, COALESCE(SUM(charge_amount), 0) AS amount
      FROM notes n
      WHERE n.deleted_at IS NULL AND n.signed_at IS NOT NULL AND n.client_id IS NOT NULL
        AND (n.entity_id IS NULL OR n.entity_id NOT IN (SELECT id FROM contracted_entities WHERE is_w2 = 1))
        AND n.id NOT IN (
          SELECT ii.note_id FROM invoice_items ii
          JOIN invoices i ON i.id = ii.invoice_id
          WHERE i.deleted_at IS NULL AND i.status != 'void' AND ii.note_id IS NOT NULL
        )
    `);

    // entity_id IS NULL / NOT NULL partitions every unpaid invoice, so the two sum to the total.
    const total = contract.amount + individual.amount;
    return { total, contract, individual, overdue, unbilled };
  });

  safeHandle('dashboard:getAnalytics', (_event, filters?: { startDate?: string; endDate?: string; monthsBack?: number }) => {
    requireTier('pro');

    const now = new Date();

    // Determine date range from filters
    let rangeStartDate: string;
    let rangeEndDate: string;
    let monthsBack = 6; // default

    if (filters?.startDate && filters?.endDate) {
      // Custom date range
      rangeStartDate = filters.startDate;
      rangeEndDate = filters.endDate;
      // Calculate months between for generating month buckets
      const sd = new Date(filters.startDate + 'T00:00:00');
      const ed = new Date(filters.endDate + 'T00:00:00');
      monthsBack = Math.max(1, (ed.getFullYear() - sd.getFullYear()) * 12 + (ed.getMonth() - sd.getMonth()) + 1);
    } else {
      monthsBack = filters?.monthsBack || 6;
      const startMonth = new Date(now.getFullYear(), now.getMonth() - (monthsBack - 1), 1);
      rangeStartDate = startMonth.toISOString().slice(0, 10);
      rangeEndDate = now.toISOString().slice(0, 10);
    }

    // Build month buckets
    const months: string[] = [];
    if (filters?.startDate && filters?.endDate) {
      const sd = new Date(filters.startDate + 'T00:00:00');
      for (let i = 0; i < monthsBack; i++) {
        const d = new Date(sd.getFullYear(), sd.getMonth() + i, 1);
        months.push(d.toISOString().slice(0, 7));
      }
    } else {
      for (let i = monthsBack - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        months.push(d.toISOString().slice(0, 7));
      }
    }

    // Revenue by month: invoiced vs collected
    const revenueByMonth = months.map((m) => {
      const invoiced = (db.prepare(`
        SELECT COALESCE(SUM(total_amount), 0) AS total
        FROM invoices
        WHERE substr(invoice_date, 1, 7) = ? AND status != 'void' AND deleted_at IS NULL
      `).get(m) as any).total;

      const collected = (db.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS total
        FROM payments
        WHERE substr(payment_date, 1, 7) = ? AND amount > 0 AND deleted_at IS NULL
      `).get(m) as any).total;

      return { month: m, invoiced, collected };
    });

    // Client growth: new clients per month
    const clientGrowth = months.map((m) => {
      const count = (db.prepare(`
        SELECT COUNT(*) AS cnt
        FROM clients
        WHERE substr(created_at, 1, 7) = ? AND deleted_at IS NULL
      `).get(m) as any).cnt;
      return { month: m, newClients: count };
    });

    // Sessions volume: signed notes per month
    const sessionsVolume = months.map((m) => {
      const count = (db.prepare(`
        SELECT COUNT(*) AS cnt
        FROM notes
        WHERE signed_at IS NOT NULL AND substr(date_of_service, 1, 7) = ? AND deleted_at IS NULL
      `).get(m) as any).cnt;
      return { month: m, sessions: count };
    });

    // Collection rate & avg revenue scoped to the selected range
    const rangeStartMonth = months[0]; // 'YYYY-MM'
    const rangeEndMonth = months[months.length - 1];

    const totalInvoiced = (db.prepare(`
      SELECT COALESCE(SUM(total_amount), 0) AS total FROM invoices
      WHERE status != 'void' AND deleted_at IS NULL
        AND substr(invoice_date, 1, 7) >= ? AND substr(invoice_date, 1, 7) <= ?
    `).get(rangeStartMonth, rangeEndMonth) as any).total;

    const totalCollected = (db.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total FROM payments
      WHERE amount > 0 AND deleted_at IS NULL
        AND substr(payment_date, 1, 7) >= ? AND substr(payment_date, 1, 7) <= ?
    `).get(rangeStartMonth, rangeEndMonth) as any).total;

    const collectionRate = totalInvoiced > 0 ? Math.round((totalCollected / totalInvoiced) * 100 * 10) / 10 : 0;

    // Average revenue per session scoped to range
    const totalSignedNotes = (db.prepare(`
      SELECT COUNT(*) AS cnt FROM notes
      WHERE signed_at IS NOT NULL AND deleted_at IS NULL
        AND substr(date_of_service, 1, 7) >= ? AND substr(date_of_service, 1, 7) <= ?
    `).get(rangeStartMonth, rangeEndMonth) as any).cnt;
    const avgRevenuePerSession = totalSignedNotes > 0 ? Math.round((totalCollected / totalSignedNotes) * 100) / 100 : 0;

    // Stats (these are always current, not range-scoped)
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);

    const outstanding = (db.prepare(`
      SELECT COALESCE(SUM(total_amount), 0) AS total
      FROM invoices
      WHERE status NOT IN ('paid', 'void') AND deleted_at IS NULL
    `).get() as any).total;

    const paidThisMonth = (db.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM payments
      WHERE payment_date >= ? AND amount > 0 AND deleted_at IS NULL
    `).get(startOfMonth) as any).total;

    const draftCount = (db.prepare(`
      SELECT COUNT(*) AS cnt FROM invoices WHERE status = 'draft' AND deleted_at IS NULL
    `).get() as any).cnt;

    const overdueCount = (db.prepare(`
      SELECT COUNT(*) AS cnt FROM invoices WHERE status = 'overdue' AND deleted_at IS NULL
    `).get() as any).cnt;

    return {
      revenueByMonth,
      clientGrowth,
      sessionsVolume,
      collectionRate,
      avgRevenuePerSession,
      stats: { outstanding, paidThisMonth, draftCount, overdueCount },
    };
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Mileage Tracking (Pro Only) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('mileage:list', (_event, filters?: any) => {
    requireTier('pro');
    let query = `
      SELECT m.*,
        CASE WHEN m.client_id IS NOT NULL THEN (SELECT first_name || ' ' || last_name FROM clients WHERE id = m.client_id) END AS client_name,
        CASE WHEN m.entity_id IS NOT NULL THEN (SELECT name FROM contracted_entities WHERE id = m.entity_id) END AS entity_name
      FROM mileage_log m
      WHERE m.deleted_at IS NULL
    `;
    const params: any[] = [];
    if (filters?.startDate) { query += ' AND m.date >= ?'; params.push(filters.startDate); }
    if (filters?.endDate) { query += ' AND m.date <= ?'; params.push(filters.endDate); }
    if (filters?.entityId) { query += ' AND m.entity_id = ?'; params.push(filters.entityId); }
    if (filters?.clientId) { query += ' AND m.client_id = ?'; params.push(filters.clientId); }
    query += ' ORDER BY m.date DESC';
    return db.prepare(query).all(...params);
  });

  safeHandle('mileage:create', (_event, data: any) => {
    requireTier('pro');
    const reimbAmount = data.reimbursement_rate && data.miles
      ? data.miles * data.reimbursement_rate : null;
    const result = db.prepare(`
      INSERT INTO mileage_log (date, appointment_id, client_id, entity_id, origin_address,
        destination_address, miles, reimbursement_rate, reimbursement_amount, is_reimbursable, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.date, data.appointment_id || null, data.client_id || null, data.entity_id || null,
      data.origin_address || '', data.destination_address || '', data.miles,
      data.reimbursement_rate || null, reimbAmount, data.is_reimbursable ?? 1, data.notes || ''
    );
    return db.prepare('SELECT * FROM mileage_log WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('mileage:update', (_event, id: number, data: any) => {
    requireTier('pro');
    const fields: string[] = [];
    const values: any[] = [];
    const allowed = ['date', 'appointment_id', 'client_id', 'entity_id', 'origin_address',
      'destination_address', 'miles', 'reimbursement_rate', 'reimbursement_amount',
      'is_reimbursable', 'notes'];
    for (const key of allowed) {
      if (data[key] !== undefined) {
        fields.push(`${key} = ?`);
        values.push(data[key]);
      }
    }
    // Recalculate reimbursement if rate or miles changed
    if (data.miles !== undefined || data.reimbursement_rate !== undefined) {
      const existing = db.prepare('SELECT * FROM mileage_log WHERE id = ?').get(id) as any;
      const miles = data.miles ?? existing?.miles ?? 0;
      const rate = data.reimbursement_rate ?? existing?.reimbursement_rate;
      if (rate) {
        fields.push('reimbursement_amount = ?');
        values.push(miles * rate);
      }
    }
    if (fields.length === 0) throw new Error('No fields to update');
    values.push(id);
    db.prepare(`UPDATE mileage_log SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return db.prepare('SELECT * FROM mileage_log WHERE id = ?').get(id);
  });

  safeHandle('mileage:delete', (_event, id: number) => {
    requireTier('pro');
    db.prepare("UPDATE mileage_log SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
    auditLog({ actionType: 'mileage_deleted', entityType: 'mileage', entityId: id });
    return true;
  });

  safeHandle('mileage:getSummary', (_event, startDate: string, endDate: string) => {
    requireTier('pro');
    const row = db.prepare(`
      SELECT
        COALESCE(SUM(miles), 0) AS totalMiles,
        COALESCE(SUM(CASE WHEN is_reimbursable = 1 THEN reimbursement_amount ELSE 0 END), 0) AS reimbursable,
        COALESCE(SUM(CASE WHEN is_reimbursable = 1 THEN miles ELSE 0 END), 0) AS reimbursableMiles,
        COALESCE(SUM(CASE WHEN is_reimbursable = 0 THEN miles ELSE 0 END), 0) AS deductibleMiles
      FROM mileage_log
      WHERE deleted_at IS NULL AND date >= ? AND date <= ?
    `).get(startDate, endDate) as any;
    return {
      totalMiles: row.totalMiles,
      reimbursable: row.reimbursable,
      deductible: row.deductibleMiles,
    };
  });

  safeHandle('mileage:exportCsv', async (_event, startDate: string, endDate: string) => {
    requireTier('pro');
    const rows = db.prepare(`
      SELECT m.*,
        CASE WHEN m.client_id IS NOT NULL THEN (SELECT first_name || ' ' || last_name FROM clients WHERE id = m.client_id) END AS client_name,
        CASE WHEN m.entity_id IS NOT NULL THEN (SELECT name FROM contracted_entities WHERE id = m.entity_id) END AS entity_name
      FROM mileage_log m
      WHERE m.deleted_at IS NULL AND m.date >= ? AND m.date <= ?
      ORDER BY m.date
    `).all(startDate, endDate) as any[];

    const headers = ['Date', 'Client', 'Agency', 'Origin', 'Destination', 'Miles', 'Rate', 'Amount', 'Reimbursable', 'Notes'];
    const csvRows = [headers.join(',')];
    for (const r of rows) {
      csvRows.push([
        r.date, `"${r.client_name || ''}"`, `"${r.entity_name || ''}"`,
        `"${r.origin_address || ''}"`, `"${r.destination_address || ''}"`,
        r.miles, r.reimbursement_rate || '', r.reimbursement_amount || '',
        r.is_reimbursable ? 'Yes' : 'No', `"${(r.notes || '').replace(/"/g, '""')}"`,
      ].join(','));
    }

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Export Mileage',
      defaultPath: `mileage_${startDate}_to_${endDate}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, csvRows.join('\n'), 'utf-8');
    return filePath;
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Communication Log (Pro Only) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('communicationLog:list', (_event, clientId: number) => {
    requireTier('pro');
    return db.prepare(`
      SELECT * FROM communication_log
      WHERE client_id = ? AND deleted_at IS NULL
      ORDER BY communication_date DESC
    `).all(clientId);
  });

  safeHandle('communicationLog:create', (_event, data: any) => {
    requireTier('pro');
    const result = db.prepare(`
      INSERT INTO communication_log (client_id, entity_id, communication_date, type, direction, contact_name, summary, reference_number, about)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.client_id, data.entity_id || null,
      data.communication_date || new Date().toISOString(),
      data.type, data.direction, data.contact_name || '', data.summary,
      String(data.reference_number || '').trim(), data.about === 'insurance' ? 'insurance' : ''
    );
    return db.prepare('SELECT * FROM communication_log WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('communicationLog:delete', (_event, id: number) => {
    requireTier('pro');
    const entry = db.prepare('SELECT client_id FROM communication_log WHERE id = ?').get(id) as any;
    db.prepare("UPDATE communication_log SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
    auditLog({ actionType: 'communication_deleted', entityType: 'communication_log', entityId: id, clientId: entry?.client_id });
    return true;
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Physician Directory ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('physicians:list', (_event, filters?: { search?: string; favoritesOnly?: boolean }) => {
    let query = 'SELECT * FROM physicians WHERE deleted_at IS NULL';
    const params: any[] = [];

    if (filters?.search) {
      query += ' AND (name LIKE ? OR npi LIKE ? OR clinic_name LIKE ? OR specialty LIKE ?)';
      const q = `%${filters.search}%`;
      params.push(q, q, q, q);
    }
    if (filters?.favoritesOnly) {
      query += ' AND is_favorite = 1';
    }

    query += ' ORDER BY is_favorite DESC, name ASC';
    return db.prepare(query).all(...params);
  });

  safeHandle('physicians:get', (_event, id: number) => {
    return db.prepare('SELECT * FROM physicians WHERE id = ? AND deleted_at IS NULL').get(id);
  });

  safeHandle('physicians:create', (_event, data: any) => {
    const result = db.prepare(`
      INSERT INTO physicians (name, npi, fax_number, phone, specialty, clinic_name, address, city, state, zip, notes, is_favorite)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.name || '',
      data.npi || '',
      data.fax_number || '',
      data.phone || '',
      data.specialty || '',
      data.clinic_name || '',
      data.address || '',
      data.city || '',
      data.state || '',
      data.zip || '',
      data.notes || '',
      data.is_favorite ? 1 : 0
    );
    return db.prepare('SELECT * FROM physicians WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('physicians:update', (_event, id: number, data: any) => {
    const fields: string[] = [];
    const params: any[] = [];

    for (const key of ['name', 'npi', 'fax_number', 'phone', 'specialty', 'clinic_name', 'address', 'city', 'state', 'zip', 'notes']) {
      if (data[key] !== undefined) {
        fields.push(`${key} = ?`);
        params.push(data[key]);
      }
    }
    if (data.is_favorite !== undefined) {
      fields.push('is_favorite = ?');
      params.push(data.is_favorite ? 1 : 0);
    }

    if (fields.length > 0) {
      fields.push("updated_at = datetime('now')");
      params.push(id);
      db.prepare(`UPDATE physicians SET ${fields.join(', ')} WHERE id = ?`).run(...params);
    }

    return db.prepare('SELECT * FROM physicians WHERE id = ?').get(id);
  });

  safeHandle('physicians:delete', (_event, id: number) => {
    db.prepare("UPDATE physicians SET deleted_at = datetime('now') WHERE id = ?").run(id);
    return true;
  });

  safeHandle('physicians:search', (_event, query: string) => {
    const q = `%${query}%`;
    return db.prepare(
      'SELECT * FROM physicians WHERE deleted_at IS NULL AND (name LIKE ? OR npi LIKE ? OR clinic_name LIKE ? OR fax_number LIKE ?) ORDER BY is_favorite DESC, name ASC LIMIT 20'
    ).all(q, q, q, q);
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Intake Forms ──
  // ══════════════════════════════════════════════════════════════════════

  // A template row for the renderer. An uploaded form's PDF bytes stay in the main process.
  const parseJson = <T,>(raw: any, fallback: T): T => { try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; } };
  const intakeTemplateOut = (row: any) => {
    if (!row) return row;
    const { pdf_data: _pdf, ...rest } = row;
    return {
      ...rest,
      sections: JSON.parse(row.sections || '[]'),
      is_active: !!row.is_active,
      pdf_fields: row.pdf_fields == null ? null : parseJson<PdfFieldInfo[]>(row.pdf_fields, []),
      pdf_field_map: parseJson<PdfFieldMap>(row.pdf_field_map, {}),
      pdf_map_confirmed: !!row.pdf_map_confirmed,
    };
  };

  /** A new or replaced PDF: list its boxes and start from PocketChart's guesses (not yet confirmed). */
  const fieldColumns = (fields: PdfFieldInfo[]) => ({
    pdf_fields: JSON.stringify(fields),
    pdf_field_map: JSON.stringify(guessFieldMap(fields)),
  });

  safeHandle('intakeForms:listTemplates', () => {
    const rows = db.prepare('SELECT * FROM intake_form_templates ORDER BY sort_order ASC').all() as any[];
    return rows.map(intakeTemplateOut);
  });

  safeHandle('intakeForms:getTemplate', (_event, id: number) => {
    const row = db.prepare('SELECT * FROM intake_form_templates WHERE id = ?').get(id) as any;
    if (!row) throw new Error('Template not found');
    return intakeTemplateOut(row);
  });

  // ── The practice's own blank intake PDFs ──
  // Upload: the file is picked here in the main process (the renderer never passes a path).
  safeHandle('intakeForms:uploadPdf', async (_event, opts?: { name?: string; active?: boolean }) => {
    const win = BrowserWindow.getFocusedWindow();
    const pick = await (win
      ? dialog.showOpenDialog(win, { title: 'Choose your blank intake form (PDF)', filters: [{ name: 'PDF', extensions: ['pdf'] }], properties: ['openFile'] })
      : dialog.showOpenDialog({ title: 'Choose your blank intake form (PDF)', filters: [{ name: 'PDF', extensions: ['pdf'] }], properties: ['openFile'] }));
    if (pick.canceled || !pick.filePaths[0]) return null;
    const filePath = pick.filePaths[0];
    const bytes = new Uint8Array(fs.readFileSync(filePath));
    const { pageCount, fields } = await checkIntakePdf(bytes);
    const cols = fieldColumns(fields);

    const fileName = path.basename(filePath);
    const name = (opts?.name || '').trim() || fileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'My intake form';
    const maxSort = (db.prepare('SELECT MAX(sort_order) AS m FROM intake_form_templates').get() as any)?.m ?? 0;
    const slug = `own_pdf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const result = db.prepare(`
      INSERT INTO intake_form_templates (name, slug, description, sections, is_active, sort_order, pdf_data, pdf_filename, pdf_page_count,
        pdf_fields, pdf_field_map, pdf_map_confirmed)
      VALUES (?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?, 0)
    `).run(name, slug, `Your own form (${pageCount} page${pageCount === 1 ? '' : 's'})`, opts?.active === false ? 0 : 1, maxSort + 1, Buffer.from(bytes), fileName, pageCount,
      cols.pdf_fields, cols.pdf_field_map);
    auditLog({ actionType: 'intake_form_uploaded', entityType: 'intake_form_template', entityId: Number(result.lastInsertRowid), detail: { name, file: fileName, pages: pageCount, boxes: fields.length } });
    return intakeTemplateOut(db.prepare('SELECT * FROM intake_form_templates WHERE id = ?').get(result.lastInsertRowid));
  });

  // Swap in a new version of an uploaded form (keeps its name, place in the list and on/off).
  safeHandle('intakeForms:replacePdf', async (_event, id: number) => {
    const row = db.prepare('SELECT id, pdf_filename FROM intake_form_templates WHERE id = ?').get(id) as any;
    if (!row || !row.pdf_filename) throw new Error('Only an uploaded form can be replaced');
    const win = BrowserWindow.getFocusedWindow();
    const opts = { title: 'Choose the new version (PDF)', filters: [{ name: 'PDF', extensions: ['pdf'] }], properties: ['openFile' as const] };
    const pick = await (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts));
    if (pick.canceled || !pick.filePaths[0]) return null;
    const bytes = new Uint8Array(fs.readFileSync(pick.filePaths[0]));
    const { pageCount, fields } = await checkIntakePdf(bytes);
    const fileName = path.basename(pick.filePaths[0]);
    // Keep choices already made for boxes with the same name; guess the new ones.
    const prev = db.prepare('SELECT pdf_field_map, pdf_map_confirmed FROM intake_form_templates WHERE id = ?').get(id) as any;
    const oldMap = parseJson<PdfFieldMap>(prev?.pdf_field_map, {});
    const guessed = guessFieldMap(fields);
    const newNames = fields.map((f) => f.name);
    const sameBoxes = prev?.pdf_map_confirmed && newNames.length > 0 && newNames.every((n) => n in oldMap) && Object.keys(oldMap).every((n) => newNames.includes(n));
    const map: PdfFieldMap = {};
    for (const n of newNames) map[n] = n in oldMap ? oldMap[n] : guessed[n];
    db.prepare(`UPDATE intake_form_templates SET pdf_data = ?, pdf_filename = ?, pdf_page_count = ?, description = ?,
        pdf_fields = ?, pdf_field_map = ?, pdf_map_confirmed = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(Buffer.from(bytes), fileName, pageCount, `Your own form (${pageCount} page${pageCount === 1 ? '' : 's'})`,
        JSON.stringify(fields), JSON.stringify(map), sameBoxes ? 1 : 0, id);
    auditLog({ actionType: 'intake_form_replaced', entityType: 'intake_form_template', entityId: id, detail: { file: fileName, pages: pageCount, boxes: fields.length } });
    return intakeTemplateOut(db.prepare('SELECT * FROM intake_form_templates WHERE id = ?').get(id));
  });

  /** Look for fill-in boxes in a form uploaded before PocketChart could fill them. */
  safeHandle('intakeForms:scanPdfFields', async (_event, id: number) => {
    const row = db.prepare('SELECT pdf_data, pdf_fields FROM intake_form_templates WHERE id = ?').get(id) as any;
    if (!row?.pdf_data) throw new Error('This form has no PDF');
    if (row.pdf_fields == null) {
      const fields = listPdfFields(await PDFLibDocument.load(new Uint8Array(row.pdf_data)));
      const cols = fieldColumns(fields);
      db.prepare('UPDATE intake_form_templates SET pdf_fields = ?, pdf_field_map = ?, pdf_map_confirmed = 0 WHERE id = ?')
        .run(cols.pdf_fields, cols.pdf_field_map, id);
    }
    return intakeTemplateOut(db.prepare('SELECT * FROM intake_form_templates WHERE id = ?').get(id));
  });

  /** The practice's checked mapping: from now on these boxes are filled from each client's chart. */
  safeHandle('intakeForms:saveFieldMap', (_event, id: number, map: Record<string, string>) => {
    const row = db.prepare('SELECT pdf_fields, pdf_field_map FROM intake_form_templates WHERE id = ?').get(id) as any;
    if (!row || row.pdf_fields == null) throw new Error('This form has no fill-in boxes');
    const fields = parseJson<PdfFieldInfo[]>(row.pdf_fields, []);
    const clean: PdfFieldMap = {};
    for (const f of fields) {
      const key = String(map?.[f.name] || '');
      clean[f.name] = f.kind === 'text' && CHART_FIELD_KEYS.has(key) ? (key as any) : '';
    }
    db.prepare("UPDATE intake_form_templates SET pdf_field_map = ?, pdf_map_confirmed = 1, updated_at = datetime('now') WHERE id = ?")
      .run(JSON.stringify(clean), id);
    auditLog({
      actionType: 'intake_form_fields_mapped', entityType: 'intake_form_template', entityId: id,
      detail: { filled: Object.entries(clean).filter(([, k]) => k).map(([b, k]) => `${b}=${k}`) },
    });
    return intakeTemplateOut(db.prepare('SELECT * FROM intake_form_templates WHERE id = ?').get(id));
  });

  // Remove an uploaded form. Built-in forms can only be switched off or reset, not deleted.
  safeHandle('intakeForms:deleteOwnPdf', (_event, id: number) => {
    const row = db.prepare('SELECT id, name, pdf_filename FROM intake_form_templates WHERE id = ?').get(id) as any;
    if (!row || !row.pdf_filename) throw new Error('Only an uploaded form can be removed');
    db.prepare('DELETE FROM intake_form_templates WHERE id = ?').run(id);
    auditLog({ actionType: 'intake_form_removed', entityType: 'intake_form_template', entityId: id, detail: { name: row.name } });
    return true;
  });

  // Open the blank uploaded form in the computer's PDF viewer (no patient data in it).
  safeHandle('intakeForms:openPdf', async (_event, id: number) => {
    const row = db.prepare('SELECT pdf_data, pdf_filename FROM intake_form_templates WHERE id = ?').get(id) as any;
    if (!row?.pdf_data) throw new Error('This form has no PDF');
    const safeName = String(row.pdf_filename || 'intake-form.pdf').replace(/[^\w. -]+/g, '_');
    const tmpDir = path.join(app.getPath('temp'), 'pocketchart-intake-forms');
    fs.mkdirSync(tmpDir, { recursive: true });
    const tmpPath = path.join(tmpDir, `${id}-${safeName.endsWith('.pdf') ? safeName : safeName + '.pdf'}`);
    fs.writeFileSync(tmpPath, row.pdf_data);
    const err = await shell.openPath(tmpPath);
    if (err) throw new Error(err);
    return true;
  });

  safeHandle('intakeForms:updateTemplate', (_event, id: number, data: any) => {
    const fields: string[] = [];
    const params: any[] = [];

    if (data.name !== undefined) { fields.push('name = ?'); params.push(data.name); }
    if (data.description !== undefined) { fields.push('description = ?'); params.push(data.description); }
    if (data.sections !== undefined) { fields.push('sections = ?'); params.push(JSON.stringify(data.sections)); }
    if (data.is_active !== undefined) { fields.push('is_active = ?'); params.push(data.is_active ? 1 : 0); }
    if (data.sort_order !== undefined) { fields.push('sort_order = ?'); params.push(data.sort_order); }

    if (fields.length > 0) {
      fields.push("updated_at = datetime('now')");
      params.push(id);
      db.prepare(`UPDATE intake_form_templates SET ${fields.join(', ')} WHERE id = ?`).run(...params);
    }

    const row = db.prepare('SELECT * FROM intake_form_templates WHERE id = ?').get(id) as any;
    return intakeTemplateOut(row);
  });

  safeHandle('intakeForms:resetTemplate', (_event, slug: string) => {
    const defaultTmpl = DEFAULT_INTAKE_TEMPLATES.find(t => t.slug === slug);
    if (!defaultTmpl) throw new Error(`No default template for slug: ${slug}`);

    db.prepare('DELETE FROM intake_form_templates WHERE slug = ?').run(slug);
    db.prepare(
      'INSERT INTO intake_form_templates (name, slug, description, sections, is_active, sort_order) VALUES (?, ?, ?, ?, 1, ?)'
    ).run(defaultTmpl.name, defaultTmpl.slug, defaultTmpl.description, JSON.stringify(defaultTmpl.sections), defaultTmpl.sort_order);

    const row = db.prepare('SELECT * FROM intake_form_templates WHERE slug = ?').get(slug) as any;
    return { ...row, sections: JSON.parse(row.sections || '[]'), is_active: !!row.is_active };
  });

  // Shared: build the intake packet PDF (+ filename) from selected templates, optionally
  // pre-filled for a client. Used by the download (generatePdf) and email flows.
  const buildIntakePacket = async (data: { templateIds: number[]; clientId?: number; fillable?: boolean }) => {
    const allSelected = data.templateIds.map(id => {
      const row = db.prepare('SELECT * FROM intake_form_templates WHERE id = ?').get(id) as any;
      if (!row) throw new Error(`Template ${id} not found`);
      return { ...row, sections: JSON.parse(row.sections || '[]') };
    }).sort((a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    // Built-in text forms are drawn by PocketChart; uploaded forms are the practice's own PDF.
    const templates = allSelected.filter((t: any) => !t.pdf_data);
    const ownPdfs = allSelected.filter((t: any) => !!t.pdf_data);

    const practiceInfo = db.prepare('SELECT * FROM practice WHERE id = 1').get() as any || {};

    let clientInfo: any = undefined;
    if (data.clientId) {
      clientInfo = db.prepare('SELECT * FROM clients WHERE id = ?').get(data.clientId);
    }

    const brandColorRow = db.prepare("SELECT value FROM settings WHERE key = 'brand_accent_color'").get() as any;
    const brandAccentColor = brandColorRow?.value || null;

    const textPdfBytes = templates.length === 0 ? null : await generateIntakePdf({
      templates,
      practiceInfo: {
        name: practiceInfo.name || '',
        phone: practiceInfo.phone || '',
        address: practiceInfo.address || '',
        city: practiceInfo.city || '',
        state: practiceInfo.state || '',
        zip: practiceInfo.zip || '',
        npi: practiceInfo.npi || '',
        tax_id: practiceInfo.tax_id || '',
      },
      clientInfo,
      fillable: data.fillable,
      logoBase64: getLogoBase64(),
      brandAccentColor,
    });

    let pdfBytes: Uint8Array;
    if (ownPdfs.length === 0 && textPdfBytes) {
      pdfBytes = textPdfBytes;
    } else {
      // The built-in forms stay together, at the place of the first one in the list.
      // Boxes the practice has mapped are filled from the chart (checked mappings only).
      const doctor = clientInfo?.referring_physician_id
        ? db.prepare('SELECT name, clinic_name, address, city, state, zip, phone FROM physicians WHERE id = ?').get(clientInfo.referring_physician_id) as any
        : null;
      const parts: PacketPart[] = ownPdfs.map((t: any) => {
        const map = t.pdf_map_confirmed ? parseJson<PdfFieldMap>(t.pdf_field_map, {}) : {};
        return {
          sortOrder: t.sort_order ?? 0,
          kind: 'pdf' as const,
          bytes: new Uint8Array(t.pdf_data),
          fill: clientInfo && t.pdf_map_confirmed ? buildFieldValues(map, clientInfo, doctor) : undefined,
          nameBoxes: Object.keys(map).filter((b) => map[b] === 'patient_name' || map[b] === 'last_name'),
        };
      });
      if (textPdfBytes) parts.push({ sortOrder: templates[0].sort_order ?? 0, kind: 'text', bytes: textPdfBytes });
      pdfBytes = await assembleIntakePacket(parts, clientInfo
        ? { name: `${clientInfo.first_name || ''} ${clientInfo.last_name || ''}`.trim(), dob: clientInfo.dob }
        : undefined, { flatten: data.fillable === false });
    }

    const base64Pdf = Buffer.from(pdfBytes).toString('base64');
    const clientName = clientInfo ? `${clientInfo.first_name}_${clientInfo.last_name}` : 'blank';
    const filename = `intake_packet_${clientName}_${new Date().toISOString().slice(0, 10)}.pdf`;

    return { base64Pdf, filename, templates: allSelected.map(({ pdf_data: _pdf, ...t }: any) => t), clientInfo };
  };

  safeHandle('intakeForms:generatePdf', async (_event, data: { templateIds: number[]; clientId?: number; fillable?: boolean }) => {
    const { base64Pdf, filename } = await buildIntakePacket(data);
    return { base64Pdf, filename };
  });

  safeHandle('intakeForms:savePdf', async (_event, data: { base64Pdf: string; filename: string }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: data.filename,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return null;

    fs.writeFileSync(filePath, Buffer.from(data.base64Pdf, 'base64'));
    return filePath;
  });

  // ── Intake email ──
  // Prepare: merge the saved Intake Email template with this client's first name + practice
  // and return prefilled (editable) subject/body + recipient for the send dialog. Read-only.
  safeHandle('intakeForms:prepareEmail', async (_event, data: { templateIds: number[]; clientId?: number; fillable?: boolean }) => {
    const formNames = data.templateIds
      .map(id => (db.prepare('SELECT name FROM intake_form_templates WHERE id = ?').get(id) as any)?.name || '')
      .filter(Boolean);

    const getSetting = (k: string): string | null => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as any)?.value ?? null;
    const tplSubject = getSetting('intake_email_subject') ?? DEFAULT_INTAKE_EMAIL_TEMPLATE.subject;
    const tplBody = getSetting('intake_email_body') ?? DEFAULT_INTAKE_EMAIL_TEMPLATE.body;
    const practiceRow = db.prepare('SELECT name FROM practice WHERE id = 1').get() as any;
    const practiceName = (practiceRow?.name || 'Your Practice').toString();

    // Recipient + greeting come from the selected client (if any). Blank packets have no
    // client, so the sender types the recipient and the greeting falls back to "there".
    let recipient = '';
    let firstName = 'there';
    let fullName = '';
    if (data.clientId) {
      const client = db.prepare('SELECT first_name, last_name, email FROM clients WHERE id = ?').get(data.clientId) as any;
      if (client) {
        recipient = (client.email || '').trim();
        firstName = (client.first_name || '').trim() || 'there';
        fullName = `${client.first_name || ''} ${client.last_name || ''}`.trim();
      }
    }

    const fields: Record<string, string> = {
      first_name: firstName,
      client: fullName,
      practice: practiceName,
      date: new Date().toLocaleDateString('en-US'),
    };

    return {
      emailConfigured: messagingRouter.isEmailConfigured(),
      fromAddress: messagingRouter.getEmailFromAddress(),
      to: recipient,
      subject: mergeIntakeTemplate(tplSubject, fields, true),
      bodyText: mergeIntakeTemplate(tplBody, fields, false),
      formNames,
    };
  });

  // Send: build the packet PDF (fillable + pre-filled per the dialog), wrap the (possibly
  // edited) body in the styled HTML shell, attach the PDF, send via the user's own email
  // provider, then audit-log the send.
  safeHandle('intakeForms:email', async (_event, args: { templateIds: number[]; clientId?: number; fillable?: boolean; to: string; subject: string; bodyText: string }) => {
    requireTier('pro');
    const provider = messagingRouter.getEmailProvider(); // throws if not configured
    const to = (args.to || '').trim();
    if (!to) throw new Error('No recipient email address');

    const { base64Pdf, filename, templates } = await buildIntakePacket({
      templateIds: args.templateIds,
      clientId: args.clientId,
      fillable: args.fillable,
    });
    const practiceRow = db.prepare('SELECT name FROM practice WHERE id = 1').get() as any;
    const practiceName = (practiceRow?.name || 'Your Practice').toString();
    const formNames = (templates as any[]).map((t) => t.name).filter(Boolean);

    const bodyHtml = buildIntakeEmailHtml({
      practiceName,
      bodyText: args.bodyText || '',
      formNames,
      fillable: !!args.fillable,
    });

    const result = await provider.sendEmail({
      to,
      fromName: practiceName,
      subject: (args.subject || '').trim() || `New patient forms from ${practiceName}`,
      bodyText: args.bodyText || '',
      bodyHtml,
      attachments: [{ fileName: filename, contentBase64: base64Pdf, contentType: 'application/pdf' }],
    });

    auditLog({
      actionType: result.success ? 'intake_emailed' : 'intake_email_failed',
      entityType: 'client',
      entityId: args.clientId || null,
      clientId: args.clientId || null,
      detail: { to, forms: formNames, fillable: !!args.fillable, success: result.success, error: result.error || undefined },
    });

    return { success: result.success, error: result.error };
  });

  // ── Fax an intake packet to the client ──
  // Some patients ask for their paperwork by fax. Builds the same packet as print/email
  // (pre-filled for the client, not fillable: a fax is a picture of the page), adds the
  // practice's fax cover sheet, sends it through the connected fax service, logs it in the
  // fax log and audit log, and keeps a copy of what was sent in the client's documents.
  const ABN_NEEDS_PRACTICE = 'Add your practice name, address and phone in Settings first. They go at the top of the ABN.';
  /** What the practice typed into the ABN boxes (see abnForm.ts for what stays blank). */
  type AbnInput = { service: string; reason: string; cost: string; idNumber?: string; additionalInfo?: string };

  /** Medicare ABN (CMS-R-131) filled for one client, flat, ready to fax. */
  const buildClientAbn = async (clientId: number, abn: AbnInput): Promise<Buffer> => {
    const client = db.prepare('SELECT first_name, last_name FROM clients WHERE id = ? AND deleted_at IS NULL').get(clientId) as any;
    if (!client) throw new Error('Client not found');
    const practice = (db.prepare('SELECT * FROM practice WHERE id = 1').get() as any) || {};
    if (!String(practice.name || '').trim()) throw new Error(ABN_NEEDS_PRACTICE);
    const cityLine = [practice.city, practice.state].filter(Boolean).join(', ') + (practice.zip ? ` ${practice.zip}` : '');
    const bytes = await fillAbn(readAbnTemplate(app.getAppPath()), {
      patientName: `${client.first_name || ''} ${client.last_name || ''}`.trim(),
      idNumber: abn.idNumber,
      notifierLines: [practice.name, practice.address, cityLine, practice.phone].map((l: any) => String(l || '').trim()),
      service: String(abn.service || ''),
      reason: String(abn.reason || ''),
      cost: String(abn.cost || ''),
      additionalInfo: abn.additionalInfo,
    });
    return Buffer.from(bytes);
  };

  /** Open the filled ABN in the PDF viewer so the practice can check it before sending. */
  safeHandle('intakeForms:previewAbn', async (_event, args: { clientId: number; abn: AbnInput }) => {
    const buf = await buildClientAbn(args.clientId, args.abn);
    const tmpDir = path.join(app.getPath('temp'), 'pocketchart-intake-forms');
    fs.mkdirSync(tmpDir, { recursive: true });
    const tmpPath = path.join(tmpDir, `ABN-preview-${args.clientId}-${Date.now()}.pdf`);
    fs.writeFileSync(tmpPath, buf);
    const err = await shell.openPath(tmpPath);
    if (err) throw new Error(err);
    return true;
  });

  /** The filled ABN as bytes, for the built-in PDF viewer (no temp file). */
  safeHandle('intakeForms:buildAbnPdf', async (_event, args: { clientId: number; abn: AbnInput }) => {
    const buf = await buildClientAbn(args.clientId, args.abn);
    return { base64Pdf: buf.toString('base64'), filename: `ABN-preview-${args.clientId}.pdf` };
  });

  /** Plain-words problems that would make the ABN invalid (blank boxes, ____ left, an SSN as ID). */
  safeHandle('intakeForms:checkAbn', (_event, abn: AbnInput) => {
    const practice = db.prepare('SELECT name FROM practice WHERE id = 1').get() as any;
    const problems = String(practice?.name || '').trim() ? [] : [ABN_NEEDS_PRACTICE];
    return problems.concat(abnProblems({
      service: String(abn?.service || ''), reason: String(abn?.reason || ''), cost: String(abn?.cost || ''), idNumber: abn?.idNumber,
    }));
  });

  safeHandle('intakeForms:fax', async (_event, args: {
    templateIds: number[];
    clientId: number;
    faxNumber: string;
    recipientName?: string;
    coverNote?: string;
    /** Save this number as the client's fax number for next time. */
    saveFaxToClient?: boolean;
    /** Add Medicare's ABN (CMS-R-131), filled for this client, after the forms. */
    abn?: AbnInput | null;
  }) => {
    const provider = faxRouter.getProvider(); // throws if no fax service is connected
    if (!args.clientId) throw new Error('Choose a client first');
    const templateIds = Array.isArray(args.templateIds) ? args.templateIds : [];
    if (!templateIds.length && !args.abn) throw new Error('No forms selected');
    if (args.abn) {
      const problems = abnProblems({ service: String(args.abn.service || ''), reason: String(args.abn.reason || ''), cost: String(args.abn.cost || ''), idNumber: args.abn.idNumber });
      if (problems.length) throw new Error(`ABN: ${problems[0]}`);
    }
    const faxNumber = String(args.faxNumber || '').trim();
    const digits = faxNumber.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 11) throw new Error('Enter a 10-digit fax number');

    const client = db.prepare('SELECT id, first_name, last_name, fax FROM clients WHERE id = ? AND deleted_at IS NULL').get(args.clientId) as any;
    if (!client) throw new Error('Client not found');
    const clientName = `${client.first_name || ''} ${client.last_name || ''}`.trim() || 'Patient';

    // The forms (if any), then the ABN (if any), as one document.
    let formNames: string[] = [];
    const parts: Buffer[] = [];
    if (templateIds.length) {
      const { base64Pdf, templates } = await buildIntakePacket({ templateIds, clientId: args.clientId, fillable: false });
      parts.push(Buffer.from(base64Pdf, 'base64'));
      formNames = (templates as any[]).map((t) => t.name).filter(Boolean);
    }
    const abnBuffer = args.abn ? await buildClientAbn(args.clientId, args.abn) : null;
    if (abnBuffer) parts.push(abnBuffer);
    let packetBuffer = parts[0];
    if (parts.length > 1) {
      const merged = await PDFLibDocument.create();
      for (const part of parts) {
        const src = await PDFLibDocument.load(part);
        const pages = await merged.copyPages(src, src.getPageIndices());
        pages.forEach((pg) => merged.addPage(pg));
      }
      packetBuffer = Buffer.from(await merged.save());
    }
    const sentLabel = [
      formNames.length ? `Intake packet: ${formNames.join(', ')}` : '',
      abnBuffer ? 'Medicare ABN (CMS-R-131)' : '',
    ].filter(Boolean).join(' + ');

    let packetPages = 1;
    try { packetPages = (await PDFLibDocument.load(packetBuffer)).getPageCount(); } catch { /* keep 1 */ }

    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() as any;
    const coverNote = String(args.coverNote || '').trim().slice(0, 600);
    const coverBuffer = buildFaxCoverPage({
      practice,
      recipientName: (args.recipientName || '').trim() || clientName,
      recipientFax: faxNumber,
      clientName,
      documentLabel: formNames.length ? (abnBuffer ? 'Intake Packet and Medicare ABN' : 'Intake Packet') : 'Medicare ABN',
      totalPages: packetPages + 1,
      practiceFax: faxRouter.getProviderFaxNumber(),
      note: coverNote,
    });
    const finalBuffer = await mergePdfs(coverBuffer, packetBuffer);
    const fileName = `${formNames.length ? 'Intake_Packet' : 'ABN'}_${clientName.replace(/[^\w]+/g, '_')}_${new Date().toISOString().slice(0, 10)}.pdf`;

    const result = await provider.sendFax({
      toFaxNumber: faxNumber,
      files: [{ fileName, contentBase64: finalBuffer.toString('base64') }],
      senderName: practice?.name || '',
    });
    if (!result.success) {
      auditLog({ actionType: 'intake_fax_failed', entityType: 'client', entityId: args.clientId, clientId: args.clientId, detail: { fax: faxNumber, forms: formNames, abn: abnBuffer ? true : undefined, error: result.error || undefined } });
      throw new Error(result.error || 'Failed to send fax');
    }

    // Keep the exact copy that went out (cover sheet included) in the client's documents.
    let documentId: number | null = null;
    try {
      const clientDocsDir = path.join(getDataPath(), 'documents', String(args.clientId));
      fs.mkdirSync(clientDocsDir, { recursive: true });
      const uuidName = `${uuidv4()}.pdf`;
      fs.writeFileSync(path.join(clientDocsDir, uuidName), finalBuffer);
      const docResult = db.prepare(`
        INSERT INTO client_documents (client_id, filename, original_name, file_type, file_size, category, notes)
        VALUES (?, ?, ?, 'pdf', ?, 'correspondence', ?)
      `).run(args.clientId, uuidName, fileName, finalBuffer.length, `Faxed to the client at ${faxNumber}: ${sentLabel}`);
      documentId = Number(docResult.lastInsertRowid);
      // Medicare: keep the unsigned ABN on file while waiting for the signed one.
      if (abnBuffer) {
        const abnName = `${uuidv4()}.pdf`;
        fs.writeFileSync(path.join(clientDocsDir, abnName), abnBuffer);
        db.prepare(`
          INSERT INTO client_documents (client_id, filename, original_name, file_type, file_size, category, notes)
          VALUES (?, ?, ?, 'pdf', ?, 'correspondence', ?)
        `).run(args.clientId, abnName, `ABN_unsigned_${clientName.replace(/[^\w]+/g, '_')}_${new Date().toISOString().slice(0, 10)}.pdf`, abnBuffer.length,
          `Medicare ABN (CMS-R-131) faxed unsigned to ${faxNumber}. Waiting for the signed copy. Keep the signed ABN for 5 years.`);
      }
    } catch (err) {
      console.error('[IntakeFax] Sent, but could not keep a copy in the chart:', err);
    }

    const insertResult = db.prepare(`
      INSERT INTO fax_log (direction, client_id, physician_id, fax_number, document_id, srfax_id, provider_fax_id, fax_provider, status, pages, sent_at,
        return_expected, sent_label, abn_included)
      VALUES ('outbound', ?, NULL, ?, ?, ?, ?, ?, 'queued', ?, datetime('now', 'localtime'), 1, ?, ?)
    `).run(args.clientId, faxNumber, documentId, result.faxId, result.faxId, faxRouter.getProviderType() || '', packetPages + 1, sentLabel, abnBuffer ? 1 : 0);
    const faxLogId = Number(insertResult.lastInsertRowid);

    auditLog({
      actionType: 'intake_faxed',
      entityType: 'fax',
      entityId: faxLogId,
      clientId: args.clientId,
      detail: {
        fax: faxNumber, forms: formNames, pages: packetPages + 1, note: coverNote || undefined,
        abn: args.abn ? { service: args.abn.service, reason: args.abn.reason, cost: args.abn.cost } : undefined,
      },
    });

    if (args.saveFaxToClient && (client.fax || '') !== faxNumber) {
      db.prepare('UPDATE clients SET fax = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(faxNumber, args.clientId);
      auditLog({ actionType: 'client_modified', entityType: 'client', entityId: args.clientId, clientId: args.clientId, detail: { fields_changed: ['fax'] } });
    }

    return db.prepare('SELECT * FROM fax_log WHERE id = ?').get(faxLogId);
  });

  // Intake email template config (Settings → Intake Email). Subject + body are plain text
  // with {merge} fields; the HTML shell + attachment are added at send time.
  safeHandle('intakeEmail:getConfig', () => {
    const getSetting = (k: string): string | null => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as any)?.value ?? null;
    return {
      subject: getSetting('intake_email_subject') ?? DEFAULT_INTAKE_EMAIL_TEMPLATE.subject,
      body: getSetting('intake_email_body') ?? DEFAULT_INTAKE_EMAIL_TEMPLATE.body,
    };
  });

  safeHandle('intakeEmail:saveConfig', (_event, cfg: { subject?: string; body?: string }) => {
    requireTier('pro');
    const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    if (typeof cfg.subject === 'string') upsert.run('intake_email_subject', cfg.subject);
    if (typeof cfg.body === 'string') upsert.run('intake_email_body', cfg.body);
    return { success: true };
  });

  safeHandle('intakeForms:reorderTemplates', (_event, ids: number[]) => {
    const stmt = db.prepare("UPDATE intake_form_templates SET sort_order = ?, updated_at = datetime('now') WHERE id = ?");
    const txn = db.transaction(() => {
      ids.forEach((id: number, i: number) => stmt.run(i + 1, id));
    });
    txn();
    return true;
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Fax (SRFax) ──
  // ══════════════════════════════════════════════════════════════════════

  // Helper: generate a single document PDF buffer from a docType + id
  function buildDocumentPdf(docId: number, docType: string, fallbackClientId?: number): { buffer: Buffer; label: string; fileName: string; clientName: string } {
    if (docType === 'eval') {
      const evalItem = db.prepare('SELECT * FROM evaluations WHERE id = ? AND deleted_at IS NULL').get(docId) as any;
      if (!evalItem) throw new Error('Evaluation not found');
      const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(evalItem.client_id || fallbackClientId) as any;
      if (!client) throw new Error('Client not found');
      const buffer = buildSingleEvalPdf(client, evalItem);
      const evalTypeLabel = evalItem.eval_type === 'reassessment' ? 'Reassessment' : 'Evaluation';
      return { buffer, label: evalTypeLabel, fileName: `${evalTypeLabel}_${evalItem.eval_date || 'undated'}.pdf`, clientName: `${client.first_name} ${client.last_name}` };
    } else if (docType === 'note') {
      const note = db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(docId) as any;
      if (!note) throw new Error('Note not found');
      const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(note.client_id || fallbackClientId) as any;
      if (!client) throw new Error('Client not found');
      const noteFormatVal = (db.prepare("SELECT value FROM settings WHERE key = 'note_format'").get() as any)?.value || 'SOAP';
      const pdfSections = NOTE_FORMAT_SECTIONS[noteFormatVal as NoteFormat].filter((s: any) => s.label !== '(unused)');
      const buffer = buildSingleNotePdf(client, note, pdfSections);
      let prefix = 'Treatment Note';
      if (note.note_type === 'progress_report') prefix = 'Progress Report';
      else if (note.note_type === 'discharge') prefix = 'Discharge Summary';
      return { buffer, label: prefix, fileName: `${prefix.replace(/ /g, '_')}_${note.date_of_service || 'undated'}.pdf`, clientName: `${client.first_name} ${client.last_name}` };
    } else {
      const docRecord = db.prepare('SELECT * FROM client_documents WHERE id = ?').get(docId) as any;
      if (!docRecord) throw new Error('Document not found');
      // Chart documents live under documents/<client id>/ (see documents:open); older code wrote some flat.
      const inClientDir = path.join(getDataPath(), 'documents', String(docRecord.client_id), docRecord.filename);
      const docPath = fs.existsSync(inClientDir) ? inClientDir : path.join(getDataPath(), 'documents', docRecord.filename);
      if (!fs.existsSync(docPath)) throw new Error('Document file not found on disk');
      const buffer = fs.readFileSync(docPath);
      return { buffer, label: docRecord.category?.replace(/_/g, ' ') || 'Document', fileName: docRecord.original_name || docRecord.filename, clientName: '' };
    }
  }

  safeHandle('fax:send', async (_event, data: {
    documentId?: number;
    docType?: 'eval' | 'note' | 'document';
    documents?: Array<{ id: number; type: 'eval' | 'note' | 'document' }>;
    physicianId?: number;
    faxNumber: string;
    clientId?: number;
    requestSignature?: boolean;
    recipientName?: string;
    /** A short note from the sender, printed on the cover sheet. */
    coverNote?: string;
  }) => {
    const provider = faxRouter.getProvider(); // Throws if not configured
    const coverNote = String(data.coverNote || '').trim().slice(0, 600);

    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() as any;
    let clientName = 'Patient';
    const documentLabels: string[] = [];
    const pdfBuffers: Buffer[] = [];
    let fileName = 'document.pdf';

    // Look up physician name for cover page. Prefer the directory record; fall back to
    // the free-text recipient name the sender saw in the dialog (e.g. a referring MD
    // that isn't in the Physician Directory) so the cover sheet still names a recipient.
    let recipientName = (data.recipientName || '').trim();
    if (data.physicianId) {
      const phys = db.prepare('SELECT name FROM physicians WHERE id = ?').get(data.physicianId) as any;
      if (phys) recipientName = phys.name;
    }

    // Look up client name
    if (data.clientId) {
      const cl = db.prepare('SELECT first_name, last_name FROM clients WHERE id = ?').get(data.clientId) as any;
      if (cl) clientName = `${cl.first_name} ${cl.last_name}`;
    }

    // Build list of documents to process — support both single doc and multi-doc
    const docList: Array<{ id: number; type: string }> = [];
    if (data.documents && data.documents.length > 0) {
      docList.push(...data.documents);
    } else if (data.documentId) {
      docList.push({ id: data.documentId, type: data.docType || 'document' });
    }

    if (docList.length === 0) throw new Error('No documents selected to fax');

    // Generate PDFs for each document
    for (const doc of docList) {
      const result = buildDocumentPdf(doc.id, doc.type, data.clientId);
      pdfBuffers.push(result.buffer);
      documentLabels.push(result.label);
      if (result.clientName) clientName = result.clientName;
      if (docList.length === 1) fileName = result.fileName;
    }

    // If multiple docs, set a combined filename
    if (docList.length > 1) {
      fileName = `Fax_${docList.length}_documents_${new Date().toISOString().split('T')[0]}.pdf`;
    }

    // Merge all document PDFs into one
    let documentBuffer: Buffer;
    if (pdfBuffers.length === 1) {
      documentBuffer = pdfBuffers[0];
    } else {
      const mergedDoc = await PDFLibDocument.create();
      for (const buf of pdfBuffers) {
        try {
          const srcDoc = await PDFLibDocument.load(buf);
          const pages = await mergedDoc.copyPages(srcDoc, srcDoc.getPageIndices());
          for (const page of pages) mergedDoc.addPage(page);
        } catch (err) {
          console.error('[Fax] Failed to merge a document PDF, skipping:', err);
        }
      }
      documentBuffer = Buffer.from(await mergedDoc.save());
    }

    // Get practice fax number (caller ID) for cover page "return fax" line
    const practiceFax = faxRouter.getProviderFaxNumber();

    // Count document pages for cover page "Pages:" field
    let docPageCount = 1;
    try {
      const tempDoc = await PDFLibDocument.load(documentBuffer);
      docPageCount = tempDoc.getPageCount();
    } catch { /* non-PDF file, assume 1 page */ }

    // Build document label for cover page
    const documentLabel = docList.length === 1
      ? documentLabels[0]
      : `${docList.length} Documents (${documentLabels.join(', ')})`;

    // Generate cover page
    const coverBuffer = buildFaxCoverPage({
      practice,
      recipientName,
      recipientFax: data.faxNumber,
      clientName,
      documentLabel,
      totalPages: docPageCount + 1, // +1 for cover page
      requestSignature: data.requestSignature,
      practiceFax,
      note: coverNote,
    });

    // Merge cover page + document(s) into single PDF
    const finalBuffer = await mergePdfs(coverBuffer, documentBuffer);
    const fileContent = finalBuffer.toString('base64');

    // Send via active fax provider
    const result = await provider.sendFax({
      toFaxNumber: data.faxNumber,
      files: [{ fileName, contentBase64: fileContent }],
      senderName: practice?.name || '',
    });

    if (!result.success) {
      throw new Error(result.error || 'Failed to send fax');
    }

    // Only store document_id when it's a single client_documents FK
    const faxLogDocId = (docList.length === 1 && docList[0].type === 'document') ? docList[0].id : null;

    // Track which eval/note was faxed (if exactly one in the list)
    const evalIds = docList.filter(d => d.type === 'eval').map(d => d.id);
    const noteIds = docList.filter(d => d.type === 'note').map(d => d.id);
    const faxLogEvalId = evalIds.length === 1 ? evalIds[0] : null;
    const faxLogNoteId = noteIds.length === 1 ? noteIds[0] : null;

    const currentProviderType = faxRouter.getProviderType() || '';

    const insertResult = db.prepare(`
      INSERT INTO fax_log (direction, client_id, physician_id, fax_number, document_id, eval_id, note_id, srfax_id, provider_fax_id, fax_provider, status, sent_at)
      VALUES ('outbound', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', datetime('now', 'localtime'))
    `).run(
      data.clientId || null,
      data.physicianId || null,
      data.faxNumber,
      faxLogDocId,
      faxLogEvalId,
      faxLogNoteId,
      result.faxId, // backward compat: also store in srfax_id
      result.faxId,
      currentProviderType
    );

    // Keep what the cover sheet said with the record of the fax.
    if (coverNote) {
      auditLog({ actionType: 'fax_cover_note', entityType: 'fax', entityId: Number(insertResult.lastInsertRowid), clientId: data.clientId || null, detail: { note: coverNote } });
    }

    return db.prepare('SELECT * FROM fax_log WHERE id = ?').get(insertResult.lastInsertRowid);
  });

  safeHandle('fax:getStatus', (_event, faxLogId: number) => {
    const entry = db.prepare('SELECT * FROM fax_log WHERE id = ?').get(faxLogId) as any;
    if (!entry) throw new Error('Fax log entry not found');
    return entry;
  });

  safeHandle('fax:listInbox', () => {
    return db.prepare(`
      SELECT fl.*,
        c.first_name || ' ' || c.last_name AS client_name,
        p.name AS physician_name,
        cd.original_name AS document_name
      FROM fax_log fl
      LEFT JOIN clients c ON fl.client_id = c.id
      LEFT JOIN physicians p ON fl.physician_id = p.id
      LEFT JOIN client_documents cd ON fl.document_id = cd.id
      WHERE fl.direction = 'inbound'
      ORDER BY fl.created_at DESC
    `).all();
  });

  /**
   * Dashboard "Faxes out": everything faxed in the last `days` days, plus anything still waiting
   * to come back signed (up to 120 days). "Back" means marked by hand, or a returned fax was
   * filed to the chart and linked to this send.
   */
  safeHandle('fax:listTracked', (_event, opts?: { days?: number }) => {
    const days = Math.max(1, Math.min(365, Number(opts?.days) || 30));
    return db.prepare(`
      SELECT fl.id, fl.client_id, fl.physician_id, fl.fax_number, fl.status, fl.pages, fl.error_message,
        fl.sent_at, fl.created_at, fl.eval_id, fl.note_id, fl.document_id,
        COALESCE(fl.return_expected, 0) AS return_expected, fl.returned_at, COALESCE(fl.return_note, '') AS return_note,
        COALESCE(fl.sent_label, '') AS sent_label, COALESCE(fl.abn_included, 0) AS abn_included,
        TRIM(COALESCE(c.first_name, '') || ' ' || COALESCE(c.last_name, '')) AS client_name,
        p.name AS physician_name,
        cd.original_name AS document_name,
        e.eval_type, n.note_type,
        (SELECT MIN(COALESCE(inb.received_at, inb.created_at)) FROM fax_log inb
          WHERE inb.linked_outbound_fax_id = fl.id AND inb.direction = 'inbound') AS received_back_at,
        (SELECT COUNT(*) FROM fax_log r WHERE r.direction = 'outbound' AND r.id > fl.id
          AND r.document_id = fl.document_id AND r.fax_number = fl.fax_number) AS resent
      FROM fax_log fl
      LEFT JOIN clients c ON fl.client_id = c.id
      LEFT JOIN physicians p ON fl.physician_id = p.id
      LEFT JOIN client_documents cd ON fl.document_id = cd.id
      LEFT JOIN evaluations e ON e.id = fl.eval_id
      LEFT JOIN notes n ON n.id = fl.note_id
      WHERE fl.direction = 'outbound'
        AND (
          COALESCE(fl.sent_at, fl.created_at) >= datetime('now', 'localtime', ?)
          OR (COALESCE(fl.return_expected, 0) = 1 AND fl.returned_at IS NULL AND fl.status != 'failed'
              AND COALESCE(fl.sent_at, fl.created_at) >= datetime('now', 'localtime', '-120 days'))
        )
      ORDER BY COALESCE(fl.sent_at, fl.created_at) DESC
      LIMIT 200
    `).all(`-${days} days`);
  });

  /** "Got it": the signed copy came back some other way (in person, mail, email). Undo with returned=false. */
  safeHandle('fax:markReturned', (_event, args: { faxLogId: number; returned: boolean; note?: string }) => {
    const row = db.prepare("SELECT id, client_id FROM fax_log WHERE id = ? AND direction = 'outbound'").get(args.faxLogId) as any;
    if (!row) throw new Error('Fax not found');
    if (args.returned) {
      db.prepare("UPDATE fax_log SET returned_at = datetime('now', 'localtime'), return_note = ? WHERE id = ?")
        .run(String(args.note || '').trim().slice(0, 300), args.faxLogId);
    } else {
      db.prepare("UPDATE fax_log SET returned_at = NULL, return_note = '' WHERE id = ?").run(args.faxLogId);
    }
    auditLog({
      actionType: args.returned ? 'fax_marked_returned' : 'fax_unmarked_returned',
      entityType: 'fax', entityId: args.faxLogId, clientId: row.client_id ?? undefined,
      detail: args.returned && args.note ? { note: String(args.note).slice(0, 300) } : undefined,
    });
    return db.prepare('SELECT * FROM fax_log WHERE id = ?').get(args.faxLogId);
  });

  /**
   * Send a failed fax again, exactly as it went out the first time (the copy kept in the
   * client's documents, cover sheet included). Only faxes that kept such a copy can be retried here.
   */
  safeHandle('fax:retry', async (_event, faxLogId: number) => {
    const provider = faxRouter.getProvider();
    const row = db.prepare("SELECT * FROM fax_log WHERE id = ? AND direction = 'outbound'").get(faxLogId) as any;
    if (!row) throw new Error('Fax not found');
    if (row.status !== 'failed') throw new Error('Only a failed fax can be sent again');
    if (!row.document_id || !row.return_expected) throw new Error('Send this one again from the Fax Center');
    const doc = db.prepare('SELECT client_id, filename, original_name FROM client_documents WHERE id = ?').get(row.document_id) as any;
    if (!doc) throw new Error('The copy of this fax is no longer in the chart');
    const nested = path.join(getDataPath(), 'documents', String(doc.client_id), doc.filename);
    const filePath = fs.existsSync(nested) ? nested : path.join(getDataPath(), 'documents', doc.filename);
    if (!fs.existsSync(filePath)) throw new Error('The copy of this fax is no longer in the chart');
    const buf = fs.readFileSync(filePath);
    const practice = db.prepare('SELECT name FROM practice WHERE id = 1').get() as any;
    const result = await provider.sendFax({
      toFaxNumber: row.fax_number,
      files: [{ fileName: doc.original_name || 'fax.pdf', contentBase64: buf.toString('base64') }],
      senderName: practice?.name || '',
    });
    if (!result.success) {
      auditLog({ actionType: 'fax_retry_failed', entityType: 'fax', entityId: faxLogId, clientId: row.client_id ?? undefined, detail: { fax: row.fax_number, error: result.error || undefined } });
      throw new Error(result.error || 'Failed to send fax');
    }
    const ins = db.prepare(`
      INSERT INTO fax_log (direction, client_id, physician_id, fax_number, document_id, srfax_id, provider_fax_id, fax_provider, status, pages, sent_at,
        return_expected, sent_label, abn_included, eval_id, note_id)
      VALUES ('outbound', ?, ?, ?, ?, ?, ?, ?, 'queued', ?, datetime('now', 'localtime'), ?, ?, ?, ?, ?)
    `).run(row.client_id, row.physician_id, row.fax_number, row.document_id, result.faxId, result.faxId, faxRouter.getProviderType() || '',
      row.pages || 0, row.return_expected || 0, row.sent_label || '', row.abn_included || 0, row.eval_id ?? null, row.note_id ?? null);
    const newId = Number(ins.lastInsertRowid);
    // The failed attempt stays in the log but stops showing as something to act on.
    db.prepare("UPDATE fax_log SET error_message = TRIM(COALESCE(error_message, '') || ' (sent again)') WHERE id = ?").run(faxLogId);
    db.prepare("UPDATE fax_log SET return_expected = 0 WHERE id = ?").run(faxLogId);
    auditLog({ actionType: 'fax_retried', entityType: 'fax', entityId: newId, clientId: row.client_id ?? undefined, detail: { fax: row.fax_number, retry_of: faxLogId } });
    return db.prepare('SELECT * FROM fax_log WHERE id = ?').get(newId);
  });

  safeHandle('fax:listOutbox', () => {
    return db.prepare(`
      SELECT fl.*,
        c.first_name || ' ' || c.last_name AS client_name,
        p.name AS physician_name,
        cd.original_name AS document_name
      FROM fax_log fl
      LEFT JOIN clients c ON fl.client_id = c.id
      LEFT JOIN physicians p ON fl.physician_id = p.id
      LEFT JOIN client_documents cd ON fl.document_id = cd.id
      WHERE fl.direction = 'outbound'
      ORDER BY fl.created_at DESC
    `).all();
  });

  safeHandle('fax:retrieveFax', async (_event, providerFaxId: string) => {
    const provider = faxRouter.getProvider();
    const base64Pdf = await provider.downloadFax(providerFaxId, 'in');
    return { base64Pdf, filename: `fax_${providerFaxId}.pdf` };
  });

  safeHandle('fax:matchToClient', (_event, faxLogId: number, clientId: number) => {
    db.prepare(
      "UPDATE fax_log SET client_id = ?, matched_confidence = 'exact' WHERE id = ?"
    ).run(clientId, faxLogId);
    return db.prepare('SELECT * FROM fax_log WHERE id = ?').get(faxLogId);
  });

  // Get all outbound faxes with eval/note links for a client (for sent/received-back markers)
  safeHandle('faxLog:getOutboundByClient', (_event, clientId: number) => {
    return db.prepare(`
      SELECT fl.id, fl.eval_id, fl.note_id, fl.document_id, fl.status, fl.sent_at,
        (SELECT COUNT(*) FROM fax_log inb
         WHERE inb.linked_outbound_fax_id = fl.id AND inb.direction = 'inbound') AS has_received_back
      FROM fax_log fl
      WHERE fl.client_id = ? AND fl.direction = 'outbound'
        AND (fl.eval_id IS NOT NULL OR fl.note_id IS NOT NULL)
      ORDER BY fl.sent_at DESC
    `).all(clientId);
  });

  // Save a received fax to a client's chart as a document
  safeHandle('fax:saveToChart', async (_event, data: {
    faxLogId: number;
    clientId: number;
    category: string;
    linkToOutboundFaxId?: number;
  }) => {
    const provider = faxRouter.getProvider();

    const faxEntry = db.prepare('SELECT * FROM fax_log WHERE id = ?').get(data.faxLogId) as any;
    if (!faxEntry) throw new Error('Fax log entry not found');
    const faxId = faxEntry.provider_fax_id || faxEntry.srfax_id;
    if (!faxId) throw new Error('No provider fax ID for this entry');

    // 1. Retrieve the PDF from the fax provider
    const base64Pdf = await provider.downloadFax(faxId, 'in');
    if (!base64Pdf) throw new Error('Failed to retrieve fax PDF from provider');

    // 2. Save PDF to filesystem
    const uuidName = `${uuidv4()}.pdf`;
    const clientDocsDir = path.join(getDataPath(), 'documents', String(data.clientId));
    fs.mkdirSync(clientDocsDir, { recursive: true });
    const destPath = path.join(clientDocsDir, uuidName);
    fs.writeFileSync(destPath, Buffer.from(base64Pdf, 'base64'));
    const fileSize = fs.statSync(destPath).size;

    // 3. Create client_documents record
    // Named for what we were waiting on, so the chart says what the file is.
    const awaited = data.linkToOutboundFaxId
      ? db.prepare(`
          SELECT ob.eval_id, ob.note_id, ob.sent_label, ob.abn_included,
                 e.eval_type, e.eval_date, n.note_type, n.date_of_service AS note_date
          FROM fax_log ob
          LEFT JOIN evaluations e ON e.id = ob.eval_id
          LEFT JOIN notes n ON n.id = ob.note_id
          WHERE ob.id = ?
        `).get(data.linkToOutboundFaxId) as any
      : null;
    const originalName = receivedFaxName({
      awaited,
      category: data.category,
      faxNumber: faxEntry.fax_number,
      receivedAt: faxEntry.received_at || faxEntry.created_at,
    });

    const docResult = db.prepare(`
      INSERT INTO client_documents (client_id, filename, original_name, file_type, file_size, category)
      VALUES (?, ?, ?, 'application/pdf', ?, ?)
    `).run(
      data.clientId,
      uuidName,
      originalName,
      fileSize,
      data.category || 'correspondence'
    );

    // 4. Update fax_log: set document_id + optionally link to outbound fax
    if (data.linkToOutboundFaxId) {
      db.prepare(`
        UPDATE fax_log SET document_id = ?, client_id = ?, matched_confidence = 'exact',
          linked_outbound_fax_id = ?, status = 'matched'
        WHERE id = ?
      `).run(docResult.lastInsertRowid, data.clientId, data.linkToOutboundFaxId, data.faxLogId);
      db.prepare(`
        UPDATE fax_log SET returned_at = COALESCE(returned_at, datetime('now', 'localtime'))
        WHERE id = ? AND COALESCE(return_expected, 0) = 1
      `).run(data.linkToOutboundFaxId);
    } else {
      db.prepare(`
        UPDATE fax_log SET document_id = ?, client_id = ?, matched_confidence = 'exact', status = 'matched'
        WHERE id = ?
      `).run(docResult.lastInsertRowid, data.clientId, data.faxLogId);
    }

    // Auto-advance recert stepper when receiving signed POC or recertification
    if (['signed_poc', 'recertification'].includes(data.category)) {
      const complianceRow = db.prepare(
        'SELECT tracking_enabled FROM compliance_tracking WHERE client_id = ?'
      ).get(data.clientId) as any;
      if (complianceRow?.tracking_enabled) {
        db.prepare(`
          UPDATE compliance_tracking
          SET recert_md_signature_status = 'received',
              recert_md_signature_received = 1,
              updated_at = CURRENT_TIMESTAMP
          WHERE client_id = ?
        `).run(data.clientId);
      }
    }

    return db.prepare('SELECT * FROM fax_log WHERE id = ?').get(data.faxLogId);
  });

  safeHandle('fax:pollStatuses', async () => {
    if (!faxRouter.isConfigured()) return { updated: 0 };
    const provider = faxRouter.getProvider();

    const pending = db.prepare(
      "SELECT * FROM fax_log WHERE direction = 'outbound' AND status IN ('queued', 'sending')"
    ).all() as any[];

    let updated = 0;
    for (const entry of pending) {
      const faxId = entry.provider_fax_id || entry.srfax_id;
      if (!faxId) continue;
      try {
        const status = await provider.checkStatus(faxId);
        let newStatus = entry.status;
        if (status.status === 'sent') newStatus = 'sent';
        else if (status.status === 'failed') newStatus = 'failed';
        else if (status.status === 'sending') newStatus = 'sending';

        if (newStatus !== entry.status) {
          db.prepare(
            'UPDATE fax_log SET status = ?, pages = ?, error_message = ? WHERE id = ?'
          ).run(newStatus, status.pages || 0, status.errorMessage || '', entry.id);
          updated++;
        }
      } catch (err) {
        console.error(`[Fax] Failed to poll status for ${faxId}:`, err);
      }
    }

    return { updated };
  });

  /**
   * Smart inbound matching: for every unfiled inbound fax (no document yet, not dismissed,
   * received in the last 90 days), find outbound evals/notes we faxed to that same number that
   * are still waiting for their signed copy. The renderer turns these into a one-click
   * "file to chart + mark signature received" prompt.
   */
  const getInboundSuggestions = (): any[] => {
    const inbound = db.prepare(`
      SELECT fl.id, fl.fax_number, fl.provider_fax_id, fl.srfax_id, fl.received_at, fl.created_at, fl.pages
      FROM fax_log fl
      WHERE fl.direction = 'inbound' AND fl.document_id IS NULL
        AND COALESCE(fl.suggestion_dismissed, 0) = 0
        AND fl.fax_number != ''
        AND COALESCE(fl.received_at, fl.created_at) >= datetime('now', '-90 days')
      ORDER BY COALESCE(fl.received_at, fl.created_at) DESC
    `).all() as any[];
    if (inbound.length === 0) return [];

    const outbound = db.prepare(`
      SELECT ob.id, ob.fax_number, ob.sent_at, ob.created_at, ob.client_id, ob.eval_id, ob.note_id, ob.status,
             ob.sent_label, COALESCE(ob.abn_included, 0) AS abn_included,
             c.first_name, c.last_name,
             p.name AS physician_name,
             e.eval_date, e.eval_type,
             n.date_of_service AS note_date, n.note_type,
             (SELECT COUNT(*) FROM fax_log x WHERE x.linked_outbound_fax_id = ob.id AND x.direction = 'inbound') AS received_back
      FROM fax_log ob
      JOIN clients c ON c.id = ob.client_id AND c.deleted_at IS NULL
      LEFT JOIN physicians p ON p.id = ob.physician_id
      LEFT JOIN evaluations e ON e.id = ob.eval_id
      LEFT JOIN notes n ON n.id = ob.note_id
      WHERE ob.direction = 'outbound' AND ob.status != 'failed'
        AND (ob.eval_id IS NOT NULL OR ob.note_id IS NOT NULL
             OR (COALESCE(ob.return_expected, 0) = 1 AND ob.returned_at IS NULL))
    `).all() as any[];
    const awaiting = outbound.filter(o => !o.received_back);
    if (awaiting.length === 0) return [];

    const physByFax = db.prepare("SELECT name, fax_number FROM physicians WHERE deleted_at IS NULL AND fax_number != ''").all() as Array<{ name: string; fax_number: string }>;
    const fmt = (d?: string | null) => {
      if (!d) return '';
      const dt = new Date(d.length === 10 ? d + 'T12:00:00' : d.replace(' ', 'T'));
      return isNaN(dt.getTime()) ? d : dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    };

    const out: any[] = [];
    for (const inb of inbound) {
      const num = normalizeFaxNumber(inb.fax_number);
      if (!num) continue;
      const candidates = awaiting
        .filter(o => normalizeFaxNumber(o.fax_number) === num)
        .sort((a, b) => String(b.sent_at || b.created_at).localeCompare(String(a.sent_at || a.created_at)))
        .map(o => {
          let label: string;
          let suggestedCategory: string;
          if (!o.eval_id && !o.note_id) {
            // Intake packet and/or ABN faxed to the client, coming back signed.
            label = `${o.abn_included && !String(o.sent_label || '').startsWith('Intake') ? 'Signed Medicare ABN' : o.abn_included ? 'Signed intake packet and ABN' : 'Signed intake packet'}`;
            suggestedCategory = 'intake_form';
          } else if (o.eval_id) {
            const kind = o.eval_type === 'reassessment' ? 'Recertification' : o.eval_type === 'discharge' ? 'Discharge' : 'Initial';
            label = `${kind} evaluation (${fmt(o.eval_date)})`;
            suggestedCategory = o.eval_type === 'reassessment' ? 'recertification' : 'signed_poc';
          } else {
            const kind = o.note_type === 'progress_report' ? 'Progress report' : o.note_type === 'recertification' ? 'Recertification' : o.note_type === 'discharge' ? 'Discharge summary' : 'Treatment note';
            label = `${kind} (${fmt(o.note_date)})`;
            suggestedCategory = o.note_type === 'recertification' ? 'recertification' : o.note_type === 'progress_report' ? 'signed_poc' : 'correspondence';
          }
          const catLabels: Record<string, string> = { signed_poc: 'Signed Plan of Care', recertification: 'Recertification', correspondence: 'Correspondence', intake_form: 'Intake / Consent Forms' };
          return {
            outboundFaxId: o.id,
            clientId: o.client_id,
            clientName: `${o.first_name || ''} ${o.last_name || ''}`.trim(),
            evalId: o.eval_id ?? null,
            noteId: o.note_id ?? null,
            label,
            sentAt: o.sent_at || o.created_at || null,
            physicianName: o.physician_name || null,
            suggestedCategory,
            suggestedCategoryLabel: catLabels[suggestedCategory] || suggestedCategory,
          };
        });
      if (candidates.length === 0) continue;
      const phys = physByFax.find(p => normalizeFaxNumber(p.fax_number) === num);
      out.push({
        faxLogId: inb.id,
        providerFaxId: inb.provider_fax_id || inb.srfax_id || '',
        fromFaxNumber: inb.fax_number,
        physicianName: phys?.name || candidates[0].physicianName || null,
        receivedAt: inb.received_at || inb.created_at || null,
        pages: inb.pages || 0,
        candidates,
      });
    }
    return out;
  };

  safeHandle('fax:getInboundSuggestions', () => getInboundSuggestions());

  safeHandle('fax:dismissInboundSuggestion', (_event, faxLogId: number) => {
    db.prepare('UPDATE fax_log SET suggestion_dismissed = 1 WHERE id = ? AND direction = \'inbound\'').run(faxLogId);
    return true;
  });

  safeHandle('fax:pollInbox', async () => {
    if (!faxRouter.isConfigured()) return { newFaxes: 0, suggestions: [] };
    const provider = faxRouter.getProvider();
    const currentProviderType = faxRouter.getProviderType() || '';

    try {
      const inboxEntries = await provider.getInbox();
      let newFaxes = 0;

      for (const entry of inboxEntries) {
        // Check for duplicates using provider_fax_id (or legacy srfax_id)
        const existing = db.prepare(
          "SELECT id FROM fax_log WHERE (provider_fax_id = ? OR srfax_id = ?) AND direction = 'inbound'"
        ).get(entry.faxId, entry.faxId);

        if (!existing) {
          const match = matchFaxToClient(entry.fromFaxNumber, db);
          db.prepare(`
            INSERT INTO fax_log (direction, client_id, fax_number, srfax_id, provider_fax_id, fax_provider, status, pages, received_at, matched_confidence)
            VALUES ('inbound', ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            match.clientId,
            entry.fromFaxNumber,
            entry.faxId, // backward compat: also store in srfax_id
            entry.faxId,
            currentProviderType,
            match.clientId ? 'matched' : 'unmatched',
            entry.pages,
            entry.receivedAt,
            match.confidence
          );
          newFaxes++;
        }
      }

      return { newFaxes, suggestions: getInboundSuggestions() };
    } catch (err) {
      console.error('[Fax] Failed to poll inbox:', err);
      return { newFaxes: 0, suggestions: getInboundSuggestions() };
    }
  });

  // ── Fax Provider Management ──

  safeHandle('fax:setProvider', (_event, type: FaxProviderType, credentials: Record<string, string>) => {
    requireTier('pro');
    faxRouter.setProvider(type, credentials, db, encryptSecure);
    auditLog({ actionType: 'fax_provider_set', entityType: 'settings', entityId: 0, detail: { provider: type } });
    return true;
  });

  safeHandle('fax:getProviderStatus', () => {
    return {
      configured: faxRouter.isConfigured(),
      provider: faxRouter.getProviderType(),
      faxNumber: faxRouter.getProviderFaxNumber(),
    };
  });

  safeHandle('fax:testProvider', async () => {
    requireTier('pro');
    return faxRouter.testConnection();
  });

  safeHandle('fax:removeProvider', () => {
    requireTier('pro');
    faxRouter.removeProvider(db);
    auditLog({ actionType: 'fax_provider_removed', entityType: 'settings', entityId: 0, detail: {} });
    return true;
  });

  // ── Email Provider Management + Send ──

  safeHandle('email:setProvider', (_event, type: EmailProviderType, credentials: Record<string, string>) => {
    requireTier('pro');
    messagingRouter.setEmailProvider(type, credentials, db, encryptSecure);
    auditLog({ actionType: 'email_provider_set', entityType: 'settings', entityId: 0, detail: { provider: type } });
    return true;
  });

  safeHandle('email:getProviderStatus', () => {
    return {
      configured: messagingRouter.isEmailConfigured(),
      provider: messagingRouter.getEmailProviderType(),
      fromAddress: messagingRouter.getEmailFromAddress(),
    };
  });

  safeHandle('email:testProvider', async () => {
    requireTier('pro');
    return messagingRouter.testEmailConnection();
  });

  safeHandle('email:removeProvider', () => {
    requireTier('pro');
    messagingRouter.removeEmailProvider(db);
    auditLog({ actionType: 'email_provider_removed', entityType: 'settings', entityId: 0, detail: {} });
    return true;
  });

  safeHandle('email:send', async (_event, params: { to: string; cc?: string; subject: string; bodyText: string; bodyHtml?: string; attachments?: Array<{ fileName: string; contentBase64: string; contentType?: string }>; replyTo?: string; clientId?: number; fromName?: string }) => {
    requireTier('pro');
    const provider = messagingRouter.getEmailProvider(); // throws if not configured
    // Default the From display name to the practice name so recipients see the practice,
    // not the email account's own profile name.
    const emailPracticeRow = db.prepare('SELECT name FROM practice WHERE id = 1').get() as any;
    const fromName = params.fromName || (emailPracticeRow?.name ? String(emailPracticeRow.name) : undefined);
    const result = await provider.sendEmail({ ...params, fromName });
    auditLog({
      actionType: 'email_sent',
      entityType: 'communication',
      entityId: 0,
      clientId: params.clientId ?? null,
      detail: { to: params.to, subject: params.subject, success: result.success, hasAttachments: !!(params.attachments && params.attachments.length) },
    });
    return result;
  });

  // ── SMS (Text Messaging) Provider Management ──

  safeHandle('sms:setProvider', (_event, type: SmsProviderType, credentials: Record<string, string>) => {
    requireTier('pro');
    messagingRouter.setSmsProvider(type, credentials, db, encryptSecure);
    auditLog({ actionType: 'sms_provider_set', entityType: 'settings', entityId: 0, detail: { provider: type } });
    return true;
  });

  safeHandle('sms:getProviderStatus', () => {
    return {
      configured: messagingRouter.isSmsConfigured(),
      provider: messagingRouter.getSmsProviderType(),
      fromNumber: messagingRouter.getSmsFromNumber(),
    };
  });

  safeHandle('sms:testProvider', async () => {
    requireTier('pro');
    return messagingRouter.testSmsConnection();
  });

  safeHandle('sms:removeProvider', () => {
    requireTier('pro');
    messagingRouter.removeSmsProvider(db);
    auditLog({ actionType: 'sms_provider_removed', entityType: 'settings', entityId: 0, detail: {} });
    return true;
  });

  // ── Appointment Reminder Engine ──
  // Invoked by the renderer poll loop (App.tsx) on launch + every few minutes.
  // Finds due appointments, sends via the client's channel, stamps reminder_status.
  const getReminderSetting = (key: string): string | null => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as any;
    return row?.value ?? null;
  };
  const loadReminderConfig = () => ({
    leadHours: parseInt(getReminderSetting('reminder_lead_hours') || '', 10) || 24,
    templates: {
      smsTemplate: getReminderSetting('reminder_tpl_sms') ?? DEFAULT_REMINDER_TEMPLATES.smsTemplate,
      emailSubject: getReminderSetting('reminder_tpl_email_subject') ?? DEFAULT_REMINDER_TEMPLATES.emailSubject,
      emailBody: getReminderSetting('reminder_tpl_email_body') ?? DEFAULT_REMINDER_TEMPLATES.emailBody,
      defaultMeetingLink: getReminderSetting('reminder_default_meeting_link') ?? DEFAULT_REMINDER_TEMPLATES.defaultMeetingLink,
    },
  });
  let reminderRunInFlight = false;
  safeHandle('reminders:runDue', async () => {
    if (!messagingRouter.isEmailConfigured() && !messagingRouter.isSmsConfigured()) {
      return { sent: 0, failed: 0, skipped: 0 };
    }
    if (reminderRunInFlight) return { sent: 0, failed: 0, skipped: 0, busy: true };
    reminderRunInFlight = true;
    try {
      const practiceRow = db.prepare('SELECT name FROM practice LIMIT 1').get() as any;
      const practiceName = (practiceRow?.name || 'your provider').toString();
      const { leadHours, templates } = loadReminderConfig();
      const summary = await sendDueReminders({ db, messagingRouter, practiceName, leadHours, templates });
      for (const r of summary.results) {
        auditLog({
          actionType: r.success ? 'reminder_sent' : 'reminder_failed',
          entityType: 'appointment',
          entityId: r.appointmentId,
          clientId: r.clientId,
          detail: { channel: r.channel, success: r.success, error: r.error || undefined },
        });
      }
      return { sent: summary.sent, failed: summary.failed, skipped: summary.skipped };
    } finally {
      reminderRunInFlight = false;
    }
  });

  // Manual send/resend of a reminder for a single appointment (calendar airplane button).
  safeHandle('reminders:sendForAppointment', async (_event, appointmentId: number) => {
    const practiceRow = db.prepare('SELECT name FROM practice LIMIT 1').get() as any;
    const practiceName = (practiceRow?.name || 'your provider').toString();
    const { templates } = loadReminderConfig();
    const result = await sendReminderForAppointment({ db, messagingRouter, practiceName, templates, appointmentId });
    if (result.status !== 'skipped') {
      auditLog({
        actionType: result.success ? 'reminder_sent' : 'reminder_failed',
        entityType: 'appointment',
        entityId: appointmentId,
        detail: { manual: true, channel: result.channel, error: result.error || undefined },
      });
    }
    return result;
  });

  safeHandle('reminders:getConfig', () => {
    const { leadHours, templates } = loadReminderConfig();
    return { leadHours, ...templates };
  });

  safeHandle('reminders:saveConfig', (_event, cfg: { leadHours?: number; smsTemplate?: string; emailSubject?: string; emailBody?: string; defaultMeetingLink?: string }) => {
    requireTier('pro');
    const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    if (cfg.leadHours != null) upsert.run('reminder_lead_hours', String(cfg.leadHours));
    if (cfg.smsTemplate != null) upsert.run('reminder_tpl_sms', cfg.smsTemplate);
    if (cfg.emailSubject != null) upsert.run('reminder_tpl_email_subject', cfg.emailSubject);
    if (cfg.emailBody != null) upsert.run('reminder_tpl_email_body', cfg.emailBody);
    if (cfg.defaultMeetingLink != null) upsert.run('reminder_default_meeting_link', cfg.defaultMeetingLink);
    auditLog({ actionType: 'reminder_config_saved', entityType: 'settings', entityId: 0, detail: {} });
    return { success: true };
  });

  // ── SMS Inbound — poll Twilio for replies, parse C/X → confirm/cancel ──
  // Polled (no webhook), matched to the client's reminded appointment by phone number.
  safeHandle('sms:pollInbox', async () => {
    if (!messagingRouter.isSmsConfigured()) return { confirmed: 0, cancelled: 0 };
    let provider;
    try { provider = messagingRouter.getSmsProvider(); } catch { return { confirmed: 0, cancelled: 0 }; }

    const sinceStr = getReminderSetting('sms_inbox_since');
    const since = sinceStr ? new Date(sinceStr) : new Date(Date.now() - 3 * 24 * 3600 * 1000);

    let inbound: Array<{ messageSid: string; from: string; body: string; receivedAt: string }>;
    try {
      inbound = await provider.getInbox(since);
    } catch (err) {
      console.error('[sms:pollInbox] failed to fetch inbox:', err);
      return { confirmed: 0, cancelled: 0 };
    }

    const norm = (p: string) => (p || '').replace(/\D/g, '').slice(-10);

    // Candidate appointments: reminded + not yet marked (small set). A Tentative visit only gets
    // here when a reminder was sent to it by hand.
    const candidates = db.prepare(`
      SELECT a.id, a.client_id, a.scheduled_date, a.scheduled_time, a.reminder_status, a.status, c.phone
      FROM appointments a JOIN clients c ON c.id = a.client_id
      WHERE a.reminder_status IN ('sent','confirmed') AND a.status IN ('scheduled', 'confirmed', 'tentative') AND a.deleted_at IS NULL
    `).all() as any[];

    let confirmed = 0;
    let cancelled = 0;
    let newestMs = since.getTime();

    for (const msg of inbound) {
      const t = new Date(msg.receivedAt).getTime();
      if (!Number.isNaN(t) && t > newestMs) newestMs = t;

      const body = (msg.body || '').trim().toLowerCase();
      const isConfirm = /^(c|y|yes|confirm)\b/.test(body);
      const isCancel = /^(x|n|no|cancel)\b/.test(body);
      if (!isConfirm && !isCancel) continue;

      const from = norm(msg.from);
      if (!from) continue;

      const matches = candidates.filter(
        (a) => norm(a.phone) === from && (a.reminder_status === 'sent' || a.reminder_status === 'confirmed')
      );
      if (!matches.length) continue;
      matches.sort((a, b) => `${a.scheduled_date} ${a.scheduled_time}`.localeCompare(`${b.scheduled_date} ${b.scheduled_time}`));
      const appt = matches[0];
      const nowIso = new Date().toISOString();

      if (isCancel) {
        const apptDT = new Date(`${appt.scheduled_date}T${(appt.scheduled_time || '00:00')}:00`).getTime();
        const lateCancel = (!Number.isNaN(apptDT) && apptDT - Date.now() < 24 * 3600 * 1000) ? 1 : 0;
        db.prepare(`UPDATE appointments SET status='cancelled', cancelled_at=?, cancellation_reason=?, late_cancel=?, reminder_status='cancelled', reminder_responded_at=? WHERE id=?`)
          .run(nowIso, 'Client cancelled via text reply', lateCancel, nowIso, appt.id);
        auditLog({ actionType: 'appointment_cancelled_by_text', entityType: 'appointment', entityId: appt.id, clientId: appt.client_id, detail: {} });
        appt.reminder_status = 'cancelled';
        cancelled++;
      } else if (isConfirm && appt.reminder_status === 'sent') {
        // A yes from the client also turns the visit itself Confirmed.
        db.prepare(`UPDATE appointments SET reminder_status='confirmed', reminder_responded_at=?, status='confirmed' WHERE id=?`).run(nowIso, appt.id);
        auditLog({ actionType: 'appointment_confirmed_by_text', entityType: 'appointment', entityId: appt.id, clientId: appt.client_id, detail: {} });
        appt.reminder_status = 'confirmed';
        confirmed++;
      }
    }

    // Advance the high-water mark so we don't reprocess old replies.
    const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    upsert.run('sms_inbox_since', new Date(newestMs).toISOString());

    return { confirmed, cancelled };
  });

  // ── Sent Messages log ──
  // A unified, read-only "what went out" feed derived from the audit log: appointment
  // reminders (per channel), client confirm/cancel text replies, invoice emails, and
  // intake-form emails. No separate message table — these events are already audit-logged
  // at send time, so this just surfaces them with friendly context. Read-only.
  safeHandle('messages:listSent', (_event, opts?: { limit?: number; offset?: number }) => {
    const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 500);
    const offset = Math.max(opts?.offset ?? 0, 0);
    const ACTIONS = [
      'reminder_sent', 'reminder_failed',
      'appointment_confirmed_by_text', 'appointment_cancelled_by_text',
      'invoice_emailed', 'invoice_email_failed',
      'intake_emailed', 'intake_email_failed',
      'documents_emailed', 'documents_email_failed',
      'email_sent',
    ];
    const placeholders = ACTIONS.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT al.id, al.timestamp, al.action_type, al.entity_type, al.entity_id, al.client_id, al.detail,
             a.scheduled_date, a.scheduled_time,
             inv.invoice_number,
             c.first_name, c.last_name, c.email AS client_email, c.phone AS client_phone
      FROM audit_log al
      LEFT JOIN appointments a ON al.entity_type = 'appointment' AND a.id = al.entity_id
      LEFT JOIN invoices inv ON al.entity_type = 'invoice' AND inv.id = al.entity_id
      LEFT JOIN clients c ON c.id = al.client_id
      WHERE al.action_type IN (${placeholders})
      ORDER BY al.id DESC
      LIMIT ? OFFSET ?
    `).all(...ACTIONS, limit, offset) as any[];

    // audit_log.timestamp is stored via datetime('now') = UTC "YYYY-MM-DD HH:MM:SS" (no tz).
    // Normalize to a real ISO instant so the renderer's new Date() shows the correct local time.
    const toIso = (ts: string): string => {
      if (!ts) return new Date(0).toISOString();
      if (ts.includes('T')) return ts; // already ISO (e.g. reminder_sent_at style, if ever)
      return ts.replace(' ', 'T') + 'Z';
    };
    const fmtApptDate = (d: string): string =>
      new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    const fmtApptTime = (t: string): string => {
      const [hStr, mStr] = (t || '00:00').split(':');
      const h = parseInt(hStr, 10) || 0;
      const m = parseInt(mStr, 10) || 0;
      const suffix = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 === 0 ? 12 : h % 12;
      return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
    };

    return rows.map((r) => {
      let detail: any = {};
      try { detail = r.detail ? JSON.parse(r.detail) : {}; } catch { detail = {}; }
      const clientName = (r.first_name || r.last_name) ? `${r.first_name || ''} ${r.last_name || ''}`.trim() : '';

      let kind: string;
      let channel: string | null = null;
      let status: string;
      let recipient = '';
      switch (r.action_type) {
        case 'reminder_sent': kind = 'reminder'; channel = detail.channel || null; status = 'sent'; break;
        case 'reminder_failed': kind = 'reminder'; channel = detail.channel || null; status = 'failed'; break;
        case 'appointment_confirmed_by_text': kind = 'reply'; channel = 'sms'; status = 'confirmed'; break;
        case 'appointment_cancelled_by_text': kind = 'reply'; channel = 'sms'; status = 'cancelled'; break;
        case 'invoice_emailed': kind = 'invoice'; channel = 'email'; status = 'sent'; recipient = detail.to || ''; break;
        case 'invoice_email_failed': kind = 'invoice'; channel = 'email'; status = 'failed'; recipient = detail.to || ''; break;
        case 'intake_emailed': kind = 'intake'; channel = 'email'; status = 'sent'; recipient = detail.to || ''; break;
        case 'intake_email_failed': kind = 'intake'; channel = 'email'; status = 'failed'; recipient = detail.to || ''; break;
        case 'documents_emailed': kind = 'documents'; channel = 'email'; status = 'sent'; recipient = detail.to || ''; break;
        case 'documents_email_failed': kind = 'documents'; channel = 'email'; status = 'failed'; recipient = detail.to || ''; break;
        case 'email_sent': kind = 'email'; channel = 'email'; status = detail.success === false ? 'failed' : 'sent'; recipient = detail.to || ''; break;
        default: kind = 'reminder'; status = 'sent';
      }

      if (!recipient) recipient = channel === 'sms' ? (r.client_phone || '') : (r.client_email || '');

      let context = '';
      if (kind === 'reminder' || kind === 'reply') {
        context = r.scheduled_date
          ? `Appt ${fmtApptDate(r.scheduled_date)}${r.scheduled_time ? ` · ${fmtApptTime(r.scheduled_time)}` : ''}`
          : 'Appointment';
      } else if (kind === 'invoice') {
        const num = r.invoice_number || detail.invoice_number || '';
        context = num ? `Invoice ${num}` : 'Invoice';
      } else if (kind === 'intake') {
        const n = Array.isArray(detail.forms) ? detail.forms.length : 0;
        context = n ? `${n} intake form${n !== 1 ? 's' : ''}` : 'Intake forms';
      } else if (kind === 'documents') {
        const n = typeof detail.count === 'number' ? detail.count : (Array.isArray(detail.docs) ? detail.docs.length : 0);
        context = n ? `${n} document${n !== 1 ? 's' : ''}` : 'Documents';
      } else if (kind === 'email') {
        context = detail.subject ? String(detail.subject) : 'Email';
      }

      return {
        id: r.id,
        timestamp: toIso(r.timestamp),
        kind,
        channel,
        status,
        who: clientName || recipient || 'Unknown',
        recipient,
        context,
        error: detail.error || null,
      };
    });
  });

  // ── Email a bundle of client documents ──
  // From the client chart: attach any mix of saved documents (incl. GFEs), a freshly generated
  // intake packet, invoices/statements, and a superbill for a date range — all in ONE email to
  // the client, via the user's own provider. Each spec is produced independently; one that can't
  // be built is skipped (and reported back) rather than failing the whole send. Pro-gated.
  // Audit-logged as documents_emailed so it appears in the Sent Messages feed.
  safeHandle('clientDocuments:emailBundle', async (_event, args: {
    clientId: number;
    to: string;
    subject: string;
    bodyText: string;
    specs: Array<
      | { kind: 'document'; documentId: number }
      | { kind: 'intake'; templateIds: number[]; fillable?: boolean }
      | { kind: 'invoice'; invoiceId: number }
      | { kind: 'superbill'; startDate: string; endDate: string }
      | { kind: 'statement'; startDate: string; endDate: string }
    >;
  }) => {
    requireTier('pro');
    const provider = messagingRouter.getEmailProvider(); // throws if not configured
    const to = (args.to || '').trim();
    if (!to) throw new Error('No recipient email address');
    if (!args.specs?.length) throw new Error('No documents selected');

    const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(args.clientId) as any;
    if (!client) throw new Error('Client not found');
    const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() as any || {};
    const practiceName = (practice?.name || 'Your Practice').toString();

    const mimeFor = (name: string): string => {
      switch ((name.split('.').pop() || '').toLowerCase()) {
        case 'pdf': return 'application/pdf';
        case 'png': return 'image/png';
        case 'jpg': case 'jpeg': return 'image/jpeg';
        case 'gif': return 'image/gif';
        case 'doc': return 'application/msword';
        case 'docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        case 'txt': return 'text/plain';
        default: return 'application/octet-stream';
      }
    };

    const attachments: Array<{ fileName: string; contentBase64: string; contentType?: string }> = [];
    const labels: string[] = [];
    const skipped: Array<{ label: string; reason: string }> = [];

    for (const spec of args.specs) {
      try {
        if (spec.kind === 'document') {
          const doc = db.prepare('SELECT * FROM client_documents WHERE id = ? AND deleted_at IS NULL').get(spec.documentId) as any;
          if (!doc) { skipped.push({ label: `Document #${spec.documentId}`, reason: 'not found' }); continue; }
          const filePath = path.join(getDataPath(), 'documents', String(doc.client_id), doc.filename);
          if (!fs.existsSync(filePath)) { skipped.push({ label: doc.original_name || doc.filename, reason: 'file missing' }); continue; }
          const name = doc.original_name || doc.filename;
          attachments.push({ fileName: name, contentBase64: fs.readFileSync(filePath).toString('base64'), contentType: mimeFor(name) });
          labels.push(name);
        } else if (spec.kind === 'intake') {
          const { base64Pdf, filename } = await buildIntakePacket({ templateIds: spec.templateIds, clientId: args.clientId, fillable: spec.fillable !== false });
          attachments.push({ fileName: filename, contentBase64: base64Pdf, contentType: 'application/pdf' });
          labels.push('Intake packet');
        } else if (spec.kind === 'invoice') {
          const { base64Pdf, filename } = buildInvoicePdfData(spec.invoiceId);
          attachments.push({ fileName: filename, contentBase64: base64Pdf, contentType: 'application/pdf' });
          labels.push(filename);
        } else if (spec.kind === 'superbill') {
          const notesData = db.prepare(
            `SELECT * FROM notes WHERE client_id = ? AND date_of_service >= ? AND date_of_service <= ? AND deleted_at IS NULL ORDER BY date_of_service`
          ).all(args.clientId, spec.startDate, spec.endDate) as any[];
          if (notesData.length === 0) { skipped.push({ label: 'Superbill', reason: 'no notes in range' }); continue; }
          const paymentTotal = sumClientPayments(args.clientId, spec.startDate, spec.endDate);
          const { base64Pdf, filename } = buildSuperbillPdf(client, notesData, practice, paymentTotal);
          attachments.push({ fileName: filename, contentBase64: base64Pdf, contentType: 'application/pdf' });
          labels.push(filename);
        } else if (spec.kind === 'statement') {
          const { charges, payments: pmts } = gatherStatementData(args.clientId, spec.startDate, spec.endDate);
          if (charges.length === 0 && pmts.length === 0) { skipped.push({ label: 'Statement', reason: 'no activity in range' }); continue; }
          const { base64Pdf, filename } = buildStatementPdf(client, practice, charges, pmts, spec.startDate, spec.endDate);
          attachments.push({ fileName: filename, contentBase64: base64Pdf, contentType: 'application/pdf' });
          labels.push(filename);
        }
      } catch (err: any) {
        skipped.push({ label: spec.kind, reason: err?.message || 'failed to prepare' });
      }
    }

    if (attachments.length === 0) {
      throw new Error(
        skipped.length
          ? `Nothing could be attached — ${skipped.map((s) => `${s.label}: ${s.reason}`).join('; ')}`
          : 'No documents to send',
      );
    }

    const bodyHtml = buildDocumentsEmailHtml({ practiceName, bodyText: args.bodyText || '', fileNames: labels });

    const result = await provider.sendEmail({
      to,
      fromName: practiceName,
      subject: (args.subject || '').trim() || `Documents from ${practiceName}`,
      bodyText: args.bodyText || '',
      bodyHtml,
      attachments,
    });

    auditLog({
      actionType: result.success ? 'documents_emailed' : 'documents_email_failed',
      entityType: 'client',
      entityId: args.clientId,
      clientId: args.clientId,
      detail: { to, docs: labels, count: attachments.length, skipped, success: result.success, error: result.error || undefined },
    });

    return { success: result.success, error: result.error, count: attachments.length, skipped };
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Dashboard (Pro Only) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('dashboard:getOverview', () => {
    requireTier('pro');
    const today = new Date().toISOString().slice(0, 10);

    // Today's appointments
    const todayAppointments = db.prepare(`
      SELECT a.*, c.first_name, c.last_name, c.discipline AS client_discipline,
        CASE WHEN a.entity_id IS NOT NULL THEN (SELECT name FROM contracted_entities WHERE id = a.entity_id) END AS entity_name
      FROM appointments a
      JOIN clients c ON c.id = a.client_id
      WHERE a.scheduled_date = ? AND a.deleted_at IS NULL AND a.status != 'cancelled'
      ORDER BY a.scheduled_time
    `).all(today);

    // Unsigned notes (notes without signed_at)
    const unsignedNotes = db.prepare(`
      SELECT n.id, n.client_id, n.date_of_service, n.created_at,
        c.first_name || ' ' || c.last_name AS client_name
      FROM notes n
      JOIN clients c ON c.id = n.client_id
      WHERE n.signed_at IS NULL AND n.deleted_at IS NULL AND c.deleted_at IS NULL
      ORDER BY n.date_of_service DESC
    `).all();

    // Expiring credentials (vault)
    const expiringCredentials = db.prepare(`
      SELECT * FROM vault_documents
      WHERE deleted_at IS NULL
        AND expiration_date IS NOT NULL
        AND date(expiration_date) <= date('now', '+' || reminder_days_before || ' days')
        AND NOT EXISTS (SELECT 1 FROM vault_documents v2 WHERE v2.edited_from_id = vault_documents.id AND v2.deleted_at IS NULL)
      ORDER BY expiration_date ASC
    `).all();

    // Outstanding invoices
    const outstandingInvoices = db.prepare(`
      SELECT i.*,
        CASE WHEN i.entity_id IS NOT NULL THEN (SELECT name FROM contracted_entities WHERE id = i.entity_id) END AS entity_name
      FROM invoices i
      WHERE i.deleted_at IS NULL AND i.status IN ('sent', 'overdue', 'partial')
      ORDER BY i.invoice_date DESC
    `).all();

    // Compliance alerts (reuse logic)
    // We'll call the alert logic inline
    const complianceAlerts: any[] = [];
    const complianceRecords = db.prepare(`
      SELECT ct.*, c.first_name, c.last_name
      FROM compliance_tracking ct
      JOIN clients c ON c.id = ct.client_id
      WHERE ct.tracking_enabled = 1 AND c.deleted_at IS NULL AND c.status = 'active'
    `).all() as any[];

    for (const r of complianceRecords) {
      const clientName = `${r.first_name} ${r.last_name}`;
      if (r.visits_since_last_progress >= r.progress_visit_threshold) {
        complianceAlerts.push({ client_id: r.client_id, client_name: clientName, alert_type: 'progress_overdue',
          detail: `${r.visits_since_last_progress}/${r.progress_visit_threshold} visits`, visits_count: r.visits_since_last_progress, threshold: r.progress_visit_threshold });
      }
      if (r.next_recert_due && r.next_recert_due <= today) {
        complianceAlerts.push({ client_id: r.client_id, client_name: clientName, alert_type: 'recert_overdue', detail: `Overdue since ${r.next_recert_due}` });
      }
    }

    // Expiring physician orders
    const expiringOrders = db.prepare(`
      SELECT ct.*, c.first_name, c.last_name
      FROM compliance_tracking ct
      JOIN clients c ON c.id = ct.client_id
      WHERE ct.physician_order_required = 1
        AND ct.physician_order_expiration IS NOT NULL
        AND date(ct.physician_order_expiration) <= date('now', '+30 days')
        AND c.deleted_at IS NULL AND c.status = 'active'
      ORDER BY ct.physician_order_expiration
    `).all();

    // Authorization alerts (>80% used or <30 days remaining)
    const authorizationAlerts = db.prepare(`
      SELECT * FROM authorizations
      WHERE deleted_at IS NULL AND status = 'active'
        AND (
          (units_approved > 0 AND CAST(units_used AS REAL) / units_approved >= 0.8)
          OR (end_date IS NOT NULL AND date(end_date) <= date('now', '+30 days'))
        )
      ORDER BY end_date
    `).all();

    return {
      todayAppointments,
      complianceAlerts,
      unsignedNotes,
      expiringCredentials,
      expiringOrders,
      authorizationAlerts,
      outstandingInvoices,
    };
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Year-End Reports (Pro Only) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('reports:yearEndSummary', (_event, year: number) => {
    requireTier('pro');
    const startDate = `${year}-01-01`;
    const endDate = `${year}-12-31`;

    // Revenue by entity (from invoices)
    const revenueByEntity = db.prepare(`
      SELECT i.entity_id, ce.name AS entity_name, SUM(i.total_amount) AS total
      FROM invoices i
      LEFT JOIN contracted_entities ce ON ce.id = i.entity_id
      WHERE i.deleted_at IS NULL AND i.status = 'paid'
        AND i.invoice_date >= ? AND i.invoice_date <= ?
        AND i.entity_id IS NOT NULL
      GROUP BY i.entity_id
      ORDER BY total DESC
    `).all(startDate, endDate);

    // Private pay revenue
    const ppRow = db.prepare(`
      SELECT COALESCE(SUM(total_amount), 0) AS total
      FROM invoices
      WHERE deleted_at IS NULL AND status = 'paid'
        AND invoice_date >= ? AND invoice_date <= ?
        AND entity_id IS NULL
    `).get(startDate, endDate) as any;

    // Mileage summary
    const mileageRow = db.prepare(`
      SELECT
        COALESCE(SUM(miles), 0) AS totalMileage,
        COALESCE(SUM(CASE WHEN is_reimbursable = 1 THEN reimbursement_amount ELSE 0 END), 0) AS reimbursedMileage,
        COALESCE(SUM(CASE WHEN is_reimbursable = 0 THEN miles ELSE 0 END), 0) AS deductibleMileage
      FROM mileage_log
      WHERE deleted_at IS NULL AND date >= ? AND date <= ?
    `).get(startDate, endDate) as any;

    // Visits by entity
    const visitsByEntity = db.prepare(`
      SELECT n.entity_id, ce.name AS entity_name, COUNT(*) AS count, COALESCE(ce.is_w2, 0) AS is_w2
      FROM notes n
      LEFT JOIN contracted_entities ce ON ce.id = n.entity_id
      WHERE n.deleted_at IS NULL AND n.signed_at IS NOT NULL
        AND n.date_of_service >= ? AND n.date_of_service <= ?
        AND n.entity_id IS NOT NULL
      GROUP BY n.entity_id
      ORDER BY count DESC
    `).all(startDate, endDate);

    return {
      revenueByEntity,
      revenuePrivatePay: ppRow.total,
      totalMileage: mileageRow.totalMileage,
      reimbursedMileage: mileageRow.reimbursedMileage,
      deductibleMileage: mileageRow.deductibleMileage,
      visitsByEntity,
      w2PayByEntity: w2PayByEntity(db, startDate, endDate, localToday()),
    };
  });

  safeHandle('reports:exportYearEnd', async (_event, year: number, format: 'pdf' | 'csv') => {
    requireTier('pro');
    // For now, export as CSV (PDF can be added later with jsPDF)
    const summary = db.prepare("SELECT 1").get(); // Trigger to ensure DB is ready
    // Re-run the summary query
    const startDate = `${year}-01-01`;
    const endDate = `${year}-12-31`;

    const { canceled, filePath } = await dialog.showSaveDialog({
      title: `Export ${year} Year-End Summary`,
      defaultPath: `year_end_summary_${year}.csv`,
      filters: [{ name: format === 'csv' ? 'CSV' : 'PDF', extensions: [format] }],
    });
    if (canceled || !filePath) return null;

    if (format === 'csv') {
      const lines: string[] = [`PocketChart Year-End Summary - ${year}`, ''];

      // Revenue by entity
      lines.push('Revenue by Contracted Agency');
      lines.push('Agency,Total Revenue');
      const revenueByEntity = db.prepare(`
        SELECT ce.name, SUM(i.total_amount) AS total
        FROM invoices i LEFT JOIN contracted_entities ce ON ce.id = i.entity_id
        WHERE i.deleted_at IS NULL AND i.status = 'paid' AND i.invoice_date >= ? AND i.invoice_date <= ? AND i.entity_id IS NOT NULL
        GROUP BY i.entity_id ORDER BY total DESC
      `).all(startDate, endDate) as any[];
      for (const r of revenueByEntity) {
        lines.push(`"${r.name}",${r.total.toFixed(2)}`);
      }

      const w2Pay = w2PayByEntity(db, startDate, endDate, localToday());
      if (w2Pay.length > 0) {
        lines.push('', 'W-2 Jobs (expected pay; never invoiced)');
        lines.push('Agency,Visits,Expected Pay');
        for (const r of w2Pay) lines.push(`"${r.entity_name}",${r.count},${r.total.toFixed(2)}`);
      }

      // Private pay
      const pp = db.prepare(`SELECT COALESCE(SUM(total_amount), 0) AS total FROM invoices WHERE deleted_at IS NULL AND status = 'paid' AND invoice_date >= ? AND invoice_date <= ? AND entity_id IS NULL`).get(startDate, endDate) as any;
      lines.push('', `Private Pay Revenue,${pp.total.toFixed(2)}`);

      // Mileage
      const m = db.prepare(`SELECT COALESCE(SUM(miles), 0) AS total, COALESCE(SUM(CASE WHEN is_reimbursable = 1 THEN reimbursement_amount ELSE 0 END), 0) AS reimb FROM mileage_log WHERE deleted_at IS NULL AND date >= ? AND date <= ?`).get(startDate, endDate) as any;
      lines.push('', 'Mileage Summary');
      lines.push(`Total Miles,${m.total.toFixed(1)}`);
      lines.push(`Total Reimbursed,$${m.reimb.toFixed(2)}`);

      fs.writeFileSync(filePath, lines.join('\n'), 'utf-8');
    }

    return filePath;
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Direct Access Rules ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('directAccess:requiresReferral', (_event, state: string, discipline: string) => {
    return checkDirectAccess(state, discipline as any);
  });

  safeHandle('directAccess:getRules', () => {
    return getDirectAccessRules();
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Client Discounts & Packages ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('clientDiscounts:listByClient', (_event, clientId: number) => {
    return db.prepare(
      'SELECT * FROM client_discounts WHERE client_id = ? AND deleted_at IS NULL ORDER BY created_at DESC'
    ).all(clientId);
  });

  safeHandle('clientDiscounts:getActive', (_event, clientId: number) => {
    // Expire any that are past end_date
    db.prepare(`
      UPDATE client_discounts SET status = 'expired', updated_at = CURRENT_TIMESTAMP
      WHERE client_id = ? AND status = 'active' AND end_date IS NOT NULL AND end_date < date('now') AND deleted_at IS NULL
    `).run(clientId);

    return db.prepare(
      "SELECT * FROM client_discounts WHERE client_id = ? AND status = 'active' AND deleted_at IS NULL ORDER BY created_at DESC"
    ).all(clientId) || [];
  });

  safeHandle('clientDiscounts:create', (_event, data: any) => {
    const result = db.prepare(`
      INSERT INTO client_discounts (client_id, discount_type, label,
        total_sessions, paid_sessions, sessions_used, session_rate,
        flat_rate, flat_rate_sessions, flat_rate_sessions_used,
        discount_percent, discount_fixed,
        start_date, end_date, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.client_id, data.discount_type, data.label || '',
      data.total_sessions ?? null, data.paid_sessions ?? null, data.sessions_used || 0, data.session_rate ?? null,
      data.flat_rate ?? null, data.flat_rate_sessions ?? null, data.flat_rate_sessions_used || 0,
      data.discount_percent ?? null, data.discount_fixed ?? null,
      data.start_date || null, data.end_date || null, data.status || 'active', data.notes || ''
    );

    auditLog({
      actionType: 'discount_created', entityType: 'client_discount', entityId: Number(result.lastInsertRowid),
      clientId: data.client_id, detail: { discount_type: data.discount_type, label: data.label || '' }
    });

    return db.prepare('SELECT * FROM client_discounts WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('clientDiscounts:update', (_event, id: number, data: any) => {
    const existing = db.prepare('SELECT * FROM client_discounts WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!existing) throw new Error('Discount not found');

    db.prepare(`
      UPDATE client_discounts SET
        label = COALESCE(?, label),
        total_sessions = COALESCE(?, total_sessions),
        paid_sessions = COALESCE(?, paid_sessions),
        session_rate = COALESCE(?, session_rate),
        flat_rate = COALESCE(?, flat_rate),
        flat_rate_sessions = COALESCE(?, flat_rate_sessions),
        discount_percent = COALESCE(?, discount_percent),
        discount_fixed = COALESCE(?, discount_fixed),
        start_date = COALESCE(?, start_date),
        end_date = COALESCE(?, end_date),
        status = COALESCE(?, status),
        notes = COALESCE(?, notes),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND deleted_at IS NULL
    `).run(
      data.label, data.total_sessions, data.paid_sessions, data.session_rate,
      data.flat_rate, data.flat_rate_sessions,
      data.discount_percent, data.discount_fixed,
      data.start_date, data.end_date, data.status, data.notes, id
    );

    return db.prepare('SELECT * FROM client_discounts WHERE id = ?').get(id);
  });

  safeHandle('clientDiscounts:delete', (_event, id: number) => {
    db.prepare("UPDATE client_discounts SET deleted_at = CURRENT_TIMESTAMP, status = 'cancelled' WHERE id = ?").run(id);
    return true;
  });

  safeHandle('clientDiscounts:incrementUsage', (_event, id: number, count?: number) => {
    const inc = count || 1;
    const discount = db.prepare('SELECT * FROM client_discounts WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!discount) throw new Error('Discount not found');

    if (discount.discount_type === 'package') {
      const newUsed = discount.sessions_used + inc;
      const newStatus = newUsed >= discount.total_sessions ? 'exhausted' : 'active';
      db.prepare('UPDATE client_discounts SET sessions_used = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(newUsed, newStatus, id);
    } else if (discount.discount_type === 'flat_rate') {
      const newUsed = discount.flat_rate_sessions_used + inc;
      const newStatus = discount.flat_rate_sessions && newUsed >= discount.flat_rate_sessions ? 'exhausted' : 'active';
      db.prepare('UPDATE client_discounts SET flat_rate_sessions_used = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(newUsed, newStatus, id);
    }

    return db.prepare('SELECT * FROM client_discounts WHERE id = ?').get(id);
  });

  safeHandle('clientDiscounts:decrementUsage', (_event, id: number, count?: number) => {
    const dec = count || 1;
    const discount = db.prepare('SELECT * FROM client_discounts WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!discount) throw new Error('Discount not found');

    if (discount.discount_type === 'package') {
      const newUsed = Math.max(0, discount.sessions_used - dec);
      db.prepare("UPDATE client_discounts SET sessions_used = ?, status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(newUsed, id);
    } else if (discount.discount_type === 'flat_rate') {
      const newUsed = Math.max(0, discount.flat_rate_sessions_used - dec);
      db.prepare("UPDATE client_discounts SET flat_rate_sessions_used = ?, status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(newUsed, id);
    }

    return db.prepare('SELECT * FROM client_discounts WHERE id = ?').get(id);
  });

  // ── Discount Templates ──

  safeHandle('discountTemplates:list', () => {
    return db.prepare('SELECT * FROM discount_templates WHERE deleted_at IS NULL ORDER BY name').all();
  });

  safeHandle('discountTemplates:create', (_event, data: any) => {
    const result = db.prepare(`
      INSERT INTO discount_templates (name, discount_type,
        total_sessions, paid_sessions, session_rate,
        flat_rate, flat_rate_sessions,
        discount_percent, discount_fixed)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.name, data.discount_type,
      data.total_sessions ?? null, data.paid_sessions ?? null, data.session_rate ?? null,
      data.flat_rate ?? null, data.flat_rate_sessions ?? null,
      data.discount_percent ?? null, data.discount_fixed ?? null
    );
    return db.prepare('SELECT * FROM discount_templates WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('discountTemplates:update', (_event, id: number, data: any) => {
    db.prepare(`
      UPDATE discount_templates SET
        name = COALESCE(?, name),
        discount_type = COALESCE(?, discount_type),
        total_sessions = COALESCE(?, total_sessions),
        paid_sessions = COALESCE(?, paid_sessions),
        session_rate = COALESCE(?, session_rate),
        flat_rate = COALESCE(?, flat_rate),
        flat_rate_sessions = COALESCE(?, flat_rate_sessions),
        discount_percent = COALESCE(?, discount_percent),
        discount_fixed = COALESCE(?, discount_fixed)
      WHERE id = ? AND deleted_at IS NULL
    `).run(
      data.name, data.discount_type,
      data.total_sessions, data.paid_sessions, data.session_rate,
      data.flat_rate, data.flat_rate_sessions,
      data.discount_percent, data.discount_fixed, id
    );
    return db.prepare('SELECT * FROM discount_templates WHERE id = ?').get(id);
  });

  safeHandle('discountTemplates:delete', (_event, id: number) => {
    db.prepare('UPDATE discount_templates SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
    return true;
  });

  // ── Dashboard Scratchpad ──

  safeHandle('scratchpad:get', () => {
    const row = db.prepare('SELECT * FROM dashboard_notes ORDER BY id LIMIT 1').get();
    return row || null;
  });

  safeHandle('scratchpad:save', (_event, content: string) => {
    const existing = db.prepare('SELECT id FROM dashboard_notes ORDER BY id LIMIT 1').get() as any;
    if (existing) {
      db.prepare('UPDATE dashboard_notes SET content = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(content, existing.id);
      return db.prepare('SELECT * FROM dashboard_notes WHERE id = ?').get(existing.id);
    } else {
      const result = db.prepare('INSERT INTO dashboard_notes (content) VALUES (?)').run(content);
      return db.prepare('SELECT * FROM dashboard_notes WHERE id = ?').get(result.lastInsertRowid);
    }
  });

  // ── Dashboard Todos ──

  safeHandle('dashboardTodos:list', () => {
    return db.prepare('SELECT * FROM dashboard_todos ORDER BY completed ASC, priority DESC, position ASC').all();
  });

  safeHandle('dashboardTodos:create', (_event, text: string) => {
    const maxPos = db.prepare('SELECT COALESCE(MAX(position), -1) as mp FROM dashboard_todos').get() as any;
    const position = (maxPos?.mp ?? -1) + 1;
    const result = db.prepare('INSERT INTO dashboard_todos (text, position) VALUES (?, ?)').run(text, position);
    return db.prepare('SELECT * FROM dashboard_todos WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('dashboardTodos:update', (_event, id: number, data: { text?: string; completed?: number; position?: number; priority?: number }) => {
    const sets: string[] = [];
    const values: any[] = [];
    if (data.text !== undefined) { sets.push('text = ?'); values.push(data.text); }
    if (data.completed !== undefined) { sets.push('completed = ?'); values.push(data.completed); }
    if (data.position !== undefined) { sets.push('position = ?'); values.push(data.position); }
    if (data.priority !== undefined) { sets.push('priority = ?'); values.push(data.priority); }
    if (sets.length === 0) return db.prepare('SELECT * FROM dashboard_todos WHERE id = ?').get(id);
    sets.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);
    db.prepare(`UPDATE dashboard_todos SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return db.prepare('SELECT * FROM dashboard_todos WHERE id = ?').get(id);
  });

  safeHandle('dashboardTodos:delete', (_event, id: number) => {
    db.prepare('DELETE FROM dashboard_todos WHERE id = ?').run(id);
    return true;
  });

  safeHandle('dashboardTodos:search', (_event, query: string) => {
    return db.prepare('SELECT * FROM dashboard_todos WHERE text LIKE ? ORDER BY completed ASC, priority DESC, position ASC').all(`%${query}%`);
  });

  safeHandle('dashboardTodos:reorder', (_event, items: Array<{ id: number; position: number }>) => {
    const update = db.prepare('UPDATE dashboard_todos SET position = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    const reorder = db.transaction(() => {
      for (const item of items) {
        update.run(item.position, item.id);
      }
    });
    reorder();
    return db.prepare('SELECT * FROM dashboard_todos ORDER BY completed ASC, priority DESC, position ASC').all();
  });

  safeHandle('dashboardTodos:listIncomplete', () => {
    return db.prepare('SELECT * FROM dashboard_todos WHERE completed = 0 ORDER BY position ASC').all();
  });

  // ── Calendar Blocks (admin time blocks — non-clinical, no audit) ──

  safeHandle('calendarBlocks:list', (_event, filters?: { startDate?: string; endDate?: string }) => {
    let query = "SELECT b.*, (SELECT x.id FROM external_events x WHERE x.block_id = b.id AND x.state = 'event' LIMIT 1) as external_event_id FROM calendar_blocks b WHERE 1=1";
    const params: any[] = [];
    if (filters?.startDate) { query += ' AND b.scheduled_date >= ?'; params.push(filters.startDate); }
    if (filters?.endDate) { query += ' AND b.scheduled_date <= ?'; params.push(filters.endDate); }
    query += ' ORDER BY b.scheduled_date, b.scheduled_time';
    return db.prepare(query).all(...params);
  });

  safeHandle('calendarBlocks:create', (_event, data: { title: string; scheduled_date: string; scheduled_time?: string; duration_minutes?: number; source_todo_id?: number; meeting_link?: string | null }) => {
    const result = db.prepare(
      'INSERT INTO calendar_blocks (title, scheduled_date, scheduled_time, duration_minutes, source_todo_id, meeting_link) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(data.title, data.scheduled_date, data.scheduled_time || '09:00', data.duration_minutes || 30, data.source_todo_id || null, cleanMeetingLink(data.meeting_link));
    return db.prepare('SELECT * FROM calendar_blocks WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('calendarBlocks:delete', (_event, id: number) => {
    db.prepare('DELETE FROM calendar_blocks WHERE id = ?').run(id);
    return true;
  });

  safeHandle('calendarBlocks:update', (_event, id: number, data: { completed?: number; title?: string; scheduled_date?: string; scheduled_time?: string; duration_minutes?: number; meeting_link?: string | null }) => {
    const sets: string[] = [];
    const values: any[] = [];
    if (data.meeting_link !== undefined) { sets.push('meeting_link = ?'); values.push(cleanMeetingLink(data.meeting_link)); }
    if (data.completed !== undefined) { sets.push('completed = ?'); values.push(data.completed); }
    if (data.title !== undefined) { sets.push('title = ?'); values.push(data.title); }
    if (data.scheduled_date !== undefined) { sets.push('scheduled_date = ?'); values.push(data.scheduled_date); }
    if (data.scheduled_time !== undefined) { sets.push('scheduled_time = ?'); values.push(data.scheduled_time); }
    if (data.duration_minutes !== undefined) { sets.push('duration_minutes = ?'); values.push(data.duration_minutes); }
    if (sets.length === 0) return db.prepare('SELECT * FROM calendar_blocks WHERE id = ?').get(id);
    values.push(id);
    db.prepare(`UPDATE calendar_blocks SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return db.prepare('SELECT * FROM calendar_blocks WHERE id = ?').get(id);
  });

  safeHandle('calendarBlocks:deleteAndRestore', (_event, id: number) => {
    const block = db.prepare('SELECT * FROM calendar_blocks WHERE id = ?').get(id) as any;
    if (!block) return false;
    const doIt = db.transaction(() => {
      db.prepare('DELETE FROM calendar_blocks WHERE id = ?').run(id);
      if (block.source_todo_id) {
        db.prepare('UPDATE dashboard_todos SET completed = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(block.source_todo_id);
      }
    });
    doIt();
    return true;
  });

  // ── Calendar import (Google Calendar's secret iCal address, other calendar feeds, .ics files) ──
  // One way only: PocketChart reads the calendar and never writes to it. The address works like a
  // password (anyone holding it can read the whole calendar), so it is stored encrypted and never
  // logged or sent back to the screen in full.
  const CAL_WINDOW_BACK_MS = 14 * 86400000;
  const CAL_WINDOW_AHEAD_MS = 180 * 86400000;
  const CAL_SYNC_EVERY_MS = 5 * 60 * 1000;
  let calSyncInFlight = false;

  const notifyCalendarChanged = () => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('calendarSync:changed');
  };

  const normalizeFeedUrl = (raw: string): string => {
    let u = (raw || '').trim();
    if (/^webcals?:\/\//i.test(u)) u = u.replace(/^webcals?:\/\//i, 'https://');
    let parsed: URL;
    try { parsed = new URL(u); } catch { throw new Error('That doesn\'t look like a web address. Copy the "Secret address in iCal format" from Google Calendar\'s settings.'); }
    // Plain http only for a feed on this computer while running from source (local testing with made-up calendars).
    const localTestFeed = !app.isPackaged && parsed.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !localTestFeed) throw new Error('The address must start with https:// (or webcal://).');
    return parsed.toString();
  };

  const maskFeedUrl = (u: string): string => {
    try {
      const p = new URL(u);
      return `${p.host}/…${p.pathname.slice(-12)}`.replace(/\/[^/]*private-[^/]*/, '/private-••••');
    } catch { return '••••'; }
  };

  const fetchFeed = async (url: string): Promise<string> => {
    let res: Response;
    try {
      res = await net.fetch(url, { signal: AbortSignal.timeout(30000), headers: { Accept: 'text/calendar, */*' } });
    } catch {
      throw new Error('Couldn\'t reach the calendar. Check the internet connection and try again.');
    }
    if (res.status === 404 || res.status === 410) throw new Error('The calendar says this address doesn\'t exist. It may have been reset: copy the secret address again.');
    if (res.status === 401 || res.status === 403) throw new Error('The calendar refused this address. On a work account, your Google Workspace admin may not allow sharing it.');
    if (!res.ok) throw new Error(`The calendar answered with an error (${res.status}). Try again later.`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len > 25 * 1024 * 1024) throw new Error('This calendar is too large to read.');
    const text = await res.text();
    if (text.length > 25 * 1024 * 1024) throw new Error('This calendar is too large to read.');
    return text;
  };

  const activeFeed = () => db.prepare("SELECT * FROM external_calendars WHERE kind = 'ical_url' AND deleted_at IS NULL ORDER BY id DESC LIMIT 1").get() as any;

  const showCalendarNotification = (summary: { newPending: number; newOverlaps: number }) => {
    if (getSetting('calendar_sync_notify') === '0') return;
    const n = summary.newPending + summary.newOverlaps;
    if (n <= 0 || !Notification.isSupported()) return;
    // No names or times: Windows can show this on the lock screen.
    const body = summary.newOverlaps > 0
      ? `${n} calendar ${n === 1 ? 'booking needs' : 'bookings need'} a look (${summary.newOverlaps} ${summary.newOverlaps === 1 ? 'overlaps' : 'overlap'} another visit).`
      : `${n} new calendar ${n === 1 ? 'booking' : 'bookings'} to look at.`;
    const note = new Notification({ title: 'PocketChart', body, silent: false });
    note.on('click', () => { showMainWindow(); mainWindow?.webContents.send('calendarSync:openReview'); });
    note.show();
  };

  /** Read the connected calendar address and bring changes in. */
  const syncCalendarFeed = async (opts: { quiet?: boolean } = {}) => {
    const feed = activeFeed();
    if (!feed?.url_enc) return { connected: false };
    if (calSyncInFlight) return { connected: true, busy: true };
    calSyncInFlight = true;
    const nowMs = Date.now();
    try {
      db.prepare('UPDATE external_calendars SET last_sync_at = ? WHERE id = ?').run(new Date(nowMs).toISOString(), feed.id);
      const feedUrl = decryptSecure(feed.url_enc);
      const text = await fetchFeed(feedUrl);
      const windowStartMs = nowMs - CAL_WINDOW_BACK_MS;
      const windowEndMs = nowMs + CAL_WINDOW_AHEAD_MS;
      const parsed = readIcs(text, { windowStartMs, windowEndMs });
      // A feed that suddenly comes back empty while we have upcoming events from it is more
      // likely a hiccup than a wiped calendar: don't treat everything as deleted.
      const upcoming = (db.prepare("SELECT COUNT(*) FROM external_events WHERE calendar_id = ? AND state IN ('visit','event','pending') AND cancelled = 0 AND start_ms >= ?").pluck().get(feed.id, nowMs) as number) || 0;
      const complete = !(parsed.instances.length === 0 && upcoming >= 3);
      const summary = applyInstances(db, feed.id, parsed.instances, { windowStartMs, windowEndMs, complete, nowMs, ownerEmail: calendarOwner(parsed.calendarName, feedUrl) });
      db.prepare('UPDATE external_calendars SET last_success_at = ?, last_error = NULL, name = ? WHERE id = ?')
        .run(new Date().toISOString(), parsed.calendarName || feed.name || '', feed.id);
      if (!opts.quiet) showCalendarNotification(summary);
      notifyCalendarChanged();
      return { connected: true, ok: true, summary };
    } catch (err: any) {
      const msg = err?.message || 'The calendar couldn\'t be read.';
      db.prepare('UPDATE external_calendars SET last_error = ? WHERE id = ?').run(msg, feed.id);
      notifyCalendarChanged();
      return { connected: true, ok: false, error: msg };
    } finally {
      calSyncInFlight = false;
    }
  };

  const calendarStatus = () => {
    const feed = activeFeed();
    let urlMasked = '';
    if (feed?.url_enc) { try { urlMasked = maskFeedUrl(decryptSecure(feed.url_enc)); } catch { urlMasked = '••••'; } }
    return {
      connected: !!feed?.url_enc,
      calendarName: feed?.name || '',
      urlMasked,
      lastSyncAt: feed?.last_sync_at || null,
      lastSuccessAt: feed?.last_success_at || null,
      lastError: feed?.last_error || null,
      notify: getSetting('calendar_sync_notify') !== '0',
      reviewCount: reviewCount(db),
    };
  };

  safeHandle('calendarSync:status', () => calendarStatus());

  safeHandle('calendarSync:connect', async (_event, rawUrl: string) => {
    const url = normalizeFeedUrl(rawUrl);
    // Read it once before saving, so a wrong address fails here with a clear message.
    const text = await fetchFeed(url);
    const parsed = readIcs(text, { windowStartMs: Date.now() - CAL_WINDOW_BACK_MS, windowEndMs: Date.now() + CAL_WINDOW_AHEAD_MS });
    const existing = activeFeed();
    if (existing) {
      db.prepare('UPDATE external_calendars SET url_enc = ?, name = ?, last_error = NULL WHERE id = ?').run(encryptSecure(url), parsed.calendarName || '', existing.id);
    } else {
      db.prepare("INSERT INTO external_calendars (kind, name, url_enc) VALUES ('ical_url', ?, ?)").run(parsed.calendarName || '', encryptSecure(url));
    }
    auditLog({ actionType: 'settings_changed', entityType: 'settings', detail: { setting: 'calendar_import', change: 'connected' } });
    const result = await syncCalendarFeed({ quiet: true });
    return { ...calendarStatus(), summary: (result as any).summary || null, eventsFound: parsed.instances.filter((i) => !i.allDay).length };
  });

  safeHandle('calendarSync:disconnect', () => {
    const feed = activeFeed();
    if (!feed) return calendarStatus();
    db.transaction(() => {
      // Visits and events already made stay; what was still waiting goes away.
      db.prepare("DELETE FROM external_events WHERE calendar_id = ? AND state NOT IN ('visit', 'event')").run(feed.id);
      db.prepare('UPDATE external_calendars SET url_enc = NULL, deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(feed.id);
    })();
    auditLog({ actionType: 'settings_changed', entityType: 'settings', detail: { setting: 'calendar_import', change: 'disconnected' } });
    notifyCalendarChanged();
    return calendarStatus();
  });

  safeHandle('calendarSync:syncNow', async () => {
    const r = await syncCalendarFeed({ quiet: true });
    return { ...calendarStatus(), result: r };
  });

  safeHandle('calendarSync:setNotify', (_event, on: boolean) => {
    db.prepare("INSERT INTO settings (key, value) VALUES ('calendar_sync_notify', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(on ? '1' : '0');
    return calendarStatus();
  });

  /** One-off import of a .ics file (an export from Google, Outlook, Apple…). */
  safeHandle('calendarSync:importFile', async () => {
    const pick = await dialog.showOpenDialog(mainWindow!, {
      title: 'Import a calendar file',
      filters: [{ name: 'Calendar files', extensions: ['ics', 'ical', 'ifb', 'icalendar'] }],
      properties: ['openFile'],
    });
    if (pick.canceled || !pick.filePaths[0]) return { canceled: true };
    const filePath = pick.filePaths[0];
    if (fs.statSync(filePath).size > 25 * 1024 * 1024) throw new Error('This file is too large to import.');
    const text = fs.readFileSync(filePath, 'utf8');
    const nowMs = Date.now();
    const windowStartMs = nowMs - CAL_WINDOW_BACK_MS;
    const windowEndMs = nowMs + 365 * 86400000;
    const parsed = readIcs(text, { windowStartMs, windowEndMs });
    let cal = db.prepare("SELECT id FROM external_calendars WHERE kind = 'ics_file' AND deleted_at IS NULL LIMIT 1").get() as any;
    if (!cal) {
      const r = db.prepare("INSERT INTO external_calendars (kind, name) VALUES ('ics_file', 'Imported calendar files')").run();
      cal = { id: Number(r.lastInsertRowid) };
    }
    const summary = applyInstances(db, cal.id, parsed.instances, { windowStartMs, windowEndMs, complete: false, nowMs, ownerEmail: calendarOwner(parsed.calendarName) });
    db.prepare('UPDATE external_calendars SET last_sync_at = ?, last_success_at = ? WHERE id = ?').run(new Date().toISOString(), new Date().toISOString(), cal.id);
    notifyCalendarChanged();
    return { canceled: false, fileName: path.basename(filePath), eventsFound: parsed.instances.filter((i) => !i.allDay).length, summary };
  });

  // What still needs a look (waiting events, and visits that overlap another visit).
  safeHandle('calendarSync:review', () => reviewRows(db));
  safeHandle('calendarSync:reviewCount', () => reviewCount(db));

  // Waiting calendar events between two dates, drawn on the calendar as dashed "from your calendar" cards.
  safeHandle('calendarSync:pendingInRange', (_event, range: { startDate: string; endDate: string }) => {
    return (db.prepare(`
      SELECT id, start_date, start_time, duration_minutes, title, location, meeting_link, guests, overlap, suggested_appointment_id
      FROM external_events
      WHERE state = 'pending' AND cancelled = 0 AND start_date >= ? AND start_date <= ?
      ORDER BY start_date, start_time
    `).all(range.startDate, range.endDate) as any[]).map((r) => ({
      ...r,
      guests: (() => { try { return JSON.parse(r.guests || '[]'); } catch { return []; } })(),
    }));
  });

  // Details for the "From your calendar" window: the event plus likely clients.
  safeHandle('calendarSync:get', (_event, id: number) => {
    const r = db.prepare('SELECT * FROM external_events WHERE id = ?').get(id) as any;
    if (!r) return null;
    const guests = (() => { try { return JSON.parse(r.guests || '[]'); } catch { return []; } })() as Array<{ email: string; name: string }>;
    // Likely clients: same email, or a guest name / the event title containing the client's full name.
    // Active clients only: the visit form lists active clients.
    const clients = db.prepare("SELECT id, first_name, last_name, email, status FROM clients WHERE deleted_at IS NULL AND status = 'active'").all() as any[];
    const hay = [r.title || '', ...guests.map((g) => g.name || '')].join(' | ').toLowerCase();
    const emails = new Set(guests.map((g) => (g.email || '').toLowerCase()));
    const suggestions = clients
      .map((c) => {
        const full = `${c.first_name} ${c.last_name}`.trim().toLowerCase();
        const byEmail = !!c.email && emails.has(String(c.email).trim().toLowerCase());
        const byName = full.length > 3 && (hay.includes(full) || hay.includes(`${c.last_name}, ${c.first_name}`.toLowerCase()));
        return byEmail || byName ? { id: c.id, name: `${c.first_name} ${c.last_name}`, why: byEmail ? 'email' : 'name', status: c.status } : null;
      })
      .filter(Boolean)
      .slice(0, 5);
    const sameTime = r.suggested_appointment_id
      ? db.prepare(apptSelectQuery + ' AND a.id = ?').get(r.suggested_appointment_id)
      : null;
    const overlapIds = r.state === 'pending' ? overlappingVisits(db, r.start_date, r.start_time, r.duration_minutes, null) : [];
    const overlaps = overlapIds.map((oid) => db.prepare(apptSelectQuery + ' AND a.id = ?').get(oid)).filter(Boolean);
    return { ...r, guests, suggestions, sameTime, overlaps };
  });

  // The user made a visit for this event (in the visit window) or picked an existing one.
  safeHandle('calendarSync:linkVisit', (_event, id: number, appointmentId: number) => {
    const r = db.prepare('SELECT * FROM external_events WHERE id = ?').get(id) as any;
    const a = db.prepare('SELECT id, meeting_link FROM appointments WHERE id = ? AND deleted_at IS NULL').get(appointmentId) as any;
    if (!r || !a) throw new Error('That visit or calendar event no longer exists.');
    db.transaction(() => {
      if (r.state === 'event' && r.block_id) db.prepare('DELETE FROM calendar_blocks WHERE id = ?').run(r.block_id);
      // Another calendar event already pointing at this visit lets go of it.
      db.prepare("UPDATE external_events SET state = 'pending', appointment_id = NULL WHERE appointment_id = ? AND id != ? AND state = 'visit'").run(appointmentId, id);
      if (!a.meeting_link && r.meeting_link) db.prepare('UPDATE appointments SET meeting_link = ? WHERE id = ?').run(r.meeting_link, appointmentId);
      db.prepare("UPDATE external_events SET state = 'visit', appointment_id = ?, block_id = NULL, applied_hash = content_hash, overlap_ok = 0 WHERE id = ?").run(appointmentId, id);
      refreshOverlap(db, id);
    })();
    notifyCalendarChanged();
    return true;
  });

  // Not a client visit: lunch, a staff meeting, an errand. Becomes a plain calendar event.
  safeHandle('calendarSync:makeEvent', (_event, id: number, title?: string) => {
    const r = db.prepare('SELECT * FROM external_events WHERE id = ?').get(id) as any;
    if (!r) throw new Error('That calendar event no longer exists.');
    db.transaction(() => {
      const res = db.prepare('INSERT INTO calendar_blocks (title, scheduled_date, scheduled_time, duration_minutes, meeting_link) VALUES (?, ?, ?, ?, ?)')
        .run((title || r.title || 'Event').trim().slice(0, 200), r.start_date, r.start_time, r.duration_minutes, r.meeting_link || null);
      db.prepare("UPDATE external_events SET state = 'event', block_id = ?, appointment_id = NULL, applied_hash = content_hash, overlap = 0 WHERE id = ?").run(Number(res.lastInsertRowid), id);
    })();
    notifyCalendarChanged();
    return true;
  });

  // A calendar visit that isn't a client visit after all: turn it into a plain event.
  // Only for a visit with no note or evaluation yet.
  safeHandle('calendarSync:visitToEvent', (_event, appointmentId: number) => {
    const a = db.prepare('SELECT * FROM appointments WHERE id = ? AND deleted_at IS NULL').get(appointmentId) as any;
    if (!a) throw new Error('That visit no longer exists.');
    if (a.note_id || a.evaluation_id) throw new Error('This visit has a note or evaluation, so it can\'t become a plain event.');
    const r = db.prepare("SELECT * FROM external_events WHERE appointment_id = ? AND state = 'visit' LIMIT 1").get(appointmentId) as any;
    db.transaction(() => {
      const title = (r?.title || 'Event').trim().slice(0, 200);
      const res = db.prepare('INSERT INTO calendar_blocks (title, scheduled_date, scheduled_time, duration_minutes, meeting_link) VALUES (?, ?, ?, ?, ?)')
        .run(title, a.scheduled_date, a.scheduled_time, a.duration_minutes, a.meeting_link || null);
      db.prepare('UPDATE appointments SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(appointmentId);
      if (r) db.prepare("UPDATE external_events SET state = 'event', block_id = ?, appointment_id = NULL, overlap = 0 WHERE id = ?").run(Number(res.lastInsertRowid), r.id);
    })();
    auditLog({ actionType: 'appointment_deleted', entityType: 'appointment', entityId: appointmentId, clientId: a.client_id, detail: { reason: 'changed to a calendar event' } });
    notifyCalendarChanged();
    return true;
  });

  safeHandle('calendarSync:ignore', (_event, id: number) => {
    db.prepare("UPDATE external_events SET state = 'ignored' WHERE id = ? AND state = 'pending'").run(id);
    notifyCalendarChanged();
    return true;
  });

  safeHandle('calendarSync:okOverlap', (_event, id: number) => {
    db.prepare('UPDATE external_events SET overlap_ok = 1 WHERE id = ?').run(id);
    notifyCalendarChanged();
    return true;
  });

  // Check the connected calendar shortly after unlock, then every few minutes while PocketChart is open.
  setTimeout(() => { syncCalendarFeed().catch(() => {}); }, 8000);
  const calendarSyncIntervalId = setInterval(() => { syncCalendarFeed().catch(() => {}); }, CAL_SYNC_EVERY_MS);
  app.on('before-quit', () => clearInterval(calendarSyncIntervalId));
  powerMonitor.on('resume', () => { setTimeout(() => { syncCalendarFeed().catch(() => {}); }, 15000); });

  // ── Quick Links ──

  safeHandle('quickLinks:list', () => {
    return db.prepare('SELECT * FROM quick_links ORDER BY position ASC').all();
  });

  safeHandle('quickLinks:create', (_event, data: { title: string; url: string }) => {
    const maxPos = db.prepare('SELECT COALESCE(MAX(position), -1) as mp FROM quick_links').get() as any;
    const position = (maxPos?.mp ?? -1) + 1;
    const result = db.prepare('INSERT INTO quick_links (title, url, position) VALUES (?, ?, ?)').run(data.title, data.url, position);
    return db.prepare('SELECT * FROM quick_links WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('quickLinks:update', (_event, id: number, data: { title?: string; url?: string; position?: number }) => {
    const sets: string[] = [];
    const values: any[] = [];
    if (data.title !== undefined) { sets.push('title = ?'); values.push(data.title); }
    if (data.url !== undefined) { sets.push('url = ?'); values.push(data.url); }
    if (data.position !== undefined) { sets.push('position = ?'); values.push(data.position); }
    if (sets.length === 0) return db.prepare('SELECT * FROM quick_links WHERE id = ?').get(id);
    values.push(id);
    db.prepare(`UPDATE quick_links SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return db.prepare('SELECT * FROM quick_links WHERE id = ?').get(id);
  });

  safeHandle('quickLinks:delete', (_event, id: number) => {
    db.prepare('DELETE FROM quick_links WHERE id = ?').run(id);
    return true;
  });

  // ══════════════════════════════════════════════════════════════════════
  // ── Waitlist (Pro) ──
  // ══════════════════════════════════════════════════════════════════════

  safeHandle('waitlist:list', (_event, filters?: { status?: string; discipline?: string }) => {
    requireTier('pro');
    let query = 'SELECT * FROM waitlist WHERE deleted_at IS NULL';
    const params: any[] = [];
    if (filters?.status) { query += ' AND status = ?'; params.push(filters.status); }
    if (filters?.discipline) { query += ' AND discipline = ?'; params.push(filters.discipline); }
    query += ' ORDER BY priority DESC, created_at DESC';
    return db.prepare(query).all(...params);
  });

  safeHandle('waitlist:create', (_event, data: {
    first_name: string;
    last_name?: string;
    phone?: string;
    email?: string;
    discipline?: string;
    referral_source?: string;
    entity_id?: number | null;
    notes?: string;
    priority?: number;
  }) => {
    requireTier('pro');
    const result = db.prepare(`
      INSERT INTO waitlist (first_name, last_name, phone, email, discipline, referral_source, entity_id, notes, priority)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.first_name,
      data.last_name || '',
      data.phone || '',
      data.email || '',
      data.discipline || '',
      data.referral_source || '',
      data.entity_id ?? null,
      data.notes || '',
      data.priority || 0
    );
    return db.prepare('SELECT * FROM waitlist WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('waitlist:update', (_event, id: number, data: {
    first_name?: string;
    last_name?: string;
    phone?: string;
    email?: string;
    discipline?: string;
    referral_source?: string;
    entity_id?: number | null;
    notes?: string;
    status?: string;
    priority?: number;
    last_contacted?: string | null;
  }) => {
    requireTier('pro');
    const sets: string[] = [];
    const values: any[] = [];
    for (const [key, val] of Object.entries(data)) {
      if (val !== undefined) { sets.push(`${key} = ?`); values.push(val); }
    }
    if (sets.length === 0) return db.prepare('SELECT * FROM waitlist WHERE id = ?').get(id);
    sets.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);
    db.prepare(`UPDATE waitlist SET ${sets.join(', ')} WHERE id = ? AND deleted_at IS NULL`).run(...values);
    return db.prepare('SELECT * FROM waitlist WHERE id = ?').get(id);
  });

  safeHandle('waitlist:delete', (_event, id: number) => {
    requireTier('pro');
    db.prepare('UPDATE waitlist SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
    return true;
  });

  safeHandle('waitlist:search', (_event, query: string) => {
    requireTier('pro');
    const q = `%${query}%`;
    return db.prepare(`
      SELECT * FROM waitlist
      WHERE deleted_at IS NULL
        AND (first_name LIKE ? OR last_name LIKE ? OR phone LIKE ? OR email LIKE ? OR referral_source LIKE ? OR notes LIKE ?)
      ORDER BY priority DESC, created_at DESC
    `).all(q, q, q, q, q, q);
  });

  safeHandle('waitlist:convertToClient', (_event, id: number) => {
    requireTier('pro');
    db.prepare(`
      UPDATE waitlist SET status = 'converted', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL
    `).run(id);
    return db.prepare('SELECT * FROM waitlist WHERE id = ?').get(id);
  });

  safeHandle('waitlist:linkClient', (_event, waitlistId: number, clientId: number) => {
    requireTier('pro');
    db.prepare(`
      UPDATE waitlist SET converted_client_id = ?, status = 'converted', updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND deleted_at IS NULL
    `).run(clientId, waitlistId);
    return db.prepare('SELECT * FROM waitlist WHERE id = ?').get(waitlistId);
  });

  // ── Waitlist contact log (per-entry call/voicemail history) ──

  safeHandle('waitlist:contactLog:list', (_event, waitlistId: number) => {
    requireTier('pro');
    return db.prepare(`
      SELECT * FROM waitlist_contact_log
      WHERE waitlist_id = ? AND deleted_at IS NULL
      ORDER BY contacted_at DESC
    `).all(waitlistId);
  });

  safeHandle('waitlist:contactLog:create', (_event, data: { waitlist_id: number; contacted_at?: string; note?: string }) => {
    requireTier('pro');
    const note = data.note?.trim() || 'Left voicemail';
    const contactedAt = data.contacted_at || new Date().toISOString();
    const result = db.prepare(`
      INSERT INTO waitlist_contact_log (waitlist_id, contacted_at, note) VALUES (?, ?, ?)
    `).run(data.waitlist_id, contactedAt, note);
    // Mirror on parent for legacy reminders + status nudge if still in waiting state
    db.prepare(`
      UPDATE waitlist
      SET last_contacted = ?,
          status = CASE WHEN status = 'waiting' THEN 'contacted' ELSE status END,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND deleted_at IS NULL
    `).run(contactedAt, data.waitlist_id);
    return db.prepare('SELECT * FROM waitlist_contact_log WHERE id = ?').get(result.lastInsertRowid);
  });

  safeHandle('waitlist:contactLog:update', (_event, id: number, data: { contacted_at?: string; note?: string }) => {
    requireTier('pro');
    const sets: string[] = [];
    const values: any[] = [];
    if (data.contacted_at !== undefined) { sets.push('contacted_at = ?'); values.push(data.contacted_at); }
    if (data.note !== undefined) { sets.push('note = ?'); values.push(data.note); }
    if (sets.length === 0) return db.prepare('SELECT * FROM waitlist_contact_log WHERE id = ?').get(id);
    values.push(id);
    db.prepare(`UPDATE waitlist_contact_log SET ${sets.join(', ')} WHERE id = ? AND deleted_at IS NULL`).run(...values);
    return db.prepare('SELECT * FROM waitlist_contact_log WHERE id = ?').get(id);
  });

  safeHandle('waitlist:contactLog:delete', (_event, id: number) => {
    requireTier('pro');
    db.prepare('UPDATE waitlist_contact_log SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
    return true;
  });

  safeHandle('waitlist:count', () => {
    requireTier('pro');
    const row = db.prepare("SELECT COUNT(*) as count FROM waitlist WHERE deleted_at IS NULL AND status NOT IN ('converted', 'declined')").get() as any;
    return row?.count || 0;
  });

  // ── Dev: Seed Demo Data (temporary) ──
  safeHandle('dev:seedDemoData', () => {
    return seedDemoData(db);
  });

  // ── Dev: Force app tier (for demos) ──
  safeHandle('dev:setTier', (_event, tier: string) => {
    const valid = ['unlicensed', 'basic', 'pro'];
    if (!valid.includes(tier)) return { success: false, message: `Invalid tier: ${tier}` };
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run('app_tier', tier);
    return { success: true, tier };
  });
}

// Helper: build an invoice PDF and return as base64
// ── Good Faith Estimate PDF Builder ──

function buildGfePdf(
  client: any,
  practice: any,
  data: {
    servicePeriodStart: string;
    servicePeriodEnd: string;
    lineItems: Array<{ description: string; cpt_code: string; quantity: number; rate: number; total: number }>;
    diagnosisCodes: string[];
  }
): { base64Pdf: string; filename: string } {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginLeft = 40;
  const marginRight = 40;
  const maxWidth = pageWidth - marginLeft - marginRight;
  let y = 40;
  let pageCount = 1;

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);

  const estimatedTotal = data.lineItems.reduce((sum, li) => sum + li.total, 0);

  const checkPageBreak = (needed: number) => {
    if (y + needed > pageHeight - 60) {
      doc.addPage();
      pageCount++;
      y = 40;
    }
  };

  // ── Header: Practice Info with Logo ──
  let textStartX = marginLeft;
  const logoData = getLogoBase64();
  if (logoData) {
    try {
      const logoFormat = logoData.includes('image/png') ? 'PNG' : 'JPEG';
      doc.addImage(logoData, logoFormat, marginLeft, y - 6, 48, 48);
      textStartX = marginLeft + 56;
    } catch { /* skip logo */ }
  }

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(PDF_COLORS.heading[0], PDF_COLORS.heading[1], PDF_COLORS.heading[2]);
  doc.text(practice?.name || 'Practice Name', textStartX, y);
  y += 14;

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(PDF_COLORS.label[0], PDF_COLORS.label[1], PDF_COLORS.label[2]);
  if (practice?.address) { doc.text(practice.address, textStartX, y); y += 11; }
  const cityStateZip = [practice?.city, practice?.state, practice?.zip].filter(Boolean).join(', ');
  if (cityStateZip) { doc.text(cityStateZip, textStartX, y); y += 11; }
  if (practice?.phone) { doc.text(`Phone: ${practice.phone}`, textStartX, y); y += 11; }
  if (practice?.npi) { doc.text(`NPI: ${practice.npi}`, textStartX, y); y += 11; }
  if (practice?.tax_id) { doc.text(`Tax ID: ${practice.tax_id}`, textStartX, y); y += 11; }

  // ── Title (right aligned) ──
  const rightX = pageWidth - marginRight;
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(PDF_COLORS.accent[0], PDF_COLORS.accent[1], PDF_COLORS.accent[2]);
  doc.text('GOOD FAITH', rightX, 48, { align: 'right' });
  doc.text('ESTIMATE', rightX, 66, { align: 'right' });

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(PDF_COLORS.label[0], PDF_COLORS.label[1], PDF_COLORS.label[2]);
  const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  doc.text(`Date: ${today}`, rightX, 82, { align: 'right' });
  const endDateFmt = (() => {
    try { return new Date(data.servicePeriodEnd + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
    catch { return data.servicePeriodEnd; }
  })();
  doc.text(`Valid through: ${endDateFmt}`, rightX, 94, { align: 'right' });

  // Ensure y is past header
  if (logoData) y = Math.max(y, 96);
  y = Math.max(y, 110);

  // ── Divider ──
  doc.setLineWidth(1.5);
  doc.setDrawColor(PDF_COLORS.accent[0], PDF_COLORS.accent[1], PDF_COLORS.accent[2]);
  doc.line(marginLeft, y, pageWidth - marginRight, y);
  doc.setDrawColor(0, 0, 0);
  y += 20;

  // ── Patient Information ──
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(PDF_COLORS.heading[0], PDF_COLORS.heading[1], PDF_COLORS.heading[2]);
  doc.text('PATIENT INFORMATION', marginLeft, y);
  y += 16;

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);
  const clientName = `${client?.first_name || ''} ${client?.last_name || ''}`.trim();
  if (clientName) { doc.text(`Name: ${clientName}`, marginLeft, y); y += 14; }
  if (client?.dob) {
    const dobFmt = (() => {
      try { return new Date(client.dob + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
      catch { return client.dob; }
    })();
    doc.text(`Date of Birth: ${dobFmt}`, marginLeft, y); y += 14;
  }
  if (client?.address) { doc.text(`Address: ${client.address}`, marginLeft, y); y += 14; }
  const clientCityStateZip = [client?.city, client?.state, client?.zip].filter(Boolean).join(', ');
  if (clientCityStateZip) { doc.text(`         ${clientCityStateZip}`, marginLeft, y); y += 14; }
  y += 14;

  // ── Diagnosis ──
  checkPageBreak(50);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(PDF_COLORS.heading[0], PDF_COLORS.heading[1], PDF_COLORS.heading[2]);
  doc.text('DIAGNOSIS', marginLeft, y);
  y += 16;

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);
  if (data.diagnosisCodes.length === 0 || (data.diagnosisCodes.length === 1 && !data.diagnosisCodes[0])) {
    doc.text('To be determined following initial evaluation', marginLeft, y);
    y += 14;
  } else {
    // Primary
    const primary = [client?.primary_dx_code, client?.primary_dx_description].filter(Boolean).join(' — ');
    if (primary) {
      doc.text(`Primary: ${primary}`, marginLeft, y);
      y += 14;
    }
    // Secondary
    try {
      const secondaryDx = typeof client?.secondary_dx === 'string' ? JSON.parse(client.secondary_dx) : client?.secondary_dx;
      if (Array.isArray(secondaryDx) && secondaryDx.length > 0) {
        for (const dx of secondaryDx) {
          checkPageBreak(14);
          const dxText = typeof dx === 'object' ? [dx.code, dx.description].filter(Boolean).join(' — ') : String(dx);
          if (dxText) { doc.text(`Secondary: ${dxText}`, marginLeft, y); y += 14; }
        }
      }
    } catch { /* ignore parse errors */ }
  }
  y += 14;

  // ── Expected Services Table ──
  checkPageBreak(60);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(PDF_COLORS.heading[0], PDF_COLORS.heading[1], PDF_COLORS.heading[2]);
  doc.text('EXPECTED SERVICES', marginLeft, y);
  y += 16;

  const startDateFmt = (() => {
    try { return new Date(data.servicePeriodStart + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
    catch { return data.servicePeriodStart; }
  })();
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(PDF_COLORS.label[0], PDF_COLORS.label[1], PDF_COLORS.label[2]);
  doc.text(`Service Period: ${startDateFmt} to ${endDateFmt}`, marginLeft, y);
  y += 16;

  // Table header
  const colX = {
    description: marginLeft,
    cpt: marginLeft + 250,
    qty: marginLeft + 340,
    rate: marginLeft + 400,
    total: pageWidth - marginRight - 70,
  };

  doc.setFillColor(245, 245, 245);
  doc.rect(marginLeft, y - 12, maxWidth, 20, 'F');
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(PDF_COLORS.heading[0], PDF_COLORS.heading[1], PDF_COLORS.heading[2]);
  doc.text('Service', colX.description, y);
  doc.text('CPT', colX.cpt, y);
  doc.text('Qty', colX.qty, y);
  doc.text('Rate', colX.rate, y);
  doc.text('Total', colX.total, y);
  y += 20;

  // Table rows
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);
  for (const item of data.lineItems) {
    checkPageBreak(22);
    const descLines = doc.splitTextToSize(item.description || 'Service', 230);
    doc.text(descLines, colX.description, y);
    doc.text(item.cpt_code || '-', colX.cpt, y);
    doc.text(String(item.quantity || 1), colX.qty, y);
    doc.text(formatCurrency(item.rate || 0), colX.rate, y);
    doc.text(formatCurrency(item.total || 0), colX.total, y);
    y += Math.max(descLines.length * 14, 18);
  }

  // Total line
  y += 10;
  doc.setDrawColor(PDF_COLORS.accent[0], PDF_COLORS.accent[1], PDF_COLORS.accent[2]);
  doc.setLineWidth(1);
  doc.line(colX.rate - 20, y, pageWidth - marginRight, y);
  y += 18;

  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(PDF_COLORS.heading[0], PDF_COLORS.heading[1], PDF_COLORS.heading[2]);
  const totalStr = formatCurrency(estimatedTotal);
  const totalWidth = doc.getTextWidth(totalStr);
  doc.text('ESTIMATED TOTAL:', colX.total - totalWidth - 8, y, { align: 'right' });
  doc.text(totalStr, pageWidth - marginRight, y, { align: 'right' });
  y += 30;

  // ── Disclaimers ──
  checkPageBreak(280);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(PDF_COLORS.heading[0], PDF_COLORS.heading[1], PDF_COLORS.heading[2]);
  doc.text('IMPORTANT DISCLAIMERS', marginLeft, y);
  y += 16;

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);

  const disclaimers = [
    'This Good Faith Estimate shows the costs of items and services that are reasonably expected for your health care needs for the item or service listed above. The estimate is based on information known at the time the estimate was created.',
    'The Good Faith Estimate does not include any unknown or unexpected costs that may arise during treatment. You could be charged more if complications or special circumstances occur. If this happens, federal law allows you to dispute (appeal) the bill.',
    'If you are billed for more than this Good Faith Estimate, you have the right to dispute the bill. You may contact the health care provider or facility listed to let them know the billed charges are higher than the Good Faith Estimate. You can ask them to update the bill to match the Good Faith Estimate, ask to negotiate the bill, or ask if there is financial assistance available.',
    'You may also start a dispute resolution process with the U.S. Department of Health and Human Services (HHS). If you choose to use the dispute resolution process, you must start the dispute process within 120 calendar days (about 4 months) of the date on the original bill.',
    'There is a $25 fee to use the dispute process. If the agency reviewing your dispute agrees with you, you will have to pay the price on this Good Faith Estimate. If the agency disagrees with you and agrees with the health care provider or facility, you will have to pay the higher amount.',
    'This Good Faith Estimate is not a contract and does not require you to obtain the items or services from the provider(s) listed.',
  ];

  for (let i = 0; i < disclaimers.length; i++) {
    const text = `${i + 1}. ${disclaimers[i]}`;
    const lines = doc.splitTextToSize(text, maxWidth - 10);
    checkPageBreak(lines.length * 11 + 6);
    doc.text(lines, marginLeft + 5, y);
    y += lines.length * 11 + 6;
  }

  y += 8;
  checkPageBreak(30);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(PDF_COLORS.accent[0], PDF_COLORS.accent[1], PDF_COLORS.accent[2]);
  const cmsLines = doc.splitTextToSize(
    'To learn more and get a form to start the dispute process, go to www.cms.gov/nosurprises or call 1-800-985-3059.',
    maxWidth - 10
  );
  doc.text(cmsLines, marginLeft + 5, y);
  y += cmsLines.length * 11 + 10;

  // Contact info
  checkPageBreak(20);
  doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);
  const contactLine = `For questions about this estimate, contact: ${practice?.name || ''} — ${practice?.phone || ''}`;
  doc.text(contactLine, marginLeft + 5, y);
  y += 20;

  // ── Signature Lines ──
  checkPageBreak(60);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);

  doc.text('Provider Signature: ___________________________  Date: __________', marginLeft, y);
  y += 20;
  doc.text('Patient Signature:  ___________________________  Date: __________', marginLeft, y);
  y += 20;

  // ── Confidentiality Footer ──
  const addFooters = () => {
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setFontSize(7);
      doc.setFont('helvetica', 'italic');
      doc.setTextColor(PDF_COLORS.confidential[0], PDF_COLORS.confidential[1], PDF_COLORS.confidential[2]);
      doc.text(
        'This document contains confidential health information. Unauthorized disclosure is prohibited.',
        pageWidth / 2, pageHeight - 20, { align: 'center' }
      );
      if (totalPages > 1) {
        doc.setTextColor(PDF_COLORS.footer[0], PDF_COLORS.footer[1], PDF_COLORS.footer[2]);
        doc.text(`Page ${p} of ${totalPages}`, pageWidth / 2, pageHeight - 10, { align: 'center' });
      }
    }
  };
  addFooters();

  doc.setTextColor(0, 0, 0);

  const clientLastName = (client?.last_name || 'Client').replace(/[^a-zA-Z0-9]/g, '');
  const clientFirstName = (client?.first_name || '').replace(/[^a-zA-Z0-9]/g, '');
  const dateStr = new Date().toISOString().split('T')[0];
  const filename = `GFE_${clientLastName}_${clientFirstName}_${dateStr}.pdf`;

  const pdfOutput = doc.output('arraybuffer');
  const base64Pdf = Buffer.from(pdfOutput).toString('base64');

  return { base64Pdf, filename };
}

function buildInvoicePdf(invoice: any, items: any[], client: any, practice: any, entity?: any, payments: any[] = []): { base64Pdf: string; filename: string } {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginLeft = 40;
  const marginRight = 40;
  const maxWidth = pageWidth - marginLeft - marginRight;
  let y = 40;

  // Format currency
  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);
  };

  // ── Header: Practice Info with Logo ──
  let textStartX = marginLeft;
  const logoData = getLogoBase64();
  if (logoData) {
    try {
      const logoFormat = logoData.includes('image/png') ? 'PNG' : 'JPEG';
      doc.addImage(logoData, logoFormat, marginLeft, y - 6, 48, 48);
      textStartX = marginLeft + 56;
    } catch { /* skip logo */ }
  }

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(PDF_COLORS.heading[0], PDF_COLORS.heading[1], PDF_COLORS.heading[2]);
  doc.text(practice?.name || 'Practice Name', textStartX, y);
  y += 14;

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(PDF_COLORS.label[0], PDF_COLORS.label[1], PDF_COLORS.label[2]);
  if (practice?.address) {
    doc.text(practice.address, textStartX, y);
    y += 11;
  }
  const cityStateZip = [practice?.city, practice?.state, practice?.zip].filter(Boolean).join(', ');
  if (cityStateZip) {
    doc.text(cityStateZip, textStartX, y);
    y += 11;
  }
  if (practice?.phone) {
    doc.text(`Phone: ${practice.phone}`, textStartX, y);
    y += 11;
  }
  if (practice?.npi) {
    doc.text(`NPI: ${practice.npi}`, textStartX, y);
    y += 11;
  }
  doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);

  // ── Invoice Title & Number (right aligned) ──
  const invoiceRightX = pageWidth - marginRight;
  doc.setFontSize(22);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(PDF_COLORS.accent[0], PDF_COLORS.accent[1], PDF_COLORS.accent[2]);
  doc.text('INVOICE', invoiceRightX, 56, { align: 'right' });
  doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(PDF_COLORS.label[0], PDF_COLORS.label[1], PDF_COLORS.label[2]);
  doc.text(`Invoice #: ${invoice.invoice_number}`, invoiceRightX, 72, { align: 'right' });
  doc.text(`Date: ${invoice.invoice_date}`, invoiceRightX, 84, { align: 'right' });
  if (invoice.due_date) {
    doc.text(`Due: ${invoice.due_date}`, invoiceRightX, 96, { align: 'right' });
  }
  doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);

  // Make sure y is past the logo
  if (logoData) y = Math.max(y, 96);
  y = Math.max(y, 110);

  // ── Divider ──
  doc.setLineWidth(1.5);
  doc.setDrawColor(PDF_COLORS.accent[0], PDF_COLORS.accent[1], PDF_COLORS.accent[2]);
  doc.line(marginLeft, y, pageWidth - marginRight, y);
  doc.setDrawColor(0, 0, 0);
  y += 20;

  // ── Bill To Section ──
  const isEntityInvoice = Boolean(entity);
  const billTo = isEntityInvoice ? entity : client;

  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('Bill To:', marginLeft, y);
  y += 16;

  doc.setFont('helvetica', 'normal');
  if (isEntityInvoice) {
    if (billTo?.name) { doc.text(billTo.name, marginLeft, y); y += 14; }
    if (billTo?.contact_name) { doc.text(billTo.contact_name, marginLeft, y); y += 14; }
    const addr = [billTo?.billing_address_street].filter(Boolean).join('');
    if (addr) { doc.text(addr, marginLeft, y); y += 14; }
    const cityStateZip = [billTo?.billing_address_city, billTo?.billing_address_state, billTo?.billing_address_zip].filter(Boolean).join(', ');
    if (cityStateZip) { doc.text(cityStateZip, marginLeft, y); y += 14; }
    if (billTo?.contact_email) { doc.text(billTo.contact_email, marginLeft, y); y += 14; }
  } else {
    const clientName = `${client?.first_name || ''} ${client?.last_name || ''}`.trim();
    if (clientName) { doc.text(clientName, marginLeft, y); y += 14; }
    if (client?.address) { doc.text(client.address, marginLeft, y); y += 14; }
    const cityStateZip = [client?.city, client?.state, client?.zip].filter(Boolean).join(', ');
    if (cityStateZip) { doc.text(cityStateZip, marginLeft, y); y += 14; }
    if (client?.email) { doc.text(client.email, marginLeft, y); y += 14; }
  }

  // ── Service Period (entity invoices) ──
  // Prefer the invoice's explicit (editable) period; fall back to the min/max line-item dates
  // for legacy invoices that predate the stored field. Collapse a whole calendar month to
  // "May 2026", and format loose ranges like "May 16 – May 24, 2026".
  if (isEntityInvoice && items.length > 0) {
    let start: string | null = invoice.service_period_start || null;
    let end: string | null = invoice.service_period_end || null;
    if (!start || !end) {
      const dates = items.map((i: any) => i.service_date).filter(Boolean).sort();
      if (dates.length > 0) {
        start = start || dates[0];
        end = end || dates[dates.length - 1];
      }
    }
    if (start && end) {
      const fmtLong = (d: string) => {
        try { return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
        catch { return d; }
      };
      const isFullMonth = (s: string, e: string) => {
        if (s.slice(0, 7) !== e.slice(0, 7) || !s.endsWith('-01')) return false;
        const y = parseInt(e.slice(0, 4), 10);
        const mo = parseInt(e.slice(5, 7), 10);
        const lastDay = new Date(y, mo, 0).getDate();
        return e.endsWith(`-${String(lastDay).padStart(2, '0')}`);
      };
      let periodText: string;
      if (start === end) {
        periodText = `Service Date: ${fmtLong(start)}`;
      } else if (isFullMonth(start, end)) {
        try { periodText = `Service Period: ${new Date(start + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}`; }
        catch { periodText = `Service Period: ${fmtLong(start)} – ${fmtLong(end)}`; }
      } else {
        periodText = `Service Period: ${fmtLong(start)} – ${fmtLong(end)}`;
      }
      doc.setFontSize(8.5);
      doc.setTextColor(PDF_COLORS.label[0], PDF_COLORS.label[1], PDF_COLORS.label[2]);
      doc.text(periodText, marginLeft, y);
      doc.setTextColor(PDF_COLORS.body[0], PDF_COLORS.body[1], PDF_COLORS.body[2]);
      y += 12;
    }
  }

  y += 16;

  // ── Line Items Table ──
  // Columns are driven by entity.invoice_columns (per-contract template) for entity invoices,
  // and a fixed default for client invoices. 'amount' is always rendered as the rightmost column.
  const columnKeys: InvoiceColumnKey[] = isEntityInvoice
    ? entityInvoiceColumns(entity)
    : CLIENT_INVOICE_DEFAULT_COLUMNS;

  // Relative width weights per column type
  const COLUMN_WEIGHTS: Record<InvoiceColumnKey, number> = {
    patient_name: 2.8,
    mrn:          1.4,
    cpt_code:     1.0,
    dx_code:      1.2,
    service_date: 1.6,
    service_time: 1.0,
    service_type: 1.5,
    description:  3.0,
    units:        0.7,
    rate:         1.2,
  };

  const amountColWidth = 70;
  const tableAvail = maxWidth - amountColWidth;
  const totalWeight = columnKeys.reduce((sum, k) => sum + (COLUMN_WEIGHTS[k] || 1), 0);
  const colWidths: number[] = columnKeys.map((k) => Math.floor(tableAvail * (COLUMN_WEIGHTS[k] || 1) / totalWeight));
  const colX: number[] = [];
  let xCursor = marginLeft;
  for (const w of colWidths) {
    colX.push(xCursor);
    xCursor += w;
  }
  const amountX = pageWidth - marginRight;  // right-aligned

  // Per-column value extractor
  const formatServiceDate = (raw: string) => raw
    ? new Date(raw + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    : '—';
  const formatServiceTime = (raw: string) => {
    if (!raw) return '—';
    // "HH:MM" → "h:mm AM/PM"
    const [hStr, mStr] = raw.split(':');
    const h = parseInt(hStr, 10);
    if (isNaN(h)) return raw;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${mStr || '00'} ${ampm}`;
  };
  const getColValue = (key: InvoiceColumnKey, item: any): string => {
    switch (key) {
      case 'patient_name': return (item.patient_name || item.description || '—').trim();
      case 'mrn':          return item.mrn || '—';
      case 'cpt_code':     return item.cpt_code || '—';
      case 'dx_code':      return item.dx_code_resolved || item.dx_code || '—';
      case 'service_date': return formatServiceDate(item.service_date);
      case 'service_time': return formatServiceTime(item.service_time);
      case 'service_type': {
        const base = item.session_type === 'eval' ? 'Evaluation' : 'Treatment';
        const modality = (item.service_modality || '').trim();
        return modality ? `${modality} ${base}` : base;
      }
      case 'description':  return item.description || 'Service';
      case 'units':        return String(item.units || 1);
      case 'rate':         return formatCurrency(item.unit_price || 0);
    }
  };

  // Table header
  doc.setFillColor(245, 245, 245);
  doc.rect(marginLeft, y - 12, maxWidth, 20, 'F');
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  columnKeys.forEach((key, i) => {
    doc.text(INVOICE_COLUMNS[key].label, colX[i], y);
  });
  doc.text('Amount', amountX, y, { align: 'right' });
  y += 20;

  // Table rows
  doc.setFont('helvetica', 'normal');
  for (const item of items) {
    if (y > pageHeight - 100) {
      doc.addPage();
      y = 50;
    }

    let rowHeight = 18;
    columnKeys.forEach((key, i) => {
      const text = getColValue(key, item);
      const wrapWidth = Math.max(colWidths[i] - 6, 30);
      const lines = doc.splitTextToSize(text, wrapWidth);
      // Truncate to first 2 lines to avoid runaway rows
      const display = Array.isArray(lines) ? lines.slice(0, 2) : [String(lines)];
      doc.text(display, colX[i], y);
      rowHeight = Math.max(rowHeight, display.length * 14);
    });
    doc.text(formatCurrency(item.amount || 0), amountX, y, { align: 'right' });
    y += rowHeight;
  }

  y += 10;
  doc.setDrawColor(200, 200, 200);
  doc.line(marginLeft, y, pageWidth - marginRight, y);
  y += 20;

  // ── Totals ──
  const totalsX = pageWidth - marginRight - 150;

  // Session count + date span, left of the totals (e.g. "38 sessions · Sep 16 – Nov 13, 2026").
  {
    const dates = items.map((it: any) => it.service_date).filter(Boolean).sort();
    if (items.length > 1 && dates.length) {
      const span = dates[0] === dates[dates.length - 1]
        ? formatServiceDate(dates[0])
        : `${formatServiceDate(dates[0])} – ${formatServiceDate(dates[dates.length - 1])}`;
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 110, 120);
      doc.text(`${items.length} sessions · ${span}`, marginLeft, y);
      doc.setTextColor(0, 0, 0);
    }
  }

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('Subtotal:', totalsX, y);
  doc.text(formatCurrency(invoice.subtotal || 0), amountX, y, { align: 'right' });
  y += 16;

  if (invoice.discount_amount > 0) {
    doc.text('Discount:', totalsX, y);
    doc.text(`-${formatCurrency(invoice.discount_amount)}`, amountX, y, { align: 'right' });
    y += 16;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Total:', totalsX, y);
  doc.text(formatCurrency(invoice.total_amount || 0), amountX, y, { align: 'right' });
  y += 30;

  // ── Payments received + balance due ──
  // A payment split across invoices (oldest-first apply) leaves extra rows noted
  // "(part of $X payment #ID)" — fold those back into one line per real payment.
  if (payments.length > 0) {
    const merged: Array<{ key: number; date: string; method: string; ref: string; amount: number }> = [];
    for (const p of payments) {
      const m = /payment #(\d+)\)/.exec(p.notes || '');
      const key = m ? Number(m[1]) : p.id;
      const existing = merged.find((x) => x.key === key);
      if (existing) existing.amount += p.amount;
      else merged.push({ key, date: p.payment_date, method: p.payment_method || '', ref: (p.reference_number || '').trim(), amount: p.amount });
    }
    const paidTotal = Math.round(payments.reduce((s: number, p: any) => s + (p.amount || 0), 0) * 100) / 100;
    const balance = Math.max(0, Math.round(((invoice.total_amount || 0) - paidTotal) * 100) / 100);

    // Totals: payments + balance due, right-aligned under Total.
    y -= 12;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.text('Payments:', totalsX, y);
    doc.text(`-${formatCurrency(paidTotal)}`, amountX, y, { align: 'right' });
    y += 18;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('Balance Due:', totalsX, y);
    doc.text(formatCurrency(balance), amountX, y, { align: 'right' });
    y += 28;

    // Table of payments
    if (y > pageHeight - 120) { doc.addPage(); y = 50; }
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Payments Received', marginLeft, y);
    y += 14;
    doc.setFillColor(245, 245, 245);
    doc.rect(marginLeft, y - 11, maxWidth, 17, 'F');
    doc.setFontSize(9);
    doc.text('Date', marginLeft, y);
    doc.text('Method', marginLeft + 110, y);
    doc.text('Reference', marginLeft + 210, y);
    doc.text('Amount', amountX, y, { align: 'right' });
    y += 16;
    doc.setFont('helvetica', 'normal');
    for (const m of merged) {
      if (y > pageHeight - 70) { doc.addPage(); y = 50; }
      doc.text(formatServiceDate(m.date), marginLeft, y);
      doc.text(m.method ? m.method.charAt(0).toUpperCase() + m.method.slice(1) : '—', marginLeft + 110, y);
      const refText = m.ref.startsWith('REFUND-') ? 'Refund' : (m.ref || '—');
      doc.text(doc.splitTextToSize(refText, 150)[0] || '—', marginLeft + 210, y);
      doc.text(m.amount < 0 ? `-${formatCurrency(-m.amount)}` : formatCurrency(m.amount), amountX, y, { align: 'right' });
      y += 15;
    }
    y += 6;
    doc.setDrawColor(200, 200, 200);
    doc.line(marginLeft, y, pageWidth - marginRight, y);
    y += 14;
    doc.setFont('helvetica', 'bold');
    doc.text(`${merged.length} payment${merged.length !== 1 ? 's' : ''}`, marginLeft, y);
    doc.text(formatCurrency(paidTotal), amountX, y, { align: 'right' });
    y += 20;
  }

  // (Internal workflow status — draft/sent/paid — is intentionally NOT printed on the
  // invoice PDF; it only leaks internal state onto a document handed to the client/agency.)

  // ── Notes ──
  if (invoice.notes) {
    y += 10;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Notes:', marginLeft, y);
    y += 14;
    doc.setFont('helvetica', 'normal');
    const noteLines = doc.splitTextToSize(invoice.notes, maxWidth);
    doc.text(noteLines, marginLeft, y);
  }

  // ── Footer ──
  doc.setFontSize(8);
  doc.setTextColor(128, 128, 128);
  doc.text(
    'Thank you for your business!',
    pageWidth / 2,
    pageHeight - 30,
    { align: 'center' }
  );
  doc.setTextColor(0, 0, 0);

  // Generate filename
  const clientLastName = (client?.last_name || 'Client').replace(/[^a-zA-Z0-9]/g, '');
  const filename = `Invoice_${invoice.invoice_number}_${clientLastName}.pdf`;

  const pdfOutput = doc.output('arraybuffer');
  const base64Pdf = Buffer.from(pdfOutput).toString('base64');

  return { base64Pdf, filename };
}

// ── Per-Document PDF Builders (for bulk export) ──

/** Shared PDF utilities for per-document exports with professional styling */
// ── PDF Styling Constants ──
const PDF_COLORS = {
  heading:      [35, 55, 75] as [number, number, number],
  body:         [51, 51, 51] as [number, number, number],
  label:        [100, 110, 120] as [number, number, number],
  light:        [140, 150, 160] as [number, number, number],
  accent:       [44, 82, 130] as [number, number, number],
  accentLight:  [235, 242, 250] as [number, number, number],
  cardBg:       [248, 249, 251] as [number, number, number],
  cardBorder:   [218, 225, 232] as [number, number, number],
  divider:      [210, 216, 224] as [number, number, number],
  activeGreen:  [21, 128, 61] as [number, number, number],
  activeBg:     [220, 252, 231] as [number, number, number],
  metBlue:      [29, 78, 216] as [number, number, number],
  metBg:        [219, 234, 254] as [number, number, number],
  dcGray:       [75, 85, 99] as [number, number, number],
  dcBg:         [229, 231, 235] as [number, number, number],
  signedGreen:  [21, 128, 61] as [number, number, number],
  footer:       [100, 110, 120] as [number, number, number],
  confidential: [180, 50, 50] as [number, number, number],
  // SOAP section left-border colors
  soapS:        [59, 130, 246] as [number, number, number],
  soapO:        [16, 185, 129] as [number, number, number],
  soapA:        [245, 158, 11] as [number, number, number],
  soapP:        [139, 92, 246] as [number, number, number],
  // Goal type badges
  stgBg:        [254, 243, 199] as [number, number, number],
  stgText:      [146, 64, 14] as [number, number, number],
  notMetBg:     [254, 226, 226] as [number, number, number],
  notMetText:   [153, 27, 27] as [number, number, number],
};

const PDF_FONTS = {
  sectionHeader: 13,
  subsectionHeader: 11,
  fieldLabel: 9,
  fieldValue: 10,
  body: 10,
  metadata: 8,
  footerText: 7.5,
  documentType: 11,
};

const DISCIPLINE_DOCUMENT_LABELS: Record<string, string> = {
  PT: 'Physical Therapy Medical Record',
  OT: 'Occupational Therapy Medical Record',
  ST: 'Speech-Language Pathology Medical Record',
  MFT: 'Marriage & Family Therapy Clinical Record',
};

/** SOAP section color map by label initial */
const SOAP_COLORS: Record<string, [number, number, number]> = {
  'Subjective': PDF_COLORS.soapS, 'S': PDF_COLORS.soapS,
  'Objective': PDF_COLORS.soapO, 'O': PDF_COLORS.soapO,
  'Assessment': PDF_COLORS.soapA, 'A': PDF_COLORS.soapA,
  'Plan': PDF_COLORS.soapP, 'P': PDF_COLORS.soapP,
  // DAP format
  'Data': PDF_COLORS.soapS, 'D': PDF_COLORS.soapS,
  'Response': PDF_COLORS.soapO, 'R': PDF_COLORS.soapO,
  // BIRP
  'Behavior': PDF_COLORS.soapS, 'B': PDF_COLORS.soapS,
  'Intervention': PDF_COLORS.soapO, 'I': PDF_COLORS.soapO,
};

/** Format date nicely for PDFs */
function formatPdfDate(dateStr: string): string {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr + (dateStr.length === 10 ? 'T12:00:00' : ''));
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch { return dateStr; }
}

function createPdfHelpers(doc: any, options?: { client?: any; practice?: any }) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginLeft = 72;
  const marginRight = 72;
  const maxWidth = pageWidth - marginLeft - marginRight;
  const headerHeight = 72;
  const footerHeight = 40;
  let y = headerHeight;

  const practice = options?.practice || null;
  const client = options?.client || null;

  const setColor = (c: [number, number, number]) => doc.setTextColor(c[0], c[1], c[2]);
  const setFill = (c: [number, number, number]) => doc.setFillColor(c[0], c[1], c[2]);
  const setDraw = (c: [number, number, number]) => doc.setDrawColor(c[0], c[1], c[2]);

  const checkPageBreak = (needed: number) => {
    if (y + needed > pageHeight - footerHeight) {
      doc.addPage();
      y = headerHeight;
    }
  };

  /** Draw a small rounded-rect pill badge */
  const drawBadge = (text: string, x: number, badgeY: number, bgColor: [number, number, number], textColor: [number, number, number]): number => {
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    const tw = doc.getTextWidth(text);
    const pw = tw + 8;
    const ph = 12;
    setFill(bgColor);
    doc.roundedRect(x, badgeY - 9, pw, ph, 2, 2, 'F');
    setColor(textColor);
    doc.text(text, x + 4, badgeY - 1);
    setColor(PDF_COLORS.body);
    return pw;
  };

  /** Section header with accent bar and light background */
  const addSectionHeader = (text: string) => {
    checkPageBreak(40);
    y += 16;
    const barH = 20;
    // Background fill
    setFill(PDF_COLORS.accentLight);
    doc.roundedRect(marginLeft, y - 14, maxWidth, barH, 2, 2, 'F');
    // Left accent bar
    setFill(PDF_COLORS.accent);
    doc.rect(marginLeft, y - 14, 3, barH, 'F');
    // Title text centered in bar
    doc.setFontSize(PDF_FONTS.sectionHeader);
    doc.setFont('helvetica', 'bold');
    setColor(PDF_COLORS.heading);
    doc.text(text, marginLeft + 10, y - 1);
    setColor(PDF_COLORS.body);
    y += 14;
  };

  /** Field with muted label and body-color value */
  const addField = (label: string, value: string) => {
    if (!value || value === '--' || value.trim() === '' || value.trim() === '-') return;
    checkPageBreak(18);
    doc.setFontSize(PDF_FONTS.fieldLabel);
    doc.setFont('helvetica', 'normal');
    setColor(PDF_COLORS.label);
    doc.text(`${label}: `, marginLeft, y);
    const labelWidth = doc.getTextWidth(`${label}: `);
    doc.setFontSize(PDF_FONTS.fieldValue);
    doc.setFont('helvetica', 'normal');
    setColor(PDF_COLORS.body);
    const lines = doc.splitTextToSize(value, maxWidth - labelWidth);
    doc.text(lines, marginLeft + labelWidth, y);
    y += lines.length * 14;
  };

  /** Field with emphasized (accent-color bold) label */
  const addEmphasisField = (label: string, value: string) => {
    if (!value || value.trim() === '') return;
    checkPageBreak(18);
    doc.setFontSize(PDF_FONTS.fieldLabel);
    doc.setFont('helvetica', 'bold');
    setColor(PDF_COLORS.accent);
    doc.text(`${label}: `, marginLeft, y);
    const labelWidth = doc.getTextWidth(`${label}: `);
    doc.setFontSize(PDF_FONTS.fieldValue);
    doc.setFont('helvetica', 'bold');
    setColor(PDF_COLORS.body);
    const lines = doc.splitTextToSize(value, maxWidth - labelWidth);
    doc.text(lines, marginLeft + labelWidth, y);
    y += lines.length * 14;
  };

  /** Eval field with colored left-border bar (matches SOAP section style) */
  const addEvalField = (label: string, value: string, color?: [number, number, number]) => {
    if (!value || value === '--' || value.trim() === '' || value.trim() === '-') return;
    checkPageBreak(30);
    const barColor = color || PDF_COLORS.accent;
    y += 6; // 6-8pt spacing between eval field blocks
    const startY = y;
    // Bold label
    doc.setFontSize(PDF_FONTS.fieldLabel);
    doc.setFont('helvetica', 'bold');
    setColor(barColor);
    doc.text(`${label}:`, marginLeft + 8, y);
    y += 13;
    // Content
    doc.setFontSize(PDF_FONTS.body);
    doc.setFont('helvetica', 'normal');
    setColor(PDF_COLORS.body);
    const lines = doc.splitTextToSize(value, maxWidth - 16);
    for (const line of lines) {
      checkPageBreak(15);
      doc.text(line, marginLeft + 10, y);
      y += 14;
    }
    // Draw left border bar
    setFill(barColor);
    const barLen = y - startY + 2;
    doc.rect(marginLeft, startY - 12, 2.5, barLen, 'F');
    setColor(PDF_COLORS.body);
  };

  /** Wrapped body text */
  const addWrappedText = (text: string, indent = 0) => {
    if (!text) return;
    doc.setFontSize(PDF_FONTS.body);
    doc.setFont('helvetica', 'normal');
    setColor(PDF_COLORS.body);
    const lines = doc.splitTextToSize(text, maxWidth - indent);
    for (const line of lines) {
      checkPageBreak(15);
      doc.text(line, marginLeft + indent, y);
      y += 14;
    }
  };

  /** Render a SOAP-style section with colored left border */
  const addSOAPSection = (label: string, content: string) => {
    if (!content) return;
    checkPageBreak(30);
    const color = SOAP_COLORS[label] || PDF_COLORS.accent;
    y += 4;
    const startY = y;
    // Label
    doc.setFontSize(PDF_FONTS.fieldLabel);
    doc.setFont('helvetica', 'bold');
    setColor(color);
    doc.text(`${label}:`, marginLeft + 8, y);
    y += 13;
    // Content
    doc.setFontSize(PDF_FONTS.body);
    doc.setFont('helvetica', 'normal');
    setColor(PDF_COLORS.body);
    const lines = doc.splitTextToSize(content, maxWidth - 16);
    for (const line of lines) {
      checkPageBreak(15);
      doc.text(line, marginLeft + 10, y);
      y += 14;
    }
    // Draw left border bar from startY to current y
    setFill(color);
    const barLen = y - startY + 2;
    doc.rect(marginLeft, startY - 12, 2.5, barLen, 'F');
    y += 4;
    setColor(PDF_COLORS.body);
  };

  /** Two-column client info card */
  const addClientInfoCard = (clientData: any) => {
    if (!clientData) return;
    checkPageBreak(70);
    const cardX = marginLeft;
    const cardW = maxWidth;
    const innerPad = 10;
    const colMid = marginLeft + maxWidth / 2;
    const startY = y;

    // Prepare data
    const name = `${clientData.first_name || ''} ${clientData.last_name || ''}`.trim();
    const dob = clientData.dob || '';
    const status = clientData.status || '';
    const discipline = clientData.discipline || '';
    const dxParts = [clientData.primary_dx_code, clientData.primary_dx_description].filter(Boolean).join(' — ');

    // Calculate card height
    let rows = 2; // name+status, dob+discipline
    if (dxParts) rows++;
    const cardH = rows * 16 + innerPad * 2 + 2;

    // Card background + border
    setFill(PDF_COLORS.cardBg);
    setDraw(PDF_COLORS.cardBorder);
    doc.setLineWidth(0.75);
    doc.roundedRect(cardX, startY - 2, cardW, cardH, 3, 3, 'FD');
    doc.setLineWidth(0.3);

    let iy = startY + innerPad + 6;
    // Row 1: Name + Status
    doc.setFontSize(PDF_FONTS.fieldLabel);
    doc.setFont('helvetica', 'normal');
    setColor(PDF_COLORS.label);
    doc.text('Name:', cardX + innerPad, iy);
    doc.setFontSize(PDF_FONTS.fieldValue);
    doc.setFont('helvetica', 'bold');
    setColor(PDF_COLORS.body);
    doc.text(name, cardX + innerPad + doc.getTextWidth('Name: '), iy);

    // Status badge
    if (status) {
      doc.setFontSize(PDF_FONTS.fieldLabel);
      doc.setFont('helvetica', 'normal');
      setColor(PDF_COLORS.label);
      doc.text('Status:', colMid, iy);
      const statusX = colMid + doc.getTextWidth('Status: ');
      const sUpper = status.charAt(0).toUpperCase() + status.slice(1);
      if (status.toLowerCase() === 'active') {
        drawBadge(sUpper, statusX, iy, PDF_COLORS.activeBg, PDF_COLORS.activeGreen);
      } else {
        drawBadge(sUpper, statusX, iy, PDF_COLORS.dcBg, PDF_COLORS.dcGray);
      }
    }
    iy += 16;

    // Row 2: DOB + Discipline
    if (dob) {
      doc.setFontSize(PDF_FONTS.fieldLabel);
      doc.setFont('helvetica', 'normal');
      setColor(PDF_COLORS.label);
      doc.text('DOB:', cardX + innerPad, iy);
      doc.setFontSize(PDF_FONTS.fieldValue);
      doc.setFont('helvetica', 'bold');
      setColor(PDF_COLORS.body);
      doc.text(dob, cardX + innerPad + doc.getTextWidth('DOB: '), iy);
    }
    if (discipline) {
      doc.setFontSize(PDF_FONTS.fieldLabel);
      doc.setFont('helvetica', 'normal');
      setColor(PDF_COLORS.label);
      doc.text('Discipline:', colMid, iy);
      doc.setFontSize(PDF_FONTS.fieldValue);
      doc.setFont('helvetica', 'bold');
      setColor(PDF_COLORS.body);
      doc.text(discipline, colMid + doc.getTextWidth('Discipline: '), iy);
    }
    iy += 16;

    // Row 3: Primary Dx (full width)
    if (dxParts) {
      doc.setFontSize(PDF_FONTS.fieldLabel);
      doc.setFont('helvetica', 'normal');
      setColor(PDF_COLORS.label);
      doc.text('Primary Dx:', cardX + innerPad, iy);
      doc.setFontSize(PDF_FONTS.fieldValue);
      doc.setFont('helvetica', 'normal');
      setColor(PDF_COLORS.body);
      const dxLabelW = doc.getTextWidth('Primary Dx: ');
      const dxLines = doc.splitTextToSize(dxParts, cardW - innerPad * 2 - dxLabelW);
      doc.text(dxLines, cardX + innerPad + dxLabelW, iy);
    }

    y = startY + cardH + 8;
    setColor(PDF_COLORS.body);
    setDraw([0, 0, 0]);
  };

  /** Render a goal row with type + status badges */
  const addGoalRow = (goal: any) => {
    checkPageBreak(36);
    let bx = marginLeft;
    // Type badge
    const gType = (goal.goal_type || 'STG').toUpperCase();
    const typeBg = gType === 'LTG' ? PDF_COLORS.accentLight : PDF_COLORS.stgBg;
    const typeText = gType === 'LTG' ? PDF_COLORS.accent : PDF_COLORS.stgText;
    const tw = drawBadge(gType, bx, y, typeBg, typeText);
    bx += tw + 4;
    // Status badge
    const st = (goal.status || 'active').toLowerCase();
    const stLabel = st.charAt(0).toUpperCase() + st.slice(1);
    let stBg = PDF_COLORS.activeBg;
    let stText = PDF_COLORS.activeGreen;
    if (st === 'met') { stBg = PDF_COLORS.metBg; stText = PDF_COLORS.metBlue; }
    else if (st === 'discontinued') { stBg = PDF_COLORS.dcBg; stText = PDF_COLORS.dcGray; }
    else if (st === 'not met' || st === 'not_met') { stBg = PDF_COLORS.notMetBg; stText = PDF_COLORS.notMetText; }
    const sw = drawBadge(stLabel, bx, y, stBg, stText);
    bx += sw + 8;
    // Goal text (muted for met goals)
    doc.setFontSize(PDF_FONTS.body);
    doc.setFont('helvetica', 'normal');
    setColor(st === 'met' ? PDF_COLORS.light : PDF_COLORS.body);
    const goalTextW = pageWidth - marginRight - bx;
    const gLines = doc.splitTextToSize(goal.goal_text || '', goalTextW);
    if (gLines.length > 0) {
      doc.text(gLines[0], bx, y - 1);
      // Continuation lines at full width below badges
      for (let li = 1; li < gLines.length; li++) {
        y += 13;
        checkPageBreak(14);
        doc.text(gLines[li], marginLeft + 10, y);
      }
    }
    y += 8;
    // Target/Met dates on own line, indented, lighter/smaller font
    if (goal.target_date) {
      doc.setFontSize(7);
      doc.setFont('helvetica', 'normal');
      setColor(PDF_COLORS.light);
      let dateStr = `Target: ${goal.target_date}`;
      if (goal.met_date) dateStr += `  |  Met: ${goal.met_date}`;
      doc.text(dateStr, marginLeft + 10, y);
      y += 10;
    }
    y += 8; // 8pt breathing room between goals
    setColor(PDF_COLORS.body);
  };

  /** Note header bar for individual note PDFs */
  const addNoteHeader = (note: any) => {
    checkPageBreak(42);
    // Background bar — slightly stronger than cardBg for clear "new note" signal
    setFill(PDF_COLORS.accentLight);
    doc.roundedRect(marginLeft, y - 4, maxWidth, 32, 2, 2, 'F');
    // Left accent bar on note header
    setFill(PDF_COLORS.accent);
    doc.rect(marginLeft, y - 4, 3, 32, 'F');

    // Date left — larger, bolder for clear visual anchor
    const dateFormatted = formatPdfDate(note.date_of_service);
    doc.setFontSize(13);
    doc.setFont('helvetica', 'bold');
    setColor(PDF_COLORS.heading);
    doc.text(dateFormatted, marginLeft + 10, y + 10);

    // CPT right-aligned
    let cptStr = '';
    try {
      const cptLines = JSON.parse(note.cpt_codes || '[]');
      if (Array.isArray(cptLines) && cptLines.length > 0) {
        cptStr = cptLines.map((l: any) => `${l.code} (${l.units} unit${l.units !== 1 ? 's' : ''})`).join(', ');
      }
    } catch {}
    if (!cptStr && note.cpt_code) cptStr = `${note.cpt_code} (${note.units || 1} unit${(note.units || 1) !== 1 ? 's' : ''})`;

    const isStandaloneDC = note.note_type === 'discharge' && (!note.cpt_code || note.charge_amount === 0);
    if (cptStr && !isStandaloneDC) {
      doc.setFontSize(PDF_FONTS.body);
      doc.setFont('helvetica', 'normal');
      setColor(PDF_COLORS.label);
      const cptWidth = doc.getTextWidth(cptStr);
      let rightX = pageWidth - marginRight - 8;
      // Signed badge
      if (note.signed_at) {
        const bw = drawBadge('Signed', rightX - 50, y + 10, PDF_COLORS.activeBg, PDF_COLORS.signedGreen);
        rightX -= (bw + 10);
      } else {
        const bw = drawBadge('Draft', rightX - 34, y + 10, PDF_COLORS.dcBg, PDF_COLORS.dcGray);
        rightX -= (bw + 10);
      }
      doc.setFontSize(PDF_FONTS.body);
      doc.setFont('helvetica', 'normal');
      setColor(PDF_COLORS.label);
      doc.text(cptStr, rightX - cptWidth, y + 10);
    } else {
      // Just signed badge
      if (note.signed_at) {
        drawBadge('Signed', pageWidth - marginRight - 58, y + 10, PDF_COLORS.activeBg, PDF_COLORS.signedGreen);
      } else {
        drawBadge('Draft', pageWidth - marginRight - 42, y + 10, PDF_COLORS.dcBg, PDF_COLORS.dcGray);
      }
    }

    y += 30;
    // Time range
    if (note.time_in || note.time_out) {
      doc.setFontSize(PDF_FONTS.fieldLabel);
      doc.setFont('helvetica', 'normal');
      setColor(PDF_COLORS.label);
      // Split visits (extra time blocks) list every block plus the summed total.
      const segs = allTimeSegments(note);
      const fmtSeg = (sg: { time_in: string; time_out: string }) =>
        (sg.time_in && sg.time_out) ? `${sg.time_in} \u2014 ${sg.time_out}` :
          sg.time_in ? `Time in: ${sg.time_in}` : `Time out: ${sg.time_out}`;
      let timeStr = segs.map(fmtSeg).join(',  ');
      if (segs.length > 1) {
        const totalMin = totalSegmentMinutes(segs);
        if (totalMin > 0) timeStr += `  (${totalMin} min total)`;
      }
      doc.text(timeStr, marginLeft + 8, y);
      y += 12;
    }
    // Divider below header bar
    setDraw(PDF_COLORS.divider);
    doc.setLineWidth(0.75);
    doc.line(marginLeft, y, pageWidth - marginRight, y);
    doc.setLineWidth(0.3);
    setDraw([0, 0, 0]);
    y += 10;
    setColor(PDF_COLORS.body);
  };

  /** Start a card container (returns startY for endCard) */
  const startCard = (): number => {
    checkPageBreak(30);
    return y;
  };

  /** End a card container — draws the border around content from startY to current y */
  const endCard = (cardStartY: number) => {
    const cardH = y - cardStartY + 6;
    setDraw(PDF_COLORS.cardBorder);
    doc.setLineWidth(0.75);
    doc.roundedRect(marginLeft - 4, cardStartY - 6, maxWidth + 8, cardH, 3, 3, 'S');
    doc.setLineWidth(0.3);
    setDraw([0, 0, 0]);
    y += 8;
  };

  /** Note separator for chart export — strong visual boundary between notes */
  const addNoteSeparator = () => {
    y += 18; // 18pt padding above divider
    setDraw(PDF_COLORS.divider);
    doc.setLineWidth(1);
    doc.line(marginLeft, y, pageWidth - marginRight, y);
    doc.setLineWidth(0.3);
    setDraw([0, 0, 0]);
    y += 18; // 18pt padding below divider
  };

  /** Practice header + client footer on every page */
  const addHeaderFooter = () => {
    const totalPages = doc.getNumberOfPages();
    const logoData = getLogoBase64();
    const genDate = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);

      // ── Header Band ──
      // Subtle background
      setFill(PDF_COLORS.cardBg);
      doc.rect(0, 0, pageWidth, 62, 'F');

      if (practice) {
        let hy = 22;
        let textStartX = marginLeft;

        // Logo
        if (logoData) {
          try {
            const logoFormat = logoData.includes('image/png') ? 'PNG' : 'JPEG';
            doc.addImage(logoData, logoFormat, marginLeft, 10, 36, 36);
            textStartX = marginLeft + 44;
          } catch {}
        }

        // Practice name
        if (practice.name) {
          doc.setFontSize(PDF_FONTS.sectionHeader);
          doc.setFont('helvetica', 'bold');
          setColor(PDF_COLORS.heading);
          doc.text(practice.name, textStartX, hy);
          hy += 12;
        }
        // Provider line
        doc.setFontSize(PDF_FONTS.fieldLabel);
        doc.setFont('helvetica', 'normal');
        setColor(PDF_COLORS.label);
        const sigName = getSetting('signature_name');
        const sigCreds = getSetting('signature_credentials');
        const providerParts: string[] = [];
        if (sigName) providerParts.push(sigCreds ? `${sigName}, ${sigCreds}` : sigName);
        if (practice.npi) providerParts.push(`NPI: ${practice.npi}`);
        if (providerParts.length > 0) {
          doc.text(providerParts.join('  |  '), textStartX, hy);
          hy += 11;
        }
        // Address line
        const addrParts: string[] = [];
        if (practice.address) addrParts.push(practice.address);
        const cityStateZip = [practice.city, practice.state, practice.zip].filter(Boolean).join(', ');
        if (cityStateZip) addrParts.push(cityStateZip);
        if (practice.phone) addrParts.push(practice.phone);
        if (addrParts.length > 0) {
          doc.text(addrParts.join('  |  '), textStartX, hy);
        }

        // Generated date right-aligned on first text line
        doc.setFontSize(PDF_FONTS.metadata);
        doc.setFont('helvetica', 'normal');
        setColor(PDF_COLORS.light);
        doc.text(`Generated: ${genDate}`, pageWidth - marginRight, 22, { align: 'right' });
      }

      // Accent rule at bottom of header band
      doc.setLineWidth(1.5);
      setDraw(PDF_COLORS.accent);
      doc.line(marginLeft, 60, pageWidth - marginRight, 60);
      doc.setLineWidth(0.3);

      // ── Three-column Footer ──
      // Hairline rule
      doc.setLineWidth(0.5);
      setDraw(PDF_COLORS.divider);
      doc.line(marginLeft, pageHeight - 32, pageWidth - marginRight, pageHeight - 32);
      doc.setLineWidth(0.3);

      // Left: page number
      doc.setFontSize(PDF_FONTS.footerText);
      doc.setFont('helvetica', 'normal');
      setColor(PDF_COLORS.footer);
      doc.text(`Page ${i} of ${totalPages}`, marginLeft, pageHeight - 20);

      // Center: client info
      if (client) {
        const centerParts: string[] = [];
        if (client.last_name || client.first_name) {
          centerParts.push(`${client.last_name || ''}, ${client.first_name || ''}`);
        }
        if (client.dob) centerParts.push(`DOB: ${client.dob}`);
        if (centerParts.length > 0) {
          doc.text(centerParts.join('  |  '), pageWidth / 2, pageHeight - 20, { align: 'center' });
        }
      }

      // Right: CONFIDENTIAL
      doc.setFont('helvetica', 'bold');
      setColor(PDF_COLORS.confidential);
      doc.text('CONFIDENTIAL', pageWidth - marginRight, pageHeight - 20, { align: 'right' });

      // Reset
      setColor(PDF_COLORS.body);
      setDraw([0, 0, 0]);
    }
  };

  /** Signature block — professional layout with clear spacing */
  const addSignatureBlock = (signatureTyped: string, signatureImage?: string, signedAt?: string) => {
    if (!signatureTyped && !signatureImage) return;
    checkPageBreak(100);
    y += 16; // 16pt top padding before signature

    // Subtle horizontal rule above signature (like a paper signature line)
    setDraw(PDF_COLORS.divider);
    doc.setLineWidth(0.5);
    doc.line(marginLeft, y, marginLeft + 200, y);
    doc.setLineWidth(0.3);
    setDraw([0, 0, 0]);
    y += 6;

    // Drawn signature image
    if (signatureImage) {
      try {
        const sigFormat = signatureImage.includes('image/png') ? 'PNG' : 'JPEG';
        doc.addImage(signatureImage, sigFormat, marginLeft, y, 150, 45);
        y += 50;
      } catch {}
    }

    // Typed name — bold, prominent
    if (signatureTyped) {
      doc.setFontSize(PDF_FONTS.fieldValue);
      doc.setFont('helvetica', 'bold');
      setColor(PDF_COLORS.heading);
      doc.text(signatureTyped, marginLeft, y);
      y += 14;
    }

    // Signed date on separate line, smaller & lighter
    if (signedAt) {
      doc.setFontSize(PDF_FONTS.footerText);
      doc.setFont('helvetica', 'normal');
      setColor(PDF_COLORS.light);
      doc.text(`Signed: ${new Date(signedAt).toLocaleString()}`, marginLeft, y);
      y += 10;
    }
    y += 8; // 8pt bottom padding after signature
    setColor(PDF_COLORS.body);
    doc.setFont('helvetica', 'normal');
  };

  /** Blank physician signature / date lines for MD to sign on paper */
  const addPhysicianSignatureLine = () => {
    checkPageBreak(90);
    y += 20;

    // Section label
    doc.setFontSize(PDF_FONTS.fieldLabel);
    doc.setFont('helvetica', 'bold');
    setColor(PDF_COLORS.accent);
    doc.text('Physician / Ordering Provider', marginLeft, y);
    y += 18;

    // Signature line
    setDraw(PDF_COLORS.divider);
    doc.setLineWidth(0.5);
    doc.line(marginLeft, y, marginLeft + 250, y);
    doc.line(marginLeft + 290, y, marginLeft + 400, y);
    doc.setLineWidth(0.3);
    setDraw([0, 0, 0]);
    y += 12;

    // Labels below lines
    doc.setFontSize(PDF_FONTS.footerText);
    doc.setFont('helvetica', 'normal');
    setColor(PDF_COLORS.label);
    doc.text('Physician Signature', marginLeft, y);
    doc.text('Date', marginLeft + 290, y);
    y += 20;

    // Print name line
    setDraw(PDF_COLORS.divider);
    doc.setLineWidth(0.5);
    doc.line(marginLeft, y, marginLeft + 250, y);
    doc.setLineWidth(0.3);
    setDraw([0, 0, 0]);
    y += 12;

    doc.setFontSize(PDF_FONTS.footerText);
    setColor(PDF_COLORS.label);
    doc.text('Physician Name (Print)', marginLeft, y);
    y += 10;

    setColor(PDF_COLORS.body);
    doc.setFont('helvetica', 'normal');
  };

  return {
    pageWidth, pageHeight, marginLeft, marginRight, maxWidth,
    get y() { return y; },
    set y(val: number) { y = val; },
    checkPageBreak, addSectionHeader, addField, addEmphasisField, addEvalField, addWrappedText,
    addSOAPSection, addClientInfoCard, addGoalRow, addNoteHeader,
    startCard, endCard, addNoteSeparator,
    addHeaderFooter, addSignatureBlock, addPhysicianSignatureLine,
    setColor, setFill, setDraw, drawBadge, formatPdfDate: formatPdfDate,
  };
}

/** Retrieve a setting value from the database */
function getSetting(key: string): string {
  try {
    const db = getDatabase();
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as any;
    return row?.value || '';
  } catch {
    return '';
  }
}

/** Get practice logo as base64 data URL (or null) */
function getLogoBase64(): string | null {
  try {
    const dataDir = getDataPath();
    const files = fs.readdirSync(dataDir).filter(f => f.startsWith('practice_logo.'));
    if (files.length === 0) return null;
    const filePath = path.join(dataDir, files[0]);
    const ext = path.extname(files[0]).toLowerCase().replace('.', '');
    const mimeType = ext === 'png' ? 'image/png' : 'image/jpeg';
    const fileBuffer = fs.readFileSync(filePath);
    return `data:${mimeType};base64,${fileBuffer.toString('base64')}`;
  } catch {
    return null;
  }
}

/** Build a one-page HIPAA fax cover sheet */
function buildFaxCoverPage(options: {
  practice: any;
  recipientName?: string;
  recipientFax: string;
  clientName: string;
  documentLabel: string;
  totalPages: number; // including cover
  requestSignature?: boolean;
  practiceFax?: string;
  /** A short note from the sender, printed in its own box. */
  note?: string;
}): Buffer {
  const { practice, recipientName, recipientFax, clientName, documentLabel, totalPages, requestSignature, practiceFax, note } = options;
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginLeft = 54;
  const maxWidth = pageWidth - 108;
  let y = 54;

  // -- Practice header --
  const logo = getLogoBase64();
  if (logo) {
    try {
      const fmt = logo.includes('image/png') ? 'PNG' : 'JPEG';
      doc.addImage(logo, fmt, marginLeft, y, 48, 48);
    } catch {}
  }
  const headerX = logo ? marginLeft + 58 : marginLeft;
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(35, 55, 75);
  doc.text(practice?.name || 'Practice', headerX, y + 16);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 110, 120);
  const addr = [practice?.address, practice?.city, practice?.state, practice?.zip].filter(Boolean).join(', ');
  if (addr) { doc.text(addr, headerX, y + 30); }
  const contactLine = [practice?.phone ? `Phone: ${practice.phone}` : '', practice?.npi ? `NPI: ${practice.npi}` : ''].filter(Boolean).join('  |  ');
  if (contactLine) { doc.text(contactLine, headerX, y + 42); }
  y += 62;

  // Divider
  doc.setDrawColor(210, 216, 224);
  doc.setLineWidth(1);
  doc.line(marginLeft, y, marginLeft + maxWidth, y);
  y += 24;

  // -- FACSIMILE COVER SHEET title --
  doc.setFontSize(22);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(44, 82, 130);
  doc.text('FACSIMILE COVER SHEET', pageWidth / 2, y, { align: 'center' });
  y += 36;

  // -- To / From / Date / Re / Pages grid --
  const fieldLabel = (label: string, value: string, yPos: number) => {
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(35, 55, 75);
    doc.text(label, marginLeft, yPos);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 51, 51);
    doc.text(value, marginLeft + 80, yPos);
  };

  fieldLabel('To:', recipientName || recipientFax, y);
  y += 18;
  fieldLabel('Fax:', recipientFax, y);
  y += 18;
  fieldLabel('From:', [practice?.name, getSetting('signature_name')].filter(Boolean).join(' — '), y);
  y += 18;
  if (practiceFax) {
    fieldLabel('Our Fax:', practiceFax, y);
    y += 18;
  }
  fieldLabel('Date:', new Date().toLocaleString(), y);
  y += 18;
  fieldLabel('Re:', `${documentLabel} for ${clientName}`, y);
  y += 18;
  fieldLabel('Pages:', `${totalPages} (including cover)`, y);
  y += 30;

  // Divider
  doc.setDrawColor(210, 216, 224);
  doc.line(marginLeft, y, marginLeft + maxWidth, y);
  y += 20;

  // -- Note from the sender (optional) --
  // The PDF's built-in font covers Latin-1 only, so typographic quotes and dashes are made plain.
  const noteText = String(note || '')
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...')
    .replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
  if (noteText) {
    doc.setFontSize(10.5);
    doc.setFont('helvetica', 'normal');
    const noteLines: string[] = doc.splitTextToSize(noteText, maxWidth - 28);
    const boxH = 30 + noteLines.length * 14 + 8;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(44, 82, 130);
    doc.setLineWidth(1.2);
    doc.roundedRect(marginLeft, y, maxWidth, boxH, 4, 4, 'FD');
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(44, 82, 130);
    doc.text('NOTE FROM SENDER', marginLeft + 14, y + 19);
    doc.setFontSize(10.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 51, 51);
    doc.text(noteLines, marginLeft + 14, y + 36);
    y += boxH + 16;
  }

  // -- Request Signature action box (conditional) --
  if (requestSignature) {
    const boxY = y;
    doc.setFillColor(255, 248, 235);
    doc.setDrawColor(245, 158, 11);
    doc.setLineWidth(1.5);
    doc.roundedRect(marginLeft, boxY, maxWidth, 52, 4, 4, 'FD');
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(180, 90, 0);
    doc.text('ACTION REQUESTED', marginLeft + 14, boxY + 20);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 51, 51);
    const returnLine = practiceFax
      ? `Please sign and return the attached document via fax to ${practiceFax}.`
      : 'Please sign and return the attached document via fax.';
    doc.text(returnLine, marginLeft + 14, boxY + 38);
    y = boxY + 68;
  }

  // -- HIPAA Confidentiality Notice --
  doc.setFillColor(248, 249, 251);
  doc.setDrawColor(218, 225, 232);
  doc.setLineWidth(0.5);
  const noticeY = y;
  const noticeText =
    'CONFIDENTIALITY NOTICE: This facsimile transmission contains Protected Health Information (PHI) ' +
    'that is legally privileged and confidential under HIPAA regulations. This information is intended ' +
    'only for the use of the individual or entity named above. If you are not the intended recipient, ' +
    'you are hereby notified that any disclosure, copying, distribution, or action taken in reliance on ' +
    'the contents of this fax is strictly prohibited. If you have received this fax in error, please ' +
    'immediately notify the sender by telephone and destroy all copies of this document.';
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  const noticeLines = doc.splitTextToSize(noticeText, maxWidth - 20);
  const noticeH = noticeLines.length * 11 + 16;
  doc.roundedRect(marginLeft, noticeY, maxWidth, noticeH, 3, 3, 'FD');
  doc.setTextColor(100, 110, 120);
  doc.text(noticeLines, marginLeft + 10, noticeY + 14);

  // -- Footer --
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(180, 50, 50);
  doc.text('CONFIDENTIAL', pageWidth / 2, doc.internal.pageSize.getHeight() - 30, { align: 'center' });

  const pdfOutput = doc.output('arraybuffer');
  return Buffer.from(pdfOutput);
}

/** Merge a cover page PDF with a document PDF using pdf-lib */
async function mergePdfs(coverBuffer: Buffer, documentBuffer: Buffer): Promise<Buffer> {
  const mergedDoc = await PDFLibDocument.create();
  const coverDoc = await PDFLibDocument.load(coverBuffer);
  const docDoc = await PDFLibDocument.load(documentBuffer);

  const coverPages = await mergedDoc.copyPages(coverDoc, coverDoc.getPageIndices());
  for (const page of coverPages) mergedDoc.addPage(page);

  const docPages = await mergedDoc.copyPages(docDoc, docDoc.getPageIndices());
  for (const page of docPages) mergedDoc.addPage(page);

  const mergedBytes = await mergedDoc.save();
  return Buffer.from(mergedBytes);
}

/** Build a PDF for a single evaluation */
function buildSingleEvalPdf(client: any, evalItem: any): Buffer {
  const db = getDatabase();
  const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() as any;
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const h = createPdfHelpers(doc, { client, practice });

  // Understated document type line
  const evalTypeLabel = evalItem.eval_type === 'reassessment' ? 'Reassessment' : 'Initial Evaluation';
  const dateFormatted = formatPdfDate(evalItem.eval_date);
  doc.setFontSize(PDF_FONTS.documentType);
  doc.setFont('helvetica', 'normal');
  h.setColor(PDF_COLORS.label);
  doc.text(`${evalTypeLabel} \u2014 ${dateFormatted}`, h.marginLeft, h.y);
  // Signed badge
  if (evalItem.signed_at) {
    const labelW = doc.getTextWidth(`${evalTypeLabel} \u2014 ${dateFormatted}  `);
    h.drawBadge('Signed', h.marginLeft + labelW, h.y, PDF_COLORS.activeBg, PDF_COLORS.signedGreen);
  }
  h.setColor(PDF_COLORS.body);
  h.y += 16;

  // Client info card
  h.addClientInfoCard(client);

  // Eval content
  h.addSectionHeader(`Evaluation Details`);
  h.addField('Discipline', evalItem.discipline);

  const emphasisKeys = new Set(['treatment_plan', 'frequency_duration']);
  if (evalItem.content) {
    try {
      const content = JSON.parse(evalItem.content);
      if (typeof content === 'object') {
        const rehabLabel = evalItem.eval_type === 'reassessment'
          ? 'Rehabilitation Potential / Justification for Continued Services'
          : 'Rehabilitation Potential / Medical Necessity';
        const evalFieldLabels: Record<string, string> = {
          referral_source: 'Referral Source',
          medical_history: 'Medical History',
          prior_level_of_function: 'Prior Level of Function',
          current_complaints: 'Current Complaints',
          clinical_impression: 'Clinical Impression',
          rehabilitation_potential: rehabLabel,
          precautions: 'Precautions / Contraindications',
          goals: 'Goals',
          treatment_plan: 'Treatment Plan',
          frequency_duration: 'Frequency & Duration',
          // Legacy camelCase keys from older eval versions
          chiefComplaint: 'Chief Complaint',
          socialHistory: 'Social History',
          homeSetup: 'Home Setup',
          dmeNeeds: 'DME Needs',
          priorTherapy: 'Prior Therapy',
          functionalLimitations: 'Functional Limitations',
          patientGoals: 'Patient Goals',
          therapistImpression: 'Therapist Impression',
          planOfCare: 'Plan of Care',
          dischargeRecommendations: 'Discharge Recommendations',
        };
        // Convert camelCase or snake_case keys to readable labels as fallback
        const humanizeKey = (key: string): string => {
          // snake_case → Title Case
          if (key.includes('_')) return key.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
          // camelCase → Title Case
          return key.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase()).trim();
        };
        for (const [key, val] of Object.entries(content)) {
          if (key === 'goal_entries' || key === 'created_goal_ids' || key === 'objective_assessment') continue;
          if (key === 'enabled_objective_fields' || key === 'session_note' || key === 'carried_over_count') continue;
          if (!val || (typeof val === 'string' && !val.trim())) continue;
          if (Array.isArray(val)) continue; // skip arrays that aren't display-ready
          const label = evalFieldLabels[key] || humanizeKey(key);
          if (emphasisKeys.has(key)) {
            h.addEmphasisField(label, String(val));
          } else {
            h.addField(label, String(val));
          }
        }
        if (content.objective_assessment && typeof content.objective_assessment === 'object') {
          h.addSectionHeader('Objective Assessment');
          // Clinical measures inset box
          const objFields: Record<string, string> = {
            rom: 'ROM', strength_mmt: 'Strength / MMT', posture: 'Posture',
            gait_analysis: 'Gait Analysis', balance: 'Balance',
            functional_mobility: 'Functional Mobility', pain_assessment: 'Pain Assessment',
            adl_assessment: 'ADL Assessment', hand_function: 'Hand Function',
            cognition_screening: 'Cognition Screening', sensory: 'Sensory',
            visual_perceptual: 'Visual-Perceptual', home_safety: 'Home Safety',
            speech_intelligibility: 'Speech Intelligibility',
            language_comprehension: 'Language Comprehension',
            language_expression: 'Language Expression', voice: 'Voice',
            fluency: 'Fluency', swallowing_dysphagia: 'Swallowing / Dysphagia',
            cognition_communication: 'Cognition-Communication',
          };
          // Collect populated fields
          const populatedFields = Object.entries(content.objective_assessment as Record<string, string>)
            .filter(([_, v]) => v && v.trim());
          if (populatedFields.length > 0) {
            // Inset box with left accent border
            const boxStartY = h.y;
            h.setFill(PDF_COLORS.cardBg);
            // We'll draw the box after we know the height
            h.y += 4;
            for (const [oKey, oVal] of populatedFields) {
              const oLabel = objFields[oKey] || oKey;
              h.addField(oLabel, String(oVal));
            }
            const boxH = h.y - boxStartY + 4;
            // Draw inset background
            h.setFill(PDF_COLORS.cardBg);
            doc.roundedRect(h.marginLeft - 2, boxStartY - 2, h.maxWidth + 4, boxH, 2, 2, 'F');
            h.setFill(PDF_COLORS.accent);
            doc.rect(h.marginLeft - 2, boxStartY - 2, 2.5, boxH, 'F');
            // Re-render text on top of the filled rect (jsPDF draws in order)
            // Since jsPDF doesn't support z-order, we need to draw the box first, so let's reset and redraw
            h.y = boxStartY + 4;
            for (const [oKey, oVal] of populatedFields) {
              const oLabel = objFields[oKey] || oKey;
              h.addField(oLabel, String(oVal));
            }
            h.y += 4;
          }
        }
      } else {
        h.addWrappedText(evalItem.content, 10);
      }
    } catch {
      h.addWrappedText(evalItem.content, 10);
    }
  }

  h.addSignatureBlock(evalItem.signature_typed, evalItem.signature_image, evalItem.signed_at);

  // MD / Physician Signature line (blank for paper signing)
  h.addPhysicianSignatureLine();

  h.addHeaderFooter();
  const pdfOutput = doc.output('arraybuffer');
  return Buffer.from(pdfOutput);
}

/** Build a PDF for a single note (SOAP, progress report, or discharge summary) */
function buildSingleNotePdf(client: any, note: any, pdfSections: any[]): Buffer {
  const db = getDatabase();
  const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() as any;
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const h = createPdfHelpers(doc, { client, practice });

  const isProgressReport = note.note_type === 'progress_report';
  const isDischargeNote = note.note_type === 'discharge';

  // Understated document type line
  let docTypeLabel = 'Treatment Note';
  if (isProgressReport) docTypeLabel = 'Progress Report';
  else if (isDischargeNote) docTypeLabel = 'Discharge Summary';
  const dateFormatted = formatPdfDate(note.date_of_service);
  doc.setFontSize(PDF_FONTS.documentType);
  doc.setFont('helvetica', 'normal');
  h.setColor(PDF_COLORS.label);
  doc.text(`${docTypeLabel} \u2014 ${dateFormatted}`, h.marginLeft, h.y);
  h.setColor(PDF_COLORS.body);
  h.y += 16;

  // Client info card
  h.addClientInfoCard(client);

  // Note header bar (date, CPT, signed badge, time)
  h.addNoteHeader(note);

  // Note sections with SOAP color coding
  for (const sec of pdfSections) {
    const value = (note as any)[sec.field];
    if (value) {
      h.addSOAPSection(sec.label, value);
    }
  }

  // Progress Report additional sections
  if (isProgressReport) {
    const prGoals = db.prepare('SELECT * FROM progress_report_goals WHERE note_id = ? AND deleted_at IS NULL').all(note.id) as any[];
    if (prGoals.length > 0) {
      h.addSectionHeader('Goal Progress');
      for (const prGoal of prGoals) {
        h.checkPageBreak(40);
        const statusLabel = prGoal.status_at_report ? prGoal.status_at_report.charAt(0).toUpperCase() + prGoal.status_at_report.slice(1) : 'N/A';
        let stBg = PDF_COLORS.activeBg;
        let stText = PDF_COLORS.activeGreen;
        const stLower = (prGoal.status_at_report || '').toLowerCase();
        if (stLower === 'met') { stBg = PDF_COLORS.metBg; stText = PDF_COLORS.metBlue; }
        else if (stLower === 'discontinued') { stBg = PDF_COLORS.dcBg; stText = PDF_COLORS.dcGray; }
        else if (stLower === 'not met' || stLower === 'not_met') { stBg = PDF_COLORS.notMetBg; stText = PDF_COLORS.notMetText; }
        const bw = h.drawBadge(statusLabel, h.marginLeft, h.y, stBg, stText);
        doc.setFontSize(PDF_FONTS.body);
        doc.setFont('helvetica', 'normal');
        h.setColor(PDF_COLORS.body);
        if (prGoal.goal_text_snapshot) {
          const goalTextX = h.marginLeft + bw + 8;
          const goalLines = doc.splitTextToSize(prGoal.goal_text_snapshot, h.maxWidth - bw - 12);
          doc.text(goalLines[0] || '', goalTextX, h.y - 1);
          for (let li = 1; li < goalLines.length; li++) {
            h.y += 13;
            h.checkPageBreak(14);
            doc.text(goalLines[li], h.marginLeft + 10, h.y);
          }
        }
        h.y += 6;
        if (prGoal.performance_data) h.addField('  Performance', prGoal.performance_data);
        if (prGoal.clinical_notes) h.addField('  Clinical Notes', prGoal.clinical_notes);
        h.y += 4;
      }
    }

    if (note.progress_report_data) {
      try {
        const prData = JSON.parse(note.progress_report_data);
        if (prData.clinical_summary) {
          h.addSectionHeader('Clinical Summary');
          h.addWrappedText(prData.clinical_summary, 10);
        }
        if (prData.continued_treatment_justification) {
          h.addSectionHeader('Continued Treatment Justification');
          h.addWrappedText(prData.continued_treatment_justification, 10);
        }
        if (prData.plan_of_care_update) {
          h.addSectionHeader('Plan of Care Update');
          h.addWrappedText(prData.plan_of_care_update, 10);
        }
        const freqParts: string[] = [];
        if (prData.frequency_per_week) freqParts.push(`${prData.frequency_per_week}x/week`);
        if (prData.duration_weeks) freqParts.push(`for ${prData.duration_weeks} weeks`);
        if (freqParts.length > 0) h.addEmphasisField('Frequency/Duration', freqParts.join(' '));
        if (prData.report_period_start || prData.report_period_end) {
          h.addField('Report Period', [prData.report_period_start, prData.report_period_end].filter(Boolean).join(' to '));
        }
        if (prData.visits_in_period) h.addField('Visits in Period', String(prData.visits_in_period));
      } catch { /* skip invalid JSON */ }
    }
  }

  // Discharge Summary sections
  if (isDischargeNote && note.discharge_data) {
    try {
      const dcData = JSON.parse(note.discharge_data) as DischargeData;

      h.addSectionHeader('Discharge Details');
      const reasonLabel = DISCHARGE_REASON_LABELS[dcData.discharge_reason] || dcData.discharge_reason;
      h.addField('Discharge Reason', reasonLabel);
      if (dcData.discharge_reason_detail) h.addField('Details', dcData.discharge_reason_detail);

      h.addField('Start of Care', dcData.start_of_care || '');
      h.addField('Discharge Date', dcData.discharge_date || note.date_of_service);
      h.addField('Total Visits', String(dcData.total_visits));
      if (dcData.primary_dx) h.addField('Primary Diagnosis', dcData.primary_dx);

      const dcGoals = db.prepare('SELECT * FROM progress_report_goals WHERE note_id = ? AND deleted_at IS NULL').all(note.id) as any[];
      if (dcGoals.length > 0) {
        h.addSectionHeader('Final Goal Status');
        for (const goal of dcGoals) {
          h.checkPageBreak(40);
          const statusLabel = DISCHARGE_GOAL_STATUS_LABELS[goal.status_at_report as DischargeGoalStatus]
            || goal.status_at_report || 'N/A';
          const stLower = (goal.status_at_report || '').toLowerCase();
          let gBg = PDF_COLORS.activeBg; let gText = PDF_COLORS.activeGreen;
          if (stLower === 'met' || stLower === 'fully_met') { gBg = PDF_COLORS.metBg; gText = PDF_COLORS.metBlue; }
          else if (stLower === 'discontinued' || stLower === 'deferred') { gBg = PDF_COLORS.dcBg; gText = PDF_COLORS.dcGray; }
          else if (stLower === 'not_met' || stLower === 'not met') { gBg = PDF_COLORS.notMetBg; gText = PDF_COLORS.notMetText; }
          else if (stLower === 'partially_met') { gBg = PDF_COLORS.stgBg; gText = PDF_COLORS.stgText; }
          const bw = h.drawBadge(statusLabel, h.marginLeft, h.y, gBg, gText);
          doc.setFontSize(PDF_FONTS.body);
          doc.setFont('helvetica', 'normal');
          h.setColor(PDF_COLORS.body);
          if (goal.goal_text_snapshot) {
            const goalLines = doc.splitTextToSize(goal.goal_text_snapshot, h.maxWidth - bw - 12);
            doc.text(goalLines[0] || '', h.marginLeft + bw + 8, h.y - 1);
            for (let li = 1; li < goalLines.length; li++) {
              h.y += 13;
              h.checkPageBreak(14);
              doc.text(goalLines[li], h.marginLeft + 10, h.y);
            }
          }
          h.y += 6;
          if (goal.performance_data) h.addField('  Final Performance', goal.performance_data);
          if (goal.clinical_notes) h.addField('  Summary', goal.clinical_notes);
          h.y += 4;
        }
      }

      if (dcData.prior_level_of_function || dcData.current_level_of_function) {
        h.addSectionHeader('Functional Outcomes');
        if (dcData.prior_level_of_function) h.addField('Prior Level of Function', dcData.prior_level_of_function);
        if (dcData.current_level_of_function) h.addField('Current Level of Function', dcData.current_level_of_function);
      }

      const hasRecs = (dcData.recommendations && dcData.recommendations.length > 0) || dcData.additional_recommendations;
      if (hasRecs) {
        h.addSectionHeader('Discharge Recommendations');
        for (const rec of dcData.recommendations || []) {
          const recLabel = DISCHARGE_RECOMMENDATION_LABELS[rec] || rec;
          h.addField('-', recLabel);
          if (rec === 'referral' && dcData.referral_to) h.addField('  Referred to', dcData.referral_to);
          if (rec === 'return_to_therapy' && dcData.return_to_therapy_if) h.addField('  Return if', dcData.return_to_therapy_if);
          if (rec === 'equipment' && dcData.equipment_details) h.addField('  Equipment', dcData.equipment_details);
        }
        if (dcData.additional_recommendations) h.addWrappedText(dcData.additional_recommendations, 10);
      }
    } catch { /* skip invalid JSON */ }
  }

  h.addSignatureBlock(note.signature_typed, note.signature_image, note.signed_at);

  // Amendments made after signing stay with the note (this is the copy that is faxed and exported).
  const noteAmendments = db.prepare('SELECT content, reason, signed_at, signature_typed FROM note_amendments WHERE note_id = ? ORDER BY id').all(note.id) as any[];
  for (const am of noteAmendments) {
    let changed: string[];
    try { const parsed = JSON.parse(am.content || '[]'); changed = Array.isArray(parsed) ? parsed.map(String) : [String(am.content)]; }
    catch { changed = am.content ? [String(am.content)] : []; }
    h.y += 6;
    h.addEmphasisField('Amended', `${formatStamp(am.signed_at)}${am.signature_typed ? ` by ${am.signature_typed}` : ''}`);
    h.addField('Reason', am.reason || '');
    for (const line of changed) h.addWrappedText(`- ${line}`, 10);
  }

  // MD / Physician Signature line for progress reports (recertification orders)
  if (isProgressReport) {
    h.addPhysicianSignatureLine();
  }

  h.addHeaderFooter();
  const pdfOutput = doc.output('arraybuffer');
  return Buffer.from(pdfOutput);
}

// Helper: build a single-client chart PDF and return as Buffer
function buildClientChartPdf(clientId: number): Buffer {
  const db = getDatabase();
  const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted_at IS NULL').get(clientId) as any;
  if (!client) throw new Error('Client not found');

  const evals = db.prepare('SELECT * FROM evaluations WHERE client_id = ? AND deleted_at IS NULL ORDER BY eval_date DESC').all(clientId) as any[];
  const notes = db.prepare('SELECT * FROM notes WHERE client_id = ? AND deleted_at IS NULL ORDER BY date_of_service DESC').all(clientId) as any[];
  const goals = db.prepare('SELECT * FROM goals WHERE client_id = ? AND deleted_at IS NULL ORDER BY created_at DESC').all(clientId) as any[];
  const practice = db.prepare('SELECT * FROM practice WHERE id = 1').get() as any;

  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const h = createPdfHelpers(doc, { client, practice });

  // Understated discipline label instead of big "Client Chart" title
  const discLabel = DISCIPLINE_DOCUMENT_LABELS[client.discipline] || 'Clinical Medical Record';
  doc.setFontSize(PDF_FONTS.documentType);
  doc.setFont('helvetica', 'normal');
  h.setColor(PDF_COLORS.label);
  doc.text(discLabel, h.marginLeft, h.y);
  h.setColor(PDF_COLORS.body);
  h.y += 16;

  // Client info card (two-column)
  h.addClientInfoCard(client);

  // Additional client fields
  const clientAddr = [client.address, client.city, client.state, client.zip].filter(Boolean).join(', ');
  if (clientAddr) h.addField('Address', clientAddr);
  if (client.phone) h.addField('Phone', client.phone);
  if (client.email) h.addField('Email', client.email);
  h.y += 4;

  // Insurance
  if (client.insurance_payer || client.insurance_member_id) {
    h.addSectionHeader('Insurance');
    h.addField('Payer', client.insurance_payer);
    h.addField('Member ID', client.insurance_member_id);
    h.addField('Group #', client.insurance_group_number);
  }

  // Goals with badge rendering
  if (goals.length > 0) {
    h.addSectionHeader(`Goals (${goals.length})`);
    for (const goal of goals) {
      h.addGoalRow(goal);
    }
  }

  // Evaluations in card containers
  if (evals.length > 0) {
    h.addSectionHeader(`Evaluations / Plan of Care (${evals.length})`);
    const baseEvalFieldLabels: Record<string, string> = {
      referral_source: 'Referral Source', medical_history: 'Medical History',
      prior_level_of_function: 'Prior Level of Function', current_complaints: 'Current Complaints',
      clinical_impression: 'Clinical Impression',
      precautions: 'Precautions / Contraindications', goals: 'Goals',
      treatment_plan: 'Treatment Plan', frequency_duration: 'Frequency & Duration',
      // Additional eval fields (camelCase → Title Case)
      chiefComplaint: 'Chief Complaint', history: 'History',
      observations: 'Observations', testResults: 'Test Results',
      recommendations: 'Recommendations', plan: 'Plan',
      currentComplaints: 'Current Complaints', clinicalImpression: 'Clinical Impression',
      rehabilitationPotential: 'Rehabilitation Potential', treatmentPlan: 'Treatment Plan',
      frequencyDuration: 'Frequency & Duration', medicalHistory: 'Medical History',
      priorLevelOfFunction: 'Prior Level of Function', referralSource: 'Referral Source',
    };
    const objFields: Record<string, string> = {
      rom: 'ROM', strength_mmt: 'Strength / MMT', posture: 'Posture',
      gait_analysis: 'Gait Analysis', balance: 'Balance',
      functional_mobility: 'Functional Mobility', pain_assessment: 'Pain Assessment',
      adl_assessment: 'ADL Assessment', hand_function: 'Hand Function',
      cognition_screening: 'Cognition Screening', sensory: 'Sensory',
      visual_perceptual: 'Visual-Perceptual', home_safety: 'Home Safety',
      speech_intelligibility: 'Speech Intelligibility', language_comprehension: 'Language Comprehension',
      language_expression: 'Language Expression', voice: 'Voice',
      fluency: 'Fluency', swallowing_dysphagia: 'Swallowing / Dysphagia',
      cognition_communication: 'Cognition-Communication',
    };

    for (const evalItem of evals) {
      const cardStart = h.startCard();
      // Eval header
      const evalTypeLabel = evalItem.eval_type === 'reassessment' ? 'Reassessment' : 'Initial Evaluation';
      doc.setFontSize(PDF_FONTS.subsectionHeader);
      doc.setFont('helvetica', 'bold');
      h.setColor(PDF_COLORS.heading);
      doc.text(formatPdfDate(evalItem.eval_date), h.marginLeft + 4, h.y);
      const dateW = doc.getTextWidth(formatPdfDate(evalItem.eval_date) + '  ');
      doc.setFontSize(PDF_FONTS.body);
      doc.setFont('helvetica', 'normal');
      h.setColor(PDF_COLORS.label);
      doc.text(`${evalItem.discipline} \u2014 ${evalTypeLabel}`, h.marginLeft + 4 + dateW, h.y);
      // Signed badge
      if (evalItem.signed_at) {
        const lineW = dateW + doc.getTextWidth(`${evalItem.discipline} \u2014 ${evalTypeLabel}  `);
        h.drawBadge('Signed', h.marginLeft + 4 + lineW, h.y, PDF_COLORS.activeBg, PDF_COLORS.signedGreen);
      }
      h.setColor(PDF_COLORS.body);
      h.y += 14;

      if (evalItem.content) {
        try {
          const content = JSON.parse(evalItem.content);
          if (typeof content === 'object') {
            const evalFieldLabels: Record<string, string> = {
              ...baseEvalFieldLabels,
              rehabilitation_potential: evalItem.eval_type === 'reassessment'
                ? 'Rehabilitation Potential / Justification for Continued Services'
                : 'Rehabilitation Potential / Medical Necessity',
            };
            const emphasisKeys = new Set(['treatment_plan', 'frequency_duration']);
            for (const [key, val] of Object.entries(content)) {
              if (key === 'goal_entries' || key === 'created_goal_ids' || key === 'objective_assessment') continue;
              if (!val || (typeof val === 'string' && !val.trim())) continue;
              // Lists and nested parts (amendments, date corrections, the first-session note) are not
              // one line of text; amendments print under the signature below.
              if (typeof val === 'object') continue;
              const label = evalFieldLabels[key] || objFields[key] ||
                key.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase()).replace(/_/g, ' ').trim();
              if (emphasisKeys.has(key)) {
                h.addEvalField(label, String(val), PDF_COLORS.accent);
              } else {
                h.addEvalField(label, String(val));
              }
            }
            if (content.objective_assessment && typeof content.objective_assessment === 'object') {
              const populated = Object.entries(content.objective_assessment as Record<string, string>)
                .filter(([_, v]) => v && v.trim());
              if (populated.length > 0) {
                h.y += 6;
                doc.setFontSize(PDF_FONTS.fieldLabel);
                doc.setFont('helvetica', 'bold');
                h.setColor(PDF_COLORS.accent);
                h.checkPageBreak(14);
                doc.text('Objective Assessment:', h.marginLeft, h.y);
                h.y += 13;
                h.setColor(PDF_COLORS.body);
                for (const [oKey, oVal] of populated) {
                  const oLabel = objFields[oKey] ||
                    oKey.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase()).replace(/_/g, ' ').trim();
                  h.addEvalField(oLabel, String(oVal));
                }
              }
            }
          } else {
            h.addWrappedText(evalItem.content, 10);
          }
        } catch {
          h.addWrappedText(evalItem.content, 10);
        }
      }
      if (evalItem.signature_typed) {
        h.addSignatureBlock(evalItem.signature_typed, evalItem.signature_image, evalItem.signed_at);
      }
      // Amendments made after signing stay with the document.
      let evalAmendments: any[] = [];
      try { evalAmendments = JSON.parse(evalItem.content || '{}')?.amendments || []; } catch { evalAmendments = []; }
      for (const am of Array.isArray(evalAmendments) ? evalAmendments : []) {
        h.y += 6;
        h.addEmphasisField('Amended', `${formatStamp(am.amended_at)}${am.signature_typed ? ` by ${am.signature_typed}` : ''}`);
        h.addField('Reason', am.reason || '');
        for (const line of Array.isArray(am.changes) ? am.changes : []) h.addWrappedText(`- ${line}`, 10);
      }
      h.endCard(cardStart);
    }
  }

  // Notes in card containers
  if (notes.length > 0) {
    const noteFormatVal = (db.prepare("SELECT value FROM settings WHERE key = 'note_format'").get() as any)?.value || 'SOAP';
    const pdfSections = NOTE_FORMAT_SECTIONS[noteFormatVal as NoteFormat].filter((s: any) => s.label !== '(unused)');
    h.addSectionHeader(`${noteFormatVal} Notes (${notes.length})`);

    for (let ni = 0; ni < notes.length; ni++) {
      const note = notes[ni];
      const cardStart = h.startCard();

      // Note header bar
      h.addNoteHeader(note);

      // SOAP sections with color coding
      for (const sec of pdfSections) {
        const value = (note as any)[sec.field];
        if (value) {
          h.addSOAPSection(sec.label, value);
        }
      }

      // Progress Report sections
      if (note.note_type === 'progress_report') {
        const prGoals = db.prepare('SELECT * FROM progress_report_goals WHERE note_id = ? AND deleted_at IS NULL').all(note.id) as any[];
        if (prGoals.length > 0) {
          doc.setFontSize(PDF_FONTS.fieldLabel);
          doc.setFont('helvetica', 'bold');
          h.setColor(PDF_COLORS.accent);
          h.checkPageBreak(14);
          doc.text('Goal Progress:', h.marginLeft, h.y);
          h.y += 13;
          h.setColor(PDF_COLORS.body);
          for (const prGoal of prGoals) {
            h.checkPageBreak(30);
            const stLabel = prGoal.status_at_report ? prGoal.status_at_report.charAt(0).toUpperCase() + prGoal.status_at_report.slice(1) : 'N/A';
            const stLower = (prGoal.status_at_report || '').toLowerCase();
            let gBg = PDF_COLORS.activeBg; let gText = PDF_COLORS.activeGreen;
            if (stLower === 'met') { gBg = PDF_COLORS.metBg; gText = PDF_COLORS.metBlue; }
            else if (stLower === 'discontinued') { gBg = PDF_COLORS.dcBg; gText = PDF_COLORS.dcGray; }
            const bw = h.drawBadge(stLabel, h.marginLeft, h.y, gBg, gText);
            doc.setFontSize(PDF_FONTS.body);
            doc.setFont('helvetica', 'normal');
            h.setColor(PDF_COLORS.body);
            if (prGoal.goal_text_snapshot) {
              const gl = doc.splitTextToSize(prGoal.goal_text_snapshot, h.maxWidth - bw - 12);
              doc.text(gl[0] || '', h.marginLeft + bw + 8, h.y - 1);
              for (let li = 1; li < gl.length; li++) { h.y += 13; h.checkPageBreak(14); doc.text(gl[li], h.marginLeft + 10, h.y); }
            }
            h.y += 6;
            if (prGoal.performance_data) h.addField('  Performance', prGoal.performance_data);
            if (prGoal.clinical_notes) h.addField('  Clinical Notes', prGoal.clinical_notes);
            h.y += 4;
          }
        }
        if (note.progress_report_data) {
          try {
            const prData = JSON.parse(note.progress_report_data);
            if (prData.clinical_summary) { h.addField('Clinical Summary', prData.clinical_summary); }
            if (prData.continued_treatment_justification) { h.addField('Continued Treatment Justification', prData.continued_treatment_justification); }
            if (prData.plan_of_care_update) { h.addField('Plan of Care Update', prData.plan_of_care_update); }
            const fp: string[] = [];
            if (prData.frequency_per_week) fp.push(`${prData.frequency_per_week}x/week`);
            if (prData.duration_weeks) fp.push(`for ${prData.duration_weeks} weeks`);
            if (fp.length > 0) h.addEmphasisField('Frequency/Duration', fp.join(' '));
          } catch {}
        }
      }

      // Discharge sections
      if (note.note_type === 'discharge' && note.discharge_data) {
        try {
          const dcData = JSON.parse(note.discharge_data) as DischargeData;
          const reasonLabel = DISCHARGE_REASON_LABELS[dcData.discharge_reason] || dcData.discharge_reason;
          h.addField('Discharge Reason', reasonLabel);
          if (dcData.discharge_reason_detail) h.addField('Details', dcData.discharge_reason_detail);
          if (dcData.start_of_care) h.addField('Start of Care', dcData.start_of_care);
          h.addField('Discharge Date', dcData.discharge_date || note.date_of_service);
          h.addField('Total Visits', String(dcData.total_visits));
          if (dcData.primary_dx) h.addField('Primary Diagnosis', dcData.primary_dx);

          const dcGoals = db.prepare('SELECT * FROM progress_report_goals WHERE note_id = ? AND deleted_at IS NULL').all(note.id) as any[];
          if (dcGoals.length > 0) {
            doc.setFontSize(PDF_FONTS.fieldLabel);
            doc.setFont('helvetica', 'bold');
            h.setColor(PDF_COLORS.accent);
            h.checkPageBreak(14);
            doc.text('Final Goal Status:', h.marginLeft, h.y);
            h.y += 13;
            h.setColor(PDF_COLORS.body);
            for (const goal of dcGoals) {
              h.checkPageBreak(30);
              const sLabel = DISCHARGE_GOAL_STATUS_LABELS[goal.status_at_report as DischargeGoalStatus] || goal.status_at_report || 'N/A';
              const stLower = (goal.status_at_report || '').toLowerCase();
              let gBg = PDF_COLORS.activeBg; let gText = PDF_COLORS.activeGreen;
              if (stLower === 'met' || stLower === 'fully_met') { gBg = PDF_COLORS.metBg; gText = PDF_COLORS.metBlue; }
              else if (stLower === 'discontinued' || stLower === 'deferred') { gBg = PDF_COLORS.dcBg; gText = PDF_COLORS.dcGray; }
              else if (stLower === 'not_met' || stLower === 'not met') { gBg = PDF_COLORS.notMetBg; gText = PDF_COLORS.notMetText; }
              else if (stLower === 'partially_met') { gBg = PDF_COLORS.stgBg; gText = PDF_COLORS.stgText; }
              const bw = h.drawBadge(sLabel, h.marginLeft, h.y, gBg, gText);
              doc.setFontSize(PDF_FONTS.body);
              doc.setFont('helvetica', 'normal');
              h.setColor(PDF_COLORS.body);
              if (goal.goal_text_snapshot) {
                const gl = doc.splitTextToSize(goal.goal_text_snapshot, h.maxWidth - bw - 12);
                doc.text(gl[0] || '', h.marginLeft + bw + 8, h.y - 1);
                for (let li = 1; li < gl.length; li++) { h.y += 13; h.checkPageBreak(14); doc.text(gl[li], h.marginLeft + 10, h.y); }
              }
              h.y += 6;
              if (goal.performance_data) h.addField('  Final Performance', goal.performance_data);
              if (goal.clinical_notes) h.addField('  Summary', goal.clinical_notes);
              h.y += 4;
            }
          }

          if (dcData.prior_level_of_function || dcData.current_level_of_function) {
            doc.setFontSize(PDF_FONTS.fieldLabel);
            doc.setFont('helvetica', 'bold');
            h.setColor(PDF_COLORS.accent);
            h.checkPageBreak(14);
            doc.text('Functional Outcomes:', h.marginLeft, h.y);
            h.y += 13;
            h.setColor(PDF_COLORS.body);
            if (dcData.prior_level_of_function) h.addField('Prior Level of Function', dcData.prior_level_of_function);
            if (dcData.current_level_of_function) h.addField('Current Level of Function', dcData.current_level_of_function);
          }

          const hasRecs = (dcData.recommendations && dcData.recommendations.length > 0) || dcData.additional_recommendations;
          if (hasRecs) {
            doc.setFontSize(PDF_FONTS.fieldLabel);
            doc.setFont('helvetica', 'bold');
            h.setColor(PDF_COLORS.accent);
            h.checkPageBreak(14);
            doc.text('Discharge Recommendations:', h.marginLeft, h.y);
            h.y += 13;
            h.setColor(PDF_COLORS.body);
            for (const rec of dcData.recommendations || []) {
              const recLabel = DISCHARGE_RECOMMENDATION_LABELS[rec] || rec;
              h.addField('-', recLabel);
            }
            if (dcData.additional_recommendations) h.addWrappedText(dcData.additional_recommendations, 10);
          }
        } catch {}
      }

      if (note.signature_typed) {
        h.addSignatureBlock(note.signature_typed, note.signature_image, note.signed_at);
      }
      // Amendments made after signing stay with the note.
      const noteAmendments = db.prepare('SELECT content, reason, signed_at, signature_typed FROM note_amendments WHERE note_id = ? ORDER BY id').all(note.id) as any[];
      for (const am of noteAmendments) {
        let changed: string[];
        try { const parsed = JSON.parse(am.content || '[]'); changed = Array.isArray(parsed) ? parsed.map(String) : [String(am.content)]; }
        catch { changed = am.content ? [String(am.content)] : []; }
        h.y += 6;
        h.addEmphasisField('Amended', `${formatStamp(am.signed_at)}${am.signature_typed ? ` by ${am.signature_typed}` : ''}`);
        h.addField('Reason', am.reason || '');
        for (const line of changed) h.addWrappedText(`- ${line}`, 10);
      }
      h.endCard(cardStart);

      // Note separator between notes
      if (ni < notes.length - 1) {
        h.addNoteSeparator();
      }
    }
  }

  h.addHeaderFooter();
  const pdfOutput = doc.output('arraybuffer');
  return Buffer.from(pdfOutput);
}

// Helper: recursively copy a directory
function copyDirSync(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}
