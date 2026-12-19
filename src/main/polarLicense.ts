import type { AppTier } from '../shared/types';
import type { LicenseValidationResult } from './licenseValidation';

/**
 * License keys sold through Polar (polar.sh), the store PocketChart moved to from
 * Lemon Squeezy. Keys already sold through Lemon Squeezy keep using the Lemon Squeezy
 * calls in main.ts; which store a key belongs to is decided by licenseProviderForKey.
 *
 * These are Polar's customer-portal endpoints: built for desktop apps, no token needed,
 * the organization id stands in for one. API reference:
 * https://polar.sh/docs/api-reference/customer-portal/license-keys/validate
 */

/** PocketChart's organization on Polar. Not a secret. */
export const POLAR_ORGANIZATION_ID = '01f78a93-2928-47a7-92fc-f63ecbd9acf8';

/** Every key Polar issues for PocketChart starts with this (set on the license key benefit). */
export const POLAR_KEY_PREFIX = 'POCKETCHART-';

const POLAR_LICENSE_API = 'https://api.polar.sh/v1/customer-portal/license-keys';

export type LicenseProvider = 'polar' | 'lemonsqueezy';

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  status: number;
  ok: boolean;
  json: () => Promise<any>;
}>;

/**
 * Which store issued this key. A stored answer wins (it was written when the key was
 * activated); otherwise the prefix decides, and anything without it is a Lemon Squeezy key.
 */
export function licenseProviderForKey(licenseKey: string, storedProvider?: string | null): LicenseProvider {
  if (storedProvider === 'polar' || storedProvider === 'lemonsqueezy') return storedProvider;
  return licenseKey.trim().toUpperCase().startsWith(POLAR_KEY_PREFIX) ? 'polar' : 'lemonsqueezy';
}

function post(fetchFn: FetchLike, action: 'activate' | 'validate' | 'deactivate', body: Record<string, unknown>) {
  return fetchFn(`${POLAR_LICENSE_API}/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ organization_id: POLAR_ORGANIZATION_ID, ...body }),
  });
}

async function readJson(response: { json: () => Promise<any> }): Promise<any> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export interface PolarActivationResult {
  valid: boolean;
  tier: AppTier;
  subscriptionStatus: string | null;
  subscriptionExpiresAt: string | null;
  /** Polar's activation id for this computer. Stored and sent with every later check. */
  instanceId: string | null;
  activationLimit: number | null;
  /** Polar does not report how many computers a key is on, so this is always null. */
  activationUsage: number | null;
  error?: string;
}

function activationFailure(error: string): PolarActivationResult {
  return {
    valid: false,
    tier: 'unlicensed',
    subscriptionStatus: null,
    subscriptionExpiresAt: null,
    instanceId: null,
    activationLimit: null,
    activationUsage: null,
    error,
  };
}

/** Register this computer against the key. Counts toward the key's computer limit. */
export async function activatePolarLicense(
  licenseKey: string,
  deviceLabel: string,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): Promise<PolarActivationResult> {
  try {
    const response = await post(fetchFn, 'activate', {
      key: licenseKey.trim(),
      label: (deviceLabel || '').trim().slice(0, 200) || 'PocketChart',
    });
    const data = await readJson(response);

    if (response.status === 200 && data?.id && data?.license_key?.status === 'granted') {
      return {
        valid: true,
        tier: 'pro',
        subscriptionStatus: null,
        subscriptionExpiresAt: data.license_key.expires_at || null,
        instanceId: String(data.id),
        activationLimit: typeof data.license_key.limit_activations === 'number' ? data.license_key.limit_activations : null,
        activationUsage: null,
      };
    }

    if (response.status === 404) {
      return activationFailure('That license key was not found. Check that you copied the whole key, including "POCKETCHART-" at the start.');
    }

    if (response.status === 403) {
      // Polar uses one answer for "already on as many computers as it allows" and
      // "no longer active"; the detail text usually says which.
      const detail = String(data?.detail || '');
      if (/limit/i.test(detail)) {
        return activationFailure(
          'This license key is already in use on as many computers as it allows. On a computer you no longer use, open Settings and choose Deactivate, or remove that computer from your purchase page at polar.sh. Then try again.',
        );
      }
      return activationFailure(
        'This license key could not be turned on. It may already be in use on as many computers as it allows, or it is no longer active. Email support@pocketchart.app if you need help.',
      );
    }

    if (response.status === 422) {
      return activationFailure('That does not look like a PocketChart license key. Check that you copied the whole key.');
    }

    // A server error or a reply we do not recognise: treat like being offline.
    return activationFailure('network_error');
  } catch (err: any) {
    console.warn('Polar activation failed (offline?):', err?.message);
    return activationFailure('network_error');
  }
}

function granted(data: any): boolean {
  return data?.status === 'granted';
}

/**
 * Re-check a key that already activated on this computer.
 *
 * Same rule as the Lemon Squeezy check: only a clear statement can change the stored
 * license. Polar answers 404 for several different things (key revoked, expired, wrong
 * activation), so a 404 alone is 'unverifiable' and the license stays. The one clear case
 * is: the key still validates on its own, but not with this computer's activation — the
 * owner removed this computer from the key — and then this computer loses the license.
 */
export async function validatePolarLicense(
  licenseKey: string,
  activationId: string | null,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): Promise<LicenseValidationResult> {
  const unverifiable: LicenseValidationResult = {
    valid: false,
    tier: 'unlicensed',
    subscriptionStatus: null,
    subscriptionExpiresAt: null,
    error: 'unverifiable',
  };

  try {
    const key = licenseKey.trim();
    const response = await post(fetchFn, 'validate', activationId ? { key, activation_id: activationId } : { key });
    const data = await readJson(response);

    if (response.status === 200 && granted(data)) {
      return { valid: true, tier: 'pro', subscriptionStatus: null, subscriptionExpiresAt: data.expires_at || null };
    }

    if (response.status === 404 && data?.error === 'ResourceNotFound' && activationId) {
      const keyOnly = await post(fetchFn, 'validate', { key });
      const keyOnlyData = await readJson(keyOnly);
      if (keyOnly.status === 200 && granted(keyOnlyData)) {
        return {
          valid: false,
          tier: 'unlicensed',
          subscriptionStatus: null,
          subscriptionExpiresAt: null,
          error: 'This computer was removed from the license',
        };
      }
    }

    console.warn(`Polar gave no clear answer on the license (HTTP ${response.status}); keeping stored license`);
    return unverifiable;
  } catch (err: any) {
    console.warn('Polar validation failed (offline?):', err?.message);
    return { valid: false, tier: 'unlicensed', subscriptionStatus: null, subscriptionExpiresAt: null, error: 'network_error' };
  }
}

/** Free this computer's place on the key. Never throws: deactivating locally must still work offline. */
export async function deactivatePolarLicense(
  licenseKey: string,
  activationId: string,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): Promise<boolean> {
  try {
    const response = await post(fetchFn, 'deactivate', { key: licenseKey.trim(), activation_id: activationId });
    return response.status === 204;
  } catch (err: any) {
    console.warn('Failed to deactivate with Polar:', err?.message);
    return false;
  }
}

/** How many computers the key allows, or null if Polar could not be asked. */
export async function getPolarActivationLimit(
  licenseKey: string,
  activationId: string | null,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): Promise<number | null> {
  try {
    const key = licenseKey.trim();
    const response = await post(fetchFn, 'validate', activationId ? { key, activation_id: activationId } : { key });
    const data = await readJson(response);
    return response.status === 200 && typeof data?.limit_activations === 'number' ? data.limit_activations : null;
  } catch {
    return null;
  }
}
