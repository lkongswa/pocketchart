/** Checks for the calendar-import rules (src/main/calendarFeed/calendarSync.ts) on a throwaway
 *  in-memory database. All people and events are made up.
 *  better-sqlite3 is built for Electron, so run it with Electron's Node:
 *    PowerShell:  $env:ELECTRON_RUN_AS_NODE=1; npx electron test/calendar-sync.check.js
 *    bash:        ELECTRON_RUN_AS_NODE=1 npx electron test/calendar-sync.check.js */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const Database = require('better-sqlite3');
const { applyInstances, reviewRows, calendarOwner } = require(path.join(__dirname, '..', 'src', 'main', 'calendarFeed', 'calendarSync.ts'));
const { readIcs } = require(path.join(__dirname, '..', 'src', 'main', 'calendarFeed', 'icsParse.ts'));

let failed = 0;
let passed = 0;
function check(name, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) passed++;
  else { failed++; console.log(`FAIL ${name}\n   wanted ${w}\n   got    ${g}`); }
}

// Minimal tables with the columns the import touches; external_* copied from ensureCalendarImportTables (upgrade 92).
const migration = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'database.ts'), 'utf8');
const m92 = migration.slice(migration.indexOf('function ensureCalendarImportTables'));
const creates = [...m92.matchAll(/db\.exec\(`\s*(CREATE TABLE IF NOT EXISTS external_[\s\S]*?)`\);/g)].map((m) => m[1]);
function freshDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE clients (id INTEGER PRIMARY KEY, first_name TEXT, last_name TEXT, email TEXT, status TEXT DEFAULT 'active', deleted_at TEXT);
    CREATE TABLE appointments (id INTEGER PRIMARY KEY AUTOINCREMENT, client_id INTEGER, scheduled_date TEXT, scheduled_time TEXT,
      duration_minutes INTEGER DEFAULT 60, status TEXT DEFAULT 'scheduled', note_id INTEGER, evaluation_id INTEGER, visit_type TEXT,
      session_type TEXT, meeting_link TEXT, location_note TEXT, cancelled_at TEXT, cancellation_reason TEXT, deleted_at TEXT);
    CREATE TABLE calendar_blocks (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, scheduled_date TEXT, scheduled_time TEXT,
      duration_minutes INTEGER, source_todo_id INTEGER, completed INTEGER DEFAULT 0, meeting_link TEXT);
  `);
  for (const c of creates) db.exec(c);
  db.prepare("INSERT INTO external_calendars (id, kind) VALUES (1, 'ical_url')").run();
  db.prepare("INSERT INTO clients (id, first_name, last_name, email) VALUES (1, 'Pat', 'Example', 'pat@mail.example'), (2, 'Sam', 'Sample', 'sam@mail.example'), (3, 'Twin', 'One', 'shared@mail.example'), (4, 'Twin', 'Two', 'shared@mail.example')").run();
  return db;
}

// Times are fixed in the future relative to NOW.
const NOW = Date.parse('2027-01-04T12:00:00Z');
const OPTS = { windowStartMs: NOW - 14 * 86400000, windowEndMs: NOW + 180 * 86400000, complete: true, nowMs: NOW, ownerEmail: 'pt@clinic.example' };
let hashN = 0;
function inst(o) {
  const startMs = Date.parse(`${o.date}T${o.time}:00Z`);
  return {
    uid: o.uid, instanceKey: o.key || '', startMs, endMs: startMs + (o.dur || 60) * 60000, allDay: false,
    startDate: o.date, startTime: o.time, durationMinutes: o.dur || 60, title: o.title || 'Booking', location: '',
    meetingLink: o.link || null, guests: o.guests || [], organizerEmail: o.organizer ?? 'pt@clinic.example', cancelled: !!o.cancelled,
    contentHash: o.hash || `h${JSON.stringify([o.date, o.time, o.dur, o.title, o.link, o.guests, o.cancelled])}`,
  };
}
const appts = (db) => db.prepare('SELECT id, client_id, scheduled_date, scheduled_time, duration_minutes, status, meeting_link, deleted_at IS NOT NULL AS deleted FROM appointments ORDER BY id').all();
const ext = (db, uid) => db.prepare('SELECT state, appointment_id, block_id, overlap FROM external_events WHERE uid = ?').get(uid);

// 1. Guest email matches one client → a visit by itself, with the Meet link.
{
  const db = freshDb();
  const s = applyInstances(db, 1, [inst({ uid: 'a', date: '2027-01-12', time: '16:00', link: 'https://meet.google.com/abc-defg-hij', guests: [{ email: 'pat@mail.example', name: 'Pat' }] })], OPTS);
  check('auto visit summary', [s.added, s.autoVisits, s.newPending], [1, 1, 0]);
  check('auto visit row', appts(db), [{ id: 1, client_id: 1, scheduled_date: '2027-01-12', scheduled_time: '16:00', duration_minutes: 60, status: 'scheduled', meeting_link: 'https://meet.google.com/abc-defg-hij', deleted: 0 }]);
  // Same feed again: nothing new.
  const again = applyInstances(db, 1, [inst({ uid: 'a', date: '2027-01-12', time: '16:00', link: 'https://meet.google.com/abc-defg-hij', guests: [{ email: 'pat@mail.example', name: 'Pat' }] })], OPTS);
  check('second read adds nothing', [again.added, again.updated, appts(db).length], [0, 0, 1]);

  // 2. Moved in Google → the visit moves. A length the user changed in PocketChart stays.
  db.prepare('UPDATE appointments SET duration_minutes = 50 WHERE id = 1').run();
  const moved = applyInstances(db, 1, [inst({ uid: 'a', date: '2027-01-13', time: '09:30', link: 'https://meet.google.com/abc-defg-hij', guests: [{ email: 'pat@mail.example', name: 'Pat' }] })], OPTS);
  check('moved', [moved.updated, appts(db)[0].scheduled_date, appts(db)[0].scheduled_time, appts(db)[0].duration_minutes], [1, '2027-01-13', '09:30', 50]);

  // 3. Cancelled in Google → visit cancelled.
  const cx = applyInstances(db, 1, [inst({ uid: 'a', date: '2027-01-13', time: '09:30', cancelled: true, link: 'https://meet.google.com/abc-defg-hij', guests: [{ email: 'pat@mail.example', name: 'Pat' }] })], OPTS);
  check('cancelled', [cx.cancelled, appts(db)[0].status], [1, 'cancelled']);
}

// 4. No match → waits; an unlinked visit at exactly that time is offered as "it's that visit".
{
  const db = freshDb();
  db.prepare("INSERT INTO appointments (client_id, scheduled_date, scheduled_time, duration_minutes) VALUES (2, '2027-01-12', '10:00', 60)").run();
  const s = applyInstances(db, 1, [inst({ uid: 'p', date: '2027-01-12', time: '10:00', title: 'cc bb' })], OPTS);
  check('pending', [s.newPending, ext(db, 'p').state], [1, 'pending']);
  check('same-time suggestion', db.prepare("SELECT suggested_appointment_id FROM external_events WHERE uid='p'").pluck().get(), 1);
  check('overlap flagged', [ext(db, 'p').overlap, s.newOverlaps], [1, 1]);
  const rows = reviewRows(db, NOW);
  check('review list has it', rows.map((r) => [r.state, r.title, r.overlaps]), [['pending', 'cc bb', 1]]);
  check('no visit made', appts(db).length, 1);
}

// 5. Existing visit for the same client 15 minutes off → linked, not duplicated.
{
  const db = freshDb();
  db.prepare("INSERT INTO appointments (client_id, scheduled_date, scheduled_time, duration_minutes) VALUES (1, '2027-01-12', '15:45', 60)").run();
  const s = applyInstances(db, 1, [inst({ uid: 'd', date: '2027-01-12', time: '16:00', link: 'https://meet.google.com/qqq-rrrr-sss', guests: [{ email: 'PAT@mail.example', name: '' }] })], OPTS);
  check('linked existing', [s.linkedExisting, s.autoVisits, appts(db).length, ext(db, 'd').appointment_id], [1, 0, 1, 1]);
  check('link copied onto it', appts(db)[0].meeting_link, 'https://meet.google.com/qqq-rrrr-sss');
}

// 6. Two clients share an email → can't tell, so it waits.
{
  const db = freshDb();
  applyInstances(db, 1, [inst({ uid: 't', date: '2027-01-12', time: '11:00', guests: [{ email: 'shared@mail.example', name: '' }] })], OPTS);
  check('ambiguous email waits', ext(db, 't').state, 'pending');
}

// 7. Deleted from the calendar → visit cancelled; but a past one is left alone, and one with a note isn't touched.
{
  const db = freshDb();
  applyInstances(db, 1, [
    inst({ uid: 'f', date: '2027-01-20', time: '09:00', guests: [{ email: 'pat@mail.example', name: '' }] }),
    inst({ uid: 'g', date: '2027-01-21', time: '09:00', guests: [{ email: 'sam@mail.example', name: '' }] }),
    inst({ uid: 'old', date: '2027-01-02', time: '09:00', guests: [{ email: 'sam@mail.example', name: '' }] }),
  ], OPTS);
  db.prepare('UPDATE appointments SET note_id = 99, status = \'completed\' WHERE client_id = 2 AND scheduled_date = \'2027-01-21\'').run();
  const s = applyInstances(db, 1, [], OPTS);
  check('deleted in calendar', appts(db).map((a) => [a.scheduled_date, a.status]), [['2027-01-20', 'cancelled'], ['2027-01-21', 'completed'], ['2027-01-02', 'scheduled']]);
  check('one cancelled', s.cancelled, 1);
}

// 8. A one-off file import never treats missing events as deleted.
{
  const db = freshDb();
  applyInstances(db, 1, [inst({ uid: 'h', date: '2027-01-20', time: '09:00', guests: [{ email: 'pat@mail.example', name: '' }] })], OPTS);
  applyInstances(db, 1, [], { ...OPTS, complete: false });
  check('file import keeps others', appts(db)[0].status, 'scheduled');
}

// 9. Deleting the visit in PocketChart = stop importing it, even after a change in Google.
{
  const db = freshDb();
  applyInstances(db, 1, [inst({ uid: 'k', date: '2027-01-20', time: '09:00', guests: [{ email: 'pat@mail.example', name: '' }] })], OPTS);
  db.prepare("UPDATE appointments SET deleted_at = '2027-01-04' WHERE id = 1").run();
  applyInstances(db, 1, [inst({ uid: 'k', date: '2027-01-20', time: '10:00', guests: [{ email: 'pat@mail.example', name: '' }] })], OPTS);
  check('not recreated', [appts(db).length, ext(db, 'k').state], [1, 'ignored']);
}

// 10. Cancelled before it was placed → leaves the list; un-cancelled → back.
{
  const db = freshDb();
  applyInstances(db, 1, [inst({ uid: 'm', date: '2027-01-20', time: '09:00' })], OPTS);
  applyInstances(db, 1, [inst({ uid: 'm', date: '2027-01-20', time: '09:00', cancelled: true })], OPTS);
  check('pending cancelled', ext(db, 'm').state, 'removed');
  const moved = applyInstances(db, 1, [inst({ uid: 'm2', date: '2027-01-21', time: '09:00' })], OPTS);
  const movedAgain = applyInstances(db, 1, [inst({ uid: 'm2', date: '2027-01-21', time: '10:00' })], OPTS);
  check('a waiting card that moved counts as changed', [moved.newPending, movedAgain.updated, ext(db, 'm2').state], [1, 1, 'pending']);
  applyInstances(db, 1, [inst({ uid: 'm', date: '2027-01-20', time: '09:00' })], OPTS);
  check('un-cancelled', ext(db, 'm').state, 'pending');
}

// 11. A pending event placed as a non-client event follows a later move; a client's email added later auto-places a waiting one.
{
  const db = freshDb();
  applyInstances(db, 1, [inst({ uid: 'n', date: '2027-01-20', time: '12:00', title: 'Lunch' }), inst({ uid: 'q', date: '2027-01-22', time: '08:00', guests: [{ email: 'new@mail.example', name: 'New Person' }] })], OPTS);
  const r = db.prepare("INSERT INTO calendar_blocks (title, scheduled_date, scheduled_time, duration_minutes) VALUES ('Lunch', '2027-01-20', '12:00', 60)").run();
  db.prepare("UPDATE external_events SET state = 'event', block_id = ? WHERE uid = 'n'").run(r.lastInsertRowid);
  db.prepare("INSERT INTO clients (id, first_name, last_name, email) VALUES (5, 'New', 'Person', 'new@mail.example')").run();
  applyInstances(db, 1, [inst({ uid: 'n', date: '2027-01-20', time: '12:30', title: 'Lunch' }), inst({ uid: 'q', date: '2027-01-22', time: '08:00', guests: [{ email: 'new@mail.example', name: 'New Person' }], title: 'Booking (rescheduled note)' })], OPTS);
  check('event follows', db.prepare('SELECT scheduled_time FROM calendar_blocks').pluck().get(), '12:30');
  check('waiting one placed once the client has that email', [ext(db, 'q').state, appts(db).map((a) => a.client_id)], ['visit', [5]]);
}

// 12. End to end with feed text: a weekly series with guests becomes visits, all-day events are skipped.
{
  const db = freshDb();
  const text = [
    'BEGIN:VCALENDAR', 'X-WR-TIMEZONE:UTC',
    'BEGIN:VEVENT', 'DTSTART:20270111T170000Z', 'DTEND:20270111T174500Z', 'RRULE:FREQ=WEEKLY;COUNT=3', 'UID:series@example',
    'ORGANIZER:mailto:pt@clinic.example', 'ATTENDEE;CN=Sam Sample:mailto:sam@mail.example', 'SUMMARY:Sam S',
    'DESCRIPTION:Join with Google Meet: https://meet.google.com/zzz-yyyy-xxx', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20270115', 'DTEND;VALUE=DATE:20270116', 'UID:holiday@example', 'SUMMARY:Closed', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const parsed = readIcs(text, { windowStartMs: OPTS.windowStartMs, windowEndMs: OPTS.windowEndMs, outputZone: 'UTC' });
  const s = applyInstances(db, 1, parsed.instances, OPTS);
  check('series → 3 visits, holiday skipped', [s.seen, s.autoVisits, appts(db).map((a) => `${a.scheduled_date} ${a.scheduled_time} ${a.duration_minutes}`)], [3, 3, ['2027-01-11 17:00 45', '2027-01-18 17:00 45', '2027-01-25 17:00 45']]);
  check('series keeps the Meet link', appts(db).every((a) => a.meeting_link === 'https://meet.google.com/zzz-yyyy-xxx'), true);
  check('video bookings are telehealth', db.prepare('SELECT DISTINCT visit_type FROM appointments').pluck().all(), ['T']);
}

// An invite from someone else that lists a client stays on the list; it never makes a visit or sets a link.
{
  const db = freshDb();
  const s = applyInstances(db, 1, [inst({ uid: 'x', date: '2027-01-20', time: '10:00', organizer: 'stranger@mail.example',
    link: 'https://evil.example/meet', guests: [{ email: 'pat@mail.example', name: 'Pat' }] })], OPTS);
  check('stranger invite waits for a look', [s.autoVisits, s.linkedExisting, s.newPending, ext(db, 'x').state, appts(db).length], [0, 0, 1, 'pending', 0]);
  db.prepare("INSERT INTO appointments (id, client_id, scheduled_date, scheduled_time, duration_minutes, status) VALUES (50, 1, '2027-01-21', '11:00', 60, 'scheduled')").run();
  applyInstances(db, 1, [inst({ uid: 'y', date: '2027-01-21', time: '11:00', organizer: 'stranger@mail.example', link: 'https://evil.example/2', guests: [{ email: 'pat@mail.example', name: 'Pat' }] })], OPTS);
  check('stranger invite does not link to or change a visit', [ext(db, 'y').state, appts(db).find((a) => a.id === 50).meeting_link], ['pending', null]);
}

// A link typed in PocketChart is kept when the calendar's link changes.
{
  const db = freshDb();
  applyInstances(db, 1, [inst({ uid: 'k', date: '2027-01-22', time: '09:00', link: 'https://meet.google.com/aaa-bbbb-ccc', guests: [{ email: 'pat@mail.example', name: 'Pat' }] })], OPTS);
  const id = ext(db, 'k').appointment_id;
  db.prepare('UPDATE appointments SET meeting_link = ? WHERE id = ?').run('https://zoom.us/j/123', id);
  applyInstances(db, 1, [inst({ uid: 'k', date: '2027-01-22', time: '09:30', link: 'https://meet.google.com/ddd-eeee-fff', guests: [{ email: 'pat@mail.example', name: 'Pat' }] })], OPTS);
  const a = appts(db).find((x) => x.id === id);
  check('own link kept, time still follows', [a.meeting_link, a.scheduled_time], ['https://zoom.us/j/123', '09:30']);
}

check('owner from Google calendar name', calendarOwner('PT@Clinic.example', []), 'pt@clinic.example');
check('owner from the Google address', calendarOwner('Work', 'https://calendar.google.com/calendar/ical/me%40clinic.example/private-abc123/basic.ics'), 'me@clinic.example');
check('owner unknown, never guessed from events', calendarOwner('Bookings', 'https://outlook.example/owa/calendar/abc/reachcalendar.ics'), null);
{
  const db = freshDb();
  const s = applyInstances(db, 1, [inst({ uid: 'u', date: '2027-01-23', time: '10:00', guests: [{ email: 'pat@mail.example', name: 'Pat' }] })], { ...OPTS, ownerEmail: null });
  check('unknown owner: organized events wait for a look', [s.autoVisits, ext(db, 'u').state], [0, 'pending']);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
