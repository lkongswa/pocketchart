/**
 * Coverage checks: what to ask Claim.MD (its eligdata service), and how to read the answer.
 * Claim.MD turns the insurance's 271 into <elig> with one <benefit> per line. The benefit
 * attributes hold the 271 codes (https://api.claim.md, eligdata):
 *   benefit_coverage_code  what the line says: 1-5 active, 6-8 inactive, A coinsurance, B copay,
 *                          C deductible, F limitation, I not covered, R other payer, U contact this
 *                          entity, X health care facility (a home health or hospice stay)
 *   benefit_code           the service type: 30 plan coverage, 42 home health, 45 hospice,
 *                          AE physical medicine, AF speech therapy, AD occupational therapy, PT
 *   insurance_type_code    MA/MB Medicare Part A/B, HN HMO Medicare risk, 12-16/41-43/47 Medicare secondary
 *   benefit_period_code    23 calendar year, 29 remaining, 27 visit ...
 *   inplan_network         Y in network, N out of network, W either
 * Nothing here is sent anywhere or logged: the answer holds the patient's details.
 */
import type { XmlNode } from './clearinghouse/xml';
import { emptyCoverage, isOriginalMedicarePayer, type CoverageDetail, type CoverageEpisode, type CoverageSummary } from '../shared/coverage';

const ACTIVE = new Set(['1', '2', '3', '4', '5']);
const INACTIVE = new Set(['6', '7', '8']);
/** Medicare Advantage (managed care) plan types. */
const ADVANTAGE_TYPES = new Set(['HN', 'HM', 'IN', 'PR', 'PS']);
/** Medicare secondary payer types: these pay before Medicare. */
const PAYS_FIRST_TYPES: Record<string, string> = {
  '12': 'Employer group health plan', '13': 'Kidney failure (ESRD) plan', '14': 'No-fault insurance', '15': 'Workers’ compensation',
  '16': 'Public Health Service', '41': 'Black Lung', '42': 'Veterans Affairs', '43': 'Large group health plan (disability)', '47': 'Liability insurance',
};
const THERAPY_CODES = new Set(['AF', 'AE', 'AD', 'PT']);

interface Line {
  coverage: string;
  service: string[];
  type: string;
  period: string;
  network: string;
  amount: number | null;
  percent: number | null;
  qnty: number | null;
  notes: string;
  attrs: Record<string, string>;
  entity: Record<string, string>;
}

const num = (v: string | undefined): number | null => {
  if (v == null || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** yyyymmdd or yyyymmdd-yyyymmdd to yyyy-mm-dd. */
function dates(v: string | undefined): [string, string] {
  const all = String(v || '').match(/\d{8}/g) || [];
  const iso = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  return [all[0] ? iso(all[0]) : '', all[1] ? iso(all[1]) : ''];
}

function line(node: XmlNode): Line {
  const a = node.attrs;
  const entity: Record<string, string> = {};
  for (const c of node.children) if (c.name.startsWith('entity_')) entity[c.name.slice(7)] = c.text;
  for (const [k, v] of Object.entries(a)) if (k.startsWith('entity_') && !entity[k.slice(7)]) entity[k.slice(7)] = v;
  let percent = num(a.benefit_percent ?? a['benefit_p rcent']);
  if (percent != null && percent <= 1) percent = Math.round(percent * 10000) / 100;
  return {
    coverage: (a.benefit_coverage_code || '').trim().toUpperCase(),
    service: (a.benefit_code || '').split(/[\^,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean),
    type: (a.insurance_type_code || '').trim().toUpperCase(),
    period: (a.benefit_period_code || '').trim(),
    network: (a.inplan_network || '').trim().toUpperCase(),
    amount: num(a.benefit_amount),
    percent,
    qnty: num(a.benefit_qnty),
    notes: (a.benefit_notes || '').trim(),
    attrs: a,
    entity,
  };
}

const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const remaining = (l: Line) => l.period === '29' || /remaining/i.test(l.attrs.benefit_period_description || '');

/** The line that best fits: therapy before plan-wide, in network before out, the person before the family. */
function best(lines: Line[], want: (l: Line) => boolean, medicare: boolean): Line | undefined {
  const score = (l: Line) =>
    (l.service.some((s) => THERAPY_CODES.has(s)) ? 4 : l.service.includes('30') || l.service.length === 0 ? 2 : 0)
    + (l.network === 'N' ? -3 : l.network === 'Y' ? 1 : 0)
    + (/FAM/i.test(l.attrs.benefit_level_code || '') ? -1 : 0)
    + (medicare && l.type === 'MB' ? 3 : 0);
  return lines.filter(want).sort((x, y) => score(y) - score(x))[0];
}

function episode(lines: Line[], code: string): CoverageEpisode | null {
  const stay = lines.find((l) => l.service.includes(code) && (l.coverage === 'X' || (!ACTIVE.has(l.coverage) && !!l.entity.name)));
  if (!stay) return null;
  const when = Object.entries(stay.attrs).find(([k, v]) => /date|begin|start|end|period/i.test(k) && k !== 'date_of_last_update' && /\d{8}/.test(v));
  const [start, end] = dates(when?.[1]);
  return { who: stay.entity.name || '', start, end };
}

function detail(l: Line): CoverageDetail {
  const a = l.attrs;
  const amount = [
    l.amount != null ? money(l.amount) : '',
    l.percent != null ? `${l.percent}%` : '',
    l.qnty != null ? `${l.qnty}${a.benefit_qnty_description ? ` ${a.benefit_qnty_description}` : ''}` : '',
  ].filter(Boolean).join(', ');
  return {
    what: [a.benefit_description || l.service.join(', '), a.insurance_type_description].filter(Boolean).join(' · '),
    said: a.benefit_coverage_description || l.coverage,
    amount,
    period: a.benefit_period_description || '',
    network: l.network === 'Y' ? 'In network' : l.network === 'N' ? 'Out of network' : '',
    notes: [l.entity.name, l.notes].filter(Boolean).join(' · '),
  };
}

/** Reads Claim.MD's eligdata answer. `payerName` is the insurance the chart has. */
export function readCoverage(root: XmlNode, payerName: string): CoverageSummary {
  const out = emptyCoverage();
  const elig = root.name === 'elig' ? root : root.children.find((c) => c.name === 'elig');
  if (!elig) {
    out.message = 'The answer had no coverage in it.';
    return out;
  }
  const lines = elig.children.filter((c) => c.name === 'benefit').map(line);
  out.details = lines.map(detail);
  out.planNumber = elig.attrs.plan_number || '';
  out.groupNumber = elig.attrs.group_number || '';
  [out.planStart, out.planEnd] = dates(elig.attrs.plan_begin_date);
  // The plan's own word on the request, when it gives one.
  out.message = (elig.attrs.elig_message || elig.attrs.message || elig.attrs.error_mesg || '').trim();

  const active = lines.filter((l) => ACTIVE.has(l.coverage));
  out.status = active.length > 0 ? 'active' : lines.some((l) => INACTIVE.has(l.coverage)) ? 'inactive' : 'unknown';
  const medicare = isOriginalMedicarePayer(payerName) || lines.some((l) => (l.type === 'MA' || l.type === 'MB') && ACTIVE.has(l.coverage));
  out.planName = (active.find((l) => l.attrs.insurance_plan)?.attrs.insurance_plan || lines.find((l) => l.attrs.insurance_plan)?.attrs.insurance_plan || '').trim();

  // Other payers. Pharmacy lines (88, or a vendor) are the drug plan, which doesn't bill therapy.
  const others = lines.filter((l) => (l.coverage === 'R' || l.coverage === 'U') && !l.service.includes('88') && l.entity.code !== 'VN');
  const advantage = others.find((l) => ADVANTAGE_TYPES.has(l.type) || /advantage|managed care/i.test(l.attrs.insurance_type_description || ''));
  if (isOriginalMedicarePayer(payerName) && advantage) {
    out.planKind = 'advantage_elsewhere';
    out.otherPlan = {
      name: advantage.entity.name || advantage.attrs.insurance_plan || 'a Medicare Advantage plan',
      phone: Object.entries(advantage.entity).find(([k]) => /phone|tel/i.test(k))?.[1] || '',
      type: advantage.attrs.insurance_type_description || '',
    };
    const [start, end] = dates(Object.entries(advantage.attrs).find(([k, v]) => /date|begin|start/i.test(k) && k !== 'date_of_last_update' && /\d{8}/.test(v))?.[1]);
    if (start) [out.planStart, out.planEnd] = [start, end];
  } else if (medicare && isOriginalMedicarePayer(payerName)) {
    out.planKind = 'original';
  } else if (lines.some((l) => ADVANTAGE_TYPES.has(l.type) && l.type !== 'PR' && l.type !== 'PS') || (medicare && !isOriginalMedicarePayer(payerName))) {
    out.planKind = 'advantage';
  }
  out.paysFirst = others
    .filter((l) => l !== advantage && (PAYS_FIRST_TYPES[l.type] || (!medicare && l.coverage === 'R')))
    .map((l) => ({ name: l.entity.name || l.attrs.insurance_plan || PAYS_FIRST_TYPES[l.type] || 'Another insurance', type: PAYS_FIRST_TYPES[l.type] || l.attrs.insurance_type_description || '' }));

  // Money.
  const deductibles = lines.filter((l) => l.coverage === 'C' && l.amount != null && l.network !== 'N');
  const total = best(deductibles, (l) => !remaining(l), medicare);
  const left = best(deductibles, remaining, medicare);
  if (total || left) out.deductible = { total: total?.amount ?? null, left: left?.amount ?? null };
  out.coinsurance = best(lines, (l) => l.coverage === 'A' && l.percent != null && l.network !== 'N', medicare)?.percent ?? null;
  out.copay = best(lines, (l) => l.coverage === 'B' && l.amount != null && l.network !== 'N', medicare)?.amount ?? null;
  if (lines.some((l) => l.network === 'N' && l.coverage === 'I')) out.outOfNetwork = 'not_covered';
  else if (lines.some((l) => l.network === 'N' && (ACTIVE.has(l.coverage) || l.coverage === 'A' || l.coverage === 'B' || l.coverage === 'C'))) out.outOfNetwork = 'covered';

  // Limits. Medicare gives dollars of therapy counted toward the KX threshold; other plans give visits.
  const limits = lines.filter((l) => l.coverage === 'F' && (l.service.some((s) => THERAPY_CODES.has(s)) || /therap|speech|physical/i.test(l.attrs.benefit_description || '')));
  if (medicare) {
    const dollars = limits.find((l) => l.amount != null && !remaining(l));
    if (dollars) out.therapyUsed = dollars.amount;
  }
  const visitLines = (limits.length ? limits : lines.filter((l) => l.coverage === 'F')).filter((l) => l.qnty != null);
  const visitsLeft = visitLines.find(remaining);
  const visitsYear = visitLines.find((l) => !remaining(l));
  if (visitsLeft || visitsYear) out.visits = { left: visitsLeft?.qnty ?? null, perYear: visitsYear?.qnty ?? null };

  out.homeHealth = episode(lines, '42');
  out.hospice = episode(lines, '45');
  out.mentionsAuth = lines.some((l) => /prior auth|authori[sz]ation|pre-?cert|precert/i.test(l.notes)
    || Object.entries(l.attrs).some(([k, v]) => /auth/i.test(k) && /^y/i.test(v)));
  return out;
}

export interface CoverageRequestPeople {
  client: any;
  practice: any;
  /** yyyy-mm-dd */
  date: string;
}

/** The eligdata fields, or what the chart or practice is missing. */
export function coverageRequest({ client, practice, date }: CoverageRequestPeople): { fields: Record<string, string> } | { missing: string[] } {
  const ymd = (d: string) => String(d || '').replace(/-/g, '').slice(0, 8);
  const self = !client.subscriber_relationship || client.subscriber_relationship === '18';
  const insFirst = self ? client.first_name : client.subscriber_first_name;
  const insLast = self ? client.last_name : client.subscriber_last_name;
  const insDob = self ? client.dob : client.subscriber_dob;
  const missing: string[] = [];
  if (!client.insurance_payer_id) missing.push('the insurance’s Payer ID');
  if (!client.insurance_member_id) missing.push('the member ID');
  if (!insFirst || !insLast) missing.push(self ? 'the patient’s name' : 'the policyholder’s name');
  if (!insDob) missing.push(self ? 'the patient’s date of birth' : 'the policyholder’s date of birth');
  if (!practice?.npi) missing.push('your NPI (Settings > Practice)');
  if (!practice?.tax_id) missing.push('your Tax ID (Settings > Practice)');
  if (missing.length) return { missing };
  const medicare = isOriginalMedicarePayer(client.insurance_payer || '');
  // Medicare answers everything, therapy amounts too, to plan coverage (30). Other plans say more about therapy when asked for it.
  const service = medicare ? '30' : ({ ST: 'AF', SLP: 'AF', OT: 'AD', PT: 'PT' } as Record<string, string>)[String(client.discipline || '').toUpperCase()] || '30';
  const fields: Record<string, string> = {
    payerid: String(client.insurance_payer_id).trim(),
    ins_name_l: String(insLast).trim(),
    ins_name_f: String(insFirst).trim(),
    ins_number: String(client.insurance_member_id).replace(/[\s-]/g, ''),
    ins_dob: ymd(insDob),
    pat_rel: self ? '18' : 'G8',
    fdos: ymd(date),
    prov_npi: String(practice.npi).replace(/\D/g, ''),
    prov_taxid: String(practice.tax_id).replace(/\D/g, ''),
    service_code: service,
  };
  if (client.gender === 'M' || client.gender === 'F') fields[self ? 'ins_sex' : 'pat_sex'] = client.gender;
  if (!self) {
    fields.pat_name_l = String(client.last_name || '').trim();
    fields.pat_name_f = String(client.first_name || '').trim();
    fields.pat_dob = ymd(client.dob);
  }
  return { fields };
}
