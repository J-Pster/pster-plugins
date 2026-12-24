#!/usr/bin/env node
/**
 * inventory-prose.mjs: find every prose source that may hold rules and list the candidate rule lines.
 *
 * It does not judge. A candidate is a line that contains an imperative marker (English or Portuguese). The
 * auditor reads the candidates, splits them into atomic rules and classifies each one.
 *
 * Usage: node inventory-prose.mjs --root <dir> [--json] [--max-files 500]
 * Exit:  0 ok, 2 setup error (missing root, bad argument). It never exits 1: it reports, it does not gate.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const HELP = `inventory-prose.mjs: list prose rule sources and candidate rule lines.

Usage: node inventory-prose.mjs --root <dir> [--json] [--max-files 500]

  --root <dir>      directory to scan (default: .)
  --json            print JSON { root, truncated, sourceCount, candidates[] }
  --max-files <n>   stop after n prose files and say so (default 500)
  --help            this text

Candidate shape: { id, file, line, text, markers[], area, scope? } sorted by file then line.
Exit codes: 0 ok, 2 setup error.`;

export const EXCLUDED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', 'target', '.venv', 'venv',
  '__pycache__', '.gradle', '.idea', '.turbo', '.cache', 'vendor',
]);
/** Vendored kit and generated audit output are never prose sources. */
const EXCLUDED_PREFIXES = ['tools/trust-kit/', 'tools/lint-kit/', '.trust-pyramid/audit/', '.trust-pyramid/inventories/'];

/** English then Portuguese markers. Longest alternatives first so "must not" wins over "must". */
const MARKER_WORDS = [
  'must not', 'should not', 'do not', "don't", 'don\u2019t', 'não deve', 'nao deve',
  'never', 'always', 'must', 'forbidden', 'required', 'only',
  'nunca', 'sempre', 'deve', 'proibido', 'obrigatório', 'obrigatorio', 'somente', 'apenas',
];
const MARKER_RE = new RegExp(
  `(?<![\\p{L}\\p{N}_])(${MARKER_WORDS.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|')})(?![\\p{L}\\p{N}_])`,
  'giu',
);

const PROSE_BASENAMES = new Set([
  'claude.md', 'claude.local.md', 'agents.md', 'gemini.md', 'contributing.md', '.cursorrules',
  'pull_request_template.md', 'copilot-instructions.md',
]);

/** True when the repo-relative path is a prose source that may hold rules. */
export function isProseSource(rel) {
  const lower = rel.toLowerCase();
  const base = path.posix.basename(lower);
  if (PROSE_BASENAMES.has(base)) return true;
  if (/(^|\/)\.cursor\/rules\//.test(lower) && /\.(md|mdc)$/.test(lower)) return true;
  if (/(^|\/)\.claude\/(rules|commands|agents)\//.test(lower) && lower.endsWith('.md')) return true;
  if (/(^|\/)\.claude\/skills\/.+\.md$/.test(lower)) return true;
  if (/(^|\/)docs\/.+\.(md|mdx)$/.test(lower)) return true;
  if (/(^|\/)(adr|adrs|decisions|runbooks?)\/.+\.md$/.test(lower)) return true;
  if (/(^|\/)\.github\/pull_request_template\/.+\.md$/.test(lower)) return true;
  return false;
}

/** Walks `root` and returns repo-relative prose source paths, sorted, plus whether the cap truncated the list. */
export function findSources(root, maxFiles = 500) {
  const found = [];
  let truncated = false;
  const walk = (dir, rel) => {
    if (truncated) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      throw new Error(`cannot read directory ${dir}: ${error.message}`);
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) continue;
        if (EXCLUDED_PREFIXES.some((prefix) => `${childRel}/`.startsWith(prefix) || `${childRel}/`.includes(`/${prefix}`))) continue;
        walk(path.join(dir, entry.name), childRel);
      } else if (entry.isFile() && isProseSource(childRel)) {
        if (found.length >= maxFiles) {
          truncated = true;
          return;
        }
        found.push(childRel);
      }
    }
  };
  walk(root, '');
  return { sources: found.sort(), truncated };
}

/** Reads `paths:` globs from a leading frontmatter block (path-scoped rules). */
function frontmatterPaths(text) {
  if (!text.startsWith('---')) return undefined;
  const end = text.indexOf('\n---', 3);
  if (end === -1) return undefined;
  const block = text.slice(3, end).split(/\r?\n/);
  const globs = [];
  let inPaths = false;
  for (const line of block) {
    const inline = /^paths:\s*(.+)$/.exec(line);
    if (inline) {
      globs.push(...inline[1].replace(/^\[|\]$/g, '').split(',').map((part) => part.trim().replace(/^["']|["']$/g, '')).filter(Boolean));
      inPaths = false;
      continue;
    }
    if (/^paths:\s*$/.test(line)) {
      inPaths = true;
      continue;
    }
    const item = /^\s*-\s*(.+)$/.exec(line);
    if (inPaths && item) globs.push(item[1].trim().replace(/^["']|["']$/g, ''));
    else if (inPaths && line.trim() !== '') inPaths = false;
  }
  return globs.length > 0 ? globs : undefined;
}

/** Candidate lines of one file. Fenced code blocks and frontmatter are skipped. */
export function candidatesOf(file, text) {
  const out = [];
  const scope = frontmatterPaths(text);
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let fence = null;
  let inFrontmatter = lines[0] === '---';
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    if (inFrontmatter) {
      if (index > 0 && raw === '---') inFrontmatter = false;
      continue;
    }
    const fenceMatch = /^\s*(```+|~~~+)/.exec(raw);
    if (fenceMatch) {
      if (fence === null) fence = fenceMatch[1][0];
      else if (fenceMatch[1][0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const textOnly = raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/^\s*>\s?/, '').trim();
    if (textOnly.length < 8 || /^\|?[\s:|-]+\|?$/.test(textOnly)) continue;
    const markers = [];
    for (const match of textOnly.matchAll(MARKER_RE)) {
      const marker = match[1].toLowerCase().replace(/\s+/g, ' ').replace('\u2019', "'");
      if (!markers.includes(marker)) markers.push(marker);
    }
    if (markers.length === 0) continue;
    const area = file.includes('/') ? file.split('/')[0] : 'root';
    const candidate = { file, line: index + 1, text: textOnly, markers, area };
    if (scope) candidate.scope = scope;
    out.push(candidate);
  }
  return out;
}

/** Full inventory of a root directory. */
export function inventory(root, { maxFiles = 500 } = {}) {
  const { sources, truncated } = findSources(root, maxFiles);
  const candidates = [];
  for (const file of sources) {
    const text = readFileSync(path.join(root, file), 'utf8');
    candidates.push(...candidatesOf(file, text));
  }
  candidates.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  candidates.forEach((candidate, index) => {
    candidate.id = `R${String(index + 1).padStart(3, '0')}`;
  });
  const ordered = candidates.map(({ id, file, line, text, markers, area, scope }) => (scope ? { id, file, line, text, markers, area, scope } : { id, file, line, text, markers, area }));
  return { root: root.replaceAll('\\', '/'), truncated, sourceCount: sources.length, sources, candidates: ordered };
}

function parseArgs(argv) {
  const options = { root: '.', json: false, maxFiles: 500 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--root') options.root = argv[++index];
    else if (arg.startsWith('--root=')) options.root = arg.slice(7);
    else if (arg === '--max-files') options.maxFiles = Number(argv[++index]);
    else if (arg.startsWith('--max-files=')) options.maxFiles = Number(arg.slice(12));
    else throw new Error(`unknown argument "${arg}". Run with --help.`);
  }
  if (!options.root) throw new Error('--root needs a directory');
  if (!Number.isInteger(options.maxFiles) || options.maxFiles < 1) throw new Error('--max-files needs a positive integer');
  return options;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`inventory-prose: ${error.message}\n`);
    return 2;
  }
  if (options.help) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }
  const root = path.resolve(options.root);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    process.stderr.write(`inventory-prose: root "${options.root}" is not a directory.\n`);
    return 2;
  }
  let result;
  try {
    result = inventory(root, { maxFiles: options.maxFiles });
  } catch (error) {
    process.stderr.write(`inventory-prose: ${error.message}\n`);
    return 2;
  }
  if (result.truncated) process.stderr.write(`inventory-prose: stopped at --max-files ${options.maxFiles}; raise it to see every prose source.\n`);
  if (options.json) {
    process.stdout.write(`${JSON.stringify({ root: result.root, truncated: result.truncated, sourceCount: result.sourceCount, candidates: result.candidates }, null, 2)}\n`);
    return 0;
  }
  process.stdout.write(`${result.sourceCount} prose sources, ${result.candidates.length} candidate rule lines${result.truncated ? ' (TRUNCATED)' : ''}\n`);
  for (const candidate of result.candidates) {
    process.stdout.write(`${candidate.id} ${candidate.file}:${candidate.line} [${candidate.markers.join(',')}] ${candidate.text}\n`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main();
}
