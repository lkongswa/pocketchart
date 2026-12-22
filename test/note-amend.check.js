/**
 * Checks amending signed notes (src/main/noteAmend.ts): visit notes, progress reports and
 * discharge summaries. Above all, that signing an amendment of a report does not repeat what
 * first signing it did (discharging the client, resetting visit counts) and only moves a goal on
 * the chart when that goal is still as the report left it.
 * Runs the app's real migrations on an empty in-memory database. Made-up people only.
 *
 * Run from the repo root:   node test/note-amend.check.js     (needs Node 22.5 or newer)
 *
 * No test runner needed. better-sqlite3 is built for Electron, so Node's own SQLite stands in
 * for it here. Exits 1 if any check fails.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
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
// An old compiled src/shared/types.js sits beside types.ts and would be loaded instead: use the .ts.
const sharedTypes = path.join(__dirname, '..', 'src', 'shared', 'types.ts');
Module._load = function (request, ...rest) {
  if (/[\\/]shared[\\/]types$/.test(request)) request = sharedTypes;
  return stubs[request] || load.call(this, request, ...rest);
};
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  });
  module._compile(out.outputText, filename);
};

const src = path.join(__dirname, '..', 'src');
const database = require(path.join(src, 'main', 'database.ts'));
const { amendSignedNote, listNoteAmendments, reportGoalRows } = require(path.join(src, 'main', 'noteAmend.ts'));
const { buildNotePdf } = require(path.join(src, 'main', 'notePdfGenerator.ts'));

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
/** The app's fingerprint of a signed note (main.ts computeContentHash). */
const hashOf = (content) => crypto.createHash('sha256').update(JSON.stringify(content, Object.keys(content).sort())).digest('hex');
const noteHash = (n) => hashOf({ subjective: n.subjective, objective: n.objective, assessment: n.assessment, plan: n.plan });

database.initDatabase();
const db = database.getDatabase();
const insert = (table, row) => {
  const keys = Object.keys(row);
  return Number(db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k])).lastInsertRowid);
};
const get = (sql, ...a) => db.prepare(sql).get(...a);
const all = (sql, ...a) => db.prepare(sql).all(...a);
const goal = (client_id, text, more = {}) => insert('goals', { client_id, goal_text: text, goal_type: 'STG', status: 'active', measurement_type: 'percentage', ...more });
const goalRow = (id) => get('SELECT status, met_date FROM goals WHERE id = ?', id);
const amend = (id, data, reason = 'Corrected a mistake') => amendSignedNote(db, id, data, reason, hashOf);
const sig = { signed_at: '2026-12-21T15:00:00.000Z', signature_typed: 'Test Clinician, CCC-SLP' };

/** A note as the note form sends it to notes:amend: the stored note, with some values changed. */
const formOf = (noteId, more = {}) => {
  const n = get('SELECT * FROM notes WHERE id = ?', noteId);
  const goals = reportGoalRows(db, noteId).map((g) => ({
    goal_id: g.goal_id, status_at_report: g.status_at_report, performance_data: g.performance_data,
    clinical_notes: g.clinical_notes, current_value: g.current_value, current_numeric: g.current_numeric,
  }));
  return { ...n, ...sig, report_goals: goals, ...more };
};
const withGoal = (form, goalId, change) => ({
  ...form, report_goals: form.report_goals.map((g) => (g.goal_id === goalId ? { ...g, ...change } : g)),
});

// ════════════════════════════════════════════════════════════════════
// Progress report
// ════════════════════════════════════════════════════════════════════
const ann = insert('clients', { first_name: 'Ann', last_name: 'Example', discipline: 'ST', status: 'active' });
insert('compliance_tracking', { client_id: ann, tracking_enabled: 1, progress_visit_threshold: 10, visits_since_last_progress: 2,
  last_progress_date: '2026-12-10', next_progress_due: '2027-01-09' });
const gMet = goal(ann, 'Pt will name 10 common objects with 80% accuracy.');
const gLevel = goal(ann, 'Pt will follow 2-step directions with 90% accuracy.');
const gEdited = goal(ann, 'Pt will produce /s/ in initial position with 80% accuracy.');
const prData = { clinical_summary: 'Steady gains in naming.', continued_treatment_justification: 'Word finding still limits conversation.',
  frequency_per_week: 2, duration_weeks: 8, plan_of_care_update: '', report_period_start: '2026-11-01', report_period_end: '2026-12-10', visits_in_period: 8 };
const pr = insert('notes', { client_id: ann, date_of_service: '2026-12-10', note_type: 'progress_report', cpt_code: '92507',
  cpt_codes: '[{"code":"92507","units":1}]', units: 1, charge_amount: 100, time_in: '09:00', time_out: '09:45',
  subjective: 'Pt reports more confidence.', objective: 'Named 8/10 objects.', assessment: 'Progressing toward goals.', plan: 'Continue plan.',
  progress_report_data: JSON.stringify(prData), signed_at: '2026-12-10T18:00:00.000Z', signature_typed: 'Test Clinician, CCC-SLP' });
db.prepare('UPDATE notes SET content_hash = ? WHERE id = ?').run(noteHash(get('SELECT * FROM notes WHERE id = ?', pr)), pr);
// What first signing did: the report's goal rows, goal statuses and trend entries.
for (const [goal_id, status, value] of [[gMet, 'met', '80%'], [gLevel, 'progressing', '60%'], [gEdited, 'discontinued', '']]) {
  insert('progress_report_goals', { note_id: pr, goal_id, status_at_report: status, goal_text_snapshot: goalRow(goal_id) && get('SELECT goal_text FROM goals WHERE id = ?', goal_id).goal_text,
    measurement_type: 'percentage', current_value: value, current_numeric: parseInt(value, 10) || 0, performance_data: '', clinical_notes: '' });
  if (value) insert('goal_progress_history', { goal_id, client_id: ann, recorded_date: '2026-12-10', measurement_type: 'percentage', value, numeric_value: parseInt(value, 10), source_type: 'progress_report', source_document_id: pr });
}
db.prepare("UPDATE goals SET status = 'met', met_date = '2026-12-10', source_document_id = ? WHERE id = ?").run(pr, gMet);
db.prepare("UPDATE goals SET status = 'discontinued', source_document_id = ? WHERE id = ?").run(pr, gEdited);
// Since then, the clinician changed this goal on the chart by hand.
db.prepare("UPDATE goals SET status = 'modified' WHERE id = ?").run(gEdited);
const trackingBefore = get('SELECT visits_since_last_progress, last_progress_date, next_progress_due, tracking_enabled FROM compliance_tracking WHERE client_id = ?', ann);

let form = formOf(pr, {
  date_of_service: '2026-12-11',
  progress_report_data: JSON.stringify({ ...prData, clinical_summary: 'Steady gains in naming and following directions.',
    report_period_start: '2026-12-10', visits_in_period: 0 }), // what a fresh form would work out now: must not stick
});
form = withGoal(form, gMet, { status_at_report: 'progressing' });
form = withGoal(form, gLevel, { current_value: '70%', current_numeric: 70 });
form = withGoal(form, gEdited, { status_at_report: 'progressing' });
const done = amend(pr, form, 'Goal 1 was marked met by mistake.');

check('the changes are listed in plain words', done.changes, [
  'Date of service: Dec 10, 2026 to Dec 11, 2026',
  'Clinical summary: text changed',
  'Goal "Pt will name 10 common objects with 80% accuracy.": status: Met to Progressing',
  'Goal "Pt will follow 2-step directions with 90% accuracy.": current level: 60% to 70%',
  'Goal "Pt will produce /s/ in initial position with 80% accuracy.": status: Discontinued to Progressing',
]);
check('a goal still as the report left it follows: met goes back to active', goalRow(gMet), { status: 'active', met_date: null });
check('a goal changed by hand since is left alone', goalRow(gEdited), { status: 'modified', met_date: null });
check('and the amendment says which goals moved and which were left', [done.goalsFollowed.map((g) => [g.goal_id, g.from, g.to]), done.goalsLeftAlone.map((g) => [g.goal_id, g.why])],
  [[[gMet, 'met', 'active']], [[gEdited, 'changed_since']]]);
check('visit counts and due dates are not reset again',
  get('SELECT visits_since_last_progress, last_progress_date, next_progress_due, tracking_enabled FROM compliance_tracking WHERE client_id = ?', ann), trackingBefore);
const prNow = get('SELECT * FROM notes WHERE id = ?', pr);
const prDataNow = JSON.parse(prNow.progress_report_data);
check('the report period and its visit count stay as first signed; the end follows the date',
  [prDataNow.report_period_start, prDataNow.report_period_end, prDataNow.visits_in_period], ['2026-11-01', '2026-12-11', 8]);
check('the amended summary is saved', prDataNow.clinical_summary, 'Steady gains in naming and following directions.');
check('the report keeps its goals, with the amended results',
  reportGoalRows(db, pr).map((g) => [g.goal_id, g.status_at_report, g.current_value]),
  [[gMet, 'progressing', '80%'], [gLevel, 'progressing', '70%'], [gEdited, 'progressing', '']]);
check('the old goal rows are kept, marked deleted', all('SELECT COUNT(*) AS n FROM progress_report_goals WHERE note_id = ? AND deleted_at IS NOT NULL', pr)[0].n, 3);
check('the trend follows the amended level and date',
  all("SELECT goal_id, value, recorded_date FROM goal_progress_history WHERE source_document_id = ? AND source_type = 'progress_report' AND deleted_at IS NULL ORDER BY goal_id", pr),
  [{ goal_id: gMet, value: '80%', recorded_date: '2026-12-11' }, { goal_id: gLevel, value: '70%', recorded_date: '2026-12-11' }]);
check('the new signature and fingerprint are saved, and the fingerprint checks out',
  [prNow.signed_at, prNow.signature_typed, prNow.content_hash === noteHash(prNow)], [sig.signed_at, sig.signature_typed, true]);
const kept = JSON.parse(get('SELECT original_text FROM note_amendments WHERE note_id = ?', pr).original_text);
check('the version signed before is kept, with its goal rows as they were',
  [kept.signed_at, kept.date_of_service, kept.report_goals.map((g) => g.status_at_report)], ['2026-12-10T18:00:00.000Z', '2026-12-10', ['met', 'progressing', 'discontinued']]);
check('the amendment list names the reason and the earlier signature',
  listNoteAmendments(db, pr).map((a) => [a.reason, a.previous_signed_at, a.changes.length]), [['Goal 1 was marked met by mistake.', '2026-12-10T18:00:00.000Z', 5]]);

// A later progress report covers the goal: amending the earlier one does not move it.
const pr2 = insert('notes', { client_id: ann, date_of_service: '2027-01-08', note_type: 'progress_report', progress_report_data: '{}',
  subjective: 's', objective: 'o', assessment: 'a', plan: 'p', signed_at: '2027-01-08T18:00:00.000Z', signature_typed: 'T' });
insert('progress_report_goals', { note_id: pr2, goal_id: gMet, status_at_report: 'progressing', goal_text_snapshot: 'x' });
const again = amend(pr, withGoal(formOf(pr), gMet, { status_at_report: 'met' }), 'It was met after all.');
check('a goal a later report covers is left alone', [goalRow(gMet).status, again.goalsLeftAlone.map((g) => g.why)], ['active', ['later_report']]);
check('two amendments, two kept versions', listNoteAmendments(db, pr).length, 2);

// The PDF shows the report's own parts, and the earlier version prints with its goal rows.
const pdfText = (built) => Buffer.from(built.base64Pdf, 'base64').toString('latin1');
const pdfNow = pdfText(buildNotePdf({ note: get('SELECT * FROM notes WHERE id = ?', pr), patient: { first_name: 'Ann', last_name: 'Example' },
  practice: null, reportGoals: reportGoalRows(db, pr), amendments: listNoteAmendments(db, pr) }));
check('the progress report PDF has its goals, summary and the amendments',
  ['Goal Progress', 'Clinical Summary', 'Justification for Continued Treatment', '[Met] Pt will name', 'AMENDMENT 1 OF 2', 'Goal 1 was marked met by mistake.'].map((t) => pdfNow.includes(t)),
  [true, true, true, true, true, true]);
const pdfThen = pdfText(buildNotePdf({ note: { ...get('SELECT * FROM notes WHERE id = ?', pr), ...kept }, patient: null, practice: null,
  reportGoals: kept.report_goals, versionNote: 'EARLIER VERSION.' }));
check('the earlier version PDF shows the goal results it had', ['[Discontinued] Pt will produce', 'EARLIER VERSION.'].map((t) => pdfThen.includes(t)), [true, true]);

// ════════════════════════════════════════════════════════════════════
// Discharge summary
// ════════════════════════════════════════════════════════════════════
const bo = insert('clients', { first_name: 'Bo', last_name: 'Example', discipline: 'PT', status: 'discharged' });
insert('compliance_tracking', { client_id: bo, tracking_enabled: 0, visits_since_last_progress: 4 });
const gWalk = goal(bo, 'Pt will walk 150 ft without device.', { status: 'met', met_date: '2026-12-05' });
const gStairs = goal(bo, 'Pt will climb 12 stairs with one rail.', { status: 'discontinued' });
const staged = insert('staged_goals', { client_id: bo, goal_text: 'Pt will carry groceries 50 ft.', status: 'staged' });
const dcData = { discharge_reason: 'goals_met', discharge_reason_detail: '', start_of_care: '2026-09-01', discharge_date: '2026-12-05', total_visits: 24,
  frequency_per_week: 2, duration_weeks: 12, frequency_notes: '', primary_dx: 'R26.89', discipline: 'PT', prior_level_of_function: 'Walked with cane.',
  current_level_of_function: 'Walks household distances.', recommendations: ['home_program'], referral_to: '', return_to_therapy_if: '',
  equipment_details: '', additional_recommendations: '', is_standalone: true };
const dc = insert('notes', { client_id: bo, date_of_service: '2026-12-05', note_type: 'discharge', cpt_code: '', cpt_codes: '[]', units: 0, charge_amount: 0,
  subjective: '', objective: '', assessment: '', plan: '', discharge_data: JSON.stringify(dcData), signed_at: '2026-12-05T18:00:00.000Z', signature_typed: 'Test Clinician, PT' });
insert('progress_report_goals', { note_id: dc, goal_id: gWalk, status_at_report: 'met', goal_text_snapshot: 'Pt will walk 150 ft without device.', current_value: '150 ft' });
insert('progress_report_goals', { note_id: dc, goal_id: gStairs, status_at_report: 'not_met', goal_text_snapshot: 'Pt will climb 12 stairs with one rail.' });
// Since the discharge, the client came back: re-admitted by hand.
db.prepare("UPDATE clients SET status = 'active' WHERE id = ?").run(bo);

throws('a discharge summary still needs a final status for every goal',
  () => amend(dc, withGoal(formOf(dc), gStairs, { status_at_report: 'progressing' })), 'final status');
let dcForm = formOf(dc, {
  discharge_data: JSON.stringify({ ...dcData, current_level_of_function: 'Walks community distances.', is_standalone: false }),
  cpt_code: '97110', cpt_codes: '[{"code":"97110","units":2}]', charge_amount: 90, // a discharge with no visit bills nothing
});
dcForm = withGoal(dcForm, gStairs, { status_at_report: 'met' });
const dcDone = amend(dc, dcForm, 'Stairs goal was met at the last visit.');
check('discharge: changes listed', dcDone.changes, [
  'Current level of function: text changed',
  'Goal "Pt will climb 12 stairs with one rail.": status: Not met to Met',
]);
check('discharge: the goal follows (discontinued to met, dated the discharge)', goalRow(gStairs), { status: 'met', met_date: '2026-12-05' });
check('discharge: the client is not discharged again', get('SELECT status FROM clients WHERE id = ?', bo).status, 'active');
check('discharge: visit tracking and staged goals are left as they are',
  [get('SELECT tracking_enabled, visits_since_last_progress FROM compliance_tracking WHERE client_id = ?', bo), get('SELECT status FROM staged_goals WHERE id = ?', staged).status],
  [{ tracking_enabled: 0, visits_since_last_progress: 4 }, 'staged']);
const dcNow = get('SELECT * FROM notes WHERE id = ?', dc);
check('discharge with no visit: still marked so, and still bills nothing',
  [JSON.parse(dcNow.discharge_data).is_standalone, dcNow.cpt_codes, dcNow.charge_amount], [true, '[]', 0]);
check('discharge: the fingerprint checks out', dcNow.content_hash === noteHash(dcNow), true);
const pdfDc = pdfText(buildNotePdf({ note: dcNow, patient: null, practice: null, reportGoals: reportGoalRows(db, dc), amendments: listNoteAmendments(db, dc) }));
check('the discharge PDF has its details, final goal status and the amendment',
  ['Discharge Details', 'Final Goal Status', '[Met] Pt will climb', 'Current Level of Function', 'AMENDMENT'].map((t) => pdfDc.includes(t)), [true, true, true, true, true]);

const agency = insert('contracted_entities', { name: 'Example Agency' });
const contractPatient = insert('contractor_patients', { name: 'Cy Example', entity_id: agency });
const contractDc = insert('notes', { contractor_patient_id: contractPatient, date_of_service: '2026-12-01', note_type: 'discharge', discharge_data: '{}', signed_at: '2026-12-01T10:00:00Z', signature_typed: 'T' });
throws('a contract discharge summary is not amended here', () => amend(contractDc, { ...sig, date_of_service: '2026-12-01' }), 'its own page');

// ════════════════════════════════════════════════════════════════════
// Visit notes still amend as before
// ════════════════════════════════════════════════════════════════════
const gSession = goal(ann, 'Pt will answer yes/no questions with 90% accuracy.');
const soap = insert('notes', { client_id: ann, date_of_service: '2026-12-15', note_type: 'soap', cpt_code: '92507', cpt_codes: '[{"code":"92507","units":1}]',
  subjective: 'S text', objective: 'O text', assessment: 'A text', plan: 'P text', goals_addressed: JSON.stringify([gSession]),
  goal_progress: JSON.stringify({ [gSession]: { value: '70%' } }), signed_at: '2026-12-15T18:00:00Z', signature_typed: 'T' });
insert('goal_progress_history', { goal_id: gSession, client_id: ann, recorded_date: '2026-12-15', measurement_type: 'percentage', value: '70%', numeric_value: 70, source_type: 'session', source_document_id: soap });
const visitsBefore = get('SELECT visits_since_last_progress FROM compliance_tracking WHERE client_id = ?', ann);
const soapDone = amend(soap, { ...get('SELECT * FROM notes WHERE id = ?', soap), ...sig, assessment: 'A text, corrected', goals_addressed: '[]', goal_progress: '{}' });
check('visit note: changes listed', soapDone.changes, ['Assessment: text changed', 'Goals worked on: removed "Pt will answer yes/no questions with 90% accuracy."']);
check('visit note: a result no longer reported leaves the trend',
  get("SELECT deleted_at IS NOT NULL AS gone FROM goal_progress_history WHERE source_document_id = ? AND source_type = 'session'", soap).gone, 1);
check('visit note: the visit is not counted again', get('SELECT visits_since_last_progress FROM compliance_tracking WHERE client_id = ?', ann), visitsBefore);
check('visit note: the kept version has no report goals', 'report_goals' in JSON.parse(get('SELECT original_text FROM note_amendments WHERE note_id = ?', soap).original_text), false);
throws('nothing changed: nothing to amend', () => amend(soap, { ...get('SELECT * FROM notes WHERE id = ?', soap), ...sig }), 'Nothing was changed');
throws('a reason is required', () => amend(soap, { ...get('SELECT * FROM notes WHERE id = ?', soap), ...sig, plan: 'x' }, '  '), 'reason is required');
const draft = insert('notes', { client_id: ann, date_of_service: '2026-12-16', subjective: 'x' });
throws('a draft is edited, not amended', () => amend(draft, { ...sig, date_of_service: '2026-12-16' }), 'not signed yet');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
