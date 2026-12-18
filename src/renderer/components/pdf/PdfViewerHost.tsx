/** Mounted once (App.tsx): shows the built-in PDF viewer whenever openPdf() is called. */
import React, { useEffect, useState } from 'react';
import PdfViewer from './PdfViewer';
import { onOpenPdf, type PdfSource } from './openPdf';

export default function PdfViewerHost() {
  const [open, setOpen] = useState<{ n: number; src: PdfSource } | null>(null);
  useEffect(() => onOpenPdf((src) => setOpen((o) => ({ n: (o?.n || 0) + 1, src }))), []);
  if (!open) return null;
  return <PdfViewer key={open.n} source={open.src} onClose={() => setOpen(null)} />;
}
