// A practice's own blank intake PDF, used as an intake form as is.
//
// Practices already have intake paperwork. Instead of retyping it into PocketChart's text
// templates, they upload the blank PDF once; every packet then includes it page for page.
// For a client, a small "Patient / DOB" line is printed in the top margin of each of those
// pages. If the PDF has fill-in boxes and the practice has said which chart field goes in which
// box, those boxes are filled from the chart instead (see shared/intakeAutofill.ts); pages with
// filled boxes then skip the margin line. Nothing else on the form is changed.

import { PDFDocument, PDFName, PDFRef, PDFTextField, StandardFonts, rgb, degrees } from 'pdf-lib';
import type { PdfFieldInfo } from '../shared/intakeAutofill';

/** Largest blank form we accept (a scanned 20-page packet is well under this). */
export const MAX_INTAKE_PDF_BYTES = 25 * 1024 * 1024;

export interface OwnPdfCheck {
  pageCount: number;
  /** The PDF's fill-in boxes (empty for a plain scan or a flat PDF). */
  fields: PdfFieldInfo[];
}

/** 0-based page index of each widget of a field. */
function widgetPages(doc: PDFDocument, field: { acroField: { getWidgets(): any[] } }): number[] {
  const pages = doc.getPages();
  const out: number[] = [];
  for (const w of field.acroField.getWidgets()) {
    const ref = doc.context.getObjectRef(w.dict);
    const p = w.P();
    let idx = p ? pages.findIndex((pg) => pg.ref === p || pg.ref.toString() === p.toString()) : -1;
    if (idx < 0 && ref) {
      idx = pages.findIndex((pg) => (pg.node.Annots()?.asArray() || []).some((a) => a instanceof PDFRef && a.toString() === ref.toString()));
    }
    if (idx >= 0 && !out.includes(idx)) out.push(idx);
  }
  return out;
}

/** The fill-in boxes of a PDF, in form order. */
export function listPdfFields(doc: PDFDocument): PdfFieldInfo[] {
  let fields: any[] = [];
  try { fields = doc.getForm().getFields(); } catch { return []; }
  return fields.map((f) => {
    const isText = f instanceof PDFTextField;
    const pages = widgetPages(doc, f);
    return {
      name: f.getName(),
      page: pages.length ? pages[0] + 1 : 0,
      kind: isText ? 'text' as const : 'other' as const,
      multiline: isText ? (f as PDFTextField).isMultiline() : undefined,
    };
  }).filter((f) => f.name);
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
  return { pageCount, fields: listPdfFields(doc) };
}

export interface PacketPart {
  /** Position in the practice's form list. */
  sortOrder: number;
  /** 'text' = PocketChart's built-in forms (rendered together); 'pdf' = an uploaded form. */
  kind: 'text' | 'pdf';
  bytes: Uint8Array;
  /** Uploaded PDFs only: box name → text from the client's chart. */
  fill?: Record<string, string>;
  /** Boxes in `fill` that hold the patient's name: pages with one filled skip the margin line. */
  nameBoxes?: string[];
}

/**
 * Fill boxes in one uploaded PDF. With `flatten` (fax, print) every box becomes plain page
 * content, so what you see is what goes out; without it (a fillable packet to email) the boxes
 * stay editable so the patient can correct them. Returns the 0-based pages where a name box
 * (`nameBoxes`) was filled.
 */
export async function fillPdfBoxes(bytes: Uint8Array, values: Record<string, string>, flatten: boolean, nameBoxes: string[] = []): Promise<{ bytes: Uint8Array; namedPages: number[] }> {
  const doc = await PDFDocument.load(bytes);
  let form;
  try { form = doc.getForm(); } catch { return { bytes, namedPages: [] }; }
  if (form.getFields().length === 0) return { bytes, namedPages: [] };
  const named = new Set<number>();
  let any = false;
  for (const [name, value] of Object.entries(values || {})) {
    let field: PDFTextField;
    try { field = form.getTextField(name); } catch { continue; }
    let text = latin1(String(value || '').replace(/\r?\n/g, field.isMultiline() ? '\n' : ' '));
    const max = field.getMaxLength();
    if (max !== undefined && text.length > max) text = text.slice(0, max);
    if (!text.trim()) continue;
    field.setText(text);
    any = true;
    if (nameBoxes.includes(name)) widgetPages(doc, field).forEach((i) => named.add(i));
  }
  if (!any && !flatten) return { bytes, namedPages: [] };
  form.updateFieldAppearances(await doc.embedFont(StandardFonts.Helvetica));
  if (flatten) {
    form.flatten();
    // Flattening leaves deleted widgets listed on their pages; drop those dangling links.
    for (const page of doc.getPages()) {
      const annots = page.node.Annots();
      if (!annots) continue;
      for (let i = annots.size() - 1; i >= 0; i--) {
        const ref = annots.get(i);
        if (ref instanceof PDFRef && !doc.context.lookup(ref)) annots.remove(i);
      }
      if (annots.size() === 0) page.node.delete(PDFName.of('Annots'));
    }
  }
  return { bytes: await doc.save(), namedPages: [...named].sort((a, b) => a - b) };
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
  return text.normalize('NFC').replace(/[^\n\x20-\x7E\xA0-\xFF]/g, '?');
}

/**
 * Put the parts together in list order. The first part becomes the base document, so its own
 * fillable fields keep working (this is what keeps a single uploaded form, or the built-in
 * forms, fillable). Pages copied in from the other parts keep their look; any fill-in fields
 * they had may not stay fillable.
 *
 * When `client` is given, every page that came from an uploaded PDF gets the patient line,
 * except pages where the patient's name was filled into a box from the chart.
 */
export async function assembleIntakePacket(parts: PacketPart[], client?: ClientLine, opts?: { flatten?: boolean }): Promise<Uint8Array> {
  if (parts.length === 0) throw new Error('No forms selected');
  const ordered = [...parts].sort((a, b) => a.sortOrder - b.sortOrder);
  const flatten = !!opts?.flatten;

  // Fill each uploaded PDF's boxes on its own first (a copied page loses its form).
  const prepared: Array<{ part: PacketPart; bytes: Uint8Array; namedPages: number[] }> = [];
  for (const part of ordered) {
    if (part.kind === 'pdf' && (flatten || (part.fill && Object.keys(part.fill).length))) {
      const r = await fillPdfBoxes(part.bytes, part.fill || {}, flatten, part.nameBoxes);
      prepared.push({ part, bytes: r.bytes, namedPages: r.namedPages });
    } else {
      prepared.push({ part, bytes: part.bytes, namedPages: [] });
    }
  }

  const base = await PDFDocument.load(prepared[0].bytes);
  const ownPdfPages: number[] = [];
  if (prepared[0].part.kind === 'pdf') {
    for (let i = 0; i < base.getPageCount(); i++) {
      if (!prepared[0].namedPages.includes(i)) ownPdfPages.push(i);
    }
  }

  for (const item of prepared.slice(1)) {
    const src = await PDFDocument.load(item.bytes);
    const copied = await base.copyPages(src, src.getPageIndices());
    copied.forEach((page, i) => {
      base.addPage(page);
      if (item.part.kind === 'pdf' && !item.namedPages.includes(i)) ownPdfPages.push(base.getPageCount() - 1);
    });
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
