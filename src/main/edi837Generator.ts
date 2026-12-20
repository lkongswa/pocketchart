/**
 * The electronic claim file (837P, version 005010X222A1). It is built from the same client,
 * practice and visits as the paper form (cms1500Generator.ts), with the same shared rules for
 * charges and modifiers, so the two always say the same thing.
 */
import { claimInsuranceType, claimModifiers, noteCptLines, splitVisitCharge } from '../shared/claimChecks';
import type { ClaimFee, ClaimInsuranceType } from '../shared/claimChecks';

/** Who the file is from and to. A clearinghouse gives its own values. */
export interface Claim837Envelope {
  senderId: string;
  receiverId: string;
  receiverName: string;
}

export interface Claim837Params {
  client: any;
  practice: any;
  /** The signed visits on the claim. */
  notes: any[];
  claimNumber: string;
  fees?: ClaimFee[];
  /** The clinician's name (Settings > Signature). */
  signer?: { name?: string; credentials?: string };
  groupNpi?: string;
  /** The insurance's own number for the claim this one replaces. Not used for Medicare, which doesn't take replacements. */
  replacesPayerClaim?: string;
}

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const alnum = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const money = (cents: number) => String(cents / 100);
const day = (v: unknown) => digits(String(v ?? '').slice(0, 10));
const parse = (json: unknown): any[] => {
  try { const v = JSON.parse(String(json || '[]')); return Array.isArray(v) ? v : []; } catch { return []; }
};

/** Plain capital letters without the characters the format uses as separators. */
function text(v: unknown, max = 60): string {
  return String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").replace(/[–—]/g, '-')
    .toUpperCase().replace(/[~*:^|\\]/g, ' ').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

const TITLES = new Set(['DR', 'DOCTOR', 'MD', 'NP', 'FNP', 'DNP', 'ARNP', 'APRN', 'PA-C', 'PAC', 'MBBS', 'PHD', 'DPM', 'DDS', 'DMD', 'DC', 'RN', 'MS',
  'SLP', 'CCC', 'CCC-SLP', 'SLP-CCC', 'SLPD', 'OTR', 'OTR/L', 'OTD', 'DPT', 'PT', 'OT', 'LMFT', 'MSPT', 'MOT', 'MED']);
// These are also surnames (Jane Do, Yo-Yo Ma), so they only count as a title in capitals after a full name.
const MAYBE_TITLES = new Set(['DO', 'MA', 'PA', 'OD']);
const PARTICLES = new Set(['DE', 'LA', 'DEL', 'VAN', 'VON', 'DER', 'DEN', 'ST', 'DA', 'DOS', 'DI', 'LE']);

/** 'Dr. Jane Smith, MD' and 'Smith, Jane' both give Smith and Jane. Null when there is no first and last name. */
export function splitPersonName(raw: unknown): { last: string; first: string; middle: string } | null {
  const whole = String(raw ?? '').replace(/\./g, '').trim();
  const allCaps = whole === whole.toUpperCase();
  const title = (w: string) => TITLES.has(w.toUpperCase());
  const parts = whole.split(',').map((p) => p.trim().split(/\s+/).filter(Boolean));
  let words = parts[0] || [];
  const given = (parts[1] || []).filter((w) => !title(w) && !(MAYBE_TITLES.has(w) && (!allCaps || (parts[1] || []).length > 1)));
  while (words.length > 1 && title(words[0])) words = words.slice(1);
  if (given.length > 0 && !(words.length > 1 && given.every((w) => MAYBE_TITLES.has(w.toUpperCase())))) {
    return { last: text(words.join(' ')), first: text(given[0], 35), middle: text(given.slice(1).join(' '), 25) };
  }
  while (words.length > 2 && (title(words[words.length - 1]) || (!allCaps && MAYBE_TITLES.has(words[words.length - 1])))) words = words.slice(0, -1);
  if (words.length < 2) return null;
  let at = words.findIndex((w, i) => i > 0 && PARTICLES.has(w.toUpperCase()));
  if (at < 0 || at === words.length - 1) at = words.length - 1;
  return { last: text(words.slice(at).join(' ')), first: text(words[0], 35), middle: text(words.slice(1, at).join(' '), 25) };
}

/** What kind of insurance this is (SBR09). */
function filingCode(type: ClaimInsuranceType, payer: unknown): string {
  if (type === 'medicare') return 'MB';
  if (type === 'medicaid') return 'MC';
  if (type === 'tricare' || type === 'champva') return 'CH';
  if (type === 'feca') return 'OF';
  return /blue ?(cross|shield)|\bbcbs/i.test(String(payer || '')) ? 'BL' : 'CI';
}

interface Line { code: string; units: number; cents: number; mods: string[]; pointers: number[]; date: string; place: string }

/** Everything the file says, worked out once, for both the check and the file. */
function gather({ client, practice, notes, fees = [], signer, groupNpi }: Claim837Params) {
  const type = claimInsuranceType(client);
  const medicare = type === 'medicare';
  const ownNpi = digits(practice?.npi);
  const group = digits(groupNpi).length === 10 ? digits(groupNpi) : '';
  const diagnoses = Array.from(new Set([client?.primary_dx_code, ...parse(client?.secondary_dx).map((d) => d?.code)].map(alnum).filter(Boolean))).slice(0, 12);
  const lines: Line[] = [];
  // Who treated. The group's number on a visit means the clinician's own, as on the paper form.
  const treating = new Set<string>();
  for (const note of notes) {
    const codes = noteCptLines(note);
    if (codes.length === 0) continue;
    const stamped = digits(note.rendering_provider_npi);
    treating.add(stamped && stamped !== group ? stamped : ownNpi);
    const charges = splitVisitCharge(note, codes, fees);
    const pointers = parse(note.diagnosis_pointers).map(Number).filter((p) => Number.isInteger(p) && p >= 1 && p <= diagnoses.length).slice(0, 4);
    codes.forEach((c, i) => lines.push({
      code: c.code, units: c.units, cents: Math.round((charges[i] || 0) * 100), mods: claimModifiers(note, client).slice(0, 4),
      pointers: pointers.length > 0 ? pointers : [1], date: day(note.date_of_service), place: digits(note.place_of_service) || '11',
    }));
  }
  // Medicare has no family plans: the patient is always the person insured.
  const relationship = medicare ? '18' : String(client?.subscriber_relationship || '18');
  return {
    type, medicare, ownNpi, group, diagnoses, lines, treating, relationship, isSelf: relationship === '18',
    clinician: splitPersonName(signer?.name), referring: splitPersonName(client?.referring_physician), taxId: digits(practice?.tax_id),
    accident: client?.auto_accident === 'Y' || client?.other_accident === 'Y',
  };
}

/** What would get the electronic claim sent back, in plain words. Empty when it is ready. */
export function claim837Problems(params: Claim837Params): string[] {
  const { client, practice } = params;
  const g = gather(params);
  const out: string[] = [];
  const need = (ok: unknown, message: string) => { if (!ok) out.push(message); };
  const place = 'in Settings > Practice Information.';
  const provider = 'in Settings > Provider Information.';

  need(text(practice?.name), `Add the practice name ${place}`);
  need(text(practice?.address) && text(practice?.city) && text(practice?.state), `Add the practice address ${place}`);
  need(digits(practice?.zip).length === 9, `Add all 9 digits of the practice ZIP code (like 93701-1234) ${place} Electronic claims need the last 4.`);
  need(digits(practice?.phone).length >= 10, `Add the practice phone number ${place}`);
  need(g.taxId.length === 9, `Add the 9-digit Tax ID ${provider}`);
  need(g.ownNpi.length === 10, `Add your 10-digit NPI ${provider}`);
  need(g.clinician, 'Add your first and last name in Settings > Signature.');

  need(text(client?.first_name) && text(client?.last_name), 'Add the patient’s first and last name in the chart.');
  need(day(client?.dob).length === 8, 'Add the patient’s date of birth in the chart.');
  need(text(client?.address) && text(client?.city) && text(client?.state) && [5, 9].includes(digits(client?.zip).length), 'Add the patient’s full address in the chart.');
  need(text(client?.insurance_payer), 'Add the insurance name in the chart.');
  need(text(client?.insurance_payer_id), 'Add the insurance’s Payer ID in the chart.');
  need(alnum(client?.insurance_member_id), 'Add the member ID in the chart.');
  need(g.isSelf || (text(client?.subscriber_first_name) && text(client?.subscriber_last_name)), 'Add the name of the person who holds the insurance in the chart.');
  need(g.diagnoses.length > 0, 'Add a diagnosis code in the chart.');
  need(!text(client?.service_facility_name), 'Use Paper for this one. PocketChart can’t put a facility’s address on an electronic claim yet.');
  need(!g.accident || day(client?.onset_date).length === 8, 'Add the accident date (the onset date) in the chart.');
  need(client?.auto_accident !== 'Y' || text(client?.auto_accident_state), 'Add the state where the car accident happened in the chart.');

  need(g.lines.length > 0, 'None of these visits has a billing code.');
  need(g.lines.length <= 50, 'A claim holds 50 billing codes. Split this one into smaller claims.');
  need(g.lines.every((l) => l.cents > 0), 'A billing code has no charge. Add it to the visit or to your Fee Schedule.');
  need(g.lines.every((l) => l.date.length === 8), 'A visit has no date.');
  need(g.treating.size <= 1, 'These visits were done by different clinicians. Make a claim for each clinician.');
  return out;
}

/** Writes the file. Run claim837Problems first: this does not check. */
export function buildClaim837(params: Claim837Params, envelope: Claim837Envelope, controlNumber: number, now = new Date()): string {
  const { client, practice, claimNumber, replacesPayerClaim } = params;
  const g = gather(params);
  const two = (n: number) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  const time = two(now.getHours()) + two(now.getMinutes());
  const control = String(controlNumber % 1e9).padStart(9, '0');
  const sender = text(envelope.senderId, 15);
  const receiver = text(envelope.receiverId, 15);
  const claimId = text(claimNumber, 20);

  const out: string[] = [];
  // Empty parts at the end of a line are left off, as the format asks.
  const seg = (...parts: Array<string | number>) => { out.push(`${parts.join('*').replace(/\*+$/, '')}~`); };
  const person = (code: string, p: { last: string; first: string; middle: string }, npi: string) =>
    seg('NM1', code, 1, p.last, p.first, p.middle, '', '', npi ? 'XX' : '', npi);
  const place = (from: any) => { seg('N3', text(from?.address, 55)); seg('N4', text(from?.city, 30), text(from?.state, 2), digits(from?.zip)); };
  const sex = client.gender === 'M' || client.gender === 'F' ? client.gender : 'U';
  const clinician = g.clinician || { last: text(practice?.name), first: '', middle: '' };
  const taxonomy = alnum(practice?.taxonomy_code);

  out.push(`ISA*00*${' '.repeat(10)}*00*${' '.repeat(10)}*ZZ*${sender.padEnd(15)}*ZZ*${receiver.padEnd(15)}*${today.slice(2)}*${time}*^*00501*${control}*0*P*:~`);
  seg('GS', 'HC', sender, receiver, today, time, Number(control), 'X', '005010X222A1');
  seg('ST', 837, '0001', '005010X222A1');
  seg('BHT', '0019', '00', claimId, today, time, 'CH');

  // Sender and receiver
  seg('NM1', 41, 2, text(practice?.name), '', '', '', '', 46, sender);
  seg('PER', 'IC', text(practice?.name), 'TE', digits(practice?.phone).slice(-10));
  seg('NM1', 40, 2, text(envelope.receiverName), '', '', '', '', 46, receiver);

  // Who is billing: the group under its own NPI, or the clinician as a person
  seg('HL', 1, '', 20, 1);
  if (taxonomy) seg('PRV', 'BI', 'PXC', taxonomy);
  if (g.group) seg('NM1', 85, 2, text(practice?.name), '', '', '', '', 'XX', g.group);
  else person('85', clinician, g.ownNpi);
  place(practice);
  seg('REF', /^\d{3}-\d{2}-\d{4}$/.test(String(practice?.tax_id || '').trim()) ? 'SY' : 'EI', g.taxId);

  // Who holds the insurance
  seg('HL', 2, 1, 22, g.isSelf ? 0 : 1);
  seg('SBR', 'P', g.isSelf ? 18 : '', g.medicare ? '' : text(client.insurance_group, 50), '', '', '', '', '', filingCode(g.type, client.insurance_payer));
  seg('NM1', 'IL', 1, text(g.isSelf ? client.last_name : client.subscriber_last_name), text(g.isSelf ? client.first_name : client.subscriber_first_name, 35),
    '', '', '', 'MI', alnum(client.insurance_member_id));
  const patient = () => { place(client); seg('DMG', 'D8', day(client.dob), sex); };
  if (g.isSelf) patient();
  seg('NM1', 'PR', 2, text(client.insurance_payer), '', '', '', '', 'PI', text(client.insurance_payer_id, 80));
  if (!g.isSelf) {
    seg('HL', 3, 2, 23, 0);
    seg('PAT', ['01', '19', '20', '21'].includes(g.relationship) ? g.relationship : 'G8');
    seg('NM1', 'QC', 1, text(client.last_name), text(client.first_name, 35));
    patient();
  }

  // The claim
  const total = g.lines.reduce((sum, l) => sum + l.cents, 0);
  const pos = g.lines[0]?.place || '11';
  const replaces = g.medicare ? '' : text(replacesPayerClaim, 50);
  const causes = [client.auto_accident === 'Y' && 'AA', client.employment_related === 'Y' && 'EM', client.other_accident === 'Y' && 'OA'].filter(Boolean) as string[];
  const related = client.auto_accident === 'Y' ? [causes[0], causes[1] || '', causes[2] || '', text(client.auto_accident_state, 2)].join(':') : causes.join(':');
  seg('CLM', claimId, money(total), '', '', `${pos}:B:${replaces ? 7 : 1}`, 'Y', client.claim_accept_assignment === 'N' ? 'C' : 'A',
    client.claim_accept_assignment === 'N' ? 'N' : 'Y', 'Y', '', related);
  const onset = day(client.onset_date);
  if (onset && g.accident) seg('DTP', 439, 'D8', onset);
  else if (onset) seg('DTP', ['431', '454', '484'].includes(String(client.onset_qualifier)) ? client.onset_qualifier : 431, 'D8', onset);
  if (text(client.prior_auth_number)) seg('REF', 'G1', text(client.prior_auth_number, 50));
  if (replaces) seg('REF', 'F8', replaces);
  seg('REF', 'D9', claimId);
  if (text(client.additional_claim_info)) seg('NTE', 'ADD', text(client.additional_claim_info, 80));
  seg('HI', ...g.diagnoses.map((code, i) => `${i === 0 ? 'ABK' : 'ABF'}:${code}`));

  // The doctor, then the clinician when the group bills
  const supervising = client.referring_physician_qualifier === 'DQ';
  const doctor = () => { if (g.referring && digits(client.referring_npi).length === 10) person(supervising ? 'DQ' : 'DN', g.referring, digits(client.referring_npi)); };
  if (!supervising) doctor();
  const treating = Array.from(g.treating)[0] || g.ownNpi;
  if (treating !== (g.group || g.ownNpi)) {
    person('82', clinician, treating);
    if (taxonomy) seg('PRV', 'PE', 'PXC', taxonomy);
  }
  if (supervising) doctor();

  g.lines.forEach((l, i) => {
    seg('LX', i + 1);
    seg('SV1', ['HC', alnum(l.code), ...l.mods.map(alnum)].join(':'), money(l.cents), 'UN', l.units, l.place === pos ? '' : l.place, '', l.pointers.join(':'));
    seg('DTP', 472, 'D8', l.date);
    seg('REF', '6R', `${claimId}-${i + 1}`);
  });

  // Everything from ST up to and including this line
  seg('SE', out.length - 2 + 1, '0001');
  seg('GE', 1, Number(control));
  seg('IEA', 1, control);
  return out.join('\n');
}
