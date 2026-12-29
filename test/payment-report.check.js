/**
 * Checks for payment reports (ERA / 835): reading the file, saying it in plain words, fetching it
 * from Claim.MD and marking the claims it answers. Made-up people and payments only, and nothing
 * is sent: a stand-in answers for Claim.MD, in the shapes described at https://api.claim.md.
 *
 * Run from the repo root:   node test/payment-report.check.js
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

const root = path.join(__dirname, '..', 'src');
const { parse835, readClaim } = require(path.join(root, 'shared', 'paymentReport.ts'));
const { applyPaymentReports } = require(path.join(root, 'main', 'billingClaims.ts'));
const { ClaimMDProvider } = require(path.join(root, 'main', 'clearinghouse', 'providers', 'ClaimMDProvider.ts'));

let passed = 0;
let failed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name}\n       got      ${a}\n       expected ${e}`); }
}

const ISA = 'ISA*00*          *00*          *ZZ*CLAIMMD        *ZZ*12345          *261228*0900*^*00501*000000001*0*P*:~';
const wrap = (body) => `${ISA}GS*HP*CLAIMMD*12345*20261228*0900*1*X*005010X221A1~${body}GE*1*1~IEA*1*000000001~`;

// One Medicare payment for two claims: one paid with coinsurance, one for a claim made somewhere else.
const PAID = wrap([
  'ST*835*0001', 'BPR*I*243.84*C*ACH*CCP*01*011000015*DA*123*1512345678**01*021000021*DA*987*20261229', 'TRN*1*EFT8842211*1512345678',
  'DTM*405*20261228', 'N1*PR*NORIDIAN HEALTHCARE SOLUTIONS', 'N1*PE*MADE UP SPEECH THERAPY*XX*1234567893',
  'LX*1',
  'CLP*PC-2026-0002*1*400*243.84*62.21*MB*1126350000001*11*1', 'NM1*QC*1*TESTER*ZED****MI*1EG4TE5MK73', 'NM1*TT*2*MADE UP MEDIGAP*****PI*99999', 'MOA***MA01*MA18',
  'SVC*HC:92523:GN*225*139.50**1', 'DTM*472*20260813', 'CAS*CO*45*47.06**253*2.85', 'CAS*PR*2*35.59', 'AMT*B6*177.94',
  'SVC*HC:92507:GN*175*104.34**1', 'DTM*472*20260813', 'CAS*CO*45*41.91**253*2.13', 'CAS*PR*2*26.62', 'AMT*B6*133.09',
  'CLP*CS-88123*1*175*0*133.09*MB*1126350000002*11*1', 'NM1*QC*1*ELSEWHERE*ANN', 'SVC*HC:92507:GN*175*0**1', 'DTM*472*20261201', 'CAS*CO*45*41.91', 'CAS*PR*1*133.09',
  'SE*27*0001', '',
].join('~'));

// A denial Medicare never processed: the member ID didn't match.
const DENIED = wrap([
  'ST*835*0002', 'BPR*H*0*C*NON************20270105', 'TRN*1*NOPAY0001*1512345678', 'N1*PR*NORIDIAN HEALTHCARE SOLUTIONS',
  'LX*1', 'CLP*PC-2026-0003*4*175*0*0*MB*1126350000003*11*1', 'NM1*QC*1*TESTER*ZED', 'MOA***MA130',
  'SVC*HC:92507:GN*175*0**1', 'DTM*472*20260828', 'CAS*CO*16*175', 'LQ*HE*N382',
  'SE*11*0002', '',
].join('~'));

(async () => {
  console.log('\nReading the file');
  const [remit] = parse835(PAID);
  check('who paid, when, how and how much', [remit.payer, remit.payDate, remit.method, remit.total, remit.checkNumber], ['NORIDIAN HEALTHCARE SOLUTIONS', '2026-12-29', 'ACH', 243.84, 'EFT8842211']);
  check('two claims on the payment', remit.claims.map((c) => c.claimNumber), ['PC-2026-0002', 'CS-88123']);
  const c = remit.claims[0];
  check('the claim’s money', [c.charged, c.paid, c.patientOwes, c.payerClaimNumber], [400, 243.84, 62.21, '1126350000001']);
  check('the patient and the second insurance', [c.patientName, c.forwardedTo], ['ZED TESTER', 'MADE UP MEDIGAP']);
  check('each service line', c.lines.map((l) => [l.code, l.modifiers.join(','), l.date, l.charged, l.paid, l.allowed]), [['92523', 'GN', '2026-08-13', 225, 139.5, 177.94], ['92507', 'GN', '2026-08-13', 175, 104.34, 133.09]]);
  check('a line’s adjustments', c.lines[0].adjustments, [{ group: 'CO', code: '45', amount: 47.06 }, { group: 'CO', code: '253', amount: 2.85 }, { group: 'PR', code: '2', amount: 35.59 }]);
  check('the visit dates come from the lines', [c.from, c.to], ['2026-08-13', '2026-08-13']);
  check('not an 835 at all', parse835('hello'), []);
  check('a file that splits lines with returns reads the same', parse835(PAID.replace(/~/g, '~\r\n'))[0].claims.length, 2);

  console.log('\nSaying it in plain words');
  const paid = readClaim(c, 'Medicare');
  check('a paid claim', [paid.outcome, paid.paid, paid.patientOwes, paid.writtenOff], ['paid', 243.84, 62.21, 93.95]);
  check('the headline', paid.headline, 'Medicare paid $243.84, the patient owes $62.21, $93.95 is written off.');
  check('why the patient owes it', paid.patientParts.map((p) => [p.label, p.amount]), [['coinsurance', 62.21]]);
  check('why the rest is written off', paid.reductions.map((p) => [p.label, p.amount]), [['CO-45', 88.97], ['CO-253', 4.98]]);
  check('with a second insurance, wait before billing the patient', paid.steps.map((s) => s.text), ['Wait for the second insurance before you bill the patient. It may pay some or all of the $62.21.']);
  check('nothing to keep as a denial', paid.codes, '');
  check('the appeal notice is only a notice', paid.notices.length, 2);

  const deductible = readClaim(remit.claims[1], 'Medicare');
  check('all to the deductible is still an answer, not a denial', [deductible.outcome, deductible.paid, deductible.patientOwes], ['paid', 0, 133.09]);
  check('and the patient is invoiced', deductible.steps[0].text, 'Invoice the patient for $133.09 (deductible).');

  const [no] = parse835(DENIED);
  const denied = readClaim(no.claims[0], 'Medicare');
  check('a denied claim', [denied.outcome, denied.codes], ['denied', 'CO-16 MA130 N382']);
  check('the headline says so', denied.headline, 'Medicare did not pay this claim.');
  check('the specific fix comes first', [denied.steps[0].text, denied.steps[0].field], ['Check the member ID on their card, then resend.', 'insurance_member_id']);
  check('and it is a new claim, not an appeal', /new claim, not an appeal/.test(denied.steps[denied.steps.length - 1].text), true);
  check('each code has its meaning', denied.reasons.map((r) => r.label), ['CO-16', 'MA130', 'N382']);

  const reversal = readClaim({ ...c, status: '22', paid: -243.84 }, 'Medicare');
  check('a payment taken back changes nothing', reversal.outcome, 'reversed');

  console.log('\nGetting reports from Claim.MD');
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, options) => {
    const fields = Object.fromEntries(options.body.entries());
    asked.push([String(url).replace('https://svc.claim.md/services/', ''), fields.ERAID || fields.eraid]);
    if (String(url).includes('/eralist/')) return new Response('<result last_eraid="903"><era eraid="903" check_number="NOPAY0001" /><era eraid="901" check_number="EFT8842211" /><era eraid="880" /></result>');
    return new Response(`<result eraid="${fields.eraid}"><data>${(fields.eraid === '901' ? PAID : DENIED).replace(/&/g, '&amp;')}</data></result>`);
  };
  const md = new ClaimMDProvider({ accountNumber: '12345', accountKey: 'made-up-key', testAccount: 'yes' });
  const news = await md.getPaymentReports('880');
  check('asks for what is newer, oldest first', asked, [['eralist/', '880'], ['era835/', '901'], ['era835/', '903']]);
  check('remembers the last one read', [news.lastId, news.reports.map((r) => r.id)], ['903', ['901', '903']]);
  check('the file comes through whole', parse835(news.reports[0].file)[0].claims.length, 2);
  globalThis.fetch = async () => new Response('<result><error error_code="1" error_mesg="No ERAs found" /></result>');
  check('none yet is not a failure', await md.getPaymentReports('903'), { lastId: '903', reports: [] });
  globalThis.fetch = async () => new Response('<result><error error_code="9" error_mesg="Invalid AccountKey" /></result>');
  check('a real refusal is told', await md.getPaymentReports('0').then(() => 'ok', (e) => /Invalid AccountKey/.test(e.message)), true);
  globalThis.fetch = realFetch;

  console.log('\nMarking the claims');
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE claims (id INTEGER PRIMARY KEY, client_id INTEGER, claim_number TEXT, status TEXT, total_charge REAL, paid_amount REAL DEFAULT 0, patient_responsibility REAL DEFAULT 0,
    adjustment_amount REAL DEFAULT 0, paid_at TEXT, denied_at TEXT, rejection_codes TEXT DEFAULT '[]', rejection_reasons TEXT DEFAULT '[]', payer_claim_number TEXT, patient_invoice_id INTEGER,
    payment_report TEXT, updated_at TEXT, deleted_at TEXT);
    CREATE TABLE invoices (id INTEGER PRIMARY KEY, status TEXT, deleted_at TEXT);
    CREATE TABLE clients (id INTEGER PRIMARY KEY, first_name TEXT, last_name TEXT);
    INSERT INTO clients VALUES (8, 'Zed', 'Tester'), (9, 'Ann', 'Other');
    CREATE TABLE payment_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, era_id TEXT UNIQUE, payer TEXT, check_number TEXT, pay_date TEXT, total REAL, content TEXT, received_at TEXT);`);
  db.transaction = (work) => work; // node:sqlite has no transaction helper; these calls don't need one
  const put = (id, number, status, total) => db.prepare('INSERT INTO claims (id, client_id, claim_number, status, total_charge) VALUES (?, 8, ?, ?, ?)').run(id, number, status, total);
  put(2, 'PC-2026-0002', 'acknowledged', 400);
  put(3, 'PC-2026-0003', 'submitted', 175);
  const now = (id) => { const r = db.prepare('SELECT * FROM claims WHERE id = ?').get(id); return [r.status, r.paid_amount, r.patient_responsibility, r.adjustment_amount, r.rejection_codes]; };

  const first = applyPaymentReports(db, news.reports);
  check('one paid, one denied, one from elsewhere', [first.paid.length, first.denied.length, first.others, first.reports], [1, 1, 1, 2]);
  check('the paid claim has its money', now(2), ['paid', 243.84, 62.21, 93.95, '[]']);
  check('paid on the day the money moved', db.prepare('SELECT paid_at, payer_claim_number FROM claims WHERE id = 2').get().paid_at.slice(0, 10), '2026-12-29');
  check('the denied claim has its codes', now(3), ['denied', 0, 0, 0, '["CO-16","MA130","N382"]']);
  check('the report is kept on the claim', JSON.parse(db.prepare('SELECT payment_report FROM claims WHERE id = 2').get().payment_report).checkNumber, 'EFT8842211');
  check('both reports are kept whole', db.prepare('SELECT era_id, payer, total FROM payment_reports ORDER BY id').all().map((r) => [r.era_id, r.total]), [['901', 243.84], ['903', 0]]);

  const again = applyPaymentReports(db, news.reports);
  check('a report already kept is not read twice', [again.reports, again.paid.length, again.denied.length], [0, 0, 0]);

  put(4, 'PC-2026-0004', 'paid', 400);
  db.prepare('UPDATE claims SET paid_amount = 300 WHERE id = 4').run();
  const typed = applyPaymentReports(db, [{ id: '950', file: PAID.replace(/PC-2026-0002/g, 'PC-2026-0004') }]);
  check('a claim already answered by hand is left as typed', [typed.left.length, now(4)[1]], [1, 300]);
  check('but its report is still kept to read', !!db.prepare('SELECT payment_report FROM claims WHERE id = 4').get().payment_report, true);

  put(5, 'pc-2026-0005', 'submitted', 400);
  db.exec("INSERT INTO invoices (id, status) VALUES (1, 'sent'); UPDATE claims SET patient_invoice_id = 1 WHERE id = 5");
  const invoiced = applyPaymentReports(db, [{ id: '951', file: PAID.replace(/PC-2026-0002/g, 'PC-2026-0005') }]);
  check('a claim whose patient is already invoiced is left alone (number matched in any case)', [invoiced.left.length, now(5)[0]], [1, 'submitted']);

  console.log('\nWhen the report and the claim disagree');
  const as = (number) => PAID.replace(/PC-2026-0002/g, number);
  put(6, 'PC-2026-0006', 'submitted', 375);
  const wrongTotal = applyPaymentReports(db, [{ id: '960', file: as('PC-2026-0006') }]);
  check('a different amount charged is not marked', [wrongTotal.paid.length, wrongTotal.left.length, now(6)[0]], [0, 1, 'submitted']);
  check('and it says why', /is for a \$400\.00 claim, and this claim is \$375\.00/.test(wrongTotal.left[0].headline), true);

  put(7, 'PC-2026-0007', 'submitted', 400);
  db.prepare('UPDATE claims SET client_id = 9 WHERE id = 7').run();
  const wrongName = applyPaymentReports(db, [{ id: '961', file: as('PC-2026-0007') }]);
  check('another patient’s name is not marked', [wrongName.left.length, now(7)[0], db.prepare('SELECT payer_claim_number FROM claims WHERE id = 7').get().payer_claim_number], [1, 'submitted', null]);

  check('and that report is not put on the claim', db.prepare('SELECT payment_report FROM claims WHERE id = 7').get().payment_report, null);

  put(13, 'PC-2026-0013', 'submitted', 400);
  const noName = applyPaymentReports(db, [{ id: '965', file: as('PC-2026-0013').replace("NM1*QC*1*TESTER*ZED****MI*1EG4TE5MK73", "NM1*QC*1") }]);
  check('a report that names no patient is not marked or attached', [noName.paid.length, noName.left.length, now(13)[0], db.prepare('SELECT payment_report FROM claims WHERE id = 13').get().payment_report], [0, 1, 'submitted', null]);

  put(14, 'PC-2026-0014', 'submitted', 400);
  const partName = applyPaymentReports(db, [{ id: '966', file: as('PC-2026-0014').replace('NM1*QC*1*TESTER*ZED', 'NM1*QC*1*TESTERMAN*ZED') }]);
  check('a last name that only contains this one is not marked', [partName.paid.length, now(14)[0]], [0, 'submitted']);

  put(10, 'PC-2026-0010', 'submitted', 400);
  put(11, 'PC-2026-0010', 'submitted', 400);
  const twice = applyPaymentReports(db, [{ id: '962', file: as('PC-2026-0010') }]);
  check('two claims with one number: neither is touched', [twice.paid.length, twice.left.length, twice.others, now(10)[0], now(11)[0]], [0, 0, 2, 'submitted', 'submitted']);

  put(12, 'PC-2026-0012', 'submitted', 400);
  const tooMuch = applyPaymentReports(db, [{ id: '963', file: as('PC-2026-0012').replace('*400*243.84*62.21*', '*400*343.84*62.21*') }]);
  check('paid plus the patient’s share over the claim is not marked', [tooMuch.left.length, now(12)[0]], [1, 'submitted']);

  const before = db.prepare('SELECT COUNT(*) AS n FROM payment_reports').get().n;
  check('an unreadable file stops the check', (() => { try { applyPaymentReports(db, [{ id: '964', file: 'not a report' }]); return 'read'; } catch (e) { return /964/.test(e.message); } })(), true);
  check('and is not kept as read', db.prepare('SELECT COUNT(*) AS n FROM payment_reports').get().n, before);

  globalThis.fetch = async (url) => new Response(String(url).includes('/eralist/') ? '<result><era eraid="970" /></result>' : '<result eraid="970"><data></data></result>');
  check('an empty file from Claim.MD is a failure, not "nothing new"', await md.getPaymentReports('0').then(() => 'ok', (e) => /970/.test(e.message)), true);
  globalThis.fetch = realFetch;

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
