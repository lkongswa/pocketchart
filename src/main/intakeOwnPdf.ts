// A practice's own blank intake PDF, used as an intake form as is.
//
// Practices already have intake paperwork. Instead of retyping it into PocketChart's text
// templates, they upload the blank PDF once; every packet then includes it page for page.
// For a client, a small "Patient / DOB" line is printed in the top margin of each of those
// pages. Nothing else on the form is changed.

import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';

/** Largest blank form we accept (a scanned 20-page packet is well under this). */
export const MAX_INTAKE_PDF_BYTES = 25 * 1024 * 1024;

export interface OwnPdfCheck {
  pageCount: number;
}

/** Make sure the file is a PDF we can copy pages from. Throws a message the user can act on. */
export async function checkIntakePdf(bytes: Uint8Array): Promise<OwnPdfCheck> {
  if (bytes.length === 0) throw new Error('That file is empty.');
  if (bytes.length > MAX_INTAKE_PDF_BYTES) throw new Error('That PDF is larger than 25 MB. Please use a smaller copy.');
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes);
  } catch (err: any) {
    if (/encrypt/i.test(String(err?.message || ''))) {
      throw new Error('That PDF is password-protected or locked. Save an unlocked copy and upload that one.');
    }
    throw new Error('That file could not be read as a PDF.');
  }
  const pageCount = doc.getPageCount();
  if (pageCount === 0) throw new Error('That PDF has no pages.');
  return { pageCount };
}

export interface PacketPart {
  /** Position in the practice's form list. */
  sortOrder: number;
  /** 'text' = PocketChart's built-in forms (rendered together); 'pdf' = an uploaded form. */
  kind: 'text' | 'pdf';
  bytes: Uint8Array;
}

export interface ClientLine {
  name: string;
  dob?: string;
}

/** 1950-01-02 → 01/02/1950; anything else is shown as typed. */
export function formatDob(dob?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dob || '');
  return m ? `${m[2]}/${m[3]}/${m[1]}` : (dob || '').trim();
}

/** Standard PDF fonts only cover Latin-1; anything else would make pdf-lib throw. */
function latin1(text: string): string {
  return text.normalize('NFC').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

/**
 * Put the parts together in list order. The first part becomes the base document, so its own
 * fillable fields keep working (this is what keeps a single uploaded form, or the built-in
 * forms, fillable). Pages copied in from the other parts keep their look; any fill-in fields
 * they had may not stay fillable.
 *
 * When `client` is given, every page that came from an uploaded PDF gets the patient line.
 */
export async function assembleIntakePacket(parts: PacketPart[], client?: ClientLine): Promise<Uint8Array> {
  if (parts.length === 0) throw new Error('No forms selected');
  const ordered = [...parts].sort((a, b) => a.sortOrder - b.sortOrder);

  const base = await PDFDocument.load(ordered[0].bytes);
  const ownPdfPages: number[] = [];
  if (ordered[0].kind === 'pdf') {
    for (let i = 0; i < base.getPageCount(); i++) ownPdfPages.push(i);
  }

  for (const part of ordered.slice(1)) {
    const src = await PDFDocument.load(part.bytes);
    const copied = await base.copyPages(src, src.getPageIndices());
    for (const page of copied) {
      base.addPage(page);
      if (part.kind === 'pdf') ownPdfPages.push(base.getPageCount() - 1);
    }
  }

  if (client && client.name.trim() && ownPdfPages.length > 0) {
    const font = await base.embedFont(StandardFonts.Helvetica);
    const dob = formatDob(client.dob);
    const line = latin1(`Patient: ${client.name.trim()}${dob ? `     DOB: ${dob}` : ''}`);
    for (const idx of ownPdfPages) {
      const page = base.getPage(idx);
      const { x: x0, y: y0, width: w, height: h } = page.getMediaBox();
      // Top margin of the page as it is shown (scanned forms are sometimes stored rotated),
      // clear of a typical header. Fax-legible size.
      const rot = ((page.getRotation().angle % 360) + 360) % 360;
      const at =
        rot === 90 ? { x: x0 + 20, y: y0 + 36, r: 90 } :
        rot === 180 ? { x: x0 + w - 36, y: y0 + 20, r: 180 } :
        rot === 270 ? { x: x0 + w - 20, y: y0 + h - 36, r: 270 } :
        { x: x0 + 36, y: y0 + h - 20, r: 0 };
      page.drawText(line, { x: at.x, y: at.y, size: 9, font, color: rgb(0.15, 0.15, 0.15), rotate: degrees(at.r) });
    }
  }

  return base.save();
}
