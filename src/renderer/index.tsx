import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/globals.css';

// Remember page crashes for "Help / Report a problem". Main scrubs the text
// before keeping it, and keeps it in memory only.
const recordPageError = (msg: unknown) => {
  try { window.api?.help?.recordPageError(String(msg ?? '')).catch(() => {}); } catch { /* ignore */ }
};
window.addEventListener('error', (e) => recordPageError(e.message));
window.addEventListener('unhandledrejection', (e) => {
  const r: any = e.reason;
  // IPC failures are already recorded by main under their channel name.
  if (typeof r?.message === 'string' && r.message.startsWith('Error invoking remote method')) return;
  recordPageError(r?.message ?? r);
});

const root = createRoot(document.getElementById('root')!);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
