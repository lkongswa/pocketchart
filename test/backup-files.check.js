/**
 * Checks that a backup carries the uploaded documents and logo, and that restoring puts them back
 * without overwriting or deleting anything. Made-up files in a temporary folder only.
 *
 * Run from the repo root:   node test/backup-files.check.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const ts = require('typescript');
const archiver = require('archiver');
const AdmZip = require('adm-zip');

require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  });
  module._compile(out.outputText, filename);
};
const { listBackupFiles, fileTarget, putBackFiles, addBackupFiles, extractBackupFiles, storedFilePath } = require(path.join(__dirname, '..', 'src', 'main', 'backupFiles.ts'));

let passed = 0;
let failed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  ok    ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected ${e}\n        got      ${a}`); }
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-backup-files-'));
const write = (dir, rel, text) => { const p = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const read = (dir, rel) => fs.readFileSync(path.join(dir, ...rel.split('/')), 'utf8');

(async () => {
  try {
    const data = path.join(root, 'data');
    write(data, 'pocketchart.db', 'db');
    write(data, 'documents/3/a1.pdf', 'referral');
    write(data, 'documents/3/b2.pdf', 'intake');
    write(data, 'documents/7/c3.png', 'scan');
    write(data, 'entity_documents/d4.pdf', 'contract');
    write(data, 'vault_documents/e5.pdf', 'license');
    write(data, 'practice_logo.png', 'logo');
    write(data, 'pocketchart_pre_restore_backup_1.db', 'old');
    write(data, 'notes.txt', 'not ours');

    console.log('\nWhat a backup takes');
    const files = listBackupFiles(data);
    check('the documents in all three folders, and the logo; not the database or anything else',
      files, ['documents/3/a1.pdf', 'documents/3/b2.pdf', 'documents/7/c3.png', 'entity_documents/d4.pdf', 'practice_logo.png', 'vault_documents/e5.pdf']);
    check('an empty data folder has nothing', listBackupFiles(path.join(root, 'nowhere')), []);

    console.log('\nWriting and reading a .pcbackup');
    const zipPath = path.join(root, 'test.pcbackup');
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(zipPath);
      const archive = archiver('zip', { zlib: { level: 1 } });
      out.on('close', resolve); archive.on('error', reject);
      archive.pipe(out);
      archive.file(path.join(data, 'pocketchart.db'), { name: 'pocketchart.db' });
      check('six files added', addBackupFiles(archive, data), 6);
      archive.finalize();
    });
    const zip = new AdmZip(zipPath);
    check('the zip holds the database and the files', zip.getEntries().map((e) => e.entryName).sort(), ['documents/3/a1.pdf', 'documents/3/b2.pdf', 'documents/7/c3.png', 'entity_documents/d4.pdf', 'pocketchart.db', 'practice_logo.png', 'vault_documents/e5.pdf']);
    const out = path.join(root, 'extracted');
    check('reading it back finds the files', extractBackupFiles(zip, out), out);
    check('with the same names and contents', listBackupFiles(out).map((f) => `${f}=${read(out, f)}`), files.map((f) => `${f}=${read(data, f)}`));
    const oldZip = new AdmZip(); oldZip.addFile('pocketchart.db', Buffer.from('db'));
    check('a backup from before has no files', extractBackupFiles(oldZip, path.join(root, 'old')), null);

    console.log('\nNames that would land somewhere else are refused');
    const t = path.join(root, 'target');
    for (const bad of ['../evil.pdf', 'documents/../../evil.pdf', 'documents/3/../../../evil.pdf', '/documents/x.pdf', 'C:/documents/x.pdf', 'documents//x.pdf', 'other/x.pdf', 'evil.exe', 'practice_logo.png/x', 'documents/'])
      check(`refused: ${bad}`, fileTarget(bad, t), null);
    check('a document goes in its folder', fileTarget('documents/3/a1.pdf', t), path.join(t, 'documents', '3', 'a1.pdf'));
    for (const bad of ['documents/3/run.exe', 'vault_documents/a.bat', 'entity_documents/x.lnk', 'documents/3/a.pdf.js', 'practice_logo.svg', 'practice_logo.exe'])
      check(`not a document kind: ${bad}`, fileTarget(bad, t), null);
    check('upper-case kinds are fine', fileTarget('vault_documents/scan.JPG', t), path.join(t, 'vault_documents', 'scan.JPG'));
    check('Windows slashes are read as folders', fileTarget('documents\\3\\a1.pdf', t), path.join(t, 'documents', '3', 'a1.pdf'));
    const hostile = new AdmZip();
    hostile.addFile('pocketchart.db', Buffer.from('db'));
    hostile.addFile('documents/1/ok.pdf', Buffer.from('ok'));
    hostile.getEntries().forEach((e) => { if (e.entryName === 'documents/1/ok.pdf') e.entryName = 'documents/1/ok.pdf'; });
    const evil = new AdmZip(hostile.toBuffer());
    evil.addFile('x', Buffer.from('evil')); evil.getEntry('x').entryName = '../../escaped.pdf';
    extractBackupFiles(evil, path.join(root, 'h', 'files'));
    check('a hostile backup writes only its safe file', [fs.existsSync(path.join(root, 'h', 'files', 'documents', '1', 'ok.pdf')), fs.existsSync(path.join(root, 'escaped.pdf')), fs.existsSync(path.join(root, 'h', 'escaped.pdf'))], [true, false, false]);

    console.log('\nPutting files back');
    const fresh = path.join(root, 'fresh');
    check('into an empty data folder: everything', putBackFiles(out, fresh), { added: 6, kept: 0, failed: 0 });
    check('the same files and contents', listBackupFiles(fresh).map((f) => `${f}=${read(fresh, f)}`), files.map((f) => `${f}=${read(data, f)}`));
    const busy = path.join(root, 'busy');
    write(busy, 'documents/3/a1.pdf', 'already here');
    write(busy, 'documents/9/new.pdf', 'uploaded after the backup');
    write(busy, 'practice_logo.jpg', 'newer logo');
    check('into a folder in use: adds what is missing', putBackFiles(out, busy), { added: 4, kept: 2, failed: 0 });
    check('nothing there is overwritten or deleted', [read(busy, 'documents/3/a1.pdf'), read(busy, 'documents/9/new.pdf'), read(busy, 'practice_logo.jpg'), fs.existsSync(path.join(busy, 'practice_logo.png'))], ['already here', 'uploaded after the backup', 'newer logo', false]);
    check('a second restore adds nothing', putBackFiles(out, busy).added, 0);
    const blocked = path.join(root, 'blocked');
    write(blocked, 'documents/3', 'a file where the folder should go');
    const partly = putBackFiles(out, blocked);
    check('files that cannot be written are counted, and the rest still come back', [partly, read(blocked, 'vault_documents/e5.pdf')], [{ added: 4, kept: 0, failed: 2 }, 'license']);

    console.log('\nFinding agency and My Vault files');
    const oldPc = path.join(root, 'old-pc');
    const lost = { filename: 'e5.pdf', file_path: path.join(oldPc, 'vault_documents', 'e5.pdf') };
    check('restored on another computer: found in this data folder', storedFilePath(fresh, 'vault_documents', lost), path.join(fresh, 'vault_documents', 'e5.pdf'));
    write(oldPc, 'vault_documents/e5.pdf', 'other copy');
    check('this data folder wins over the old path', storedFilePath(fresh, 'vault_documents', lost), path.join(fresh, 'vault_documents', 'e5.pdf'));
    const nowhere = path.join(root, 'empty');
    check('not here but still at the old path: used', storedFilePath(nowhere, 'vault_documents', lost), lost.file_path);
    write(root, 'private/e5.pdf', 'private');
    check('a path to some other folder is not followed', storedFilePath(nowhere, 'vault_documents', { filename: 'e5.pdf', file_path: path.join(root, 'private', 'e5.pdf') }), path.join(nowhere, 'vault_documents', 'e5.pdf'));
    check('a name with folders in it stays inside', storedFilePath(nowhere, 'vault_documents', { filename: '../../x.pdf', file_path: '' }), path.join(nowhere, 'vault_documents', 'x.pdf'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`\n${failed ? `${failed} failed` : 'all passed'} (${passed} ok)`);
  process.exit(failed ? 1 : 0);
})();
