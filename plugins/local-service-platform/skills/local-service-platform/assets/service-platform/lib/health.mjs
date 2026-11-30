// Health checks: parsing the declarative spec from services.json (pure) and running a parsed
// check against the live system. A failing check is an expected outcome, so it comes back as
// { ok: false, detail } with the reason; only a broken environment (docker missing) throws.

import net from 'node:net';

const HTTP_KEYS = new Set(['type', 'url', 'expectStatus']);
const TCP_KEYS = new Set(['type', 'port', 'host']);
const BARE_KEYS = new Set(['type']);

function isPort(value) {
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}

function unknownKeys(obj, allowed) {
  return Object.keys(obj).filter((k) => !allowed.has(k));
}

function parseString(spec) {
  if (spec === 'process' || spec === 'docker') return { ok: true, check: { type: spec } };
  if (/^https?:\/\//i.test(spec)) return { ok: true, check: { type: 'http', url: spec, expectStatus: null } };
  const tcp = /^tcp:(?:([^:]+):)?(\d+)$/i.exec(spec);
  if (tcp) {
    const port = Number(tcp[2]);
    if (!isPort(port)) return { ok: false, error: `"${spec}": port must be 1-65535` };
    return { ok: true, check: { type: 'tcp', host: tcp[1] ?? 'localhost', port } };
  }
  return {
    ok: false,
    error: `"${spec}" is not a health check (use "http://...", "tcp:PORT", "tcp:HOST:PORT", "process" or "docker")`,
  };
}

function parseObject(spec) {
  switch (spec.type) {
    case 'http': {
      const extra = unknownKeys(spec, HTTP_KEYS);
      if (extra.length > 0) return { ok: false, error: `http check: unknown field(s) ${extra.join(', ')}` };
      if (typeof spec.url !== 'string' || !/^https?:\/\//i.test(spec.url)) {
        return { ok: false, error: 'http check: "url" must start with http:// or https://' };
      }
      const expect = spec.expectStatus ?? null;
      if (expect !== null && !(Number.isInteger(expect) && expect >= 100 && expect <= 599)) {
        return { ok: false, error: 'http check: "expectStatus" must be an HTTP status code (100-599)' };
      }
      return { ok: true, check: { type: 'http', url: spec.url, expectStatus: expect } };
    }
    case 'tcp': {
      const extra = unknownKeys(spec, TCP_KEYS);
      if (extra.length > 0) return { ok: false, error: `tcp check: unknown field(s) ${extra.join(', ')}` };
      if (!isPort(spec.port)) return { ok: false, error: 'tcp check: "port" must be an integer 1-65535' };
      if (spec.host !== undefined && (typeof spec.host !== 'string' || spec.host === '')) {
        return { ok: false, error: 'tcp check: "host" must be a non-empty string' };
      }
      return { ok: true, check: { type: 'tcp', host: spec.host ?? 'localhost', port: spec.port } };
    }
    case 'process':
    case 'docker': {
      const extra = unknownKeys(spec, BARE_KEYS);
      if (extra.length > 0) return { ok: false, error: `${spec.type} check: unknown field(s) ${extra.join(', ')}` };
      return { ok: true, check: { type: spec.type } };
    }
    default:
      return { ok: false, error: `unknown health check type "${spec.type}" (http, tcp, process, docker)` };
  }
}

/**
 * Parses one health spec: a string shorthand, an object, or an array of either (all must pass).
 * Returns { ok: true, checks } or { ok: false, error }.
 */
export function parseHealth(spec) {
  const items = Array.isArray(spec) ? spec : [spec];
  if (items.length === 0) return { ok: false, error: 'health: empty array (omit "health" for the default)' };
  const checks = [];
  for (const item of items) {
    let result;
    if (typeof item === 'string') result = parseString(item);
    else if (item !== null && typeof item === 'object' && !Array.isArray(item)) result = parseObject(item);
    else result = { ok: false, error: 'health: each check must be a string or an object' };
    if (!result.ok) return result;
    checks.push(result.check);
  }
  return { ok: true, checks };
}

/** The checks a service gets when it declares no "health". */
export function defaultHealth(kind, port) {
  if (kind === 'docker-compose') return [{ type: 'docker' }];
  if (kind === 'process') return port ? [{ type: 'tcp', host: 'localhost', port }] : [{ type: 'process' }];
  return [];
}

/**
 * Dev servers bind to whichever loopback family "localhost" resolves to first (Vite and Angular
 * often end up on ::1 only, others on 127.0.0.1), so a localhost target is tried on both.
 */
export function loopbackHosts(host) {
  return host === 'localhost' ? ['127.0.0.1', '::1'] : [host];
}

/** URL variants for an http check: a localhost URL is tried on both loopback families. */
export function httpUrlVariants(url) {
  const parsed = new URL(url);
  if (parsed.hostname !== 'localhost') return [url];
  return ['127.0.0.1', '[::1]'].map((host) => {
    const copy = new URL(url);
    copy.hostname = host;
    return copy.toString();
  });
}

export function statusMatches(status, expectStatus) {
  return expectStatus === null ? status >= 200 && status < 400 : status === expectStatus;
}

function tcpProbe(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok, reason) => {
      socket.destroy();
      resolve({ ok, reason });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true, null));
    socket.once('timeout', () => done(false, 'timeout'));
    socket.once('error', (err) => done(false, err.code ?? err.message));
  });
}

export async function checkTcp(host, port, timeoutMs = 1000) {
  const reasons = [];
  for (const h of loopbackHosts(host)) {
    const probe = await tcpProbe(h, port, timeoutMs);
    if (probe.ok) return { ok: true, detail: `tcp ${h}:${port} open` };
    reasons.push(`${h}: ${probe.reason}`);
  }
  return { ok: false, detail: `tcp ${host}:${port} closed (${reasons.join(', ')})` };
}

export async function checkHttp(url, expectStatus, timeoutMs = 2000) {
  const reasons = [];
  for (const variant of httpUrlVariants(url)) {
    try {
      const res = await fetch(variant, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
      await res.body?.cancel();
      if (statusMatches(res.status, expectStatus)) return { ok: true, detail: `GET ${url} -> ${res.status}` };
      reasons.push(`HTTP ${res.status}`);
    } catch (err) {
      reasons.push(err.cause?.code ?? err.name ?? String(err));
    }
  }
  return { ok: false, detail: `GET ${url} failed (${[...new Set(reasons)].join(', ')})` };
}
