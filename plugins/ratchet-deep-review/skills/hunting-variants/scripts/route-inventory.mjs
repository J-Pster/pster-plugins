#!/usr/bin/env node
/**
 * route-inventory.mjs: read-only, static. Lists every NestJS HTTP route (controller files) with the decorators that
 * sit on it and on its class, then diffs each route against its peers: a control decorator that most routes of the
 * same controller carry but one route lacks is the classic missing-authorization candidate. Regex based on purpose
 * (zero dependencies); it finds candidates for a human or agent to triage, it does not prove anything.
 *
 * Usage: node route-inventory.mjs --root=<dir> [--glob-suffix=.controller.ts] [--authz=DecA,DecB] [--min-peers=3]
 *                                 [--json]
 * Exit: 0 printed, 1 zero routes found (a scan that sees nothing is a failure), 2 usage error.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HELP = `Usage: node route-inventory.mjs --root=<dir> [--glob-suffix=.controller.ts] [--authz=DecA,DecB] [--min-peers=3] [--json]

Lists NestJS routes with their method and class decorators, then reports:
  peer gaps   a control decorator on at least half of a controller's routes (min-peers routes) missing on one route
  no authz    with --authz, routes where neither the method nor the class carries any of the named decorators
  public      routes marked by a decorator named Public (or listed in --public=Name)
Exit: 0 printed, 1 zero routes found, 2 usage error.`;

const VERBS = new Set(['Get', 'Post', 'Put', 'Patch', 'Delete', 'All', 'Options', 'Head', 'Search']);
const NOISE = /^(Api[A-Z]\w*|Param|Body|Query|Req|Request|Res|Response|Headers|Header|HttpCode|UploadedFiles?|Ip|Session|HostParam|Next|Redirect|Render|Version|Sse|Controller|Injectable|Inject|InjectRepository)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage']);

export class InventoryError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.exitCode = exitCode;
  }
}

const decoratorName = (line) => /^\s*@([A-Za-z_$][\w$]*)/.exec(line)?.[1];
const firstStringArg = (text) => /\(\s*(?:\{[^}]*?path:\s*)?['"`]([^'"`]*)['"`]/.exec(text)?.[1] ?? '';

export function parseController(source, file) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const routes = [];
  let classDecorators = [];
  let prefix = '';
  let pending = [];
  let pendingIndent = null;
  let inClass = false;
  let className = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const name = decoratorName(line);
    const indent = /^\s*/.exec(line)[0].length;
    if (!inClass) {
      if (name) {
        classDecorators.push(name);
        if (name === 'Controller') prefix = firstStringArg(line);
      }
      const cls = /^\s*export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(line);
      if (cls) {
        inClass = true;
        className = cls[1];
      }
      continue;
    }
    if (name) {
      // A decorator at another indent (a parameter decorator inside a multi-line signature) starts a new block,
      // otherwise the method decorators that follow it would never be collected.
      if (indent !== pendingIndent) {
        pending = [];
        pendingIndent = indent;
      }
      pending.push({ name, line: i + 1, text: line });
      continue;
    }
    const signature = /^\s*(?:public\s+|private\s+|protected\s+)?(?:static\s+)?(?:async\s+)?([A-Za-z_$][\w$]*)\s*[(<]/.exec(line);
    if (pending.length && signature && indent === pendingIndent) {
      const verb = pending.find((d) => VERBS.has(d.name));
      if (verb) {
        routes.push({
          file,
          line: verb.line,
          controller: className,
          handler: signature[1],
          verb: verb.name.toUpperCase(),
          path: joinPath(prefix, firstStringArg(verb.text)),
          method_decorators: pending.map((d) => d.name).filter((n) => !VERBS.has(n)),
          class_decorators: [...classDecorators],
        });
      }
      pending = [];
      pendingIndent = null;
    }
  }
  return routes;
}

function joinPath(prefix, sub) {
  const joined = ['', prefix, sub].filter((p) => p !== undefined).join('/').replace(/\/+/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : '/';
}

export const controlsOf = (route) => route.method_decorators.filter((n) => !NOISE.test(n));

export function peerGaps(routes, minPeers = 3) {
  const byController = new Map();
  for (const r of routes) {
    const key = `${r.file}#${r.controller}`;
    if (!byController.has(key)) byController.set(key, []);
    byController.get(key).push(r);
  }
  const gaps = [];
  for (const group of byController.values()) {
    if (group.length < minPeers) continue;
    const counts = new Map();
    for (const r of group) for (const c of new Set(controlsOf(r))) counts.set(c, (counts.get(c) ?? 0) + 1);
    for (const [control, n] of counts) {
      if (n * 2 < group.length || n === group.length) continue;
      for (const r of group) {
        if (!controlsOf(r).includes(control) && !r.class_decorators.includes(control)) {
          gaps.push({ ...pick(r), missing: control, peers_with_it: n, peers_total: group.length });
        }
      }
    }
  }
  return gaps;
}

export function noAuthz(routes, authz, publicNames) {
  if (authz.length === 0) return [];
  return routes
    .filter((r) => ![...r.method_decorators, ...r.class_decorators].some((d) => authz.includes(d) || publicNames.includes(d)))
    .map(pick);
}

const pick = (r) => ({ file: r.file, line: r.line, verb: r.verb, path: r.path, handler: `${r.controller}.${r.handler}` });

function walk(dir, suffix, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, suffix, out);
    else if (entry.isFile() && entry.name.endsWith(suffix)) out.push(full);
  }
  return out;
}

export function main(argv) {
  const opts = { suffix: '.controller.ts', authz: [], publicNames: ['Public'], minPeers: 3, json: false };
  for (const arg of argv) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!m) throw new InventoryError(`route-inventory: unexpected argument "${arg}"`);
    const [, k, v] = m;
    if (k === 'help') return { out: HELP, code: 0 };
    if (k === 'json') opts.json = true;
    else if (k === 'root' && v) opts.root = v;
    else if (k === 'glob-suffix' && v) opts.suffix = v;
    else if (k === 'authz' && v) opts.authz = v.split(',').filter(Boolean);
    else if (k === 'public' && v) opts.publicNames = v.split(',').filter(Boolean);
    else if (k === 'min-peers' && /^[1-9]\d*$/.test(v ?? '')) opts.minPeers = Number(v);
    else throw new InventoryError(`route-inventory: bad option "${arg}"`);
  }
  if (!opts.root) throw new InventoryError('route-inventory: --root=<dir> is required');
  try {
    statSync(opts.root);
  } catch {
    throw new InventoryError(`route-inventory: ${opts.root} does not exist`);
  }
  const files = walk(opts.root, opts.suffix);
  const routes = files.flatMap((f) => parseController(readFileSync(f, 'utf8'), path.relative(opts.root, f)));
  if (routes.length === 0) return { out: `route-inventory: zero routes found in ${files.length} file(s) under ${opts.root}`, code: 1 };
  const result = {
    files: files.length,
    routes: routes.length,
    public: routes.filter((r) => [...r.method_decorators, ...r.class_decorators].some((d) => opts.publicNames.includes(d))).map(pick),
    peer_gaps: peerGaps(routes, opts.minPeers),
    no_authz: noAuthz(routes, opts.authz, opts.publicNames),
    inventory: routes,
  };
  if (opts.json) return { out: JSON.stringify(result, null, 2), code: 0 };
  const fmt = (r) => `  ${r.verb.padEnd(6)} ${r.path}  ${r.handler}  ${r.file}:${r.line}`;
  const text = [
    `${result.routes} route(s) in ${result.files} file(s); ${result.public.length} public`,
    `\nPeer gaps (${result.peer_gaps.length}): a control most peers carry is missing`,
    ...result.peer_gaps.map((g) => `${fmt(g)}  missing @${g.missing} (${g.peers_with_it}/${g.peers_total} peers have it)`),
    opts.authz.length ? `\nNo authz decorator from [${opts.authz.join(', ')}] (${result.no_authz.length})` : '\n(no --authz given: skipped the no-authz check)',
    ...result.no_authz.map(fmt),
    `\nPublic routes (${result.public.length})`,
    ...result.public.map(fmt),
  ];
  return { out: text.join('\n'), code: 0 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { out, code } = main(process.argv.slice(2));
    (code === 0 ? process.stdout : process.stderr).write(`${out}\n`);
    process.exit(code);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(error.exitCode ?? 2);
  }
}
