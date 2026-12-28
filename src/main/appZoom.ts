// One app-wide zoom level, held here and re-applied to every PocketChart window.
//
// Why Chromium's own memory isn't enough: it remembers zoom per site, but a
// file:// page has no site name, so the installed app gets a separate entry per
// full address INCLUDING the "#/clients/12" route. After any in-app page change
// the new address has no entry, and the next time Windows refreshes the window
// (switching back to it, restoring, resizing) it jumps to 100%. Dev runs on
// http://localhost, which has a site name, so the jump never shows there.
//
// For the same reason, never read the level back from webContents.getZoomLevel().

import { Menu } from 'electron';
import type { BrowserWindow } from 'electron';

const MIN_LEVEL = -3;
const MAX_LEVEL = 4;
const STEP = 0.5;

export interface AppZoom {
  get(): number;
  set(level: number): number;
  /** Keep this window at the app zoom for as long as it is open. */
  attach(win: BrowserWindow): void;
  /** Electron's standard menu, with zoom items that go through this module. */
  installMenu(): void;
}

export function createAppZoom(initialLevel: number, save: (level: number) => void): AppZoom {
  let current = initialLevel;
  const windows = new Set<BrowserWindow>();

  const apply = (win: BrowserWindow) => {
    if (!win.isDestroyed()) win.webContents.setZoomLevel(current);
  };

  const set = (level: number): number => {
    current = Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, level));
    save(current);
    for (const win of windows) {
      apply(win);
      if (!win.isDestroyed()) win.webContents.send('zoom:changed', current); // top-bar control
    }
    return current;
  };

  const attach = (win: BrowserWindow) => {
    windows.add(win);
    win.on('closed', () => windows.delete(win));
    win.webContents.on('did-finish-load', () => apply(win));
    win.webContents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
      if (isMainFrame) apply(win);
    });
    // Ctrl + mouse wheel
    win.webContents.on('zoom-changed', (_event, direction) => {
      set(current + (direction === 'in' ? STEP : -STEP));
    });
  };

  // The built-in zoom menu items (Ctrl+plus / Ctrl+minus / Ctrl+0) change one
  // window without saving, so they are replaced; the rest matches the default menu.
  const installMenu = () => {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'fileMenu' },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'forceReload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { label: 'Actual Size', accelerator: 'CommandOrControl+0', click: () => { set(0); } },
          { label: 'Zoom In', accelerator: 'CommandOrControl+Plus', click: () => { set(current + STEP); } },
          { label: 'Zoom In', accelerator: 'CommandOrControl+=', visible: false, click: () => { set(current + STEP); } },
          { label: 'Zoom Out', accelerator: 'CommandOrControl+-', click: () => { set(current - STEP); } },
          { type: 'separator' },
          { role: 'togglefullscreen' },
        ],
      },
      { role: 'windowMenu' },
      { role: 'help', submenu: [] },
    ]));
  };

  return { get: () => current, set, attach, installMenu };
}
