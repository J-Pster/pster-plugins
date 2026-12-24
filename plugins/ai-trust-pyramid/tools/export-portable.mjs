#!/usr/bin/env node
// export-portable.mjs: emit per-skill folders for harnesses that only know SKILL.md (claude.ai upload, Codex, Cursor).
//
// Usage: node tools/export-portable.mjs [--root <plugin dir>] [--out <dir>] [--json]
// Output: <out>/<skill>/ (default dist/portable) with
//   - SKILL.md frontmatter reduced to name, description, license, compatibility, metadata, allowed-tools
//   - references/, templates/, scripts/ copied as they are
//   - ${CLAUDE_SKILL_DIR} rewritten to "." and ${CLAUDE_PLUGIN_ROOT}/skills/<skill>/ rewritten to relative paths
// Fails (exit 1) when a SKILL.md depends on another skill's files without declaring the other skill
// in its frontmatter `compatibility` line. Exit 2 on usage or filesystem errors.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseFrontmatter } from './validate.mjs';

const KEEP = ['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'];
const HELP = `export-portable.mjs: emit portable per-skill folders.
Usage: node tools/export-portable.mjs [--root <plugin dir>] [--out <dir>] [--json]
Exit: 0 ok, 1 undeclared cross-skill dependency, 2 usage or filesystem error.
`;

function listSkills(root) {
  const dir = join(root, 'skills');
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, 'SKILL.md')))
    .map((e) => e.name)
    .sort();
}

/** Names of other skills whose files this skill's text points at. */
export function crossSkillRefs(text, self, allSkills) {
  const found = new Set();
  for (const other of allSkills) {
    if (other === self) continue;
    const re = new RegExp(`(?:skills/|\\.\\./|\\$\\{CLAUDE_PLUGIN_ROOT\\}/skills/)${other}/`);
    if (re.test(text)) found.add(other);
  }
  return [...found].sort();
}

export function rewritePaths(text, skill) {
  return text
    .replaceAll('${CLAUDE_SKILL_DIR}', '.')
    .replaceAll(`\${CLAUDE_PLUGIN_ROOT}/skills/${skill}/`, './');
}

export function exportPortable({ root, outDir }) {
  const skills = listSkills(root);
  const errors = [];
  const emitted = [];
  for (const name of skills) {
    const src = join(root, 'skills', name);
    const text = readFileSync(join(src, 'SKILL.md'), 'utf8');
    const fm = parseFrontmatter(text);
    if (!fm) {
      errors.push(`${name}: SKILL.md has no valid frontmatter`);
      continue;
    }
    const deps = crossSkillRefs(text, name, skills);
    const declared = fm.data.compatibility || '';
    const undeclared = deps.filter((d) => !declared.includes(d));
    if (undeclared.length) {
      errors.push(`${name}: depends on files of ${undeclared.join(', ')} without declaring it; add the name to the frontmatter "compatibility" line`);
      continue;
    }
    const dest = join(outDir, name);
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dest, { recursive: true });
    for (const sub of ['references', 'templates', 'scripts']) {
      if (existsSync(join(src, sub))) cpSync(join(src, sub), join(dest, sub), { recursive: true, filter: (p) => !/[\\/]node_modules([\\/]|$)/.test(p) });
    }
    const keptLines = [];
    for (const line of fm.lines.slice(1, fm.bodyStart - 1)) {
      const m = /^([A-Za-z][\w-]*):/.exec(line);
      if (m && !KEEP.includes(m[1])) continue;
      if (!m && keptLines.length === 0) continue;
      keptLines.push(line);
    }
    const body = fm.lines.slice(fm.bodyStart).join('\n');
    writeFileSync(join(dest, 'SKILL.md'), `---\n${keptLines.join('\n')}\n---\n${rewritePaths(body, name)}`);
    emitted.push(name);
  }
  return { emitted, errors };
}

export function main(argv) {
  const args = argv.slice(2);
  if (args.includes('--help')) {
    process.stdout.write(HELP);
    return 0;
  }
  let root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  let out;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root' && args[i + 1]) root = resolve(args[++i]);
    else if (args[i] === '--out' && args[i + 1]) out = resolve(args[++i]);
    else if (args[i] === '--json') json = true;
    else {
      process.stderr.write(`Unknown or incomplete argument ${args[i]}\n${HELP}`);
      return 2;
    }
  }
  const outDir = out || join(root, 'dist', 'portable');
  let result;
  try {
    result = exportPortable({ root, outDir });
  } catch (err) {
    process.stderr.write(`export-portable failed: ${err.message}\n`);
    return 2;
  }
  if (json) process.stdout.write(JSON.stringify({ outDir, ...result }, null, 2) + '\n');
  else {
    for (const n of result.emitted) process.stdout.write(`exported ${n}\n`);
    for (const e of result.errors) process.stderr.write(`ERROR ${e}\n`);
  }
  return result.errors.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv));
}
