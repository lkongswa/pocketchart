/** Checks for the calendar's "Go to a date" box (src/shared/goToDate.ts). Run: node test/go-to-date.check.js */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { readTypedDate } = require(path.join(__dirname, '..', 'src', 'shared', 'goToDate.ts'));

const now = new Date(2026, 11, 20, 15);
const iso = (d) => d && `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const cases = [
  ['3/14', '2027-03-14'], ['11/3', '2026-11-03'], ['1/5', '2027-01-05'], ['12/20', '2026-12-20'],
  ['3/14/27', '2027-03-14'], ['03-14-2027', '2027-03-14'], ['3.14.2027', '2027-03-14'], ['3 14 2027', '2027-03-14'], ['2027-03-14', '2027-03-14'],
  ['mar 14', '2027-03-14'], ['March 14, 2028', '2028-03-14'], ['Sept 1st', '2026-09-01'], [' may 2 ', '2027-05-02'], ['dec. 1 25', '2025-12-01'],
  ['today', '2026-12-20'], ['Tomorrow', '2026-12-21'], ['yesterday', '2026-12-19'], ['2/29/2028', '2028-02-29'],
  ['2/30', null], ['2/29/2027', null], ['13/1', null], ['0/5', null], ['', null], ['soon', null], ['mon 5', null], ['3/14/202', null],
];
let failed = 0;
for (const [text, want] of cases) {
  const got = iso(readTypedDate(text, now));
  if (got !== want) { failed++; console.log(`FAIL "${text}": wanted ${want}, got ${got}`); }
}
console.log(`${cases.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
