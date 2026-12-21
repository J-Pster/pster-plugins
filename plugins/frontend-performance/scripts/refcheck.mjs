#!/usr/bin/env node
// Zero-dependency docs-vs-code integrity validator for plugins/frontend-performance.
// Enforces 7 checks: dead-link/dead-anchor, missing-skill-path, missing-file-ref,
// unknown-flag, orphan-file, portability-violation, and missing-tests.
//
// Usage:
//   node refcheck.mjs [--root <dir>] [--json] [--strict] [--help]
//
// Exit codes:
//   0 - Clean pass (0 errors; and 0 warnings when --strict)
//   1 - One or more errors (or warnings under --strict)
//   2 - Usage error or invalid --root directory
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA_VERSION = 1;

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'fixtures', 'tests']);
const PERSONAL_PATH_RE = /(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)[A-Za-z0-9._-]+/g;
const MCP_TOOL_RE = /\bmcp__[A-Za-z0-9_-]+/g;
const EXTERNAL_DOC_NAMES = new Set([
  'AGENTS.md',
  'CLAUDE.md',
  'DESIGN.md',
  'GEMINI.md',
  'README.md',
  'SKILL.md',
  'angular.json',
  'package.json',
  'stats.json',
  'customHttp.yml',
  'playwright.config.ts',
  'tsconfig.json',
  'perf-scan.config.json',
  'perf-baseline.json',
  'perf-allowlist.json',
  'vitals-budget.json',
  'chunk-baseline.json',
  'auth.json',
  'before.json',
  'after.json',
  'before-bundle.json',
  'after-bundle.json',
  'runtime-report.json',
  'version.json',
]);

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/');
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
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
  const rel = toPosix(relative(root, file));
  const m = /^(skills\/[^/]+)\//.exec(rel);
  return m ? join(root, m[1]) : null;
}

function maskFencedCodeBlocks(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  let inFence = false;
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
        inFence = !inFence;
        return '';
      }
      return inFence ? '' : line;
    })
    .join('\n');
}

function headingSlugs(mdPath) {
  const src = maskFencedCodeBlocks(readFileSync(mdPath, 'utf8'));
  const slugs = new Set();
  for (const m of src.matchAll(/^#{1,6}\s+(.+)$/gm)) {
    const slug = m[1]
      .replace(/[`*_~]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .replace(/\s+/g, '-');
    if (slug) slugs.add(slug);
  }
  return slugs;
}

/**
 * Extract all CLI `--<flag>` tokens accepted by a script by inspecting its flag parsers.
 */
export function extractScriptFlags(scriptPath) {
  const src = readFileSync(scriptPath, 'utf8');
  const flags = new Set();

  // Direct comparisons, includes, switch cases: arg === '--foo', flag === '--foo', case '--foo':
  for (const m of src.matchAll(
    /(?:(?:arg|flag|opt|token)\s*===\s*|(?:args|argv)\.(?:includes|indexOf)\(\s*|case\s+)['"](--[a-z0-9-]+)['"]/g
  )) {
    flags.add(m[1]);
  }

  // Flag set declarations: new Set(['--foo', '--bar', ...])
  for (const m of src.matchAll(/\b(?:valueFlags|boolFlags|validFlags|flags)\s*=\s*new\s+Set\s*\(\s*\[([\s\S]*?)\]\s*\)/g)) {
    for (const fm of m[1].matchAll(/['"](--[a-z0-9-]+)['"]/g)) {
      flags.add(fm[1]);
    }
  }

  return flags;
}

function buildLogicalLines(src) {
  const rawLines = src.replace(/\r\n/g, '\n').split('\n');
  const logical = [];
  let i = 0;
  while (i < rawLines.length) {
    const startLine = i + 1;
    let text = rawLines[i];
    while (text.trimEnd().endsWith('\\') && i + 1 < rawLines.length) {
      text = text.trimEnd().slice(0, -1) + ' ' + rawLines[i + 1].trim();
      i += 1;
    }
    logical.push({ lineNum: startLine, text });
    i += 1;
  }
  return logical;
}

function collectNestedDirs(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(full);
      collectNestedDirs(full, out);
    }
  }
  return out;
}

export function checkPluginRefs(root = PLUGIN_ROOT) {
  const absRoot = resolve(root);
  const repoRoot = resolve(absRoot, '..', '..');
  const pluginDirName = basename(absRoot);
  const files = walk(absRoot);
  const mdFiles = files.filter((f) => f.endsWith('.md'));
  const scriptFiles = files.filter((f) => /\.(?:mjs|cjs)$/i.test(f));
  const templateFiles = files.filter((f) => toPosix(relative(absRoot, f)).includes('/templates/'));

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
    const relFile = toPosix(relative(absRoot, file));
    findings.push({ level, file: relFile || '.', line, rule, message });
  };

  for (const f of mdFiles) {
    const raw = readFileSync(f, 'utf8');
    const src = raw.replace(/\r\n/g, '\n');
    const noFences = maskFencedCodeBlocks(src);
    const skillDir = skillDirOf(f, absRoot);
    const isNotice = basename(f) === 'NOTICE.md';
    const relFromRoot = toPosix(relative(absRoot, f));
    const inReferencesDir = skillDir
      ? resolve(f).startsWith(resolve(skillDir, 'references') + sep)
      : false;

    // -----------------------------------------------------------------------
    // Check 1: dead-link (error) & dead-anchor (warn)
    // -----------------------------------------------------------------------
    for (const m of noFences.matchAll(/\]\(([^)\s]+)\)/g)) {
      const linkTarget = m[1];
      if (/^(?:https?:|mailto:|file:)/i.test(linkTarget)) continue;

      if (linkTarget.startsWith('#')) {
        const frag = linkTarget.slice(1).toLowerCase();
        if (frag && !headingSlugs(f).has(frag)) {
          add('warn', f, lineAt(noFences, m.index), 'dead-anchor', `Heading anchor "#${frag}" not found in "${relFromRoot}".`);
        }
        continue;
      }

      const [targetPath, fragment] = linkTarget.split('#');
      if (!targetPath) continue;
      const resolved = resolve(dirname(f), targetPath);
      if (!existsSync(resolved)) {
        add('error', f, lineAt(noFences, m.index), 'dead-link', `Relative link "${linkTarget}" does not exist on disk.`);
        continue;
      }
      if (fragment && resolved.endsWith('.md') && !headingSlugs(resolved).has(fragment.toLowerCase())) {
        add('warn', f, lineAt(noFences, m.index), 'dead-anchor', `Heading anchor "#${fragment}" not found in "${targetPath}".`);
      }

      // Portability: ban ref-to-ref markdown links inside references/*.md
      if (inReferencesDir && skillDir) {
        const refsPrefix = resolve(skillDir, 'references') + sep;
        if (resolved !== resolve(f) && resolved.startsWith(refsPrefix)) {
          add(
            'error',
            f,
            lineAt(noFences, m.index),
            'portability-violation',
            `Reference file links directly to another reference "${toPosix(relative(skillDir, resolved))}"; route through SKILL.md.`
          );
        }
      }
    }

    // -----------------------------------------------------------------------
    // Check 6 (part A): portability-violation across all markdown files
    // -----------------------------------------------------------------------
    const lines = src.split('\n');
    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineText = lines[idx];
      const lineNum = idx + 1;

      if (lineText.includes('\u2014')) {
        add('error', f, lineNum, 'portability-violation', 'Contains em dash (U+2014); use hyphen (-) or colon (:).');
      }

      MCP_TOOL_RE.lastIndex = 0;
      let mm;
      while ((mm = MCP_TOOL_RE.exec(lineText)) !== null) {
        add('error', f, lineNum, 'portability-violation', `Contains Claude-only MCP tool name "${mm[0]}"; describe the action in plain words.`);
      }

      if (lineText.includes('CLAUDE_PLUGIN_ROOT')) {
        add('error', f, lineNum, 'portability-violation', 'Contains CLAUDE_PLUGIN_ROOT; use ${CLAUDE_SKILL_DIR} instead.');
      }

      PERSONAL_PATH_RE.lastIndex = 0;
      let pm;
      while ((pm = PERSONAL_PATH_RE.exec(lineText)) !== null) {
        add('error', f, lineNum, 'portability-violation', `Contains hardcoded personal path "${pm[0]}".`);
      }

      // Ban textual/backticked ref-to-ref citations inside references/*.md
      if (inReferencesDir && skillDir) {
        const refsPrefix = resolve(skillDir, 'references') + sep;
        for (const rm of lineText.matchAll(/\breferences\/([A-Za-z0-9_.-]+\.md)\b/g)) {
          const target = resolve(skillDir, 'references', rm[1]);
          if (target !== resolve(f) && target.startsWith(refsPrefix)) {
            add(
              'error',
              f,
              lineNum,
              'portability-violation',
              `Reference file cites another reference "references/${rm[1]}"; route through SKILL.md.`
            );
          }
        }
      }
    }

    if (basename(f) === 'SKILL.md' && src.includes('${CLAUDE_SKILL_DIR}') && !src.includes('**Paths:**')) {
      add(
        'error',
        f,
        1,
        'portability-violation',
        'SKILL.md uses ${CLAUDE_SKILL_DIR} without the required "**Paths:**" portability note.'
      );
    }

    if (isNotice) continue;

    // -----------------------------------------------------------------------
    // Check 2: missing-skill-path (${CLAUDE_SKILL_DIR}/...)
    // -----------------------------------------------------------------------
    for (const m of src.matchAll(/\$\{CLAUDE_SKILL_DIR\}\/([^\s"'`)\]}<>]+)/g)) {
      let relTarget = m[1].split('#')[0].split('?')[0].replace(/[.,;:]+$/, '');
      if (!relTarget || relTarget.includes('*') || relTarget.includes('...')) continue;
      const baseDir = skillDir || dirname(f);
      const resolved = resolve(baseDir, relTarget);
      if (!existsSync(resolved)) {
        add(
          'error',
          f,
          lineAt(src, m.index),
          'missing-skill-path',
          `"${m[0]}" resolves to missing path "${toPosix(relative(absRoot, resolved))}".`
        );
      }
    }

    // -----------------------------------------------------------------------
    // Check 3: missing-file-ref (backticked paths & filenames)
    // -----------------------------------------------------------------------
    for (const m of noFences.matchAll(/`((?:references|scripts|templates)\/[^`\s*<>]+)`/g)) {
      const relTarget = m[1].split('#')[0].split('?')[0].replace(/\/$/, '');
      if (!relTarget || relTarget.includes('...') || relTarget.includes('$')) continue;
      if (relTarget === 'scripts/sync-local.mjs') {
        if (!existsSync(join(repoRoot, relTarget)) && !existsSync(join(absRoot, relTarget))) {
          add('error', f, lineAt(noFences, m.index), 'missing-file-ref', `Referenced path "${relTarget}" does not exist.`);
        }
        continue;
      }
      const candidates = [
        skillDir ? resolve(skillDir, relTarget) : null,
        resolve(dirname(f), relTarget),
        resolve(absRoot, relTarget),
      ].filter(Boolean);
      if (!candidates.some((c) => existsSync(c))) {
        add('error', f, lineAt(noFences, m.index), 'missing-file-ref', `Referenced path "${relTarget}" does not exist.`);
      }
    }

    // Repo-qualified plugins/<pluginDirName>/... paths
    const pluginQualifiedRe = new RegExp(
      `\\bplugins/${pluginDirName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/([A-Za-z0-9_./-]+\\.(?:md|mjs|cjs|json))`,
      'g'
    );
    for (const m of src.matchAll(pluginQualifiedRe)) {
      const relTarget = m[1];
      if (relTarget.includes('*')) continue;
      const resolved = resolve(absRoot, relTarget);
      if (!existsSync(resolved)) {
        add(
          'error',
          f,
          lineAt(src, m.index),
          'missing-file-ref',
          `Path "plugins/${pluginDirName}/${relTarget}" does not exist.`
        );
      }
    }

    // Backticked .md / .mjs / .cjs / .example.json filenames (outside code fences)
    for (const m of noFences.matchAll(/`([A-Za-z0-9_./-]+\.(?:md|mjs|cjs|example\.json))`/g)) {
      const name = m[1];
      if (name.includes('<') || name.includes('*') || name.includes('...') || name.startsWith('http')) continue;
      const base = basename(name);
      if (EXTERNAL_DOC_NAMES.has(base)) continue;
      if (name === 'scripts/sync-local.mjs') continue;
      const candidates = [
        resolve(dirname(f), name),
        skillDir ? resolve(skillDir, name) : null,
        resolve(absRoot, name),
        ...(scriptsByName.get(base) || []),
        ...mdFiles.filter((p) => basename(p) === base),
        ...templateFiles.filter((p) => basename(p) === base),
      ].filter(Boolean);
      if (!candidates.some((c) => existsSync(c))) {
        add('error', f, lineAt(noFences, m.index), 'missing-file-ref', `Mentioned file "${name}" does not exist.`);
      }
    }

    // -----------------------------------------------------------------------
    // Check 4: unknown-flag (CLI flags documented on script command lines)
    // -----------------------------------------------------------------------
    const logicalLines = buildLogicalLines(src);
    for (const { lineNum, text } of logicalLines) {
      if (/^\s*#/.test(text)) continue;
      for (const [scriptName, paths] of scriptsByName.entries()) {
        if (!text.includes(scriptName)) continue;
        // Split into shell command segments so multi-command lines are checked accurately
        const segments = text.split(/&&|\|\||;|\|/);
        for (const seg of segments) {
          const idx = seg.indexOf(scriptName);
          if (idx === -1) continue;
          const cmdPart = seg.slice(idx + scriptName.length);
          const targetScript = (skillDir && paths.find((p) => p.startsWith(skillDir + sep))) || paths[0];
          const validFlags = flagsByScript.get(targetScript) || new Set();
          for (const fm of cmdPart.matchAll(/(?:^|[\s[\]"'`])(--[a-z0-9-]+)(?:=|\b)/g)) {
            const flag = fm[1];
            if (!validFlags.has(flag)) {
              add(
                'error',
                f,
                lineNum,
                'unknown-flag',
                `Flag "${flag}" documented for ${scriptName} is not handled by ${toPosix(relative(absRoot, targetScript))}.`
              );
            }
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Check 5 & Check 6 (part B): orphan-file + references/ subdirectory ban
  // -------------------------------------------------------------------------
  const skillsDir = join(absRoot, 'skills');
  const requiredTestTargets = [];

  if (existsSync(skillsDir) && statSync(skillsDir).isDirectory()) {
    for (const skillName of readdirSync(skillsDir).sort()) {
      const sDir = join(skillsDir, skillName);
      if (!statSync(sDir).isDirectory()) continue;

      const refsDir = join(sDir, 'references');
      for (const nested of collectNestedDirs(refsDir)) {
        add(
          'error',
          nested,
          1,
          'portability-violation',
          `Nested subdirectory "${toPosix(relative(sDir, nested))}" under references/; keep references/ flat (1 level deep).`
        );
      }

      const skillMdPath = join(sDir, 'SKILL.md');
      if (existsSync(skillMdPath)) {
        const skillMd = readFileSync(skillMdPath, 'utf8');
        for (const sub of ['references', 'scripts', 'templates']) {
          const subPath = join(sDir, sub);
          if (!existsSync(subPath) || !statSync(subPath).isDirectory()) continue;
          const localFiles = walk(subPath);
          for (const lf of localFiles) {
            const rel = toPosix(relative(sDir, lf));
            const base = basename(lf);
            if (!skillMd.includes(rel) && !skillMd.includes(base)) {
              add(
                'warn',
                lf,
                1,
                'orphan-file',
                `"${rel}" is never referenced from skills/${skillName}/SKILL.md.`
              );
            }
          }
        }
      }

      const skillScriptsDir = join(sDir, 'scripts');
      if (existsSync(skillScriptsDir) && statSync(skillScriptsDir).isDirectory()) {
        for (const sf of walk(skillScriptsDir)) {
          if (sf.endsWith('.mjs')) requiredTestTargets.push(sf);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Check 7: missing-tests (every skill script + plugin scripts/refcheck.mjs)
  // -------------------------------------------------------------------------
  const pluginRefcheckPath = join(absRoot, 'scripts', 'refcheck.mjs');
  if (existsSync(pluginRefcheckPath)) {
    requiredTestTargets.push(pluginRefcheckPath);
  }

  const testsDir = join(absRoot, 'tests');
  for (const scriptPath of requiredTestTargets) {
    const stem = basename(scriptPath, extname(scriptPath));
    const expectedTest = join(testsDir, `${stem}.test.mjs`);
    if (!existsSync(expectedTest)) {
      add(
        'error',
        scriptPath,
        1,
        'missing-tests',
        `Script "${toPosix(relative(absRoot, scriptPath))}" is missing test suite "tests/${stem}.test.mjs".`
      );
    }
  }

  const errors = findings.filter((x) => x.level === 'error').length;
  const warnings = findings.filter((x) => x.level === 'warn').length;
  return {
    schemaVersion: SCHEMA_VERSION,
    tool: 'refcheck',
    root: toPosix(absRoot),
    checkedMarkdown: mdFiles.length,
    checkedScripts: scriptFiles.length,
    errors,
    warnings,
    findings,
  };
}

export function getHelpText() {
  return `Usage: node refcheck.mjs [options]

Validate markdown links, skill paths, file references, CLI flags, orphan files,
portability constraints, and script test coverage for a plugin directory.

Options:
  --root <dir>   Plugin root directory to inspect (default: parent of scripts/)
  --json         Emit structured JSON report (schemaVersion: 1)
  --strict       Treat warnings as failures (exit 1)
  --help         Show this help message

Exit codes:
  0  Clean pass (0 errors; and 0 warnings under --strict)
  1  Integrity check failure
  2  Usage error or invalid --root path
`;
}

export function parseArgs(argv) {
  const opts = { root: PLUGIN_ROOT, json: false, strict: false, help: false, error: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      return opts;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--strict') {
      opts.strict = true;
    } else if (arg === '--root') {
      const val = argv[++i];
      if (!val || val.startsWith('--')) {
        opts.error = 'Flag --root requires a directory path.';
        return opts;
      }
      opts.root = resolve(val);
    } else {
      opts.error = `Unknown argument: ${arg}`;
      return opts;
    }
  }
  return opts;
}

export function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  const self = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === realpathSync(self);
  } catch {
    return resolve(entry) === resolve(self);
  }
}

if (isMainModule()) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(getHelpText());
    process.exitCode = 0;
  } else if (opts.error) {
    if (opts.json) {
      process.stdout.write(
        `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, tool: 'refcheck', error: opts.error, exitCode: 2 }, null, 2)}\n`
      );
    } else {
      process.stderr.write(`refcheck usage error: ${opts.error}\nRun with --help for usage.\n`);
    }
    process.exitCode = 2;
  } else if (!existsSync(opts.root) || !statSync(opts.root).isDirectory()) {
    const msg = `Plugin root directory not found: ${opts.root}`;
    if (opts.json) {
      process.stdout.write(
        `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, tool: 'refcheck', error: msg, exitCode: 2 }, null, 2)}\n`
      );
    } else {
      process.stderr.write(`refcheck error: ${msg}\n`);
    }
    process.exitCode = 2;
  } else {
    const result = checkPluginRefs(opts.root);
    const failCount = opts.strict ? result.errors + result.warnings : result.errors;
    const exitCode = failCount > 0 ? 1 : 0;

    if (opts.json) {
      process.stdout.write(`${JSON.stringify({ ...result, exitCode }, null, 2)}\n`);
    } else {
      for (const f of result.findings) {
        process.stdout.write(
          `${f.level === 'error' ? 'ERROR' : 'WARN '} ${f.file}:${f.line} [${f.rule}] ${f.message}\n`
        );
      }
      process.stdout.write(
        `refcheck: ${result.errors} error(s), ${result.warnings} warning(s) across ${result.checkedMarkdown} markdown files and ${result.checkedScripts} scripts\n`
      );
    }
    process.exitCode = exitCode;
  }
}
