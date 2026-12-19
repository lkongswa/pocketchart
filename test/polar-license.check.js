/**
 * Checks for the Polar license key calls (src/main/polarLicense.ts).
 *
 * Run from the repo root:   node test/polar-license.check.js
 *
 * No network: every call goes to a stand-in for fetch that answers the way Polar's
 * API reference says it does. No test runner needed: the .ts files are transpiled on
 * the fly with the project's own TypeScript. Exits 1 if any check fails.
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  });
  module._compile(out.outputText, filename);
};

const polar = require(path.join(__dirname, '..', 'src', 'main', 'polarLicense.ts'));
const { isInconclusiveLicenseCheck } = require(path.join(__dirname, '..', 'src', 'main', 'licenseValidation.ts'));

let passed = 0;
let failed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
  } else {
    failed++;
    console.error(`FAIL  ${name}\n      expected ${e}\n      got      ${a}`);
  }
}

const KEY = 'POCKETCHART-1C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA';
const ACTIVATION = 'b6724bc8-7ad9-4ca0-b143-7c896fcbb6fe';
const GRANTED = { id: 'k1', key: KEY, status: 'granted', limit_activations: 2, usage: 0, validations: 3, expires_at: null };

/** A fetch stand-in: answers from `replies` in order and records what was sent. */
function fakeFetch(replies) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const reply = replies.shift();
    if (!reply) throw new Error('unexpected extra call');
    if (reply.throws) throw new Error(reply.throws);
    return {
      status: reply.status,
      ok: reply.status >= 200 && reply.status < 300,
      json: async () => {
        if (reply.body === undefined) throw new Error('no body');
        return reply.body;
      },
    };
  };
  fn.calls = calls;
  return fn;
}

(async () => {
  // ── Which store a key belongs to ──
  check('Polar key by prefix', polar.licenseProviderForKey(KEY), 'polar');
  check('Polar key, lower case and padded', polar.licenseProviderForKey('  pocketchart-abc  '), 'polar');
  check('Lemon Squeezy key (plain UUID)', polar.licenseProviderForKey('38b1460a-5104-4067-a91d-77b872934d51'), 'lemonsqueezy');
  check('Stored store wins over prefix', polar.licenseProviderForKey(KEY, 'lemonsqueezy'), 'lemonsqueezy');
  check('Unknown stored value falls back to prefix', polar.licenseProviderForKey(KEY, 'something'), 'polar');
  check('Empty key is not Polar', polar.licenseProviderForKey(''), 'lemonsqueezy');

  // ── Activate ──
  let f = fakeFetch([{ status: 200, body: { id: ACTIVATION, license_key_id: 'k1', label: 'FRONT-DESK', license_key: GRANTED } }]);
  let r = await polar.activatePolarLicense(`  ${KEY} `, 'FRONT-DESK', f);
  check('activate: goes to the activate endpoint', f.calls[0].url, 'https://api.polar.sh/v1/customer-portal/license-keys/activate');
  check('activate: sends key (trimmed), organization and label', f.calls[0].body, {
    organization_id: polar.POLAR_ORGANIZATION_ID,
    key: KEY,
    label: 'FRONT-DESK',
  });
  check('activate: success', r, {
    valid: true,
    tier: 'pro',
    subscriptionStatus: null,
    subscriptionExpiresAt: null,
    instanceId: ACTIVATION,
    activationLimit: 2,
    activationUsage: null,
  });

  f = fakeFetch([{ status: 200, body: { id: ACTIVATION, license_key: GRANTED } }]);
  await polar.activatePolarLicense(KEY, '', f);
  check('activate: empty computer name still sends a label', f.calls[0].body.label, 'PocketChart');

  r = await polar.activatePolarLicense(KEY, 'PC', fakeFetch([{ status: 403, body: { error: 'NotPermitted', detail: 'License key activation limit already reached' } }]));
  check('activate: limit reached is refused', [r.valid, r.tier, /as many computers as it allows/.test(r.error), /Deactivate/.test(r.error)], [false, 'unlicensed', true, true]);

  r = await polar.activatePolarLicense(KEY, 'PC', fakeFetch([{ status: 403, body: { error: 'NotPermitted', detail: 'License key is no longer active.' } }]));
  check('activate: other 403 is refused with the general message', [r.valid, /could not be turned on/.test(r.error)], [false, true]);

  r = await polar.activatePolarLicense(KEY, 'PC', fakeFetch([{ status: 404, body: { error: 'ResourceNotFound', detail: 'License key not found' } }]));
  check('activate: unknown key', [r.valid, /was not found/.test(r.error)], [false, true]);

  r = await polar.activatePolarLicense('x', 'PC', fakeFetch([{ status: 422, body: { detail: [] } }]));
  check('activate: malformed key', [r.valid, /does not look like/.test(r.error)], [false, true]);

  r = await polar.activatePolarLicense(KEY, 'PC', fakeFetch([{ status: 500 }]));
  check('activate: server error reads as offline', r.error, 'network_error');

  r = await polar.activatePolarLicense(KEY, 'PC', fakeFetch([{ throws: 'getaddrinfo ENOTFOUND' }]));
  check('activate: offline', [r.valid, r.error], [false, 'network_error']);

  r = await polar.activatePolarLicense(KEY, 'PC', fakeFetch([{ status: 200, body: { id: ACTIVATION, license_key: { ...GRANTED, status: 'revoked' } } }]));
  check('activate: 200 without a granted key is not a license', r.valid, false);

  // ── Validate ──
  f = fakeFetch([{ status: 200, body: { ...GRANTED, activation: { id: ACTIVATION } } }]);
  r = await polar.validatePolarLicense(KEY, ACTIVATION, f);
  check('validate: sends the activation id', f.calls[0].body, { organization_id: polar.POLAR_ORGANIZATION_ID, key: KEY, activation_id: ACTIVATION });
  check('validate: granted', r, { valid: true, tier: 'pro', subscriptionStatus: null, subscriptionExpiresAt: null });

  f = fakeFetch([{ status: 200, body: GRANTED }]);
  await polar.validatePolarLicense(KEY, null, f);
  check('validate: no activation id stored, none sent', f.calls[0].body, { organization_id: polar.POLAR_ORGANIZATION_ID, key: KEY });

  // 404 with the activation, 404 without it: revoked, expired or unknown — not a clear answer, license stays
  f = fakeFetch([
    { status: 404, body: { error: 'ResourceNotFound', detail: 'License key does not match required conditions' } },
    { status: 404, body: { error: 'ResourceNotFound', detail: 'License key does not match required conditions' } },
  ]);
  r = await polar.validatePolarLicense(KEY, ACTIVATION, f);
  check('validate: 404 both ways keeps the license', [r.error, isInconclusiveLicenseCheck(r)], ['unverifiable', true]);
  check('validate: second look is without the activation id', f.calls[1].body, { organization_id: polar.POLAR_ORGANIZATION_ID, key: KEY });

  // 404 with the activation, fine without it: this computer was removed from the key
  f = fakeFetch([
    { status: 404, body: { error: 'ResourceNotFound', detail: 'License key does not match required conditions' } },
    { status: 200, body: GRANTED },
  ]);
  r = await polar.validatePolarLicense(KEY, ACTIVATION, f);
  check('validate: computer removed from the key loses the license', [r.valid, r.tier, isInconclusiveLicenseCheck(r)], [false, 'unlicensed', false]);

  f = fakeFetch([{ status: 404, body: { error: 'ResourceNotFound' } }]);
  r = await polar.validatePolarLicense(KEY, null, f);
  check('validate: 404 with no activation stored keeps the license, one call only', [r.error, f.calls.length], ['unverifiable', 1]);

  r = await polar.validatePolarLicense(KEY, ACTIVATION, fakeFetch([{ status: 503 }]));
  check('validate: server down keeps the license', r.error, 'unverifiable');

  r = await polar.validatePolarLicense(KEY, ACTIVATION, fakeFetch([{ status: 404, body: '<html>Not found</html>' }]));
  check('validate: a 404 that is not Polar\'s own keeps the license', r.error, 'unverifiable');

  r = await polar.validatePolarLicense(KEY, ACTIVATION, fakeFetch([{ throws: 'offline' }]));
  check('validate: offline keeps the license', [r.error, isInconclusiveLicenseCheck(r)], ['network_error', true]);

  r = await polar.validatePolarLicense(KEY, ACTIVATION, fakeFetch([{ status: 200, body: { ...GRANTED, status: 'disabled' } }]));
  check('validate: 200 that is not granted keeps the license', r.error, 'unverifiable');

  // ── Deactivate ──
  f = fakeFetch([{ status: 204 }]);
  check('deactivate: 204 is success', await polar.deactivatePolarLicense(KEY, ACTIVATION, f), true);
  check('deactivate: sends key, organization and activation', [f.calls[0].url, f.calls[0].body], [
    'https://api.polar.sh/v1/customer-portal/license-keys/deactivate',
    { organization_id: polar.POLAR_ORGANIZATION_ID, key: KEY, activation_id: ACTIVATION },
  ]);
  check('deactivate: 404 is not success', await polar.deactivatePolarLicense(KEY, ACTIVATION, fakeFetch([{ status: 404, body: {} }])), false);
  check('deactivate: offline does not throw', await polar.deactivatePolarLicense(KEY, ACTIVATION, fakeFetch([{ throws: 'offline' }])), false);

  // ── Computer limit ──
  check('limit: read from validate', await polar.getPolarActivationLimit(KEY, ACTIVATION, fakeFetch([{ status: 200, body: GRANTED }])), 2);
  check('limit: unknown when Polar cannot be asked', await polar.getPolarActivationLimit(KEY, ACTIVATION, fakeFetch([{ throws: 'offline' }])), null);
  check('limit: unknown on 404', await polar.getPolarActivationLimit(KEY, ACTIVATION, fakeFetch([{ status: 404, body: { error: 'ResourceNotFound' } }])), null);

  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
