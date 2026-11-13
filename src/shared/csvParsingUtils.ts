/**
 * csvParsingUtils.ts — Pure utility functions for CSV payment import.
 * Shared between main process (parsing) and renderer (previews).
 */

import type { PaymentMethod } from './types';

// ── Amount Parsing ──

/** Strip $, commas, whitespace. Handle (123.45) and -$45.00 as negative. */
export function parseAmount(raw: string): number | null {
  if (!raw || typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;

  // Detect parenthesized negatives: (123.45) → -123.45
  const isParens = s.startsWith('(') && s.endsWith(')');
  if (isParens) s = s.slice(1, -1);

  // Strip currency symbols, commas, spaces
  s = s.replace(/[$\s,]/g, '');

  // Handle empty after stripping
  if (!s) return null;

  const num = parseFloat(s);
  if (isNaN(num)) return null;

  return isParens ? -Math.abs(num) : num;
}

// ── Date Parsing ──

const DATE_FORMATS: { regex: RegExp; parse: (m: RegExpMatchArray) => string | null }[] = [
  // YYYY-MM-DD (ISO)
  {
    regex: /^(\d{4})-(\d{1,2})-(\d{1,2})$/,
    parse: (m) => toISO(parseInt(m[1]), parseInt(m[2]), parseInt(m[3])),
  },
  // YYYY/MM/DD
  {
    regex: /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/,
    parse: (m) => toISO(parseInt(m[1]), parseInt(m[2]), parseInt(m[3])),
  },
  // MM/DD/YYYY or M/D/YYYY
  {
    regex: /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/,
    parse: (m) => toISO(parseInt(m[3]), parseInt(m[1]), parseInt(m[2])),
  },
  // MM-DD-YYYY
  {
    regex: /^(\d{1,2})-(\d{1,2})-(\d{4})$/,
    parse: (m) => toISO(parseInt(m[3]), parseInt(m[1]), parseInt(m[2])),
  },
  // MM/DD/YY or M/D/YY
  {
    regex: /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/,
    parse: (m) => {
      const yy = parseInt(m[3]);
      const year = yy < 50 ? 2000 + yy : 1900 + yy;
      return toISO(year, parseInt(m[1]), parseInt(m[2]));
    },
  },
  // Month DD, YYYY (e.g., "January 15, 2025")
  {
    regex: /^(\w+)\s+(\d{1,2}),?\s*(\d{4})$/,
    parse: (m) => {
      const month = MONTH_MAP[m[1].toLowerCase()];
      if (!month) return null;
      return toISO(parseInt(m[3]), month, parseInt(m[2]));
    },
  },
];

const MONTH_MAP: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function toISO(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function matchDateFormats(s: string): string | null {
  for (const fmt of DATE_FORMATS) {
    const m = s.match(fmt.regex);
    if (m) {
      const result = fmt.parse(m);
      if (result) return result;
    }
  }
  return null;
}

/** Try multiple date formats, return YYYY-MM-DD or null.
 *  Payment exports often carry a time too ("11/12/2026 10:30 AM", "2026-11-12T15:30:00Z",
 *  "2026-11-12 15:30:00") — if the whole value doesn't parse, retry with the time stripped. */
export function parseDate(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;

  const direct = matchDateFormats(s);
  if (direct) return direct;

  const withoutTime = s.match(/^(.+?)[\sT,]+\d{1,2}:\d{2}/);
  if (withoutTime) return matchDateFormats(withoutTime[1].trim().replace(/,$/, ''));
  return null;
}

/** Detect the most likely date format label from sample values */
export function detectDateFormat(samples: string[]): string {
  const valid = samples.filter(s => s && s.trim());
  if (valid.length === 0) return 'Unknown';

  // Check what patterns match most samples
  const labels = ['YYYY-MM-DD', 'YYYY/MM/DD', 'MM/DD/YYYY', 'MM-DD-YYYY', 'MM/DD/YY', 'Month DD, YYYY'];
  let bestIdx = 0;
  let bestCount = 0;

  for (let i = 0; i < DATE_FORMATS.length; i++) {
    let count = 0;
    for (const s of valid) {
      const m = s.trim().match(DATE_FORMATS[i].regex);
      if (m && DATE_FORMATS[i].parse(m)) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      bestIdx = i;
    }
  }

  return bestCount > 0 ? labels[bestIdx] : 'Unknown';
}

// ── Name Utilities ──

/** Normalize a name for matching: trim, lowercase, collapse whitespace */
export function normalizeName(raw: string): string {
  if (!raw) return '';
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Split "Last, First" into { first, last }, or "First Last" format */
export function splitName(raw: string): { first: string; last: string } {
  if (!raw) return { first: '', last: '' };
  const s = raw.trim();

  // Handle "Last, First" format
  if (s.includes(',')) {
    const parts = s.split(',').map(p => p.trim());
    return { first: parts[1] || '', last: parts[0] || '' };
  }

  // Handle "First Last" or "First Middle Last"
  const parts = s.split(/\s+/);
  if (parts.length === 1) return { first: parts[0], last: '' };
  return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
}

// ── Payment Method Inference ──

const METHOD_MAP: Array<{ keywords: string[]; method: PaymentMethod }> = [
  { keywords: ['visa', 'mastercard', 'amex', 'american express', 'discover', 'credit card', 'credit', 'debit', 'card'], method: 'card' },
  { keywords: ['check', 'cheque', 'ach'], method: 'check' },
  { keywords: ['cash'], method: 'cash' },
  { keywords: ['insurance', 'ins'], method: 'insurance' },
];

/** Infer PaymentMethod from CSV text */
export function inferPaymentMethod(raw: string): PaymentMethod {
  if (!raw) return 'other';
  const lower = raw.trim().toLowerCase();
  for (const entry of METHOD_MAP) {
    for (const kw of entry.keywords) {
      if (lower.includes(kw)) return entry.method;
    }
  }
  return 'other';
}

// ── Column Auto-Detection ──

const COLUMN_PATTERNS: Record<string, string[]> = {
  date: ['date', 'payment date', 'payment_date', 'transaction date', 'transaction_date', 'trans date', 'trans_date', 'pmt date'],
  amount: ['amount', 'total', 'payment amount', 'payment_amount', 'sum', 'payment', 'net', 'charge'],
  clientName: ['client', 'client name', 'client_name', 'patient', 'patient name', 'patient_name', 'customer', 'customer name', 'customer_name', 'name', 'full name', 'full_name'],
  method: ['method', 'payment method', 'payment_method', 'payment type', 'payment_type', 'type', 'tender type', 'tender_type'],
  reference: ['reference', 'reference number', 'reference_number', 'ref', 'ref #', 'transaction id', 'transaction_id', 'trans id', 'confirmation', 'check number', 'check_number', 'id'],
  notes: ['notes', 'note', 'memo', 'description', 'comment', 'comments', 'details'],
};

/** Looser "header contains this phrase" matches, tried only when no exact match exists.
 *  Covers processor exports like Square ("Gross Sales", "Customer Name", "Card Brand"),
 *  Stripe ("Created date (UTC)", "Amount", "Description"), and bank/IvyPay reports. */
const COLUMN_CONTAINS: Record<string, string[]> = {
  date: ['payment date', 'transaction date', 'date', 'created', 'posted', 'paid on'],
  amount: ['amount', 'total collected', 'gross', 'total', 'paid', 'net', 'payment'],
  clientName: ['customer name', 'client name', 'patient name', 'payer', 'customer', 'client', 'patient', 'cardholder', 'name'],
  method: ['payment method', 'method', 'card brand', 'tender', 'payment type', 'source'],
  reference: ['transaction id', 'reference', 'confirmation', 'check', 'receipt', 'invoice'],
  notes: ['description', 'memo', 'note', 'comment', 'details'],
};

/** Is this cell text a recognizable payment-export column name? Used to find the header row. */
export function isKnownHeader(cell: string): boolean {
  const h = cell.trim().toLowerCase();
  if (!h) return false;
  if (Object.values(COLUMN_PATTERNS).some(list => list.includes(h))) return true;
  if (['first name', 'last name', 'first_name', 'last_name', 'time', 'status', 'email', 'fee', 'fees'].includes(h)) return true;
  // Short phrase containing a strong keyword ("Created date (UTC)", "Gross Sales")
  return h.length <= 30 && /\b(date|amount|gross|customer|client|patient|transaction|method|memo|description|reference)\b/.test(h);
}

/** Spreadsheet-style column letter: 0 → A, 25 → Z, 26 → AA. */
export function columnLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const looksLikeValue = (c: string) => parseAmount(c) !== null || parseDate(c) !== null;

/**
 * Find which row holds the column headers. Many exports put a title ("Transaction Report"),
 * a date range, or blank lines above the real header row.
 *   1. First row (within the first 25) with ≥2 recognizable column names.
 *   2. Else first row that is about as wide as the data and mostly text, not numbers/dates.
 *   3. Else -1: the file has no header row (every row is data) → columns get letter names.
 */
export function detectHeaderRow(rows: string[][]): number {
  const scan = rows.slice(0, 25);
  const filled = (r: string[]) => r.filter(c => c && c.trim()).length;

  for (let i = 0; i < scan.length; i++) {
    if (scan[i].filter(isKnownHeader).length >= 2) return i;
  }

  const maxCols = Math.max(0, ...scan.map(filled));
  for (let i = 0; i < scan.length; i++) {
    const cells = scan[i].filter(c => c && c.trim());
    if (cells.length < 2 || cells.length < Math.ceil(maxCols * 0.6)) continue;
    const textCells = cells.filter(c => !looksLikeValue(c)).length;
    if (textCells / cells.length >= 0.7) return i;
  }
  return -1;
}

/**
 * Turn raw CSV rows (arrays of cells) into named headers + records, starting at the
 * detected header row. Blank headers become "Column C"; duplicate names get the letter
 * appended so every column stays selectable. Fully blank data rows are dropped.
 */
export function buildCSVTable(rawRows: string[][]): { headers: string[]; records: Record<string, string>[]; headerRowIndex: number } {
  if (rawRows.length === 0) return { headers: [], records: [], headerRowIndex: 0 };
  const headerRowIndex = detectHeaderRow(rawRows); // -1 = no header row
  const width = Math.max(...rawRows.slice(Math.max(headerRowIndex, 0)).map(r => r.length));
  const raw = headerRowIndex >= 0 ? rawRows[headerRowIndex] : [];

  const seen = new Set<string>();
  const headers: string[] = [];
  for (let i = 0; i < width; i++) {
    let h = (raw[i] || '').trim();
    if (!h) h = `Column ${columnLetter(i)}`;
    if (seen.has(h)) h = `${h} (${columnLetter(i)})`;
    seen.add(h);
    headers.push(h);
  }

  const records: Record<string, string>[] = [];
  for (const row of rawRows.slice(headerRowIndex + 1)) {
    if (!row.some(c => c && c.trim())) continue;
    const rec: Record<string, string> = {};
    headers.forEach((h, i) => { rec[h] = (row[i] ?? '').trim(); });
    records.push(rec);
  }
  return { headers, records, headerRowIndex };
}

/** Auto-detect column mappings from CSV headers, falling back to the values themselves
 *  (a column full of dates is the payment date; one full of $ amounts is the amount). */
export function autoDetectColumns(
  headers: string[],
  sampleRows: Record<string, string>[] = []
): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};
  const normalized = headers.map(h => h.trim().toLowerCase());
  const used = new Set<string>();
  const assign = (field: string, header: string) => { result[field] = header; used.add(header); };

  // Pass 1: exact header names
  for (const [field, patterns] of Object.entries(COLUMN_PATTERNS)) {
    for (const pattern of patterns) {
      const idx = normalized.indexOf(pattern);
      if (idx !== -1 && !result[field] && !used.has(headers[idx])) {
        assign(field, headers[idx]); // return original header casing
        break;
      }
    }
  }

  // If no exact match for clientName but we have separate first/last
  if (!result.clientName) {
    const firstIdx = normalized.findIndex(h => ['first name', 'first_name', 'fname', 'first'].includes(h));
    const lastIdx = normalized.findIndex(h => ['last name', 'last_name', 'lname', 'last'].includes(h));
    if (firstIdx !== -1) assign('clientFirstName', headers[firstIdx]);
    if (lastIdx !== -1) assign('clientLastName', headers[lastIdx]);
  }

  // Pass 2: header contains a known phrase (phrase order = priority)
  for (const [field, phrases] of Object.entries(COLUMN_CONTAINS)) {
    if (result[field]) continue;
    if (field === 'clientName' && result.clientFirstName && result.clientLastName) continue;
    for (const phrase of phrases) {
      const re = new RegExp(`\\b${phrase}\\b`);
      const idx = normalized.findIndex((h, i) => re.test(h) && !used.has(headers[i]));
      if (idx !== -1) { assign(field, headers[idx]); break; }
    }
  }

  // Pass 3: look at the values for the two required fields
  const samples = sampleRows.slice(0, 10);
  const share = (h: string, test: (v: string) => boolean) => {
    const vals = samples.map(r => (r[h] || '').trim()).filter(Boolean);
    return vals.length ? vals.filter(test).length / vals.length : 0;
  };
  if (!result.date && samples.length) {
    const h = headers.find(h => !used.has(h) && share(h, v => parseDate(v) !== null) >= 0.6);
    if (h) assign('date', h);
  }
  if (!result.amount && samples.length) {
    // Money-shaped only ($ sign or exactly 2 decimals) so ID/count columns aren't picked.
    const money = (v: string) => parseAmount(v) !== null && /\$|\.\d{2}\)?$/.test(v);
    const h = headers.find(h => !used.has(h) && share(h, money) >= 0.6);
    if (h) assign('amount', h);
  }

  return result;
}
