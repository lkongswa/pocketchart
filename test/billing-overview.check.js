/**
 * Checks the Billing screens' numbers and steps: which stage each visit is in, that no visit or
 * dollar is counted twice, and that claims move through create → send → answer correctly.
 * Runs the app's real migrations on an empty in-memory database. Made-up people only.
 *
 * Run from the repo root:   node test/billing-overview.check.js     (needs Node 22.5 or newer)
 *
 * No test runner needed. better-sqlite3 is built for Electron, so Node's own SQLite stands in
 * for it here. Exits 1 if any check fails.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
process.removeAllListeners('warning');
process.on('warning', (w) => { if (w.name !== 'ExperimentalWarning') console.warn(w); });
const { DatabaseSync } = require('node:sqlite');

// ── Stand-ins for the Electron-only modules ──
class FakeDb {
  constructor() { this.raw = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false, enableDoubleQuotedStringLiterals: true }); this.depth = 0; }
  prepare(sql) {
    const st = this.raw.prepare(sql);
    const fix = (args) => args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a));
    return {
      run: (...a) => st.run(...fix(a)),
      get: (...a) => { const r = st.get(...fix(a)); return r ? { ...r } : undefined; },
      all: (...a) => st.all(...fix(a)).map((r) => ({ ...r })),
    };
  }
  exec(sql) { this.raw.exec(sql); return this; }
  pragma(text) { return this.raw.prepare(`PRAGMA ${text}`).all(); }
  close() { this.raw.close(); }
  transaction(fn) {
    return (...args) => {
      const name = `sp${++this.depth}`;
      this.raw.exec(`SAVEPOINT ${name}`);
      try { const r = fn(...args); this.raw.exec(`RELEASE ${name}`); return r; }
      catch (e) { this.raw.exec(`ROLLBACK TO ${name}; RELEASE ${name}`); throw e; }
      finally { this.depth--; }
    };
  }
}
const stubs = {
  'better-sqlite3': FakeDb,
  electron: { app: { getPath: () => require('os').tmpdir(), getVersion: () => '0.0.0' } },
  'electron-store': class { get() { return undefined; } set() {} delete() {} },
};
const load = Module._load;
Module._load = function (request, ...rest) { return stubs[request] || load.call(this, request, ...rest); };
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  });
  module._compile(out.outputText, filename);
};

const src = path.join(__dirname, '..', 'src');
const database = require(path.join(src, 'main', 'database.ts'));
const { buildBillingOverview, splitCents, w2PayByEntity } = require(path.join(src, 'main', 'billingOverview.ts'));
const P = require(path.join(src, 'main', 'invoicePricing.ts'));
const C = require(path.join(src, 'main', 'billingClaims.ts'));
const { contractInvoiceDue } = require(path.join(src, 'shared', 'billingOverview.ts'));
const { explainDenial, parseDenialCodes } = require(path.join(src, 'shared', 'denialCodes.ts'));

let passed = 0;
let failed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  ok    ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected ${e}\n        got      ${a}`); }
}
function throws(name, fn, part) {
  let msg = 'did not throw';
  try { fn(); } catch (e) { msg = e.message; }
  check(name, msg.includes(part), true);
  if (!msg.includes(part)) console.log(`        message: ${msg}`);
}

const TODAY = '2026-12-19';
database.initDatabase();
const db = database.getDatabase();
const insert = (table, row) => {
  const keys = Object.keys(row);
  return Number(db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k])).lastInsertRowid);
};
const view = () => buildBillingOverview(db, TODAY);
const of = (clientId) => view().items.filter((i) => i.client_id === clientId);
/** [lane, stage, amount, sessions] for each item of a client, in a fixed order. */
const brief = (items) => items.map((i) => `${i.lane} ${i.stage} ${i.amount} x${i.sessions}${i.alreadyBilled ? ' billed' : ''}`).sort();
const sum = (items, k) => Math.round(items.reduce((t, i) => t + i[k], 0) * 100) / 100;

db.prepare("UPDATE fee_schedule SET deleted_at = '2026-01-01'").run();
db.prepare('DELETE FROM fee_schedule').run();
insert('fee_schedule', { cpt_code: '92507', description: 'Speech treatment', amount: 100, effective_date: '2026-01-01', default_units: 1 });
insert('fee_schedule', { cpt_code: '92526', description: 'Swallowing treatment', amount: 60, effective_date: '2026-01-01', default_units: 1 });

const client = (first, payer = '') => insert('clients', { first_name: first, last_name: 'Test', discipline: 'ST', insurance_payer: payer, default_cpt_code: '92507' });
const note = (client_id, date, more = {}) => insert('notes', { client_id, date_of_service: date, cpt_code: '92507', units: 1, charge_amount: 100, signed_at: `${date}T18:00:00Z`, ...more });
const appt = (client_id, date, more = {}) => insert('appointments', { client_id, scheduled_date: date, scheduled_time: '09:00', duration_minutes: 45, status: 'completed', ...more });

// ── Migration ──
const codeRow = (c) => db.prepare('SELECT description FROM denial_codes WHERE code = ?').get(c).description;
check('CO-97 is corrected', /part of another service/.test(codeRow('CO-97')), true);
check('OA-23 is corrected', /Another insurance already paid/.test(codeRow('OA-23')), true);

// ── Paperwork ──
const ann = client('Ann', 'Medicare');
appt(ann, '2026-12-01');
check('completed visit with no note needs a note, at the usual code’s fee', brief(of(ann)), ['ins note 100 x1']);
appt(ann, '2026-12-02', { status: 'scheduled' });
appt(ann, '2026-12-03', { status: 'cancelled' });
appt(ann, '2026-12-28');
check('scheduled, cancelled and future visits are left out', of(ann).length, 1);
const annNote = note(ann, '2026-12-01', { signed_at: null });
check('a same-day note joins its appointment', brief(of(ann)), ['ins sign 100 x1']);
db.prepare("UPDATE notes SET signed_at = '2026-12-01' WHERE id = ?").run(annNote);
check('signed: needs a claim', brief(of(ann)), ['ins bill 100 x1']);
check('visits for one patient and month share a group', of(ann)[0].group, `ins-${ann}-2026-12`);

const bea = client('Bea', 'Medicare');
note(bea, '2026-11-03', { payer_type: 'private' });
note(bea, '2026-11-03');
check('insured patient: the visit marked private pay goes to Private Pay', brief(of(bea)), ['ins bill 100 x1', 'pp bill 100 x1']);
const cal = client('Cal');
note(cal, '2026-11-03');
check('no insurance on file means private pay', brief(of(cal)), ['pp bill 100 x1']);
note(cal, '2026-11-04', { note_type: 'non_billing' });
note(cal, '2026-11-05', { note_type: 'discharge', cpt_code: '', cpt_codes: '[]' });
check('non-billing and code-less discharge notes are left out', of(cal).length, 1);

const dee = client('Dee', 'Aetna');
insert('evaluations', { client_id: dee, eval_date: '2026-12-04', discipline: 'ST' });
check('unsigned evaluation needs a signature', brief(of(dee)), ['ins sign 0 x1']);
note(dee, '2026-12-04');
check('its visit note is the visit, so the day counts once', brief(of(dee)), ['ins bill 100 x1', 'ins sign 0 x0']);

// ── Claims ──
const eve = client('Eve', 'Medicare');
const eveNotes = [note(eve, '2026-11-02'), note(eve, '2026-11-09', { cpt_codes: JSON.stringify([{ code: '92507', units: 1 }, { code: '92526', units: 1 }]), charge_amount: 0 })];
const before = of(eve);
check('two codes on one visit are both priced', sum(before, 'amount'), 260);
const claim = C.createClaim(db, eve, eveNotes, 'paper');
check('claim total equals what the rows showed', claim.total_charge, 260);
check('claim has a line per code', db.prepare('SELECT COUNT(*) AS n FROM claim_lines WHERE claim_id = ?').get(claim.id).n, 3);
check('made but not sent', brief(of(eve)), ['ins send 100 x1', 'ins send 160 x1']);
throws('a visit can’t go on two claims', () => C.createClaim(db, eve, [eveNotes[0]], 'paper'), 'already on a claim');
C.undoClaim(db, claim.id);
check('undo puts the visits back', brief(of(eve)), ['ins bill 100 x1', 'ins bill 160 x1']);
const claim2 = C.createClaim(db, eve, eveNotes, 'paper');
check('claim numbers are never reused', claim2.claim_number !== claim.claim_number, true);
C.markClaimSent(db, claim2.id, 'paper');
check('sent', of(eve).map((i) => [i.stage, i.claimStatus, i.method]), [['wait', 'Sent', 'paper'], ['wait', 'Sent', 'paper']]);
throws('a sent claim can’t be sent twice', () => C.markClaimSent(db, claim2.id, 'paper'), 'already sent');
throws('a sent claim can’t be undone', () => C.undoClaim(db, claim2.id), 'already sent');
check('remembers how Medicare claims go out', view().lastMethod.medicare, 'paper');
C.answerClaim(db, claim2.id, { status: 'processing' });
check('processing', of(eve)[0].claimStatus, 'Processing');
C.answerClaim(db, claim2.id, { status: 'pending' });
check('pending', of(eve)[0].claimStatus, 'Pending');
throws('denied needs a code', () => C.answerClaim(db, claim2.id, { status: 'denied', codes: '' }), 'Type the code');
C.answerClaim(db, claim2.id, { status: 'denied', codes: 'co16 n286' });
check('denied keeps its codes', of(eve).map((i) => [i.stage, i.codes]), [['deny', 'CO-16 N286'], ['deny', 'CO-16 N286']]);
throws('a bad NPI is refused', () => C.fixDeniedClaim(db, claim2.id, { field: 'referring_npi', value: '123' }), '10 digits');
throws('only known chart fields can be written', () => C.fixDeniedClaim(db, claim2.id, { field: 'first_name', value: 'x' }), 'Unknown detail');
C.fixDeniedClaim(db, claim2.id, { field: 'referring_npi', value: '1234567893' });
check('fix is saved to the chart', db.prepare('SELECT referring_npi AS v FROM clients WHERE id = ?').get(eve).v, '1234567893');
check('fixed claim is ready to send again', of(eve).map((i) => i.stage), ['send', 'send']);
C.markClaimSent(db, claim2.id, 'edi');
check('old codes are gone after resending', of(eve)[0].codes, undefined);
throws('paid + patient can’t pass the claim', () => C.answerClaim(db, claim2.id, { status: 'paid', paidAmount: 250, patientAmount: 50 }), 'more than the claim');
C.answerClaim(db, claim2.id, { status: 'paid', paidAmount: 200.01, patientAmount: 40 });
const paidClaim = db.prepare('SELECT * FROM claims WHERE id = ?').get(claim2.id);
check('the rest is written off', [paidClaim.paid_amount, paidClaim.patient_responsibility, paidClaim.adjustment_amount], [200.01, 40, 19.99]);
const eveNow = of(eve);
check('paid parts add up to the penny', sum(eveNow.filter((i) => i.stage === 'paid'), 'amount'), 200.01);
check('the patient’s share is in Private Pay and is not a visit', brief(eveNow.filter((i) => i.lane === 'pp')), ['pp bill 40 x0']);
check('two visits are still two visits', sum(eveNow, 'sessions'), 2);
check('insurance money is not a client payment', db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 0);
const shareInv = C.invoicePatientShare(db, claim2.id, 'INV-SHARE', TODAY);
check('share is invoiced once', brief(of(eve).filter((i) => i.lane === 'pp')), ['pp ask 40 x0']);
throws('share can’t be invoiced twice', () => C.invoicePatientShare(db, claim2.id, 'INV-SHARE2', TODAY), 'already been invoiced');
throws('answer can’t change under a live share invoice', () => C.answerClaim(db, claim2.id, { status: 'pending' }), 'already been invoiced');
db.prepare("UPDATE invoices SET deleted_at = '2026-12-19' WHERE id = ?").run(shareInv.id);
check('deleting that invoice brings the share back', brief(of(eve).filter((i) => i.lane === 'pp')), ['pp bill 40 x0']);

// ── Claim forms made before claims were tracked ──
const fay = client('Fay', 'Medicare');
const stamp = '2026-11-20T15:00:00.000Z';
const fayNotes = [note(fay, '2026-11-10', { cms1500_generated_at: stamp }), note(fay, '2026-11-12', { cms1500_generated_at: stamp })];
check('older claim forms show as one sent claim', [of(fay).map((i) => `${i.stage} ${i.untracked}`), new Set(of(fay).map((i) => i.group)).size], [['wait true', 'wait true'], 1]);
const tracked = C.trackClaimForm(db, fayNotes);
check('and become a real claim, sent that day', [tracked.status, tracked.submitted_at, tracked.total_charge], ['submitted', stamp, 200]);
check('without being counted twice', [of(fay).length, sum(of(fay), 'sessions')], [2, 2]);

// ── Claim forms made from an unfinished note ──
const flag = (id) => db.prepare(`SELECT ${C.SQL_NOTE_CLAIM_COLUMNS} FROM notes n WHERE n.id = ?`).get(id);
const kit = client('Kit', 'Medicare');
const early = '2026-12-03T15:00:00.000Z';
const kitNote = note(kit, '2026-12-02', { signed_at: '', cms1500_generated_at: early });
check('a draft on a claim form still needs its signature, and is not locked', [brief(of(kit)), flag(kitNote).on_claim_form, flag(kitNote).early_claim_form], [['ins sign 100 x1'], 0, early]);
db.prepare("UPDATE notes SET signed_at = '2026-12-19T20:42:00.000Z' WHERE id = ?").run(kitNote);
check('signed afterwards: needs a claim, and says why', [brief(of(kit)), of(kit)[0].earlyForm, of(kit)[0].signedAt], [['ins bill 100 x1'], early, '2026-12-19T20:42:00.000Z']);
db.prepare("UPDATE notes SET cms1500_generated_at = '2026-12-19T21:00:00.000Z' WHERE id = ?").run(kitNote);
check('a form made after signing counts', [of(kit)[0].stage, flag(kitNote).on_claim_form], ['wait', 1]);
insert('note_amendments', { note_id: kitNote, amendment_type: 'amendment', content: '[]', original_text: JSON.stringify({ signed_at: '2026-12-19T20:42:00.000Z' }), signed_at: '2026-12-20T09:00:00.000Z' });
db.prepare("UPDATE notes SET signed_at = '2026-12-20T09:00:00.000Z' WHERE id = ?").run(kitNote);
check('amending the note later does not undo its claim', [of(kit)[0].stage, flag(kitNote).on_claim_form], ['wait', 1]);
insert('note_amendments', { note_id: kitNote, amendment_type: 'amendment', content: 'x', original_text: 'not json' });
check('an amendment kept as plain text is skipped', of(kit)[0].signedAt, '2026-12-19T20:42:00.000Z');
db.prepare('UPDATE notes SET cms1500_generated_at = ? WHERE id = ?').run(early, kitNote);
const kitClaim = C.trackClaimForm(db, [kitNote]);
check('a form that was really mailed can be counted as sent', [of(kit)[0].stage, kitClaim.submitted_at, flag(kitNote).on_claim_form], ['wait', early, 1]);

check('mailed first, recorded later: no backwards history', of(kit)[0].steps.map((s) => s.what), ['Claim sent on paper']);

// ── History ──
const lee = client('Lee', 'Medicare');
const leeClaim = C.createClaim(db, lee, [note(lee, '2026-12-01')], 'paper');
const did = () => of(lee).find((i) => i.claim_id).steps.map((s) => s.what);
check('made', did(), ['Claim created']);
check('the saved claim line has GN even when the note does not', JSON.parse(db.prepare('SELECT modifiers FROM claim_lines WHERE claim_id = ?').get(leeClaim.id).modifiers), ['GN']);
C.markClaimSent(db, leeClaim.id, 'paper');
C.answerClaim(db, leeClaim.id, { status: 'denied', codes: 'co16' });
check('sent and denied', did(), ['Claim created', 'Claim sent on paper', 'Denied CO-16']);
C.fixDeniedClaim(db, leeClaim.id, {});
check('fixed: the first try is kept', did(), ['Claim created', 'Claim sent', 'Denied CO-16']);
C.markClaimSent(db, leeClaim.id, 'edi');
C.answerClaim(db, leeClaim.id, { status: 'processing' });
check('resent', did(), ['Claim created', 'Claim sent', 'Denied CO-16', 'Claim sent electronically', 'Processing']);
C.answerClaim(db, leeClaim.id, { status: 'paid', paidAmount: 80, patientAmount: 20 });
const leeInv = C.invoicePatientShare(db, leeClaim.id, 'INV-LEE', TODAY);
insert('payments', { client_id: lee, invoice_id: leeInv.id, payment_date: '2026-12-18', amount: 20, payment_method: 'cash', created_at: '2026-12-25 12:00:00' });
db.prepare("UPDATE invoices SET status = 'paid' WHERE id = ?").run(leeInv.id);
const share = of(lee).find((i) => i.invoice_id);
check('a share keeps its claim’s history', share.steps.map((s) => s.what).slice(-3), ['Insurance paid $80', 'Invoice INV-LEE created', 'Paid $20 by cash']);
check('every step has a time', share.steps.every((s) => /^\d{4}-\d{2}-\d{2}/.test(s.at)), true);
check('a payment typed in later shows only its day', share.steps[share.steps.length - 1].at, '2026-12-18');

// ── Private-pay invoices ──
const gus = client('Gus');
insert('client_discounts', { client_id: gus, discount_type: 'persistent', discount_percent: 10, status: 'active' });
insert('client_discounts', { client_id: gus, discount_type: 'persistent', discount_percent: 50, status: 'active', end_date: '2026-01-31' });
const gusNotes = [note(gus, '2026-12-07'), note(gus, '2026-12-14')];
check('discounts are in the amount, expired ones are not', brief(of(gus)), ['pp bill 90 x1', 'pp bill 90 x1']);
const inv = insert('invoices', { client_id: gus, invoice_number: 'INV-1', invoice_date: '2026-12-15', subtotal: 180, total_amount: 180, status: 'sent' });
gusNotes.forEach((id, i) => insert('invoice_items', { invoice_id: inv, note_id: id, description: 'x', cpt_code: '92507', service_date: ['2026-12-07', '2026-12-14'][i], units: 1, unit_price: 90, amount: 90 }));
check('invoiced: choose how they’ll pay', brief(of(gus)), ['pp ask 90 x1', 'pp ask 90 x1']);
db.prepare("UPDATE invoices SET stripe_payment_link_url = 'https://x.test' WHERE id = ?").run(inv);
check('a link that was only made is not “sent”', of(gus)[0].stage, 'ask');
db.prepare("UPDATE invoices SET payment_link_sent_at = '2026-12-16' WHERE id = ?").run(inv);
check('link sent', [of(gus)[0].stage, of(gus)[0].since], ['link', '2026-12-16']);
db.prepare("UPDATE invoices SET collect_by = 'cash' WHERE id = ?").run(inv);
check('cash or check', of(gus)[0].stage, 'cash');
insert('payments', { client_id: gus, invoice_id: inv, payment_date: '2026-12-17', amount: 50.01, payment_method: 'cash' });
db.prepare("UPDATE invoices SET status = 'partial' WHERE id = ?").run(inv);
const part = of(gus);
check('part paid splits into paid and left', [sum(part.filter((i) => i.stage === 'paid'), 'amount'), sum(part.filter((i) => i.stage === 'cash'), 'amount')], [50.01, 129.99]);
check('and is still two visits', sum(part, 'sessions'), 2);
db.prepare("UPDATE invoices SET status = 'paid' WHERE id = ?").run(inv);
check('paid in full', [brief(of(gus)), of(gus)[0].paidBy], [['pp paid 90 x1', 'pp paid 90 x1'], 'Cash']);
db.prepare("UPDATE invoices SET status = 'void' WHERE id = ?").run(inv);
check('a void invoice frees its visits', brief(of(gus)), ['pp bill 90 x1', 'pp bill 90 x1']);

const hal = client('Hal');
const halNote = note(hal, '2026-12-08', { signed_at: null });
const halInv = insert('invoices', { client_id: hal, invoice_number: 'INV-2', invoice_date: '2026-12-08', subtotal: 100, total_amount: 100, status: 'paid' });
insert('invoice_items', { invoice_id: halInv, note_id: halNote, description: 'x', cpt_code: '92507', service_date: '2026-12-08', units: 1, unit_price: 100, amount: 100 });
check('invoiced before signing: still needs the signature, money counted once', brief(of(hal)), ['pp paid 100 x1', 'pp sign 0 x0 billed']);

const ivy = client('Ivy');
const pack = insert('client_discounts', { client_id: ivy, discount_type: 'package', total_sessions: 2, paid_sessions: 1, session_rate: 100, sessions_used: 1, status: 'active' });
note(ivy, '2026-12-01');
note(ivy, '2026-12-02');
check('a package covers the oldest visit, then full price', of(ivy).map((i) => `${i.date} ${i.amount}`), ['2026-12-01 50', '2026-12-02 100']);
db.prepare("UPDATE client_discounts SET sessions_used = 2, status = 'exhausted' WHERE id = ?").run(pack);
P.restoreDiscountUse(db, JSON.stringify([[pack, 1]]));
check('deleting an invoice gives its package session back', db.prepare('SELECT sessions_used AS u, status AS s FROM client_discounts WHERE id = ?').get(pack), { u: 1, s: 'active' });

// ── Contracts ──
const ent = insert('contracted_entities', { name: 'Harbor Rehab', requires_notes: 1, no_show_fee: 25, cancellation_fee: 0, billing_cycle: 'monthly', billing_day: 1 });
const ent2 = insert('contracted_entities', { name: 'No Notes Agency', requires_notes: 0 });
const con = (entity) => view().items.filter((i) => i.entity_id === entity);
const a1 = appt(null, '2026-11-05', { entity_id: ent, entity_rate: 80, patient_name: 'Ida' });
const a2 = appt(null, '2026-11-06', { entity_id: ent, entity_rate: 80, patient_name: 'Jon', status: 'no-show' });
appt(null, '2026-11-07', { entity_id: ent, entity_rate: 80, patient_name: 'Kay', status: 'cancelled' });
appt(null, '2026-11-07', { entity_id: ent2, entity_rate: 70, patient_name: 'Lou' });
check('contract visits: note due, no-show fee billable, free cancellation left out', con(ent).map((i) => `${i.who} ${i.stage} ${i.amount} x${i.sessions}`).sort(), ['Ida note 80 x1', 'Jon bill 25 x0']);
check('an agency that takes no notes goes straight to invoicing', brief(con(ent2)), ['con bill 70 x1']);
const idaNote = insert('notes', { entity_id: ent, patient_name: 'Ida', date_of_service: '2026-11-05', cpt_code: '92507', signed_at: '2026-11-05' });
insert('notes', { entity_id: ent, patient_name: 'Max', date_of_service: '2026-11-09', cpt_code: '92507', rate_override: 85, signed_at: '2026-11-09' });
db.prepare('UPDATE appointments SET note_id = ? WHERE id = ?').run(idaNote, a1);
check('a note without an appointment is a visit too', con(ent).map((i) => `${i.who} ${i.stage} ${i.amount}`).sort(), ['Ida bill 80', 'Jon bill 25', 'Max bill 85']);
check('one invoice per agency and month', new Set(con(ent).map((i) => i.group)).size, 1);
const cInv = insert('invoices', { entity_id: ent, invoice_number: 'PC-1', invoice_date: '2026-12-01', subtotal: 105, total_amount: 105, status: 'draft' });
for (const [id, amount, d] of [[a1, 80, '2026-11-05'], [a2, 25, '2026-11-06']]) {
  insert('invoice_items', { invoice_id: cInv, appointment_id: id, description: 'x', service_date: d, units: 1, unit_price: amount, amount });
  db.prepare('UPDATE appointments SET contract_invoice_id = ? WHERE id = ?').run(cInv, id);
}
check('contract draft is ready to send and names the agency', con(ent).filter((i) => i.invoice_id).map((i) => `${i.org} ${i.stage} ${i.amount}`), ['Harbor Rehab send 80', 'Harbor Rehab send 25']);
db.prepare("UPDATE invoices SET status = 'sent' WHERE id = ?").run(cInv);
check('sent to the agency', con(ent).filter((i) => i.invoice_id).map((i) => i.stage), ['wait', 'wait']);

// ── W-2 jobs: tracked and counted, never invoiced ──
check('existing agencies are not W-2', db.prepare('SELECT COALESCE(SUM(is_w2), 0) AS n FROM contracted_entities').get().n, 0);
const w2 = insert('contracted_entities', { name: 'County Schools', requires_notes: 1, is_w2: 1, no_show_fee: 25, cancellation_fee: 25 });
const w2Plain = insert('contracted_entities', { name: 'Payroll Clinic', requires_notes: 0, is_w2: 1 });
const w1 = appt(null, '2026-12-01', { entity_id: w2, entity_rate: 60, patient_name: 'Ned' });
const w3 = appt(null, '2026-12-02', { entity_id: w2, entity_rate: 60, patient_name: 'Oma' });
appt(null, '2026-12-03', { entity_id: w2, entity_rate: 60, patient_name: 'Pia' });
appt(null, '2026-12-03', { entity_id: w2, entity_rate: 60, patient_name: 'Quin', status: 'no-show' });
appt(null, '2026-12-04', { entity_id: w2, entity_rate: 60, patient_name: 'Rae', status: 'cancelled' });
appt(null, '2026-12-04', { entity_id: w2Plain, entity_rate: 45, patient_name: 'Sol' });
const nedNote = insert('notes', { entity_id: w2, patient_name: 'Ned', date_of_service: '2026-12-01', cpt_code: '92507', signed_at: '2026-12-01' });
const omaNote = insert('notes', { entity_id: w2, patient_name: 'Oma', date_of_service: '2026-12-02', cpt_code: '92507' });
db.prepare('UPDATE appointments SET note_id = ? WHERE id = ?').run(nedNote, w1);
db.prepare('UPDATE appointments SET note_id = ? WHERE id = ?').run(omaNote, w3);
check('W-2 visits keep their paperwork steps, and a signed one counts as paid', con(w2).map((i) => `${i.who} ${i.stage} ${i.amount} x${i.sessions}`).sort(),
  ['Ned paid 60 x1', 'Oma sign 60 x1', 'Pia note 60 x1']);
check('a W-2 visit is never waiting for an invoice', view().items.filter((i) => i.w2 && ['bill', 'send', 'wait', 'ask', 'link', 'cash'].includes(i.stage)).length, 0);
check('no fees for missed visits at a W-2 job', con(w2).filter((i) => /fee/i.test(i.label || '')).length, 0);
check('W-2 visits say so', con(w2).map((i) => i.label).sort(), ['W-2', 'W-2', 'W-2, expected pay']);
check('a W-2 job that takes no notes counts straight away', con(w2Plain).map((i) => `${i.stage} ${i.amount} ${i.paidOn}`), ['paid 45 2026-12-04']);
check('the list of agencies says which are W-2', view().entities.filter((e) => e.is_w2).map((e) => e.name).sort(), ['County Schools', 'Payroll Clinic']);
check('W-2 pay by agency for the year', w2PayByEntity(db, '2026-01-01', '2026-12-31', TODAY).map((r) => `${r.entity_name} ${r.total} ${r.count}`), ['County Schools 180 3', 'Payroll Clinic 45 1']);
check('W-2 pay outside the dates is left out', w2PayByEntity(db, '2026-12-02', '2026-12-03', TODAY).map((r) => `${r.entity_name} ${r.total}`), ['County Schools 120']);
// An agency switched to W-2: invoices already made stay, visits not yet invoiced stop asking.
db.prepare('UPDATE contracted_entities SET is_w2 = 1 WHERE id = ?').run(ent);
check('switching to W-2 keeps the invoice already sent', con(ent).filter((i) => i.invoice_id).map((i) => `${i.stage} ${i.amount} ${!!i.w2}`), ['wait 80 false', 'wait 25 false']);
check('and the visit not yet invoiced stops asking for one', con(ent).filter((i) => !i.invoice_id).map((i) => `${i.who} ${i.stage} ${i.amount}`), ['Max paid 85']);
db.prepare('UPDATE contracted_entities SET is_w2 = 0 WHERE id = ?').run(ent);
check('switching back asks for the invoice again', con(ent).filter((i) => !i.invoice_id).map((i) => `${i.who} ${i.stage} ${i.amount}`), ['Max bill 85']);

// ── Small rules ──
check('monthly due date', contractInvoiceDue({ billing_cycle: 'monthly', billing_day: 1 }, '2026-12-16'), '2027-01-01');
check('monthly due on the 31st fits short months', contractInvoiceDue({ billing_cycle: 'monthly', billing_day: 31 }, '2027-01-10'), '2027-02-28');
check('weekly due date is the next billing weekday', contractInvoiceDue({ billing_cycle: 'weekly', billing_day: 5 }, '2026-12-16'), '2026-12-18');
check('custom cycles have no due date', contractInvoiceDue({ billing_cycle: 'custom' }, '2026-12-16'), null);
check('cents split exactly', [splitCents(100, [1, 1, 1]), splitCents(10, [0, 0])], [[33.33, 33.34, 33.33], [5, 5]]);
check('codes are read however they are typed', parseDenialCodes('co16, N286 / pr-1').map((t) => t.label), ['CO-16', 'N286', 'PR-1']);
check('the more exact code does the explaining', explainDenial('CO-16 N286').main.label, 'N286');
check('patient-owes codes are spotted', [explainDenial('PR-1').patientOwes, explainDenial('CO-97').patientOwes], [true, false]);

// ── Nothing twice ──
const all = view().items;
check('every row has its own key', new Set(all.map((i) => i.key)).size, all.length);
check('deleted patients are left out', (() => { db.prepare("UPDATE clients SET deleted_at = '2026-12-19' WHERE id = ?").run(cal); return of(cal).length; })(), 0);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
