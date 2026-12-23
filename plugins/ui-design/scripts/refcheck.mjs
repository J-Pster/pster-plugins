#!/usr/bin/env node
// Zero-dependency docs-vs-code integrity validator for plugins/ui-design.
// Verifies relative markdown links, skill reference/script paths, and CLI flags
// mentioned in SKILL.md, references/*.md, and README.md against files on disk.
//
// Usage:
//   node refcheck.mjs [--root <dir>] [--json] [--strict]
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'fixtures', 'tests']);
const EXTERNAL_DOC_NAMES = new Set([
  'DESIGN.md',
  'PRODUCT.md',
  'STYLEGUIDE.md',
  'UI_CONTRACT.md',
  'CLAUDE.md',
  'AGENTS.md',
  'shifts.config.cjs',
  'report.md',
  'report.json',
  'ios.md',
  'android.md',
]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function lineAt(src, idx) {
  return src.slice(0, Math.max(0, idx)).split('\n').length;
}

function skillDirOf(file, root) {
  const rel = relative(root, file).replaceAll('\\', '/');
  const m = /^(skills\/[^/]+)\//.exec(rel);
  return m ? join(root, m[1]) : null;
}

function extractScriptFlags(scriptPath) {
  const src = readFileSync(scriptPath, 'utf8');
  const flags = new Set();
  if (scriptPath.endsWith('.py')) {
    for (const m of src.matchAll(/add_argument\([^)]*['"](--[a-z0-9-]+)['"]/g)) {
      flags.add(m[1]);
    }
    return flags;
  }
  for (const m of src.matchAll(/(?:arg\s*===\s*|args\.includes\(\s*)['"](--[a-z0-9-]+)['"]/g)) {
    flags.add(m[1]);
  }
  return flags;
}

function headingSlugs(mdPath) {
  const src = readFileSync(mdPath, 'utf8');
  const slugs = new Set();
  const seen = new Map();
  let inFence = false;
  for (const line of src.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (!m) continue;
    const base = m[1]
      .replace(/[`*_~]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/ /g, '-');
    if (!base) continue;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    slugs.add(count === 0 ? base : `${base}-${count}`);
  }
  return slugs;
}

export function checkPluginRefs(root = PLUGIN_ROOT) {
  const repoRoot = resolve(root, '..', '..');
  const files = walk(root);
  const mdFiles = files.filter((f) => f.endsWith('.md'));
  const scriptFiles = files.filter((f) => /\.(?:mjs|cjs|py)$/i.test(f));
  const slugCache = new Map();
  const getSlugs = (mdPath) => {
    if (!slugCache.has(mdPath)) slugCache.set(mdPath, headingSlugs(mdPath));
    return slugCache.get(mdPath);
  };

  const scriptsByName = new Map();
  const flagsByScript = new Map();
  for (const s of scriptFiles) {
    const base = basename(s);
    if (!scriptsByName.has(base)) scriptsByName.set(base, []);
    scriptsByName.get(base).push(s);
    flagsByScript.set(s, extractScriptFlags(s));
  }

  const findings = [];
  const add = (level, file, line, rule, message) => {
    findings.push({ level, file: relative(root, file).replaceAll('\\', '/'), line, rule, message });
  };

  for (const f of mdFiles) {
    const src = readFileSync(f, 'utf8');
    const skillDir = skillDirOf(f, root);
    const isNotice = basename(f) === 'NOTICE.md';

    // 1. Markdown relative links & same-file anchors: [text](path#anchor) / [text](#anchor)
    for (const m of src.matchAll(/\]\(([^)\s]+)\)/g)) {
      const raw = m[1];
      if (/^(?:https?:|mailto:|file:)/i.test(raw)) continue;
      if (raw.startsWith('#')) {
        const fragment = raw.slice(1);
        if (fragment && !getSlugs(f).has(fragment.toLowerCase())) {
          add('warn', f, lineAt(src, m.index), 'dead-anchor', `Heading anchor "#${fragment}" not found in "${basename(f)}".`);
        }
        continue;
      }
      const [targetPath, fragment] = raw.split('#');
      if (!targetPath) continue;
      const resolved = resolve(dirname(f), targetPath);
      if (!existsSync(resolved)) {
        add('error', f, lineAt(src, m.index), 'dead-link', `Relative link "${raw}" does not exist on disk.`);
        continue;
      }
      if (fragment && resolved.endsWith('.md') && !getSlugs(resolved).has(fragment.toLowerCase())) {
        add('warn', f, lineAt(src, m.index), 'dead-anchor', `Heading anchor "#${fragment}" not found in "${targetPath}".`);
      }
    }

    if (isNotice) continue;

    // 2. Explicit ${CLAUDE_SKILL_DIR}/... paths
    for (const m of src.matchAll(/\$\{CLAUDE_SKILL_DIR\}\/([^\s"'`)\]}]+)/g)) {
      const relTarget = m[1];
      const baseDir = skillDir || dirname(f);
      const resolved = resolve(baseDir, relTarget);
      if (!existsSync(resolved)) {
        add('error', f, lineAt(src, m.index), 'missing-skill-path', `"${m[0]}" resolves to missing path "${relative(root, resolved)}".`);
      }
    }

    // 3. Relative references/... and scripts/... paths (outside ${CLAUDE_SKILL_DIR}/ and repo-root scripts/sync-local.mjs)
    for (const m of src.matchAll(/`((?:references|scripts)\/[^`\s*<>]+)`/g)) {
      const relTarget = m[1];
      if (relTarget === 'scripts/sync-local.mjs') {
        if (!existsSync(join(repoRoot, relTarget)) && !existsSync(join(root, relTarget))) {
          add('error', f, lineAt(src, m.index), 'missing-path', `Referenced path "${relTarget}" does not exist.`);
        }
        continue;
      }
      const candidates = [
        skillDir ? resolve(skillDir, relTarget) : null,
        resolve(dirname(f), relTarget),
        resolve(root, relTarget),
      ].filter(Boolean);
      if (!candidates.some((c) => existsSync(c))) {
        add('error', f, lineAt(src, m.index), 'missing-ref', `Referenced path "${relTarget}" does not exist.`);
      }
    }

    // 4. Repo-qualified plugins/ui-design/... paths
    for (const m of src.matchAll(/\bplugins\/ui-design\/([A-Za-z0-9_./-]+\.(?:md|mjs|cjs|py))/g)) {
      const resolved = resolve(root, m[1]);
      if (!existsSync(resolved)) {
        add('error', f, lineAt(src, m.index), 'missing-plugin-path', `Path "plugins/ui-design/${m[1]}" does not exist.`);
      }
    }

    // 5. Backticked .md / .mjs / .cjs / .py filenames
    for (const m of src.matchAll(/`([A-Za-z0-9_./-]+\.(?:md|mjs|cjs|py))`/g)) {
      const name = m[1];
      if (name.includes('<') || name.includes('*') || name.startsWith('http')) continue;
      const base = basename(name);
      if (EXTERNAL_DOC_NAMES.has(base)) continue;
      if (name === 'scripts/sync-local.mjs') continue;
      const candidates = [
        resolve(dirname(f), name),
        skillDir ? resolve(skillDir, name) : null,
        resolve(root, name),
        ...(scriptsByName.get(base) || []),
        ...mdFiles.filter((p) => basename(p) === base),
      ].filter(Boolean);
      if (!candidates.some((c) => existsSync(c))) {
        add('error', f, lineAt(src, m.index), 'missing-file', `Mentioned file "${name}" does not exist.`);
      }
    }

    // 6. CLI flags on script invocations (supports trailing `\` line continuations)
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*#/.test(line)) continue;
      for (const [scriptName, paths] of scriptsByName.entries()) {
        if (!line.includes(scriptName)) continue;
        let combined = line;
        let j = i;
        while (/\\\s*$/.test(combined) && j + 1 < lines.length) {
          combined = combined.replace(/\\\s*$/, ' ') + lines[j + 1];
          j += 1;
        }
        // Extract the slice starting from scriptName to end of command segment
        const after = combined.slice(combined.indexOf(scriptName) + scriptName.length);
        const cmdPart = after.split(/&&|\|\||;/)[0];
        const targetScript =
          (skillDir && paths.find((p) => p.startsWith(skillDir))) || paths[0];
        const validFlags = flagsByScript.get(targetScript) || new Set();
        for (const fm of cmdPart.matchAll(/(?:^|[\s[\]"'])(--[a-z0-9-]+)\b/g)) {
          const flag = fm[1];
          if (!validFlags.has(flag)) {
            add(
              'error',
              f,
              i + 1,
              'unknown-flag',
              `Flag "${flag}" documented for ${scriptName} does not exist in ${relative(root, targetScript)}.`
            );
          }
        }
      }
    }
  }

  // 7. Orphan check: every skill reference and script should be mentioned in its SKILL.md
  const skillsDir = join(root, 'skills');
  if (existsSync(skillsDir)) {
    for (const skillName of readdirSync(skillsDir)) {
      const sDir = join(skillsDir, skillName);
      if (!statSync(sDir).isDirectory()) continue;
      const skillMdPath = join(sDir, 'SKILL.md');
      if (!existsSync(skillMdPath)) continue;
      const skillMd = readFileSync(skillMdPath, 'utf8');
      const localFiles = walk(sDir).filter((p) => p !== skillMdPath && /\.(?:md|mjs|cjs|py)$/i.test(p));
      const allDocs = localFiles.filter((p) => p.endsWith('.md')).map((p) => readFileSync(p, 'utf8')).join('\n') + '\n' + skillMd;
      for (const lf of localFiles) {
        const rel = relative(sDir, lf).replaceAll('\\', '/');
        if (!allDocs.includes(rel) && !skillMd.includes(basename(lf))) {
          add('warn', lf, 1, 'orphan-file', `"${rel}" is never referenced from skills/${skillName}/SKILL.md.`);
        }
      }
    }
  }

  const errors = findings.filter((x) => x.level === 'error').length;
  const warnings = findings.filter((x) => x.level === 'warn').length;
  return { checkedMarkdown: mdFiles.length, checkedScripts: scriptFiles.length, errors, warnings, findings };
}

function parseArgs(argv) {
  const opts = { root: PLUGIN_ROOT, json: false, strict: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--root') opts.root = resolve(argv[++i]);
  }
  return opts;
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  const self = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === realpathSync(self);
  } catch {
    return resolve(entry) === self;
  }
}

if (isMainModule()) {
  const opts = parseArgs(process.argv.slice(2));
  const result = checkPluginRefs(opts.root);
  const failCount = opts.strict ? result.errors + result.warnings : result.errors;

  if (opts.json) {
    console.log(JSON.stringify({ ...result, exitCode: failCount > 0 ? 1 : 0 }, null, 2));
  } else {
    for (const f of result.findings) {
      console.log(`${f.level === 'error' ? 'ERROR' : 'WARN '} ${f.file}:${f.line} [${f.rule}] ${f.message}`);
    }
    console.log(
      `refcheck: ${result.errors} error(s), ${result.warnings} warning(s) across ${result.checkedMarkdown} markdown files and ${result.checkedScripts} scripts`
    );
  }
  process.exitCode = failCount > 0 ? 1 : 0;
}
