/**
 * An insurance's payment report (an "ERA", sent as an X12 835 file), read into plain facts and
 * then into plain words: what they paid, what the patient owes, what was written off, and what
 * (if anything) the practice has to do.
 *
 * Nothing here talks to anyone or saves anything. The file layout is the national 835 standard
 * (005010X221A1); only the parts a small practice acts on are read.
 */
import { DENIAL_CODES, type DenialFixField } from './denialCodes';

export interface RemitAdjustment {
  group: string;  // CO, PR, OA, PI
  code: string;   // 45, 2, 253
  amount: number;
}

export interface RemitLine {
  code: string;        // 92507
  modifiers: string[];
  date: string;        // YYYY-MM-DD, '' when the line has none of its own
  charged: number;
  paid: number;
  allowed: number | null;
  adjustments: RemitAdjustment[];
  remarks: string[];   // N286, MA130
}

export interface RemitClaim {
  claimNumber: string;       // the number the practice put on the claim (PC-2026-0002)
  status: string;            // CLP02: 1 primary, 2 secondary, 3 tertiary, 4 denied, 19-21 forwarded, 22 reversal
  charged: number;
  paid: number;
  /** What they say the patient owes. */
  patientOwes: number;
  payerClaimNumber: string;
  patientName: string;
  /** The patient's last name alone, as the payer sent it. */
  patientLast?: string;
  /** The first and last day of service on the claim. */
  from: string;
  to: string;
  adjustments: RemitAdjustment[]; // on the claim as a whole
  remarks: string[];
  /** A second insurance the payer passed the claim on to. */
  forwardedTo: string;
  lines: RemitLine[];
}

export interface Remittance {
  payer: string;
  checkNumber: string;
  payDate: string;   // YYYY-MM-DD
  /** ACH (to the bank), CHK (a paper check), NON (no money moved). */
  method: string;
  total: number;
  claims: RemitClaim[];
}

const num = (s: string | undefined) => { const n = Number(s); return Number.isFinite(n) ? n : 0; };
const cents = (n: number) => Math.round(n * 100) / 100;
const day = (s: string | undefined) => (/^\d{8}$/.test(s || '') ? `${s!.slice(0, 4)}-${s!.slice(4, 6)}-${s!.slice(6, 8)}` : '');

/** CAS*CO*45*15**253*1.2 → its code/amount groups (up to six on a line). */
function adjustmentsOf(seg: string[]): RemitAdjustment[] {
  const out: RemitAdjustment[] = [];
  for (let i = 2; i + 1 < seg.length; i += 3) {
    if (seg[i]) out.push({ group: seg[1] || '', code: seg[i].toUpperCase(), amount: num(seg[i + 1]) });
  }
  return out;
}

/** Reads an 835 file. One file can hold several payments, so a list comes back ([] when it isn't an 835). */
export function parse835(file: string): Remittance[] {
  const text = String(file || '').replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  // The file names its own separators in its first line: element after "ISA", segment end at character 106.
  const isa = text.startsWith('ISA') && text.length > 106;
  const elementSep = isa ? text[3] : '*';
  const partSep = isa ? text[104] : ':';
  const segmentEnd = isa ? text[105] : '~';
  const segments = text.split(segmentEnd).map((s) => s.replace(/[\r\n]+/g, '').trim()).filter(Boolean).map((s) => s.split(elementSep));

  const out: Remittance[] = [];
  let remit: Remittance | null = null;
  let claim: RemitClaim | null = null;
  let line: RemitLine | null = null;

  for (const seg of segments) {
    const id = seg[0];
    if (id === 'ST') {
      remit = seg[1] === '835' ? { payer: '', checkNumber: '', payDate: '', method: '', total: 0, claims: [] } : null;
      if (remit) out.push(remit);
      claim = null; line = null;
      continue;
    }
    if (!remit) continue;
    if (id === 'BPR') { remit.total = num(seg[2]); remit.method = seg[4] || ''; remit.payDate = day(seg[16]); }
    else if (id === 'TRN') remit.checkNumber = seg[2] || '';
    else if (id === 'DTM' && seg[1] === '405' && !remit.payDate) remit.payDate = day(seg[2]);
    else if (id === 'N1' && seg[1] === 'PR') remit.payer = seg[2] || '';
    else if (id === 'CLP') {
      claim = {
        claimNumber: (seg[1] || '').trim(), status: seg[2] || '', charged: num(seg[3]), paid: num(seg[4]), patientOwes: num(seg[5]),
        payerClaimNumber: seg[7] || '', patientName: '', patientLast: '', from: '', to: '', adjustments: [], remarks: [], forwardedTo: '', lines: [],
      };
      line = null;
      remit.claims.push(claim);
    } else if (!claim) continue;
    else if (id === 'SVC') {
      const parts = (seg[1] || '').split(partSep);
      line = { code: parts[1] || '', modifiers: parts.slice(2, 6).filter(Boolean), date: '', charged: num(seg[2]), paid: num(seg[3]), allowed: null, adjustments: [], remarks: [] };
      claim.lines.push(line);
    } else if (id === 'CAS') (line || claim).adjustments.push(...adjustmentsOf(seg));
    else if (id === 'NM1' && seg[1] === 'QC') { claim.patientName = [seg[4], seg[3]].filter(Boolean).join(' '); claim.patientLast = seg[3] || ''; }
    else if (id === 'NM1' && seg[1] === 'TT') claim.forwardedTo = seg[3] || '';
    else if (id === 'MOA' || id === 'MIA') {
      const from = id === 'MOA' ? [3, 4, 5, 6, 7] : [5, 20, 21, 22, 23];
      for (const n of from) if (seg[n]) claim.remarks.push(seg[n].toUpperCase());
    } else if (id === 'DTM') {
      const d = day(seg[2]);
      if (line && (seg[1] === '472' || seg[1] === '150')) line.date = d;
      else if (line && seg[1] === '151' && !line.date) line.date = d;
      else if (seg[1] === '232') claim.from = d;
      else if (seg[1] === '233') claim.to = d;
    } else if (id === 'AMT' && seg[1] === 'B6' && line) line.allowed = num(seg[2]);
    else if (id === 'LQ' && line && seg[2]) line.remarks.push(seg[2].toUpperCase());
    else if (id === 'SE') { claim = null; line = null; }
  }
  for (const r of out) {
    for (const c of r.claims) {
      const days = c.lines.map((l) => l.date).filter(Boolean).sort();
      if (!c.from) c.from = days[0] || '';
      if (!c.to) c.to = days[days.length - 1] || c.from;
    }
  }
  return out.filter((r) => r.claims.length > 0 || r.total !== 0);
}

// ── Plain words ──

/** Adjustments that are how insurance always works: nobody has to do anything about them. */
const ROUTINE: Record<string, string> = {
  '45': 'The difference between your fee and the rate they pay. Every claim has this. You can’t bill the patient for it.',
  '253': 'Medicare’s 2% across-the-board reduction (sequestration). It comes off every Medicare payment.',
  '59': 'Medicare pays a little less for a second therapy service on the same day. This is their standard rule, not an error.',
  '144': 'An incentive adjustment they add or take off by their own rules.',
  '237': 'A payment adjustment set by law or by a Medicare program.',
  'A2': 'The contracted discount.',
  '23': 'Another insurance already paid part of this.',
  '94': 'They paid more than was charged on this line by their own rules.',
};

const PATIENT_PART: Record<string, string> = { '1': 'deductible', '2': 'coinsurance', '3': 'copay' };

/** Remarks that are only information. */
const NOTICES: Record<string, string> = {
  MA01: 'You have the right to appeal if you disagree with what they approved.',
  MA18: 'They passed this claim on to the patient’s second insurance for you. Don’t bill the second insurance yourself.',
  MA07: 'They passed this claim on to Medicaid for you.',
  N522: 'A copy of a claim that was already passed along to the second insurance.',
  N130: 'Their coverage rules explain the limits for this service.',
  MA28: 'They paid you directly because you accept assignment.',
  N781: 'No deductible or coinsurance was taken on this service.',
  MA13: 'You may be able to bill the patient only what the report says they owe.',
};

/** A few more "why it was denied" codes Medicare uses, in the same words as the rest. */
const MORE_REASONS: Record<string, { meaning: string; fix: string; field?: DenialFixField }> = {
  '26': { meaning: 'The visit was before the patient’s coverage began.', fix: 'Check the coverage start date with the patient.' },
  '31': { meaning: 'They can’t find this patient as one of their members.', fix: 'Check the member ID and the spelling of the name against the card, then resend.', field: 'insurance_member_id' },
  '140': { meaning: 'The patient’s name and member ID don’t match their records.', fix: 'Copy the name and ID exactly as they are on the card, then resend.', field: 'insurance_member_id' },
  '170': { meaning: 'They don’t pay this service to your type of provider.', fix: 'Check that the service code is one your license can bill.' },
  '185': { meaning: 'They don’t show the treating provider as eligible for this service.', fix: 'Check your enrollment with this insurance.' },
  B7: { meaning: 'They don’t show you as enrolled to be paid on that date.', fix: 'Check your enrollment dates with this insurance.' },
  N290: { meaning: 'The treating provider’s NPI is missing or wrong.', fix: 'Check your NPI in Settings, then resend.' },
  M80: { meaning: 'They don’t pay this with another service they paid that day.', fix: 'Check what else was billed that day.', field: 'visit' },
};

export interface ReportPart { label: string; amount: number; note: string }

export interface ReportStep { text: string; field?: DenialFixField }

export interface ClaimReading {
  /** paid: money came or the patient owes it. denied: nothing paid and something to fix. reversed: they took a payment back. */
  outcome: 'paid' | 'denied' | 'reversed';
  /** One sentence that says what happened. */
  headline: string;
  paid: number;
  patientOwes: number;
  writtenOff: number;
  /** Where the patient's part comes from. */
  patientParts: ReportPart[];
  /** Where the written-off part comes from. */
  reductions: ReportPart[];
  /** Why each unpaid line was not paid. */
  reasons: Array<{ label: string; meaning: string }>;
  /** What to do, in order. Empty when there is nothing to do. */
  steps: ReportStep[];
  /** Things worth knowing that need no action. */
  notices: string[];
  /** The codes to keep on a denied claim, as typed on a denial ("CO-16 N286"). */
  codes: string;
}

const dollars = (n: number) => `$${cents(n).toFixed(2).replace(/\.00$/, '')}`;
const infoOf = (code: string) => DENIAL_CODES[code] || MORE_REASONS[code] || null;

/** What one claim's part of a payment report means, and what to do about it. */
export function readClaim(claim: RemitClaim, payer: string): ClaimReading {
  const who = payer || 'The insurance';
  const all: RemitAdjustment[] = [...claim.adjustments, ...claim.lines.flatMap((l) => l.adjustments)];
  const remarks = Array.from(new Set([...claim.remarks, ...claim.lines.flatMap((l) => l.remarks)]));

  const patientParts: ReportPart[] = [];
  const reductions: ReportPart[] = [];
  const problems: RemitAdjustment[] = [];
  const add = (list: ReportPart[], label: string, amount: number, note: string) => {
    const have = list.find((p) => p.label === label);
    if (have) have.amount = cents(have.amount + amount); else list.push({ label, amount: cents(amount), note });
  };
  for (const a of all) {
    if (a.amount === 0) continue;
    if (a.group === 'PR') add(patientParts, PATIENT_PART[a.code] || `patient’s part (PR-${a.code})`, a.amount, infoOf(a.code)?.meaning || 'They say the patient owes this.');
    else if (ROUTINE[a.code]) add(reductions, `${a.group}-${a.code}`, a.amount, ROUTINE[a.code]);
    else problems.push(a);
  }

  const patientFromParts = cents(patientParts.reduce((t, p) => t + p.amount, 0));
  const patientOwes = cents(claim.patientOwes || patientFromParts);
  const paid = cents(claim.paid);
  const writtenOff = Math.max(0, cents(claim.charged - paid - patientOwes));

  const reversed = claim.status === '22' || claim.paid < 0;
  // Denied: they said so, or nothing was paid, the patient owes nothing, and a real reason is given.
  const denied = !reversed && (claim.status === '4' || (paid === 0 && patientOwes === 0 && (problems.length > 0 || claim.charged > 0)));

  const problemLabels = Array.from(new Set(problems.map((a) => `${a.group}-${a.code}`)));
  const actionRemarks = remarks.filter((r) => !NOTICES[r]);
  const codes = [...problemLabels, ...actionRemarks].join(' ');

  const reasons: ClaimReading['reasons'] = [];
  for (const a of problems) {
    const label = `${a.group}-${a.code}`;
    if (!reasons.some((r) => r.label === label)) reasons.push({ label, meaning: infoOf(a.code)?.meaning || 'A reason PocketChart doesn’t have in plain words yet. Look the code up in Claim.MD.' });
  }
  for (const r of actionRemarks) reasons.push({ label: r, meaning: infoOf(r)?.meaning || 'A remark PocketChart doesn’t have in plain words yet. Look the code up in Claim.MD.' });

  const steps: ReportStep[] = [];
  const notices = remarks.filter((r) => NOTICES[r]).map((r) => NOTICES[r]);
  if (claim.forwardedTo && !notices.some((n) => n.includes('second insurance'))) notices.push(`They passed this claim on to ${claim.forwardedTo} for you.`);

  let headline: string;
  if (reversed) {
    headline = `${who} took back a payment on this claim.`;
    steps.push({ text: 'Don’t change anything yet. A corrected payment usually follows on the same or the next report. If none comes, call them with their claim number.' });
  } else if (denied) {
    headline = `${who} did not pay this claim.`;
    // The most specific fix first: a remark code says more than the CO-16 it rides on.
    const fixes = [...actionRemarks, ...problems.map((a) => a.code)].map((c) => ({ c, info: infoOf(c) })).filter((x) => x.info && x.c !== 'MA130' && !/second code/i.test(x.info!.fix))
      .sort((x, y) => Number(!!y.info!.field) - Number(!!x.info!.field));
    const seen = new Set<string>();
    for (const { info } of fixes) {
      if (seen.has(info!.fix)) continue;
      seen.add(info!.fix);
      steps.push({ text: info!.fix, field: info!.field });
    }
    if (steps.length === 0) steps.push({ text: `Call ${payer || 'the insurance'} with their claim number${claim.payerClaimNumber ? ` (${claim.payerClaimNumber})` : ''} and ask what they need.` });
    steps.push({ text: remarks.includes('MA130')
      ? 'Then use Fix and Resend. They never processed this claim, so it goes back as a new claim, not an appeal.'
      : 'Then use Fix and Resend if something was wrong on the claim. If the claim was right, this one needs an appeal with your notes.' });
  } else {
    const bits = [`${who} paid ${dollars(paid)}`];
    if (patientOwes > 0) bits.push(`the patient owes ${dollars(patientOwes)}`);
    if (writtenOff > 0) bits.push(`${dollars(writtenOff)} is written off`);
    headline = `${bits.join(', ')}.`;
    if (patientOwes > 0) {
      steps.push({ text: claim.forwardedTo || remarks.includes('MA18')
        ? `Wait for the second insurance before you bill the patient. It may pay some or all of the ${dollars(patientOwes)}.`
        : `Invoice the patient for ${dollars(patientOwes)} (${patientParts.map((p) => p.label).join(' and ') || 'their share'}).` });
    }
    if (problems.length > 0) {
      for (const a of problems) {
        const info = infoOf(a.code);
        steps.push({ text: `${dollars(a.amount)} was not paid (${a.group}-${a.code}). ${info ? info.fix : 'Look the code up in Claim.MD.'}`, field: info?.field });
      }
    }
  }

  return { outcome: reversed ? 'reversed' : denied ? 'denied' : 'paid', headline, paid, patientOwes, writtenOff, patientParts, reductions, reasons, steps, notices, codes };
}

/** How the money was sent, in words. */
export function paymentMethodWords(method: string): string {
  if (method === 'ACH') return 'sent to your bank';
  if (method === 'CHK') return 'mailed as a paper check';
  if (method === 'NON') return 'no money moved';
  return 'paid';
}

/** What is kept on a claim once its report has been read. */
export interface ClaimReport {
  payer: string;
  checkNumber: string;
  payDate: string;
  method: string;
  claim: RemitClaim;
}
