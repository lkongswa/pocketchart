/**
 * 2027 speech-language pathology treatment codes
 *
 * Effective 2027-01-01, CPT 92507 (individual speech/language treatment, untimed)
 * is deleted from the CPT code set and replaced by five pairs of timed codes:
 * a base code for the first 30 minutes plus an add-on for each additional
 * 15 minutes. Medicare also added HCPCS G0903, an untimed, once-per-day
 * individual treatment code for patients age 21 and under, which cannot be
 * billed with the ten CPT codes.
 *
 * Unchanged: 92508 (group), 92526 (swallowing/oral function), the eval codes.
 *
 * Private payers and Medicaid choose their own adoption dates, so 92507 stays
 * selectable — the app only shows a notice, it never removes or rewrites it.
 *
 * NOT CONFIRMED as of 2026-12-09 (NCCI edits expected early 2027):
 *   - the minimum minutes needed to bill a base code or an add-on
 *   - whether more than one base code may be billed on the same day
 * Nothing in this file (or in the unit check that uses it) may block on those.
 */

/** First date of service the 2027 codes apply to (ISO date, compares as a string). */
export const SLP_2027_EFFECTIVE_DATE = '2027-01-01';

/** The code the 2027 set replaces. Kept selectable; never removed. */
export const RETIRED_SLP_TREATMENT_CODE = '92507';

/** Untimed, once per day, Medicare, age 21 and under. */
export const SLP_2027_UNTIMED_CODE = 'G0903';
export const SLP_2027_UNTIMED_MAX_AGE = 21;

export const SLP_BASE_MINUTES = 30;
export const SLP_ADD_ON_MINUTES = 15;

export interface SlpTimedPair {
  /** First 30 minutes */
  base: string;
  /** Each additional 15 minutes */
  addOn: string;
  /** Short plain-language name, e.g. "Language treatment" */
  label: string;
  /** One or two words for tight spaces, e.g. "language" */
  short: string;
}

export const SLP_2027_PAIRS: SlpTimedPair[] = [
  { base: '92654', addOn: '92655', label: 'Fluency treatment', short: 'fluency' },
  { base: '92656', addOn: '92657', label: 'Speech sound treatment', short: 'speech sound' },
  { base: '92658', addOn: '92659', label: 'Language treatment', short: 'language' },
  { base: '92660', addOn: '92661', label: 'Speech sound + language treatment', short: 'speech sound + language' },
  { base: '92662', addOn: '92663', label: 'Voice/resonance treatment', short: 'voice/resonance' },
];

const norm = (code: string | null | undefined) => (code || '').trim().toUpperCase();

const PAIR_BY_BASE = new Map(SLP_2027_PAIRS.map((p) => [p.base, p]));
const PAIR_BY_ADD_ON = new Map(SLP_2027_PAIRS.map((p) => [p.addOn, p]));

/** The pair a code belongs to (as base or add-on), or undefined. */
export function slpPairFor(code: string): SlpTimedPair | undefined {
  const c = norm(code);
  return PAIR_BY_BASE.get(c) || PAIR_BY_ADD_ON.get(c);
}

export function isSlp2027BaseCode(code: string): boolean {
  return PAIR_BY_BASE.has(norm(code));
}

export function isSlp2027AddOnCode(code: string): boolean {
  return PAIR_BY_ADD_ON.has(norm(code));
}

/** Any of the ten timed codes (base or add-on). G0903 is not one of them. */
export function isSlp2027TimedCode(code: string): boolean {
  return slpPairFor(code) !== undefined;
}

// ── Fee schedule entries ──

export interface SlpFeeEntry {
  cpt_code: string;
  description: string;
  default_units: number;
  /** Placeholder price for a brand-new install — the practice sets its own. */
  amount: number;
  /** 1 = timed, 0 = service-based (matches fee_schedule.is_timed) */
  is_timed: number;
  kind: 'base' | 'add_on' | 'untimed';
}

/** Placeholder prices for new installs. Not Medicare rates. */
export const SLP_2027_DEFAULT_BASE_AMOUNT = 75;
export const SLP_2027_DEFAULT_ADD_ON_AMOUNT = 38;

/** The ten timed codes plus G0903, in the order they should be listed. */
export const SLP_2027_FEE_ENTRIES: SlpFeeEntry[] = [
  ...SLP_2027_PAIRS.flatMap((p): SlpFeeEntry[] => [
    {
      cpt_code: p.base, description: `${p.label}, first 30 min`,
      default_units: 1, amount: SLP_2027_DEFAULT_BASE_AMOUNT, is_timed: 1, kind: 'base',
    },
    {
      cpt_code: p.addOn, description: `${p.label}, each additional 15 min (add-on to ${p.base})`,
      default_units: 1, amount: SLP_2027_DEFAULT_ADD_ON_AMOUNT, is_timed: 1, kind: 'add_on',
    },
  ]),
  {
    cpt_code: SLP_2027_UNTIMED_CODE,
    description: 'Speech/language treatment, untimed, once per day (Medicare, age 21 and under)',
    default_units: 1, amount: SLP_2027_DEFAULT_BASE_AMOUNT, is_timed: 0, kind: 'untimed',
  },
];

/**
 * Starting price for a 2027 code on an install that already has its own 92507
 * price: base codes and G0903 copy it, add-ons get half. Without one, the
 * new-install placeholder is used.
 */
export function slpFeeAmountFrom92507(entry: SlpFeeEntry, current92507Amount: number | null | undefined): number {
  const own = Number(current92507Amount);
  if (!own || own <= 0 || !isFinite(own)) return entry.amount;
  return entry.kind === 'add_on' ? Math.round((own / 2) * 100) / 100 : own;
}

// ── Date-of-service helpers ──

/** True when the visit date is on or after 2027-01-01. Blank/garbage dates → false. */
export function isOnOrAfterSlp2027(dateOfService: string | null | undefined): boolean {
  const d = (dateOfService || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= SLP_2027_EFFECTIVE_DATE;
}

/** Example code for "e.g." placeholders: 92507 before 2027, the language base code after. */
export function exampleSlpTreatmentCode(dateOfService?: string | null): string {
  return isOnOrAfterSlp2027(dateOfService) ? '92658' : RETIRED_SLP_TREATMENT_CODE;
}

/** "fluency 92654 / +92655; speech sound 92656 / +92657; …" */
export function slpReplacementCodeList(): string {
  return SLP_2027_PAIRS.map((p) => `${p.short} ${p.base} / +${p.addOn}`).join('; ');
}

export interface RetiredSlpCodeNotice {
  /** One sentence: what happened */
  message: string;
  /** What to use instead, and that 92507 still works here */
  guidance: string;
}

/**
 * Non-blocking notice for 92507 on a visit dated 2027-01-01 or later.
 * Returns null for any other code or an earlier date.
 */
export function retiredSlpCodeNotice(
  code: string | null | undefined,
  dateOfService: string | null | undefined,
): RetiredSlpCodeNotice | null {
  if (norm(code) !== RETIRED_SLP_TREATMENT_CODE || !isOnOrAfterSlp2027(dateOfService)) return null;
  return {
    message: '92507 was retired from CPT on January 1, 2027, and some payers no longer accept it for visits on or after that date.',
    guidance:
      `Replacement codes (first 30 min / each additional 15 min): ${slpReplacementCodeList()}. ` +
      `Medicare also has ${SLP_2027_UNTIMED_CODE} (untimed, once per day, age ${SLP_2027_UNTIMED_MAX_AGE} and under). ` +
      'Private payers and Medicaid set their own switch dates, so check with the payer. You can still use 92507 here.',
  };
}

/** The notice for the first 92507 line on a visit, if any. */
export function retiredSlpCodeNoticeForLines(
  lines: Array<{ code?: string | null }>,
  dateOfService: string | null | undefined,
): RetiredSlpCodeNotice | null {
  for (const l of lines) {
    const n = retiredSlpCodeNotice(l?.code, dateOfService);
    if (n) return n;
  }
  return null;
}

/** Whole years of age on a given date. Null when either date is missing or unreadable. */
export function ageOnDate(dob: string | null | undefined, onDate: string | null | undefined): number | null {
  const b = (dob || '').slice(0, 10);
  const d = (onDate || '').slice(0, 10);
  const re = /^(\d{4})-(\d{2})-(\d{2})$/;
  const mb = re.exec(b);
  const md = re.exec(d);
  if (!mb || !md) return null;
  let age = Number(md[1]) - Number(mb[1]);
  if (`${md[2]}-${md[3]}` < `${mb[2]}-${mb[3]}`) age -= 1;
  return age >= 0 ? age : null;
}

// ── Suggestion from session minutes ──

export interface SlpUnitSuggestion {
  base: string;
  addOn: string;
  /** Add-on units that fit as FULL 15-minute blocks after the first 30 minutes */
  addOnUnits: number;
  /** "92658 ×1 + 92659 ×1" */
  text: string;
}

/**
 * What a session of N minutes fits in full blocks: the base code once, plus one
 * add-on per complete 15 minutes past 30. Partial blocks are never counted,
 * because the minimum time for an add-on has not been published.
 */
export function suggestSlpUnits(baseCode: string, totalMinutes: number): SlpUnitSuggestion | null {
  const pair = PAIR_BY_BASE.get(norm(baseCode));
  if (!pair || !(totalMinutes > 0)) return null;
  const addOnUnits = Math.max(0, Math.floor((totalMinutes - SLP_BASE_MINUTES) / SLP_ADD_ON_MINUTES));
  const text = addOnUnits > 0 ? `${pair.base} ×1 + ${pair.addOn} ×${addOnUnits}` : `${pair.base} ×1`;
  return { base: pair.base, addOn: pair.addOn, addOnUnits, text };
}

/**
 * CPT lines with a base code set to 1 unit and its add-on set to `addOnUnits`.
 * The add-on row is inserted right after the base row when it isn't there yet;
 * `addOnUnits` of 0 leaves an existing add-on row alone (this never removes a line).
 * Returns the lines unchanged when the base code isn't on the note.
 */
export function withSlpAddOnUnits<T extends { code: string; units: number }>(
  lines: T[],
  baseCode: string,
  addOnUnits: number,
): Array<T | { code: string; units: number }> {
  const pair = PAIR_BY_BASE.get(norm(baseCode));
  if (!pair) return lines;
  const baseIdx = lines.findIndex((l) => norm(l.code) === pair.base);
  if (baseIdx < 0) return lines;
  const out: Array<T | { code: string; units: number }> = lines.map((l, i) => (i === baseIdx ? { ...l, units: 1 } : l));
  if (addOnUnits <= 0) return out;
  const addOnIdx = out.findIndex((l) => norm(l.code) === pair.addOn);
  if (addOnIdx >= 0) {
    out[addOnIdx] = { ...out[addOnIdx], units: addOnUnits };
  } else {
    out.splice(baseIdx + 1, 0, { code: pair.addOn, units: addOnUnits });
  }
  return out;
}
