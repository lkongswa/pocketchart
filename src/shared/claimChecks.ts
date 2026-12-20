/**
 * Claim rules shared by the paper claim form (main process) and the check that runs
 * on screen before a claim is made. Pure functions: no database, no window.
 *
 * Sources: Medicare Claims Processing Manual ch. 26 s.10.4 (items 1-33) and ch. 5 s.20
 * (therapy modifiers); NUCC 1500 Instruction Manual v13.0.
 */

export type ClaimInsuranceType = 'medicare' | 'medicaid' | 'tricare' | 'champva' | 'group' | 'feca' | 'other';

const CLAIM_INSURANCE_TYPES: readonly ClaimInsuranceType[] = ['medicare', 'medicaid', 'tricare', 'champva', 'group', 'feca', 'other'];

// A payer whose name has "Medicare" in it but which is a private plan (Medicare Advantage,
// a supplement, a carrier's own product). Those are billed like commercial insurance.
const NOT_ORIGINAL_MEDICARE = /advantage|replacement|supplement|medigap|\bhmo\b|\bppo\b|\bpffs\b|part c\b|aetna|humana|united|\buhc\b|anthem|blue|cross|shield|cigna|kaiser|wellcare|molina|health ?net|\bscan\b|alignment|devoted|clover|centene|optum|aarp|regence|oscar|bright|caresource|medicaid|medi-?cal/i;

/**
 * Which box to tick in item 1. There is no field for this on the client yet, so it is read
 * from the payer's name: "Medicare", "Medicare Part B", "Noridian Medicare" and the like are
 * Original Medicare; "Aetna Medicare" or "Medicare Advantage" are not.
 */
export function claimInsuranceType(client: any): ClaimInsuranceType {
  const explicit = String(client?.insurance_type || '').toLowerCase() as ClaimInsuranceType;
  if (CLAIM_INSURANCE_TYPES.includes(explicit)) return explicit;
  const payer = String(client?.insurance_payer || '');
  if (/medicare/i.test(payer) && !NOT_ORIGINAL_MEDICARE.test(payer)) return 'medicare';
  if (/medicaid|medi-?cal\b/i.test(payer)) return 'medicaid';
  if (/tricare/i.test(payer)) return 'tricare';
  if (/champva/i.test(payer)) return 'champva';
  if (/\bfeca\b|black lung/i.test(payer)) return 'feca';
  return String(client?.insurance_group || '').trim() ? 'group' : 'other';
}

/** The modifier Medicare wants on every therapy code, by the client's discipline. */
export function therapyModifierFor(discipline: string | undefined | null): 'GN' | 'GP' | 'GO' | null {
  if (discipline === 'ST') return 'GN';
  if (discipline === 'PT') return 'GP';
  if (discipline === 'OT') return 'GO';
  return null;
}

export interface ClaimCptLine {
  code: string;
  units: number;
}

export interface ClaimFee {
  cpt_code: string;
  amount: number;
  effective_date?: string | null;
}

/** The billing codes on a visit, in the order they were entered. */
export function noteCptLines(note: any): ClaimCptLine[] {
  let lines: any[] = [];
  try {
    lines = JSON.parse(note?.cpt_codes || '[]');
  } catch {
    lines = [];
  }
  if (!Array.isArray(lines)) lines = [];
  let out = lines
    .map((l) => ({ code: String(l?.code || '').trim().toUpperCase(), units: Number(l?.units) || 1 }))
    .filter((l) => l.code);
  if (out.length === 0 && note?.cpt_code) {
    out = [{ code: String(note.cpt_code).trim().toUpperCase(), units: Number(note.units) || 1 }];
  }
  return out;
}

/** The modifiers on a visit (they apply to every code on it). */
export function noteModifiers(note: any): string[] {
  try {
    const mods = JSON.parse(note?.cpt_modifiers || '[]');
    return Array.isArray(mods) ? mods.map((m) => String(m || '').trim().toUpperCase()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

const THERAPY_MODIFIERS = ['GN', 'GO', 'GP'];

/** Adds the discipline's own modifier (GN for speech) unless one of the three is already there. */
export function withTherapyModifier(mods: string[], discipline: string | undefined | null): string[] {
  const own = therapyModifierFor(discipline);
  return own && !mods.some((m) => THERAPY_MODIFIERS.includes(m.trim().toUpperCase())) ? [own, ...mods] : mods;
}

/**
 * The modifiers a visit goes out with on a claim. Medicare wants the therapy one on every line, so
 * a visit signed without it gets it here and the signed note does not have to be amended.
 */
export function claimModifiers(note: any, client: any): string[] {
  const mods = noteModifiers(note);
  return claimInsuranceType(client) === 'medicare' ? withTherapyModifier(mods, client?.discipline) : mods;
}

function feeCents(code: string, units: number, fees: ClaimFee[]): number {
  const match = fees
    .filter((f) => String(f.cpt_code || '').trim().toUpperCase() === code)
    .sort((a, b) => String(b.effective_date || '').localeCompare(String(a.effective_date || '')))[0];
  return match && match.amount ? Math.round(match.amount * units * 100) : 0;
}

/** What the fee schedule says a visit with these codes costs, in dollars (0 when no code has a fee). */
export function visitFeeTotal(lines: ClaimCptLine[], fees: ClaimFee[] = []): number {
  const cents = lines.reduce((sum, l) => sum + feeCents(String(l.code || '').trim().toUpperCase(), Number(l.units) || 1, fees), 0);
  return cents / 100;
}

/**
 * The charge for each code on a visit, in dollars. A visit stores one total, so a visit with
 * two codes has to be split: by the fee schedule when it adds up to the visit's total,
 * otherwise in proportion (by fee, or by units when a fee is missing). The lines always add
 * up to the visit's total. A visit with no total falls back to the fee schedule.
 */
export function splitVisitCharge(note: any, lines: ClaimCptLine[], fees: ClaimFee[] = []): number[] {
  if (lines.length === 0) return [];
  const byFee = lines.map((l) => feeCents(l.code, l.units, fees));
  const total = Math.round((Number(note?.charge_amount) || 0) * 100);
  if (total <= 0) return byFee.map((c) => c / 100);
  if (lines.length === 1) return [total / 100];
  const allPriced = byFee.every((c) => c > 0);
  if (allPriced && byFee.reduce((a, b) => a + b, 0) === total) return byFee.map((c) => c / 100);
  const weights = allPriced ? byFee : lines.map((l) => Math.max(1, l.units));
  const weightSum = weights.reduce((a, b) => a + b, 0);
  let left = total;
  return weights.map((w, i) => {
    const share = i === weights.length - 1 ? left : Math.round((total * w) / weightSum);
    left -= share;
    return share / 100;
  });
}

export interface VisitClaimIssue {
  noteId: number;
  date: string;
  severity: 'fail' | 'warn';
  message: string;
}

/**
 * Problems with the visits themselves (the client-level check cannot see these).
 * `fail` means the payer is likely to send the claim back.
 */
export function checkVisitsForClaim(client: any, notes: any[], fees: ClaimFee[] = []): VisitClaimIssue[] {
  const issues: VisitClaimIssue[] = [];
  const medicare = claimInsuranceType(client) === 'medicare';
  const therapyMod = therapyModifierFor(client?.discipline);
  for (const note of notes || []) {
    const base = { noteId: Number(note.id), date: String(note.date_of_service || '') };
    const lines = noteCptLines(note);
    if (lines.length === 0) {
      issues.push({ ...base, severity: 'warn', message: 'No billing code, so this visit is left off the claim.' });
      continue;
    }
    const charges = splitVisitCharge(note, lines, fees);
    const unpriced = lines.filter((_, i) => !(charges[i] > 0)).map((l) => l.code);
    if (unpriced.length > 0) {
      issues.push({
        ...base,
        severity: 'fail',
        message: `No charge for ${unpriced.join(', ')}. Open the visit and enter the charge, or add the code to your fee schedule.`,
      });
    }
    const mods = claimModifiers(note, client);
    if (medicare && therapyMod && !mods.includes(therapyMod)) {
      issues.push({
        ...base,
        severity: 'fail',
        message: `This visit has ${mods.filter((m) => THERAPY_MODIFIERS.includes(m)).join(' and ')} instead of ${therapyMod}. Open the visit and change it to ${therapyMod}.`,
      });
    }
    if (mods.length > 4) {
      issues.push({ ...base, severity: 'warn', message: 'More than 4 modifiers. Only the first 4 fit on the claim.' });
    }
  }
  return issues;
}

/** A Medicare number (MBI) is 11 letters and digits once dashes and spaces are taken out. */
export function looksLikeMbi(memberId: string | undefined | null): boolean {
  return /^[0-9A-Z]{11}$/.test(String(memberId || '').toUpperCase().replace(/[\s-]/g, ''));
}
