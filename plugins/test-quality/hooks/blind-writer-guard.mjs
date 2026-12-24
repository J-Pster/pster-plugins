#!/usr/bin/env node
// PreToolUse guard for the blind test writer (agent type `test-quality:blind-test-writer`).
// It does nothing for any other agent. For the blind writer it:
//   - denies Read of production source (default: any file under a src/, app/ or lib/ directory) unless the
//     file is a test, a test helper, a declaration (.d.ts), a DTO, an interface, a contract JSON, or lies in an
//     interface pack (a directory holding `.interface-pack.json`);
//   - denies Grep and Glob without a `path`, or whose search root contains or sits inside production source,
//     unless the file filter (Grep `glob`, Glob `pattern`) only selects test or declaration files;
//   - denies Edit and Write outside test files and test helpers, and on runner config files.
// Allowed calls produce no output, so the normal permission flow still applies.
// Config (optional): <project>/.test-quality/blind-writer.json, see hooks/README.md.
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePath, isInside, matchesAny, toPosix, isAbsolute, expandBraces } from './lib/paths.mjs';

export const AGENT_RE = /(^|:)blind-test-writer$/;
export const CONFIG_REL = '.test-quality/blind-writer.json';
export const PACK_MARKER = '.interface-pack.json';

const TEST_NAME_GLOBS = ['**/*.spec.*', '**/*.test.*', '**/*-spec.*'];
const TEST_DIR_GLOBS = ['**/test/**', '**/tests/**', '**/__tests__/**', '**/__mocks__/**', '**/testing/**'];
const HELPER_GLOBS = ['**/*.fixture.*', '**/*.fixtures.*', '**/*test-utils*', '**/*.mock.*'];

export const DEFAULTS = Object.freeze({
  sourceGlobs: ['**/src/**', '**/app/**', '**/lib/**'],
  readAllowGlobs: [
    ...TEST_NAME_GLOBS,
    ...TEST_DIR_GLOBS,
    ...HELPER_GLOBS,
    '**/*.d.ts',
    '**/*.dto.ts',
    '**/*.interface.ts',
    '**/*.contract.json',
    '**/node_modules/**',
  ],
  writeGlobs: [...TEST_NAME_GLOBS, ...TEST_DIR_GLOBS, ...HELPER_GLOBS],
  // Runner, coverage and mutation config is owner-owned (rule A15) even when it lives in a test folder.
  writeDenyGlobs: [
    '**/jest.config.*',
    '**/jest-*.json',
    '**/jest.setup.*',
    '**/setup-jest.*',
    '**/setupTests.*',
    '**/test-setup.*',
    '**/vitest.config.*',
    '**/vitest.setup.*',
    '**/karma.conf.*',
    '**/stryker.conf*',
    '**/stryker.config.*',
    '**/tsconfig*.json',
    '**/package.json',
    '**/.test-quality/**',
  ],
  interfacePackDirs: [],
});

// File-name filters that only select tests or declarations: safe to run from any search root.
const SAFE_NAME = /(\.(spec|test)|-spec)\.(\*|[a-z0-9]+)$|\.d\.ts$|\.dto\.ts$|\.interface\.ts$|\.contract\.json$/i;

/** Every brace alternative of the filter's file-name part must select only test or declaration files. */
export function isSafeFilter(filterBase) {
  if (!filterBase) return false;
  return expandBraces(filterBase).every((alt) => SAFE_NAME.test(alt));
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.angular', '.expo', '.next', 'out']);
const WALK_MAX_DEPTH = 6;
const WALK_MAX_DIRS = 4000;

export function loadConfig(projectDir) {
  const base = { ...DEFAULTS };
  if (!projectDir) return base;
  const file = join(projectDir, ...CONFIG_REL.split('/'));
  if (!existsSync(file)) return base;
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  for (const key of ['sourceGlobs', 'readAllowGlobs', 'writeGlobs', 'writeDenyGlobs', 'interfacePackDirs']) {
    if (Array.isArray(raw[key])) base[key] = raw[key].map(String);
    const extra = `extra${key[0].toUpperCase()}${key.slice(1)}`;
    if (Array.isArray(raw[extra])) base[key] = [...base[key], ...raw[extra].map(String)];
  }
  return base;
}

function inInterfacePack(abs, cfg, cwd, fsOk) {
  if (cfg.interfacePackDirs.some((d) => isInside(abs, resolvePath(cwd, d)))) return true;
  if (!fsOk) return false;
  // Walk up looking for the marker the interface-pack generator writes.
  let dir = abs;
  for (let i = 0; i < 40; i += 1) {
    try {
      if (existsSync(join(dir, PACK_MARKER))) return true;
    } catch {
      return false;
    }
    const parent = dir.replace(/\/[^/]*$/, '');
    if (!parent || parent === dir) break;
    dir = parent;
  }
  return false;
}

export function isProtectedRead(abs, cfg, cwd, fsOk = true) {
  if (!matchesAny(cfg.sourceGlobs, abs)) return false;
  if (matchesAny(cfg.readAllowGlobs, abs)) return false;
  return !inInterfacePack(abs, cfg, cwd, fsOk);
}

export function isAllowedWrite(abs, cfg, cwd, fsOk = true) {
  if (matchesAny(cfg.writeDenyGlobs, abs)) return false;
  if (inInterfacePack(abs, cfg, cwd, fsOk)) return false;
  return matchesAny(cfg.writeGlobs, abs);
}

/** True when `root` is, or contains within a bounded walk, a directory whose files are protected. */
export function rootTouchesSource(root, cfg, cwd, projectDir, fsOk = true, { maxDirs = WALK_MAX_DIRS, maxDepth = WALK_MAX_DEPTH } = {}) {
  if (isProtectedRead(`${root}/__probe__.ts`, cfg, cwd, fsOk)) return true;
  if (inInterfacePack(root, cfg, cwd, fsOk)) return false;
  if (projectDir && isInside(resolvePath(cwd, projectDir), root)) return true;
  if (!fsOk) return false;
  const queue = [[root, 0]];
  let seen = 0;
  while (queue.length) {
    const [dir, depth] = queue.shift();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      const child = `${dir}/${e.name}`;
      seen += 1;
      if (seen > maxDirs) return true; // too large to prove clean: fail closed
      if (isProtectedRead(`${child}/__probe__.ts`, cfg, cwd, fsOk)) return true;
      if (depth + 1 < maxDepth) queue.push([child, depth + 1]);
    }
  }
  return false;
}

function staticPrefix(pattern) {
  const segs = toPosix(pattern).split('/');
  const out = [];
  for (const s of segs) {
    if (/[*?{[]/.test(s)) break;
    out.push(s);
  }
  return out.join('/');
}

const READ_HINT =
  'You are the blind test writer: you may read the behavior list and interface pack you were given, test files ' +
  '(*.spec.*, *.test.*, *-spec.*), test helpers (test/, testing/, __tests__/, __mocks__/, *.fixture.*), ' +
  'declarations (*.d.ts), DTOs (*.dto.ts), interfaces (*.interface.ts) and *.contract.json. Take expected ' +
  'values from the behavior list. If you cannot write a test without the implementation, end with ' +
  '"STOP: <what is missing from the spec or interface pack>".';

/** Decide one tool call. Returns null to allow, or a deny reason string. */
export function decide(input, env = process.env, { fsOk = true } = {}) {
  const agent = String(input?.agent_type ?? '');
  if (!AGENT_RE.test(agent)) return null;
  const tool = String(input?.tool_name ?? '');
  const ti = input?.tool_input ?? {};
  const cwd = toPosix(input?.cwd || env.CLAUDE_PROJECT_DIR || process.cwd());
  const projectDir = env.CLAUDE_PROJECT_DIR || input?.cwd || '';
  const cfg = loadConfig(projectDir);

  if (tool === 'Read' || tool === 'NotebookRead') {
    const p = ti.file_path ?? ti.notebook_path;
    if (!p) return null;
    const abs = resolvePath(cwd, p);
    if (isProtectedRead(abs, cfg, cwd, fsOk)) {
      return `Blind writer guard: ${abs} is production source, which the blind test writer must not read. ${READ_HINT}`;
    }
    return null;
  }

  if (tool === 'Grep' || tool === 'Glob') {
    const filter = tool === 'Grep' ? ti.glob : ti.pattern;
    if (!ti.path && !(tool === 'Glob' && filter && isAbsolute(filter))) {
      return (
        `Blind writer guard: ${tool} without a "path" searches the whole working directory, production source ` +
        'included. Pass "path" set to a test folder, a test file or the interface pack directory. ' + READ_HINT
      );
    }
    let root = resolvePath(cwd, ti.path || '/');
    if (tool === 'Glob' && filter) {
      const prefix = staticPrefix(filter);
      if (prefix) root = resolvePath(root, prefix);
    }
    const filterBase = filter ? toPosix(filter).split('/').pop() : '';
    const safeFilter = isSafeFilter(filterBase);
    let isFile = false;
    if (fsOk) {
      try {
        isFile = statSync(root).isFile();
      } catch {
        isFile = false;
      }
    }
    if (isFile) {
      if (isProtectedRead(root, cfg, cwd, fsOk)) {
        return `Blind writer guard: ${root} is production source. ${READ_HINT}`;
      }
      return null;
    }
    if (safeFilter) return null;
    if (rootTouchesSource(root, cfg, cwd, projectDir, fsOk)) {
      return (
        `Blind writer guard: ${tool} on ${root} would search production source. Narrow "path" to a test folder or ` +
        `the interface pack, or filter to test files (Grep "glob": "*.spec.ts", Glob "pattern": "**/*.spec.ts"). ` +
        READ_HINT
      );
    }
    return null;
  }

  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit' || tool === 'NotebookEdit') {
    const p = ti.file_path ?? ti.notebook_path;
    if (!p) return null;
    const abs = resolvePath(cwd, p);
    if (!isAllowedWrite(abs, cfg, cwd, fsOk)) {
      return (
        `Blind writer guard: the blind test writer may only create or edit test files and test helpers ` +
        `(*.spec.*, *.test.*, *-spec.*, test/, testing/, __tests__/, __mocks__/, *.fixture.*), never production ` +
        `code, runner config (jest/vitest/stryker/tsconfig/package.json) or the interface pack. Refused: ${abs}. ` +
        'If the test cannot be written without a production change, end with "STOP: <reason>".'
      );
    }
    return null;
  }
  return null;
}

export function run(stdin, env = process.env) {
  let input;
  try {
    input = JSON.parse(stdin || '{}');
  } catch {
    return { stdout: '', code: 0 };
  }
  if (!AGENT_RE.test(String(input?.agent_type ?? ''))) return { stdout: '', code: 0 };
  let reason;
  try {
    reason = decide(input, env);
  } catch (err) {
    // Fail closed for the blind writer only: a broken config must not open production source.
    reason = `Blind writer guard could not evaluate this call (${err?.message || err}); fix ${CONFIG_REL} or ask the orchestrator.`;
  }
  if (!reason) return { stdout: '', code: 0 };
  const out = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
  return { stdout: JSON.stringify(out), code: 0 };
}

if (process.argv[1] && toPosix(fileURLToPath(import.meta.url)).toLowerCase() === toPosix(process.argv[1]).toLowerCase()) {
  let data = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => {
    data += c;
  });
  process.stdin.on('end', () => {
    const r = run(data);
    if (r.stdout) process.stdout.write(r.stdout);
    process.exitCode = r.code;
  });
}
