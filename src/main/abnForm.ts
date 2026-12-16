/**
 * Medicare's Advance Beneficiary Notice of Non-coverage (form CMS-R-131), filled in by the
 * practice for one patient so it can go out with an intake fax.
 *
 * The form itself is CMS's own fillable PDF (build/forms/CMS-R-131.pdf, the 2029 edition from
 * cms.gov). PocketChart fills only what the notifier is allowed to fill: the notifier block,
 * patient name, optional ID number, the item or service, the reason Medicare may not pay, the
 * estimated cost and (optionally) additional information. The three options and the signature
 * and date are always left blank: CMS says an option chosen by the notifier invalidates the
 * notice, and a notice signed blank is not valid either (Claims Processing Manual ch. 30, §50).
 */
import fs from 'fs';
import path from 'path';
import { PDFDocument, PDFName, PDFRef, StandardFonts, rgb } from 'pdf-lib';

export interface AbnFill {
  patientName: string;
  /** Optional practice chart number. Never the Medicare or Social Security number. */
  idNumber?: string;
  /** Practice name, address lines and phone, top to bottom. */
  notifierLines: string[];
  service: string;
  reason: string;
  cost: string;
  additionalInfo?: string;
}

/** The fillable boxes on the 2029 CMS-R-131 (names as CMS made them). */
const FIELD = {
  service: 'Item test service or careRow1',
  reason: 'Reason Medicare may not payRow1',
  cost: 'Estimated costRow1',
  additional: 'Additional Information',
} as const;

/** Where the form's own CMS-R-131 lives: build/forms inside the app (asar) or the source tree. */
export function abnTemplatePath(appPath: string): string {
  return path.join(appPath, 'build', 'forms', 'CMS-R-131.pdf');
}

/** Characters the form's standard font can draw; anything else becomes '?'. */
function latin1(s: string): string {
  return String(s || '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '?');
}

/**
 * Reasons a filled ABN would not be a valid notice, in plain words. Empty when it's fine.
 * Blanks left as ____ count: a notice given with blanks to fill in later is not valid.
 */
export function abnProblems(fill: Pick<AbnFill, 'service' | 'reason' | 'cost' | 'idNumber'>): string[] {
  const out: string[] = [];
  const blank = /_{3,}/;
  if (!fill.service.trim()) out.push('Say what the item or service is.');
  if (!fill.reason.trim()) out.push('Say why Medicare may not pay.');
  const blanksLeft = [fill.service, fill.reason, fill.cost].some((t) => blank.test(t));
  if (!fill.cost.trim()) out.push('Give the estimated cost.');
  else if (!blanksLeft && !/\d/.test(fill.cost)) out.push('The estimated cost needs a dollar amount.');
  if (blanksLeft) out.push('Fill in every ____ blank first.');
  const id = String(fill.idNumber || '').replace(/[\s-]/g, '');
  if (/^\d{9}$/.test(id)) out.push('The ID number looks like a Social Security number. Leave it blank or use a chart number.');
  if (/^\d[A-Z][A-Z0-9]\d[A-Z][A-Z0-9]\d[A-Z]{2}\d{2}$/i.test(id)) out.push('The ID number looks like a Medicare number. Leave it blank or use a chart number.');
  return out;
}

/** Fill CMS-R-131 for one patient and return a flat PDF (a fax is a picture of the page). */
export async function fillAbn(templateBytes: Uint8Array | Buffer, fill: AbnFill): Promise<Uint8Array> {
  const problems = abnProblems(fill);
  if (problems.length) throw new Error(problems[0]);

  const doc = await PDFDocument.load(templateBytes);
  const form = doc.getForm();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const setBox = (name: string, value: string, size: number) => {
    const f = form.getTextField(name);
    f.setText(latin1(value).trim());
    f.setFontSize(size);
  };
  // Long text shrinks to fit its box (pdf-lib sizes to fit at font size 0).
  setBox(FIELD.service, fill.service, fill.service.length > 140 ? 0 : 10);
  setBox(FIELD.reason, fill.reason, fill.reason.length > 140 ? 0 : 10);
  setBox(FIELD.cost, fill.cost, fill.cost.length > 60 ? 0 : 10);
  setBox(FIELD.additional, fill.additionalInfo || '', 0);
  form.updateFieldAppearances(regular);

  const page = doc.getPage(0);
  const H = page.getHeight();
  const ink = rgb(0, 0, 0);

  // Patient name and ID number go right after their labels.
  page.drawText(latin1(fill.patientName), { x: 130, y: H - 32, size: 10, font: bold, color: ink });
  const id = latin1(fill.idNumber || '').trim();
  if (id) page.drawText(id, { x: 222, y: H - 45, size: 10, font: regular, color: ink });

  // The notifier block: CMS prints placeholder words there for the notifier to replace.
  const lines = fill.notifierLines.map((l) => latin1(l).trim()).filter(Boolean).slice(0, 4);
  if (lines.length) {
    page.drawRectangle({ x: 390, y: H - 64, width: 178, height: 46, color: rgb(1, 1, 1) });
    lines.forEach((line, i) => {
      const font = i === 0 ? bold : regular;
      let size = i === 0 ? 10 : 9;
      while (size > 6 && font.widthOfTextAtSize(line, size) > 174) size -= 0.5;
      page.drawText(line, { x: 393, y: H - 29 - i * 11, size, font, color: ink });
    });
  }

  // Flatten so the fax shows exactly this. The option circles and signature line stay empty.
  form.flatten();
  // Flattening deletes the option buttons' widgets but leaves them listed on the page.
  const annots = page.node.Annots();
  if (annots) {
    for (let i = annots.size() - 1; i >= 0; i--) {
      const ref = annots.get(i);
      if (ref instanceof PDFRef && !doc.context.lookup(ref)) annots.remove(i);
    }
  }
  // The form's accessibility tags point at the fill-in boxes flattening just removed; a fax
  // service converting the page to an image can trip over those dangling links, so drop them.
  doc.catalog.delete(PDFName.of('StructTreeRoot'));
  doc.catalog.delete(PDFName.of('MarkInfo'));
  return doc.save();
}

export function readAbnTemplate(appPath: string): Buffer {
  const p = abnTemplatePath(appPath);
  if (!fs.existsSync(p)) throw new Error('The Medicare ABN form is missing from this install.');
  return fs.readFileSync(p);
}
