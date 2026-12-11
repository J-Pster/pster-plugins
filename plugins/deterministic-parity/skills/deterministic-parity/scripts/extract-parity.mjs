#!/usr/bin/env node
/**
 * Generic deterministic parity & contract completeness extractor template.
 *
 * Computes:
 *   Gap = Expected \ RealSupply \ ExplicitAllowlist
 *
 * Supports two starter modes (adapt patterns to your stack):
 *   1. cross-repo     Compare Source vs Target normalized paths/operations (e.g., Web vs Mobile).
 *   2. layer-contract Verify caller RPC/IPC/API strings against real server handlers,
 *                     and flag phantom calls, hollow stubs, wrong-layer rejects, and unused supply.
 *
 * Usage:
 *   node extract-parity.mjs --mode cross-repo --source <dir> --target <dir> [--prefix /api] [--allowlist allow.json] [--fail-on-gap]
 *   node extract-parity.mjs --mode layer-contract --callers <dir> --handlers <dir> [--bridge <dir>] [--allowlist allow.json] [--fail-on-gap]
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function parseArgs(argv) {
  const args = { flags: new Set() };
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args.flags.add(key);
    } else {
      args[key] = next;
      i++;
    }
  }
  return args;
}

export function walkFiles(dir, exts, out = []) {
  if (!dir || !fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', '_archive', 'dist', 'build', 'target', '.git'].includes(entry.name)) {
        continue;
      }
      walkFiles(full, exts, out);
    } else if (
      exts.some((ext) => entry.name.endsWith(ext)) &&
      !entry.name.includes('.spec.') &&
      !entry.name.includes('.test.')
    ) {
      out.push(full);
    }
  }
  return out;
}

export function lineOf(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (src.charCodeAt(i) === 10) line++;
  }
  return line;
}

export function loadAllowlist(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return new Set();
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (Array.isArray(parsed)) return new Set(parsed);
  if (Array.isArray(parsed.excluded)) return new Set(parsed.excluded);
  return new Set();
}

export function normalizePath(raw) {
  return raw
    .replace(/\$\{encodeURIComponent\([^)]+\)\}/g, ':param')
    .replace(/\$\{[^}]+\}/g, ':param')
    .replace(/\{[^}]+\}/g, ':param')
    .replace(/\?.*$/, '')
    .replace(/\/+/g, '/');
}

/**
 * Resolve common local string/base-URL constants within a file before pattern extraction
 * so template literals like `${this.BASE_ENDPOINT}/items` normalize accurately.
 */
export function resolveLocalConstants(text) {
  const consts = new Map();
  const declRe =
    /(?:const|readonly|let)\s+([A-Z][A-Z0-9_]+)\s*=\s*(?:[a-zA-Z0-9_]+\(\s*)?['"`](\/[^'"`]+)['"`]\s*\)?/g;
  for (const m of text.matchAll(declRe)) {
    consts.set(m[1], m[2]);
  }
  let resolved = text;
  for (const [name, value] of consts.entries()) {
    resolved = resolved.replace(new RegExp(`\\$\\{(?:this\\.)?${name}\\}`, 'g'), value);
  }
  return resolved;
}

/**
 * Mode 1: Extract normalized route/endpoint strings from a repository directory.
 */
export function extractOperations(root, exts, prefix = '') {
  const files = walkFiles(root, exts);
  const hits = new Map();
  const opRe = /['"`](\/[a-zA-Z0-9_-]+(?:\/[^'"`\s)]*)?)['"`]/g;
  for (const file of files) {
    const text = resolveLocalConstants(fs.readFileSync(file, 'utf8'));
    for (const m of text.matchAll(opRe)) {
      const ep = normalizePath(m[1]);
      if (prefix && !ep.startsWith(prefix)) continue;
      if (!hits.has(ep)) hits.set(ep, new Set());
      hits.get(ep).add(path.relative(root, file));
    }
  }
  return hits;
}

/**
 * Mode 2: Extract string-based RPC/IPC callers, real server handlers, and hollow-supply indicators.
 * Adapt `callerRe`, `handlerRe`, and `hollowRe` to match your project's transport/dispatcher syntax.
 */
export function auditLayerContract({ callersDir, handlersDir, bridgeDir, allowlist }) {
  const callerFiles = walkFiles(callersDir, ['.ts', '.tsx', '.js', '.mjs']);
  const handlerFiles = walkFiles(handlersDir, ['.rs', '.ts', '.js', '.go', '.py']);
  const bridgeFiles = bridgeDir ? walkFiles(bridgeDir, ['.ts', '.tsx', '.js', '.mjs']) : [];

  // Default patterns: transport.call('x'), callRuntimeRpc(t, 'x'), invoke('x')
  const callerRe =
    /\b(?:transport\.call|callRuntimeRpc|callRuntimeResult|subscribeRuntimeRpc|invoke)\s*(?:<[\s\S]{0,120}?>)?\s*\((?:[^,)]+,\s*)?['"]([a-zA-Z0-9_.-]+)['"]/g;
  // Default server dispatch patterns: `"foo.bar" =>` (Rust), `case 'foo.bar':` (TS/JS), `@rpc("foo.bar")` (Py)
  const handlerRe = /(?:^\s*"([a-zA-Z0-9_.-]+)"\s*=>|case\s+['"]([a-zA-Z0-9_.-]+)['"]\s*:)/gm;
  // Hollow-supply / wrong-layer indicators
  const hollowRe =
    /(err\(['"]unsupported['"]\)|only available in the desktop|unavailable in the web|unavailable on web|requires? desktop|not implemented|not supported in the web)/i;

  const callers = new Map();
  for (const file of callerFiles) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(callerRe)) {
      const name = m[1];
      if (!callers.has(name)) callers.set(name, []);
      callers.get(name).push(`${path.relative(callersDir, file)}:${lineOf(src, m.index)}`);
    }
  }

  const handlers = new Map();
  for (const file of handlerFiles) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(handlerRe)) {
      const name = m[1] || m[2];
      if (!handlers.has(name)) {
        handlers.set(name, `${path.relative(handlersDir, file)}:${lineOf(src, m.index)}`);
      }
    }
  }

  const hollowFindings = [];
  for (const file of [...bridgeFiles, ...callerFiles]) {
    const src = fs.readFileSync(file, 'utf8');
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (hollowRe.test(lines[i])) {
        hollowFindings.push({
          file: path.relative(bridgeDir || callersDir, file),
          line: i + 1,
          snippet: lines[i].trim().slice(0, 110),
        });
      }
    }
  }

  const phantomCalls = [];
  for (const [name, locs] of [...callers.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!handlers.has(name) && !allowlist.has(name)) {
      phantomCalls.push({ operation: name, callers: locs.slice(0, 3), count: locs.length });
    }
  }

  const unusedSupply = [];
  for (const [name, loc] of [...handlers.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!callers.has(name)) {
      unusedSupply.push({ operation: name, handler: loc });
    }
  }

  // Axis 1B: Field-level SentKeys \ AcceptedKeys check for explicit literal object payloads
  const fieldDrift = auditFieldLevelKeys({ callerFiles, handlerFiles, callersDir, handlersDir });

  return {
    summary: {
      expectedCallers: callers.size,
      realHandlers: handlers.size,
      phantomCallsCount: phantomCalls.length,
      hollowIndicatorsCount: hollowFindings.length,
      fieldDriftCount: fieldDrift.length,
      unusedSupplyCount: unusedSupply.length,
    },
    phantomCalls,
    hollowFindings,
    fieldDrift,
    unusedSupply,
  };
}

/**
 * Axis 1B helper: compares literal top-level keys sent in `call('op', { key1, key2 })`
 * against keys referenced inside the matching server handler body when the handler extracts
 * params manually via `.get("key")` without delegating to a typed struct/helper.
 */
export function auditFieldLevelKeys({ callerFiles, handlerFiles, callersDir, handlersDir }) {
  const handlerBodies = new Map();
  for (const file of handlerFiles) {
    const src = fs.readFileSync(file, 'utf8');
    const arms = [...src.matchAll(/^\s*"([a-zA-Z0-9_.-]+)"\s*=>\s*\{/gm)];
    for (let i = 0; i < arms.length; i++) {
      const op = arms[i][1];
      const start = arms[i].index;
      const end = i + 1 < arms.length ? Math.min(arms[i + 1].index, start + 3000) : Math.min(src.length, start + 3000);
      const body = src.slice(start, end);
      const usesManualGet = /\.get\(\s*"[a-zA-Z0-9_-]+"\s*\)/.test(body);
      const forwardsRawParams = /from_value|dispatch_|params\.clone\(\)|&req\.params|&params\b|req\.params\b(?!\.get)/.test(body);
      if (usesManualGet && !forwardsRawParams) {
        const accepted = new Set([...body.matchAll(/"([a-zA-Z0-9_-]+)"/g)].map((m) => m[1]));
        handlerBodies.set(op, { accepted, location: `${path.relative(handlersDir, file)}:${lineOf(src, start)}` });
      }
    }
  }

  const findings = [];
  const callObjRe = /\b(?:transport\.call|invoke)\s*(?:<[\s\S]{0,120}?>)?\s*\(\s*['"]([a-zA-Z0-9_.-]+)['"]\s*,\s*\{([^{}]{1,600})\}/g;
  for (const file of callerFiles) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(callObjRe)) {
      const op = m[1];
      const objBody = m[2];
      const handler = handlerBodies.get(op);
      if (!handler || objBody.includes('...')) continue;
      const cleaned = objBody
        .replace(/\/\/[^\n]*/g, '')
        .replace(/'(?:\\.|[^'\\])*'/g, "''")
        .replace(/"(?:\\.|[^"\\])*"/g, '""');
      const sentKeys = [];
      for (const part of cleaned.split(',')) {
        const km = part.trim().match(/^([a-zA-Z_$][a-zA-Z0-9_$]*)\s*(?::|$)/);
        if (km) sentKeys.push(km[1]);
      }
      const dropped = sentKeys.filter((k) => !handler.accepted.has(k));
      if (dropped.length > 0) {
        findings.push({
          operation: op,
          caller: `${path.relative(callersDir, file)}:${lineOf(src, m.index)}`,
          handler: handler.location,
          droppedKeys: dropped,
        });
      }
    }
  }
  return findings;
}

export function diffSets(sourceMap, targetMap, allowlist = new Set()) {
  const missing = [];
  const excluded = [];
  for (const [key, files] of [...sourceMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (targetMap.has(key)) continue;
    if (allowlist.has(key)) {
      excluded.push({ key, files: [...files].slice(0, 3) });
    } else {
      missing.push({ key, files: [...files].slice(0, 3) });
    }
  }
  return { missing, excluded };
}

const isMain =
  process.argv[1] &&
  (import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href ||
    import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href);

if (isMain) {
  const args = parseArgs(process.argv);
  const mode = args.mode || (args.web && args.mobile ? 'cross-repo' : 'cross-repo');
  const allowlist = loadAllowlist(args.allowlist);
  const failOnGap = args.flags.has('fail-on-gap');

  if (mode === 'cross-repo') {
    const sourceDir = args.source || args.web;
    const targetDir = args.target || args.mobile;
    if (!sourceDir || !targetDir) {
      console.error(
        'Usage: node extract-parity.mjs --mode cross-repo --source <dir> --target <dir> [--prefix /api] [--allowlist allow.json] [--fail-on-gap]'
      );
      process.exit(1);
    }
    const sourceOps = extractOperations(sourceDir, ['.ts', '.tsx', '.js', '.mjs'], args.prefix || '');
    const targetOps = extractOperations(targetDir, ['.ts', '.tsx', '.js', '.mjs'], args.prefix || '');
    const { missing, excluded } = diffSets(sourceOps, targetOps, allowlist);
    console.log(
      JSON.stringify(
        {
          mode,
          summary: {
            expected: sourceOps.size,
            target: targetOps.size,
            missing: missing.length,
            excluded: excluded.length,
          },
          missing,
          excluded,
        },
        null,
        2
      )
    );
    if (failOnGap && missing.length > 0) process.exit(2);
  } else if (mode === 'layer-contract') {
    if (!args.callers || !args.handlers) {
      console.error(
        'Usage: node extract-parity.mjs --mode layer-contract --callers <dir> --handlers <dir> [--bridge <dir>] [--allowlist allow.json] [--fail-on-gap]'
      );
      process.exit(1);
    }
    const result = auditLayerContract({
      callersDir: args.callers,
      handlersDir: args.handlers,
      bridgeDir: args.bridge,
      allowlist,
    });
    console.log(JSON.stringify({ mode, ...result }, null, 2));
    if (failOnGap && (result.phantomCalls.length > 0 || result.hollowFindings.length > 0)) {
      process.exit(2);
    }
  } else {
    console.error(`Unknown mode: ${mode}. Use --mode cross-repo or --mode layer-contract.`);
    process.exit(1);
  }
}
