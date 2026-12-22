/** True when the app is running on a Mac. */
export const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent);

/** How a shortcut is written for this computer: shortcut('L') is "Ctrl+L" on Windows and "⌘L" on a Mac. */
export function shortcut(key: string): string {
  return isMac ? `⌘${key}` : `Ctrl+${key}`;
}
