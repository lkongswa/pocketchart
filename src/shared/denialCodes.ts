/**
 * Plain-language explanations of the codes an insurance company puts on a denied or
 * short-paid claim (CARC adjustment codes, RARC remark codes and their group letters).
 *
 * The meanings are paraphrased from the official lists at x12.org. The "what to do" wording is
 * ours. One place for the whole app: Billing reads this directly, and migration 91 copies the
 * therapy ones into the older denial_codes table.
 */

/** Where the missing or wrong detail lives, so it can be fixed on the spot. */
export type DenialFixField =
  | 'referring_npi'
  | 'referring_physician'
  | 'primary_dx_code'
  | 'insurance_member_id'
  | 'prior_auth_number'
  | 'visit'; // on the visit note itself (modifier, units)

export interface DenialCodeInfo {
  meaning: string;
  fix: string;
  field?: DenialFixField;
}

export const FIX_FIELD_LABEL: Record<Exclude<DenialFixField, 'visit'>, string> = {
  referring_npi: 'Referring doctor’s NPI',
  referring_physician: 'Referring doctor’s name',
  primary_dx_code: 'Diagnosis code',
  insurance_member_id: 'Member ID',
  prior_auth_number: 'Authorization number',
};

export const DENIAL_CODES: Record<string, DenialCodeInfo> = {
  '1': { meaning: 'The patient hasn’t met their deductible.', fix: 'Nothing to fix. Bill the patient.' },
  '2': { meaning: 'This is the patient’s coinsurance.', fix: 'Nothing to fix. Bill the patient.' },
  '3': { meaning: 'This is the patient’s copay.', fix: 'Nothing to fix. Collect it from the patient.' },
  '4': { meaning: 'The modifier doesn’t go with the service code.', fix: 'Check the modifier on the visit, then resend.', field: 'visit' },
  '11': { meaning: 'The diagnosis doesn’t match the service.', fix: 'Pick the diagnosis you treated, then resend.', field: 'primary_dx_code' },
  '16': { meaning: 'Something on the claim is missing or wrong.', fix: 'Look at the second code. It says what.' },
  '18': { meaning: 'They already have this exact claim.', fix: 'Check the first claim before you resend.' },
  '22': { meaning: 'Another insurance may need to pay first.', fix: 'Ask the patient about other coverage, then bill that one first.' },
  '23': { meaning: 'Another insurance already paid or adjusted this claim.', fix: 'Check what the first insurance paid before you bill anyone for the rest.' },
  '27': { meaning: 'Coverage ended before the visit.', fix: 'Ask the patient for their new insurance.' },
  '29': { meaning: 'The claim arrived after the filing deadline.', fix: 'Appeal only if you can prove you sent it on time.' },
  '45': { meaning: 'Your fee is higher than the agreed rate.', fix: 'Nothing to fix. This is the usual difference between your fee and theirs.' },
  '50': { meaning: 'They don’t see the visit as medically necessary.', fix: 'Appeal, and send the notes that show why it was needed.' },
  '96': { meaning: 'They don’t cover this charge.', fix: 'Look at the second code for the reason.' },
  '97': { meaning: 'They count this as part of another service they already paid.', fix: 'Check what else was billed that day. If the two were separate, fix the modifier and resend.', field: 'visit' },
  '109': { meaning: 'This insurance isn’t the right one for this claim.', fix: 'Send it to the correct insurance.' },
  '119': { meaning: 'The patient used up this benefit for now.', fix: 'Check their visit limit, and ask about an exception.' },
  '151': { meaning: 'They don’t think the records support this many visits.', fix: 'Send notes that support the visits, or appeal.' },
  '167': { meaning: 'They don’t cover this diagnosis.', fix: 'Check the diagnosis code, then resend or appeal.', field: 'primary_dx_code' },
  '197': { meaning: 'There’s no prior authorization on the claim.', fix: 'Add the authorization number, then resend.', field: 'prior_auth_number' },
  '204': { meaning: 'The patient’s plan doesn’t cover this service.', fix: 'Check their benefits before the next visit.' },
  '242': { meaning: 'You’re not in this plan’s network.', fix: 'Check your network status, or ask about a one-time agreement.' },
  '244': { meaning: 'Retired in 2014. It was for injury cases tied up in a lawsuit.', fix: 'Check the number on the letter. Today’s version is P10.' },
  '252': { meaning: 'They need more records before they can decide.', fix: 'Look at the second code for which records, then send them.' },
  N286: { meaning: 'The referring doctor’s NPI is missing or wrong.', fix: 'Add the referring doctor’s NPI, then resend.', field: 'referring_npi' },
  N264: { meaning: 'The ordering doctor’s name is missing or wrong.', fix: 'Add the ordering doctor’s name, then resend.', field: 'referring_physician' },
  N265: { meaning: 'The ordering doctor’s NPI is missing or wrong.', fix: 'Add the ordering doctor’s NPI, then resend.', field: 'referring_npi' },
  M76: { meaning: 'The diagnosis is missing or wrong.', fix: 'Add the diagnosis code, then resend.', field: 'primary_dx_code' },
  MA130: { meaning: 'They couldn’t process the claim, so there’s nothing to appeal.', fix: 'Fix it and send a new claim.' },
  N362: { meaning: 'Too many units or days on the claim.', fix: 'Check the units on the visit, then resend.', field: 'visit' },
  N382: { meaning: 'The patient’s ID number is missing or wrong.', fix: 'Check the member ID on their card, then resend.', field: 'insurance_member_id' },
};

export const DENIAL_GROUPS: Record<string, string> = {
  CO: 'Usually not something you can bill the patient for.',
  PR: 'The patient owes this part.',
  OA: 'An adjustment that isn’t clearly yours or the patient’s.',
  PI: 'The insurance chose to lower the payment.',
};

export interface DenialToken {
  group: string | null; // CO, PR, OA, PI
  code: string;         // 197, N286
  label: string;        // CO-197, N286
  info: DenialCodeInfo | null;
}

/** Splits what was typed ("co16, n286") into its codes. */
export function parseDenialCodes(text: string | null | undefined): DenialToken[] {
  const out: DenialToken[] = [];
  const re = /(CO|PR|OA|PI)?[-\s]*(MA\d+|[NMPB]\d+|\d+)/g;
  let m: RegExpExecArray | null;
  const s = String(text || '').toUpperCase();
  while ((m = re.exec(s))) {
    const group = m[1] || null;
    const code = m[2];
    const label = group ? `${group}-${code}` : code;
    if (!out.some((t) => t.label === label)) out.push({ group, code, label, info: DENIAL_CODES[code] || null });
  }
  return out;
}

export interface DenialExplanation {
  tokens: DenialToken[];
  /** The code that says the most. A remark code (N286) is more specific than its CO-16. */
  main: DenialToken | null;
  whoPays: string | null;
  patientOwes: boolean;
}

export function explainDenial(text: string | null | undefined): DenialExplanation | null {
  const tokens = parseDenialCodes(text);
  if (tokens.length === 0) return null;
  const known = tokens.filter((t) => t.info);
  // MA130 only says "send a new claim", so another code explains more when there is one.
  const main = known.find((t) => /^[A-Z]/.test(t.code) && t.info?.field) || known.find((t) => /^[A-Z]/.test(t.code) && t.code !== 'MA130')
    || known.find((t) => t.info?.field) || known[0] || null;
  const group = tokens.find((t) => t.group)?.group || null;
  return {
    tokens,
    main,
    whoPays: group ? DENIAL_GROUPS[group] : null,
    patientOwes: group === 'PR' || (!group && ['1', '2', '3'].includes(tokens[0].code)),
  };
}
