// Docker Compose access for kind "docker-compose". Status comes from `docker compose ps --format
// json`, whose output is a JSON array on older Compose and one JSON object per line on newer
// Compose; parseComposePs accepts both.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Base argv for `docker compose` against this service's file and project. */
export function composeArgs(svc) {
  return ['compose', '-f', svc.composeFile, ...(svc.projectName ? ['-p', svc.projectName] : [])];
}

/** Parses `docker compose ps --format json` output into [{ service, name, state, health }]. */
export function parseComposePs(stdout) {
  const text = stdout.trim();
  if (text === '') return [];
  const rows = text.startsWith('[') ? JSON.parse(text) : text.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  return rows.map((r) => ({
    service: String(r.Service ?? ''),
    name: String(r.Name ?? ''),
    state: String(r.State ?? '').toLowerCase(),
    health: String(r.Health ?? '').toLowerCase(),
  }));
}

/**
 * Ready when every expected compose service has a running container whose health is "healthy"
 * or absent (no HEALTHCHECK declared). With no expected list, every listed container counts.
 */
export function evaluateCompose(entries, expectedServices) {
  const expected = expectedServices.length > 0 ? expectedServices : [...new Set(entries.map((e) => e.service))];
  if (expected.length === 0) return { ok: false, running: false, detail: 'no containers' };
  const problems = [];
  let anyRunning = false;
  for (const name of expected) {
    const e = entries.find((x) => x.service === name);
    if (!e) {
      problems.push(`${name}: no container`);
      continue;
    }
    if (e.state === 'running') anyRunning = true;
    if (e.state !== 'running') problems.push(`${name}: ${e.state || 'unknown state'}`);
    else if (e.health !== '' && e.health !== 'healthy') problems.push(`${name}: ${e.health}`);
  }
  return problems.length === 0
    ? { ok: true, running: true, detail: `${expected.join(', ')} healthy` }
    : { ok: false, running: anyRunning, detail: problems.join('; ') };
}

function dockerFailure(err, what) {
  if (err.code === 'ENOENT') return new Error('docker CLI not found on PATH (install Docker Desktop or Docker Engine)');
  const stderr = String(err.stderr ?? '').trim().split(/\r?\n/)[0];
  return new Error(`${what} failed: ${stderr || err.message}`);
}

/** Current compose containers of the service. Throws when docker itself fails. */
export async function composePs(svc, cwd, env) {
  try {
    const { stdout } = await execFileAsync('docker', [...composeArgs(svc), 'ps', '--all', '--format', 'json'], {
      cwd,
      env,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 20_000,
    });
    return parseComposePs(stdout);
  } catch (err) {
    throw dockerFailure(err, 'docker compose ps');
  }
}

/** docker compose check as a health result; a docker failure becomes an unhealthy detail. */
export async function checkCompose(svc, cwd, env) {
  let entries;
  try {
    entries = await composePs(svc, cwd, env);
  } catch (err) {
    return { ok: false, running: false, detail: err.message };
  }
  return evaluateCompose(entries, svc.composeServices);
}
