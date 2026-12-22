/**
 * Cloud Storage Detection Utility
 *
 * Detects when a user selects a cloud-synced folder (Google Drive, Dropbox, OneDrive, iCloud)
 * as their data storage location for HIPAA BAA compliance guidance.
 */

export interface CloudDetectionResult {
  isCloudSynced: boolean;
  provider: CloudProvider | null;
  providerDisplayName: string | null;
  baaUrl: string | null;
  baaAvailable: boolean;
}

export type CloudProvider = 'google_drive' | 'dropbox' | 'onedrive' | 'icloud';

interface CloudProviderConfig {
  provider: CloudProvider;
  displayName: string;
  /** Lowercase path fragments to match against the selected path */
  pathPatterns: string[];
  /** URL to the provider's BAA / HIPAA compliance documentation */
  baaUrl: string;
  /** Whether the provider offers a BAA at all (iCloud does not) */
  baaAvailable: boolean;
}

const CLOUD_PROVIDERS: CloudProviderConfig[] = [
  {
    provider: 'google_drive',
    displayName: 'Google Drive',
    pathPatterns: [
      'google drive',
      'google/drivefs',       // Google Drive File Stream (Workspace)
      'my drive',
      'googledrivefs',
      'cloudstorage/googledrive', // macOS: ~/Library/CloudStorage/GoogleDrive-<account>
    ],
    baaUrl: 'https://workspace.google.com/terms/user_features.html',
    baaAvailable: true, // Requires Google Workspace (paid) — Admin Console > Account > Legal and compliance
  },
  {
    provider: 'dropbox',
    displayName: 'Dropbox',
    pathPatterns: [
      'dropbox',
    ],
    baaUrl: 'https://www.dropbox.com/business/trust/compliance/hipaa-compliance',
    baaAvailable: true, // Requires Dropbox Business
  },
  {
    provider: 'onedrive',
    displayName: 'Microsoft OneDrive',
    pathPatterns: [
      'onedrive',
    ],
    baaUrl: 'https://learn.microsoft.com/en-us/compliance/regulatory/offering-hipaa-hitech',
    baaAvailable: true, // Requires Microsoft 365 Business
  },
  {
    provider: 'icloud',
    displayName: 'Apple iCloud',
    pathPatterns: [
      'mobile documents',           // macOS iCloud path: ~/Library/Mobile Documents/
      'icloud',
      'iclouddrive',
    ],
    baaUrl: '', // Apple does not sign BAAs
    baaAvailable: false,
  },
];

/**
 * Checks whether a given file path falls inside a known cloud sync folder.
 * Matching is case-insensitive against known path fragments.
 */
export function detectCloudStorage(selectedPath: string): CloudDetectionResult {
  // Normalize: lowercase and convert backslashes to forward slashes
  const normalizedPath = selectedPath.toLowerCase().replace(/\\/g, '/');

  for (const config of CLOUD_PROVIDERS) {
    for (const pattern of config.pathPatterns) {
      if (normalizedPath.includes(pattern.toLowerCase())) {
        return {
          isCloudSynced: true,
          provider: config.provider,
          providerDisplayName: config.displayName,
          baaUrl: config.baaUrl || null,
          baaAvailable: config.baaAvailable,
        };
      }
    }
  }

  return {
    isCloudSynced: false,
    provider: null,
    providerDisplayName: null,
    baaUrl: null,
    baaAvailable: false,
  };
}

// ── Looking at the disk (macOS) ──
//
// A folder's name doesn't always give iCloud away. On a Mac with "Desktop & Documents Folders"
// turned on in iCloud settings, ~/Documents and ~/Desktop look like ordinary folders but everything
// in them is uploaded. A shortcut (symlink) can also point into iCloud Drive from anywhere.
// detectCloudStorageOnDisk checks those cases too. On Windows it gives the same answer as
// detectCloudStorage.

/** The questions asked of the computer. Swapped for made-up answers in test/icloud-detection.check.js. */
export interface DiskProbes {
  platform: string;
  homeDir: string;
  /** The real location of a path after following shortcuts; null when it doesn't exist. */
  realpath(p: string): string | null;
  /** Names of the extended attributes macOS keeps on a file or folder. */
  xattrNames(p: string): string[];
  /** A true/false Finder setting, e.g. FXICloudDriveDocuments. */
  finderFlag(key: string): boolean;
}

function defaultProbes(): DiskProbes {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const fs = require('fs'); const os = require('os'); const cp = require('child_process');
  const run = (file: string, args: string[]): string => {
    try {
      return String(cp.execFileSync(file, args, { timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch {
      return '';
    }
  };
  return {
    platform: process.platform,
    homeDir: os.homedir(),
    realpath: (p) => { try { return fs.realpathSync(p); } catch { return null; } },
    xattrNames: (p) => run('/usr/bin/xattr', [p]).split('\n').map((l) => l.trim()).filter(Boolean),
    finderFlag: (key) => run('/usr/bin/defaults', ['read', 'com.apple.finder', key]).trim() === '1',
  };
}

const ICLOUD_RESULT: CloudDetectionResult = {
  isCloudSynced: true,
  provider: 'icloud',
  providerDisplayName: 'Apple iCloud',
  baaUrl: null,
  baaAvailable: false,
};

function norm(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function isInside(child: string, parent: string): boolean {
  const c = norm(child); const p = norm(parent);
  return c === p || c.startsWith(p + '/');
}

/** Follow shortcuts. A file that isn't written yet is resolved through the nearest folder that exists. */
function resolveReal(p: string, probes: DiskProbes): string {
  let current = p;
  let tail = '';
  for (let i = 0; i < 64; i++) {
    const real = probes.realpath(current);
    if (real) return tail ? `${real.replace(/\/+$/, '')}/${tail}` : real;
    const cut = Math.max(current.lastIndexOf('/'), current.lastIndexOf('\\'));
    if (cut <= 0) break;
    tail = tail ? `${current.slice(cut + 1)}/${tail}` : current.slice(cut + 1);
    current = current.slice(0, cut);
  }
  return p;
}

/** True when this Mac uploads the given home folder ("Desktop" or "Documents") to iCloud. */
function homeFolderSyncsToICloud(folder: 'Desktop' | 'Documents', probes: DiskProbes): boolean {
  const local = `${probes.homeDir}/${folder}`;
  const localReal = probes.realpath(local);
  // 1. iCloud Drive lists the folder as one of its own.
  const inDrive = probes.realpath(`${probes.homeDir}/Library/Mobile Documents/com~apple~CloudDocs/${folder}`);
  if (inDrive && localReal && norm(inDrive) === norm(localReal)) return true;
  // 2. macOS tags the folder itself.
  if (probes.xattrNames(local).some((n) => n.toLowerCase().startsWith('com.apple.icloud'))) return true;
  // 3. Finder's own record of the setting.
  if (probes.finderFlag(`FXICloudDrive${folder}`)) return true;
  return false;
}

/**
 * detectCloudStorage, plus a look at the disk on a Mac: shortcuts that lead into a synced folder,
 * and the Desktop and Documents folders when iCloud is set to upload them.
 */
export function detectCloudStorageOnDisk(selectedPath: string, probes: DiskProbes = defaultProbes()): CloudDetectionResult {
  const byName = detectCloudStorage(selectedPath);
  if (byName.isCloudSynced || probes.platform !== 'darwin') return byName;
  try {
    const real = resolveReal(selectedPath, probes);
    const byRealName = detectCloudStorage(real);
    if (byRealName.isCloudSynced) return byRealName;
    for (const folder of ['Desktop', 'Documents'] as const) {
      const home = `${probes.homeDir}/${folder}`;
      const homeReal = probes.realpath(home) || home;
      if ((isInside(real, home) || isInside(real, homeReal)) && homeFolderSyncsToICloud(folder, probes)) {
        return { ...ICLOUD_RESULT };
      }
    }
  } catch {
    // A check that can't run must never stop someone saving their work.
  }
  return byName;
}
