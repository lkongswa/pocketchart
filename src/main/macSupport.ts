/**
 * Everything that only happens on a Mac: the menu bar at the top of the screen, and the iCloud
 * warnings. Nothing in this file runs on Windows: every entry point returns straight away unless
 * the app is running on macOS.
 */
import { app, dialog, Menu, BrowserWindow } from 'electron';
import type { MenuItemConstructorOptions, SaveDialogOptions, SaveDialogReturnValue } from 'electron';
import { detectCloudStorageOnDisk } from './cloudDetection';

export const isMac = process.platform === 'darwin';

// ── Menu bar ──

export interface MacMenuActions {
  isDev: boolean;
  /** Show the main window, opening it again if it was closed. */
  showMainWindow(): void;
  /** Go to a page of the app, e.g. '/settings'. */
  goTo(route: string): void;
  lock(): void;
  checkForUpdates(): void;
  /** +1 zoom in, -1 zoom out, 0 back to the standard size. */
  zoom(direction: 1 | -1 | 0): void;
}

/** Give the app a normal Mac menu bar. Does nothing on Windows, which keeps the menu it has always had. */
export function installMacAppMenu(actions: MacMenuActions): void {
  if (!isMac) return;

  app.setAboutPanelOptions({
    applicationName: 'PocketChart',
    applicationVersion: app.getVersion(),
    version: '',
    copyright: 'Local-first clinical documentation. Your records stay on this Mac.',
  });

  const template: MenuItemConstructorOptions[] = [
    {
      label: 'PocketChart',
      submenu: [
        { role: 'about', label: 'About PocketChart' },
        { label: 'Check for Updates…', click: () => actions.checkForUpdates() },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: () => actions.goTo('/settings') },
        { type: 'separator' },
        { label: 'Lock PocketChart', accelerator: 'Cmd+L', click: () => actions.lock() },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: 'Hide PocketChart' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: 'Quit PocketChart' },
      ],
    },
    {
      label: 'File',
      submenu: [
        { label: 'Open PocketChart Window', accelerator: 'Cmd+N', click: () => actions.showMainWindow() },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Zoom In', accelerator: 'Cmd+Plus', click: () => actions.zoom(1) },
        { label: 'Zoom Out', accelerator: 'Cmd+-', click: () => actions.zoom(-1) },
        { label: 'Actual Size', accelerator: 'Cmd+0', click: () => actions.zoom(0) },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(actions.isDev
          ? ([{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[])
          : []),
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'PocketChart Help', click: () => actions.goTo('/help') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ── iCloud warnings ──

const ICLOUD_WHY =
  "Anything kept here is copied to Apple's iCloud servers. Apple does not sign the agreement " +
  '(a BAA) that HIPAA requires, so patient information should not be stored in iCloud.\n\n' +
  'Choose a place that stays on this Mac, such as your Downloads folder or an external drive.';

/** True when the path is in a folder this Mac uploads to iCloud. Always false on Windows. */
export function isICloudPath(p: string): boolean {
  if (!isMac || !p) return false;
  return detectCloudStorageOnDisk(p).provider === 'icloud';
}

export type ICloudChoice = 'choose' | 'anyway' | 'cancel';

/**
 * The blocking iCloud warning. "Choose Different Location" is the main button. Going ahead anyway
 * needs the box ticked first: without it the warning simply comes back.
 */
export async function warnICloud(
  win: BrowserWindow | null | undefined,
  opts: { message: string; anywayLabel: string; acknowledgeLabel: string },
): Promise<ICloudChoice> {
  for (;;) {
    const options = {
      type: 'warning' as const,
      message: opts.message,
      detail: ICLOUD_WHY,
      buttons: ['Choose Different Location', opts.anywayLabel, 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      checkboxLabel: opts.acknowledgeLabel,
      checkboxChecked: false,
    };
    const result = win && !win.isDestroyed()
      ? await dialog.showMessageBox(win, options)
      : await dialog.showMessageBox(options);
    if (result.response === 0) return 'choose';
    if (result.response === 2) return 'cancel';
    if (result.checkboxChecked) return 'anyway';
    // "Anyway" without the tick: ask again.
  }
}

/**
 * On a Mac, every "Save as" window in the app goes through this check: a backup, an exported PDF,
 * a CSV. If the chosen spot uploads to iCloud, the warning above appears before anything is
 * written. Installed once at startup; does nothing on Windows.
 */
export function installICloudSaveGuard(): void {
  if (!isMac) return;
  const original = dialog.showSaveDialog.bind(dialog) as (...args: any[]) => Promise<SaveDialogReturnValue>;
  (dialog as any).showSaveDialog = async (...args: any[]): Promise<SaveDialogReturnValue> => {
    const win = args[0] instanceof BrowserWindow ? (args[0] as BrowserWindow) : BrowserWindow.getFocusedWindow();
    for (;;) {
      const result = await original(...args);
      if (result.canceled || !result.filePath || !isICloudPath(result.filePath)) return result;
      const choice = await warnICloud(win, {
        message: 'This folder syncs to iCloud',
        anywayLabel: 'Save Here Anyway',
        acknowledgeLabel: 'I understand this file will be copied to iCloud',
      });
      if (choice === 'anyway') return result;
      if (choice === 'cancel') return { canceled: true, filePath: '' };
      // 'choose': show the Save window again.
    }
  };
}

/**
 * Where a "Save as" window should open when the app has no better idea. Documents is the usual
 * answer, but on a Mac that uploads Documents to iCloud, Downloads is used instead (macOS never
 * syncs Downloads).
 */
export function defaultSaveFolder(): string {
  const documents = app.getPath('documents');
  if (isICloudPath(documents)) return app.getPath('downloads');
  return documents;
}

/** Ask for a folder, refusing iCloud ones unless the risk is acknowledged. Returns null when cancelled. */
export async function pickFolderWithICloudCheck(
  win: BrowserWindow | null | undefined,
  title: string,
  opts: { allowAnyway: boolean; what: string },
): Promise<string | null> {
  for (;;) {
    const dialogOptions = { title, properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> };
    const picked = win && !win.isDestroyed()
      ? await dialog.showOpenDialog(win, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);
    if (picked.canceled || !picked.filePaths?.[0]) return null;
    const folder = picked.filePaths[0];
    if (!isICloudPath(folder)) return folder;
    if (!opts.allowAnyway) {
      const options = {
        type: 'warning' as const,
        message: 'This folder syncs to iCloud',
        detail: `${ICLOUD_WHY}\n\n${opts.what} cannot be kept in an iCloud folder.`,
        buttons: ['Choose Different Location', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
      };
      const r = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
      if (r.response === 1) return null;
      continue;
    }
    const choice = await warnICloud(win, {
      message: 'This folder syncs to iCloud',
      anywayLabel: 'Use This Folder Anyway',
      acknowledgeLabel: `I understand ${opts.what.toLowerCase()} here will be copied to iCloud`,
    });
    if (choice === 'anyway') return folder;
    if (choice === 'cancel') return null;
  }
}

export type { SaveDialogOptions };
