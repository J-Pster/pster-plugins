#!/usr/bin/env node
// detect-stack: read-only probe of a folder (one repo or several repos side by side).
// Reports languages, package managers, linters, boundary tools, tests, migrations, CI,
// git hook wiring, Claude hooks and any existing .trust-pyramid/ state, plus the kit adapters
// and hook mechanism that fit each repo. Node built-ins only. Exit 0 ok, 2 setup error.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const USAGE = `Usage: detect-stack.mjs [--root <dir>] [--json] [--help]

Probe a folder and report, per git repo found (root, then children up to depth 3):
languages, package manager, linters, boundary tools, tests, migrations, CI, git hook
wiring, Claude hooks, existing .trust-pyramid/ state, recommended kit adapters and
recommended hook mechanism.

  --root <dir>   folder to probe (default: current directory)
  --json         print machine-readable JSON (default: a short table)
  --help         print this text

Exit codes: 0 ok, 2 setup error (bad flag, missing folder). Read-only: writes nothing.`;

const IGNORE_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'target', 'vendor', '__pycache__', 'venv', '.venv', '.terraform', '.next']);
const KEEP_DOT_DIRS = new Set(['.github', '.husky', '.githooks', '.circleci', '.claude', '.trust-pyramid', '.semgrep']);
const MAX_FILES = 4000;

const posix = (p) => p.split(path.sep).join('/');

export function isRepoDir(dir) {
  return fs.existsSync(path.join(dir, '.git'));
}

export function findRepos(root, maxDepth = 3) {
  if (isRepoDir(root)) return [root];
  const found = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name === '.git' || e.name.startsWith('.') || IGNORE_DIRS.has(e.name)) continue;
      const child = path.join(dir, e.name);
      if (isRepoDir(child)) found.push(child);
      else walk(child, depth + 1);
    }
  };
  walk(root, 1);
  return found.sort();
}

function listFiles(dir, maxDepth = 3) {
  const out = [];
  const walk = (cur, depth) => {
    if (out.length >= MAX_FILES) return;
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= MAX_FILES) return;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) {
        if (e.name === '.git' || IGNORE_DIRS.has(e.name)) continue;
        if (e.name.startsWith('.') && !KEEP_DOT_DIRS.has(e.name)) continue;
        out.push(posix(path.relative(dir, full)) + '/');
        if (depth < maxDepth) walk(full, depth + 1);
      } else {
        out.push(posix(path.relative(dir, full)));
      }
    }
  };
  walk(dir, 1);
  return out;
}

function readText(dir, rel) {
  try {
    return fs.readFileSync(path.join(dir, rel), 'utf8');
  } catch {
    return '';
  }
}

function readJson(dir, rel, warnings) {
  const text = readText(dir, rel);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (err) {
    warnings.push(`${rel}: not valid JSON (${err.message}); ignored`);
    return null;
  }
}

function git(dir, args) {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function detectHooks(dir, files, deps) {
  const hooksPath = git(dir, ['config', '--get', 'core.hooksPath']);
  const present = [];
  if (files.includes('.husky/') || deps.has('husky')) present.push('husky');
  if (files.includes('.githooks/')) present.push('githooks');
  if (files.includes('.pre-commit-config.yaml')) present.push('pre-commit');
  if (files.some((f) => /^lefthook\.(ya?ml|json)$/.test(f)) || deps.has('lefthook')) present.push('lefthook');
  const mechanism = present[0] ?? 'none';
  const norm = hooksPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const preCommit = git(dir, ['rev-parse', '--git-path', 'hooks/pre-commit']);
  let installed = '';
  if (preCommit) {
    try {
      installed = fs.readFileSync(path.resolve(dir, preCommit), 'utf8');
    } catch {
      installed = '';
    }
  }
  let wired = false;
  if (mechanism === 'husky') wired = /(^|\/)\.husky(\/_)?$/.test(norm);
  else if (mechanism === 'githooks') wired = /(^|\/)\.githooks$/.test(norm);
  else if (mechanism === 'pre-commit') wired = /pre-commit/.test(installed);
  else if (mechanism === 'lefthook') wired = /lefthook/.test(installed);
  return { mechanism, present, wired, hooksPath: hooksPath || null };
}

function detectClaude(dir, files, warnings) {
  const settingsFiles = files.filter((f) => /^\.claude\/settings[^/]*\.json$/.test(f)).sort();
  const events = new Set();
  for (const rel of settingsFiles) {
    const json = readJson(dir, rel, warnings);
    if (json && json.hooks && typeof json.hooks === 'object') for (const k of Object.keys(json.hooks)) events.add(k);
  }
  return { settingsFiles, hookEvents: [...events].sort() };
}

export function recommendAdapters(info) {
  const adapters = [];
  const notes = {};
  const add = (name, why) => {
    if (!adapters.includes(name)) adapters.push(name);
    notes[name] = why;
  };
  const js = info.languages.includes('typescript') || info.languages.includes('javascript');
  if (js && info.linters.includes('eslint')) add('eslint', 'eslint config found');
  if (js && info.linters.includes('oxlint')) add('oxlint', 'oxlint config found');
  if (info.linters.includes('ruff')) add('sarif', 'ruff-json output of ruff');
  if (info.linters.includes('golangci')) add('sarif', 'golangci-json output of golangci-lint');
  if (info.linters.includes('stylelint')) add('stylelint', 'stylelint config found');
  if (info.boundaryTools.includes('depcruise')) add('depcruise', 'dependency-cruiser config found');
  const hasCoveringLinter = adapters.some((a) => a !== 'depcruise' && a !== 'stylelint');
  if (!hasCoveringLinter && info.languages.length > 0) {
    add('sarif', 'no first-class adapter for this stack: wrap an existing tool that emits SARIF or JSON');
  }
  add('pattern', 'text and regex rules in any file type');
  return { adapters, notes };
}

export function detectRepo(dir, rootDir) {
  const warnings = [];
  const files = listFiles(dir, 3);
  const baseNames = files.filter((f) => !f.endsWith('/')).map((f) => f.split('/').pop());
  const hasName = (re) => baseNames.some((n) => re.test(n));
  const hasPath = (re) => files.some((f) => re.test(f));

  const pkgRels = files.filter((f) => /(^|\/)package\.json$/.test(f)).slice(0, 40);
  const deps = new Set();
  const scriptLines = [];
  for (const rel of pkgRels) {
    const pkg = readJson(dir, rel, warnings);
    if (!pkg) continue;
    for (const cmd of Object.values(pkg.scripts ?? {})) if (typeof cmd === 'string') scriptLines.push(cmd);
    for (const key of ['dependencies', 'devDependencies', 'peerDependencies']) {
      for (const name of Object.keys(pkg[key] ?? {})) deps.add(name);
    }
  }
  const textOf = (re) => files.filter((f) => re.test(f)).slice(0, 20).map((f) => readText(dir, f)).join('\n');
  const jvm = textOf(/(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/);
  const py = textOf(/(^|\/)(pyproject\.toml|setup\.cfg|tox\.ini|requirements[^/]*\.txt|Pipfile)$/);
  const gemfile = textOf(/(^|\/)Gemfile$/);
  const csproj = textOf(/\.csproj$/);

  const hasPkg = pkgRels.length > 0;
  const ts = hasName(/^tsconfig[^/]*\.json$/) || deps.has('typescript') || hasPath(/\.tsx?$/);
  const languages = [];
  if (ts) languages.push('typescript');
  else if (hasPkg || hasPath(/\.(m|c)?js$/)) languages.push('javascript');
  if (hasName(/^(pyproject\.toml|requirements[^/]*\.txt|setup\.py|Pipfile|poetry\.lock)$/) || hasPath(/\.py$/)) languages.push('python');
  if (hasName(/^go\.mod$/)) languages.push('go');
  if (hasName(/^(pom\.xml|build\.gradle)$/) || hasPath(/\.java$/)) languages.push('java');
  if (hasName(/^build\.gradle\.kts$/) || hasPath(/\.kt$/)) languages.push('kotlin');
  if (hasName(/^Gemfile$/) || hasPath(/\.rb$/)) languages.push('ruby');
  if (hasName(/^Cargo\.toml$/)) languages.push('rust');
  if (hasPath(/\.(csproj|sln)$/)) languages.push('csharp');
  if (hasName(/^composer\.json$/)) languages.push('php');
  if (hasPath(/\.tf$/)) languages.push('terraform');
  if (hasName(/^Dockerfile(\..+)?$/)) languages.push('docker');

  const pmPriority = [
    [/^pnpm-lock\.yaml$/, 'pnpm'], [/^yarn\.lock$/, 'yarn'], [/^bun\.lockb?$/, 'bun'], [/^package-lock\.json$/, 'npm'],
    [/^poetry\.lock$/, 'poetry'], [/^uv\.lock$/, 'uv'], [/^Pipfile\.lock$/, 'pipenv'],
    [/^go\.mod$/, 'go-modules'], [/^pom\.xml$/, 'maven'], [/^build\.gradle(\.kts)?$/, 'gradle'],
    [/^Gemfile(\.lock)?$/, 'bundler'], [/^Cargo\.toml$/, 'cargo'], [/^composer\.json$/, 'composer'],
  ];
  const managers = [];
  for (const [re, name] of pmPriority) if (hasName(re) && !managers.includes(name)) managers.push(name);
  if (hasPkg && !managers.some((m) => ['pnpm', 'yarn', 'bun', 'npm'].includes(m))) managers.unshift('npm');
  if (!managers.some((m) => ['poetry', 'uv', 'pipenv'].includes(m)) && languages.includes('python')) managers.push('pip');

  const linters = [];
  const addIf = (list, cond, name) => { if (cond && !list.includes(name)) list.push(name); };
  addIf(linters, hasName(/^(eslint\.config\.[cm]?[jt]s|\.eslintrc(\.[a-z]+)?)$/) || deps.has('eslint'), 'eslint');
  addIf(linters, hasName(/^\.oxlintrc(\.jsonc?)?$/) || deps.has('oxlint'), 'oxlint');
  addIf(linters, hasName(/^biome\.jsonc?$/) || deps.has('@biomejs/biome'), 'biome');
  addIf(linters, hasName(/^\.?ruff\.toml$/) || /\[tool\.ruff/.test(py), 'ruff');
  addIf(linters, hasName(/^\.flake8$/) || /\[flake8\]/.test(py), 'flake8');
  addIf(linters, hasName(/^\.pylintrc$/) || /\[tool\.pylint|\[pylint/.test(py), 'pylint');
  addIf(linters, hasName(/^\.golangci\.(ya?ml|toml|json)$/), 'golangci');
  addIf(linters, hasName(/^\.rubocop\.yml$/) || /rubocop/.test(gemfile), 'rubocop');
  addIf(linters, hasName(/^\.?clippy\.toml$/), 'clippy');
  addIf(linters, hasName(/^detekt\.ya?ml$/) || /detekt/.test(jvm), 'detekt');
  addIf(linters, hasName(/^checkstyle\.xml$/) || /checkstyle/.test(jvm), 'checkstyle');
  addIf(linters, hasName(/^(\.stylelintrc(\.[a-z]+)?|stylelint\.config\.[cm]?js)$/) || deps.has('stylelint'), 'stylelint');
  addIf(linters, hasName(/^\.semgrep\.ya?ml$|^semgrep\.ya?ml$/) || files.includes('.semgrep/'), 'semgrep');
  addIf(linters, hasName(/^sgconfig\.ya?ml$/), 'ast-grep');
  addIf(linters, hasName(/^\.tflint\.hcl$/), 'tflint');
  addIf(linters, hasName(/^trivy\.ya?ml$/), 'trivy');

  const boundaryTools = [];
  addIf(boundaryTools, hasName(/^\.dependency-cruiser\.(c|m)?js(on)?$/) || deps.has('dependency-cruiser'), 'depcruise');
  addIf(boundaryTools, hasName(/^\.importlinter$/) || /importlinter/.test(py), 'import-linter');
  addIf(boundaryTools, hasName(/^tach\.toml$/), 'tach');
  addIf(boundaryTools, hasName(/^\.go-arch-lint\.ya?ml$/), 'go-arch-lint');
  addIf(boundaryTools, /archunit/i.test(jvm), 'archunit');
  addIf(boundaryTools, hasName(/^nx\.json$/), 'nx');

  const tests = [];
  for (const t of ['jest', 'vitest', 'mocha', 'jasmine', 'karma', 'playwright', 'cypress']) addIf(tests, deps.has(t) || deps.has(`@${t}/test`) || (t === 'playwright' && deps.has('@playwright/test')), t);
  addIf(tests, scriptLines.some((c) => /\bnode\s+(?:--?\S+\s+)*--test\b/.test(c)), 'node:test');
  addIf(tests, hasName(/^(pytest\.ini|conftest\.py)$/) || /pytest/.test(py), 'pytest');
  addIf(tests, languages.includes('go') && hasPath(/_test\.go$/), 'go-test');
  addIf(tests, /junit/i.test(jvm), 'junit');
  addIf(tests, hasName(/^\.rspec$/) || /rspec/.test(gemfile), 'rspec');
  addIf(tests, hasName(/^Cargo\.toml$/), 'cargo-test');
  addIf(tests, /xunit|nunit|mstest/i.test(csproj), 'dotnet-test');

  const migrations = [];
  addIf(migrations, deps.has('typeorm'), 'typeorm');
  addIf(migrations, deps.has('prisma') || deps.has('@prisma/client') || files.includes('prisma/'), 'prisma');
  addIf(migrations, deps.has('knex'), 'knex');
  addIf(migrations, deps.has('sequelize'), 'sequelize');
  addIf(migrations, hasName(/^alembic\.ini$/), 'alembic');
  addIf(migrations, hasName(/^flyway\.conf$/) || /flyway/i.test(jvm) || hasPath(/(^|\/)db\/migration\//), 'flyway');
  addIf(migrations, hasPath(/(^|\/)db\/migrate\//), 'rails');
  addIf(migrations, /EntityFramework/.test(csproj), 'ef');

  const ci = [];
  addIf(ci, hasPath(/^\.github\/workflows\/[^/]+\.ya?ml$/), 'github-actions');
  addIf(ci, hasName(/^\.gitlab-ci\.yml$/), 'gitlab-ci');
  addIf(ci, hasPath(/^\.circleci\/config\.yml$/), 'circleci');
  addIf(ci, hasName(/^azure-pipelines\.yml$/), 'azure-pipelines');
  addIf(ci, hasName(/^bitbucket-pipelines\.yml$/), 'bitbucket-pipelines');
  addIf(ci, hasName(/^Jenkinsfile$/), 'jenkins');

  const hooks = detectHooks(dir, files, deps);
  const tpFiles = files.filter((f) => f.startsWith('.trust-pyramid/') && !f.endsWith('/')).sort();
  const info = { languages, linters, boundaryTools };
  const rec = recommendAdapters(info);
  const recommendedHookMechanism = hooks.mechanism !== 'none' ? hooks.mechanism : hasPkg ? 'husky' : 'githooks';

  return {
    path: posix(path.relative(rootDir, dir)) || '.',
    languages,
    packageManager: managers[0] ?? null,
    packageManagers: managers,
    linters: linters.sort(),
    boundaryTools: boundaryTools.sort(),
    tests: tests.sort(),
    migrations: migrations.sort(),
    ci,
    hooks,
    claude: detectClaude(dir, files, warnings),
    trustPyramid: { present: tpFiles.length > 0, files: tpFiles },
    recommendedAdapters: rec.adapters,
    adapterNotes: rec.notes,
    recommendedHookMechanism,
    warnings,
  };
}

export function detectStack(rootInput) {
  const root = path.resolve(rootInput);
  let stat;
  try {
    stat = fs.statSync(root);
  } catch {
    throw new Error(`root does not exist: ${root}`);
  }
  if (!stat.isDirectory()) throw new Error(`root is not a directory: ${root}`);
  const found = findRepos(root);
  const isGit = found.length > 0;
  const dirs = isGit ? found : [root];
  const repos = dirs.map((d) => ({ ...detectRepo(d, root), isGitRepo: isGit }));
  return { root: posix(root), multiRepo: repos.length > 1, repos };
}

export function parseArgs(argv) {
  const opts = { root: '.', json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--root') {
      if (i + 1 >= argv.length) throw new Error('--root needs a folder');
      opts.root = argv[++i];
    } else if (a.startsWith('--root=')) opts.root = a.slice('--root='.length);
    else throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

function renderTable(result) {
  const lines = [`root: ${result.root}  multiRepo: ${result.multiRepo}  repos: ${result.repos.length}`];
  for (const r of result.repos) {
    lines.push('', `repo ${r.path}${r.isGitRepo ? '' : ' (not a git repo)'}`);
    lines.push(`  languages:   ${r.languages.join(', ') || '(none)'}  pm: ${r.packageManager ?? '(none)'}`);
    lines.push(`  linters:     ${r.linters.join(', ') || '(none)'}`);
    lines.push(`  boundaries:  ${r.boundaryTools.join(', ') || '(none)'}`);
    lines.push(`  tests:       ${r.tests.join(', ') || '(none)'}  migrations: ${r.migrations.join(', ') || '(none)'}`);
    lines.push(`  ci:          ${r.ci.join(', ') || '(none)'}`);
    lines.push(`  git hooks:   ${r.hooks.mechanism} wired=${r.hooks.wired} core.hooksPath=${r.hooks.hooksPath ?? '(unset)'}`);
    lines.push(`  claude:      settings=${r.claude.settingsFiles.length} events=${r.claude.hookEvents.join(',') || '(none)'}  .trust-pyramid: ${r.trustPyramid.present ? 'present' : 'absent'}`);
    lines.push(`  recommend:   adapters=${r.recommendedAdapters.join(', ')}  hooks=${r.recommendedHookMechanism}`);
    for (const w of r.warnings) lines.push(`  WARNING: ${w}`);
  }
  return lines.join('\n');
}

export function run(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    return { code: 2, stdout: '', stderr: `detect-stack: ${err.message}\n${USAGE}\n` };
  }
  if (opts.help) return { code: 0, stdout: USAGE + '\n', stderr: '' };
  try {
    const result = detectStack(opts.root);
    return { code: 0, stdout: (opts.json ? JSON.stringify(result, null, 2) : renderTable(result)) + '\n', stderr: '' };
  } catch (err) {
    return { code: 2, stdout: '', stderr: `detect-stack: ${err.message}\n` };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { code, stdout, stderr } = run(process.argv.slice(2));
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  process.exitCode = code;
}
