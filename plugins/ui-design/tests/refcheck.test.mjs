import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkPluginRefs } from '../scripts/refcheck.mjs';

const PLUGIN_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');

const EXPECTED_SKILLS = ['ui-design', 'ui-explore', 'ui-motion', 'ui-qa', 'ui-review', 'ui-show'];

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'by', 'can', 'for', 'from', 'has', 'have',
  'in', 'into', 'is', 'it', 'its', 'not', 'of', 'on', 'or', 'out', 'run', 'skill', 'skills',
  'that', 'the', 'their', 'them', 'this', 'to', 'use', 'using', 'via', 'when', 'with', 'without',
  'your', 'you', 'avoid', 'only', 'also', 'all', 'before', 'after', 'over', 'under', 'based',
]);

function walkMarkdown(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(full, out);
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

function countLines(text) {
  const normalized = text.replace(/\r\n/g, '\n');
  return normalized.endsWith('\n') ? normalized.slice(0, -1).split('\n').length : normalized.split('\n').length;
}

function parseSingleLineFrontmatter(raw, skillPath) {
  assert.ok(raw.startsWith('---\n'), `${skillPath} must start at byte 0 with "---\\n"`);
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') {
      closeIdx = i;
      break;
    }
  }
  assert.ok(closeIdx > 0, `${skillPath} is missing closing "---" frontmatter delimiter`);

  const fmLines = lines.slice(1, closeIdx);
  const data = {};
  for (let i = 0; i < fmLines.length; i += 1) {
    const line = fmLines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    assert.ok(!/^\s+/.test(line), `${skillPath} frontmatter must use single-line keys (found indented line: ${line})`);
    const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    assert.ok(m, `${skillPath} has malformed frontmatter line: ${line}`);
    const [, key, rawVal] = m;
    const val = rawVal.trim();
    assert.ok(
      val && !/^[>|](?:[+-]\d?|\d+[+-]?)?$/.test(val),
      `${skillPath} frontmatter "${key}" must be a non-empty single-line value`
    );
    const isQuoted =
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2);
    data[key] = isQuoted ? val.slice(1, -1) : val;
  }
  return data;
}

function tokenizeTriggerText(name, description) {
  const combined = `${name || ''} ${description || ''}`.toLowerCase();
  const tokens = combined.match(/[a-z0-9]{3,}/g) || [];
  const set = new Set();
  for (const tok of tokens) {
    if (!STOP_WORDS.has(tok)) set.add(tok);
  }
  return set;
}

function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 || setB.size === 0) return { score: 0, shared: [] };
  const shared = [];
  for (const item of setA) {
    if (setB.has(item)) shared.push(item);
  }
  const unionSize = setA.size + setB.size - shared.length;
  return { score: unionSize === 0 ? 0 : shared.length / unionSize, shared: shared.sort() };
}

test('plugins/ui-design has 0 refcheck errors and 0 warnings', () => {
  const res = checkPluginRefs(PLUGIN_ROOT);
  assert.equal(res.errors, 0, JSON.stringify(res.findings, null, 2));
  assert.equal(res.warnings, 0, JSON.stringify(res.findings, null, 2));
});

test('refcheck flags dead relative links, missing script paths and unknown flags', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ui-refcheck-'));
  try {
    mkdirSync(join(dir, 'skills', 'demo', 'scripts'), { recursive: true });
    writeFileSync(
      join(dir, 'skills', 'demo', 'scripts', 'tool.mjs'),
      'if (arg === "--json") {}\n',
      'utf8'
    );
    writeFileSync(
      join(dir, 'skills', 'demo', 'SKILL.md'),
      [
        '# Demo',
        'See [missing](references/missing.md).',
        'Run `node "${CLAUDE_SKILL_DIR}/scripts/nope.mjs"`',
        'Run `node "${CLAUDE_SKILL_DIR}/scripts/tool.mjs" --bogus-flag`',
      ].join('\n'),
      'utf8'
    );

    const res = checkPluginRefs(dir);
    const rules = new Set(res.findings.map((f) => f.rule));
    assert.ok(rules.has('dead-link'));
    assert.ok(rules.has('missing-skill-path'));
    assert.ok(rules.has('unknown-flag'));
    assert.equal(res.errors, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refcheck validates same-file GFM TOC anchors and Python argparse flags', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ui-refcheck-gfm-py-'));
  try {
    mkdirSync(join(dir, 'skills', 'demo', 'scripts'), { recursive: true });
    writeFileSync(
      join(dir, 'skills', 'demo', 'scripts', 'build.py'),
      'parser.add_argument("--out", required=True)\n',
      'utf8'
    );
    writeFileSync(
      join(dir, 'skills', 'demo', 'SKILL.md'),
      [
        '# Demo',
        '- [Good Ampersand](#color--type)',
        '- [Bad Ampersand](#color-type)',
        '## Color & Type',
        'Run `python3 "${CLAUDE_SKILL_DIR}/scripts/build.py" --out a.html --bogus-py`',
      ].join('\n'),
      'utf8'
    );

    const res = checkPluginRefs(dir);
    assert.equal(res.warnings, 1);
    assert.equal(res.findings.find((f) => f.rule === 'dead-anchor')?.line, 3);
    assert.equal(res.errors, 1);
    assert.equal(res.findings.find((f) => f.rule === 'unknown-flag')?.line, 5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('plugins/ui-design v1.2.0 skill-creator catalog integrity', () => {
  const skillsRoot = join(PLUGIN_ROOT, 'skills');
  const discoveredSkills = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.') && e.isDirectory())
    .map((e) => e.name)
    .sort();

  assert.deepEqual(discoveredSkills, EXPECTED_SKILLS);

  const skillRecords = [];

  for (const skillName of EXPECTED_SKILLS) {
    const skillDir = join(skillsRoot, skillName);
    const skillMdPath = join(skillDir, 'SKILL.md');
    const relSkillMd = relative(PLUGIN_ROOT, skillMdPath).replaceAll('\\', '/');
    const rawBuf = readFileSync(skillMdPath);
    const raw = rawBuf.toString('utf8');

    const fm = parseSingleLineFrontmatter(raw, relSkillMd);
    assert.equal(fm.name, skillName, `${relSkillMd} frontmatter name must match folder "${skillName}"`);
    assert.equal(typeof fm.description, 'string', `${relSkillMd} must define description`);
    assert.ok(
      fm.description.length <= 130,
      `${relSkillMd} description is ${fm.description.length} chars (must be <= 130)`
    );

    const lineCount = countLines(raw);
    assert.ok(lineCount < 220, `${relSkillMd} has ${lineCount} lines (must be < 220)`);
    assert.ok(rawBuf.byteLength < 24576, `${relSkillMd} is ${rawBuf.byteLength} bytes (must be < 24576)`);
    assert.ok(!raw.includes('mcp__'), `${relSkillMd} must not reference Claude-only mcp__ identifiers`);
    assert.ok(!raw.includes('CLAUDE_PLUGIN_ROOT'), `${relSkillMd} must not reference CLAUDE_PLUGIN_ROOT`);

    // References > 100 lines must include a "## Table of Contents" heading
    const refsDir = join(skillDir, 'references');
    if (existsSync(refsDir) && statSync(refsDir).isDirectory()) {
      for (const refFile of walkMarkdown(refsDir)) {
        const refContent = readFileSync(refFile, 'utf8');
        const refLines = countLines(refContent);
        if (refLines > 100) {
          const relRef = relative(PLUGIN_ROOT, refFile).replaceAll('\\', '/');
          assert.match(
            refContent,
            /^## Table of Contents\b/m,
            `${relRef} has ${refLines} lines (> 100) and must include "## Table of Contents"`
          );
        }
      }
    }

    skillRecords.push({
      name: skillName,
      description: fm.description,
      tokens: tokenizeTriggerText(fm.name, fm.description),
    });
  }

  // Zero em dashes (U+2014) in any markdown file under skills/ and README.md
  const mdFilesToScan = [...walkMarkdown(skillsRoot), join(PLUGIN_ROOT, 'README.md')];
  for (const mdPath of mdFilesToScan) {
    const content = readFileSync(mdPath, 'utf8');
    const emIdx = content.indexOf('\u2014');
    if (emIdx !== -1) {
      const lineNum = content.slice(0, emIdx).split('\n').length;
      const relPath = relative(PLUGIN_ROOT, mdPath).replaceAll('\\', '/');
      assert.fail(`${relPath}:${lineNum} contains em dash (U+2014)`);
    }
  }

  // Pairwise Jaccard similarity < 0.15 across all 6 skill name + description pairs
  const byName = new Map(skillRecords.map((r) => [r.name, r]));
  for (let i = 0; i < skillRecords.length; i += 1) {
    for (let j = i + 1; j < skillRecords.length; j += 1) {
      const a = skillRecords[i];
      const b = skillRecords[j];
      const { score, shared } = jaccardSimilarity(a.tokens, b.tokens);
      assert.ok(
        score < 0.15,
        `Pairwise Jaccard similarity between "${a.name}" and "${b.name}" is ${score.toFixed(3)} (>= 0.15; shared: ${shared.join(', ')})`
      );
    }
  }

  // ui-show & ui-qa must have 0 shared trigger tokens with ui-design, ui-explore, and ui-review
  for (const isolated of ['ui-show', 'ui-qa']) {
    for (const core of ['ui-design', 'ui-explore', 'ui-review']) {
      const { shared } = jaccardSimilarity(byName.get(isolated).tokens, byName.get(core).tokens);
      assert.deepEqual(
        shared,
        [],
        `"${isolated}" and "${core}" must share 0 trigger tokens (shared: ${shared.join(', ')})`
      );
    }
  }
});
