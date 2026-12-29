/** Checks for the calendar's side-by-side layout (src/renderer/components/calendar/overlapLayout.ts). Run: node test/calendar-overlap.check.js */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { computeOverlapLayout, timeToMinutes } = require(path.join(__dirname, '..', 'src', 'renderer', 'components', 'calendar', 'overlapLayout.ts'));

const MIN = 15; // shortest an item is drawn, in minutes
const item = (key, time, durationMinutes) => ({ key, start: timeToMinutes(time), durationMinutes });

/** No two items that share time may share any horizontal room. Returns the first clash, or null. */
function firstClash(items) {
  const layout = computeOverlapLayout(items, MIN);
  const box = (it) => {
    const slot = layout.get(it.key);
    if (!slot) return null;
    return { left: slot.index / slot.total, right: (slot.index + 1) / slot.total, top: it.start, bottom: it.start + Math.max(it.durationMinutes, MIN) };
  };
  for (const a of items) {
    const ba = box(a);
    if (!ba || ba.right > 1 + 1e-9) return `${a.key} has no room`;
    for (const b of items) {
      if (a === b) continue;
      const bb = box(b);
      const shareTime = ba.top < bb.bottom && bb.top < ba.bottom;
      const shareRoom = ba.left < bb.right - 1e-9 && bb.left < ba.right - 1e-9;
      if (shareTime && shareRoom) return `${a.key} and ${b.key} overlap`;
    }
  }
  return null;
}

const cases = [
  ['visit alone', [item('appt-1', '09:00', 60)], { 'appt-1': [0, 1] }],
  ['visit and block, same start and end', [item('appt-1', '09:00', 60), item('block-1', '09:00', 60)], { 'appt-1': [0, 2], 'block-1': [1, 2] }],
  ['partial overlap', [item('appt-1', '09:00', 60), item('block-1', '09:30', 60)], { 'appt-1': [0, 2], 'block-1': [1, 2] }],
  ['block inside a visit', [item('appt-1', '13:00', 60), item('block-1', '13:15', 30)], { 'appt-1': [0, 2], 'block-1': [1, 2] }],
  ['back to back does not split', [item('appt-1', '09:00', 60), item('block-1', '10:00', 30)], { 'appt-1': [0, 1], 'block-1': [0, 1] }],
  ['visit, block and calendar event at once', [item('appt-1', '09:00', 60), item('block-1', '09:00', 60), item('cal-1', '09:00', 60)], { 'appt-1': [0, 3], 'block-1': [1, 3], 'cal-1': [2, 3] }],
  ['chain of three reuses the first lane', [item('appt-1', '13:00', 60), item('appt-2', '13:30', 60), item('appt-3', '14:00', 60)], { 'appt-1': [0, 2], 'appt-2': [1, 2], 'appt-3': [0, 2] }],
  ['short items still take their drawn height', [item('appt-1', '09:00', 5), item('block-1', '09:10', 5)], { 'appt-1': [0, 2], 'block-1': [1, 2] }],
  ['separate groups are laid out on their own', [item('appt-1', '09:00', 60), item('block-1', '09:00', 60), item('appt-2', '11:00', 60)], { 'appt-2': [0, 1] }],
];

let failed = 0;
for (const [name, items, want] of cases) {
  const layout = computeOverlapLayout(items, MIN);
  const problems = [];
  for (const [key, [index, total]] of Object.entries(want)) {
    const got = layout.get(key);
    if (!got || got.index !== index || got.total !== total) problems.push(`${key}: wanted ${index}/${total}, got ${got ? `${got.index}/${got.total}` : 'nothing'}`);
  }
  const clash = firstClash(items);
  if (clash) problems.push(clash);
  if (problems.length) { failed++; console.log(`FAIL ${name}: ${problems.join('; ')}`); }
}

// Many random days: whatever the mix, nothing may cover anything else.
let seed = 7;
const rand = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
let randomRuns = 0;
for (let run = 0; run < 500; run++) {
  const items = [];
  const count = 1 + rand(8);
  for (let i = 0; i < count; i++) {
    const start = 8 * 60 + rand(40) * 15;
    items.push({ key: `${['appt', 'block', 'cal'][rand(3)]}-${i}`, start, durationMinutes: 5 + rand(12) * 15 });
  }
  randomRuns++;
  const clash = firstClash(items);
  if (clash) { failed++; console.log(`FAIL random day ${run}: ${clash} ${JSON.stringify(items)}`); break; }
}

console.log(`${cases.length + randomRuns - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
