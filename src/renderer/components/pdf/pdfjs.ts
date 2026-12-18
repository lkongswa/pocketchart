/**
 * pdf.js set-up for the built-in PDF viewer. Everything it needs at run time (the worker, image
 * decoders, the 14 standard PDF fonts) is copied next to bundle.js by webpack.config.js
 * (CopyPdfjsAssetsPlugin), so no file is ever fetched from the internet.
 */
// The "legacy" build: same pdf.js, with polyfills for JS features newer than Electron's Chromium
// (pdf.js 6 uses Map.getOrInsertComputed, which Chromium 144 doesn't have yet).
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const assetUrl = (rel: string) => new URL(rel, document.baseURI).href;

let configured = false;
function configure() {
  if (configured) return;
  configured = true;
  pdfjs.GlobalWorkerOptions.workerSrc = assetUrl('pdfjs/pdf.worker.min.mjs');
}

/** Open PDF bytes with pdf.js. The bytes are copied (pdf.js hands its buffer to the worker). */
export function loadPdf(bytes: Uint8Array) {
  configure();
  return pdfjs.getDocument({
    data: bytes.slice(),
    wasmUrl: assetUrl('pdfjs/wasm/'),
    standardFontDataUrl: assetUrl('pdfjs/standard_fonts/'),
    // Fetched from the page (not the worker): plain fetch() can't read file:// in the packaged app,
    // pdf.js falls back to XHR there.
    useWorkerFetch: false,
    enableXfa: false,
  }).promise;
}

export { pdfjs };
export type { PDFDocumentProxy, PDFPageProxy, PageViewport } from 'pdfjs-dist/legacy/build/pdf.mjs';
