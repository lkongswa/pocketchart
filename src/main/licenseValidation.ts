import type { AppTier } from '../shared/types';

export interface LicenseValidationResult {
  valid: boolean;
  tier: AppTier;
  subscriptionStatus: string | null;
  subscriptionExpiresAt: string | null;
  error?: string;
}

/**
 * A re-check that taught us nothing: the request never completed
 * ('network_error') or the server answered with something that is not a clear
 * verdict on this key ('unverifiable'). Callers keep whatever is stored.
 */
export function isInconclusiveLicenseCheck(result: { error?: string }): boolean {
  return result.error === 'network_error' || result.error === 'unverifiable';
}

/**
 * Turn the body of a license-server /validate reply into a verdict.
 *
 * This only ever runs for a key that already activated successfully on this
 * machine, so the one thing allowed to change its standing is an explicit
 * statement about the key itself: valid, expired, or disabled. Anything else —
 * an error page, "not found", an empty or reshaped body, a server that has been
 * switched off — is 'unverifiable' and must not take the license away.
 */
export function interpretLicenseValidation(data: any): LicenseValidationResult {
  const keyStatus: unknown = data?.license_key?.status;
  const productName = String(data?.meta?.product_name || '').toLowerCase();
  const variantName = String(data?.meta?.variant_name || '').toLowerCase();
  const isPro = productName.includes('pro') || variantName.includes('pro');

  if (data?.valid === true) {
    let tier: AppTier = isPro ? 'pro' : 'basic';
    let subscriptionStatus: string | null = null;

    if (keyStatus === 'active') {
      subscriptionStatus = 'active';
    } else if (keyStatus === 'expired') {
      subscriptionStatus = 'expired';
      if (tier === 'pro') tier = 'basic';
    } else if (keyStatus === 'disabled') {
      subscriptionStatus = 'cancelled';
      if (tier === 'pro') tier = 'basic';
    }

    return {
      valid: true,
      tier,
      subscriptionStatus,
      subscriptionExpiresAt: data.license_key?.expires_at || null,
    };
  }

  if (keyStatus === 'expired' || keyStatus === 'disabled') {
    return {
      valid: false,
      tier: 'basic',
      subscriptionStatus: keyStatus === 'expired' ? 'expired' : 'cancelled',
      subscriptionExpiresAt: data.license_key?.expires_at || null,
      error: isPro
        ? `Subscription ${keyStatus === 'expired' ? 'expired' : 'cancelled'}`
        : data.error || 'License expired',
    };
  }

  return {
    valid: false,
    tier: 'unlicensed',
    subscriptionStatus: null,
    subscriptionExpiresAt: null,
    error: 'unverifiable',
  };
}
