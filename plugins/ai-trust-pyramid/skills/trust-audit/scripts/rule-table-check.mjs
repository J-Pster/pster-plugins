#!/usr/bin/env node
/**
 * rule-table-check.mjs: verify the `## Rule table` of an instruction file (CLAUDE.md or AGENTS.md).
 *
 * Checks:
 *   - every `enforced` row names enforcement that exists (a file, a script or make target, a rule id or symbol that
 *     appears in a non-markdown file, a test file);
 *   - every `prose-by-design` row carries a reason;
 *   - `none` and `partial` rows are listed as debt (`partial` must state the exact gap);
 *   - warns when the instruction file is longer than 200 lines, and when an enforced rule is still written as prose
 *     elsewhere in the same file (a duplicate to delete).
 *
 * Usage: node rule-table-check.mjs [--file CLAUDE.md] [--root .] [--json]
 * Exit:  0 table is sound, 1 a row is dangling or incomplete, 2 setup error (no file, no table).
 * Limit: it proves a reference EXISTS, not that it enforces the rule. A separate pass shows the check failing.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const HELP = `rule-table-check.mjs: verify the '## Rule table' of CLAUDE.md or AGENTS.md.

Usage: node rule-table-check.mjs [--file CLAUDE.md] [--root .] [--json]

  --file <path>   instruction file (default: CLAUDE.md, else AGENTS.md, under --root)
  --root <dir>    repository root used to resolve enforcement references (default: .)
  --json          print JSON { file, lines, rows[], debt[], problems[], warnings[] }

Statuses: enforced | partial | none | prose-by-design.
Exit codes: 0 sound, 1 dangling or incomplete rows, 2 setup error.`;

export const STATUSES = ['enforced', 'partial', 'none', 'prose-by-design'];
const MAX_INSTRUCTION_LINES = 200;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', 'target', '.venv', '__pycache__']);
const TEXT_EXT = /\.(mjs|cjs|js|jsx|ts|tsx|mts|cts|json|jsonc|ya?ml|toml|cfg|ini|py|rb|go|rs|java|kt|php|cs|sh|bash|ps1|tf|hcl|xml|neon|gradle|properties|conf|txt)$/i;
const STOPWORDS = new Set(['the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'on', 'for', 'is', 'are', 'be', 'with', 'by', 'at', 'it', 'as', 'that', 'this', 'from', 'never', 'always', 'must', 'not', 'do']);

const splitRow = (line) => {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
    } else current += trimmed[i];
  }
  cells.push(current.trim());
  return cells;
};

/** Extracts the rule-table section and its rows. Returns undefined when there is no `## Rule table` heading. */
export function parseRuleTable(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const start = lines.findIndex((line) => /^#{2,3}\s+rule table\b/i.test(line));
  if (start === -1) return undefined;
  const level = /^(#+)/.exec(lines[start])[1].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const heading = /^(#+)\s/.exec(lines[i]);
    if (heading && heading[1].length <= level) {
      end = i;
      break;
    }
  }
  const rows = [];
  let columns = null;
  let fence = false;
  let sawColumns = false;
  for (let i = start + 1; i < end; i += 1) {
    const line = lines[i];
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence || !/^\s*\|/.test(line)) {
      if (!/^\s*\|/.test(line)) columns = null;
      continue;
    }
    const cells = splitRow(line);
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell) || cell === '')) continue;
    const names = cells.map((cell) => cell.toLowerCase());
    if (columns === null) {
      if (names.some((n) => n === 'rule') && names.some((n) => n === 'status')) {
        sawColumns = true;
        columns = {
          rule: names.indexOf('rule'),
          source: names.findIndex((n) => n.startsWith('source')),
          level: names.findIndex((n) => n === 'level'),
          enforcement: names.findIndex((n) => n.startsWith('enforcement')),
          status: names.indexOf('status'),
          reason: names.findIndex((n) => n.startsWith('reason')),
        };
      }
      continue;
    }
    const cell = (index) => (index >= 0 && index < cells.length ? cells[index] : '');
    if (cells.join('').includes('{{')) continue;
    rows.push({
      line: i + 1,
      rule: cell(columns.rule),
      source: cell(columns.source),
      level: cell(columns.level),
      enforcement: cell(columns.enforcement),
      status: cell(columns.status).toLowerCase().replace(/`/g, ''),
      reason: cell(columns.reason),
    });
  }
  return { startLine: start + 1, endLine: end, rows, hasColumns: sawColumns };
}

/** Indexes the repository once: all file paths, and lazily the text of non-markdown files. */
export function indexRepo(root) {
  const files = [];
  const visit = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) visit(path.join(dir, entry.name));
      } else if (entry.isFile()) files.push(path.relative(root, path.join(dir, entry.name)).replaceAll('\\', '/'));
    }
  };
  visit(root);
  let corpus;
  const scripts = new Set();
  const targets = new Set();
  const loadScripts = () => {
    for (const file of files) {
      if (path.posix.basename(file) === 'package.json') {
        try {
          for (const name of Object.keys(JSON.parse(readFileSync(path.join(root, file), 'utf8')).scripts ?? {})) scripts.add(name);
        } catch { /* an unreadable package.json simply contributes no scripts */ }
      }
      if (/^(Makefile|makefile|GNUmakefile|justfile)$/.test(path.posix.basename(file))) {
        for (const m of readFileSync(path.join(root, file), 'utf8').matchAll(/^([\w.-]+)\s*:/gm)) targets.add(m[1]);
      }
    }
  };
  loadScripts();
  return {
    files,
    scripts,
    targets,
    text() {
      if (corpus === undefined) {
        corpus = [];
        for (const file of files) {
          if (!TEXT_EXT.test(file) && !/(^|\/)(Makefile|justfile|Dockerfile)$/.test(file)) continue;
          try {
            if (statSync(path.join(root, file)).size > 1024 * 1024) continue;
            corpus.push(readFileSync(path.join(root, file), 'utf8'));
          } catch { /* unreadable file: skip */ }
        }
      }
      return corpus;
    },
  };
}

/** Tokens a table cell refers to: backticked spans, or the whole cell when it has none. */
export function referenceTokens(cell) {
  const spans = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim()).filter(Boolean);
  if (spans.length > 0) return { tokens: spans, explicit: true };
  const plain = cell.trim();
  return { tokens: plain && !/^(-|none|n\/a|tbd)$/i.test(plain) ? [plain] : [], explicit: false };
}

/** Resolves one token against the repo. Returns a short description of what matched, or undefined. */
export function resolveToken(token, index) {
  const command = /^(?:npm run|pnpm run|pnpm|yarn run|yarn|bun run|make|just|task)\s+([\w:.-]+)/.exec(token);
  if (command) {
    const name = command[1];
    return index.scripts.has(name) ? `script ${name}` : index.targets.has(name) ? `target ${name}` : undefined;
  }
  const cleaned = token.replace(/:\d+(-\d+)?$/, '').replace(/\(\)$/, '').replace(/^\.\//, '');
  const lower = cleaned.toLowerCase();
  if (index.files.includes(cleaned)) return `file ${cleaned}`;
  if (index.files.some((file) => file.startsWith(`${cleaned}/`))) return `directory ${cleaned}`;
  if (!/\s/.test(cleaned) && cleaned.length > 0) {
    const byBase = index.files.find((file) => {
      const base = path.posix.basename(file).toLowerCase();
      return base === lower || base.startsWith(`${lower}.`);
    });
    if (byBase) return `file ${byBase}`;
    if (index.scripts.has(cleaned)) return `script ${cleaned}`;
    if (index.targets.has(cleaned)) return `target ${cleaned}`;
    if (cleaned.length >= 3 && index.text().some((body) => body.includes(cleaned))) return `identifier ${cleaned}`;
  }
  return undefined;
}

const contentWords = (text) => text.toLowerCase().replace(/`/g, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOPWORDS.has(w));

/** Checks a parsed table against the repo. */
export function checkRows(parsed, index, instructionLines) {
  const problems = [];
  const warnings = [];
  const debt = [];
  const rows = parsed.rows.map((row) => {
    const rowProblems = [];
    if (!STATUSES.includes(row.status)) {
      rowProblems.push(`unknown status "${row.status}" (use ${STATUSES.join(', ')})`);
    } else if (row.status === 'enforced') {
      const { tokens, explicit } = referenceTokens(row.enforcement);
      if (tokens.length === 0) rowProblems.push('enforced row names no enforcement: put the check id, script or path in the Enforcement cell');
      for (const token of tokens) {
        if (resolveToken(token, index) === undefined) {
          rowProblems.push(`dangling enforcement \`${token}\`: no such file, script, target, rule id or identifier in the repo${explicit ? '' : ' (put references in backticks)'}`);
        }
      }
    } else if (row.status === 'prose-by-design') {
      if (!row.reason || /^-+$/.test(row.reason)) rowProblems.push('prose-by-design row needs a reason: say why no check can exist and name the cheap partial if there is one');
    } else if (row.status === 'partial') {
      if (!row.enforcement || /^-+$/.test(row.enforcement)) rowProblems.push('partial row must state the exact gap in the Enforcement cell');
      debt.push({ line: row.line, rule: row.rule, status: 'partial', gap: row.enforcement });
    } else if (row.status === 'none') {
      debt.push({ line: row.line, rule: row.rule, status: 'none', gap: row.reason || row.enforcement });
    }
    for (const message of rowProblems) problems.push(`row at line ${row.line} ("${row.rule}"): ${message}`);
    return { ...row, problems: rowProblems };
  });

  const outside = instructionLines.map((text, i) => ({ text, line: i + 1 })).filter(({ line }) => line < parsed.startLine || line >= parsed.endLine);
  let fence = false;
  let sawColumns = false;
  const prose = [];
  for (const entry of outside) {
    if (/^\s*```/.test(entry.text)) fence = !fence;
    else if (!fence && entry.text.trim() !== '' && !/^\s*#/.test(entry.text)) prose.push(entry);
  }
  for (const row of rows.filter((r) => r.status === 'enforced' && r.problems.length === 0)) {
    const words = [...new Set(contentWords(row.rule))];
    if (words.length < 3) continue;
    const hit = prose.find(({ text }) => {
      const have = new Set(contentWords(text));
      return words.filter((w) => have.has(w)).length / words.length >= 0.8;
    });
    if (hit) warnings.push(`duplicate prose: "${row.rule}" is enforced (row at line ${row.line}) but is still written at line ${hit.line}; replace that line with a pointer or delete it.`);
  }
  if (instructionLines.length > MAX_INSTRUCTION_LINES) {
    warnings.push(`instruction file has ${instructionLines.length} lines (over ${MAX_INSTRUCTION_LINES}): adherence drops as it grows. Move enforced rules out of prose.`);
  }
  return { rows, debt, problems, warnings };
}

function parseArgs(argv) {
  const options = { root: '.', json: false, file: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--root') options.root = argv[++i];
    else if (arg.startsWith('--root=')) options.root = arg.slice(7);
    else if (arg === '--file') options.file = argv[++i];
    else if (arg.startsWith('--file=')) options.file = arg.slice(7);
    else throw new Error(`unknown argument "${arg}". Run with --help.`);
  }
  if (!options.root) throw new Error('--root needs a directory');
  return options;
}

/** Runs the whole check. Returns { exitCode, result?, error? }. */
export function run(options) {
  const root = path.resolve(options.root);
  if (!existsSync(root) || !statSync(root).isDirectory()) return { exitCode: 2, error: `root "${options.root}" is not a directory.` };
  const candidates = options.file ? [path.resolve(root, options.file)] : ['CLAUDE.md', 'AGENTS.md'].map((name) => path.join(root, name));
  const file = candidates.find((candidate) => existsSync(candidate));
  if (!file) return { exitCode: 2, error: `no instruction file found (looked for ${candidates.map((c) => path.relative(root, c) || c).join(', ')}).` };
  const text = readFileSync(file, 'utf8');
  const parsed = parseRuleTable(text);
  if (!parsed) return { exitCode: 2, error: `${path.relative(root, file)} has no "## Rule table" section. Copy the table from the trust-pyramid template rule-table.md.` };
  if (!parsed.hasColumns) return { exitCode: 2, error: 'the Rule table has no header row with Rule and Status columns.' };
  const instructionLines = text.replace(/^﻿/, '').split(/\r?\n/);
  const checked = checkRows(parsed, indexRepo(root), instructionLines);
  const result = { file: path.relative(root, file).replaceAll('\\', '/'), lines: instructionLines.length, rows: checked.rows, debt: checked.debt, problems: checked.problems, warnings: checked.warnings };
  if (checked.rows.length === 0) return { exitCode: 2, error: 'the Rule table has a header but no rows.', result };
  return { exitCode: checked.problems.length > 0 ? 1 : 0, result };
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`rule-table-check: ${error.message}\n`);
    return 2;
  }
  if (options.help) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }
  const outcome = run(options);
  if (outcome.error) {
    process.stderr.write(`rule-table-check: ${outcome.error}\n`);
    return outcome.exitCode;
  }
  const { result } = outcome;
  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    const counts = Object.fromEntries(STATUSES.map((s) => [s, result.rows.filter((r) => r.status === s).length]));
    process.stdout.write(`${result.file}: ${result.rows.length} rules (${STATUSES.map((s) => `${counts[s]} ${s}`).join(', ')}), ${result.lines} lines\n`);
    for (const item of result.debt) process.stdout.write(`debt (${item.status}) line ${item.line}: ${item.rule}${item.gap ? ` | ${item.gap}` : ''}\n`);
    for (const warning of result.warnings) process.stdout.write(`warning: ${warning}\n`);
  }
  for (const problem of result.problems) process.stderr.write(`PROBLEM ${problem}\n`);
  return outcome.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main();
}
