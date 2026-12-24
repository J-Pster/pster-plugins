// Fake runner for the baseline-retry tests (generic --cmd adapter):
//   node flaky-runner.mjs <report> <flagfile> io|red
// The first run fails: with a Jest cache write error (io) or with a plain assertion (red). Every later run passes.
import { existsSync, writeFileSync } from 'node:fs';

const [report, flag, mode] = process.argv.slice(2);
if (!existsSync(flag)) {
  writeFileSync(flag, '1');
  const message = mode === 'io'
    ? "ENOENT: no such file or directory, open '/tmp/jest_cache/jest-transform-cache-x/ab/file.map'"
    : 'AssertionError: expected 1 to be 2';
  const failed = { fullName: 'fake run', status: 'failed', failureMessages: [message] };
  writeFileSync(report, JSON.stringify({ testResults: [{ name: 'fake', status: 'failed', assertionResults: [failed] }] }));
  process.exit(1);
}
const passed = { fullName: 'fake run', status: 'passed', failureMessages: [] };
writeFileSync(report, JSON.stringify({ testResults: [{ name: 'fake', status: 'passed', assertionResults: [passed] }] }));
