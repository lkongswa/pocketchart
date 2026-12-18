/**
 * Checks for the 2027 speech-language treatment codes (30-minute base + 15-minute add-ons).
 *
 * Run from the repo root:   node test/slp-2027-codes.check.js
 *
 * No test runner needed: the shared .ts files are transpiled on the fly with the
 * project's own TypeScript. Exits 1 if any check fails.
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

const shared = path.join(__dirname, '..', 'src', 'shared');
const rule = require(path.join(shared, 'eightMinuteRule.ts'));
const slp = require(path.join(shared, 'slpCodes2027.ts'));
const { checkDisciplineCptMismatch } = require(path.join(shared, 'cptDisciplineMap.ts'));

let passed = 0;
let failed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  ok    ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected ${e}\n        got      ${a}`); }
}

const DOS = '2027-02-01';
const ids = (lines, minutes, opts = {}) =>
  rule.checkSlp2027Units(lines, minutes, { dateOfService: DOS, ...opts }).map((w) => w.id);
const L = (code, units = 1) => ({ code, units });

console.log('\nBase + add-ons against session minutes (full blocks)');
check('30 min, base only → clean', ids([L('92658')], 30), []);
check('45 min, base + 1 add-on → clean', ids([L('92658'), L('92659', 1)], 45), []);
check('60 min, base + 2 add-ons → clean', ids([L('92658'), L('92659', 2)], 60), []);
check('45 min, base only → underbilling hint', ids([L('92658')], 45), ['slp_time_unused']);
check('60 min, base only → underbilling hint', ids([L('92658')], 60), ['slp_time_unused']);
check('60 min, base + 1 add-on → underbilling hint', ids([L('92658'), L('92659', 1)], 60), ['slp_time_unused']);
check('30 min, base + 1 add-on → soft time warning', ids([L('92658'), L('92659', 1)], 30), ['slp_time_short']);
check('45 min, base + 2 add-ons → soft time warning', ids([L('92658'), L('92659', 2)], 45), ['slp_time_short']);
check('20 min, base only → soft time warning', ids([L('92658')], 20), ['slp_time_short']);
check('40 min, base only → clean (10 spare minutes is not a full block)', ids([L('92658')], 40), []);
check('times not entered → no time warnings', ids([L('92658'), L('92659', 3)], 0), []);

console.log('\nThe unconfirmed rules say so and never block');
const short = rule.checkSlp2027Units([L('92658'), L('92659', 2)], 45, { dateOfService: DOS })[0];
check('time warning says the minimum is unpublished', /has not been published yet/.test(short.message), true);
check('time warning names the numbers', /describe 60 minutes.*documented 45/.test(short.message), true);
for (const [name, lines, minutes] of [
  ['base + add-ons over time', [L('92658'), L('92659', 4)], 30],
  ['add-on alone', [L('92659', 2)], 45],
  ['two base codes', [L('92656'), L('92658')], 30],
  ['G0903 + timed codes', [L('G0903'), L('92658')], 30],
]) {
  check(`sign check stays valid: ${name}`, rule.validateEightMinuteRule(lines, minutes).valid, true);
}
check('2027 codes are not counted as 15-minute units', rule.validateEightMinuteRule([L('92658'), L('92659', 2)], 60).billedTimedUnits, 0);
check('2027 codes are not 15-minute timed codes', ['92658', '92659'].map(rule.isTimedCode), [false, false]);

console.log('\nStructure of the pairs');
check('add-on without its base', ids([L('92659', 1)], 45), ['slp_addon_without_base']);
check('add-on with a different base', ids([L('92656'), L('92659', 1)], 45), ['slp_addon_without_base']);
check('2 units of a base code', ids([L('92658', 2)], 60), ['slp_base_units', 'slp_time_unused']);
check('two base codes (unconfirmed)', ids([L('92654'), L('92662')], 60), ['slp_multiple_base']);
const two = rule.checkSlp2027Units([L('92656'), L('92658')], 60, { dateOfService: DOS })[0];
check('two base codes: says unconfirmed', /has not been confirmed/.test(two.message), true);
check('speech sound + language together: points to 92660', /92660 is the combined code/.test(two.message), true);
check('every pair behaves the same at 45 min', slp.SLP_2027_PAIRS.map((p) => ids([L(p.base), L(p.addOn)], 45).length), [0, 0, 0, 0, 0]);
check('lowercase / padded codes are read', ids([L(' 92658 '), L('92659')], 45), []);

console.log('\nG0903 (untimed, once per day, age 21 and under)');
check('G0903 alone, 30 min → clean', ids([L('G0903')], 30), []);
check('G0903 alone, 60 min → clean (untimed)', ids([L('G0903')], 60), []);
check('G0903 is untimed', [rule.isTimedCode('G0903'), rule.UNTIMED_CPT_CODES.has('G0903')], [false, true]);
check('G0903 counts as a service-based unit', rule.validateEightMinuteRule([L('G0903')], 45).untimedUnits, 1);
check('G0903 ×2', ids([L('G0903', 2)], 30), ['slp_g0903_units']);
check('G0903 with a timed code', ids([L('G0903'), L('92658')], 30), ['slp_g0903_with_timed']);
check('G0903, age 21 on the visit date → clean', ids([L('g0903')], 30, { clientDob: '2005-02-02' }), []);
check('G0903, turned 22 the day before → age warning', ids([L('G0903')], 30, { clientDob: '2005-01-31' }), ['slp_g0903_age']);
check('G0903, no date of birth → no age warning', ids([L('G0903')], 30, { clientDob: '' }), []);

console.log('\nMixed with 15-minute codes');
const mixed = [L('92658'), L('97129'), L('97130')];
check('60 min: 92658 + 97129 + 97130 → clean', ids(mixed, 60), []);
check('60 min: 8-minute rule sees 2 units, no underbilling', (r => [r.valid, r.billedTimedUnits, r.underbilling])(rule.validateEightMinuteRule(mixed, 60)), [true, 2, false]);
check('45 min: same codes → soft split warning', ids(mixed, 45), ['slp_time_mixed']);
check('45 min: still signs', rule.validateEightMinuteRule(mixed, 45).valid, true);
check('90 min: 92658 + 97129 ×1 → 8-minute underbilling hint on the leftover hour', (r => [r.underbilling, r.unitDifference])(rule.validateEightMinuteRule([L('92658'), L('97129')], 90)), [true, -3]);

console.log('\n8-minute rule unchanged for 15-minute codes');
check('97110 ×3 in 30 min still blocks', (r => [r.valid, r.severity])(rule.validateEightMinuteRule([L('97110', 3)], 30)), [false, 'error']);
check('97110 ×2 in 30 min is a match', (r => [r.valid, r.severity])(rule.validateEightMinuteRule([L('97110', 2)], 30)), [true, null]);
check('97110 ×1 in 30 min is an underbilling warning', (r => [r.valid, r.severity, r.unitDifference])(rule.validateEightMinuteRule([L('97110', 1)], 30)), [true, 'warning', -1]);
check('97110 ×2 + 92658 in 30 min: 15-minute codes alone are within the cap', rule.validateEightMinuteRule([L('97110', 2), L('92658')], 30).valid, true);

console.log('\n92507 and 92526 are untimed (one unit per session)');
check('92507 ×1 for 30 min: nothing to flag', (r => [r.valid, r.severity, r.billedTimedUnits, r.untimedUnits])(rule.validateEightMinuteRule([L('92507')], 30)), [true, null, 0, 1]);
check('92507 + 92526 for 60 min: nothing to flag', (r => [r.valid, r.severity])(rule.validateEightMinuteRule([L('92507'), L('92526')], 60)), [true, null]);
check('old note with 92507 ×2 for 30 min still signs', rule.validateEightMinuteRule([L('92507', 2)], 30).valid, true);

console.log('\n92507 by date of service');
check('2026-12-31 → no notice', slp.retiredSlpCodeNotice('92507', '2026-12-31'), null);
check('2027-01-01 → notice', !!slp.retiredSlpCodeNotice('92507', '2027-01-01'), true);
check('notice names all ten replacement codes and G0903',
  ['92654', '92655', '92656', '92657', '92658', '92659', '92660', '92661', '92662', '92663', 'G0903']
    .every((c) => slp.retiredSlpCodeNotice('92507', '2027-03-01').guidance.includes(c)), true);
check('other codes never get the notice', [slp.retiredSlpCodeNotice('92526', '2027-03-01'), slp.retiredSlpCodeNotice('92508', '2027-03-01')], [null, null]);
check('blank date → no notice', slp.retiredSlpCodeNotice('92507', ''), null);
check('2027 code on a 2026 visit → "not in effect yet"', rule.checkSlp2027Units([L('92658')], 30, { dateOfService: '2026-12-15' }).map((w) => w.id), ['slp_before_effective']);
check('2027 code on 2027-01-01 → clean', rule.checkSlp2027Units([L('92658')], 30, { dateOfService: '2027-01-01' }).map((w) => w.id), []);
check('92507 never triggers the 2027 unit check', ids([L('92507')], 60), []);

console.log('\nSuggestion and one-click add-on');
check('30 min', slp.suggestSlpUnits('92658', 30).text, '92658 ×1');
check('44 min (partial block not counted)', slp.suggestSlpUnits('92658', 44).text, '92658 ×1');
check('45 min', slp.suggestSlpUnits('92658', 45).text, '92658 ×1 + 92659 ×1');
check('60 min', slp.suggestSlpUnits('92658', 60).text, '92658 ×1 + 92659 ×2');
check('add-on code is not a base', slp.suggestSlpUnits('92659', 60), null);
check('apply inserts the add-on after its base', slp.withSlpAddOnUnits([L('92658'), L('92526')], '92658', 2), [L('92658'), L('92659', 2), L('92526')]);
check('apply updates an existing add-on row and resets base to 1', slp.withSlpAddOnUnits([L('92658', 3), L('92659', 1)], '92658', 2), [L('92658', 1), L('92659', 2)]);
check('apply with 0 never removes a line', slp.withSlpAddOnUnits([L('92658'), L('92659', 1)], '92658', 0), [L('92658'), L('92659', 1)]);

console.log('\nCode lists');
check('eleven fee entries', slp.SLP_2027_FEE_ENTRIES.map((e) => e.cpt_code),
  ['92654', '92655', '92656', '92657', '92658', '92659', '92660', '92661', '92662', '92663', 'G0903']);
check('add-ons are marked as add-ons', slp.SLP_2027_FEE_ENTRIES.filter((e) => e.kind === 'add_on').every((e) => /add-on/.test(e.description)), true);
check('new-install prices: base 75, add-on 38, G0903 75', [...new Set(slp.SLP_2027_FEE_ENTRIES.map((e) => `${e.kind}:${e.amount}`))], ['base:75', 'add_on:38', 'untimed:75']);
const byCode = Object.fromEntries(slp.SLP_2027_FEE_ENTRIES.map((e) => [e.cpt_code, e]));
check('existing install at $120: base 120, add-on 60, G0903 120', ['92658', '92659', 'G0903'].map((c) => slp.slpFeeAmountFrom92507(byCode[c], 120)), [120, 60, 120]);
check('existing install at $85.25: add-on rounds to cents', slp.slpFeeAmountFrom92507(byCode['92659'], 85.25), 42.63);
check('no 92507 price → placeholders', ['92658', '92659'].map((c) => slp.slpFeeAmountFrom92507(byCode[c], null)), [75, 38]);
check('all eleven map to ST only', checkDisciplineCptMismatch(slp.SLP_2027_FEE_ENTRIES.map((e) => e.cpt_code), 'ST'), []);
check('a PT client gets the mismatch warning', checkDisciplineCptMismatch(['92658'], 'PT').length, 1);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
