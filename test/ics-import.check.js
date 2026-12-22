/** Checks for the calendar-feed reader (src/main/calendarFeed/icsParse.ts). All data is made up.
 *  Run: node test/ics-import.check.js */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { readIcs, findMeetingLink } = require(path.join(__dirname, '..', 'src', 'main', 'calendarFeed', 'icsParse.ts'));

let failed = 0;
let passed = 0;
function check(name, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) passed++;
  else { failed++; console.log(`FAIL ${name}\n   wanted ${w}\n   got    ${g}`); }
}

const LA = 'America/Los_Angeles';
const win = (from, to) => ({ windowStartMs: Date.parse(from), windowEndMs: Date.parse(to), outputZone: LA });
const cal = (...events) => [
  'BEGIN:VCALENDAR', 'PRODID:-//Google Inc//Google Calendar 70.9054//EN', 'VERSION:2.0',
  'X-WR-CALNAME:Test Clinic', 'X-WR-TIMEZONE:America/Los_Angeles',
  'BEGIN:VTIMEZONE', 'TZID:America/Los_Angeles', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0800', 'DTSTART:19700308T020000', 'END:DAYLIGHT', 'END:VTIMEZONE',
  ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']),
  'END:VCALENDAR',
].join('\r\n');
const when = (r) => r.instances.map((i) => `${i.startDate} ${i.startTime} ${i.durationMinutes}`);

// 1. A Google-style booking: TZID, folded description with a Meet link, guests.
{
  const r = readIcs(cal([
    'DTSTART;TZID=America/Los_Angeles:20261222T160000',
    'DTEND;TZID=America/Los_Angeles:20261222T170000',
    'UID:abc123@google.com',
    'ORGANIZER;CN=pt@clinic.example:mailto:pt@clinic.example',
    'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=pt@clinic.example;X-NUM-GUESTS=0:mailto:pt@clinic.example',
    'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;CN="Pat Example";X-NUM-GUESTS=0:mailto:Pat.Example@mail.example',
    'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij',
    'DESCRIPTION:-::~:~::~:~:~::-\\nJoin with Google Meet: https://meet.google.com/abc',
    ' -defg-hij\\n\\nOr dial: (US) +1 555-010-0000 PIN: 123#\\nMore phone numbers: https://tel.meet/abc-defg-hij?pin=1',
    'SUMMARY:Pat E\\, follow-up',
    'STATUS:CONFIRMED',
  ]), win('2026-12-01T00:00:00Z', '2027-01-31T00:00:00Z'));
  check('calendar name', r.calendarName, 'Test Clinic');
  check('one instance', when(r), ['2026-12-22 16:00 60']);
  const i = r.instances[0];
  check('title unescaped', i.title, 'Pat E, follow-up');
  check('meet link', i.meetingLink, 'https://meet.google.com/abc-defg-hij');
  check('guests drop the organizer', i.guests, [{ email: 'pat.example@mail.example', name: 'Pat Example' }]);
  check('one-off key', i.instanceKey, '');
  const ny = readIcs(cal([
    'DTSTART;TZID=America/Los_Angeles:20261222T160000', 'DTEND;TZID=America/Los_Angeles:20261222T170000', 'UID:x1', 'SUMMARY:x',
  ]), { ...win('2026-12-01T00:00:00Z', '2027-01-31T00:00:00Z'), outputZone: 'America/New_York' });
  check('shown in the PC zone', when(ny), ['2026-12-22 19:00 60']);
}

// 2. UTC times, DURATION instead of DTEND, Meet link only in the description.
{
  const r = readIcs(cal([
    'DTSTART:20270105T180000Z', 'DURATION:PT45M', 'UID:utc1', 'SUMMARY:Video visit',
    'DESCRIPTION:Join: https://meet.google.com/qrs-tuvw-xyz.',
  ]), win('2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'));
  check('utc + duration', when(r), ['2027-01-05 10:00 45']);
  check('meet link from description, trailing dot dropped', r.instances[0].meetingLink, 'https://meet.google.com/qrs-tuvw-xyz');
}

// 3. Weekly on Tue/Thu, 6 times.
{
  const r = readIcs(cal([
    'DTSTART;TZID=America/Los_Angeles:20270105T100000', 'DTEND;TZID=America/Los_Angeles:20270105T105000',
    'RRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=6', 'UID:wk1', 'SUMMARY:Therapy',
  ]), win('2027-01-01T00:00:00Z', '2027-03-01T00:00:00Z'));
  check('weekly tue/thu count 6', when(r).map((s) => s.slice(0, 10)), ['2027-01-05', '2027-01-07', '2027-01-12', '2027-01-14', '2027-01-19', '2027-01-21']);
  check('repeat keys are the original start', r.instances[0].instanceKey, '2027-01-05T18:00:00.000Z');
}

// 4. Weekly across the spring time change keeps 9:00 local time.
{
  const r = readIcs(cal([
    'DTSTART;TZID=America/Los_Angeles:20270301T090000', 'DTEND;TZID=America/Los_Angeles:20270301T100000',
    'RRULE:FREQ=WEEKLY;UNTIL=20270322T170000Z', 'UID:dst1', 'SUMMARY:Mon',
  ]), win('2027-02-01T00:00:00Z', '2027-05-01T00:00:00Z'));
  check('dst + until', when(r), ['2027-03-01 09:00 60', '2027-03-08 09:00 60', '2027-03-15 09:00 60', '2027-03-22 09:00 60']);
}

// 5. EXDATE, a moved instance, and a cancelled instance.
{
  const r = readIcs(cal(
    ['DTSTART;TZID=America/Los_Angeles:20270104T130000', 'DTEND;TZID=America/Los_Angeles:20270104T140000',
      'RRULE:FREQ=WEEKLY;COUNT=5', 'EXDATE;TZID=America/Los_Angeles:20270111T130000', 'UID:ser1', 'SUMMARY:Series'],
    ['RECURRENCE-ID;TZID=America/Los_Angeles:20270118T130000', 'DTSTART;TZID=America/Los_Angeles:20270119T150000',
      'DTEND;TZID=America/Los_Angeles:20270119T153000', 'UID:ser1', 'SUMMARY:Series (moved)'],
    ['RECURRENCE-ID;TZID=America/Los_Angeles:20270125T130000', 'DTSTART;TZID=America/Los_Angeles:20270125T130000',
      'DTEND;TZID=America/Los_Angeles:20270125T140000', 'UID:ser1', 'STATUS:CANCELLED', 'SUMMARY:Series'],
  ), win('2027-01-01T00:00:00Z', '2027-03-01T00:00:00Z'));
  check('exdate/moved/cancelled times', when(r), ['2027-01-04 13:00 60', '2027-01-19 15:00 30', '2027-01-25 13:00 60', '2027-02-01 13:00 60']);
  check('moved keeps its original key', r.instances[1].instanceKey, '2027-01-18T21:00:00.000Z');
  check('moved title', r.instances[1].title, 'Series (moved)');
  check('cancelled flag', r.instances.map((i) => i.cancelled), [false, false, true, false]);
}

// 6. Monthly: 2nd Tuesday, last Friday; every other week.
{
  const r = readIcs(cal(
    ['DTSTART;TZID=America/Los_Angeles:20270112T090000', 'DTEND;TZID=America/Los_Angeles:20270112T100000', 'RRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=3', 'UID:m1', 'SUMMARY:a'],
    ['DTSTART;TZID=America/Los_Angeles:20270129T090000', 'DTEND;TZID=America/Los_Angeles:20270129T100000', 'RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3', 'UID:m2', 'SUMMARY:b'],
    ['DTSTART;TZID=America/Los_Angeles:20270106T090000', 'DTEND;TZID=America/Los_Angeles:20270106T100000', 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=WE;COUNT=3', 'UID:m3', 'SUMMARY:c'],
  ), win('2027-01-01T00:00:00Z', '2027-06-01T00:00:00Z'));
  const by = (uid) => r.instances.filter((i) => i.uid === uid).map((i) => i.startDate);
  check('2nd tuesday', by('m1'), ['2027-01-12', '2027-02-09', '2027-03-09']);
  check('last friday', by('m2'), ['2027-01-29', '2027-02-26', '2027-03-26']);
  check('every other wednesday', by('m3'), ['2027-01-06', '2027-01-20', '2027-02-03']);
}

// 7. Window: an old open-ended weekly series only yields instances inside the window.
{
  const r = readIcs(cal([
    'DTSTART;TZID=America/Los_Angeles:20200106T080000', 'DTEND;TZID=America/Los_Angeles:20200106T090000',
    'RRULE:FREQ=WEEKLY;BYDAY=MO', 'UID:old1', 'SUMMARY:Standing',
  ]), win('2027-01-01T00:00:00Z', '2027-01-20T00:00:00Z'));
  check('open-ended series in window', when(r).map((s) => s.slice(0, 10)), ['2027-01-04', '2027-01-11', '2027-01-18']);
}

// 8. All-day event, Windows time zone name, CRLF-less feed.
{
  const text = cal(
    ['DTSTART;VALUE=DATE:20270115', 'DTEND;VALUE=DATE:20270116', 'UID:ad1', 'SUMMARY:Holiday'],
    ['DTSTART;TZID=Pacific Standard Time:20270115T110000', 'DTEND;TZID=Pacific Standard Time:20270115T113000', 'UID:win1', 'SUMMARY:Outlook'],
  ).replace(/\r\n/g, '\n');
  const r = readIcs(text, win('2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'));
  check('all-day + windows zone', r.instances.map((i) => [i.uid, i.allDay, i.startDate, i.startTime]), [['ad1', true, '2027-01-15', '00:00'], ['win1', false, '2027-01-15', '11:00']]);
}

// 9. Not a calendar.
{
  let msg = '';
  try { readIcs('<html>Sign in</html>', win('2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z')); } catch (e) { msg = e.message; }
  check('rejects non-calendar text', msg, 'This is not a calendar (.ics) file or address.');
}

// 10. Video link finder.
check('zoom', findMeetingLink('Zoom: https://us02web.zoom.us/j/123456789?pwd=abc'), 'https://us02web.zoom.us/j/123456789?pwd=abc');
check('ignores tel.meet and meet home', findMeetingLink('https://tel.meet/abc?pin=1 https://meet.google.com/'), null);
check('doxy', findMeetingLink('Telehealth room https://doxy.me/drsmith'), 'https://doxy.me/drsmith');
check('no http', findMeetingLink('http://meet.google.com/abc-defg-hij'), null);

// 11. Content hash changes when the time changes, not otherwise.
{
  const base = ['DTSTART;TZID=America/Los_Angeles:20270105T100000', 'DTEND;TZID=America/Los_Angeles:20270105T110000', 'UID:h1', 'SUMMARY:x'];
  const w = win('2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z');
  const a = readIcs(cal(base), w).instances[0].contentHash;
  const b = readIcs(cal([...base, 'SEQUENCE:3', 'DTSTAMP:20270101T000000Z']), w).instances[0].contentHash;
  const c = readIcs(cal(['DTSTART;TZID=America/Los_Angeles:20270105T103000', ...base.slice(1)]), w).instances[0].contentHash;
  check('hash stable', a === b, true);
  check('hash changes with time', a !== c, true);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
