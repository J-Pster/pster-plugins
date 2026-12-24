#!/usr/bin/env node
// validate.mjs: self-lint of the plugin tree (no dependencies).
//
// Usage: node tools/validate.mjs [--root <dir>] [--json] [--fix-hints]
// Exit codes: 0 no errors (warnings allowed), 1 at least one error, 2 usage or unreadable root.
//
// Tolerant by design: a missing file or folder is reported as a finding, never a crash, so the
// tool can run while other writers are still producing files.
//
// Checks (error unless marked warning):
//   skill-*      SKILL.md frontmatter, name equals folder, reserved prefixes, description size,
//                body under 500 lines, relative links and ${CLAUDE_SKILL_DIR} paths resolve,
//                scripts are mentioned by name, EN and PT triggers (warning)
//   manifest-*   plugin.json and marketplace.json parse, known keys only, source paths exist
//   hooks-*      hooks/hooks.json has the top-level "hooks" key, exec form, scripts exist
//   em-dash      U+2014 in any text file
//   d14-*        project names outside the allowed places
//   script-*     shebang, --help, imports limited to node: and relative, sibling test (warning),
//                false-completion markers (TODO, skip, only)

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EM_DASH = String.fromCharCode(0x2014);
const MAX_SKILL_LINES = 500;
const MAX_DESCRIPTION = 1536;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.work', 'tmp']);
const TEXT_EXT = new Set(['.md', '.mjs', '.js', '.cjs', '.json', '.yml', '.yaml', '.txt', '.sh', '.ps1', '.toml', '.java', '.ts', '.py', '.go', '.rs', '.snippet', '']);
const PLUGIN_KEYS = new Set(['$schema', 'name', 'displayName', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'metadata', 'icon', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'termsOfServiceUrl', 'defaultEnabled', 'engines', 'dependencies', 'network', 'userConfig', 'types', 'channels', 'skills', 'commands', 'agents', 'hooks', 'mcpServers', 'lspServers', 'outputStyles', 'workflows', 'experimental']);
const MARKETPLACE_KEYS = new Set(['$schema', 'name', 'owner', 'plugins', 'description', 'version', 'metadata', 'forceRemoveDeletedPlugins', 'allowCrossMarketplaceDependenciesOn', 'renames']);
const HELP = `validate.mjs: self-lint of the plugin tree.
Usage: node tools/validate.mjs [--root <dir>] [--json] [--fix-hints]
Exit: 0 clean (warnings allowed), 1 errors found, 2 usage error.
`;

const SELF_EXEMPT = (rel) => rel === 'tools/validate.mjs' || rel === 'tools/validate.test.mjs';

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

function extOf(p) {
  const i = p.lastIndexOf('.');
  const slash = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i > slash ? p.slice(i).toLowerCase() : '';
}

const readText = (p) => {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return null;
  }
};

const norm = (p) => p.split(sep).join('/');

/** Parse the top-level `key: value` lines of a SKILL.md frontmatter. */
export function parseFrontmatter(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  if (end === -1) return null;
  const data = {};
  const fmLines = lines.slice(1, end);
  for (let i = 0; i < fmLines.length; i++) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(fmLines[i]);
    if (!m) continue;
    let v = m[2].trim();
    const block = /^([>|])[+-]?[1-9]?[+-]?\s*(?:#.*)?$/.exec(v);
    if (block) {
      const body = [];
      while (i + 1 < fmLines.length && (fmLines[i + 1].trim() === '' || /^\s/.test(fmLines[i + 1]))) body.push(fmLines[++i].trim());
      while (body.length && body[body.length - 1] === '') body.pop();
      v = body.join(block[1] === '>' ? ' ' : '\n');
    } else if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    data[m[1]] = v;
  }
  return { data, bodyStart: end + 1, lines };
}

/**
 * Problems a strict YAML parser reports for top-level frontmatter lines that the lenient reader
 * above accepts: an unquoted plain scalar containing "colon space" or "space hash", a broken
 * quoted scalar, an invalid flow collection, or a value starting with a reserved indicator.
 * @returns {{key: string, message: string}[]}
 */
export function frontmatterYamlProblems(lines) {
  const problems = [];
  for (const line of lines) {
    const m = /^([A-Za-z][\w-]*):(?:\s+(.*))?$/.exec(line);
    if (!m || m[2] === undefined) continue;
    const key = m[1];
    const v = m[2].trim();
    if (v === '' || v.startsWith('#')) continue;
    const bad = (message) => problems.push({ key, message });
    if (v[0] === '"') {
      if (!/^"(?:[^"\\]|\\.)*"\s*(?:#.*)?$/.test(v)) bad('double-quoted value is not closed or has an unescaped quote');
    } else if (v[0] === "'") {
      if (!/^'(?:[^']|'')*'\s*(?:#.*)?$/.test(v)) bad('single-quoted value is not closed or has an unescaped quote');
    } else if (v[0] === '[' || v[0] === '{') {
      try {
        JSON.parse(v);
      } catch {
        bad('flow collection is not valid; quote the value');
      }
    } else if (/^[>|]/.test(v)) {
      if (!/^[>|][+-]?[1-9]?[+-]?\s*(?:#.*)?$/.test(v)) bad('block scalar header is not valid');
    } else if (/^[*&!%@`]/.test(v)) {
      bad(`value starts with the YAML indicator "${v[0]}"; quote the value`);
    } else if (v.includes(': ') || / #/.test(v) || v.endsWith(':')) {
      bad('unquoted value contains "colon space", "space hash" or a trailing colon, which YAML rejects; wrap the value in double quotes');
    }
  }
  return problems;
}

export function validate(root) {
  const findings = [];
  const add = (level, code, file, message, hint = '') => findings.push({ level, code, file, message, hint });
  const rootAbs = resolve(root);
  if (!existsSync(rootAbs)) {
    add('error', 'root-missing', '.', `Root ${rootAbs} does not exist.`, 'Pass --root <plugin dir>.');
    return findings;
  }
  const files = walk(rootAbs).map((p) => ({ abs: p, rel: norm(relative(rootAbs, p)) }));
  const textFiles = files.filter((f) => TEXT_EXT.has(extOf(f.abs)) || f.rel === 'LICENSE');

  checkManifests(rootAbs, add);
  checkHooks(rootAbs, add);
  checkSkills(rootAbs, files, add);
  checkAgents(files, add);
  checkEmDash(textFiles, add);
  checkD14(textFiles, add);
  checkScripts(rootAbs, files, add);
  checkPitfalls(rootAbs, add);
  return findings;
}

function readJson(path) {
  const text = readText(path);
  if (text === null) return { missing: true };
  try {
    return { value: JSON.parse(text) };
  } catch (err) {
    return { error: err.message };
  }
}

function checkManifests(root, add) {
  const pj = readJson(join(root, '.claude-plugin', 'plugin.json'));
  if (pj.missing) add('error', 'manifest-missing', '.claude-plugin/plugin.json', 'plugin.json is missing.', 'Create .claude-plugin/plugin.json with at least "name".');
  else if (pj.error) add('error', 'manifest-parse', '.claude-plugin/plugin.json', `plugin.json is not valid JSON: ${pj.error}`);
  else {
    const v = pj.value;
    if (typeof v.name !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.name)) add('error', 'manifest-name', '.claude-plugin/plugin.json', 'plugin.json "name" must be kebab-case.');
    else if (/^(claude|anthropic|anthropics|cc-plugin)-/.test(v.name)) add('error', 'manifest-name', '.claude-plugin/plugin.json', `Plugin name "${v.name}" uses a reserved prefix.`);
    for (const k of Object.keys(v)) {
      if (!PLUGIN_KEYS.has(k)) add('error', 'manifest-key', '.claude-plugin/plugin.json', `Unknown top-level key "${k}" (Claude Code strips it).`, 'Remove the key or use a documented one.');
    }
  }
  const localMjPath = join(root, '.claude-plugin', 'marketplace.json');
  const parentMjPath = join(root, '..', '..', '.claude-plugin', 'marketplace.json');
  const useParentMj = !existsSync(localMjPath) && existsSync(parentMjPath);
  const mjRoot = useParentMj ? resolve(root, '..', '..') : root;
  const mjRel = useParentMj ? '../../.claude-plugin/marketplace.json' : '.claude-plugin/marketplace.json';
  const mj = readJson(useParentMj ? parentMjPath : localMjPath);
  if (mj.missing) add('error', 'manifest-missing', '.claude-plugin/marketplace.json', 'marketplace.json is missing.');
  else if (mj.error) add('error', 'manifest-parse', mjRel, `marketplace.json is not valid JSON: ${mj.error}`);
  else {
    const v = mj.value;
    if (typeof v.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v.name)) add('error', 'manifest-name', mjRel, 'marketplace "name" is missing or has invalid characters.');
    if (!v.owner || typeof v.owner.name !== 'string') add('error', 'manifest-owner', mjRel, 'marketplace "owner.name" is required.');
    for (const k of Object.keys(v)) {
      if (!MARKETPLACE_KEYS.has(k)) add('error', 'manifest-key', mjRel, `Unknown top-level key "${k}".`);
    }
    if (!Array.isArray(v.plugins) || v.plugins.length === 0) add('error', 'manifest-plugins', mjRel, '"plugins" must be a non-empty array.');
    else {
      let matchedSelf = false;
      for (const [i, p] of v.plugins.entries()) {
        const where = `plugins[${i}]`;
        if (!p || typeof p.name !== 'string') {
          add('error', 'manifest-plugins', mjRel, `${where}.name is required.`);
          continue;
        }
        if (typeof p.source === 'string') {
          if (p.source !== '.' && !p.source.startsWith('./')) add('error', 'manifest-source', mjRel, `${where}.source "${p.source}" must start with "./".`);
          else if (p.source.includes('..')) add('error', 'manifest-source', mjRel, `${where}.source must not contain "..".`);
          else if (!existsSync(resolve(mjRoot, p.source))) add('error', 'manifest-source', mjRel, `${where}.source "${p.source}" does not exist.`);
        } else if (!p.source || typeof p.source !== 'object') {
          add('error', 'manifest-source', mjRel, `${where}.source is required.`);
        }
        if (pj.value && p.name === pj.value.name) matchedSelf = true;
        else if (!useParentMj && (!pj.value || p.name !== pj.value.name)) {
          add('error', 'manifest-name-mismatch', mjRel, `${where}.name "${p.name}" differs from plugin.json name.`);
        }
      }
      if (useParentMj && pj.value && !matchedSelf) {
        add('error', 'manifest-name-mismatch', mjRel, `No plugin entry matches plugin.json name "${pj.value.name}".`);
      }
    }
  }
}

function checkHooks(root, add) {
  const path = join(root, 'hooks', 'hooks.json');
  const hj = readJson(path);
  if (hj.missing) {
    add('error', 'hooks-missing', 'hooks/hooks.json', 'hooks/hooks.json is missing.');
    return;
  }
  if (hj.error) {
    add('error', 'hooks-parse', 'hooks/hooks.json', `hooks.json is not valid JSON: ${hj.error}`);
    return;
  }
  const hooks = hj.value && hj.value.hooks;
  if (!hooks || typeof hooks !== 'object') {
    add('error', 'hooks-wrapper', 'hooks/hooks.json', 'hooks.json needs the top-level "hooks" key wrapping the event map.', 'Wrap the event map: { "hooks": { "PreToolUse": [...] } }.');
    return;
  }
  for (const [event, groups] of Object.entries(hooks)) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const h of Array.isArray(group.hooks) ? group.hooks : []) {
        if (h.type !== 'command') continue;
        if (/\.(cmd|bat)$/i.test(String(h.command))) add('error', 'hooks-shim', 'hooks/hooks.json', `${event}: "${h.command}" is a Windows shim.`, 'Use "command": "node" with "args".');
        if (h.command !== 'node' || !Array.isArray(h.args)) {
          add('error', 'hooks-exec-form', 'hooks/hooks.json', `${event}: use exec form ("command": "node" plus "args").`);
          continue;
        }
        for (const a of h.args) {
          const m = /^\$\{CLAUDE_PLUGIN_ROOT\}\/(.+)$/.exec(String(a));
          if (!m) continue;
          if (!existsSync(join(root, ...m[1].split('/')))) add('error', 'hooks-script-missing', 'hooks/hooks.json', `${event}: referenced script ${m[1]} does not exist.`);
        }
        if (!h.args.some((a) => String(a).includes('${CLAUDE_PLUGIN_ROOT}'))) add('error', 'hooks-root-var', 'hooks/hooks.json', `${event}: args must reference \${CLAUDE_PLUGIN_ROOT}.`);
      }
    }
  }
}

const LINK_RE = /\]\(([^)\s]+)\)/g;
const SKILL_DIR_RE = /\$\{CLAUDE_SKILL_DIR\}\/([\w./-]+[\w/])/g;

function stripFences(text) {
  return text.replace(/```[\s\S]*?```/g, '');
}

function checkAgents(files, add) {
  for (const f of files.filter((x) => /^agents\/[^/]+\.md$/.test(x.rel))) {
    const fm = parseFrontmatter(readText(f.abs) ?? '');
    if (!fm) {
      add('error', 'agent-frontmatter', f.rel, 'Agent file must start with "---" on line 1 and close the frontmatter with "---".');
      continue;
    }
    for (const p of frontmatterYamlProblems(fm.lines.slice(1, fm.bodyStart - 1))) add('error', 'frontmatter-yaml', f.rel, `Frontmatter "${p.key}": ${p.message}.`, 'Claude Code parses the frontmatter as strict YAML; quote the value.');
  }
}

function checkSkills(root, files, add) {
  const skillsDir = join(root, 'skills');
  let names = [];
  try {
    names = readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    add('error', 'skills-missing', 'skills', 'skills/ folder is missing.');
    return;
  }
  for (const name of names.sort()) {
    const rel = `skills/${name}/SKILL.md`;
    const abs = join(skillsDir, name, 'SKILL.md');
    const text = readText(abs);
    if (text === null) {
      add('error', 'skill-missing', rel, 'SKILL.md is missing.');
      continue;
    }
    const fm = parseFrontmatter(text);
    if (!fm) {
      add('error', 'skill-frontmatter', rel, 'SKILL.md must start with "---" on line 1 and close the frontmatter with "---".');
      continue;
    }
    const { data } = fm;
    for (const p of frontmatterYamlProblems(fm.lines.slice(1, fm.bodyStart - 1))) add('error', 'frontmatter-yaml', rel, `Frontmatter "${p.key}": ${p.message}.`, 'Claude Code parses the frontmatter as strict YAML; quote the value.');
    if (data.name !== name) add('error', 'skill-name', rel, `Frontmatter name "${data.name}" must equal the folder "${name}".`);
    if (/^(claude|anthropic)-/.test(name)) add('error', 'skill-name-prefix', rel, `Skill name "${name}" must not start with claude- or anthropic-.`);
    if (!data.description) add('error', 'skill-description', rel, 'Frontmatter needs a description.');
    else {
      const total = data.description.length + (data.when_to_use ? data.when_to_use.length : 0);
      if (total > MAX_DESCRIPTION) add('error', 'skill-description-size', rel, `description plus when_to_use is ${total} chars, over ${MAX_DESCRIPTION}.`);
      if (data.description.length < 40) add('warning', 'skill-description-short', rel, 'description is very short; put the key use case first.');
      if (!/[à-ÿ]|\b(para|isso|essa|esse|as regras|do repo|nunca|sem|comando|comandos|agente|proteger|protege|bloquear|bloqueia|fazer|pedir)\b/i.test(data.description)) add('warning', 'skill-triggers-pt', rel, 'description has no Portuguese trigger phrases.');
    }
    const lineCount = text.replace(/\r\n/g, '\n').split('\n').length;
    if (lineCount >= MAX_SKILL_LINES) add('error', 'skill-size', rel, `SKILL.md has ${lineCount} lines; the limit is under ${MAX_SKILL_LINES}.`, 'Move detail to references/ and link it.');
    const body = fm.lines.slice(fm.bodyStart).join('\n');
    const skillRoot = join(skillsDir, name);
    const seen = new Set();
    const check = (target, display) => {
      const clean = target.split('#')[0].split('?')[0];
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      if (!existsSync(resolve(skillRoot, clean))) add('error', 'skill-link', rel, `Link target does not resolve: ${display}`, 'Fix the path or create the file.');
    };
    for (const m of stripFences(body).matchAll(LINK_RE)) {
      const t = m[1];
      if (/^([a-z]+:|#|\/)/i.test(t)) continue;
      check(t, t);
    }
    for (const m of body.matchAll(SKILL_DIR_RE)) check(m[1], '${CLAUDE_SKILL_DIR}/' + m[1]);

    for (const script of topLevelScripts(files, name)) {
      const base = script.split('/').pop();
      if (!text.includes(base)) add('error', 'skill-script-unmentioned', rel, `SKILL.md does not mention script ${base} by name.`, `Add a row for ${base} to the script table.`);
    }
  }
}

function isModuleFile(rel) {
  return /\/(lib|engine|adapters|test|tests|node_modules)\//.test(rel) || /\.test\.mjs$/.test(rel) || !rel.endsWith('.mjs');
}

function topLevelScripts(files, skill) {
  const prefix = `skills/${skill}/scripts/`;
  return files.map((f) => f.rel).filter((r) => r.startsWith(prefix) && r.endsWith('.mjs') && !isModuleFile(r));
}

function checkEmDash(textFiles, add) {
  for (const f of textFiles) {
    const text = readText(f.abs);
    if (text === null) continue;
    const idx = text.indexOf(EM_DASH);
    if (idx === -1) continue;
    const line = text.slice(0, idx).split('\n').length;
    add('error', 'em-dash', `${f.rel}:${line}`, 'Contains the em dash character (U+2014).', 'Use a comma, colon, parentheses or a new sentence.');
  }
}

const PITFALL_PREFIXES = {
  KIT: 'skills/ratchet-gate/scripts/kit/test',
  GUARD: 'skills/agent-guard/scripts/test',
  AUDIT: 'skills/trust-audit/scripts',
  CODIFY: 'skills/codify-correction/scripts',
  TEMPL: 'skills/codify-correction/templates',
  VERIFY: 'skills/pyramid-verify/scripts',
  BURN: 'skills/ratchet-burndown/scripts',
  COV: 'skills/trust-coverage/scripts',
  HOOKS: 'hooks',
  TOOLS: 'tools',
  STACK: 'skills/trust-pyramid/scripts',
};
const PITFALL_REF_RE = /\b(KIT|GUARD|AUDIT|CODIFY|TEMPL|VERIFY|BURN|COV|HOOKS|TOOLS|STACK)\/([\w./-]+\.mjs)/g;

// Every pitfall must name a locking test that exists and contains each quoted case, or state a residual.
function checkPitfalls(root, add) {
  const rel = 'skills/trust-pyramid/references/pitfalls.md';
  const text = readText(join(root, rel));
  if (text === null) return;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let pitfall = '?';
  for (const [i, line] of lines.entries()) {
    const head = /^#### (P\d+)\./.exec(line);
    if (head) pitfall = head[1];
    if (!line.startsWith('- Locking test:')) continue;
    const where = `${rel}:${i + 1}`;
    if (/\bFlag:/.test(line)) add('error', 'pitfall-flag', where, `${pitfall}: unresolved hand-off note in the locking test line.`, 'Verify the control, cite a real test or state a residual, then delete the Flag text.');
    const refs = [...line.matchAll(PITFALL_REF_RE)];
    if (refs.length === 0) {
      if (!/Residual/.test(line)) add('error', 'pitfall-no-test', where, `${pitfall}: no locking test and no stated residual.`, 'Cite a real test or write Residual: and the reason.');
      continue;
    }
    for (const [n, ref] of refs.entries()) {
      const abs = join(root, ...PITFALL_PREFIXES[ref[1]].split('/'), ...ref[2].split('/'));
      const content = existsSync(abs) ? readText(abs) : null;
      if (content === null) {
        add('error', 'pitfall-test-missing', where, `${pitfall}: cited test file ${ref[0]} does not exist.`, 'Cite the real file.');
        continue;
      }
      const end = refs[n + 1]?.index ?? line.length;
      const segment = line.slice(ref.index + ref[0].length, end).split(/Residual:/)[0];
      for (const q of segment.matchAll(/"([^"]+)"/g)) {
        if (!content.includes(q[1])) add('error', 'pitfall-case-missing', where, `${pitfall}: case "${q[1]}" is not in ${ref[0]}.`, 'Quote text that appears in the test file.');
      }
    }
  }
}

const PROJECT_RE = /bidchex|BID-\d+/i;

function checkD14(textFiles, add) {
  for (const f of textFiles) {
    const rel = f.rel;
    if (SELF_EXEMPT(rel) || rel.startsWith('tools/') || rel === 'CHANGELOG.md') continue;
    const inReferences = /^skills\/[^/]+\/references\/[^/]+\.md$/.test(rel);
    if (inReferences && rel.endsWith('worked-example-bidchex.md')) continue;
    const text = readText(f.abs);
    if (text === null) continue;
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    let inOrigin = false;
    for (const [i, line] of lines.entries()) {
      if (rel === 'README.md') {
        const h = /^#{1,6}\s+(.*)$/.exec(line);
        if (h) inOrigin = /origin/i.test(h[1]);
      }
      if (!PROJECT_RE.test(line.replaceAll('worked-example-bidchex.md', ''))) continue;
      if (inReferences && /^\s*(?:[-*]\s+)?(?:\*\*)?Origin:/.test(line)) continue;
      if (rel === 'README.md' && inOrigin) continue;
      const guarded = inReferences || rel === 'README.md' || /(^|\/)(scripts|templates)\//.test(rel) || /SKILL\.md$/.test(rel) || rel.startsWith('.claude-plugin/') || rel.startsWith('hooks/') || rel.startsWith('agents/') || rel === 'AGENTS.md' || rel.startsWith('.github/');
      if (guarded) add('error', 'd14-project-name', `${rel}:${i + 1}`, 'Project-specific name or ticket id outside an allowed place.', 'Make it generic, or move it to an "Origin:" line in a references/*.md file.');
    }
  }
}

const IMPORT_RE = /(?:^|[\s;(])(?:import\s+(?:[\w*{},\s$]+?\s+from\s+)?|import\(|export\s+[\w*{},\s$]+?\s+from\s+)['"]([^'"]+)['"]/gm;
const MARKERS = [
  new RegExp('\\bTO' + 'DO\\b'),
  new RegExp('\\bFIX' + 'ME\\b'),
  new RegExp('\\b(?:test|it|describe)\\.' + 'skip\\b'),
  new RegExp('\\b(?:test|it|describe)\\.' + 'only\\b'),
];

function checkScripts(root, files, add) {
  const mjs = files.filter((f) => f.rel.endsWith('.mjs') && (/^(skills\/[^/]+\/scripts|hooks|tools)\//.test(f.rel)));
  const all = new Map(files.map((f) => [f.rel, f]));
  for (const f of mjs) {
    const rel = f.rel;
    const text = readText(f.abs);
    if (text === null) continue;
    const isSelf = SELF_EXEMPT(rel);
    const isTest = /\.test\.mjs$/.test(rel) || /\/tests?\//.test(rel);
    const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of stripped.matchAll(IMPORT_RE)) {
      const spec = m[1];
      if (spec.startsWith('node:') || spec.startsWith('.') || spec.startsWith('/')) continue;
      add('error', 'script-import', rel, `Imports "${spec}"; only node: modules and relative paths are allowed.`, 'Shipped scripts have zero dependencies.');
    }
    if (!isSelf) {
      for (const [i, line] of text.split('\n').entries()) {
        if (MARKERS.some((re) => re.test(line))) add('error', 'script-false-completion', `${rel}:${i + 1}`, 'Placeholder marker (unfinished work, skip or only) found.', 'Implement it or remove it; a skipped test is not evidence.');
      }
    }
    const isScriptEntry = /^skills\/[^/]+\/scripts\//.test(rel) && !isModuleFile(rel);
    const isHookEntry = /^hooks\/[^/]+\.mjs$/.test(rel) && !isTest;
    const isToolEntry = /^tools\/[^/]+\.mjs$/.test(rel) && !isTest;
    if (isScriptEntry || isHookEntry || isToolEntry) {
      if (!text.startsWith('#!/usr/bin/env node')) add('error', 'script-shebang', rel, 'Script must start with #!/usr/bin/env node.');
      if (!/--help|\bHELP\b|['"]help['"]/.test(text)) add('error', 'script-help', rel, 'Script must handle --help.');
      if (!hasSiblingTest(rel, all, files)) add('warning', 'script-test', rel, 'No sibling or kit test found for this script.');
    }
  }
}

function hasSiblingTest(rel, all, files) {
  const sibling = rel.replace(/\.mjs$/, '.test.mjs');
  if (all.has(sibling)) return true;
  const base = rel.split('/').pop().replace(/\.mjs$/, '');
  const dir = rel.split('/').slice(0, -1).join('/');
  for (const f of files) {
    if (!f.rel.startsWith(`${dir}/`) || !/\/tests?\/[^/]+\.mjs$/.test(f.rel)) continue;
    const t = readText(f.abs);
    if (t && t.includes(base)) return true;
  }
  {
    const scope = rel.startsWith('skills/') ? rel.split('/').slice(0, 4).join('/') : dir;
    for (const f of files) {
      if (!f.rel.startsWith(`${scope}/`) || !/\.test\.mjs$/.test(f.rel)) continue;
      const t = readText(f.abs);
      if (t && t.includes(base)) return true;
    }
  }
  return false;
}

function formatFindings(findings, { fixHints }) {
  const lines = [];
  for (const f of findings) {
    lines.push(`${f.level === 'error' ? 'ERROR  ' : 'warning'} ${f.code} ${f.file}: ${f.message}`);
    if (fixHints && f.hint) lines.push(`        fix: ${f.hint}`);
  }
  return lines.join('\n');
}

export function main(argv) {
  const args = argv.slice(2);
  if (args.includes('--help')) {
    process.stdout.write(HELP);
    return 0;
  }
  const known = new Set(['--json', '--fix-hints', '--root']);
  let root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root') {
      if (!args[i + 1]) {
        process.stderr.write('--root needs a directory\n');
        return 2;
      }
      root = resolve(args[++i]);
    } else if (!known.has(args[i])) {
      process.stderr.write(`Unknown argument ${args[i]}\n${HELP}`);
      return 2;
    }
  }
  const findings = validate(root);
  const errors = findings.filter((f) => f.level === 'error');
  const warnings = findings.filter((f) => f.level === 'warning');
  if (args.includes('--json')) {
    process.stdout.write(JSON.stringify({ root: norm(root), errors: errors.length, warnings: warnings.length, findings }, null, 2) + '\n');
  } else {
    const body = formatFindings(findings, { fixHints: args.includes('--fix-hints') });
    if (body) process.stdout.write(body + '\n');
    process.stdout.write(`validate: ${errors.length} error(s), ${warnings.length} warning(s)\n`);
  }
  return errors.length > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv));
}
