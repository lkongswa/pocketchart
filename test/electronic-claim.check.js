/**
 * Checks for electronic claims: the 837P file, the Claim.MD connection and what its answers do to
 * a claim. Made-up people only, and nothing is sent: a stand-in answers for Claim.MD, in the
 * shapes shown at https://api.claim.md.
 *
 * Run from the repo root:   node test/electronic-claim.check.js
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  });
  module._compile(out.outputText, filename);
};

const src = path.join(__dirname, '..', 'src', 'main');
const { buildClaim837, claim837Problems, splitPersonName } = require(path.join(src, 'edi837Generator.ts'));
const { ClaimMDProvider } = require(path.join(src, 'clearinghouse', 'providers', 'ClaimMDProvider.ts'));
const { parseXml } = require(path.join(src, 'clearinghouse', 'xml.ts'));
const { applyClaimNews } = require(path.join(src, 'billingClaims.ts'));

let passed = 0;
let failed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  ok    ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected ${e}\n        got      ${a}`); }
}

const practice = { name: 'Pretend Speech Therapy', address: '100 Main St.', city: 'Fresno', state: 'CA', zip: '93701-1234', phone: '(559) 555-0100', npi: '1234567893', tax_id: '12-3456789', taxonomy_code: '235Z00000X' };
const medicare = {
  id: 7, first_name: 'Molly', last_name: 'Peña', dob: '1950-03-04', gender: 'F', address: '5 Elm Ave', city: 'Fresno', state: 'CA', zip: '93702', discipline: 'ST',
  insurance_payer: 'Medicare Part B', insurance_payer_id: 'TEST1', insurance_member_id: '1EG4-TE5-MK73', insurance_group: 'G1', subscriber_relationship: '18',
  primary_dx_code: 'R47.01', secondary_dx: '[{"code":"I69.320"}]', onset_date: '2026-02-01', referring_physician: 'Dr. Sarah Chen, MD', referring_npi: '1932102084',
};
const aetna = { ...medicare, insurance_payer: 'Aetna', insurance_member_id: 'W123', subscriber_relationship: '01', subscriber_first_name: 'Sam', subscriber_last_name: 'Peña' };
const visit = (id, date, codes, charge, more = {}) => ({
  id, date_of_service: date, cpt_codes: JSON.stringify(codes.map((code) => ({ code, units: 1 }))), cpt_modifiers: '[]', charge_amount: charge,
  diagnosis_pointers: '[1,2]', place_of_service: '11', rendering_provider_npi: '1234567893', ...more,
});
const fees = [{ cpt_code: '92507', amount: 75 }, { cpt_code: '92526', amount: 75.5 }];
const base = { client: medicare, practice, notes: [visit(1, '2026-12-01', ['92507', '92526'], 150.5), visit(2, '2026-12-08', ['92507'], 75, { place_of_service: '12' })], claimNumber: 'PC-2026-0001', fees, signer: { name: 'Robin Sample', credentials: 'MS, CCC-SLP' } };
const envelope = { senderId: '12345', receiverId: 'CLAIMMD', receiverName: 'CLAIM.MD' };
const write = (more = {}) => buildClaim837({ ...base, ...more }, envelope, 42, new Date(2026, 11, 19, 9, 5));
const rows = (file) => file.split('\n').map((s) => s.replace(/~$/, '').split('*'));
/** The lines that start this way, without the closing mark. */
const find = (file, ...start) => rows(file).filter((r) => start.every((s, i) => r[i] === s)).map((r) => r.join('*'));

console.log('\nThe envelope');
const file = write();
const isa = file.split('\n')[0];
check('the first line is exactly 106 characters', isa.length, 106);
check('from the account number, to Claim.MD', [isa.slice(32, 50).trim(), isa.slice(51, 69).trim()], ['ZZ*12345', 'ZZ*CLAIMMD']);
check('group line', find(file, 'GS'), ['GS*HC*12345*CLAIMMD*20261219*0905*42*X*005010X222A1']);
const body = rows(file);
const from = body.findIndex((r) => r[0] === 'ST');
const to = body.findIndex((r) => r[0] === 'SE');
check('the line count at the end is right', Number(body[to][1]), to - from + 1);
check('the numbers at the start and end match', [isa.slice(90, 99), find(file, 'IEA')[0], find(file, 'GE')[0]], ['000000042', 'IEA*1*000000042', 'GE*1*42']);
check('every line ends with the mark', file.split('\n').every((l) => l.endsWith('~') && l.indexOf('~') === l.length - 1), true);

console.log('\nMedicare, a clinician on their own');
check('billed by a person', find(file, 'NM1', '85'), ['NM1*85*1*SAMPLE*ROBIN****XX*1234567893']);
check('tax ID is an EIN', find(file, 'REF', 'EI'), ['REF*EI*123456789']);
check('no separate treating clinician', find(file, 'NM1', '82'), []);
check('Medicare, not commercial, and no group number', find(file, 'SBR'), ['SBR*P*18*******MB']);
check('patient, without accents or dashes', find(file, 'NM1', 'IL'), ['NM1*IL*1*PENA*MOLLY****MI*1EG4TE5MK73']);
check('insurance', find(file, 'NM1', 'PR'), ['NM1*PR*2*MEDICARE PART B*****PI*TEST1']);
check('claim', find(file, 'CLM'), ['CLM*PC-2026-0001*225.5***11:B:1*Y*A*Y*Y']);
check('diagnoses without the dot', find(file, 'HI'), ['HI*ABK:R4701*ABF:I69320']);
check('every code on a line of its own, priced, with GN', find(file, 'SV1'), [
  'SV1*HC:92507:GN*75*UN*1***1:2', 'SV1*HC:92526:GN*75.5*UN*1***1:2', 'SV1*HC:92507:GN*75*UN*1*12**1:2']);
check('the lines add up to the claim', find(file, 'SV1').reduce((t, l) => t + Number(l.split('*')[2]), 0), 225.5);
check('doctor', find(file, 'NM1', 'DN'), ['NM1*DN*1*CHEN*SARAH****XX*1932102084']);
const order = (names) => names.map((n) => file.indexOf(`\n${n}`)).every((v, i, a) => v > 0 && (i === 0 || v > a[i - 1]));
check('claim lines are in the order the format asks', order(['CLM', 'DTP*431', 'REF*D9', 'HI', 'NM1*DN', 'LX*1', 'SV1', 'DTP*472', 'REF*6R']), true);

console.log('\nOther claims');
const group = write({ groupNpi: '1679576722' });
check('a group bills, and the clinician treats', [...find(group, 'NM1', '85'), ...find(group, 'NM1', '82')],
  ['NM1*85*2*PRETEND SPEECH THERAPY*****XX*1679576722', 'NM1*82*1*SAMPLE*ROBIN****XX*1234567893']);
const spouse = write({ client: aetna });
check('a spouse holds the insurance', [...find(spouse, 'SBR'), ...find(spouse, 'NM1', 'IL'), ...find(spouse, 'HL'), ...find(spouse, 'PAT'), ...find(spouse, 'NM1', 'QC')],
  ['SBR*P**G1******CI', 'NM1*IL*1*PENA*SAM****MI*W123', 'HL*1**20*1', 'HL*2*1*22*1', 'HL*3*2*23*0', 'PAT*01', 'NM1*QC*1*PENA*MOLLY']);
check('a commercial claim goes out as the note says', find(spouse, 'SV1')[0], 'SV1*HC:92507*75*UN*1***1:2');
check('a denied commercial claim replaces the first one', [find(write({ client: aetna, replacesPayerClaim: 'ICN9' }), 'CLM')[0].split('*')[5], find(write({ client: aetna, replacesPayerClaim: 'ICN9' }), 'REF', 'F8')], ['11:B:7', ['REF*F8*ICN9']]);
check('Medicare never gets a replacement', find(write({ replacesPayerClaim: 'ICN9' }), 'CLM')[0].split('*')[5], '11:B:1');
check('a car accident', [find(write({ client: { ...aetna, auto_accident: 'Y', auto_accident_state: 'CA' } }), 'CLM')[0].split('*')[11], find(write({ client: { ...aetna, auto_accident: 'Y', auto_accident_state: 'CA' } }), 'DTP', '439')], ['AA:::CA', ['DTP*439*D8*20260201']]);
check('a name can’t break the file', find(write({ client: { ...medicare, last_name: 'O*Brien~:^' } }), 'NM1', 'IL'), ['NM1*IL*1*O BRIEN*MOLLY****MI*1EG4TE5MK73']);

console.log('\nNames');
const n = (s) => { const p = splitPersonName(s); return p && [p.first, p.middle, p.last]; };
check('usual ways', ['Sarah Chen', 'Dr. Sarah Chen, MD', 'Chen, Sarah', 'Sarah J. Chen MD PhD', 'CHEN, SARAH MD'].map(n),
  [['SARAH', '', 'CHEN'], ['SARAH', '', 'CHEN'], ['SARAH', '', 'CHEN'], ['SARAH', 'J', 'CHEN'], ['SARAH', '', 'CHEN']]);
check('surnames that look like titles', ['Jane Do', 'Do, Jane', 'Jane Q Ma', 'Jane Smith DO', 'Jane Smith, MA'].map(n), [['JANE', '', 'DO'], ['JANE', '', 'DO'], ['JANE', 'Q', 'MA'], ['JANE', '', 'SMITH'], ['JANE', '', 'SMITH']]);
check('longer surnames', [n('Maria de la Cruz'), n('Maria Elena Ruiz')], [['MARIA', '', 'DE LA CRUZ'], ['MARIA', 'ELENA', 'RUIZ']]);
check('one word is not enough', [n('Cher'), n('')], [null, null]);

console.log('\nWhat stops a claim');
const stops = (more) => claim837Problems({ ...base, ...more }).map((s) => s.split('.')[0]);
check('a complete claim is ready', stops({}), []);
check('a spouse’s claim is ready', stops({ client: aetna }), []);
check('a 5-digit ZIP for the practice', stops({ practice: { ...practice, zip: '93701' } }), ['Add all 9 digits of the practice ZIP code (like 93701-1234) in Settings > Practice Information']);
check('no Payer ID', stops({ client: { ...medicare, insurance_payer_id: '' } }), ['Add the insurance’s Payer ID in the chart']);
check('no name to sign with', stops({ signer: {} }), ['Add your first and last name in Settings > Signature']);
check('a code without a charge', stops({ notes: [visit(1, '2026-12-01', ['97530'], 0)] }), ['A billing code has no charge']);
check('two clinicians', stops({ notes: [visit(1, '2026-12-01', ['92507'], 75), visit(2, '2026-12-02', ['92507'], 75, { rendering_provider_npi: '1932102084' })] }), ['These visits were done by different clinicians']);
check('no visits with a code', stops({ notes: [visit(1, '2026-12-01', [], 75)] }), ['None of these visits has a billing code']);

console.log('\nReading answers');
check('nested, with escaped text', parseXml('<?xml version="1.0"?>\n<a x="1 &amp; 2"><b y=\'&#233;\'/><b>hi &lt;</b><!-- no --></a>'),
  { name: 'a', attrs: { x: '1 & 2' }, children: [{ name: 'b', attrs: { y: 'é' }, children: [], text: '' }, { name: 'b', attrs: {}, children: [], text: 'hi <' }], text: '' });
check('broken or not XML', ['<a><b></a>', '<a>', '{"x":1}', '', '<a/><b/>'].map(parseXml), [null, null, null, null, null]);

(async () => {
  const realFetch = globalThis.fetch;
  let asked;
  const answerWith = (answer, status = 200) => {
    globalThis.fetch = async (url, options) => {
      asked = { url: String(url), fields: {} };
      for (const [k, v] of options.body.entries()) asked.fields[k] = typeof v === 'string' ? v : { name: v.name, text: await v.text() };
      if (answer instanceof Error) throw answer;
      return new Response(answer, { status });
    };
  };
  const md = new ClaimMDProvider({ accountNumber: '12345', accountKey: 'made-up-key', testAccount: 'yes' });

  console.log('\nTalking to Claim.MD');
  answerWith('<result><payer payerid="SMCA0" payer_name="Medicare California" payer_state="CA" 1500_claims="enrollment" era="enrollment" /></result>');
  // An attribute that starts with a digit is not proper XML, but it is what their reference shows.
  check('a good key connects', (await md.testConnection()).success, true);
  check('the address and the key', [asked.url, asked.fields.AccountKey], ['https://svc.claim.md/services/payerlist/', 'made-up-key']);
  check('finding a payer', await md.findPayers('medicare'), [{ payerId: 'SMCA0', payerName: 'Medicare California', state: 'CA', claims: 'enrollment', payments: 'enrollment' }]);
  answerWith('<result><error error_code="10" error_mesg="Invalid AccountKey" /></result>');
  check('a bad key does not', await md.testConnection(), { success: false, message: 'Claim.MD said: Invalid AccountKey' });
  answerWith('<html><body>Maintenance</body></html>');
  check('a web page is not a connection', (await md.testConnection()).success, false);

  const taken = '<result messages="Received 1 claims in file: x.837"><claim batchid="1" claimid="55" claimmd_id="9001" pcn="PC-2026-0001" remote_claimid="PC-2026-0001" status="A" total_charge="225.50"><messages fields="" mesgid="ACK" message="Acknowledged" status="A" /></claim></result>';
  answerWith(taken);
  check('a claim is taken', await md.submitClaim(file, 'PC-2026-0001'), { success: true, clearinghouseClaimId: '9001', message: 'Claim.MD has the claim.' });
  check('the whole file was sent', [asked.url, asked.fields.File.name, asked.fields.File.text === file], ['https://svc.claim.md/services/upload/', 'PC-2026-0001.837', true]);
  answerWith(taken.replace(/status="A"/g, 'status="R"').replace('Acknowledged', 'Invalid member ID'));
  check('a claim is sent back', await md.submitClaim(file, 'PC-2026-0001'), { success: false, message: 'Claim.MD sent it back. Invalid member ID' });
  answerWith('<result messages="Zero claims detected"></result>');
  check('a file with no claim in it is not a success', (await md.submitClaim(file, 'PC-2026-0001')).success, false);
  answerWith(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }));
  check('no internet: it never left', (await md.submitClaim(file, 'PC-2026-0001')).message, 'PocketChart couldn’t reach Claim.MD. Check your internet connection.');
  answerWith(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
  check('no answer: says it may have arrived', /may or may not have arrived/.test((await md.submitClaim(file, 'PC-2026-0001')).message), true);
  answerWith('oops', 502);
  check('a server error says so too', /may or may not have arrived/.test((await md.submitClaim(file, 'PC-2026-0001')).message), true);

  const heard = (claim, ...messages) => `<claim claimmd_id="${claim}" pcn="PC-2026-0001" remote_claimid="PC-2026-0001" status="A">${messages.map(([id, s, t]) => `<messages mesgid="X" message="${t}" responseid="${id}" status="${s}" />`).join('')}</claim>`;
  answerWith(`<result last_responseid="77">${heard('9001', [70, 'A', 'Acknowledged'], [77, 'R', 'Subscriber not found'])}</result>`);
  const news = await md.getAnswers('12');
  check('asks only for what is new', [asked.url, asked.fields.ResponseID, news.lastId], ['https://svc.claim.md/services/response/', '12', '77']);

  console.log('\nWhat an answer does to a claim');
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE claims (id INTEGER PRIMARY KEY, claim_number TEXT, clearinghouse_claim_id TEXT, submission_method TEXT, status TEXT, denied_at TEXT, acknowledged_at TEXT,
    rejection_codes TEXT DEFAULT '[]', rejection_reasons TEXT DEFAULT '[]', updated_at TEXT, deleted_at TEXT)`);
  const put = (id, ch, status, method = 'edi', number = `PC-2026-000${id}`) => db.prepare('INSERT INTO claims (id, claim_number, clearinghouse_claim_id, submission_method, status) VALUES (?, ?, ?, ?, ?)').run(id, number, ch, method, status);
  const now = (id) => { const c = db.prepare('SELECT status, rejection_reasons FROM claims WHERE id = ?').get(id); return [c.status, c.rejection_reasons]; };
  put(1, '9001', 'submitted'); put(2, '9002', 'submitted'); put(3, '9003', 'paid'); put(4, '', 'submitted', 'paper'); put(5, '9005', 'submitted'); put(6, null, 'submitted'); put(7, '9007', 'ready');
  const say = (claimNumber, clearinghouseClaimId, ...messages) => ({ claimNumber, clearinghouseClaimId, messages: messages.map(([id, s, text]) => ({ id, accepted: s === 'A', rejected: s === 'R', text })) });
  const changed = applyClaimNews(db, [...news.claims, say('PC-2026-0002', '9002', [5, 'A', 'ok']), say('PC-2026-0003', '9003', [6, 'R', 'no']), say('PC-2026-0004', '', [7, 'R', 'no']),
    say('PC-2026-0005', '9005', [8, 'R', 'old']), say('PC-2026-0005', '9005', [9, 'A', 'fixed']), say('PC-2026-0006', '9006', [10, 'A', 'ok']), say('PC-2026-0007', '9007', [11, 'R', 'no']), say('PC-2026-0001', '8888', [99, 'A', 'someone else'])]);
  check('how many changed', [changed.accepted.length, changed.rejected.length], [3, 1]);
  check('sent back, with the reason', now(1), ['rejected', '["Subscriber not found"]']);
  check('accepted', now(2), ['acknowledged', '[]']);
  check('a paid claim is left alone', now(3), ['paid', '[]']);
  check('a paper claim is left alone', now(4), ['submitted', '[]']);
  check('the newest answer counts', now(5), ['acknowledged', '[]']);
  check('a claim is found by its number when Claim.MD gave no ID', now(6), ['acknowledged', '[]']);
  check('a claim being fixed is left alone', now(7), ['ready', '[]']);

  globalThis.fetch = realFetch;
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
