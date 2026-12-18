/**
 * Filling a practice's own fillable intake PDF from the client's chart.
 *
 * Every practice's form names its boxes differently ("dob", "DateOfBirth", "Patient DOB"…), so
 * PocketChart guesses a chart field for each box from its name, the practice checks the guesses
 * once per form, and from then on the mapped boxes are filled for each client. Boxes left on
 * "Leave blank" stay for the patient, and so do signatures and dates: those are never guessed.
 */

export type ChartFieldKey =
  | 'patient_name' | 'first_name' | 'last_name' | 'dob'
  | 'address' | 'city' | 'state' | 'zip' | 'city_state_zip' | 'full_address'
  | 'phone' | 'email' | 'gender'
  | 'referral_source'
  | 'medicare_number' | 'insurance_payer' | 'insurance_member_id' | 'insurance_group'
  | 'referring_physician' | 'referring_physician_full'
  | 'onset_month_year' | 'onset_date'
  | 'diagnosis';

export interface ChartFieldOption {
  key: ChartFieldKey;
  label: string;
  group: 'Patient' | 'Address' | 'Insurance' | 'Medical';
  /** Shown under the choice: where the value comes from and any rule. */
  hint?: string;
}

export const CHART_FIELDS: ChartFieldOption[] = [
  { key: 'patient_name', label: 'Full name', group: 'Patient' },
  { key: 'first_name', label: 'First name', group: 'Patient' },
  { key: 'last_name', label: 'Last name', group: 'Patient' },
  { key: 'dob', label: 'Date of birth (MM/DD/YYYY)', group: 'Patient' },
  { key: 'gender', label: 'Sex / gender', group: 'Patient' },
  { key: 'phone', label: 'Phone', group: 'Patient' },
  { key: 'email', label: 'Email', group: 'Patient' },
  { key: 'referral_source', label: 'How they heard about you (referral source)', group: 'Patient' },
  { key: 'address', label: 'Street address', group: 'Address' },
  { key: 'city', label: 'City', group: 'Address' },
  { key: 'state', label: 'State', group: 'Address' },
  { key: 'zip', label: 'ZIP', group: 'Address' },
  { key: 'city_state_zip', label: 'City, state ZIP', group: 'Address' },
  { key: 'full_address', label: 'Full address (one line)', group: 'Address' },
  { key: 'medicare_number', label: 'Medicare number', group: 'Insurance', hint: 'Only when the payer is Medicare (not Medicare Advantage) and the member ID looks like a Medicare number.' },
  { key: 'insurance_payer', label: 'Insurance name', group: 'Insurance' },
  { key: 'insurance_member_id', label: 'Insurance member ID', group: 'Insurance' },
  { key: 'insurance_group', label: 'Insurance group number', group: 'Insurance' },
  { key: 'referring_physician', label: 'Referring physician: name', group: 'Medical', hint: 'The referring physician is not always the primary doctor.' },
  { key: 'referring_physician_full', label: 'Referring physician: name, address, phone', group: 'Medical', hint: "Name, clinic, address and phone from your physician list when the client is linked to one; otherwise the name only." },
  { key: 'onset_month_year', label: 'Onset (MM/YYYY)', group: 'Medical' },
  { key: 'onset_date', label: 'Onset date (MM/DD/YYYY)', group: 'Medical' },
  { key: 'diagnosis', label: 'Diagnosis (primary)', group: 'Medical', hint: 'Your diagnosis wording, which may not be how the patient would describe it.' },
];

export const CHART_FIELD_KEYS = new Set<string>(CHART_FIELDS.map((f) => f.key));

/** One fill-in box found in an uploaded PDF. */
export interface PdfFieldInfo {
  name: string;
  /** 1-based page the box is on (0 when unknown). */
  page: number;
  /** 'text' boxes can be filled; others (checkboxes, signatures…) are listed but left alone. */
  kind: 'text' | 'other';
  multiline?: boolean;
}

/** Box name → chart field. A missing key (or '') means "leave blank". */
export type PdfFieldMap = Record<string, ChartFieldKey | ''>;

/** "PatientDOB_1" → "patient dob 1"; used for guessing and for showing names to people. */
export function humanizeFieldName(name: string): string {
  return String(name || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Best guess of the chart field for a box, from its name. Conservative on purpose: anything
 * about signatures, dates, other people (doctor, emergency contact, guardian, employer) or a
 * second insurance stays blank unless the practice picks something.
 */
export function guessChartField(fieldName: string): ChartFieldKey | '' {
  const n = ` ${humanizeFieldName(fieldName)} `;
  const has = (re: RegExp) => re.test(n);

  if (has(/ (sign|signature|initials?|witness) /)) return '';
  if (has(/ (supplement\w*|secondary|second|other insurance|medigap) /)) return '';
  if (has(/ (emergency|guardian|parent|spouse|caregiver|responsible|employer|contact person|relationship) /)) return '';
  if (has(/ (dob|birth|birthdate|birthday) /) || has(/ date of birth /)) return 'dob';
  // Onset only when the box asks for a date ("working at onset?" is a yes/no question).
  if ((has(/ onset /) && has(/ (date|month|year|mm|when) /)) || has(/ (date it began|injury date|illness began|onset date) /)) {
    return has(/ (month|mm yyyy|mmyyyy|year) /) && !has(/ day /) ? 'onset_month_year' : 'onset_date';
  }
  if (has(/ onset /)) return '';
  if (has(/ date /)) return ''; // today's date and the like: the patient writes it
  if (has(/ medicare /)) return 'medicare_number';
  if (has(/ referr\w* (doctor|physician|provider|md) /) || has(/ referring /)) return 'referring_physician';
  // Primary doctor: the referring physician (with address and phone when linked to the physician list).
  if (has(/ (primary|family) (care )?(doctor|physician|provider|md) /) || has(/ pcp /)) return 'referring_physician_full';
  if (has(/ (doctor|physician|provider|pcp|md|clinic|pharmacy) /)) return '';
  if (has(/ (how heard|hear about|heard about|referral source|referred by|how did you hear) /)) return 'referral_source';
  if (has(/ (e mail|email) /)) return 'email';
  if (has(/ (phone|tel|telephone|cell|mobile) /)) return 'phone';
  if (has(/ (sex|gender) /)) return 'gender';
  if (has(/ (city state zip|csz|city st zip) /)) return 'city_state_zip';
  if (has(/ (zip|postal|zipcode) /)) return 'zip';
  if (has(/ city /)) return 'city';
  if (has(/ state /) && !has(/ statement /)) return 'state';
  if (has(/ (street|address|addr) /)) return 'address';
  if (has(/ (member id|member number|policy|subscriber id|insurance id|id number) /)) return 'insurance_member_id';
  if (has(/ group /)) return 'insurance_group';
  if (has(/ (insurance|payer|carrier|plan name) /)) return 'insurance_payer';
  if (has(/ (first name|given name|fname) /)) return 'first_name';
  if (has(/ (last name|surname|family name|lname) /)) return 'last_name';
  if (has(/ (patient|client|full|your)? ?name /)) return 'patient_name';
  return '';
}

/** Guesses for every fillable box of a form. */
export function guessFieldMap(fields: PdfFieldInfo[]): PdfFieldMap {
  const map: PdfFieldMap = {};
  for (const f of fields) map[f.name] = f.kind === 'text' ? guessChartField(f.name) : '';
  return map;
}

/** Medicare Beneficiary Identifier: 11 characters, e.g. 1EG4-TE5-MK73 (dashes optional). */
export function looksLikeMbi(id: string): boolean {
  const s = String(id || '').replace(/[\s-]/g, '').toUpperCase();
  return /^[1-9][AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9][0-9][AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9][0-9][AC-HJKMNP-RT-Y]{2}[0-9]{2}$/.test(s);
}

export interface AutofillClient {
  first_name?: string | null;
  last_name?: string | null;
  dob?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  phone?: string | null;
  email?: string | null;
  gender?: string | null;
  referral_source?: string | null;
  insurance_payer?: string | null;
  insurance_member_id?: string | null;
  insurance_group?: string | null;
  referring_physician?: string | null;
  onset_date?: string | null;
  primary_dx_code?: string | null;
  primary_dx_description?: string | null;
}

export interface AutofillPhysician {
  name?: string | null;
  clinic_name?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  phone?: string | null;
}

const ymd = (s?: string | null) => /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
const clean = (s?: string | null) => String(s || '').trim();

/** The value a chart field gives for one client ('' when the chart has nothing for it). */
export function chartFieldValue(key: ChartFieldKey, c: AutofillClient, doctor?: AutofillPhysician | null): string {
  const cityStateZip = [clean(c.city), [clean(c.state), clean(c.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  switch (key) {
    case 'patient_name': return [clean(c.first_name), clean(c.last_name)].filter(Boolean).join(' ');
    case 'first_name': return clean(c.first_name);
    case 'last_name': return clean(c.last_name);
    case 'dob': { const m = ymd(c.dob); return m ? `${m[2]}/${m[3]}/${m[1]}` : clean(c.dob); }
    case 'gender': return clean(c.gender);
    case 'phone': return clean(c.phone);
    case 'email': return clean(c.email);
    case 'referral_source': return clean(c.referral_source);
    case 'address': return clean(c.address);
    case 'city': return clean(c.city);
    case 'state': return clean(c.state);
    case 'zip': return clean(c.zip);
    case 'city_state_zip': return cityStateZip;
    case 'full_address': return [clean(c.address), cityStateZip].filter(Boolean).join(', ');
    case 'medicare_number': {
      const payer = clean(c.insurance_payer);
      const id = clean(c.insurance_member_id);
      return /medicare/i.test(payer) && !/advantage|\bMA\b|replacement/i.test(payer) && looksLikeMbi(id) ? id : '';
    }
    case 'insurance_payer': return clean(c.insurance_payer);
    case 'insurance_member_id': return clean(c.insurance_member_id);
    case 'insurance_group': return clean(c.insurance_group);
    case 'referring_physician': return clean(doctor?.name) || clean(c.referring_physician);
    case 'referring_physician_full': {
      const name = clean(doctor?.name) || clean(c.referring_physician);
      if (!doctor) return name;
      const place = [clean(doctor.clinic_name), clean(doctor.address),
        [clean(doctor.city), [clean(doctor.state), clean(doctor.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ')]
        .filter(Boolean).join(', ');
      return [name, place, clean(doctor.phone)].filter(Boolean).join(' · ');
    }
    case 'onset_month_year': { const m = ymd(c.onset_date); return m ? `${m[2]}/${m[1]}` : ''; }
    case 'onset_date': { const m = ymd(c.onset_date); return m ? `${m[2]}/${m[3]}/${m[1]}` : clean(c.onset_date); }
    case 'diagnosis': return clean(c.primary_dx_description);
    default: return '';
  }
}

/** Box name → text to put in it, for one client. Only mapped boxes with a value are included. */
export function buildFieldValues(map: PdfFieldMap, c: AutofillClient, doctor?: AutofillPhysician | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [box, key] of Object.entries(map || {})) {
    if (!key || !CHART_FIELD_KEYS.has(key)) continue;
    const v = chartFieldValue(key as ChartFieldKey, c, doctor);
    if (v) out[box] = v;
  }
  return out;
}
