/**
 * The built-in PDF editor's edits, and how they are written into a PDF with pdf-lib.
 *
 * Positions of things placed on a page are kept in the page's own PDF coordinates (points,
 * origin bottom-left), together with the page's "right" and "down" directions as they were on
 * screen when the thing was placed. That keeps them glued to the page content whatever the
 * zoom, and lets rotated pages work without special cases.
 */
import {
  PDFDocument, PDFPage, StandardFonts, rgb, degrees, PDFFont,
  PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList, PDFRef, PDFName, PDFDict, PDFArray,
} from 'pdf-lib';

export type Vec = { x: number; y: number };

/** One page in the order shown. doc 0 = the opened PDF, 1.. = PDFs added with "Add pages". */
export interface PageItem {
  key: string;
  doc: number;
  index: number;
  /** Extra clockwise turn added in the editor (0, 90, 180, 270). */
  rotate: number;
}

export interface Placed {
  id: string;
  pageKey: string;
  kind: 'text' | 'check' | 'image';
  /** Top-left corner, in PDF points. */
  p0: Vec;
  /** Unit vectors (PDF space) pointing right and down on screen when this was placed. */
  right: Vec;
  down: Vec;
  /** Size in points (text: box size; it grows with the text). */
  w: number;
  h: number;
  text?: string;
  fontSize?: number;
  /** PNG/JPEG data URL (signatures). */
  image?: string;
}

export type FieldValue = string | boolean;

export interface EditState {
  pages: PageItem[];
  placed: Placed[];
  fields: Record<string, FieldValue>;
}

export const TEXT_LINE_HEIGHT = 1.2;
/** Where the first baseline sits below the top of a text box, as a share of the font size (matches the on-screen box). */
export const TEXT_BASELINE = 0.94;
export const TEXT_PAD = 2;

/**
 * Text size (points) for a PDF's own fill-in box: its own size when sensible, otherwise 11 pt for
 * note boxes and a size that fits the height for one-line boxes. Used on screen and when saving.
 */
export function boxFontSize(ownSize: number | undefined, heightPts: number, multiLine: boolean): number {
  const auto = multiLine ? 11 : Math.round(Math.max(7, Math.min(heightPts * 0.7, 12)) * 10) / 10;
  if (ownSize && ownSize <= Math.min(24, heightPts * 0.9) && !(multiLine && ownSize > 14)) return ownSize;
  return auto;
}

const add = (a: Vec, b: Vec, k = 1): Vec => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const angleOf = (v: Vec) => (Math.atan2(v.y, v.x) * 180) / Math.PI;

/** Helvetica can only write Latin-1-ish text; anything else becomes "?" instead of failing the save. */
function writable(font: PDFFont, s: string): string {
  let out = '';
  for (const ch of s) {
    try { font.encodeText(ch); out += ch; } catch { out += '?'; }
  }
  return out;
}

function drawPlaced(page: PDFPage, item: Placed, font: PDFFont, images: Map<string, any>) {
  const ink = rgb(0.07, 0.07, 0.07);
  if (item.kind === 'text') {
    const fs = item.fontSize || 11;
    const rot = degrees(angleOf(item.right));
    (item.text || '').split('\n').forEach((line, i) => {
      const t = writable(font, line);
      if (!t) return;
      const origin = add(add(item.p0, item.down, fs * TEXT_BASELINE + i * fs * TEXT_LINE_HEIGHT), item.right, TEXT_PAD);
      page.drawText(t, { x: origin.x, y: origin.y, size: fs, font, color: ink, rotate: rot });
    });
  } else if (item.kind === 'check') {
    const at = (a: number, b: number) => add(add(item.p0, item.right, a * item.w), item.down, b * item.h);
    const thickness = Math.max(1.2, item.w * 0.13);
    const A = at(0.15, 0.55), B = at(0.42, 0.85), C = at(0.88, 0.15);
    page.drawLine({ start: A, end: B, thickness, color: ink, lineCap: 1 as any });
    page.drawLine({ start: B, end: C, thickness, color: ink, lineCap: 1 as any });
  } else if (item.kind === 'image' && item.image) {
    const img = images.get(item.image);
    if (!img) return;
    // pdf-lib draws from the bottom-left corner, width along the rotation, height 90° counter-clockwise from it.
    const bottomLeft = add(item.p0, item.down, item.h);
    page.drawImage(img, { x: bottomLeft.x, y: bottomLeft.y, width: item.w, height: item.h, rotate: degrees(angleOf(item.right)) });
  }
}

function setField(form: ReturnType<PDFDocument['getForm']>, name: string, value: FieldValue, font: PDFFont) {
  let field;
  try { field = form.getField(name); } catch { return; }
  if (field instanceof PDFTextField) {
    let text = writable(font, String(value ?? ''));
    const max = field.getMaxLength();
    if (max !== undefined && text.length > max) text = text.slice(0, max);
    // Write the text at the size the viewer showed it (see boxFontSize): "auto" or oversized boxes
    // would otherwise get text stretched to fill the whole box.
    const da = /([\d.]+)\s+Tf/.exec(field.acroField.getDefaultAppearance() || '');
    const daSize = da ? parseFloat(da[1]) : 0;
    const rect = field.acroField.getWidgets()[0]?.getRectangle();
    if (rect) {
      const size = boxFontSize(daSize, rect.height, field.isMultiline());
      if (size !== daSize) field.setFontSize(size);
    }
    field.setText(text || undefined);
  } else if (field instanceof PDFCheckBox) {
    if (value === true) field.check(); else field.uncheck();
  } else if (field instanceof PDFRadioGroup) {
    if (typeof value === 'string' && value && value !== 'Off' && field.getOptions().includes(value)) field.select(value);
    else field.clear();
  } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
    if (typeof value === 'string' && value) {
      try { field.select(value); } catch { /* value not in the list: leave as is */ }
    } else field.clear();
  }
}

/** Make sure a PDF can be saved by pdf-lib (locked/encrypted PDFs can be viewed but not edited). */
export async function checkEditable(bytes: Uint8Array): Promise<string | null> {
  try {
    await PDFDocument.load(bytes, { updateMetadata: false });
    return null;
  } catch (e: any) {
    if (/encrypt/i.test(String(e?.message || e))) return 'This PDF is locked by its maker, so it can be viewed and printed but not changed.';
    return 'PocketChart can show this PDF but can\'t save changes to it.';
  }
}

/**
 * Write the edits into a new PDF. The opened PDF stays a real PDF (text stays text, its fill-in
 * boxes stay fillable); added pages are copied in; deleted pages are left out.
 */
export async function applyEdits(
  original: Uint8Array,
  added: Uint8Array[],
  state: EditState,
  initialFields: Record<string, FieldValue>,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(original, { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);

  // 1. The PDF's own fill-in boxes (only those that changed, so untouched boxes keep their look).
  const changed = Object.keys(state.fields).filter((k) => state.fields[k] !== initialFields[k]);
  if (changed.length) {
    const form = doc.getForm();
    for (const name of changed) {
      try { setField(form, name, state.fields[name], font); } catch (e) { console.warn('[pdf] could not set box', name, e); }
    }
    try { form.updateFieldAppearances(font); } catch (e) { console.warn('[pdf] box appearance update failed', e); }
  }

  // 2. Page objects for every page shown, in order (added pages copied in from their PDFs).
  const originals = doc.getPages();
  const byKey = new Map<string, PDFPage>();
  for (const item of state.pages) if (item.doc === 0) byKey.set(item.key, originals[item.index]);
  for (let d = 1; d <= added.length; d++) {
    const wanted = state.pages.filter((p) => p.doc === d);
    if (!wanted.length) continue;
    const src = await PDFDocument.load(added[d - 1], { updateMetadata: false });
    const copies = await doc.copyPages(src, wanted.map((p) => p.index));
    wanted.forEach((p, i) => byKey.set(p.key, copies[i]));
  }

  // 3. Embed each signature picture once.
  const images = new Map<string, any>();
  for (const item of state.placed) {
    if (item.kind !== 'image' || !item.image || images.has(item.image)) continue;
    images.set(item.image, /^data:image\/jpe?g/i.test(item.image) ? await doc.embedJpg(item.image) : await doc.embedPng(item.image));
  }

  // 4. Turns and placed things.
  for (const item of state.pages) {
    const page = byKey.get(item.key)!;
    if (item.rotate) page.setRotation(degrees((page.getRotation().angle + item.rotate) % 360));
    for (const p of state.placed) if (p.pageKey === item.key) drawPlaced(page, p, font, images);
  }

  // 5. Page order: drop everything, add back what is shown, in order.
  const keep = state.pages.map((p) => byKey.get(p.key)!);
  const deletedOriginals = originals.filter((p) => !keep.includes(p));
  for (let i = doc.getPageCount() - 1; i >= 0; i--) doc.removePage(i);
  for (const p of keep) doc.addPage(p);

  // 6. Fill-in boxes that only lived on deleted pages go too.
  if (deletedOriginals.length) {
    try {
      const kept = new Set<string>();
      for (const p of keep) {
        const annots = p.node.Annots();
        if (!annots) continue;
        for (let i = 0; i < annots.size(); i++) {
          const ref = annots.get(i);
          if (ref instanceof PDFRef) kept.add(ref.toString());
        }
      }
      const form = doc.getForm();
      for (const field of form.getFields()) {
        const widgets = field.acroField.getWidgets();
        const onKeptPage = widgets.some((w) => {
          const ref = doc.context.getObjectRef(w.dict);
          return ref ? kept.has(ref.toString()) : false;
        });
        if (onKeptPage) continue;
        // Unlink the box from the form (its widgets went with the deleted page). form.removeField()
        // can't be used here: it looks for the widget's page, which is no longer in the document.
        // A group left with no boxes goes too (an empty group reads as a broken box).
        let dict: PDFDict | undefined = field.acroField.dict;
        while (dict) {
          const ref: PDFRef | undefined = doc.context.getObjectRef(dict);
          const parent: unknown = dict.lookup(PDFName.of('Parent'));
          const list = parent instanceof PDFDict
            ? parent.lookup(PDFName.of('Kids'), PDFArray)
            : form.acroForm.dict.lookup(PDFName.of('Fields'), PDFArray);
          const at = ref ? list.indexOf(ref) : undefined;
          if (at !== undefined && at >= 0) list.remove(at);
          dict = parent instanceof PDFDict && list.size() === 0 ? parent : undefined;
        }
      }
    } catch (e) { console.warn('[pdf] tidy boxes on deleted pages failed', e); }
  }

  return doc.save();
}

/** Trim the empty margin around a drawn signature so it can be placed snugly. */
export async function trimSignature(dataUrl: string): Promise<{ dataUrl: string; w: number; h: number }> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const inked = data[i + 3] > 20 && !(data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240);
      if (inked) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  if (x1 < 0) return { dataUrl, w: img.naturalWidth, h: img.naturalHeight };
  const pad = 4;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return { dataUrl: out.toDataURL('image/png'), w: out.width, h: out.height };
}
