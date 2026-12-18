/**
 * 8-Minute Rule Validation Engine
 *
 * CMS Medicare billing guideline (April 2000) that determines how therapists
 * calculate billable units for time-based CPT codes.
 *
 * Core rule: Each time-based CPT code = 15 minutes of direct treatment.
 * Minimum 8 minutes required to bill 1 unit.
 * Units calculated from TOTAL timed minutes across all time-based services.
 *
 * Applies to: PT, OT, SLP (ST)
 * Does NOT apply to: MFT (uses service-based codes like 90834, 90837)
 *
 * The 2027 speech-language treatment codes (92654–92663) are timed too, but in
 * a different shape: a 30-minute base code plus 15-minute add-ons. They are NOT
 * counted as 15-minute units here and never block signing — see
 * checkSlp2027Units() at the bottom of this file.
 */

import {
  SLP_2027_PAIRS,
  SLP_2027_UNTIMED_CODE,
  SLP_2027_UNTIMED_MAX_AGE,
  SLP_2027_EFFECTIVE_DATE,
  SLP_BASE_MINUTES,
  SLP_ADD_ON_MINUTES,
  RETIRED_SLP_TREATMENT_CODE,
  isSlp2027TimedCode,
  isOnOrAfterSlp2027,
  ageOnDate,
} from './slpCodes2027';

// ── Timed CPT codes (subject to 8-minute rule) ──
// These require direct, one-on-one patient contact, billed in 15-minute units

export const TIMED_CPT_CODES = new Set([
  '97110', // Therapeutic Exercise
  '97112', // Neuromuscular Re-Education
  '97116', // Gait Training
  '97140', // Manual Therapy
  '97530', // Therapeutic Activities
  '97533', // Sensory Integration Techniques
  '97535', // Self-Care/Home Management Training
  '97537', // Community/Work Reintegration Training
  '97542', // Wheelchair Management
  '97750', // Physical Performance Test or Measurement
  '97032', // Electrical Stimulation (Attended/Manual)
  '97033', // Iontophoresis
  '97034', // Contrast Baths
  '97035', // Ultrasound
  '97036', // Hubbard Tank
  '97129', // Cognitive Function Intervention, first 15 min
  '97130', // Cognitive Function Intervention, add-on 15 min
]);

// ── Untimed (service-based) CPT codes — NOT subject to 8-minute rule ──
// These are billed as 1 unit regardless of time spent

export const UNTIMED_CPT_CODES = new Set([
  '97161', // PT Evaluation — Low Complexity
  '97162', // PT Evaluation — Moderate Complexity
  '97163', // PT Evaluation — High Complexity
  '97164', // PT Re-Evaluation
  '97165', // OT Evaluation — Low Complexity
  '97166', // OT Evaluation — Moderate Complexity
  '97167', // OT Evaluation — High Complexity
  '97168', // OT Re-Evaluation
  '92521', // SLP Evaluation — Fluency
  '92522', // SLP Evaluation — Language
  '92523', // SLP Evaluation — Language + Speech
  '92524', // SLP Evaluation — Voice
  '97010', // Hot/Cold Packs
  '97014', // Electrical Stimulation (Unattended)
  'G0283', // Electrical Stimulation (Unattended) — Medicare specific
  '97150', // Group Therapy
  '92507', // Speech/Language Treatment, individual (untimed: one unit per session; retired from CPT 2027-01-01)
  '92526', // Swallowing/Oral Function Treatment (untimed: one unit per session)
  '92508', // Speech/Language Treatment (Group)
  'G0903', // Speech/Language Treatment, individual, once per day (Medicare, age 21 and under; from 2027)
  '92610', // Swallowing Function Evaluation
  '92609', // AAC Device Therapeutic Service (untimed, service-based)
  '92618', // AAC Device Re-Evaluation (untimed, service-based)
]);

// Disciplines that use the 8-minute rule
export const EIGHT_MIN_RULE_DISCIPLINES = new Set(['PT', 'OT', 'ST']);

/**
 * Check if a CPT code is a timed (time-based) code subject to the 8-minute rule.
 * Returns true for known timed codes, false for known untimed codes.
 * For unknown codes, defaults to false (conservative — won't flag unknown codes).
 */
export function isTimedCode(cptCode: string): boolean {
  return TIMED_CPT_CODES.has(cptCode.trim().toUpperCase());
}

/**
 * Check if the 8-minute rule applies to a given discipline.
 * MFT is excluded — they use service-based codes (90834, 90837, etc.)
 */
export function appliesTo(discipline: string): boolean {
  return EIGHT_MIN_RULE_DISCIPLINES.has(discipline.toUpperCase());
}

/**
 * CMS 8-Minute Rule Unit Chart
 *
 * | Total Timed Minutes | Maximum Billable Units |
 * |---------------------|-----------------------|
 * | < 8 minutes         | 0 units (cannot bill) |
 * | 8–22 minutes        | 1 unit                |
 * | 23–37 minutes       | 2 units               |
 * | 38–52 minutes       | 3 units               |
 * | 53–67 minutes       | 4 units               |
 * | 68–82 minutes       | 5 units               |
 * | 83–97 minutes       | 6 units               |
 * | 98–112 minutes      | 7 units               |
 * | 113–127 minutes     | 8 units               |
 *
 * Formula: maxUnits = floor((totalMinutes - 8) / 15) + 1 (when >= 8)
 */
export function getMaxUnits(totalTimedMinutes: number): number {
  if (totalTimedMinutes < 8) return 0;
  return Math.floor((totalTimedMinutes - 8) / 15) + 1;
}

export interface CptLineInput {
  code: string;
  units: number;
}

export interface EightMinuteRuleResult {
  /** Whether the billed units comply (overbilling = false) */
  valid: boolean;
  /** Maximum billable timed units for the given minutes */
  maxTimedUnits: number;
  /** Total timed units the therapist billed */
  billedTimedUnits: number;
  /** Total untimed (service-based) units */
  untimedUnits: number;
  /**
   * Minutes described by 2027 speech-language codes on the note (30 per base
   * code + 15 per add-on unit). These lines are not 15-minute units, so they
   * are left out of billedTimedUnits and never cause an overbilling error.
   */
  slpDescribedMinutes: number;
  /** Total treatment minutes from time-in/time-out */
  totalMinutes: number;
  /** Whether the therapist is potentially underbilling */
  underbilling: boolean;
  /** How many units over/under */
  unitDifference: number;
  /** Human-readable message (null if everything matches) */
  message: string | null;
  /** 'error' for overbilling, 'warning' for underbilling, null for match */
  severity: 'error' | 'warning' | null;
}

/**
 * Level 1 Validation: Total unit cap check
 *
 * Compares total timed units billed against total treatment time.
 * This is the "minimum viable" validation that catches overbilling.
 *
 * Note: Uses total session time (time-in to time-out) as proxy for total timed minutes.
 * This is conservative — the session may include untimed service time, which means
 * the overbilling check is slightly lenient (safe direction for the therapist).
 *
 * 2027 speech-language codes (30-minute base + 15-minute add-ons) are skipped
 * here: the overbilling cap still uses the whole session (lenient, as above),
 * and the underbilling hint only looks at the minutes those codes leave over.
 *
 * @param cptLines - Array of CPT code lines with codes and units
 * @param totalMinutes - Total session minutes (from time-in/time-out)
 */
export function validateEightMinuteRule(
  cptLines: CptLineInput[],
  totalMinutes: number,
): EightMinuteRuleResult {
  // Separate timed and untimed codes
  let billedTimedUnits = 0;
  let untimedUnits = 0;

  for (const line of cptLines) {
    const code = line.code?.trim();
    if (!code || code.length < 4) continue;

    if (isSlp2027TimedCode(code)) {
      continue; // 30-minute base / 15-minute add-on — handled by checkSlp2027Units
    } else if (isTimedCode(code)) {
      billedTimedUnits += line.units;
    } else {
      untimedUnits += line.units;
    }
  }

  const slpDescribedMinutes = slp2027DescribedMinutes(cptLines);

  // If no timed codes, nothing to validate
  if (billedTimedUnits === 0) {
    return {
      valid: true,
      maxTimedUnits: 0,
      billedTimedUnits: 0,
      untimedUnits,
      slpDescribedMinutes,
      totalMinutes,
      underbilling: false,
      unitDifference: 0,
      message: null,
      severity: null,
    };
  }

  const maxTimedUnits = getMaxUnits(totalMinutes);
  const unitDifference = billedTimedUnits - maxTimedUnits;

  // Overbilling — BLOCKING
  if (billedTimedUnits > maxTimedUnits) {
    if (totalMinutes < 8) {
      return {
        valid: false,
        maxTimedUnits,
        billedTimedUnits,
        untimedUnits,
        slpDescribedMinutes,
        totalMinutes,
        underbilling: false,
        unitDifference,
        message: `Cannot bill timed units for less than 8 minutes of treatment. You documented ${totalMinutes} minutes.`,
        severity: 'error',
      };
    }
    return {
      valid: false,
      maxTimedUnits,
      billedTimedUnits,
      untimedUnits,
      slpDescribedMinutes,
      totalMinutes,
      underbilling: false,
      unitDifference,
      message: `${totalMinutes} minutes of timed services supports ${maxTimedUnits} unit(s). You billed ${billedTimedUnits} unit(s). Reduce by ${unitDifference} unit(s) to comply with the 8-minute rule.`,
      severity: 'error',
    };
  }

  // Underbilling — WARNING (non-blocking)
  // Minutes already described by 2027 speech-language codes aren't spare time,
  // so the hint only counts what they leave over.
  const minutesForTimedUnits = Math.max(0, totalMinutes - slpDescribedMinutes);
  const supportedUnits = slpDescribedMinutes > 0 ? getMaxUnits(minutesForTimedUnits) : maxTimedUnits;
  if (billedTimedUnits < supportedUnits) {
    return {
      valid: true,
      maxTimedUnits,
      billedTimedUnits,
      untimedUnits,
      slpDescribedMinutes,
      totalMinutes,
      underbilling: true,
      unitDifference: billedTimedUnits - supportedUnits,
      message: slpDescribedMinutes > 0
        ? `You may be underbilling. ${minutesForTimedUnits} minutes beyond the speech-language codes supports up to ${supportedUnits} unit(s) of 15-minute codes, but you billed ${billedTimedUnits}.`
        : `You may be underbilling. ${totalMinutes} minutes supports up to ${maxTimedUnits} unit(s), but you billed ${billedTimedUnits}.`,
      severity: 'warning',
    };
  }

  // Perfect match
  return {
    valid: true,
    maxTimedUnits,
    billedTimedUnits,
    untimedUnits,
    slpDescribedMinutes,
    totalMinutes,
    underbilling: false,
    unitDifference: 0,
    message: null,
    severity: null,
  };
}

/**
 * Calculate treatment minutes from time-in/time-out strings (HH:MM format)
 */
export function calculateTreatmentMinutes(timeIn: string, timeOut: string): number {
  if (!timeIn || !timeOut) return 0;
  const [inH, inM] = timeIn.split(':').map(Number);
  const [outH, outM] = timeOut.split(':').map(Number);
  const inMinutes = inH * 60 + inM;
  const outMinutes = outH * 60 + outM;
  const diff = outMinutes - inMinutes;
  return diff > 0 ? diff : 0;
}

/**
 * Format a summary line for the real-time indicator on the note form.
 * Returns null if the 8-minute rule doesn't apply (no timed codes, or MFT).
 */
export function formatIndicatorSummary(result: EightMinuteRuleResult): {
  icon: '✅' | '❌' | '⚠️';
  text: string;
  color: 'green' | 'red' | 'amber';
} | null {
  if (result.billedTimedUnits === 0) return null;

  if (!result.valid) {
    return {
      icon: '❌',
      text: `8-Min Rule: ${result.billedTimedUnits} timed unit(s) billed, but ${result.totalMinutes} min only supports ${result.maxTimedUnits}`,
      color: 'red',
    };
  }

  if (result.underbilling) {
    const supported = result.billedTimedUnits - result.unitDifference;
    return {
      icon: '⚠️',
      text: result.slpDescribedMinutes > 0
        ? `8-Min Rule: ${result.billedTimedUnits} timed unit(s) billed — ${Math.max(0, result.totalMinutes - result.slpDescribedMinutes)} min beyond the speech-language codes supports up to ${supported}`
        : `8-Min Rule: ${result.billedTimedUnits} timed unit(s) billed — ${result.totalMinutes} min supports up to ${result.maxTimedUnits}`,
      color: 'amber',
    };
  }

  return {
    icon: '✅',
    text: `8-Min Rule: ${result.billedTimedUnits} timed unit(s) (max ${result.maxTimedUnits})${result.untimedUnits > 0 ? ` + ${result.untimedUnits} service-based` : ''}`,
    color: 'green',
  };
}

// ══════════════════════════════════════════════════════════════════════
// 2027 speech-language treatment codes — 30-minute base + 15-minute add-ons
// ══════════════════════════════════════════════════════════════════════

const UNCONFIRMED_NOTE = '(NCCI edits are expected in early 2027), so check with the payer';

function slpPairUnits(cptLines: CptLineInput[]) {
  const units = new Map<string, number>();
  for (const line of cptLines) {
    const code = line.code?.trim().toUpperCase();
    if (!code || code.length < 4) continue;
    units.set(code, (units.get(code) || 0) + (Number(line.units) || 0));
  }
  return {
    units,
    pairs: SLP_2027_PAIRS.map((pair) => ({
      pair,
      baseUnits: units.get(pair.base) || 0,
      addOnUnits: units.get(pair.addOn) || 0,
    })),
  };
}

/**
 * Minutes described by the 2027 speech-language codes on a note:
 * 30 for each base code present (once, whatever its units) + 15 per add-on unit.
 * An add-on with no base code describes nothing on its own.
 */
export function slp2027DescribedMinutes(cptLines: CptLineInput[]): number {
  return slpPairUnits(cptLines).pairs.reduce(
    (sum, p) => sum + (p.baseUnits > 0 ? SLP_BASE_MINUTES + p.addOnUnits * SLP_ADD_ON_MINUTES : 0),
    0,
  );
}

export interface Slp2027Warning {
  id:
    | 'slp_addon_without_base'
    | 'slp_base_units'
    | 'slp_time_short'
    | 'slp_time_mixed'
    | 'slp_time_unused'
    | 'slp_multiple_base'
    | 'slp_before_effective'
    | 'slp_g0903_with_timed'
    | 'slp_g0903_units'
    | 'slp_g0903_age';
  message: string;
}

export interface Slp2027CheckOptions {
  /** Visit date (YYYY-MM-DD) — for the "not in effect yet" and age checks */
  dateOfService?: string | null;
  /** Client date of birth (YYYY-MM-DD) — for the G0903 age check */
  clientDob?: string | null;
}

/**
 * Soft check for the 2027 speech-language codes against session minutes.
 *
 * EVERY result is a non-blocking warning. Two rules were not published when
 * this was written (2026-12-09) — the minimum minutes needed to bill a base
 * code or an add-on, and whether two base codes may be billed the same day —
 * so anything that touches them says so plainly instead of guessing.
 *
 * Time is compared in full blocks only: base = 30 minutes, add-on = 15.
 *   30 min → base ×1      45 min → base ×1 + add-on ×1      60 min → base ×1 + add-on ×2
 *
 * @param totalMinutes Session minutes; 0 or less skips the time comparisons.
 */
export function checkSlp2027Units(
  cptLines: CptLineInput[],
  totalMinutes: number,
  opts: Slp2027CheckOptions = {},
): Slp2027Warning[] {
  const warnings: Slp2027Warning[] = [];
  const { units, pairs } = slpPairUnits(cptLines);
  const used = pairs.filter((p) => p.baseUnits > 0 || p.addOnUnits > 0);
  const g0903Units = units.get(SLP_2027_UNTIMED_CODE) || 0;
  if (used.length === 0 && g0903Units === 0) return warnings;

  // ── Codes not in effect yet ──
  const dos = (opts.dateOfService || '').slice(0, 10);
  if (used.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(dos) && !isOnOrAfterSlp2027(dos)) {
    const codes = used.flatMap((p) => [p.baseUnits > 0 ? p.pair.base : '', p.addOnUnits > 0 ? p.pair.addOn : '']).filter(Boolean);
    warnings.push({
      id: 'slp_before_effective',
      message: `${codes.join(', ')} ${codes.length === 1 ? 'takes' : 'take'} effect ${SLP_2027_EFFECTIVE_DATE}, and this visit is dated before that. For earlier visits the individual treatment code is ${RETIRED_SLP_TREATMENT_CODE}.`,
    });
  }

  // ── Add-on without its base code ──
  for (const p of used) {
    if (p.addOnUnits > 0 && p.baseUnits === 0) {
      warnings.push({
        id: 'slp_addon_without_base',
        message: `${p.pair.addOn} is an add-on to ${p.pair.base} and is billed only together with it. Add ${p.pair.base} for the first 30 minutes.`,
      });
    }
  }

  // ── More than one unit of a base code ──
  for (const p of used) {
    if (p.baseUnits > 1) {
      warnings.push({
        id: 'slp_base_units',
        message: `${p.pair.base} is the first-30-minutes code and is billed as 1 unit. Time past 30 minutes goes on the add-on ${p.pair.addOn} (15 minutes each), not on extra units of ${p.pair.base}.`,
      });
    }
  }

  // ── More than one base code on the same note (rule unconfirmed) ──
  const bases = used.filter((p) => p.baseUnits > 0).map((p) => p.pair.base);
  if (bases.length > 1) {
    const combined = bases.includes('92656') && bases.includes('92658')
      ? ' If the session covered both speech sound and language, 92660 is the combined code.'
      : '';
    warnings.push({
      id: 'slp_multiple_base',
      message: `This note has more than one base code (${bases.join(', ')}). Whether two base codes can be billed on the same day has not been confirmed ${UNCONFIRMED_NOTE}.${combined}`,
    });
  }

  // ── Time comparison (full blocks only) ──
  const described = slp2027DescribedMinutes(cptLines);
  if (totalMinutes > 0 && described > 0) {
    const withBase = used.filter((p) => p.baseUnits > 0);
    const addOnTotal = withBase.reduce((n, p) => n + p.addOnUnits, 0);
    const codeText = withBase
      .map((p) => (p.addOnUnits > 0 ? `${p.pair.base} + ${p.pair.addOn} ×${p.addOnUnits}` : p.pair.base))
      .join(' and ');
    const plural = withBase.length > 1 || addOnTotal > 0;

    let fifteenMinuteUnits = 0;
    let otherLines = 0;
    for (const [code, n] of units) {
      if (isSlp2027TimedCode(code)) continue;
      otherLines += 1;
      if (isTimedCode(code)) fifteenMinuteUnits += n;
    }

    if (described > totalMinutes) {
      warnings.push({
        id: 'slp_time_short',
        message: addOnTotal > 0
          ? `${codeText} describe ${described} minutes of treatment, and you documented ${totalMinutes}. The minimum time needed to bill an add-on has not been published yet ${UNCONFIRMED_NOTE}.`
          : `${codeText} ${plural ? 'each describe' : 'describes'} the first ${SLP_BASE_MINUTES} minutes of treatment, and you documented ${totalMinutes}. The minimum time needed to bill a base code has not been published yet ${UNCONFIRMED_NOTE}.`,
      });
    } else if (fifteenMinuteUnits > 0) {
      const left = totalMinutes - described;
      const supported = getMaxUnits(left);
      if (fifteenMinuteUnits > supported) {
        warnings.push({
          id: 'slp_time_mixed',
          message: `After ${described} minutes for ${codeText}, ${left} ${left === 1 ? 'minute is' : 'minutes are'} left for the 15-minute codes, which supports ${supported} unit(s); you billed ${fifteenMinuteUnits}. How session time is split between these codes has not been confirmed ${UNCONFIRMED_NOTE}.`,
        });
      }
    } else if (otherLines === 0 && withBase.length === 1 && used.length === 1) {
      // Only one pair on the note and nothing else: say so when full blocks are left unbilled.
      const p = withBase[0];
      const fullAddOns = Math.floor((totalMinutes - SLP_BASE_MINUTES) / SLP_ADD_ON_MINUTES);
      if (fullAddOns > p.addOnUnits) {
        warnings.push({
          id: 'slp_time_unused',
          message: `You may be underbilling. ${totalMinutes} minutes fits ${p.pair.base} ×1 + ${p.pair.addOn} ×${fullAddOns} in full 15-minute blocks, and you billed ${p.addOnUnits > 0 ? `${p.pair.addOn} ×${p.addOnUnits}` : 'no add-on'}.`,
        });
      }
    }
  }

  // ── G0903 (untimed, once per day, age 21 and under) ──
  if (g0903Units > 0) {
    if (used.length > 0) {
      warnings.push({
        id: 'slp_g0903_with_timed',
        message: `${SLP_2027_UNTIMED_CODE} cannot be billed with the timed treatment codes (92654–92663). Use ${SLP_2027_UNTIMED_CODE} alone, or the timed codes without it.`,
      });
    }
    if (g0903Units > 1) {
      warnings.push({
        id: 'slp_g0903_units',
        message: `${SLP_2027_UNTIMED_CODE} is untimed and billed once per day (1 unit), whatever the session length.`,
      });
    }
    const age = ageOnDate(opts.clientDob, opts.dateOfService);
    if (age !== null && age > SLP_2027_UNTIMED_MAX_AGE) {
      warnings.push({
        id: 'slp_g0903_age',
        message: `${SLP_2027_UNTIMED_CODE} is for patients age ${SLP_2027_UNTIMED_MAX_AGE} and under. This client is ${age} on the date of service.`,
      });
    }
  }

  return warnings;
}
