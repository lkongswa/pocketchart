/**
 * Checks for the paper claim form (CMS-1500): the rules shared with the on-screen
 * pre-flight, and what the form generator puts in the boxes. Made-up people only.
 *
 * Run from the repo root:   node test/claim-form.check.js
 *
 * No test runner needed: the .ts files are transpiled on the fly with the project's
 * own TypeScript. Exits 1 if any check fails.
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

const src = path.join(__dirname, '..', 'src');
const rules = require(path.join(src, 'shared', 'claimChecks.ts'));
const form = require(path.join(src, 'main', 'cms1500Generator.ts'));

let passed = 0;
let failed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  ok    ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected ${e}\n        got      ${a}`); }
}

const fees = [
  { cpt_code: '92507', amount: 75 },
  { cpt_code: '92526', amount: 75 },
  { cpt_code: '92523', amount: 200 },
];
const visit = (id, dos, codes, mods, charge, pos = '11') => ({
  id,
  date_of_service: dos,
  cpt_codes: JSON.stringify(codes),
  cpt_modifiers: JSON.stringify(mods),
  charge_amount: charge,
  place_of_service: pos,
});
const L = (code, units = 1) => ({ code, units });

console.log('\nWhich box to tick in item 1');
const type = (payer, group = '') => rules.claimInsuranceType({ insurance_payer: payer, insurance_group: group });
check('"Medicare Part B" is Medicare', type('Medicare Part B'), 'medicare');
check('"Noridian Medicare" is Medicare', type('Noridian Medicare'), 'medicare');
check('"Aetna Medicare Advantage" is not Original Medicare', type('Aetna Medicare Advantage', 'G1'), 'group');
check('"Medi-Cal" is Medicaid', type('Medi-Cal'), 'medicaid');
check('a commercial plan with a group number is Group', type('Aetna', 'G1'), 'group');
check('a commercial plan without one is Other', type('Aetna'), 'other');

console.log('\nSplitting one visit charge between its codes');
const split = (codes, charge) => rules.splitVisitCharge({ charge_amount: charge }, codes, fees);
check('one code takes the whole charge', split([L('92507')], 80), [80]);
check('two codes split by the fee schedule', split([L('92507'), L('92526')], 150), [75, 75]);
check('two codes, odd total: still adds up to the cent', split([L('92507'), L('92526')], 100.01).reduce((a, b) => Math.round((a + b) * 100) / 100, 0), 100.01);
check('no charge on the visit: priced by the fee schedule', split([L('92523')], 0), [200]);
check('no charge and no fee: stays 0', split([L('99999')], 0), [0]);
check('fee-schedule total for a visit', rules.visitFeeTotal([L('92507'), L('92526')], fees), 150);

console.log('\nChecks on the visits');
const medicareClient = { insurance_payer: 'Medicare Part B', discipline: 'ST' };
const issues = (client, notes) => rules.checkVisitsForClaim(client, notes, fees).map((i) => `${i.severity}:${i.noteId}`);
check('Medicare visit with GN and a charge is clean', issues(medicareClient, [visit(1, '2026-12-01', [L('92507')], ['GN'], 75)]), []);
check('Medicare visit signed without GN is fine: the claim adds it', issues(medicareClient, [visit(2, '2026-12-02', [L('92507')], [], 75)]), []);
check('Medicare visit with the wrong therapy modifier fails', issues(medicareClient, [visit(2, '2026-12-02', [L('92507')], ['GP'], 75)]), ['fail:2']);
const onClaim = (client, mods) => rules.claimModifiers(visit(9, '2026-12-02', [L('92507')], mods, 75), client);
check('the claim adds GN first and keeps the rest', onClaim(medicareClient, ['59', 'KX']), ['GN', '59', 'KX']);
check('the claim never doubles GN', onClaim(medicareClient, ['GN']), ['GN']);
check('other insurance goes out as the note says', onClaim({ insurance_payer: 'Aetna', discipline: 'ST' }, []), []);
check('new notes: speech GN, OT GO, PT GP, counseling none', ['ST', 'OT', 'PT', 'MFT'].map((d) => rules.withTherapyModifier([], d)), [['GN'], ['GO'], ['GP'], []]);
check('a therapy modifier already picked is left alone', rules.withTherapyModifier(['GP'], 'ST'), ['GP']);
check('a commercial visit does not need GN', issues({ insurance_payer: 'Aetna', discipline: 'ST' }, [visit(3, '2026-12-02', [L('92507')], [], 75)]), []);
check('a code with no charge and no fee fails', issues(medicareClient, [visit(4, '2026-12-03', [L('99999')], ['GN'], 0)]), ['fail:4']);
check('a visit with no code is a warning', issues(medicareClient, [visit(5, '2026-12-04', [], ['GN'], 75)]), ['warn:5']);
check('Medicare number: 11 letters and digits', [rules.looksLikeMbi('1EG4-TE5-MK73'), rules.looksLikeMbi('123456789A')], [true, false]);

console.log('\nWhat goes in the boxes');
const practice = { name: 'Pretend Speech Therapy', address: '100 Main St.', city: 'Fresno', state: 'CA', zip: '93701', phone: '5595550100', npi: '1234567893', tax_id: '12-3456789' };
const molly = {
  id: 1, first_name: 'Molly', last_name: 'Testpatient', dob: '1941-03-07', gender: 'F',
  address: '22 Oak Ave.', city: 'Fresno', state: 'CA', zip: '93702', phone: '5595550111',
  insurance_payer: 'Medicare Part B', insurance_member_id: '1EG4-TE5-MK73', subscriber_relationship: '18', discipline: 'ST',
  primary_dx_code: 'I69.320', secondary_dx: JSON.stringify([{ code: 'R13.12' }]),
  referring_physician: 'Dr. Pat Pretend, MD', referring_npi: '1245319599', onset_date: '2026-10-02',
  patient_signature_source: 'SOF', insured_signature_source: 'SOF', claim_accept_assignment: 'Y',
};
const mollyNotes = [
  visit(1, '2026-12-01', [L('92523')], ['GN'], 0),
  visit(2, '2026-12-03', [L('92507'), L('92526')], ['GN'], 150),
  visit(3, '2026-12-05', [L('92507')], ['GN'], 75),
  visit(4, '2026-12-08', [L('92507')], ['GN'], 75),
  visit(5, '2026-12-10', [L('92507')], ['GN'], 75),
  visit(6, '2026-12-12', [L('92507')], ['GN'], 75),
];
const m = form.assembleCMS1500Data({ client: molly, practice, notes: mollyNotes, fees, signer: { name: 'Pat Clinician', credentials: 'MS CCC-SLP' } });
check('Medicare: item 1 is Medicare', m.insuranceType, 'medicare');
check('Medicare: number has no dashes', m.insuredId, '1EG4TE5MK73');
check('Medicare: items 4 and 6 are blank, item 11 says NONE', [m.insuredName, m.patientRelationship, m.insuredGroupNumber], ['', '', 'NONE']);
check('Medicare: item 11d is left blank', m.otherHealthPlan, null);
check('Medicare: referring doctor has no title or credentials', m.referringProvider, 'PAT PRETEND');
check('diagnoses in order (the decimal point is dropped when printed)', m.diagnoses, ['I69.320', 'R13.12']);
check('seven service lines from six visits', m.serviceLines.length, 7);
check('charges in cents, split and priced', m.serviceLines.map((l) => l.chargeCents), [20000, 7500, 7500, 7500, 7500, 7500, 7500]);
check('item 31 is the clinician with credentials', m.providerSignature.toUpperCase(), 'PAT CLINICIAN MS CCC-SLP');
check('item 32a is blank when the visit is at the practice', m.serviceFacilityNpi, '');
check('two pages of a red-form claim render', typeof form.generateCMS1500(m, { printMode: 'data-only', offsetX: 0, offsetY: 0 }), 'string');

console.log('\nBilling as a group');
check('no group NPI: the clinician\'s NPI is in 33a and 24J', [m.billingProviderNpi, m.serviceLines[0].renderingNpi], ['1234567893', '1234567893']);
const grouped = form.assembleCMS1500Data({
  client: molly, practice, fees, groupNpi: '1987654321',
  notes: [
    { ...mollyNotes[1], rendering_provider_npi: '1234567893' },   // stamped with the clinician's NPI
    { ...mollyNotes[2], rendering_provider_npi: '1987654321' },   // stamped back when the group NPI sat in the one NPI box
    mollyNotes[3],                                                // never stamped
  ],
});
check('group NPI goes in 33a', grouped.billingProviderNpi, '1987654321');
check('24J is always the clinician, never the group', [...new Set(grouped.serviceLines.map((l) => l.renderingNpi))], ['1234567893']);
check('a half-typed group NPI is ignored', form.assembleCMS1500Data({ client: molly, practice, notes: mollyNotes, fees, groupNpi: '19876' }).billingProviderNpi, '1234567893');

const sam = {
  id: 2, first_name: 'Sam', last_name: 'Sample', dob: '2019-06-15', gender: 'M',
  address: '9 Elm Street', city: 'Clovis', state: 'CA', zip: '93611', phone: '5595550122',
  insurance_payer: 'Aetna', insurance_member_id: 'W123456789', insurance_group: 'GRP-55',
  subscriber_relationship: '19', subscriber_first_name: 'Pat', subscriber_last_name: 'Sample', discipline: 'ST',
  primary_dx_code: 'F80.2', secondary_dx: '[]', patient_signature_source: 'SOF', insured_signature_source: 'SOF',
};
const s = form.assembleCMS1500Data({ client: sam, practice, notes: [visit(8, '2026-12-02', [L('92507')], [], 150, '12')], fees });
check('commercial: group plan, child of the insured', [s.insuranceType, s.patientRelationship, s.insuredName.toUpperCase()], ['group', 'child', 'SAMPLE, PAT']);
check('commercial: item 11d says NO', s.otherHealthPlan, false);
check('home visit: item 32 is the patient\'s home', [s.serviceFacility.name, s.serviceFacility.city.toUpperCase()], ['PATIENT HOME', 'CLOVIS']);
check('no clinician name on file: item 31 is left empty, never the practice name', s.providerSignature, '');
check('credentials typed with a comma print without it', form.assembleCMS1500Data({ client: sam, practice, notes: [], fees, signer: { name: 'Pat Clinician', credentials: 'MS, CCC-SLP' } }).providerSignature, 'Pat Clinician MS CCC-SLP');
check('credentials with no name: item 31 is still empty', form.assembleCMS1500Data({ client: sam, practice, notes: [], fees, signer: { name: ' ', credentials: 'MS CCC-SLP' } }).providerSignature, '');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
