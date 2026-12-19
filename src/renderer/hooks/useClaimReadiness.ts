import { useEffect, useMemo, useState } from 'react';
import type { Client, Practice, Note, CMS1500Readiness, CMS1500ReadinessCheck } from '../../shared/types';
import { dxProblems, dxProblemText } from '../../shared/dxCheck';
import { checkVisitsForClaim, claimInsuranceType, looksLikeMbi, type ClaimFee } from '../../shared/claimChecks';

export interface ClaimReadinessOptions {
  mode?: 'cms1500' | '837P';
  clearinghouseConnected?: boolean;
  /** The fee schedule. With it, a visit that has no charge of its own is priced the way the claim form prices it. */
  fees?: ClaimFee[];
  /**
   * The clinician's name and credentials from Settings > Signature, for box 31.
   * Leave undefined while they are still loading: the check is skipped until they are known.
   */
  signer?: ClaimSigner;
}

export interface ClaimSigner {
  name: string;
  credentials: string;
}

/** Loads the name and credentials box 31 will print (Settings > Signature). Undefined until loaded. */
export function useClaimSigner(): ClaimSigner | undefined {
  const [signer, setSigner] = useState<ClaimSigner | undefined>(undefined);
  useEffect(() => {
    let live = true;
    Promise.all([window.api.settings.get('signature_name'), window.api.settings.get('signature_credentials')])
      .then(([name, credentials]) => {
        if (live) setSigner({ name: String(name || '').trim(), credentials: String(credentials || '').trim() });
      })
      .catch(() => { /* leave the check off rather than report a false problem */ });
    return () => { live = false; };
  }, []);
  return signer;
}

/**
 * computeClaimReadiness — Pure function for CMS-1500 / 837P pre-flight checks.
 * Can be used outside of React components (e.g., in BillingPage loops).
 */
export function computeClaimReadiness(
  client: Client | null,
  practice: Practice | null,
  notes?: Note[],
  options?: ClaimReadinessOptions
): CMS1500Readiness {
  if (!client) {
    return { ready: false, checks: [], passCount: 0, failCount: 0, warnCount: 0 };
  }

  const checks: CMS1500ReadinessCheck[] = [];
  // Original Medicare has its own rules for several boxes (Medicare Claims Processing Manual ch. 26).
  const medicare = claimInsuranceType(client) === 'medicare';

  // --- Patient Info (Box 1-5) ---
  checks.push({
    field: 'insurance_payer',
    label: 'Insurance Payer (Box 1)',
    status: client.insurance_payer ? 'pass' : 'fail',
    message: client.insurance_payer ? undefined : 'Insurance payer is required',
  });

  const mbiLooksWrong = medicare && !!client.insurance_member_id && !looksLikeMbi(client.insurance_member_id);
  checks.push({
    field: 'insurance_member_id',
    label: medicare ? 'Medicare Number (Box 1a)' : 'Member ID (Box 1a)',
    status: !client.insurance_member_id ? 'fail' : mbiLooksWrong ? 'warn' : 'pass',
    message: !client.insurance_member_id
      ? 'Insurance member ID is required'
      : mbiLooksWrong
        ? 'A Medicare number has 11 letters and digits. Check it against the red, white and blue card.'
        : undefined,
  });

  const hasFullName = client.first_name && client.last_name;
  checks.push({
    field: 'patient_name',
    label: 'Patient Name (Box 2)',
    status: hasFullName ? 'pass' : 'fail',
    message: hasFullName ? undefined : 'Patient first and last name required',
  });

  checks.push({
    field: 'dob',
    label: 'Date of Birth (Box 3)',
    status: client.dob ? 'pass' : 'fail',
    message: client.dob ? undefined : 'Patient date of birth is required',
  });

  checks.push({
    field: 'gender',
    label: 'Gender (Box 3)',
    status: client.gender ? 'pass' : 'warn',
    message: client.gender ? undefined : 'Gender recommended for claims',
  });

  const hasAddress = client.address && client.city && client.state && client.zip;
  checks.push({
    field: 'address',
    label: 'Patient Address (Box 5)',
    status: hasAddress ? 'pass' : 'fail',
    message: hasAddress ? undefined : 'Complete address (street, city, state, zip) is required',
  });

  checks.push({
    field: 'phone',
    label: 'Patient Phone (Box 5)',
    status: client.phone ? 'pass' : 'warn',
    message: client.phone ? undefined : 'Phone number recommended',
  });

  // --- Insurance / Subscriber (Box 4, 6, 7, 9, 11) ---
  // On a Medicare claim the patient is always the insured, so these two do not apply.
  if (!medicare && client.subscriber_relationship !== '18') {
    const hasSub = client.subscriber_first_name && client.subscriber_last_name;
    checks.push({
      field: 'subscriber_name',
      label: 'Subscriber Name (Box 4)',
      status: hasSub ? 'pass' : 'fail',
      message: hasSub ? undefined : 'Subscriber name required when patient is not the insured',
    });
  }

  if (!medicare) {
    checks.push({
      field: 'insurance_group',
      label: 'Group Number (Box 11)',
      status: client.insurance_group ? 'pass' : 'warn',
      message: client.insurance_group ? undefined : 'Group number recommended',
    });
  }

  // --- Diagnosis (Box 21) ---
  checks.push({
    field: 'primary_dx_code',
    label: 'Primary Diagnosis (Box 21)',
    status: client.primary_dx_code ? 'pass' : 'fail',
    message: client.primary_dx_code ? undefined : 'At least one ICD-10 diagnosis code is required',
  });
  for (const problem of dxProblems(client)) {
    checks.push({
      field: problem.index < 0 ? 'primary_dx_code' : 'secondary_dx',
      label: `Diagnosis ${problem.code} (Box 21)`,
      status: 'warn',
      message: `${dxProblemText(problem)}. Fix it at the top of the client's chart.`,
    });
  }

  // --- Condition / Onset (Box 10, 14) ---
  checks.push({
    field: 'onset_date',
    label: 'Date of Onset (Box 14)',
    status: client.onset_date ? 'pass' : 'warn',
    message: client.onset_date ? undefined : 'Date of onset recommended for claims',
  });

  // --- Signatures (Box 12, 13) ---
  checks.push({
    field: 'patient_signature_source',
    label: 'Patient Signature (Box 12)',
    status: client.patient_signature_source ? 'pass' : 'fail',
    message: client.patient_signature_source ? undefined : 'Patient signature source required',
  });

  checks.push({
    field: 'insured_signature_source',
    label: 'Insured Signature (Box 13)',
    status: client.insured_signature_source ? 'pass' : 'warn',
    message: client.insured_signature_source ? undefined : 'Insured signature recommended',
  });

  // --- Referring Provider (Box 17) ---
  // Medicare sends a therapy claim back without the doctor who signed the plan of care.
  checks.push({
    field: 'referring_physician',
    label: 'Referring Provider (Box 17)',
    status: client.referring_physician ? 'pass' : medicare ? 'fail' : 'warn',
    message: client.referring_physician
      ? undefined
      : medicare
        ? 'Medicare needs the doctor who signed the plan of care'
        : 'Referring provider recommended',
  });

  const referringNpiDigits = String(client.referring_npi || '').replace(/\D/g, '');
  const referringNpiOk = referringNpiDigits.length === 10;
  checks.push({
    field: 'referring_npi',
    label: 'Referring NPI (Box 17b)',
    status: referringNpiOk ? 'pass' : medicare ? 'fail' : 'warn',
    message: referringNpiOk
      ? undefined
      : client.referring_npi
        ? 'An NPI has 10 digits'
        : medicare
          ? "Medicare needs the referring doctor's NPI"
          : 'Referring provider NPI recommended',
  });

  // --- Practice Info (Box 25, 33) ---
  checks.push({
    field: 'practice_tax_id',
    label: 'Practice Tax ID (Box 25)',
    status: practice?.tax_id ? 'pass' : 'fail',
    message: practice?.tax_id ? undefined : 'Practice Tax ID is required for claims',
  });

  checks.push({
    field: 'practice_npi',
    label: 'Billing NPI (Box 33a)',
    status: practice?.npi ? 'pass' : 'fail',
    message: practice?.npi ? undefined : 'Billing provider NPI is required',
  });

  // --- Signature (Box 31) ---
  if (options?.signer) {
    const { name, credentials } = options.signer;
    checks.push({
      field: 'signer',
      label: 'Your Signature (Box 31)',
      status: !name ? 'fail' : !credentials ? 'warn' : 'pass',
      message: !name
        ? 'Your name is missing, so box 31 would print empty. Go to Settings, then Signature, and fill in Name and Credentials.'
        : !credentials
          ? 'Your credentials are missing (for example MS, CCC-SLP). Add them in Settings, then Signature.'
          : undefined,
    });
  }

  const hasPracticeAddress = practice?.address && practice?.city && practice?.state && practice?.zip;
  checks.push({
    field: 'practice_address',
    label: 'Billing Address (Box 33)',
    status: hasPracticeAddress ? 'pass' : 'fail',
    message: hasPracticeAddress ? undefined : 'Billing provider address is required',
  });

  // --- Notes check ---
  if (notes !== undefined) {
    const signedNotes = notes.filter(n => n.signed_at);
    checks.push({
      field: 'signed_notes',
      label: 'Signed Notes',
      status: signedNotes.length > 0 ? 'pass' : 'fail',
      message: signedNotes.length > 0 ? `${signedNotes.length} signed note(s) available` : 'No signed visit is waiting for a claim',
    });

    // The visits themselves: a line with no charge, or a Medicare visit without its therapy modifier.
    checkVisitsForClaim(client, signedNotes, options?.fees || []).forEach((issue, i) => {
      checks.push({
        field: `visit_${issue.noteId}_${i}`,
        label: `Visit on ${issue.date}`,
        status: issue.severity,
        message: issue.message,
      });
    });
  }

  // --- 837P-specific checks ---
  if (options?.mode === '837P') {
    checks.push({
      field: 'clearinghouse_connection',
      label: 'Clearinghouse Connection',
      status: options.clearinghouseConnected ? 'pass' : 'fail',
      message: options.clearinghouseConnected ? undefined : 'Clearinghouse must be connected to submit electronically',
    });

    checks.push({
      field: 'edi_payer_id',
      label: 'EDI Payer ID',
      status: client.insurance_payer_id ? 'pass' : 'fail',
      message: client.insurance_payer_id ? undefined : 'EDI Payer ID is required for electronic submission',
    });

    checks.push({
      field: 'taxonomy_code',
      label: 'Taxonomy Code',
      status: (practice as any)?.taxonomy_code ? 'pass' : 'warn',
      message: (practice as any)?.taxonomy_code ? undefined : 'Taxonomy code recommended for 837P submissions',
    });
  }

  const passCount = checks.filter(c => c.status === 'pass').length;
  const failCount = checks.filter(c => c.status === 'fail').length;
  const warnCount = checks.filter(c => c.status === 'warn').length;

  return {
    ready: failCount === 0,
    checks,
    passCount,
    failCount,
    warnCount,
  };
}

/**
 * useClaimReadiness — React hook wrapper around computeClaimReadiness.
 * Returns a memoized readiness object.
 */
export function useClaimReadiness(
  client: Client | null,
  practice: Practice | null,
  notes?: Note[],
  options?: ClaimReadinessOptions
): CMS1500Readiness {
  return useMemo(
    () => computeClaimReadiness(client, practice, notes, options),
    [client, practice, notes, options?.mode, options?.clearinghouseConnected, options?.fees, options?.signer]
  );
}
