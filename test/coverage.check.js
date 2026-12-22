/**
 * Checks for coverage checks: what PocketChart asks Claim.MD (eligdata) and how it reads the answer.
 * Made-up people and answers only, in the shape https://api.claim.md shows for eligdata. Nothing is sent:
 * a stand-in answers for Claim.MD.
 *
 * Run from the repo root:   node test/coverage.check.js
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

const src = path.join(__dirname, '..', 'src', 'main');
const { readCoverage, coverageRequest } = require(path.join(src, 'coverage.ts'));
const { parseXml, serializeXml } = require(path.join(src, 'clearinghouse', 'xml.ts'));
const { ClaimMDProvider } = require(path.join(src, 'clearinghouse', 'providers', 'ClaimMDProvider.ts'));

let passed = 0;
let failed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  ok    ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected ${e}\n        got      ${a}`); }
}

/** <result><elig ...> with one <benefit> per object; entity_* keys become child elements. */
const answer = (benefits, elig = {}) => {
  const attrs = (o) => Object.entries(o).filter(([k]) => !k.startsWith('entity_')).map(([k, v]) => ` ${k}="${v}"`).join('');
  const kids = (o) => Object.entries(o).filter(([k]) => k.startsWith('entity_')).map(([k, v]) => `<${k}>${v}</${k}>`).join('');
  return parseXml(`<?xml version="1.0"?><result><elig eligid="1" elig_result_date="20261221" ins_name_l="PENA" ins_name_f="MOLLY"${attrs(elig)}>${
    benefits.map((b) => `<benefit${attrs(b)}>${kids(b)}</benefit>`).join('')}</elig></result>`);
};
const b = (coverage, code, more = {}) => ({ benefit_coverage_code: coverage, benefit_code: code, ...more });

console.log('\nOriginal Medicare');
const original = readCoverage(answer([
  b('1', '30', { insurance_type_code: 'MA', benefit_coverage_description: 'Active Coverage' }),
  b('1', '30', { insurance_type_code: 'MB', benefit_coverage_description: 'Active Coverage' }),
  b('C', '30', { insurance_type_code: 'MB', benefit_amount: '283', benefit_period_code: '23', benefit_period_description: 'Calendar Year' }),
  b('C', '30', { insurance_type_code: 'MB', benefit_amount: '0', benefit_period_code: '29', benefit_period_description: 'Remaining' }),
  b('A', '30', { insurance_type_code: 'MB', benefit_percent: '0.2' }),
  b('F', 'AF', { insurance_type_code: 'MB', benefit_amount: '1960.00', benefit_period_code: '23', benefit_description: 'Speech Therapy' }),
  b('1', '42', { insurance_type_code: 'MA', benefit_description: 'Home Health Care' }),
  b('R', '88', { benefit_description: 'Pharmacy', entity_code: 'VN', entity_name: 'OPTUMRX' }),
], { plan_begin_date: '20230401' }), 'Medicare Part B');
check('active, Original Medicare', [original.status, original.planKind], ['active', 'original']);
check('deductible for the year, and none left', original.deductible, { total: 283, left: 0 });
check('20% coinsurance from 0.2', original.coinsurance, 20);
check('therapy counted toward the threshold', original.therapyUsed, 1960);
check('home health as a covered service is not a home health stay', original.homeHealth, null);
check('the drug plan is not another payer', [original.otherPlan, original.paysFirst], [null, []]);
check('when Part B started', original.planStart, '2023-04-01');
check('every line is kept, in words', original.details.length, 8);

console.log('\nMedicare says an Advantage plan pays');
const elsewhere = readCoverage(answer([
  b('1', '30', { insurance_type_code: 'MB' }),
  b('U', '30', { insurance_type_code: 'HN', insurance_type_description: 'HMO - Medicare Risk', entity_code: 'PRP', entity_name: 'SUNRISE ADVANTAGE HMO', entity_phone: '8005550142', benefit_date: '20260701' }),
]), 'Medicare');
check('bill the plan, not Medicare', elsewhere.planKind, 'advantage_elsewhere');
check('the plan, its type and phone', elsewhere.otherPlan, { name: 'SUNRISE ADVANTAGE HMO', phone: '8005550142', type: 'HMO - Medicare Risk' });
check('when the plan started', elsewhere.planStart, '2026-07-01');

console.log('\nHome health and hospice');
const stays = readCoverage(answer([
  b('1', '30', { insurance_type_code: 'MB' }),
  b('X', '42', { entity_name: 'VALLEY HOME HEALTH', benefit_date: '20261101-20261230' }),
  b('X', '45', { entity_name: 'CALM HOSPICE', benefit_date: '20261201' }),
]), 'Medicare');
check('home health stay, with who and when', stays.homeHealth, { who: 'VALLEY HOME HEALTH', start: '2026-11-01', end: '2026-12-30' });
check('hospice, open-ended', stays.hospice, { who: 'CALM HOSPICE', start: '2026-12-01', end: '' });

console.log('\nNot covered, and no answer');
check('inactive', readCoverage(answer([b('6', '30', { insurance_type_code: 'MB' })]), 'Medicare').status, 'inactive');
check('no benefits: unknown', readCoverage(answer([]), 'Aetna').status, 'unknown');
check('no <elig> at all', readCoverage(parseXml('<result></result>'), 'Aetna').status, 'unknown');

console.log('\nA private plan');
const aetna = readCoverage(answer([
  b('1', '30', { insurance_plan: 'Aetna Choice POS II' }),
  b('B', 'AF', { benefit_amount: '20', inplan_network: 'Y' }),
  b('B', 'AF', { benefit_amount: '60', inplan_network: 'N' }),
  b('C', '30', { benefit_amount: '500', benefit_period_code: '23', inplan_network: 'Y', benefit_level_code: 'IND' }),
  b('C', '30', { benefit_amount: '1000', benefit_period_code: '23', inplan_network: 'Y', benefit_level_code: 'FAM' }),
  b('C', '30', { benefit_amount: '125.50', benefit_period_code: '29', inplan_network: 'Y', benefit_level_code: 'IND' }),
  b('I', 'AF', { inplan_network: 'N' }),
  b('F', 'AF', { benefit_qnty: '30', benefit_period_code: '23' }),
  b('F', 'AF', { benefit_qnty: '24', benefit_period_code: '29' }),
  b('D', 'AF', { benefit_notes: 'Prior authorization required after the evaluation.' }),
]), 'Aetna');
check('active, any other plan', [aetna.status, aetna.planKind, aetna.planName], ['active', 'other', 'Aetna Choice POS II']);
check('in-network copay, not the out-of-network one', aetna.copay, 20);
check('the person’s deductible, not the family’s', aetna.deductible, { total: 500, left: 125.5 });
check('out of network not covered', aetna.outOfNetwork, 'not_covered');
check('visits left of the year’s', aetna.visits, { left: 24, perYear: 30 });
check('the notes mention prior authorization', aetna.mentionsAuth, true);
check('an Advantage plan checked directly', readCoverage(answer([b('1', '30', { insurance_type_code: 'HN' })]), 'Sunrise Advantage HMO').planKind, 'advantage');

console.log('\nAnother insurance pays before Medicare');
const msp = readCoverage(answer([
  b('1', '30', { insurance_type_code: 'MB' }),
  b('R', '30', { insurance_type_code: '12', entity_name: 'ACME EMPLOYER PLAN' }),
]), 'Medicare');
check('the employer plan pays first', msp.paysFirst, [{ name: 'ACME EMPLOYER PLAN', type: 'Employer group health plan' }]);

console.log('\nWhat is asked');
const practice = { npi: '1234567893', tax_id: '12-3456789' };
const molly = { first_name: 'Molly', last_name: 'Peña', dob: '1950-03-04', gender: 'F', discipline: 'ST', insurance_payer: 'Medicare Part B', insurance_payer_id: '01192', insurance_member_id: '1EG4-TE5-MK73', subscriber_relationship: '18' };
check('Medicare: plan coverage (30), the member ID without dashes', coverageRequest({ client: molly, practice, date: '2026-12-21' }), { fields: {
  payerid: '01192', ins_name_l: 'Peña', ins_name_f: 'Molly', ins_number: '1EG4TE5MK73', ins_dob: '19500304', pat_rel: '18', fdos: '20261221',
  prov_npi: '1234567893', prov_taxid: '123456789', service_code: '30', ins_sex: 'F' } });
const child = { ...molly, insurance_payer: 'Aetna', insurance_payer_id: '60054', insurance_member_id: 'W123', subscriber_relationship: '19', subscriber_first_name: 'Sam', subscriber_last_name: 'Peña', subscriber_dob: '1980-01-02', dob: '2015-05-06' };
const asked = coverageRequest({ client: child, practice, date: '2026-12-21' }).fields;
check('a child on a parent’s plan: the parent is the insured', [asked.ins_name_f, asked.ins_dob, asked.pat_rel, asked.pat_name_f, asked.pat_dob, asked.pat_sex], ['Sam', '19800102', 'G8', 'Molly', '20150506', 'F']);
check('speech therapy asks about speech therapy (AF)', asked.service_code, 'AF');
check('says what is missing', coverageRequest({ client: { ...molly, insurance_member_id: '', subscriber_relationship: '' }, practice: { npi: '1234567893' }, date: '2026-12-21' }),
  { missing: ['the member ID', 'your Tax ID (Settings > Practice)'] });

console.log('\nAsking Claim.MD (a stand-in answers)');
(async () => {
  const realFetch = globalThis.fetch;
  const sent = [];
  let reply = () => new Response('<result><elig><benefit benefit_coverage_code="1" benefit_code="30" insurance_type_code="MB"/></elig></result>');
  globalThis.fetch = async (url, options) => { sent.push({ url, body: Object.fromEntries(options.body) }); return reply(); };
  try {
    const provider = new ClaimMDProvider({ accountKey: 'KEY123', accountNumber: '12345' });
    const got = await provider.checkCoverage({ payerid: '01192', ins_name_l: 'Peña' });
    check('posts to eligdata with the key and the fields', [sent[0].url, sent[0].body], ['https://svc.claim.md/services/eligdata/', { AccountKey: 'KEY123', payerid: '01192', ins_name_l: 'Peña' }]);
    check('an answer comes back to read', [got.answered, readCoverage(got.root, 'Medicare').status], [true, 'active']);
    reply = () => new Response('<result><error error_mesg="Subscriber not found"/></result>');
    check('the plan’s refusal is kept, with its words', await provider.checkCoverage({}), { answered: false, refused: true, message: 'Claim.MD said: Subscriber not found' });
    reply = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
    const offline = await provider.checkCoverage({});
    check('no internet is not an answer', [offline.answered, offline.refused], [false, false]);
  } finally {
    globalThis.fetch = realFetch;
  }

  console.log('\nKeeping the answer');
  const kept = answer([b('1', '30', { benefit_notes: 'Call 1 &amp; ask &quot;why&quot;', entity_name: 'A &lt;B&gt;' })]);
  check('special characters survive', kept.children[0].children[0].attrs.benefit_notes, 'Call 1 & ask "why"');
  check('written back out, it reads the same', parseXml(serializeXml(kept)), kept);

  console.log(`\n${failed ? `${failed} failed` : 'all passed'} (${passed} ok)`);
  process.exit(failed ? 1 : 0);
})();
