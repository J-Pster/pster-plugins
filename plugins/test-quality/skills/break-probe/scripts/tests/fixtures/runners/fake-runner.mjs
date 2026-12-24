// Fake test runner for the crash-recovery test (generic --cmd adapter):
//   node fake-runner.mjs <report> <source> <snapshot> <pidfile> [hang|edit]
// Green when <source> minus the probe marker equals <snapshot>. Otherwise (a mutant is in place):
//   hang  start a grandchild in the same process group, record both pids, and hang, as a runner stuck on a mutant
//   edit  append a line to <source>, as another agent editing the worktree mid-probe would, then report green
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const [report, source, snapshot, pidfile, mode = 'hang'] = process.argv.slice(2);
const now = readFileSync(source, 'utf8').replace(/\n\/\* break-probe-mutant \*\/\n$/, '');
if (now === readFileSync(snapshot, 'utf8')) {
  const passed = { fullName: 'fake passes', status: 'passed', failureMessages: [] };
  writeFileSync(report, JSON.stringify({ testResults: [{ name: 'fake', status: 'passed', assertionResults: [passed] }] }));
} else if (mode === 'edit') {
  writeFileSync(source, `${readFileSync(source, 'utf8')}// edited by someone else\n`);
  const passed = { fullName: 'fake passes', status: 'passed', failureMessages: [] };
  writeFileSync(report, JSON.stringify({ testResults: [{ name: 'fake', status: 'passed', assertionResults: [passed] }] }));
} else {
  const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  writeFileSync(pidfile, JSON.stringify({ runner: process.pid, grandchild: grandchild.pid }));
  setInterval(() => {}, 1000);
}
