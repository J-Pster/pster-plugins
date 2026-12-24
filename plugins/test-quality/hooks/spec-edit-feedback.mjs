#!/usr/bin/env node
// PostToolUse feedback after Edit, Write or MultiEdit on a test file.
// Runs the sibling scanner skills/hollow-test-scan/scripts/hollow-scan.mjs on the edited file and, when a test
// in the edited range is INERT, WEAK_ONLY or ECHO_ONLY, or carries the MOCKS_SUT or PROD_IN_EXPECT flag,
// returns a short additionalContext note (file:line, class, one-line fix). It never blocks: a missing scanner,
// a scanner crash, a timeout or unreadable output all end in a silent exit 0.
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { toPosix, cmpKey } from './lib/paths.mjs';

export const TEST_FILE = /(\.(spec|test)|-spec)\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/i;
export const SCANNER_REL = ['skills', 'hollow-test-scan', 'scripts', 'hollow-scan.mjs'];
export const SCAN_TIMEOUT_MS = 10000;
const MAX_LINES = 8;

export const FIX = {
  INERT: 'cannot fail: add an assertion on the outcome, and await or return every async expect',
  WEAK_ONLY: 'existence-only oracle: assert the exact value, body or row the spec defines',
  ECHO_ONLY: "asserts the mock's own return value: assert what the unit computes or changes",
  MOCKS_SUT: 'mocks or spies the unit under test: use the real unit and fake only unmanaged dependencies',
  PROD_IN_EXPECT: 'expected value computed with production code: use a literal from the spec',
};
const BAD_CLASSES = new Set(['INERT', 'WEAK_ONLY', 'ECHO_ONLY']);
const BAD_FLAGS = ['MOCKS_SUT', 'PROD_IN_EXPECT'];

export function scannerPath(env = process.env) {
  const root = env.CLAUDE_PLUGIN_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
  return join(root, ...SCANNER_REL);
}

/** Line range [start, end] (1-based) that an Edit touched, or null for the whole file. */
export function editedRange(toolName, toolInput, content) {
  if (toolName !== 'Edit') return null;
  const ns = toolInput?.new_string;
  if (typeof ns !== 'string' || ns.length === 0 || toolInput?.replace_all) return null;
  const idx = content.indexOf(ns);
  if (idx < 0 || content.indexOf(ns, idx + 1) >= 0) return null;
  const start = content.slice(0, idx).split('\n').length;
  const end = start + ns.split('\n').length - 1;
  return [start, end];
}

/** Pick findings for tests of `file` whose span overlaps `range`. */
export function selectFindings(report, file, range) {
  const want = cmpKey(toPosix(file));
  const sameFile = (f) => {
    if (!f) return true; // the scanner ran on this one file only
    const got = cmpKey(toPosix(f));
    return got === want || want.endsWith(`/${got.replace(/^\.\//, '')}`);
  };
  const tests = (report?.tests || [])
    .filter((t) => t && typeof t === 'object' && sameFile(t.file))
    .sort((a, b) => (a.line || 0) - (b.line || 0));
  const out = [];
  tests.forEach((t, i) => {
    const flags = Array.isArray(t.flags) ? t.flags : [];
    const reasons = [];
    if (BAD_CLASSES.has(t.class)) reasons.push(t.class);
    for (const f of BAD_FLAGS) if (flags.includes(f)) reasons.push(f);
    if (!reasons.length) return;
    if (range) {
      const startLine = t.line || 0;
      const next = tests[i + 1]?.line;
      const endLine = next ? next - 1 : Number.MAX_SAFE_INTEGER;
      if (endLine < range[0] || startLine > range[1]) return;
    }
    out.push({ line: t.line, title: t.title, reasons });
  });
  return out;
}

export function formatFeedback(file, findings) {
  if (!findings.length) return '';
  const name = toPosix(file);
  const lines = findings.slice(0, MAX_LINES).map((f) => {
    const fixes = f.reasons.map((r) => `${r}: ${FIX[r]}`).join('; ');
    return `- ${name}:${f.line} "${String(f.title ?? '').slice(0, 80)}" ${fixes}`;
  });
  if (findings.length > MAX_LINES) lines.push(`- and ${findings.length - MAX_LINES} more; run hollow-test-scan on the file`);
  return `hollow-test-scan on the test you just edited:\n${lines.join('\n')}\nFix the oracle; do not delete or skip the test.`;
}

export function run(stdin, env = process.env, { spawn = spawnSync } = {}) {
  const silent = { stdout: '', code: 0 };
  let input;
  try {
    input = JSON.parse(stdin || '{}');
  } catch {
    return silent;
  }
  const tool = String(input?.tool_name ?? '');
  if (!['Edit', 'Write', 'MultiEdit'].includes(tool)) return silent;
  const fp = input?.tool_input?.file_path;
  if (!fp || !TEST_FILE.test(toPosix(fp))) return silent;
  if (!existsSync(fp)) return silent;
  const scanner = scannerPath(env);
  if (!existsSync(scanner)) return silent;

  let dir;
  try {
    dir = mkdtempSync(join(tmpdir(), 'tq-scan-'));
    const out = join(dir, 'report.json');
    const r = spawn(process.execPath, [scanner, fp, '--json', out], {
      encoding: 'utf8',
      timeout: Number(env.TQ_SCAN_TIMEOUT_MS) > 0 ? Number(env.TQ_SCAN_TIMEOUT_MS) : SCAN_TIMEOUT_MS,
      windowsHide: true,
      env,
    });
    if (r.error || !existsSync(out)) return silent;
    const report = JSON.parse(readFileSync(out, 'utf8'));
    const content = readFileSync(fp, 'utf8');
    const range = editedRange(tool, input.tool_input, content);
    const text = formatFeedback(fp, selectFindings(report, fp, range));
    if (!text) return silent;
    return {
      stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }),
      code: 0,
    };
  } catch {
    return silent;
  } finally {
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // temp dir cleanup is best effort
      }
    }
  }
}

if (process.argv[1] && toPosix(fileURLToPath(import.meta.url)).toLowerCase() === toPosix(process.argv[1]).toLowerCase()) {
  let data = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => {
    data += c;
  });
  process.stdin.on('end', () => {
    try {
      const r = run(data);
      if (r.stdout) process.stdout.write(r.stdout);
    } catch {
      // never block, never noise
    }
    process.exitCode = 0;
  });
}
