// Fake Angular CLI for the ng adapter test: `ng.js test --watch=false --reporters=json --include=<spec>`.
// Prints build noise, then one Jest-shaped JSON report on stdout, like @angular/build:unit-test with the
// json reporter. It has no test-name filter: every test of the spec runs (the probe filters the JSON).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (args[0] !== 'test' || !args.includes('--watch=false') || !args.includes('--reporters=json')) {
  console.error(`fake ng: unexpected arguments ${args.join(' ')}`);
  process.exit(2);
}
const include = args.filter((a) => a.startsWith('--include=')).map((a) => a.slice('--include='.length));
const reporter = process.env.BP_NODE_TEST_REPORTER;
const work = mkdtempSync(join(tmpdir(), 'fake-ng-'));
const out = join(work, 'r.json');
const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;
spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, `--test-reporter-destination=${out}`, ...include], { env, stdio: 'ignore' });
console.log('Initial chunk files | Names | Raw size');
console.log('{ not json, a log line that opens with a brace }');
console.log('Application bundle generation complete. [1.234 seconds]');
console.log(JSON.stringify(JSON.parse(readFileSync(out, 'utf8'))));
rmSync(work, { recursive: true, force: true });
