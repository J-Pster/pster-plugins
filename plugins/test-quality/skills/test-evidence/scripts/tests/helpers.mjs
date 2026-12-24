import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const scriptsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const fixturesDir = path.join(scriptsDir, 'tests', 'fixtures');

const candidates = [
  process.env.TS_MODULE,
  '/home/jpster/repos/bidchex-repos/bidchex-backend/node_modules/typescript',
].filter(Boolean);

export const tsModule = candidates.find((c) => fs.existsSync(path.join(c, 'package.json'))) ?? null;

export function run(script, args) {
  const result = spawnSync(process.execPath, [path.join(scriptsDir, script), ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
}
