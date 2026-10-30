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
];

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
