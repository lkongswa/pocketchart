// Turns build/icon-mac.svg into build/icon-mac.png (1024x1024), the picture the Mac build makes its
// Dock icon from. Only needed again if the artwork changes.
//
// Run from the repo root:   npx electron build/render-mac-icon.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024, height: 1024, show: false, frame: false, transparent: true,
    useContentSize: true, enableLargerThanScreen: true,
    webPreferences: { offscreen: true },
  });
  const svg = fs.readFileSync(path.join(__dirname, 'icon-mac.svg'), 'utf8');
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden">${svg}</body></html>`;
  win.setContentSize(1024, 1024);
  let last = null;
  win.webContents.on('paint', (_event, _dirty, image) => { last = image; });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  win.webContents.invalidate();
  await new Promise((r) => setTimeout(r, 1500));
  if (!last) { console.error('nothing was drawn'); app.exit(1); return; }
  fs.writeFileSync(path.join(__dirname, 'icon-mac.png'), last.resize({ width: 1024, height: 1024 }).toPNG());
  console.log('wrote build/icon-mac.png from', last.getSize());
  app.exit(0);
});
setTimeout(() => { console.error('timed out'); app.exit(2); }, 20000);
