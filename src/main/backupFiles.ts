/**
 * The files a backup carries besides the database: documents uploaded to charts, agencies and My
 * Vault, and the practice logo. They sit in the data folder next to pocketchart.db, under the same
 * relative paths they have inside the .pcbackup.
 *
 * Putting them back never overwrites or deletes anything: stored names are unique (a UUID each),
 * so a file that is already there is the same file.
 */
import fs from 'fs';
import path from 'path';

export const FILE_FOLDERS = ['documents', 'entity_documents', 'vault_documents'];
const isLogo = (name: string) => /^practice_logo\.(png|jpe?g)$/i.test(name);

/** The kinds of file the upload buttons accept; nothing else is put back from a backup or opened. */
export const DOCUMENT_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'doc', 'docx', 'txt'];
export function isDocumentFile(name: string): boolean {
  return DOCUMENT_EXTENSIONS.includes(path.extname(String(name || '')).slice(1).toLowerCase());
}

/** Relative paths, with forward slashes, of the files a backup of `dataDir` should hold. */
export function listBackupFiles(dataDir: string): string[] {
  const out: string[] = [];
  const walk = (abs: string, rel: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const relPath = `${rel}/${e.name}`;
      // Links are skipped: a backup holds only what is really in the data folder.
      if (e.isDirectory()) walk(path.join(abs, e.name), relPath);
      else if (e.isFile()) out.push(relPath);
    }
  };
  for (const folder of FILE_FOLDERS) walk(path.join(dataDir, folder), folder);
  try {
    for (const e of fs.readdirSync(dataDir, { withFileTypes: true })) if (e.isFile() && isLogo(e.name)) out.push(e.name);
  } catch { /* no data folder yet */ }
  return out.sort();
}

/**
 * Where a backup entry belongs under `target`, or null when it isn't one of these files or its
 * name would land outside `target` (a damaged or hostile backup).
 */
export function fileTarget(entryName: string, target: string): string | null {
  const name = entryName.replace(/\\/g, '/');
  const parts = name.split('/');
  if (name.endsWith('/') || /^[a-zA-Z]:/.test(name) || parts.some((p) => p === '' || p === '.' || p === '..')) return null;
  // Only documents of the kinds the app accepts: a hostile backup can't slip in a program to "open".
  const ours = parts.length === 1 ? isLogo(name) : FILE_FOLDERS.includes(parts[0]) && isDocumentFile(name);
  if (!ours) return null;
  const root = path.resolve(target);
  const dest = path.resolve(root, ...parts);
  const rel = path.relative(root, dest);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? dest : null;
}

/**
 * Copies the files in `fromDir` (as laid out in a backup) into `dataDir`. Only files that aren't
 * there yet are added. The logo comes back only when there is no logo now.
 */
export function putBackFiles(fromDir: string, dataDir: string): { added: number; kept: number; failed: number } {
  let added = 0;
  let kept = 0;
  let failed = 0;
  const hasLogo = listBackupFiles(dataDir).some((f) => !f.includes('/'));
  for (const rel of listBackupFiles(fromDir)) {
    const dest = fileTarget(rel, dataDir);
    if (!dest) continue;
    if (!rel.includes('/') && hasLogo) { kept++; continue; }
    if (fs.existsSync(dest)) { kept++; continue; }
    // One file that can't be written must not keep the rest from coming back.
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(fromDir, ...rel.split('/')), dest, fs.constants.COPYFILE_EXCL);
      added++;
    } catch (err: any) {
      failed++;
      console.error('[Restore] A document could not be put back:', err?.code || err?.message);
    }
  }
  return { added, kept, failed };
}

/**
 * Where an agency or My Vault document is on this computer. Its record also holds the full path from
 * the day it was added (file_path), which is wrong after a restore onto a computer with another
 * Windows user name, so the data folder comes first. The old path is used only when the file is
 * still there under the same name, in a folder of the same kind.
 */
export function storedFilePath(dataDir: string, folder: 'entity_documents' | 'vault_documents', row: { filename?: string | null; file_path?: string | null }): string {
  const name = path.basename(String(row.filename || row.file_path || ''));
  const here = path.join(dataDir, folder, name);
  if (fs.existsSync(here)) return here;
  const old = String(row.file_path || '');
  const sameFile = path.basename(old) === name && path.basename(path.dirname(old)) === folder;
  return sameFile && fs.existsSync(old) ? old : here;
}

/** Adds the data folder's documents and logo to a backup being written (an archiver zip). */
export function addBackupFiles(archive: { file: (source: string, data: { name: string }) => unknown }, dataDir: string): number {
  const files = listBackupFiles(dataDir);
  for (const rel of files) archive.file(path.join(dataDir, ...rel.split('/')), { name: rel });
  return files.length;
}

/**
 * Writes a backup's documents and logo (an adm-zip archive) into `target`. Returns `target`, or
 * null when the backup has none (made before backups carried them).
 */
export function extractBackupFiles(zip: { getEntries: () => Array<{ entryName: string; isDirectory: boolean; getData: () => Buffer }> }, target: string): string | null {
  let any = false;
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const dest = fileTarget(entry.entryName, target);
    if (!dest) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, entry.getData());
    any = true;
  }
  return any ? target : null;
}
