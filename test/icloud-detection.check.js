/**
 * Checks the iCloud detection used on a Mac, with a made-up Mac: no real folders are read.
 *
 * Covers: iCloud Drive by name, a shortcut that leads into iCloud Drive, the Desktop and Documents
 * folders when iCloud is set to upload them (each of the three signs on its own), a file that
 * hasn't been saved yet, folders that must NOT be flagged, and Windows behaving as before.
 *
 * Run from the repo root:   node test/icloud-detection.check.js
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  });
  module._compile(out.outputText, filename);
};

const { detectCloudStorage, detectCloudStorageOnDisk } = require(path.join(__dirname, '../src/main/cloudDetection.ts'));

const HOME = '/Users/tester';
let failed = 0;
function check(name, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  (got ${got}, wanted ${want})`}`);
}

/** A made-up Mac. `links` maps a path to where it really leads; `exists` lists real folders. */
function mac({ links = {}, exists = [], xattrs = {}, finder = {} } = {}) {
  const real = new Set([HOME, `${HOME}/Documents`, `${HOME}/Desktop`, `${HOME}/Downloads`, `${HOME}/Library/Application Support/PocketChart`, ...exists]);
  return {
    platform: 'darwin',
    homeDir: HOME,
    realpath: (p) => (links[p] ? links[p] : real.has(p) ? p : null),
    xattrNames: (p) => xattrs[p] || [],
    finderFlag: (key) => finder[key] === true,
  };
}
const provider = (p, probes) => detectCloudStorageOnDisk(p, probes).provider;

// Plain Mac, iCloud Desktop & Documents OFF
const plain = mac();
check('default data folder is not flagged', provider(`${HOME}/Library/Application Support/PocketChart`, plain), null);
check('Documents is not flagged when sync is off', provider(`${HOME}/Documents`, plain), null);
check('Downloads is not flagged', provider(`${HOME}/Downloads`, plain), null);
check('iCloud Drive folder is flagged by name', provider(`${HOME}/Library/Mobile Documents/com~apple~CloudDocs/Backups`, plain), 'icloud');
check('Dropbox in CloudStorage is flagged', provider(`${HOME}/Library/CloudStorage/Dropbox/Backups`, plain), 'dropbox');
check('Google Drive in CloudStorage is flagged', provider(`${HOME}/Library/CloudStorage/GoogleDrive-someone/My Drive`, plain), 'google_drive');
check('OneDrive in CloudStorage is flagged', provider(`${HOME}/Library/CloudStorage/OneDrive-Personal`, plain), 'onedrive');

// A shortcut on the Desktop-less path that really leads into iCloud Drive
const linked = mac({ links: { [`${HOME}/Work`]: `${HOME}/Library/Mobile Documents/com~apple~CloudDocs/Work` } });
check('a shortcut into iCloud Drive is flagged', provider(`${HOME}/Work`, linked), 'icloud');
check('a file not yet saved inside that shortcut is flagged', provider(`${HOME}/Work/new-backup.pcbackup`, linked), 'icloud');

// Desktop & Documents ON — sign 1: iCloud Drive lists the folder as its own
const sign1 = mac({ links: {
  [`${HOME}/Library/Mobile Documents/com~apple~CloudDocs/Documents`]: `${HOME}/Documents`,
  [`${HOME}/Library/Mobile Documents/com~apple~CloudDocs/Desktop`]: `${HOME}/Desktop`,
} });
check('Documents flagged (iCloud Drive lists it)', provider(`${HOME}/Documents`, sign1), 'icloud');
check('a subfolder of Documents is flagged', provider(`${HOME}/Documents/PocketChart Backups`, sign1), 'icloud');
check('a new file on the Desktop is flagged', provider(`${HOME}/Desktop/note.pdf`, sign1), 'icloud');
check('Downloads still not flagged', provider(`${HOME}/Downloads/note.pdf`, sign1), null);
check('default data folder still not flagged', provider(`${HOME}/Library/Application Support/PocketChart`, sign1), null);
check('a folder that only starts with "Documents" is not flagged', provider(`${HOME}/DocumentsOld/x.pdf`, mac({ ...{}, exists: [`${HOME}/DocumentsOld`], links: sign1Links() })), null);
function sign1Links() {
  return { [`${HOME}/Library/Mobile Documents/com~apple~CloudDocs/Documents`]: `${HOME}/Documents` };
}

// Sign 2: the folder carries an iCloud tag
const sign2 = mac({ xattrs: { [`${HOME}/Documents`]: ['com.apple.icloud.desktop', 'com.apple.quarantine'] } });
check('Documents flagged (tagged by macOS)', provider(`${HOME}/Documents/x.pdf`, sign2), 'icloud');
check('Desktop not flagged when only Documents is tagged', provider(`${HOME}/Desktop/x.pdf`, sign2), null);

// Sign 3: Finder's setting
const sign3 = mac({ finder: { FXICloudDriveDesktop: true } });
check('Desktop flagged (Finder setting)', provider(`${HOME}/Desktop`, sign3), 'icloud');
check('Documents not flagged when only Desktop is set', provider(`${HOME}/Documents`, sign3), null);

// Capital letters don't matter on a Mac disk
check('different capital letters are still flagged', provider(`${HOME}/documents/X.pdf`, sign1), 'icloud');

// A check that breaks must not block saving
const broken = { platform: 'darwin', homeDir: HOME, realpath: () => { throw new Error('boom'); }, xattrNames: () => [], finderFlag: () => false };
check('a failing check answers "not cloud" instead of crashing', provider(`${HOME}/Documents/x.pdf`, broken), null);

// Windows: identical to the name-only check
const win = { platform: 'win32', homeDir: 'C:\\Users\\tester', realpath: () => { throw new Error('must not be called on Windows'); }, xattrNames: () => { throw new Error('no'); }, finderFlag: () => { throw new Error('no'); } };
for (const p of ['C:\\Users\\tester\\Documents\\Backups', 'C:\\Users\\tester\\OneDrive\\Backups', 'C:\\Users\\tester\\iCloudDrive\\x', 'C:\\Users\\tester\\Dropbox', 'G:\\My Drive\\x']) {
  check(`Windows unchanged: ${p}`, JSON.stringify(detectCloudStorageOnDisk(p, win)), JSON.stringify(detectCloudStorage(p)));
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nAll iCloud detection checks passed');
