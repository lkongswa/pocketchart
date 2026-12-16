// Shared billing pick-lists used by the client setup form and the note form.

export const PLACE_OF_SERVICE_OPTIONS = [
  { value: '11', label: 'Office' },
  { value: '12', label: 'Home' },
  { value: '02', label: 'Telehealth' },
  { value: '10', label: 'Telehealth (Patient Home)' },
  { value: '22', label: 'Outpatient Hospital' },
  { value: '31', label: 'Skilled Nursing Facility' },
];

// Common modifiers for therapy
export const MODIFIER_OPTIONS = [
  { value: 'GN', label: 'GN - Speech-Language Pathology', tooltip: 'Identifies services delivered under a speech-language pathology plan of care.' },
  { value: 'GO', label: 'GO - Occupational Therapy', tooltip: 'Identifies services delivered under an occupational therapy plan of care.' },
  { value: 'GP', label: 'GP - Physical Therapy', tooltip: 'Identifies services delivered under a physical therapy plan of care.' },
  { value: '95', label: '95 - Telehealth (synchronous)', tooltip: 'Synchronous telemedicine service rendered via real-time audio and video.' },
  { value: '59', label: '59 - Distinct Procedural Service', tooltip: 'Indicates a procedure/service that is distinct from other services on the same day.' },
  { value: 'KX', label: 'KX - Requirements Met', tooltip: 'Certifies that Medicare therapy threshold requirements are met and services are medically necessary. Required when billed charges exceed the annual therapy cap.' },
  { value: '76', label: '76 - Repeat Procedure Same Physician', tooltip: 'Indicates a procedure was repeated by the same physician on the same day.' },
  { value: '77', label: '77 - Repeat Procedure Different Physician', tooltip: 'Indicates a procedure was repeated by a different physician on the same day.' },
  { value: 'CO', label: 'CO - Concurrent Outpatient Rehab', tooltip: 'Identifies concurrent outpatient rehabilitation services.' },
  { value: 'GA', label: 'GA - Signed ABN on File', tooltip: 'A signed ABN is on file and Medicare is expected to deny this service as not medically necessary. Used when the patient chose Option 1 on the ABN and wants Medicare to decide. Cannot be used with KX on the same line.' },
];

/** KX says "medically necessary"; GA says "expected to be denied as not necessary". Never both on one line. */
export const MODIFIER_CONFLICTS: Record<string, string[]> = { KX: ['GA'], GA: ['KX'] };

/** Add or remove a modifier, dropping any modifier that cannot share a claim line with it. */
export function toggleModifier(current: string[], mod: string): string[] {
  if (current.includes(mod)) return current.filter((m) => m !== mod);
  const clash = MODIFIER_CONFLICTS[mod] || [];
  return [...current.filter((m) => !clash.includes(m)), mod];
}

// ── Who pays for a visit ──

export type PayerChoice = 'insurance' | 'private';

/** True when the patient has an insurance payer on file. */
export function hasInsuranceOnFile(client: { insurance_payer?: string | null } | null | undefined): boolean {
  return !!(client?.insurance_payer || '').trim();
}

/**
 * The payer a visit ends up with. A stored answer wins; with none, the visit follows the
 * patient: insurance when a payer is on file, private pay otherwise.
 */
export function effectivePayer(stored: string | null | undefined, insuranceOnFile: boolean): PayerChoice {
  if (stored === 'insurance' || stored === 'private') return stored;
  return insuranceOnFile ? 'insurance' : 'private';
}

/** Only this case gets a tag on screen: an insured patient's visit that was set to private pay. */
export function isPrivatePayException(stored: string | null | undefined, insuranceOnFile: boolean): boolean {
  return insuranceOnFile && stored === 'private';
}

/** SQL test for "this note belongs on the insurance claim" (n = notes alias). Old rows have NULL. */
export const SQL_NOTE_IS_CLAIMABLE = "COALESCE(n.payer_type, 'insurance') != 'private' AND COALESCE(n.note_type, 'soap') != 'non_billing'";

/** Parse a stored JSON modifier list, dropping blanks/garbage. */
export function parseModifiers(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((m) => typeof m === 'string' && m.trim()).map((m) => m.trim()) : [];
  } catch {
    return [];
  }
}
