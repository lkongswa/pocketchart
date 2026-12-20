/**
 * CMS-1500 (02/12) claim form PDF generator.
 *
 * The form is a typewriter grid: 10 characters to the inch across (7.2 pt), 6 lines to
 * the inch down (12 pt). Every value is placed by (column, line) on that grid in Courier
 * 12 pt, which is exactly 10 characters to the inch. The grid was checked box by box
 * against the form CMS publishes (cms.gov .../cms-forms/downloads/cms1500.pdf): the top
 * rule of the form is the top of line 9, and column 1 sits in the Medicare tick box.
 *
 * Two print modes share the same data layer:
 *   - 'data-only'  black data only, for the red pre-printed form (the only form Medicare
 *                  accepts on paper). Offsets shift the data to suit the printer.
 *   - 'full'       the same data over a plain-paper drawing of the form, for checking on
 *                  screen and for payers that take a printed copy.
 *
 * What goes in each box follows the Medicare Claims Processing Manual ch. 26 s.10.4,
 * Noridian's claim form instructions and the NUCC 1500 manual v13.0.
 */

import { jsPDF } from 'jspdf';
import {
  claimInsuranceType,
  noteCptLines,
  claimModifiers,
  splitVisitCharge,
} from '../shared/claimChecks';
import type { ClaimFee, ClaimInsuranceType } from '../shared/claimChecks';

// ── Types ──

interface DateParts {
  mm: string;
  dd: string;
  yyyy: string;
}

interface CMS1500ServiceLine {
  date: DateParts | null;   // 24A, from and to (one day per line)
  placeOfService: string;   // 24B
  cptCode: string;          // 24D
  modifiers: string[];      // 24D, up to 4
  diagnosisPointers: string; // 24E
  chargeCents: number;      // 24F
  units: string;            // 24G
  renderingNpi: string;     // 24J
}

interface CMS1500Address {
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
}

interface CMS1500Data {
  payerName: string;                 // carrier block
  insuranceType: ClaimInsuranceType; // 1
  insuredId: string;                 // 1a
  patientName: string;               // 2
  patientDob: DateParts | null;      // 3
  patientSex: 'M' | 'F' | '';
  insuredName: string;               // 4
  patientAddress: CMS1500Address;    // 5
  patientPhone: string;
  patientRelationship: 'self' | 'spouse' | 'child' | 'other' | ''; // 6
  insuredAddress: CMS1500Address;    // 7
  insuredPhone: string;
  employmentRelated: boolean;        // 10a
  autoAccident: boolean;             // 10b
  autoAccidentState: string;
  otherAccident: boolean;            // 10c
  insuredGroupNumber: string;        // 11
  insuredDob: DateParts | null;      // 11a
  insuredSex: 'M' | 'F' | '';
  insurancePlanName: string;         // 11c
  otherHealthPlan: boolean | null;   // 11d (null = leave blank)
  patientSignature: string;          // 12
  insuredSignature: string;          // 13
  dateOfIllness: DateParts | null;   // 14
  dateOfIllnessQualifier: string;
  referringProvider: string;         // 17
  referringProviderQualifier: string;
  referringProviderNpi: string;      // 17b
  additionalClaimInfo: string;       // 19
  diagnoses: string[];               // 21 (A-L)
  priorAuthNumber: string;           // 23
  serviceLines: CMS1500ServiceLine[]; // 24
  federalTaxId: string;              // 25
  federalTaxIdType: 'SSN' | 'EIN';
  patientAccountNumber: string;      // 26
  acceptAssignment: boolean;         // 27
  providerSignature: string;         // 31
  providerSignatureDate: DateParts;
  serviceFacility: CMS1500Address;   // 32
  serviceFacilityNpi: string;        // 32a
  billingProvider: CMS1500Address;   // 33
  billingProviderPhone: string;
  billingProviderNpi: string;        // 33a
}

export type CMS1500PrintMode = 'full' | 'data-only';

export interface CMS1500Options {
  printMode: CMS1500PrintMode;
  offsetX: number;  // points, positive = right. Used in data-only mode.
  offsetY: number;  // points, positive = down. Used in data-only mode.
}

const DEFAULT_OPTIONS: CMS1500Options = {
  printMode: 'full',
  offsetX: 0,
  offsetY: 0,
};

const LINES_PER_PAGE = 6;

// ── The typewriter grid ──
// Letter paper, points, origin top-left.

const CHAR_W = 7.2;    // 10 characters per inch
const LINE_H = 12;     // 6 lines per inch
const GRID_X0 = 26.5;  // left edge of column 1 (the centre of the Medicare tick box is 30.1)
const DATA_FONT_SIZE = 12;

/** Left edge of a column (1-based). */
function colX(col: number): number {
  return GRID_X0 + (col - 1) * CHAR_W;
}

/** Text baseline of a page line (1-based). */
function lineY(line: number): number {
  return line * LINE_H - 3;
}

// Outline of the form, measured on the published form.
const X_L = 24.1;    // left border
const X_2 = 230.4;   // start of the middle column (items 3, 6, 8, 10)
const X_3 = 375.1;   // start of the right column (items 1a, 4, 7, 11 ... 33)
const X_R = 592.6;   // right border
const Y_TOP = 96;    // top border = top of line 9
const Y_BOT = 756;   // bottom border = bottom of line 63

// First unshaded service line is page line 46; each service row is two lines.
const SVC_FIRST_LINE = 46;

// ── Text clean-up ──

/** Capital letters, plain characters only, single spaces. */
function clean(val: unknown): string {
  return String(val ?? '')
    .toUpperCase()
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Addresses and provider names: no punctuation or symbols (NUCC items 5, 17, 32, 33). */
function noPunct(val: unknown): string {
  return clean(val).replace(/[^A-Z0-9 /]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Person names: letters, comma, hyphen, apostrophe. */
function nameText(val: unknown): string {
  return clean(val).replace(/[^A-Z0-9 ,'-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function digits(val: unknown): string {
  return String(val ?? '').replace(/\D/g, '');
}

function alnum(val: unknown): string {
  return clean(val).replace(/[^A-Z0-9]/g, '');
}

function dateParts(iso: unknown): DateParts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? { yyyy: m[1], mm: m[2], dd: m[3] } : null;
}

function todayParts(): DateParts {
  const d = new Date();
  return {
    yyyy: String(d.getFullYear()),
    mm: String(d.getMonth() + 1).padStart(2, '0'),
    dd: String(d.getDate()).padStart(2, '0'),
  };
}

/** Break text into at most `maxLines` lines of `width` characters, at spaces where possible. */
function wrapWords(text: string, width: number, maxLines: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(' ')) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= width || !current) current = next;
    else { lines.push(current); current = word; }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines).map((l) => l.slice(0, width));
}

// ── Public API ──

function pageCount(data: CMS1500Data): number {
  return Math.max(1, Math.ceil(data.serviceLines.length / LINES_PER_PAGE));
}

function renderPage(doc: jsPDF, data: CMS1500Data, page: number, opts: CMS1500Options) {
  if (opts.printMode === 'full') {
    drawFormChrome(doc);
    // The drawing and the data share one grid, so nothing is shifted in this mode.
    placeData(doc, data, page, { ...opts, offsetX: 0, offsetY: 0 });
  } else {
    placeData(doc, data, page, opts);
  }
}

/** Generate a CMS-1500 PDF for one client. Returns base64. */
export function generateCMS1500(data: CMS1500Data, options: Partial<CMS1500Options> = {}): string {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const pages = pageCount(data);
  for (let page = 0; page < pages; page++) {
    if (page > 0) doc.addPage();
    renderPage(doc, data, page, opts);
  }
  return doc.output('datauristring').split(',')[1];
}

/**
 * Render one client's claim onto an existing document (bulk generation). The caller adds
 * the page break between clients; this adds the ones between a client's own pages.
 */
export function renderCMS1500Pages(doc: jsPDF, data: CMS1500Data, options: Partial<CMS1500Options> = {}): void {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const pages = pageCount(data);
  for (let page = 0; page < pages; page++) {
    renderPage(doc, data, page, opts);
    if (page < pages - 1) doc.addPage();
  }
}

// ── Data layer (both modes) ──

function placeData(doc: jsPDF, data: CMS1500Data, page: number, opts: CMS1500Options) {
  doc.setFont('Courier', 'normal');
  doc.setFontSize(DATA_FONT_SIZE);
  doc.setTextColor(0, 0, 0);

  /** Print text starting in a column. `max` is the field's length in characters. */
  const put = (col: number, line: number, text: string, max?: number, lift = 0, nudge = 0) => {
    const t = max ? text.slice(0, max) : text;
    if (!t) return;
    doc.text(t, colX(col) + nudge + opts.offsetX, lineY(line) - lift + opts.offsetY);
  };
  /** Print text so that its last character lands in `endCol`. */
  const putRight = (endCol: number, line: number, text: string, max: number) => {
    const t = text.slice(-max);
    put(endCol - t.length + 1, line, t);
  };
  const mark = (col: number, line: number) => put(col, line, 'X');
  /** MM DD CCYY under the form's MM | DD | YY headings. */
  const putDate8 = (col: number, line: number, d: DateParts | null) => {
    if (!d) return;
    put(col, line, d.mm);
    put(col + 3, line, d.dd);
    put(col + 6, line, d.yyyy);
  };
  /** MM DD YY (6-digit, the same length as the service dates in 24A). */
  const putDate6 = (col: number, line: number, d: DateParts | null) => {
    if (!d) return;
    put(col, line, d.mm);
    put(col + 3, line, d.dd);
    put(col + 6, line, d.yyyy.slice(2));
  };
  const putPhone = (areaCol: number, line: number, phone: string, nudge = 0) => {
    const p = digits(phone).slice(-10);
    if (p.length !== 10) return;
    put(areaCol, line, p.slice(0, 3), 3, 0, nudge);
    put(areaCol + 4, line, p.slice(3));
  };
  /** Dollars right-justified up to `dollarEndCol`, cents in the two columns after it. */
  const putMoney = (dollarEndCol: number, line: number, cents: number, dollarDigits: number) => {
    const whole = Math.floor(Math.max(0, cents) / 100);
    putRight(dollarEndCol, line, String(whole), dollarDigits);
    put(dollarEndCol + 1, line, String(Math.max(0, cents) % 100).padStart(2, '0'));
  };
  const cityStateZip = (a: CMS1500Address) => [noPunct(a.city), noPunct(a.state), digits(a.zip)].filter(Boolean).join(' ');

  // Carrier block: who the claim goes to (lines 4-7, columns 38-78)
  put(38, 4, clean(data.payerName), 41);

  // 1 / 1a
  const typeCol: Record<ClaimInsuranceType, number> = { medicare: 1, medicaid: 8, tricare: 15, champva: 24, group: 31, feca: 39, other: 45 };
  mark(typeCol[data.insuranceType] ?? 45, 10);
  put(50, 10, clean(data.insuredId), 29);

  // 2 / 3 / 4
  put(1, 12, nameText(data.patientName), 28);
  putDate8(31, 12, data.patientDob);
  if (data.patientSex === 'M') mark(42, 12);
  if (data.patientSex === 'F') mark(47, 12);
  put(50, 12, nameText(data.insuredName), 29);

  // 5 / 6 / 7
  put(1, 14, noPunct(data.patientAddress.address), 28);
  put(1, 16, noPunct(data.patientAddress.city), 24);
  put(26, 16, noPunct(data.patientAddress.state), 3);
  put(1, 18, digits(data.patientAddress.zip), 12);
  putPhone(15, 18, data.patientPhone);
  const relCol = { self: 33, spouse: 38, child: 42, other: 47 } as const;
  if (data.patientRelationship) mark(relCol[data.patientRelationship], 14);
  put(50, 14, noPunct(data.insuredAddress.address), 29);
  put(50, 16, noPunct(data.insuredAddress.city), 23);
  put(74, 16, noPunct(data.insuredAddress.state), 3);
  put(50, 18, digits(data.insuredAddress.zip), 12);
  putPhone(65, 18, data.insuredPhone);

  // 10a-c
  mark(data.employmentRelated ? 35 : 41, 22);
  mark(data.autoAccident ? 35 : 41, 24);
  if (data.autoAccident) put(45, 24, noPunct(data.autoAccidentState), 2);
  mark(data.otherAccident ? 35 : 41, 26);

  // 11, 11a, 11c, 11d
  put(50, 20, clean(data.insuredGroupNumber), 29);
  putDate8(53, 22, data.insuredDob);
  if (data.insuredSex === 'M') mark(68, 22);
  if (data.insuredSex === 'F') mark(75, 22);
  put(50, 26, clean(data.insurancePlanName), 29);
  if (data.otherHealthPlan === true) mark(52, 28);
  if (data.otherHealthPlan === false) mark(57, 28);

  // 12 / 13: sit just above the signature rule
  put(10, 32, clean(data.patientSignature), 24, 1.5);
  put(57, 32, clean(data.insuredSignature), 21, 1.5);

  // 14: 6-digit date, qualifier right of the dotted line
  putDate6(2, 34, data.dateOfIllness);
  if (data.dateOfIllness) put(16, 34, clean(data.dateOfIllnessQualifier), 3);

  // 17 / 17b: qualifier left of the dotted line, name right of it
  if (data.referringProvider) {
    put(1, 36, clean(data.referringProviderQualifier), 2);
    put(4, 36, noPunct(data.referringProvider), 23);
    put(33, 36, digits(data.referringProviderNpi), 10);
  }

  // 19
  put(1, 38, clean(data.additionalClaimInfo), 48);

  // 21: ICD indicator 0 (ICD-10), codes across each row (A B C D / E F G H / I J K L), no decimal point
  const dx = data.diagnoses.slice(0, 12);
  if (dx.length > 0) put(42, 39, '0');
  const dxCol = [3, 16, 29, 42];
  dx.forEach((code, i) => put(dxCol[i % 4], 40 + Math.floor(i / 4), alnum(code), 7));

  // 23
  put(50, 42, clean(data.priorAuthNumber), 29);

  // 24: six lines to a page
  const lines = data.serviceLines.slice(page * LINES_PER_PAGE, (page + 1) * LINES_PER_PAGE);
  let pageCents = 0;
  lines.forEach((line, i) => {
    const ln = SVC_FIRST_LINE + i * 2;
    putDate6(1, ln, line.date);
    putDate6(10, ln, line.date);
    put(19, ln, clean(line.placeOfService), 2);
    put(25, ln, alnum(line.cptCode), 6);
    line.modifiers.slice(0, 4).forEach((m, k) => put(33 + k * 3, ln, alnum(m), 2));
    put(45, ln, alnum(line.diagnosisPointers), 4);
    putMoney(55, ln, line.chargeCents, 6);
    put(59, ln, clean(line.units), 3);
    put(68, ln, digits(line.renderingNpi), 10);
    pageCents += line.chargeCents;
  });

  // 25 / 26 / 27 / 28 (29 is left blank: nothing has been paid on a first claim)
  put(1, 58, alnum(data.federalTaxId), 15);
  mark(data.federalTaxIdType === 'SSN' ? 17 : 19, 58);
  put(23, 58, clean(data.patientAccountNumber), 14);
  mark(data.acceptAssignment ? 38 : 43, 58);
  // Each page is a claim of its own with its own total (Noridian: never "continued").
  if (lines.length > 0) putMoney(57, 58, pageCents, 7);

  // 31: name and credentials, then the date, both inside the box
  const sigLines = wrapWords(nameText(data.providerSignature), 21, 2);
  sigLines.forEach((t, i) => put(1, 62 - (sigLines.length - 1) + i, t, 21));
  const sd = data.providerSignatureDate;
  put(6, 63, `${sd.mm}${sd.dd}${sd.yyyy.slice(2)}`);

  // 32 / 32a: where the service was given
  put(23, 60, noPunct(data.serviceFacility.name), 26);
  put(23, 61, noPunct(data.serviceFacility.address), 26);
  put(23, 62, cityStateZip(data.serviceFacility), 26);
  put(24, 63, digits(data.serviceFacilityNpi), 10, 0, -2);   // -2: keep clear of the 32b rule

  // 33 / 33a: who is paid
  putPhone(66, 59, data.billingProviderPhone, -1.8);         // centred between the brackets
  put(50, 60, noPunct(data.billingProvider.name), 29);
  put(50, 61, noPunct(data.billingProvider.address), 29);
  put(50, 62, cityStateZip(data.billingProvider), 29);
  put(51, 63, digits(data.billingProviderNpi), 10, 0, -2);   // -2: keep clear of the 33b rule
}

// ── Plain-paper drawing of the form ('full' mode) ──
// Drawn on the same grid as the data, so each value sits in its own box.

const RED = { r: 218, g: 41, b: 28 };
const PINK = { r: 252, g: 232, b: 230 };

function drawFormChrome(doc: jsPDF) {
  doc.setDrawColor(RED.r, RED.g, RED.b);
  doc.setTextColor(RED.r, RED.g, RED.b);

  const h = (y: number, x1: number = X_L, x2: number = X_R, w = 0.5) => { doc.setLineWidth(w); doc.line(x1, y, x2, y); };
  const v = (x: number, y1: number, y2: number, w = 0.5) => { doc.setLineWidth(w); doc.line(x, y1, x, y2); };
  const dashV = (x: number, y1: number, y2: number) => {
    doc.setLineWidth(0.4);
    doc.setLineDashPattern([2, 1.5], 0);
    doc.line(x, y1, x, y2);
    doc.setLineDashPattern([], 0);
  };
  const lineTop = (line: number) => (line - 1) * LINE_H;
  /** A tick box around one grid cell. */
  const tick = (col: number, line: number) => { doc.setLineWidth(0.6); doc.rect(colX(col) - 1.9, lineTop(line) + 0.4, 11, 11); };
  const label = (text: string, x: number, y: number, size = 5.2, style: 'normal' | 'bold' = 'normal') => {
    doc.setFont('Helvetica', style);
    doc.setFontSize(size);
    doc.text(text, x, y);
  };
  const shade = (x: number, y: number, w: number, hgt: number) => {
    doc.setFillColor(PINK.r, PINK.g, PINK.b);
    doc.rect(x, y, w, hgt, 'F');
  };
  const yesNo = (yesCol: number, noCol: number, line: number) => {
    tick(yesCol, line);
    tick(noCol, line);
    label('YES', colX(yesCol) + 10.5, lineY(line) - 1);
    label('NO', colX(noCol) + 10.5, lineY(line) - 1);
  };

  // Shading first, rules on top
  shade(216.5, 408, X_3 - 216.5, 12);                       // 17a
  for (let i = 0; i < LINES_PER_PAGE; i++) shade(X_L, 528 + i * 24, X_R - X_L, 12); // 24 shaded halves
  shade(263.9, 744, X_3 - 263.9, 12);                       // 32b
  shade(458.1, 744, X_R - 458.1, 12);                       // 33b

  // Title
  label('HEALTH INSURANCE CLAIM FORM', X_L, 62, 11, 'bold');
  label('PLAIN-PAPER COPY OF THE CMS-1500 (02/12) LAYOUT', X_L, 72, 5.5);
  label('Plain-paper copy. Medicare, and many other payers, accept only the original red CMS-1500 form.', X_L, 767, 6);

  // Horizontal rules
  h(Y_TOP, X_L, X_R, 1.5);
  [120, 144, 168, 216, 312, 336, 408, 432, 456, 504, 528, 552, 576, 600, 624, 648, 672, 696].forEach((y) => h(y));
  [192, 240, 264, 288].forEach((y) => { h(y, X_L, X_2); h(y, X_3, X_R); });
  h(384, X_L, X_R, 1.5);
  h(480, X_3, X_R);
  h(744, 180.4, X_R);
  h(Y_BOT, X_L, X_R, 1.5);

  // Vertical rules
  v(X_L, Y_TOP, Y_BOT);
  v(X_R, Y_TOP, Y_BOT);
  v(X_3, Y_TOP, Y_BOT, 0.9);
  v(X_2, 120, 336);
  v(203.9, 168, 192);  v(545.9, 168, 192);   // state
  v(117.5, 192, 216);  v(467.8, 192, 216);   // zip | telephone
  v(216.5, 384, 432);                        // 14 | 15, 17 | 17a
  v(232.9, 408, 432);  v(248.4, 408, 432);
  v(457.8, 468, 480);                        // 22 code | original ref
  [86.5, 150.9, 173.9, 195.5, 247.9, 338.4, 438.9, 467.9, 482.8, 503.8].forEach((x) => v(x, 504, 672));
  v(180.4, 672, Y_BOT);
  v(286, 672, 696);  v(455.9, 672, 696);  v(524.4, 672, 696);
  v(263.9, 744, Y_BOT);  v(458.1, 744, Y_BOT);

  // Dotted dividers inside fields
  dashV(259.4, 132, 143);  dashV(281.6, 132, 143);          // 3 MM|DD|YY
  dashV(418.4, 252, 263);  dashV(439.4, 252, 263);          // 11a
  dashV(51, 396, 407);  dashV(72, 396, 407);  dashV(130, 396, 407); // 14
  dashV(44.8, 420, 431);                                   // 17 qualifier | name
  dashV(319, 458, 468);  dashV(332.4, 458, 468);            // 21 ICD indicator
  for (let i = 0; i < LINES_PER_PAGE; i++) {
    const y1 = 540 + i * 24;
    [43.4, 64.4, 107.4, 130.2, 273.6, 295, 316.4, 421].forEach((x) => dashV(x, y1, y1 + 12));
  }
  dashV(436.4, 684, 696);  dashV(508, 684, 696);            // 28, 29 dollars | cents

  // Tick boxes
  [1, 8, 15, 24, 31, 39, 45].forEach((c) => tick(c, 10));   // 1
  tick(42, 12);  tick(47, 12);                              // 3 sex
  [33, 38, 42, 47].forEach((c) => tick(c, 14));             // 6
  yesNo(35, 41, 22);  yesNo(35, 41, 24);  yesNo(35, 41, 26); // 10a-c
  tick(68, 22);  tick(75, 22);                              // 11a sex
  yesNo(52, 57, 28);                                        // 11d
  yesNo(52, 57, 38);                                        // 20
  tick(17, 58);  tick(19, 58);                              // 25
  yesNo(38, 43, 58);                                        // 27

  // Labels. Each sits in the top line of its box; the data prints in the line below.
  const top = 6.3; // label baseline below a box's top rule
  ['1.  MEDICARE', 'MEDICAID', 'TRICARE', 'CHAMPVA', 'GROUP PLAN', 'FECA', 'OTHER']
    .forEach((t, i) => label(t, colX([1, 8, 15, 24, 31, 39, 45][i]), 96 + top));
  label('1a. INSURED\'S I.D. NUMBER', 378, 96 + top);
  label('(For Program in Item 1)', 520, 96 + top);
  label('2. PATIENT\'S NAME (Last Name, First Name, Middle Initial)', 27, 120 + top);
  label('3. PATIENT\'S BIRTH DATE', 233, 120 + top);
  label('SEX', 334, 120 + top);
  label('MM', 245, 131, 4.5);  label('DD', 267, 131, 4.5);  label('YY', 294, 131, 4.5);
  label('M', 313, 140);  label('F', 350, 140);
  label('4. INSURED\'S NAME (Last Name, First Name, Middle Initial)', 378, 120 + top);
  label('5. PATIENT\'S ADDRESS (No., Street)', 27, 144 + top);
  label('6. PATIENT RELATIONSHIP TO INSURED', 233, 144 + top);
  label('Self', 243, 164);  label('Spouse', 272, 164);  label('Child', 305, 164);  label('Other', 340, 164);
  label('7. INSURED\'S ADDRESS (No., Street)', 378, 144 + top);
  label('CITY', 27, 168 + top);  label('STATE', 206, 168 + top);
  label('8. RESERVED FOR NUCC USE', 233, 168 + top);
  label('CITY', 378, 168 + top);  label('STATE', 548, 168 + top);
  label('ZIP CODE', 27, 192 + top);  label('TELEPHONE (Include Area Code)', 120, 192 + top);
  label('(', 122, 213.5, 10);  label(')', 150.5, 213.5, 10);
  label('ZIP CODE', 378, 192 + top);  label('TELEPHONE (Include Area Code)', 470, 192 + top);
  label('(', 482, 213.5, 10);  label(')', 510.5, 213.5, 10);
  label('9. OTHER INSURED\'S NAME (Last Name, First Name, Middle Initial)', 27, 216 + top);
  label('10. IS PATIENT\'S CONDITION RELATED TO:', 233, 216 + top);
  label('11. INSURED\'S POLICY GROUP OR FECA NUMBER', 378, 216 + top);
  label('a. OTHER INSURED\'S POLICY OR GROUP NUMBER', 27, 240 + top);
  label('a. EMPLOYMENT? (Current or Previous)', 233, 240 + top);
  label('a. INSURED\'S DATE OF BIRTH', 378, 240 + top);  label('SEX', 535, 240 + top);
  label('MM', 403, 251, 4.5);  label('DD', 425, 251, 4.5);  label('YY', 452, 251, 4.5);
  label('M', 500, 260);  label('F', 551, 260);
  label('b. RESERVED FOR NUCC USE', 27, 264 + top);
  label('b. AUTO ACCIDENT?', 233, 264 + top);  label('PLACE (State)', 338, 264 + top);
  doc.setLineWidth(0.4);
  doc.line(340, 281, 340, 286);  doc.line(340, 286, 360, 286);  doc.line(360, 281, 360, 286);
  label('b. OTHER CLAIM ID (Designated by NUCC)', 378, 264 + top);
  label('c. RESERVED FOR NUCC USE', 27, 288 + top);
  label('c. OTHER ACCIDENT?', 233, 288 + top);
  label('c. INSURANCE PLAN NAME OR PROGRAM NAME', 378, 288 + top);
  label('d. INSURANCE PLAN NAME OR PROGRAM NAME', 27, 312 + top);
  label('10d. CLAIM CODES (Designated by NUCC)', 233, 312 + top);
  label('d. IS THERE ANOTHER HEALTH BENEFIT PLAN?', 378, 312 + top);
  label('If yes, complete items 9, 9a, and 9d.', 460, 332);
  label('12. PATIENT\'S OR AUTHORIZED PERSON\'S SIGNATURE  I authorize the release of any medical or other information necessary', 27, 336 + top);
  label('to process this claim. I also request payment of government benefits either to myself or to the party who accepts assignment below.', 36, 336 + top + 6);
  label('SIGNED', 27, 381);  h(382.2, 61, 240, 0.4);
  label('DATE', 259, 381);  h(382.2, 277, 370, 0.4);
  label('13. INSURED\'S OR AUTHORIZED PERSON\'S SIGNATURE  I authorize', 378, 336 + top);
  label('payment of medical benefits to the undersigned physician or supplier for', 387, 336 + top + 6);
  label('services described below.', 387, 336 + top + 12);
  label('SIGNED', 392, 381);  h(382.2, 417, 588, 0.4);
  label('14. DATE OF CURRENT ILLNESS, INJURY, or PREGNANCY (LMP)', 27, 384 + top);
  label('MM', 36, 395.5, 4.5);  label('DD', 58, 395.5, 4.5);  label('YY', 80, 395.5, 4.5);  label('QUAL.', 112, 405);
  label('15. OTHER DATE', 219, 384 + top);
  label('16. DATES PATIENT UNABLE TO WORK IN CURRENT OCCUPATION', 378, 384 + top);
  label('17. NAME OF REFERRING PROVIDER OR OTHER SOURCE', 27, 408 + top);
  label('17a.', 219, 417);  label('17b.', 219, 429);  label('NPI', 235, 429);
  doc.setLineWidth(0.3);
  doc.setLineDashPattern([2, 1.5], 0);
  doc.line(216.5, 420, X_3, 420);
  doc.setLineDashPattern([], 0);
  label('18. HOSPITALIZATION DATES RELATED TO CURRENT SERVICES', 378, 408 + top);
  label('19. ADDITIONAL CLAIM INFORMATION (Designated by NUCC)', 27, 432 + top);
  label('20. OUTSIDE LAB?', 378, 432 + top);  label('$ CHARGES', 480, 432 + top);
  label('21. DIAGNOSIS OR NATURE OF ILLNESS OR INJURY   Relate A-L to service line below (24E)', 27, 456 + top);
  label('ICD Ind.', 296, 466);
  'ABCDEFGHIJKL'.split('').forEach((letter, i) => {
    const c = [3, 16, 29, 42][i % 4];
    const ln = 40 + Math.floor(i / 4);
    label(`${letter}.`, colX(c) - 11, lineY(ln));
    doc.setLineWidth(0.4);
    doc.line(colX(c) - 3, lineY(ln) - 5, colX(c) - 3, lineY(ln) + 1.6);
    doc.line(colX(c) - 3, lineY(ln) + 1.6, colX(c) + 49, lineY(ln) + 1.6);
  });
  label('22. RESUBMISSION', 378, 456 + top);  label('CODE', 387, 456 + top + 5.5);
  label('ORIGINAL REF. NO.', 470, 456 + top + 5.5);
  label('23. PRIOR AUTHORIZATION NUMBER', 378, 480 + top);
  label('24. A.     DATE(S) OF SERVICE', 27, 504 + top);
  label('From', 48, 517);  label('To', 113, 517);
  [29, 50, 72, 93, 115, 137].forEach((x, i) => label(['MM', 'DD', 'YY'][i % 3], x, 525, 4.5));
  label('B.', 159, 504 + top);  label('PLACE OF', 152.5, 517, 4.2);  label('SERVICE', 153.5, 524, 4.2);
  label('C.', 181, 504 + top);  label('EMG', 179, 524, 4.5);
  label('D. PROCEDURES, SERVICES, OR SUPPLIES', 199, 504 + top);
  label('(Explain Unusual Circumstances)', 215, 517, 4.5);
  label('CPT/HCPCS', 203, 525, 4.5);  label('MODIFIER', 282, 525, 4.5);
  label('E.', 353, 504 + top);  label('DIAGNOSIS', 344, 517, 4.5);  label('POINTER', 346, 524, 4.5);
  label('F.', 404, 504 + top);  label('$ CHARGES', 393, 524, 4.5);
  label('G.', 450, 504 + top);  label('DAYS OR', 443, 517, 4.2);  label('UNITS', 446, 524, 4.2);
  label('H.', 472, 504 + top);  label('EPSDT', 469, 517, 3.6);
  label('I.', 491, 504 + top);  label('ID. QUAL.', 484, 524, 3.8);
  label('J.', 545, 504 + top);  label('RENDERING PROVIDER ID. #', 513, 524, 4.5);
  for (let i = 0; i < LINES_PER_PAGE; i++) {
    label(String(i + 1), 13, 548 + i * 24, 11);
    label('NPI', 487, 549 + i * 24, 4.5);
    doc.setLineWidth(0.3);
    doc.setLineDashPattern([2, 1.5], 0);
    doc.line(482.8, 540 + i * 24, X_R, 540 + i * 24);
    doc.setLineDashPattern([], 0);
  }
  label('25. FEDERAL TAX I.D. NUMBER', 27, 672 + top);  label('SSN  EIN', 140, 672 + top);
  label('26. PATIENT\'S ACCOUNT NO.', 183, 672 + top);
  label('27. ACCEPT ASSIGNMENT?', 289, 672 + top);
  label('28. TOTAL CHARGE', 378, 672 + top);  label('$', 379, 693, 7);
  label('29. AMOUNT PAID', 459, 672 + top);  label('$', 459, 693, 7);
  label('30. Rsvd for NUCC Use', 527, 672 + top);
  label('31. SIGNATURE OF PHYSICIAN OR SUPPLIER', 27, 696 + top);
  label('INCLUDING DEGREES OR CREDENTIALS', 36, 696 + top + 5.5);
  label('(I certify that the statements on the reverse', 36, 696 + top + 11, 4.5);
  label('apply to this bill and are made a part thereof.)', 36, 696 + top + 16, 4.5);
  label('SIGNED', 27, 753.5);  label('DATE', 135, 753.5);
  label('32. SERVICE FACILITY LOCATION INFORMATION', 183, 696 + top);
  label('a.', 183, 752.5);  label('b.', 266, 752.5);
  label('33. BILLING PROVIDER INFO & PH #', 378, 696 + top);
  label('(', 489, 705.5, 10);  label(')', 517, 705.5, 10);
  label('a.', 378, 752.5);  label('b.', 460, 752.5);
}

// ── Alignment test page (for the pre-printed form) ──

export function generateAlignmentTestPage(options: Partial<CMS1500Options> = {}): string {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const dx = opts.offsetX;
  const dy = opts.offsetY;

  // Instructions sit in the blank carrier area at the top right of the form.
  doc.setFont('Courier', 'normal');
  doc.setTextColor(0, 0, 0);
  doc.setFontSize(7.5);
  [
    'CMS-1500 ALIGNMENT TEST - PRINT ON A RED FORM',
    'EACH X SHOULD SIT INSIDE ITS BOX. THE 8S SHOULD SIT',
    'IN THE DATE, CHARGE AND NPI SPACES OF LINES 1 AND 6.',
    'IF THEY ARE OFF, CHANGE THE OFFSETS IN SETTINGS:',
    'X MOVES RIGHT, Y MOVES DOWN. 7 POINTS = 1/10 INCH.',
    `OFFSETS NOW: X ${dx}  Y ${dy}`,
  ].forEach((t, i) => doc.text(t, 300, 26 + i * 9));

  doc.setFontSize(DATA_FONT_SIZE);
  const put = (col: number, line: number, text: string) => doc.text(text, colX(col) + dx, lineY(line) + dy);

  [1, 8, 15, 24, 31, 39, 45].forEach((c) => put(c, 10, 'X'));       // 1
  put(50, 10, '1A INSURED ID');
  put(1, 12, '2 PATIENT NAME');
  put(31, 12, '88 88 8888');  put(42, 12, 'X');  put(47, 12, 'X');   // 3
  [33, 38, 42, 47].forEach((c) => put(c, 14, 'X'));                  // 6
  put(35, 22, 'X');  put(41, 22, 'X');                               // 10a
  put(52, 28, 'X');  put(57, 28, 'X');                               // 11d
  put(1, 36, 'DN');  put(4, 36, '17 REFERRING NAME');  put(33, 36, '8888888888');
  put(42, 39, '0');
  [3, 16, 29, 42].forEach((c) => put(c, 40, 'A12345'));
  [0, 5].forEach((row) => {
    const ln = SVC_FIRST_LINE + row * 2;
    put(1, ln, '88 88 88 88 88 88');
    put(19, ln, '88');  put(25, ln, '88888');
    put(33, ln, '88 88 88 88');
    put(45, ln, 'A');
    put(50, ln, '88888888');
    put(59, ln, '888');
    put(68, ln, '8888888888');
  });
  put(1, 58, '888888888');  put(17, 58, 'X');  put(19, 58, 'X');     // 25
  put(38, 58, 'X');  put(43, 58, 'X');                               // 27
  put(51, 58, '888888888');                                          // 28
  put(1, 62, '31 SIGNATURE');
  put(23, 60, '32 FACILITY NAME');  put(24, 63, '8888888888');
  put(50, 60, '33 BILLING PROVIDER');  put(51, 63, '8888888888');

  // Corner marks: these should touch the corners of the form's outer border.
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  const corner = (x: number, y: number, sx: number, sy: number) => {
    doc.line(x + dx, y + dy, x + dx + 10 * sx, y + dy);
    doc.line(x + dx, y + dy, x + dx, y + dy + 10 * sy);
  };
  corner(X_L, Y_TOP, 1, 1);
  corner(X_R, Y_TOP, -1, 1);
  corner(X_L, Y_BOT, 1, -1);
  corner(X_R, Y_BOT, -1, -1);

  return doc.output('datauristring').split(',')[1];
}

// ── Data Assembly ──

interface AssembleParams {
  client: any;
  practice: any;
  notes: any[];
  /** Fee schedule rows, to split a visit's charge between its codes. */
  fees?: ClaimFee[];
  /** The clinician's name and credentials for item 31 (Settings > Signature). */
  signer?: { name?: string; credentials?: string };
  /**
   * The group's NPI, when the practice bills as a group (Settings > Provider Information).
   * It goes in item 33a; the clinician's own NPI (practice.npi) stays in item 24J.
   */
  groupNpi?: string;
}

// Medicare wants the referring provider's first and last name only, as in PECOS.
const NAME_TITLES = /^(DR|DOCTOR)\s+|\s+(MD|DO|NP|FNP|DNP|ARNP|APRN|PA|PA-C|PAC|MBBS|PHD|DPM|DDS|DMD|OD|DC)$/;

function stripTitles(name: string): string {
  let out = noPunct(name);
  for (let i = 0; i < 3; i++) out = out.replace(NAME_TITLES, '').trim();
  return out;
}

/**
 * Assemble the form's data from the client, the practice and the signed visits.
 */
export function assembleCMS1500Data({ client, practice, notes, fees = [], signer, groupNpi }: AssembleParams): CMS1500Data {
  const insuranceType = claimInsuranceType(client);
  // Billing provider (33a) is the group when there is one, otherwise the clinician.
  const ownNpi = digits(practice?.npi || '');
  const groupNpiDigits = digits(groupNpi || '');
  const billingNpi = groupNpiDigits.length === 10 ? groupNpiDigits : ownNpi;
  // Who treated (24J). A visit is stamped with the practice's NPI when it is written; if that
  // was the group's number (typed in before there was a box for it), use the clinician's own:
  // a group is never the treating provider.
  const renderingNpiFor = (note: any) => {
    const stamped = digits(note?.rendering_provider_npi || '');
    return stamped && stamped !== groupNpiDigits ? stamped : ownNpi;
  };
  const medicare = insuranceType === 'medicare';

  // Diagnoses: primary first, then the secondary ones
  let secondaryDx: Array<{ code: string }> = [];
  try {
    secondaryDx = JSON.parse(client.secondary_dx || '[]');
  } catch {
    secondaryDx = [];
  }
  const diagnoses = [client.primary_dx_code, ...secondaryDx.map((d: any) => d?.code)].filter(Boolean).slice(0, 12);

  // Service lines: one per code, in date order. A visit without a code is left off.
  const serviceLines: CMS1500ServiceLine[] = [];
  const placesUsed = new Set<string>();
  for (const note of notes) {
    const cptLines = noteCptLines(note);
    if (cptLines.length === 0) continue;
    const charges = splitVisitCharge(note, cptLines, fees);
    const modifiers = claimModifiers(note, client);

    let pointers: number[] = [];
    try {
      pointers = JSON.parse(note.diagnosis_pointers || '[1]');
    } catch {
      pointers = [1];
    }
    let pointerStr = (Array.isArray(pointers) ? pointers : [1])
      .filter((p) => Number.isInteger(p) && p >= 1 && p <= diagnoses.length)
      .map((p) => String.fromCharCode(64 + p))
      .join('') || 'A';
    // Medicare: one reference letter per line (item 24E)
    if (medicare) pointerStr = pointerStr.slice(0, 1);

    const pos = String(note.place_of_service || '11');
    placesUsed.add(pos);
    cptLines.forEach((cpt, i) => {
      serviceLines.push({
        date: dateParts(note.date_of_service),
        placeOfService: pos,
        cptCode: cpt.code,
        modifiers,
        diagnosisPointers: pointerStr,
        chargeCents: Math.round((charges[i] || 0) * 100),
        units: String(cpt.units || 1),
        renderingNpi: renderingNpiFor(note),
      });
    });
  }

  const relMap: Record<string, 'self' | 'spouse' | 'child' | 'other'> = {
    '18': 'self', '01': 'spouse', '19': 'child', '20': 'other', '21': 'other', 'G8': 'other',
  };
  const isSelf = client.subscriber_relationship === '18' || !client.subscriber_relationship;
  const sharesAddress = client.subscriber_relationship === '01' || client.subscriber_relationship === '19';
  const patientAddress: CMS1500Address = {
    name: '', address: client.address || '', city: client.city || '', state: client.state || '', zip: client.zip || '',
  };
  const blankAddress: CMS1500Address = { name: '', address: '', city: '', state: '', zip: '' };
  const patientName = `${client.last_name || ''}, ${client.first_name || ''}`;

  // Item 32: where the service was given. A named facility wins; home visits use the
  // patient's home; otherwise the practice's own address.
  const practiceAddress: CMS1500Address = {
    name: practice?.name || '', address: practice?.address || '', city: practice?.city || '', state: practice?.state || '', zip: practice?.zip || '',
  };
  const allHome = placesUsed.size === 1 && placesUsed.has('12');
  // 32a is only for an outside facility's NPI, never the billing provider's own.
  let serviceFacility = practiceAddress;
  let serviceFacilityNpi = '';
  if (client.service_facility_name) {
    serviceFacility = { ...blankAddress, name: client.service_facility_name };
    serviceFacilityNpi = client.service_facility_npi || '';
  } else if (allHome) {
    serviceFacility = { ...patientAddress, name: 'PATIENT HOME' };
  }

  // Item 31 is the clinician's own name and credentials. With no name on file it is left empty
  // for a signature by hand: the practice's name is not a signature. Pre-flight flags it.
  const signerName = String(signer?.name || '').trim();
  const signature = signerName
    ? [signerName, String(signer?.credentials || '')].join(' ').replace(/[\s,]+/g, ' ').trim()   // 'MS, CCC-SLP' prints without the comma
    : '';
  const taxId = String(practice?.tax_id || '').trim();

  return {
    payerName: client.insurance_payer || '',
    insuranceType,
    // Medicare number: no dashes or spaces
    insuredId: medicare ? alnum(client.insurance_member_id) : client.insurance_member_id || '',
    patientName,
    patientDob: dateParts(client.dob),
    patientSex: client.gender === 'M' || client.gender === 'F' ? client.gender : '',
    // Medicare primary: items 4, 6, 7 and 11a-11d stay blank and item 11 says NONE
    insuredName: medicare ? '' : isSelf ? patientName : `${client.subscriber_last_name || ''}, ${client.subscriber_first_name || ''}`,
    patientAddress,
    patientPhone: client.phone || '',
    patientRelationship: medicare ? '' : relMap[client.subscriber_relationship] || 'self',
    // There is no separate address for the insured yet. A spouse or parent nearly always
    // shares the patient's address, so it is used for them; anyone else is left blank.
    insuredAddress: !medicare && (isSelf || sharesAddress) ? patientAddress : blankAddress,
    insuredPhone: !medicare && isSelf ? client.phone || '' : '',
    employmentRelated: client.employment_related === 'Y',
    autoAccident: client.auto_accident === 'Y',
    autoAccidentState: client.auto_accident === 'Y' ? client.auto_accident_state || '' : '',
    otherAccident: client.other_accident === 'Y',
    insuredGroupNumber: medicare ? 'NONE' : client.insurance_group || '',
    insuredDob: medicare ? null : dateParts(isSelf ? client.dob : client.subscriber_dob),
    insuredSex: !medicare && isSelf && (client.gender === 'M' || client.gender === 'F') ? client.gender : '',
    insurancePlanName: medicare ? '' : client.insurance_payer || '',
    // No second insurance is recorded yet, so a commercial claim answers NO; Medicare leaves it blank
    otherHealthPlan: medicare ? null : false,
    patientSignature: client.patient_signature_source === 'SOF' ? 'SIGNATURE ON FILE' : '',
    insuredSignature: client.insured_signature_source === 'SOF' ? 'SIGNATURE ON FILE' : '',
    dateOfIllness: dateParts(client.onset_date),
    // Medicare does not use the qualifier; other payers want 431 (onset)
    dateOfIllnessQualifier: medicare ? '' : client.onset_qualifier || '431',
    referringProvider: medicare ? stripTitles(client.referring_physician || '') : client.referring_physician || '',
    referringProviderQualifier: client.referring_physician_qualifier || 'DN',
    referringProviderNpi: client.referring_npi || '',
    additionalClaimInfo: client.additional_claim_info || '',
    diagnoses,
    priorAuthNumber: client.prior_auth_number || '',
    serviceLines,
    federalTaxId: taxId,
    // 123-45-6789 is a Social Security number; anything else is treated as an EIN
    federalTaxIdType: /^\d{3}-\d{2}-\d{4}$/.test(taxId) ? 'SSN' : 'EIN',
    patientAccountNumber: String(client.id ?? ''),
    acceptAssignment: client.claim_accept_assignment !== 'N',
    providerSignature: signature,
    providerSignatureDate: todayParts(),
    serviceFacility,
    serviceFacilityNpi,
    billingProvider: practiceAddress,
    billingProviderPhone: practice?.phone || '',
    billingProviderNpi: billingNpi,
  };
}
