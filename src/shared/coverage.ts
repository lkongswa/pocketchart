/**
 * What a coverage check found, in the words the Coverage section shows. Made in the main process
 * from the insurance's 271 answer (through Claim.MD) and saved with each check.
 */

/**
 * - original: Original Medicare (Part B) pays.
 * - advantage_elsewhere: Medicare says a Medicare Advantage plan pays, so bill that plan, not Medicare.
 * - advantage: the insurance checked is itself a Medicare Advantage plan.
 * - other: any other insurance.
 */
export type CoveragePlanKind = 'original' | 'advantage_elsewhere' | 'advantage' | 'other';

/** active / inactive come from the plan. refused: Claim.MD or the plan sent back an error instead. */
export type CoverageStatus = 'active' | 'inactive' | 'unknown' | 'refused';

export interface CoverageEpisode {
  /** Who it is with (the home health agency or hospice), when the answer names them. */
  who: string;
  start: string;
  end: string;
}

export interface CoverageDetail {
  what: string;
  said: string;
  amount: string;
  period: string;
  network: string;
  notes: string;
}

export interface CoverageSummary {
  status: CoverageStatus;
  /** What Claim.MD or the plan said, when it refused or explained. */
  message: string;
  planKind: CoveragePlanKind;
  /** The plan's name, from the answer. */
  planName: string;
  planNumber: string;
  groupNumber: string;
  /** yyyy-mm-dd, when the answer gives them. */
  planStart: string;
  planEnd: string;
  /** The Medicare Advantage plan Medicare points to (planKind advantage_elsewhere). */
  otherPlan: { name: string; phone: string; type: string } | null;
  /** Insurance that pays before this one (for Medicare: a secondary payer record). */
  paysFirst: Array<{ name: string; type: string }>;
  deductible: { total: number | null; left: number | null } | null;
  /** Percent the patient pays, 0 to 100. */
  coinsurance: number | null;
  copay: number | null;
  outOfNetwork: 'not_covered' | 'covered' | null;
  /** Medicare: dollars of PT and speech therapy counted this year toward the KX threshold. */
  therapyUsed: number | null;
  /** Visit limits the plan gave. */
  visits: { left: number | null; perYear: number | null } | null;
  /** null: the answer said nothing either way. Medicare leaves out what it doesn't know. */
  homeHealth: CoverageEpisode | null;
  hospice: CoverageEpisode | null;
  /** The plan's notes mention prior authorization. */
  mentionsAuth: boolean;
  /** Every benefit line, in words, for "All details". */
  details: CoverageDetail[];
}

/** Medicare's KX threshold for PT and speech therapy together, by calendar year. */
export const KX_THRESHOLD: Record<number, number> = { 2025: 2410, 2026: 2480, 2027: 2540 };

export const emptyCoverage = (): CoverageSummary => ({
  status: 'unknown', message: '', planKind: 'other', planName: '', planNumber: '', groupNumber: '', planStart: '', planEnd: '',
  otherPlan: null, paysFirst: [], deductible: null, coinsurance: null, copay: null, outOfNetwork: null, therapyUsed: null,
  visits: null, homeHealth: null, hospice: null, mentionsAuth: false, details: [],
});

/** Medicare itself, not a plan that has Medicare in its name. */
export const isOriginalMedicarePayer = (payerName: string) =>
  /medicare/i.test(payerName || '') && !/advantage|\bmapd?\b|hmo|ppo|complete|choice|plan\b/i.test(payerName || '');
