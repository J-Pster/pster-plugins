// End to end: copies the runtime into a temp project and drives svc.mjs against real Node
// processes (a oneshot, an HTTP API with an envFile, a dependent server, a crashing service).

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkTcp } from '../skills/local-service-platform/assets/service-platform/lib/health.mjs';

const execFileAsync = promisify(execFile);
const ASSETS = fileURLToPath(new URL('../skills/local-service-platform/assets/service-platform/', import.meta.url));

async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address();
  await new Promise((r) => server.close(r));
  return port;
}

let root;
let svcPath;
let apiPort;
let webPort;

async function svc(...args) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [svcPath, ...args], { encoding: 'utf8', timeout: 60_000 });
    return { code: 0, stdout, stderr };
  } catch (err) {
    if (typeof err.code !== 'number') throw err;
    return { code: err.code, stdout: err.stdout, stderr: err.stderr };
  }
}

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'svc-e2e-'));
  const platform = join(root, 'tools', 'service-platform');
  cpSync(ASSETS, platform, { recursive: true });
  svcPath = join(platform, 'svc.mjs');
  apiPort = await freePort();
  webPort = await freePort();
  mkdirSync(join(root, 'api'));
  writeFileSync(
    join(root, 'api', 'server.cjs'),
    `require('http').createServer((q, r) => { r.writeHead(q.url === '/health' ? 200 : 404); r.end(process.env.GREETING); })
       .listen(Number(process.env.PORT), () => console.log('api listening'));`,
  );
  writeFileSync(join(root, 'api', '.env'), 'GREETING="from env file"\n');
  writeFileSync(
    join(platform, 'services.json'),
    JSON.stringify({
      services: [
        { name: 'migrate', kind: 'oneshot', command: 'node', args: ['-e', "console.log('migrated')"] },
        {
          name: 'api',
          kind: 'process',
          cwd: 'api',
          dependsOn: ['migrate'],
          command: 'node',
          args: ['server.cjs'],
          port: apiPort,
          envFile: '.env',
          env: { PORT: String(apiPort) },
          health: `http://localhost:${apiPort}/health`,
        },
        {
          name: 'web',
          kind: 'process',
          dependsOn: ['api'],
          command: 'node',
          args: ['-e', `require('net').createServer().listen(${webPort})`],
          port: webPort,
        },
        {
          name: 'broken',
          kind: 'process',
          dependsOn: ['api'],
          command: 'node',
          args: ['-e', "console.error('fatal: cannot connect'); process.exit(3)"],
        },
      ],
    }),
  );
});

after(async () => {
  await svc('down');
  rmSync(root, { recursive: true, force: true });
});

test('check validates and prints the start order', async () => {
  const r = await svc('check');
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /start order: migrate -> api -> web -> broken/);
});

test('up starts in dependency order and is idempotent', async () => {
  const first = JSON.parse((await svc('up', 'web', '--json')).stdout);
  assert.equal(first.ok, true);
  assert.deepEqual(
    first.results.map((r) => [r.name, r.action]),
    [
      ['migrate', 'ran'],
      ['api', 'started'],
      ['web', 'started'],
    ],
  );
  const body = await (await fetch(`http://127.0.0.1:${apiPort}/`)).text();
  assert.equal(body, 'from env file');

  const second = JSON.parse((await svc('up', 'web', '--json')).stdout);
  assert.deepEqual(
    second.results.map((r) => r.action),
    ['skipped', 'skipped', 'skipped'],
  );
});

test('status reports live state', async () => {
  const rows = JSON.parse((await svc('status', '--json')).stdout);
  const state = Object.fromEntries(rows.map((r) => [r.name, r.state]));
  assert.deepEqual(state, { migrate: 'done', api: 'healthy', web: 'healthy', broken: 'stopped' });
});

test('a crashing service fails with its name and log tail, exit 1', async () => {
  const r = await svc('up', 'broken');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /FAILED: broken: process exited during startup/);
  assert.match(r.stderr, /fatal: cannot connect/);
  assert.match(r.stderr, /exited with code 3/);
});

test('down stops everything and frees the ports', async () => {
  const r = await svc('down', '--json');
  assert.equal(r.code, 0, r.stderr);
  assert.equal((await checkTcp('localhost', apiPort)).ok, false);
  assert.equal((await checkTcp('localhost', webPort)).ok, false);
  const log = readFileSync(join(root, 'tools', 'service-platform', 'logs', 'api.log'), 'utf8');
  assert.match(log, /api listening/);
});

test('invalid config exits 2 with every problem listed', async () => {
  const platform = join(root, 'tools', 'service-platform');
  writeFileSync(
    join(platform, 'services.local.json'),
    JSON.stringify({ services: [{ name: 'web', dependsOn: ['ghost'] }, { name: 'x', kind: 'daemon' }] }),
  );
  const r = await svc('status');
  rmSync(join(platform, 'services.local.json'));
  assert.equal(r.code, 2);
  assert.match(r.stderr, /"kind" must be one of/);
  assert.match(r.stderr, /depends on unknown service "ghost"/);
});
