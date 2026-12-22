/**
 * Opens PocketChart like a person would, on whatever computer this runs on, and checks that it
 * works. Used by .github/workflows/build-mac.yml on GitHub's Mac and Windows machines.
 *
 * MADE-UP PATIENTS ONLY. Every run starts from a brand-new empty folder (never the real data
 * folder) and fills it with the app's own demo patients.
 *
 *   node test/mac-smoke/run.mjs tour      first run, every main screen, PDFs, saved secrets,
 *                                         documents, close and reopen, lock; then writes a backup
 *   node test/mac-smoke/run.mjs restore   brand-new copy, restores a backup made on another
 *                                         computer, and checks the patients and files came back
 *
 * Settings (environment variables):
 *   APP_EXE     the built app to run. Left out: runs the code in this folder with Electron.
 *   OUT_DIR     where screenshots and the report go (default: smoke-out)
 *   BACKUP_OUT  tour: where to write the backup file
 *   BACKUP_IN   restore: the backup file to restore
 *   PW_DIR      folder where playwright-core was installed (kept out of the app's own packages)
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2] || 'tour';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const requireFrom = createRequire(path.join(process.env.PW_DIR || repoRoot, 'package.json'));
const { _electron: electron } = requireFrom('playwright-core');

const outDir = path.resolve(process.env.OUT_DIR || 'smoke-out');
fs.mkdirSync(outDir, { recursive: true });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pocketchart-smoke-'));
const isMac = process.platform === 'darwin';

const report = { mode, platform: process.platform, arch: process.arch, checks: [], problems: [], consoleErrors: [] };
let shot = 0;

function pass(name, detail = '') { report.checks.push({ name, ok: true, detail }); console.log(`ok   ${name}${detail ? ` — ${detail}` : ''}`); }
function fail(name, detail = '') { report.checks.push({ name, ok: false, detail }); report.problems.push(`${name}: ${detail}`); console.log(`FAIL ${name} — ${detail}`); }
function check(name, ok, detail = '') { (ok ? pass : fail)(name, detail); return ok; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function screenshot(page, name) {
  shot += 1;
  const file = path.join(outDir, `${String(shot).padStart(2, '0')}-${name}.png`);
  try { await page.screenshot({ path: file }); } catch (err) { console.log(`(no screenshot ${name}: ${err.message})`); }
}

/** A picture of the whole screen, menu bar and Dock included. Mac only; skipped quietly if not allowed. */
function screenShotWholeScreen(name) {
  if (!isMac) return;
  shot += 1;
  const file = path.join(outDir, `${String(shot).padStart(2, '0')}-${name}.png`);
  try { execFileSync('/usr/sbin/screencapture', ['-x', file], { timeout: 15000 }); } catch (err) { console.log(`(no whole-screen picture: ${err.message})`); }
}

async function launch() {
  const args = [`--user-data-dir=${userData}`];
  const options = { args, timeout: 120000, env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' } };
  if (process.env.APP_EXE) {
    options.executablePath = process.env.APP_EXE;
  } else {
    options.executablePath = createRequire(path.join(repoRoot, 'package.json'))('electron');
    options.args = [repoRoot, ...args];
  }
  const app = await electron.launch(options);
  app.process().stdout?.on('data', (d) => process.stdout.write(`[app] ${d}`));
  app.process().stderr?.on('data', (d) => process.stdout.write(`[app] ${d}`));
  return app;
}

/** The main window (not the little splash picture). */
async function mainPage(app) {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    for (const page of app.windows()) {
      if (page.url().includes('index.html')) {
        watch(page);
        await page.waitForLoadState('domcontentloaded');
        return page;
      }
    }
    await sleep(500);
  }
  throw new Error('The main window never opened');
}

const watched = new WeakSet();
function watch(page) {
  if (watched.has(page)) return;
  watched.add(page);
  page.on('pageerror', (err) => report.consoleErrors.push(`page error: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') report.consoleErrors.push(msg.text().slice(0, 300));
  });
}

async function go(page, route, name, waitFor) {
  await page.evaluate((r) => { window.location.hash = `#${r}`; }, route);
  await sleep(2500);
  const text = await page.evaluate(() => document.body.innerText);
  const crashed = /something went wrong/i.test(text);
  check(`screen opens: ${name}`, !crashed && text.trim().length > 40 && (!waitFor || text.includes(waitFor)),
    crashed ? 'the screen showed an error' : waitFor && !text.includes(waitFor) ? `did not show "${waitFor}"` : '');
  await screenshot(page, name);
}

/** Answer the app's file windows for it, since nobody is there to click them. */
async function answerDialogs(app, { savePath, openPath }) {
  await app.evaluate(({ dialog }, a) => {
    if (a.savePath) dialog.showSaveDialog = async () => ({ canceled: false, filePath: a.savePath });
    if (a.openPath) dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [a.openPath] });
  }, { savePath, openPath });
}

async function firstRun(app, page) {
  await page.waitForSelector('text=Terms of Use', { timeout: 60000 });
  pass('first-run screen appears');
  await screenshot(page, 'first-run-terms');
  await page.locator('input[type="checkbox"]').first().check();
  await page.getByRole('button', { name: /Continue/ }).click();
  await page.waitForSelector('text=Start Fresh', { timeout: 20000 });
  await screenshot(page, 'first-run-welcome');
  return page;
}

async function tour() {
  const app = await launch();
  let page = await mainPage(app);
  await firstRun(app, page);
  await page.getByRole('button', { name: /Skip for now/ }).click();
  await sleep(3000);

  // Made-up patients, and the Pro tier so every screen is reachable.
  const seeded = await page.evaluate(async () => {
    await window.api.dev.setTier('pro');
    return window.api.dev.seedDemoData();
  });
  check('made-up patients were added', seeded && seeded.seeded !== false, JSON.stringify(seeded).slice(0, 120));
  await page.reload();
  await sleep(4000);
  // Before setup is finished the screens ask for things that don't exist yet; that is normal on a
  // brand-new copy. Only what is logged from here on counts.
  report.consoleErrors.length = 0;

  const version = await app.evaluate(({ app: a }) => a.getVersion());
  pass('app version', version);
  const dataPath = await page.evaluate(() => window.api.storage.getDataPath());
  // realpath: on a Mac the temporary folder has two spellings (/var/... and /private/var/...).
  check('test uses its own throwaway data folder', fs.realpathSync(dataPath) === fs.realpathSync(userData), 'a temporary folder');

  await go(page, '/', 'dashboard');
  await go(page, '/clients', 'clients', 'Rivera');
  const clients = await page.evaluate(() => window.api.clients.list());
  check('patient list loads from the database', Array.isArray(clients) && clients.length >= 5, `${clients?.length} made-up patients`);
  const first = clients.find((c) => c.last_name === 'Rivera') || clients[0];
  await go(page, `/clients/${first.id}`, 'client-chart', 'Rivera');
  await go(page, '/calendar', 'calendar');
  await go(page, '/documentation', 'documentation');
  await go(page, '/billing', 'billing');
  await go(page, '/intake-forms', 'intake-forms');
  await go(page, '/entities', 'agencies');
  await go(page, '/fax', 'fax');
  await go(page, '/mileage', 'mileage');
  await go(page, '/reports', 'year-end');
  await go(page, '/vault', 'vault');
  await go(page, '/audit-trail', 'audit-trail');
  await go(page, '/help', 'help');
  await go(page, '/settings', 'settings');

  // The whole screen, so the Mac menu bar and window buttons can be seen.
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.show(); w.focus(); });
  await go(page, '/', 'dashboard-again');
  screenShotWholeScreen('whole-screen-with-menu-bar');

  // Menu bar
  const menu = await app.evaluate(({ Menu }) => {
    const m = Menu.getApplicationMenu();
    return m ? m.items.map((i) => ({ label: i.label, items: (i.submenu?.items || []).map((s) => `${s.label || s.role || '-'}${s.accelerator ? ` [${s.accelerator}]` : ''}`) })) : null;
  });
  fs.writeFileSync(path.join(outDir, 'menu.json'), JSON.stringify(menu, null, 2));
  if (isMac) {
    const labels = (menu || []).map((m) => m.label);
    check('Mac menu bar has the usual menus', ['PocketChart', 'File', 'Edit', 'View', 'Window', 'Help'].every((l) => labels.includes(l)), labels.join(', '));
    const flat = JSON.stringify(menu);
    check('Mac menu has Settings (Cmd+,), Lock (Cmd+L) and Quit', flat.includes('Settings…') && flat.includes('Cmd+L') && flat.includes('Quit PocketChart'));
    const tray = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    pass('windows open', String(tray));
  }

  // Menu → Settings actually takes you to Settings (Mac)
  if (isMac) {
    await app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu().items[0].submenu.items.find((i) => i.label === 'Settings…');
      item.click();
    });
    await sleep(1500);
    check('menu "Settings…" opens the Settings screen', (await page.evaluate(() => window.location.hash)).includes('/settings'));
  }

  // PDFs
  const note = await page.evaluate(async (clientId) => {
    const notes = await window.api.notes.listByClient?.(clientId).catch(() => null);
    return Array.isArray(notes) && notes[0] ? notes[0].id : null;
  }, first.id).catch(() => null);
  if (note) {
    const pdf = await page.evaluate(async (id) => {
      const r = await window.api.notes.generatePdf(id);
      const b64 = typeof r === 'string' ? r : r?.base64Pdf || r?.pdf || '';
      return { head: atob(b64.slice(0, 16)).slice(0, 5), size: b64.length };
    }, note);
    check('a note PDF is produced', pdf.head === '%PDF-', `${Math.round(pdf.size * 0.75 / 1024)} KB`);
  } else {
    console.log('(no note id found through notes.listByClient; PDF made from intake forms instead)');
  }
  const intake = await page.evaluate(async () => {
    const templates = await window.api.intakeForms.listTemplates?.().catch(() => null);
    const ids = Array.isArray(templates) ? templates.slice(0, 2).map((t) => t.id) : [];
    if (!ids.length) return null;
    const r = await window.api.intakeForms.generatePdf({ templateIds: ids });
    const b64 = typeof r === 'string' ? r : r?.base64Pdf || '';
    return { head: atob(b64.slice(0, 16)).slice(0, 5), size: b64.length };
  }).catch((err) => ({ error: err.message }));
  if (intake && !intake.error) check('an intake form PDF is produced', intake.head === '%PDF-', `${Math.round(intake.size * 0.75 / 1024)} KB`);
  else console.log(`(intake PDF not checked: ${intake?.error || 'no templates call'})`);

  // Saved passwords and keys (Keychain on Mac, Credential Manager on Windows)
  const secret = await page.evaluate(async () => {
    const available = await window.api.secureStorage.isAvailable();
    if (!available) return { available };
    await window.api.secureStorage.set('smoke_test_key', 'made-up-value-12345678');
    const back = await window.api.secureStorage.get('smoke_test_key');
    await window.api.secureStorage.delete('smoke_test_key');
    const gone = !(await window.api.secureStorage.exists('smoke_test_key'));
    return { available, same: back === 'made-up-value-12345678', gone };
  });
  check('saved secrets: the system vault is available', secret.available === true);
  if (secret.available) check('saved secrets: a value is saved, read back and deleted', secret.same && secret.gone);

  // A document on a chart
  const docFile = path.join(os.tmpdir(), `Made-Up Referral ${Date.now()}.txt`);
  fs.writeFileSync(docFile, 'This is a made-up document for testing. No real patient.\n');
  await answerDialogs(app, { openPath: docFile });
  const doc = await page.evaluate((clientId) => window.api.documents.upload({ clientId, category: 'other' }), first.id);
  check('a document is added to a chart', !!doc?.id, doc?.original_name || '');
  const stored = doc ? path.join(userData, 'documents', String(first.id), doc.filename) : '';
  check('the document file is stored in the data folder', !!stored && fs.existsSync(stored));

  // Backup
  if (process.env.BACKUP_OUT) {
    const backupPath = path.resolve(process.env.BACKUP_OUT);
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    await answerDialogs(app, { savePath: backupPath });
    const saved = await page.evaluate(() => window.api.backup.exportManual());
    const size = fs.existsSync(backupPath) ? fs.statSync(backupPath).size : 0;
    check('a backup file is written', !!saved && size > 10000, `${Math.round(size / 1024)} KB`);
    fs.writeFileSync(`${backupPath}.expect.json`, JSON.stringify({
      madeOn: `${process.platform}-${process.arch}`,
      version,
      clients: clients.map((c) => `${c.first_name} ${c.last_name}`).sort(),
      document: doc?.original_name || null,
    }, null, 2));
  }

  // Close the window, then bring it back
  if (isMac) {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.close()));
    await sleep(2000);
    const afterClose = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    check('Mac: closing the window keeps the app running in the Dock', afterClose === 0, `${afterClose} windows open`);
    await app.evaluate(({ app: a }) => { a.emit('activate'); });
    page = await mainPage(app);
    await sleep(5000);
    const again = await page.evaluate(() => window.api.clients.list()).catch((err) => ({ error: err.message }));
    check('Mac: clicking the Dock icon reopens the window with the records intact', Array.isArray(again) && again.length === clients.length,
      Array.isArray(again) ? `${again.length} patients` : again.error);
    await go(page, '/clients', 'reopened-window', 'Rivera');
  }

  // PIN lock
  const pin = await page.evaluate(() => window.api.security.setPin('4826'));
  await page.reload();
  await sleep(4000);
  const lockText = await page.evaluate(() => document.body.innerText);
  check('PIN lock screen appears after a PIN is set', lockText.includes('Enter your 4-digit PIN'), pin?.success === false ? 'PIN not accepted' : '');
  await screenshot(page, 'pin-lock');
  for (const digit of '4826') {
    await page.getByRole('button', { name: digit, exact: true }).click();
    await sleep(250);
  }
  await sleep(2500);
  const afterPin = await page.evaluate(() => document.body.innerText);
  check('typing the PIN unlocks the app', !afterPin.includes('Enter your 4-digit PIN') && afterPin.includes('Dashboard'));
  await screenshot(page, 'unlocked');

  await app.close().catch(() => {});
}

async function restore() {
  const backupIn = path.resolve(process.env.BACKUP_IN || '');
  if (!fs.existsSync(backupIn)) throw new Error(`No backup file at ${backupIn}`);
  const expect = JSON.parse(fs.readFileSync(`${backupIn}.expect.json`, 'utf8'));
  console.log(`Restoring a backup made on ${expect.madeOn} (v${expect.version}) on ${process.platform}-${process.arch}`);

  const app = await launch();
  const page = await mainPage(app);
  await firstRun(app, page);

  const summary = await page.evaluate((f) => window.api.restore.validateAndSummarize(f, ''), backupIn);
  check('the backup is recognised as a PocketChart backup', !summary?.error, summary?.error || '');
  const result = await page.evaluate((f) => window.api.restore.execute(f, ''), backupIn);
  check(`backup from ${expect.madeOn} restores`, result?.success === true, result?.error || '');
  await page.reload();
  await sleep(5000);
  await page.evaluate(() => window.api.dev.setTier('pro')).catch(() => {});
  report.consoleErrors.length = 0;

  const clients = await page.evaluate(() => window.api.clients.list()).catch((err) => ({ error: err.message }));
  const names = Array.isArray(clients) ? clients.map((c) => `${c.first_name} ${c.last_name}`).sort() : [];
  check('every patient in the backup is back', JSON.stringify(names) === JSON.stringify(expect.clients), `${names.length} of ${expect.clients.length}`);

  if (expect.document && Array.isArray(clients)) {
    let found = null;
    for (const c of clients) {
      const docs = await page.evaluate((id) => window.api.documents.list({ clientId: id }), c.id).catch(() => []);
      const hit = (docs || []).find((d) => d.original_name === expect.document);
      if (hit) { found = { clientId: c.id, filename: hit.filename }; break; }
    }
    check('the chart document is listed again', !!found, expect.document);
    if (found) {
      const file = path.join(userData, 'documents', String(found.clientId), found.filename);
      check('the document file itself came back', fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('made-up document'));
    }
  }
  await page.evaluate(() => { window.location.hash = '#/clients'; });
  await sleep(3000);
  await screenshot(page, `restored-from-${expect.madeOn}`);
  await app.close().catch(() => {});
}

let crashed = null;
try {
  if (mode === 'restore') await restore(); else await tour();
} catch (err) {
  crashed = err;
  fail('the run finished', err.stack || String(err));
}

// Errors the screens logged while we clicked around. Listed for a person to read; the ones that
// mean a broken build fail the run.
const serious = report.consoleErrors.filter((e) => /No handler registered|NODE_MODULE_VERSION|Cannot find module|is not a function/.test(e));
if (serious.length) fail('no broken-build errors in the app log', serious.slice(0, 5).join(' | '));
else pass('no broken-build errors in the app log', `${report.consoleErrors.length} other messages`);

fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
const lines = [
  `## PocketChart check: ${mode} on ${process.platform}-${process.arch}`,
  '',
  ...report.checks.map((c) => `- ${c.ok ? '✅' : '❌'} ${c.name}${c.detail ? ` (${String(c.detail).slice(0, 200)})` : ''}`),
  '',
];
fs.writeFileSync(path.join(outDir, 'report.md'), lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
try { fs.rmSync(userData, { recursive: true, force: true }); } catch { /* the app may still be letting go */ }

if (report.problems.length) {
  console.error(`\n${report.problems.length} problem(s)`);
  process.exit(1);
}
console.log('\nAll checks passed');
