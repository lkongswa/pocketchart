import { ICD10_CODES, lookupICD10, type ICD10Entry } from './icd10Data';

/** A saved diagnosis code that cannot be billed as it stands, or was saved under the wrong description. */
export interface DxProblem {
  /** -1 for the primary diagnosis, otherwise its place in the secondary list. */
  index: number;
  code: string;
  description: string;
  /** outdated: no longer a billable code. mislabeled: a good code our old list described wrongly. */
  kind: 'outdated' | 'mislabeled';
  /** What to offer instead. For a mislabeled code this includes the code itself, described correctly. */
  options: ICD10Entry[];
}

interface DxFields {
  primary_dx_code?: string | null;
  primary_dx_description?: string | null;
  secondary_dx?: unknown;
}

/** Codes that don't exist (so no longer code starts with them), or whose old label points elsewhere. */
const REPLACED: Record<string, string[]> = {
  'F81.1': ['F81.81'],
  'M75.12': ['M75.112', 'M75.122'], // our list called it "incomplete, left"; the code family is complete tears
};

/** Descriptions our list carried until 2026-12-17 that belong to a different code. */
const OLD_WRONG_LABELS: Record<string, { label: string; options: string[] }> = {
  'I69.354': { label: 'Hemiplegia following cerebral infarction, right nondominant', options: ['I69.353', 'I69.354'] },
  'M51.16': { label: 'Intervertebral disc degeneration, lumbar', options: ['M51.360', 'M51.361', 'M51.362', 'M51.369', 'M51.16'] },
  'M51.17': { label: 'Intervertebral disc degeneration, lumbosacral', options: ['M51.370', 'M51.371', 'M51.372', 'M51.379', 'M51.17'] },
  'M75.100': { label: 'Unspecified rotator cuff tear, right', options: ['M75.101', 'M75.100'] },
  'H90.5': { label: 'Unspecified sensorineural hearing loss, bilateral', options: ['H90.3', 'H90.5'] },
  'F06.70': { label: 'Mild neurocognitive disorder, unspecified', options: ['F06.70', 'G31.84'] },
  'Q37.9': { label: 'Unspecified cleft palate with cleft lip', options: ['Q37.9', 'Q37.8'] },
};

const bare = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
const entriesFor = (codes: string[]) => codes.map((c) => lookupICD10(c)).filter((e): e is ICD10Entry => !!e);

/** What is wrong with one saved code, or null. A code we simply don't list is not called wrong. */
export function checkDxCode(code: string, description = ''): Omit<DxProblem, 'index'> | null {
  const saved = (code || '').trim().toUpperCase();
  const key = bare(saved);
  if (key.length < 3) return null;

  if (REPLACED[saved]) return { code: saved, description, kind: 'outdated', options: entriesFor(REPLACED[saved]) };

  if (!ICD10_CODES.some((e) => bare(e.code) === key)) {
    // ICD-10-CM rule: once a code has longer codes under it, the shorter one can't be billed.
    const longer = ICD10_CODES.filter((e) => bare(e.code).startsWith(key));
    return longer.length > 0 ? { code: saved, description, kind: 'outdated', options: longer.slice(0, 10) } : null;
  }

  const wrong = OLD_WRONG_LABELS[saved];
  if (wrong && description.trim().toLowerCase() === wrong.label.toLowerCase()) {
    return { code: saved, description, kind: 'mislabeled', options: entriesFor(wrong.options) };
  }
  return null;
}

/** The secondary list as saved: objects now, plain code strings in very old records. */
export function readSecondaryDx(raw: unknown): Array<{ code: string; description: string }> {
  try {
    const list = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
    if (!Array.isArray(list)) return [];
    return list.map((d: any) =>
      typeof d === 'string' ? { code: d, description: '' } : { code: String(d?.code || ''), description: String(d?.description || '') });
  } catch {
    return [];
  }
}

export function dxProblems(client: DxFields | null | undefined): DxProblem[] {
  if (!client) return [];
  const all = [
    { code: client.primary_dx_code || '', description: client.primary_dx_description || '' },
    ...readSecondaryDx(client.secondary_dx),
  ];
  return all.flatMap((d, i) => {
    const problem = checkDxCode(d.code, d.description);
    return problem ? [{ index: i - 1, ...problem }] : [];
  });
}

/** The client fields to save once a problem's code is replaced. */
export function replaceDx(client: DxFields, index: number, next: { code: string; description: string }): Partial<DxFields> {
  if (index < 0) return { primary_dx_code: next.code, primary_dx_description: next.description };
  const list = readSecondaryDx(client.secondary_dx);
  list[index] = { code: next.code, description: next.description };
  return { secondary_dx: JSON.stringify(list) };
}

/** One line for lists of warnings. */
export function dxProblemText(p: DxProblem): string {
  return p.kind === 'outdated'
    ? `Diagnosis ${p.code} is outdated or not specific enough to bill`
    : `Diagnosis ${p.code} was saved with the wrong description`;
}
