/**
 * Checks that LATEST_SCHEMA_VERSION in src/main/database.ts equals the highest migration version.
 *
 * Run from the repo root:   node test/schema-version.check.js
 *
 * If the constant lags, validateBackupFile() marks backups made by this same version of the app
 * as "created with a newer version" and restore refuses them (v1.9.2 shipped with 88 vs 89).
 * Exits 1 if the check fails.
 */
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'database.ts'), 'utf8');

// The migrations array lives inside runMigrations(); read the versions declared there.
const start = src.indexOf('function runMigrations(');
const end = src.indexOf('const pendingMigrations', start);
if (start < 0 || end < 0) {
  console.error('FAIL  could not find the migrations list in runMigrations()');
  process.exit(1);
}
const versions = [...src.slice(start, end).matchAll(/^\s*version:\s*(\d+),/gm)].map((m) => Number(m[1]));
const latest = src.match(/const LATEST_SCHEMA_VERSION = (\d+);/);

let failed = 0;
function check(name, ok, detail) {
  console.log(`${ok ? '  ok  ' : 'FAIL  '} ${name}${ok ? '' : `: ${detail}`}`);
  if (!ok) failed++;
}

const highest = Math.max(...versions);
check('migrations found', versions.length > 0, 'no `version: N,` entries');
check('versions run 1..N with no gaps or repeats',
  versions.every((v, i) => v === i + 1),
  `got ${versions.join(', ')}`);
check('LATEST_SCHEMA_VERSION is declared', !!latest, 'constant not found');
if (latest) {
  check(`LATEST_SCHEMA_VERSION (${latest[1]}) equals the highest migration (${highest})`,
    Number(latest[1]) === highest,
    'bump LATEST_SCHEMA_VERSION with every new migration');
}

console.log(`\n${failed ? `${failed} failed` : 'all passed'}`);
process.exit(failed ? 1 : 0);
