// Pure helpers: .env parsing, compose ps parsing, LAN IP choice, Windows command resolution,
// netstat parsing and stale pid detection.

import assert from 'node:assert/strict';
import { win32 } from 'node:path';
import { test } from 'node:test';
import { evaluateCompose, parseComposePs } from '../skills/local-service-platform/assets/service-platform/lib/compose.mjs';
import { parseEnvFile } from '../skills/local-service-platform/assets/service-platform/lib/envfile.mjs';
import { pickLanIp } from '../skills/local-service-platform/assets/service-platform/lib/lanip.mjs';
import {
  parseNetstatListeners,
  quoteForCmd,
  resolveWindowsCommand,
} from '../skills/local-service-platform/assets/service-platform/lib/proc.mjs';
import { isFromPreviousBoot } from '../skills/local-service-platform/assets/service-platform/lib/state.mjs';

test('parseEnvFile: assignments, export, quotes, comments, BOM', () => {
  const text = [
    '\uFEFF# comment',
    '',
    'A=1',
    'export B = two words ',
    'C="quoted # not a comment\\nnext"',
    "D='single $NOT_EXPANDED'",
    'E=value # trailing comment',
    'F=',
    'G=a=b',
  ].join('\r\n');
  assert.deepEqual(parseEnvFile(text), {
    A: '1',
    B: 'two words',
    C: 'quoted # not a comment\nnext',
    D: 'single $NOT_EXPANDED',
    E: 'value',
    F: '',
    G: 'a=b',
  });
});

test('parseEnvFile: malformed line fails with file and line number', () => {
  assert.throws(() => parseEnvFile('A=1\nnot an assignment\n', 'api/.env'), /api\/\.env:2: expected KEY=VALUE/);
  assert.throws(() => parseEnvFile('A="unterminated\n', 'x.env'), /x\.env:1/);
});

test('parseComposePs: NDJSON (new Compose) and array (old Compose)', () => {
  const ndjson =
    '{"Service":"postgres","Name":"app-postgres-1","State":"running","Health":"healthy"}\n' +
    '{"Service":"redis","Name":"app-redis-1","State":"running","Health":""}\n';
  const array = '[{"Service":"postgres","Name":"app-postgres-1","State":"exited","Health":""}]';
  assert.deepEqual(parseComposePs(ndjson), [
    { service: 'postgres', name: 'app-postgres-1', state: 'running', health: 'healthy' },
    { service: 'redis', name: 'app-redis-1', state: 'running', health: '' },
  ]);
  assert.equal(parseComposePs(array)[0].state, 'exited');
  assert.deepEqual(parseComposePs('  \n'), []);
});

test('evaluateCompose: healthy, starting, missing, exited, no HEALTHCHECK', () => {
  const e = (service, state, health = '') => ({ service, name: `x-${service}-1`, state, health });
  assert.equal(evaluateCompose([e('db', 'running', 'healthy'), e('cache', 'running')], []).ok, true);
  const starting = evaluateCompose([e('db', 'running', 'starting')], ['db']);
  assert.deepEqual([starting.ok, starting.running, starting.detail], [false, true, 'db: starting']);
  const missing = evaluateCompose([e('db', 'running', 'healthy')], ['db', 'cache']);
  assert.deepEqual([missing.ok, missing.detail], [false, 'cache: no container']);
  const exited = evaluateCompose([e('db', 'exited')], []);
  assert.deepEqual([exited.ok, exited.running], [false, false]);
  assert.deepEqual(evaluateCompose([], []), { ok: false, running: false, detail: 'no containers' });
});

test('pickLanIp skips virtual adapters and prefers private ranges', () => {
  const v4 = (address, internal = false) => ({ address, family: 'IPv4', internal });
  assert.equal(
    pickLanIp({
      'Loopback Pseudo-Interface 1': [v4('127.0.0.1', true)],
      'vEthernet (WSL)': [v4('172.20.0.1')],
      'Wi-Fi': [{ address: 'fe80::1', family: 'IPv6', internal: false }, v4('192.168.1.42')],
    }),
    '192.168.1.42',
  );
  assert.equal(pickLanIp({ eth0: [v4('169.254.3.3'), v4('100.64.0.2')], en0: [v4('10.0.0.7')] }), '10.0.0.7');
  assert.equal(pickLanIp({ en0: [v4('100.64.0.2')] }), '100.64.0.2');
  assert.equal(pickLanIp({ docker0: [v4('172.17.0.1')] }), null);
});

test('resolveWindowsCommand finds .cmd shims (viaCmd) and real executables', () => {
  const files = new Set([
    win32.join('C:\\nodejs', 'npm.cmd'),
    win32.join('C:\\nodejs', 'node.exe'),
    win32.join('C:\\tools', 'run.bat'),
  ]);
  const opts = { pathEnv: ['C:\\nodejs', 'C:\\tools'].join(';'), pathExt: '.COM;.EXE;.BAT;.CMD', exists: (p) => files.has(p) };
  assert.deepEqual(resolveWindowsCommand('npm', opts), { file: win32.join('C:\\nodejs', 'npm.cmd'), viaCmd: true });
  assert.deepEqual(resolveWindowsCommand('node', opts), { file: win32.join('C:\\nodejs', 'node.exe'), viaCmd: false });
  assert.deepEqual(resolveWindowsCommand('run', opts), { file: win32.join('C:\\tools', 'run.bat'), viaCmd: true });
  assert.equal(resolveWindowsCommand('missing', opts), null);
  assert.deepEqual(resolveWindowsCommand('C:\\nodejs\\npm.cmd', opts), { file: 'C:\\nodejs\\npm.cmd', viaCmd: true });
});

test('quoteForCmd quotes only when cmd.exe would split or interpret', () => {
  assert.equal(quoteForCmd('run'), 'run');
  assert.equal(quoteForCmd('--port'), '--port');
  assert.equal(quoteForCmd('two words'), '"two words"');
  assert.equal(quoteForCmd('a&b'), '"a&b"');
  assert.equal(quoteForCmd('say "hi"'), '"say ""hi"""');
  assert.equal(quoteForCmd(''), '""');
});

test('parseNetstatListeners reads IPv4 and IPv6 LISTENING rows for one port', () => {
  const out = [
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       1111',
    '  TCP    127.0.0.1:3000         127.0.0.1:50000        ESTABLISHED     2222',
    '  TCP    [::1]:5173             [::]:0                 LISTENING       3333',
    '  TCP    0.0.0.0:30000          0.0.0.0:0              LISTENING       4444',
  ].join('\r\n');
  assert.deepEqual(parseNetstatListeners(out, 3000), [1111]);
  assert.deepEqual(parseNetstatListeners(out, 5173), [3333]);
  assert.deepEqual(parseNetstatListeners(out, 8081), []);
});

test('a pid file from before the last boot is stale', () => {
  const boot = Date.parse('2026-11-30T08:00:00Z');
  assert.equal(isFromPreviousBoot({ pid: 4, startedAt: boot - 1 }, boot), true);
  assert.equal(isFromPreviousBoot({ pid: 4, startedAt: boot + 60_000 }, boot), false);
});
