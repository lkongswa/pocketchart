/**
 * Open a PDF in PocketChart's built-in viewer from anywhere in the renderer:
 *
 *   openPdf({ ref: { kind: 'client', id: doc.id }, onSaved: reload })   // a stored document (can be edited)
 *   openPdf({ base64: result.base64Pdf, name: 'Claim.pdf' })             // a preview (view, print, save a copy)
 *
 * <PdfViewerHost/> (mounted once in App.tsx) listens and shows the viewer.
 */
import type { PdfDocRef } from '../../../shared/types';

export type PdfSource =
  | { ref: PdfDocRef; name?: string; onSaved?: (row: any) => void }
  | { base64?: string; bytes?: Uint8Array; name: string; ref?: undefined };

type Listener = (src: PdfSource) => void;
const listeners = new Set<Listener>();

export function openPdf(src: PdfSource) {
  if (listeners.size === 0) {
    // Host not mounted (should not happen): fall back to the system app for stored documents.
    if (src.ref) window.api.pdfViewer.openExternal(src.ref).catch(() => {});
    return;
  }
  listeners.forEach((l) => l(src));
}

export function onOpenPdf(l: Listener) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** True when a stored file should open in the built-in viewer (PDFs only; Word files, pictures etc. keep opening in their own app). */
export function isPdfFile(nameOrType: string | null | undefined): boolean {
  const s = String(nameOrType || '').toLowerCase();
  return s === 'pdf' || s.endsWith('.pdf');
}

/**
 * Open a stored file: PDFs in the built-in viewer, anything else (Word, pictures…) the usual way.
 */
export function openStoredFile(
  ref: PdfDocRef,
  name: string | null | undefined,
  openOtherwise: () => Promise<unknown> | unknown,
  onSaved?: (row: any) => void,
) {
  if (isPdfFile(name)) openPdf({ ref, name: name || undefined, onSaved });
  else return openOtherwise();
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}
