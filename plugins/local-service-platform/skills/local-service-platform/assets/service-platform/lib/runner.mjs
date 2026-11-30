#!/usr/bin/env node
// The process svc.mjs actually spawns: `node runner.mjs <logPath> <command> ...args`.
//
// Why a hop: on Windows, a detached child that is a .cmd shim (npm, npx, expo) needs shell: true,
// and a detached cmd.exe ignores windowsHide (a console window pops up) or loses its redirected
// output; pwsh crashes outright when detached. node.exe has none of those problems, so svc.mjs
// spawns THIS file detached and hidden, and this process starts the real command as a normal
// (non-detached, hidden) child with stdout and stderr appended to the log. Killing this pid's
// tree kills the service. The child's exit is written to the log, so a crash during startup is
// visible in `svc logs`.

import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, openSync } from 'node:fs';
import { commandSearchEnv } from './config/environment.mjs';
import { quoteForCmd, resolveWindowsCommand } from './proc.mjs';

const [, , logPath, command, ...args] = process.argv;
const log = (line) => appendFileSync(logPath, `[svc-runner] ${line}\n`);
const fd = openSync(logPath, 'a');

let child;
if (process.platform === 'win32') {
  const resolved = resolveWindowsCommand(command, {
    ...commandSearchEnv(),
    exists: existsSync,
  });
  if (!resolved) {
    log(`command not found: "${command}" (searched PATH with PATHEXT from cwd ${process.cwd()})`);
    process.exit(127);
  }
  child = resolved.viaCmd
    ? spawn([resolved.file, ...args].map(quoteForCmd).join(' '), { shell: true, stdio: ['ignore', fd, fd], windowsHide: true })
    : spawn(resolved.file, args, { stdio: ['ignore', fd, fd], windowsHide: true });
} else {
  child = spawn(command, args, { stdio: ['ignore', fd, fd] });
}

child.once('error', (err) => {
  log(`failed to start "${command}": ${err.message}`);
  process.exit(127);
});
child.once('exit', (code, signal) => {
  log(`"${command}" exited with ${signal ? `signal ${signal}` : `code ${code}`} at ${new Date().toISOString()}`);
  process.exit(code ?? 1);
});
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => child.kill(sig));
}
