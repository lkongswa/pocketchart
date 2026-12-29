/**
 * A file dropped on a chart, sorted without questions.
 *
 * 1. What kind of document is it? Guessed from its name, the names of its fill-in boxes and any
 *    words that can be read off its first pages. When nothing says, it is filed as "Other" and the
 *    kind can be changed on its row.
 * 2. If it is a filled-in intake form, what did the patient type? The boxes are read back through
 *    the same box → chart field map that fills the blank form (see intakeAutofill.ts), and offered
 *    for the practice to check before anything is saved to the chart. Nothing here writes anything.
 *
 * A scanned or faxed page is a picture: it can be sorted by its file name only, and nothing can be
 * read back from it.
 */
import { guessChartField, humanizeFieldName, looksLikeMbi, type ChartFieldKey, type PdfFieldMap } from './intakeAutofill';
import type { ClientDocumentCategory } from './types';

export interface SortClues {
  fileName: string;
  /** Words read off the first pages ('' for a scan or a file that isn't a PDF). */
  text?: string;
  /** Names of the PDF's fill-in boxes. */
  fieldNames?: string[];
  /** True when its boxes are those of one of the practice's own intake forms. */
  matchesIntakeForm?: boolean;
}

export interface SortGuess {
  category: ClientDocumentCategory;
  /** What decided it, for the message shown after the drop. */
  from: 'name' | 'form' | 'words' | 'none';
}

// Order matters: the first kind that matches wins, so the more specific kinds come first.
const NAME_RULES: Array<[ClientDocumentCategory, RegExp]> = [
  ['good_faith_estimate', / (good faith|gfe) /],
  ['prior_authorization', / (prior auth\w*|preauth\w*|pre auth\w*|precert\w*|pre cert\w*|authorization|auth) /],
  ['recertification', / (recert\w*|re cert\w*) /],
  ['discharge_summary', / (discharge|dc summary) /],
  ['intake_form', / (intake|consent\w*|hipaa|privacy|new patient|new client|registration|patient info\w*|patient form\w*|release of info\w*|roi|financial policy|abn|advance beneficiary|questionnaire|case history) /],
  ['signed_poc', / (plan of care|poc|plan of treatment|cert|certification) /],
  ['physician_order', / (order|orders|referral|referrals|rx|script|prescription) /],
  ['correspondence', / (letter|correspondence|cover sheet|fax cover|memo) /],
];

// Words on the page are a weaker clue than the name (an intake packet mentions referrals and
// authorizations too), so these look for the phrases a document of that kind is headed with.
const TEXT_RULES: Array<[ClientDocumentCategory, RegExp]> = [
  ['good_faith_estimate', /good faith estimate/],
  ['intake_form', /(notice of privacy practices|consent (to|for) (treatment|evaluation|services)|patient (information|registration|intake)|intake (form|packet|questionnaire)|new (patient|client) (form|information|packet)|emergency contact|advance beneficiary notice|financial (policy|responsibility|agreement)|authorization (to|for) (release|disclos))/],
  ['prior_authorization', /(prior authorization|pre ?authorization|authorization (number|request|approval)|pre ?certification)/],
  ['discharge_summary', /discharge summary/],
  ['recertification', /recertification/],
  ['signed_poc', /(plan of care|plan of treatment|certification period|i certify (the|that))/],
  ['physician_order', /(physician.{0,3}s? orders?|referral (for|to)|evaluate and treat|eval and treat|order for (speech|physical|occupational|therapy))/],
];

/** Lower-case words separated by single spaces, with a space at each end so " word " matches whole words. */
const words = (s: string) => ` ${humanizeFieldName(s)} `;

/** Best guess of what kind of document a dropped file is. */
export function guessDocumentCategory(clues: SortClues): SortGuess {
  const name = words(String(clues.fileName || '').replace(/\.[A-Za-z0-9]{1,5}$/, ''));
  for (const [category, re] of NAME_RULES) if (re.test(name)) return { category, from: 'name' };

  if (clues.matchesIntakeForm) return { category: 'intake_form', from: 'form' };
  // A form with boxes for the patient's birth date and a signature or insurance is intake paperwork.
  const boxes = (clues.fieldNames || []).map(words);
  const hasBox = (re: RegExp) => boxes.some((b) => re.test(b));
  if (hasBox(/ (dob|birth|birthdate|date of birth) /) && hasBox(/ (sign\w*|insurance|medicare|emergency|address|phone) /)) {
    return { category: 'intake_form', from: 'form' };
  }

  const text = String(clues.text || '').toLowerCase().replace(/\s+/g, ' ').slice(0, 20000);
  if (text.trim()) for (const [category, re] of TEXT_RULES) if (re.test(text)) return { category, from: 'words' };

  return { category: 'other', from: 'none' };
}

/**
 * Whether a dropped PDF is one of the practice's own forms: most of that form's boxes are in it
 * (a packet that had other pages added still counts; a different form that shares "Name" doesn't).
 */
export function sharesFormBoxes(droppedNames: string[], formNames: string[]): boolean {
  if (formNames.length < 3) return false;
  const dropped = new Set(droppedNames);
  const shared = formNames.filter((n) => dropped.has(n)).length;
  return shared / formNames.length >= 0.6;
}

// ── Reading a filled-in intake form back into the chart ──

/** The chart columns an intake form can update. Names and the diagnosis are the practice's own and stay as they are. */
export type IntakeColumn =
  | 'dob' | 'gender' | 'phone' | 'email' | 'address' | 'city' | 'state' | 'zip'
  | 'referral_source' | 'insurance_payer' | 'insurance_member_id' | 'insurance_group'
  | 'referring_physician' | 'onset_date';

export const INTAKE_COLUMN_LABELS: Record<IntakeColumn, string> = {
  dob: 'Date of birth',
  gender: 'Gender',
  phone: 'Phone',
  email: 'Email',
  address: 'Street address',
  city: 'City',
  state: 'State',
  zip: 'ZIP',
  referral_source: 'How they heard about you',
  insurance_payer: 'Insurance',
  insurance_member_id: 'Insurance member ID',
  insurance_group: 'Insurance group number',
  referring_physician: 'Referring physician',
  onset_date: 'Onset date',
};

const COLUMN_ORDER = Object.keys(INTAKE_COLUMN_LABELS) as IntakeColumn[];

export interface IntakeAnswer {
  column: IntakeColumn;
  label: string;
  /** What will be saved (dates as YYYY-MM-DD, gender as M/F). */
  value: string;
  /** The same thing as a person would read it. */
  shown: string;
  /** What the chart has now, as a person would read it ('' when blank). */
  current: string;
  /** Ticked to start with: only when the chart is blank and the answer needs no judgement. */
  preselected: boolean;
  /** A caution to show next to it. */
  note?: string;
}

const tidy = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** "3/7/1950", "03-07-50", "1950-03-07" → "1950-03-07" ('' when it isn't a real date). */
export function parseTypedDate(raw: string): string {
  const s = tidy(raw);
  let y = 0, m = 0, d = 0;
  let hit = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (hit) { y = +hit[1]; m = +hit[2]; d = +hit[3]; }
  else if ((hit = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})$/.exec(s))) {
    m = +hit[1]; d = +hit[2]; y = +hit[3];
    // A two-digit year is this century only if that isn't in the future.
    if (hit[3].length === 2) { const now = new Date().getFullYear(); y += 2000; if (y > now) y -= 100; }
  } else return '';
  const date = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return '';
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const showDate = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[2]}/${m[3]}/${m[1]}` : tidy(iso); };

function parseGender(raw: string): string {
  const s = tidy(raw).toLowerCase();
  if (/^(m|male|man)$/.test(s)) return 'M';
  if (/^(f|female|woman)$/.test(s)) return 'F';
  return '';
}
const showGender = (g: string) => (g === 'M' ? 'Male' : g === 'F' ? 'Female' : g === 'U' ? 'Unknown' : tidy(g));

/** "Springfield, IL 62704" → its parts (null when it doesn't read that way). */
function parseCityStateZip(raw: string): { city: string; state: string; zip: string } | null {
  const hit = /^(.+?),?\s+([A-Za-z]{2})\.?,?\s+(\d{5}(?:-\d{4})?)$/.exec(tidy(raw));
  return hit ? { city: hit[1].replace(/,$/, '').trim(), state: hit[2].toUpperCase(), zip: hit[3] } : null;
}

type Found = Partial<Record<IntakeColumn, { value: string; note?: string; careful?: boolean }>>;

/** One box's answer → the chart column(s) it belongs in. */
function place(key: ChartFieldKey, raw: string, out: Found, chartPayer: string): void {
  const v = tidy(raw);
  if (!v) return;
  const put = (column: IntakeColumn, value: string, extra?: { note?: string; careful?: boolean }) => {
    if (value && !out[column]) out[column] = { value, ...extra };
  };
  switch (key) {
    case 'dob': put('dob', parseTypedDate(v)); break;
    case 'gender': put('gender', parseGender(v)); break;
    case 'phone': if (v.replace(/\D/g, '').length >= 7) put('phone', v); break;
    case 'email': if (/^\S+@\S+\.\S+$/.test(v)) put('email', v); break;
    case 'referral_source': put('referral_source', v); break;
    case 'address': put('address', v); break;
    case 'city': put('city', v); break;
    case 'state': put('state', v.length === 2 ? v.toUpperCase() : v); break;
    case 'zip': if (/^\d{5}(-\d{4})?$/.test(v)) put('zip', v); break;
    case 'city_state_zip': {
      const p = parseCityStateZip(v);
      if (p) { put('city', p.city); put('state', p.state); put('zip', p.zip); }
      break;
    }
    case 'full_address': {
      const cut = v.indexOf(',');
      const p = cut > 0 ? parseCityStateZip(v.slice(cut + 1)) : null;
      if (p) { put('address', v.slice(0, cut).trim()); put('city', p.city); put('state', p.state); put('zip', p.zip); }
      break;
    }
    case 'medicare_number':
      if (looksLikeMbi(v)) {
        put('insurance_member_id', v.toUpperCase());
        if (!tidy(chartPayer)) put('insurance_payer', 'Medicare');
      }
      break;
    case 'insurance_payer': put('insurance_payer', v); break;
    case 'insurance_member_id': put('insurance_member_id', v); break;
    case 'insurance_group': put('insurance_group', v); break;
    case 'referring_physician': put('referring_physician', v, { careful: true }); break;
    case 'referring_physician_full':
      // This box is filled with "name · clinic, address · phone"; a patient writes their own doctor here.
      put('referring_physician', v.split(' · ')[0].trim(), { careful: true, note: 'The form asks for their doctor, who may not be the one who referred them.' });
      break;
    case 'onset_date': put('onset_date', parseTypedDate(v), { careful: true }); break;
    case 'onset_month_year': {
      const hit = /^(\d{1,2})[-/. ](\d{4})$/.exec(v);
      if (hit && +hit[1] >= 1 && +hit[1] <= 12) {
        put('onset_date', `${hit[2]}-${hit[1].padStart(2, '0')}-01`, { careful: true, note: 'The form gives a month and year only, so the 1st is used.' });
      }
      break;
    }
    default: break; // names and the diagnosis are never taken from the form
  }
}

const same = (column: IntakeColumn, a: string, b: string) => {
  const digits = (s: string) => s.replace(/\D/g, '');
  if (column === 'phone') return digits(a).slice(-10) === digits(b).slice(-10);
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return flat(a) === flat(b);
};

/**
 * What a filled-in form says that the chart doesn't already say.
 *
 * `boxValues` is box name → what is typed in it. `map` is the practice's checked map for this form
 * when there is one; boxes it doesn't cover are guessed from their names.
 */
export function readIntakeAnswers(
  boxValues: Record<string, string>,
  client: Partial<Record<IntakeColumn, string | null>>,
  map?: PdfFieldMap | null,
): IntakeAnswer[] {
  const found: Found = {};
  for (const [box, raw] of Object.entries(boxValues || {})) {
    const key = map && box in map ? map[box] : guessChartField(box);
    if (key) place(key, raw, found, String(client.insurance_payer || ''));
  }
  const answers: IntakeAnswer[] = [];
  for (const column of COLUMN_ORDER) {
    const hit = found[column];
    if (!hit) continue;
    const current = tidy(client[column]);
    if (same(column, hit.value, current)) continue;
    const show = (v: string) => (column === 'dob' || column === 'onset_date' ? showDate(v) : column === 'gender' ? showGender(v) : v);
    answers.push({
      column,
      label: INTAKE_COLUMN_LABELS[column],
      value: hit.value,
      shown: show(hit.value),
      current: current ? show(current) : '',
      preselected: !current && !hit.careful,
      note: hit.note,
    });
  }
  return answers;
}
