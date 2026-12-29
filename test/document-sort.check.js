/**
 * Checks for files dropped on a chart: what kind of document each is filed as, and what a
 * filled-in intake form adds to the chart. Made-up people only.
 *
 * Run from the repo root:   node test/document-sort.check.js
 *
 * No test runner needed: the shared .ts files are transpiled on the fly with the project's own
 * TypeScript. Exits 1 if any check fails.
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

const sort = require(path.join(__dirname, '..', 'src', 'shared', 'documentSort.ts'));

let passed = 0;
let failed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  ok    ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected ${e}\n        got      ${a}`); }
}
const kind = (clues) => sort.guessDocumentCategory(clues).category;

console.log('\nKind of document, from the file name');
check('intake packet', kind({ fileName: 'ISLP-Intake-Packet-2027-fillable.pdf' }), 'intake_form');
check('consent', kind({ fileName: 'Rivera_HIPAA consent.pdf' }), 'intake_form');
check('referral', kind({ fileName: 'Dr Okafor referral.pdf' }), 'physician_order');
check('orders', kind({ fileName: 'SLP_Orders_2026.jpg' }), 'physician_order');
check('signed plan of care', kind({ fileName: 'signed POC 12-1.pdf' }), 'signed_poc');
check('recert beats cert', kind({ fileName: 'Recertification signed.pdf' }), 'recertification');
check('prior auth', kind({ fileName: 'Aetna prior auth approval.pdf' }), 'prior_authorization');
check('good faith estimate', kind({ fileName: 'GFE_2027.pdf' }), 'good_faith_estimate');
check('discharge', kind({ fileName: 'discharge summary.docx' }), 'discharge_summary');
check('letter', kind({ fileName: 'Letter to school.pdf' }), 'correspondence');
check('a word inside another word does not count', kind({ fileName: 'border-collie.png' }), 'other');
check('nothing to go on', sort.guessDocumentCategory({ fileName: 'scan0042.pdf' }), { category: 'other', from: 'none' });

console.log('\nKind of document, from its boxes and words');
check('the practice’s own form', sort.guessDocumentCategory({ fileName: 'scan0042.pdf', matchesIntakeForm: true }), { category: 'intake_form', from: 'form' });
check('boxes for birth date and insurance', kind({ fileName: 'form.pdf', fieldNames: ['Patient Name', 'DOB', 'Insurance Name'] }), 'intake_form');
check('one box named DOB is not enough', kind({ fileName: 'form.pdf', fieldNames: ['DOB'] }), 'other');
check('words: privacy notice', kind({ fileName: 'doc1.pdf', text: 'NOTICE OF  PRIVACY PRACTICES\nThis notice describes…' }), 'intake_form');
check('words: plan of care', kind({ fileName: 'doc1.pdf', text: 'Speech Therapy Plan of Care   Certification period 1/1 to 3/31' }), 'signed_poc');
check('words: order', kind({ fileName: 'doc1.pdf', text: 'Please evaluate and treat for dysphagia' }), 'physician_order');
check('the name outranks the words', kind({ fileName: 'referral.pdf', text: 'Notice of Privacy Practices' }), 'physician_order');

console.log('\nIs it one of the practice’s own forms');
const form = ['Name', 'DOB', 'Phone', 'Email', 'Address'];
check('same boxes', sort.sharesFormBoxes(form, form), true);
check('packet with extra pages', sort.sharesFormBoxes([...form, 'abn_tf_1', 'abn_sig_2'], form), true);
check('another form that shares Name', sort.sharesFormBoxes(['Name', 'Claim Number', 'Adjuster'], form), false);
check('too few boxes to tell', sort.sharesFormBoxes(['Name'], ['Name']), false);

console.log('\nDates as people type them');
check('3/7/1950', sort.parseTypedDate('3/7/1950'), '1950-03-07');
check('03-07-50', sort.parseTypedDate('03-07-50'), '1950-03-07');
check('1950-03-07', sort.parseTypedDate('1950-03-07'), '1950-03-07');
check('not a real date', sort.parseTypedDate('2/30/1950'), '');
check('words', sort.parseTypedDate('last spring'), '');

console.log('\nIntake answers read back into the chart');
const blank = {};
const boxes = {
  'Patient Name': 'Marisol Test',
  'DOB': '3/7/1950',
  'Phone': '(555) 010-2030',
  'Email': 'marisol@example.com',
  'Street Address': '12 Elm St',
  'City State Zip': 'Springfield, il 62704',
  'Sex': 'female',
  'Medicare Number': '1EG4-TE5-MK73',
  'Primary Doctor': 'Dr. Ada Okafor',
  'Onset Month Year': '06/2026',
  'Signature': 'Marisol Test',
  'Todays Date': '12/20/2026',
  'Emergency Contact Phone': '555-999-0000',
};
const got = sort.readIntakeAnswers(boxes, blank);
const by = Object.fromEntries(got.map((a) => [a.column, a]));
check('columns found', got.map((a) => a.column), ['dob', 'gender', 'phone', 'email', 'address', 'city', 'state', 'zip', 'insurance_payer', 'insurance_member_id', 'referring_physician', 'onset_date']);
check('birth date saved as a date', [by.dob.value, by.dob.shown], ['1950-03-07', '03/07/1950']);
check('gender saved as the chart stores it', [by.gender.value, by.gender.shown], ['F', 'Female']);
check('city, state, ZIP split', [by.city.value, by.state.value, by.zip.value], ['Springfield', 'IL', '62704']);
check('Medicare number sets the payer when blank', [by.insurance_payer.value, by.insurance_member_id.value], ['Medicare', '1EG4-TE5-MK73']);
check('the emergency contact’s phone is not the patient’s', by.phone.value, '(555) 010-2030');
check('blank chart fields start ticked', [by.dob.preselected, by.phone.preselected, by.address.preselected], [true, true, true]);
check('their doctor is never ticked for them', [by.referring_physician.preselected, !!by.referring_physician.note], [false, true]);
check('month-and-year onset uses the 1st, not ticked', [by.onset_date.value, by.onset_date.preselected], ['2026-06-01', false]);

const chart = { dob: '1950-03-07', phone: '555-010-2030', email: 'old@example.com', gender: 'F', address: '12 elm st.', city: 'Springfield', state: 'IL', zip: '62704', insurance_payer: 'Medicare', insurance_member_id: '1EG4TE5MK73' };
const diff = sort.readIntakeAnswers(boxes, chart);
check('what the chart already says is left out', diff.map((a) => a.column), ['email', 'referring_physician', 'onset_date']);
check('replacing what is there is never ticked', diff[0], { column: 'email', label: 'Email', value: 'marisol@example.com', shown: 'marisol@example.com', current: 'old@example.com', preselected: false });

check('the practice’s own map wins over the box name', sort.readIntakeAnswers({ Text7: '555-010-2030', Phone: 'n/a' }, blank, { Text7: 'phone', Phone: '' }).map((a) => [a.column, a.value]), [['phone', '555-010-2030']]);
check('a bad email or ZIP is not taken', sort.readIntakeAnswers({ Email: 'none', Zip: 'unknown' }, blank), []);
check('an empty form gives nothing', sort.readIntakeAnswers({}, blank), []);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
