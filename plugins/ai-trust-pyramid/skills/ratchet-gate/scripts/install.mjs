#!/usr/bin/env node
/**
 * install.mjs: installs the ratchet gate into a git repo, idempotently.
 *
 * Steps (each recorded as an action; with --dry-run nothing is written and nothing is run):
 *   1. detect the stack (the trust-pyramid detect-stack logic, or `--detect-json <file>`) and pick the adapters
 *   2. vendor the kit into tools/trust-kit/ (replace, never merge) with its VERSION.json
 *   3. write one kit config per adapter from the templates (`trust-kit.<adapter>.config.json`, baseline
 *      `trust-baseline.<adapter>.json`); placeholders that cannot be resolved drop their key, and an adapter whose
 *      required input is missing (no linter config found) is reported as NEEDS INPUT and not written
 *   4. write `.trust-pyramid/config.json` and a `ledger.md` stub
 *   5. wire the hooks (husky, .githooks plus core.hooksPath, the pre-commit framework, lefthook) and `scripts/lint/run.sh`
 *   6. write the CI job named `Lint` (GitHub Actions or GitLab CI)
 *   7. run `ratchet --mode=update` per config to freeze today's violations
 *   8. print the proof commands and the next steps
 *
 * A repo that already has the lint-kit gate (`lint-kit.*.json`, `tools/lint-kit/`) gets NO second gate: the
 * installer reports the existing one, writes nothing and exits 1 with guidance. A repo with files of both layouts exits 2.
 *
 * Rules: an existing file with different content is KEPT (reported, never overwritten; merge by hand); the vendored
 * kit directory is the one thing that is replaced. Never edits global settings, never installs packages, never
 * edits package.json (the husky `prepare` snippet is printed, not applied). `git config core.hooksPath` is set in
 * the target repo only, and only for the .githooks mechanism.
 *
 * Usage: node install.mjs --repo <path> [--adapter pattern|eslint|oxlint|sarif|depcruise|stylelint]...
 *          [--hooks auto|husky|githooks|pre-commit|lefthook|none] [--ci auto|github|gitlab|none] [--roots a,b]
 *          [--source <kit dir>] [--detect-json <file>] [--dry-run] [--json]
 * Exit: 0 installed, 1 refused because a lint-kit gate already exists, 2 setup error or an adapter that needs input or
 * could not be frozen (never a quiet half install).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { KitError, isMain, parseArgs, runCli } from './kit/lib/cli.mjs';
import { LayoutError, detectLayout } from './layout.mjs';
import { BUILTIN_ADAPTERS } from './kit/lib/config.mjs';
import { assertGitRepo, gitMaybe } from './kit/lib/git.mjs';
import { runNode } from './kit/lib/tool-run.mjs';
import { DEFAULT_DEST, readKitSource, syncKit } from './kit/sync.mjs';
import { hashEntries } from './kit/lib/vendor-hash.mjs';

const TOOL = 'trust-gate-install';
const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATES = path.join(SKILL_DIR, 'templates');
const KIT_SOURCE = path.join(SKILL_DIR, 'scripts', 'kit');
const DETECT_STACK = path.join(SKILL_DIR, '..', 'trust-pyramid', 'scripts', 'detect-stack.mjs');
const HOOK_MECHANISMS = ['auto', 'husky', 'githooks', 'pre-commit', 'lefthook', 'none'];
const CI_KINDS = ['auto', 'github', 'gitlab', 'none'];
const AUTO_ADAPTERS = ['eslint', 'oxlint', 'stylelint', 'depcruise', 'pattern'];
const RUNNERS = { npm: 'npx', pnpm: 'pnpm exec', yarn: 'yarn', bun: 'bunx' };

const HELP = `Usage: node install.mjs --repo <path> [--adapter <name>]... [--hooks auto|husky|githooks|pre-commit|lefthook|none]
         [--ci auto|github|gitlab|none] [--roots a,b] [--source <kit dir>] [--detect-json <file>] [--dry-run] [--json]

Vendors the kit into ${DEFAULT_DEST}/, writes one config per adapter, wires hooks and CI, freezes today's violations
with ratchet --mode=update, and prints the proof commands. Idempotent: existing files that differ are kept, not
overwritten. --dry-run only prints the plan. Adapters: ${BUILTIN_ADAPTERS.join(', ')} (default: what the repo uses, plus pattern).
Exit: 0 installed, 1 a lint-kit gate already exists (nothing written), 2 setup error or an incomplete install.`;

const lf = (text) => text.replaceAll('\r\n', '\n');
const fileUrlOf = (file) => pathToFileURL(file).href;

/** Replaces `{{NAME}}` using `vars`; a string with a placeholder left over becomes DROP, which removes its key or item. */
const DROP = Symbol('drop');
export function fillTemplate(value, vars) {
  if (typeof value === 'string') {
    const text = value.replace(/\{\{([A-Z0-9_]+)\}\}/g, (match, name) => (vars[name] === undefined ? match : String(vars[name])));
    return /\{\{[A-Z0-9_]+\}\}/.test(text) ? DROP : text;
  }
  if (Array.isArray(value)) return value.map((item) => fillTemplate(item, vars)).filter((item) => item !== DROP);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (key.startsWith('_')) continue;
      const filled = fillTemplate(item, vars);
      if (filled !== DROP) out[key] = filled;
    }
    return out;
  }
  return value;
}

/** Fills a text template; a line with a left-over placeholder is removed, together with the `- name:` line above it. */
export function fillTextTemplate(text, vars) {
  const lines = lf(text).split('\n');
  const kept = [];
  for (const line of lines) {
    const filled = line.replace(/\{\{([A-Z0-9_]+)\}\}/g, (match, name) => (vars[name] === undefined ? match : String(vars[name])));
    if (/\{\{[A-Z0-9_]+\}\}/.test(filled)) {
      if (kept.length > 0 && /^\s*- name:/.test(kept[kept.length - 1])) kept.pop();
      continue;
    }
    kept.push(filled);
  }
  return kept.join('\n');
}

function readTemplate(...parts) {
  const file = path.join(TEMPLATES, ...parts);
  if (!existsSync(file)) throw new KitError(`${TOOL}: template ${file} is missing from the plugin`, 2);
  return readFileSync(file, 'utf8');
}

const firstExisting = (repo, names) => names.find((name) => existsSync(path.join(repo, name))) ?? null;

function gitText(repo, args) {
  const result = gitMaybe(args, { cwd: repo });
  return result.ok ? result.stdout.trim() : '';
}

/** Facts about the repo that fill the templates. */
export function gatherFacts(repo, info) {
  const manager = info?.packageManager ?? (existsSync(path.join(repo, 'package.json')) ? 'npm' : null);
  const runner = RUNNERS[manager] ?? null;
  const originHead = gitText(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  const current = gitText(repo, ['branch', '--show-current']);
  const mainBranch = originHead ? originHead.replace(/^origin\//, '') : (current || 'main');
  const hasOrigin = gitText(repo, ['remote', 'get-url', 'origin']) !== '';
  let install = null;
  if (existsSync(path.join(repo, 'package-lock.json'))) install = 'npm ci';
  else if (existsSync(path.join(repo, 'pnpm-lock.yaml'))) install = 'pnpm install --frozen-lockfile';
  else if (existsSync(path.join(repo, 'yarn.lock'))) install = 'yarn install --frozen-lockfile';
  else if (firstExisting(repo, ['bun.lockb', 'bun.lock'])) install = 'bun install --frozen-lockfile';
  else if (existsSync(path.join(repo, 'package.json'))) install = 'npm install';
  let testScript = null;
  try {
    testScript = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8')).scripts?.test ?? null;
  } catch {
    testScript = null;
  }
  const tests = info?.tests ?? [];
  const related = runner && tests.includes('jest') ? `${runner} jest --findRelatedTests` : runner && tests.includes('vitest') ? `${runner} vitest related --run` : null;
  const sourceRoot = firstExisting(repo, ['src', 'app', 'lib', 'packages']) ?? '.';
  return {
    runner,
    mainBranch,
    hasOrigin,
    baseRef: hasOrigin ? `origin/${mainBranch}` : mainBranch,
    remoteUrl: gitText(repo, ['remote', 'get-url', 'origin']),
    install,
    testCommand: testScript && runner ? (manager === 'npm' ? 'npm test' : `${manager} test`) : null,
    related,
    typecheck: runner && existsSync(path.join(repo, 'tsconfig.json')) ? `${runner} tsc --noEmit` : null,
    sourceRoot,
    languages: info?.languages ?? [],
  };
}

/** What each adapter needs from the repo, and how its config file is built from the templates. */
const ADAPTER_SPECS = {
  pattern: { template: 'trust-kit.pattern.config.json', needs: [] },
  eslint: {
    template: 'trust-kit.eslint.config.json',
    key: 'ESLINT_CONFIG_FILE',
    find: ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', 'eslint.config.mts', 'eslint.config.cts'],
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'],
    fix: (facts) => (facts.runner ? `${facts.runner} eslint --fix ${facts.sourceRoot}` : null),
    protect: ['^eslint\\.config\\.', '^\\.eslintrc'],
  },
  oxlint: {
    template: 'trust-kit.config.json',
    key: 'oxlintConfig',
    find: ['.oxlintrc.json', '.oxlintrc.jsonc', 'oxlint.config.json'],
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'],
    fix: (facts) => (facts.runner ? `${facts.runner} oxlint --fix ${facts.sourceRoot}` : null),
    protect: ['^\\.oxlintrc'],
  },
  stylelint: {
    template: 'trust-kit.config.json',
    key: 'stylelintConfig',
    find: ['.stylelintrc.json', '.stylelintrc', '.stylelintrc.yml', '.stylelintrc.yaml', '.stylelintrc.js', '.stylelintrc.cjs', '.stylelintrc.mjs', 'stylelint.config.js', 'stylelint.config.cjs', 'stylelint.config.mjs'],
    extensions: ['.css', '.scss', '.less'],
    fix: (facts) => (facts.runner ? `${facts.runner} stylelint --fix "${facts.sourceRoot}/**/*.{css,scss}"` : null),
    protect: ['^\\.stylelintrc', '^stylelint\\.config\\.'],
  },
  depcruise: {
    template: 'trust-kit.config.json',
    key: 'depcruiseConfig',
    find: ['.dependency-cruiser.js', '.dependency-cruiser.cjs', '.dependency-cruiser.mjs', '.dependency-cruiser.json'],
    extensions: ['.ts', '.tsx', '.js', '.jsx'],
    fix: () => null,
    protect: ['^\\.dependency-cruiser\\.'],
  },
  sarif: {
    template: 'trust-kit.sarif.config.json',
    needs: ['a committed rules manifest (.trust-rules.sarif.json: a JSON array of the rule ids the tool enforces, for example ["E501","F401"]; see references/adapters.md, "Writing the sarif manifest")'],
    extensions: ['.py'],
  },
};

/**
 * Builds the kit config for one adapter, or reports what is missing.
 * @returns {{ready: true, file: string, baseline: string, object: object} | {ready: false, adapter: string, missing: string}}
 */
export function buildAdapterConfig(adapter, { repo, facts, roots, tools }) {
  const spec = ADAPTER_SPECS[adapter];
  const file = `trust-kit.${adapter}.config.json`;
  const baseline = `trust-baseline.${adapter}.json`;
  const vars = {
    ADAPTER: adapter,
    SOURCE_ROOT: roots?.[0] ?? facts.sourceRoot,
    BASE_REF: facts.baseRef,
    FIX_COMMAND: spec.fix?.(facts) ?? undefined,
    RELATED_TEST_COMMAND: facts.related ?? undefined,
    TYPECHECK_COMMAND: facts.typecheck ?? undefined,
    PACKAGE_RUNNER: facts.runner ?? undefined,
  };
  let configKey = null;
  if (spec.find) {
    const found = firstExisting(repo, spec.find);
    if (!found) return { ready: false, adapter, missing: `no ${adapter} config file found (looked for ${spec.find.join(', ')}); create it, then rerun` };
    vars.ESLINT_CONFIG_FILE = found;
    configKey = [spec.key, found];
  }
  if (adapter === 'sarif') {
    if (!existsSync(path.join(repo, '.trust-rules.sarif.json'))) return { ready: false, adapter, missing: spec.needs[0] };
    if (!tools.includes('ruff')) return { ready: false, adapter, missing: 'the sarif adapter is only auto-configured for ruff (python); copy templates/trust-kit.sarif.config.json and set command, format and rulesManifest for your tool' };
  }
  const object = fillTemplate(JSON.parse(readTemplate(spec.template)), vars);
  if (configKey) object[configKey[0]] = configKey[1];
  object.adapter = adapter;
  object.baseline = baseline;
  object.updateCommand = `node ${DEFAULT_DEST}/ratchet.mjs --mode=update --config=${file}`;
  if (spec.extensions) object.extensions = spec.extensions;
  if (roots && adapter !== 'pattern') object.roots = roots;
  if (spec.protect) object.protectedConfigGlobs = [...new Set([...(object.protectedConfigGlobs ?? []), ...spec.protect])];
  if (adapter === 'oxlint' || adapter === 'stylelint' || adapter === 'depcruise') delete object.relatedTestCommand;
  return { ready: true, file, baseline, object };
}

/** True when both texts are JSON objects that are equal once `ignoreKeys` are dropped. */
function sameJsonIgnoring(left, right, ignoreKeys) {
  if (ignoreKeys.length === 0) return false;
  try {
    const strip = (text) => Object.fromEntries(Object.entries(JSON.parse(text)).filter(([key]) => !ignoreKeys.includes(key)));
    return JSON.stringify(strip(left)) === JSON.stringify(strip(right));
  } catch {
    return false;
  }
}

function chooseHooks(repo, requested, info) {
  if (requested !== 'auto') return requested;
  if (existsSync(path.join(repo, '.husky'))) return 'husky';
  if (existsSync(path.join(repo, '.pre-commit-config.yaml'))) return 'pre-commit';
  if (firstExisting(repo, ['lefthook.yml', 'lefthook.yaml'])) return 'lefthook';
  if (existsSync(path.join(repo, '.githooks'))) return 'githooks';
  return info?.recommendedHookMechanism === 'husky' ? 'husky' : 'githooks';
}

function chooseCi(repo, requested, facts) {
  if (requested !== 'auto') return requested;
  if (existsSync(path.join(repo, '.gitlab-ci.yml'))) return 'gitlab';
  if (existsSync(path.join(repo, '.github')) || /github\.com/.test(facts.remoteUrl)) return 'github';
  return 'none';
}

async function loadDetect(repo, detectJson) {
  if (detectJson) {
    let data;
    try {
      data = JSON.parse(readFileSync(detectJson, 'utf8'));
    } catch (error) {
      throw new KitError(`${TOOL}: cannot read --detect-json ${detectJson}: ${error.message}`, 2);
    }
    return Array.isArray(data?.repos) ? (data.repos.find((item) => item.path === '.') ?? data.repos[0] ?? null) : data;
  }
  if (!existsSync(DETECT_STACK)) return null;
  const module = await import(fileUrlOf(DETECT_STACK));
  return module.detectRepo(repo, repo);
}

/** The other gate layout already in `root`, or null when this installer may proceed (no gate, or its own). */
function existingGate(root) {
  let layout;
  try {
    layout = detectLayout(root);
  } catch (error) {
    if (error instanceof LayoutError) throw new KitError(`${TOOL}: ${error.message}`, 2);
    throw error;
  }
  return layout !== null && layout.id !== 'trust-kit' ? layout : null;
}

/** The result for a repo that already has another gate: nothing was written; the guidance says what to use instead. */
function refusedResult({ dryRun, root, existing }) {
  const { commands } = existing;
  const rulesDoc = commands.rulesDoc
    ? `Rules doc: \`${commands.rulesDoc.write}\` regenerates it, \`${commands.rulesDoc.check}\` verifies it.`
    : 'The vendored kit has no rules-doc.mjs yet: move to a kit release that has it to get docs/trust-rules.md.';
  const guidance = [
    `This repo already has the ${existing.id} gate (kit ${existing.version ?? 'unknown version'} in ${existing.kitDir}/; configs: ${existing.configs.join(', ') || 'none'}; baselines: ${existing.baselines.join(', ') || 'none'}). A second gate would double-enforce and drift, so nothing was installed.`,
    `Check the gate: \`${commands.check}\`. Freeze or shrink after a rule change: \`${commands.update}\`.`,
    rulesDoc,
    `Coverage across repos: \`${commands.coverage}\`. To change rules, edit the kit config and the linter config of this repo, never the baseline by hand.`,
  ];
  return { dryRun, repo: root, layout: existing.id, refused: true, adapters: [], hooks: 'none', ci: 'none', kitVersion: existing.version, actions: [], needsInput: [], failures: [], nextSteps: guidance };
}

/**
 * Runs the installer. Returns the structured result; the CLI prints it.
 * @param {{repo: string, adapters?: string[], hooks?: string, ci?: string, roots?: string[], source?: string, detectJson?: string, dryRun?: boolean, log?: (line: string) => void}} options
 */
export async function install({ repo, adapters = [], hooks = 'auto', ci = 'auto', roots, source = KIT_SOURCE, detectJson, dryRun = false, log = () => {} }) {
  const root = path.resolve(repo);
  assertGitRepo(root);
  for (const adapter of adapters) if (!BUILTIN_ADAPTERS.includes(adapter)) throw new KitError(`${TOOL}: unknown adapter "${adapter}". Use ${BUILTIN_ADAPTERS.join(', ')}.`, 2);
  if (!HOOK_MECHANISMS.includes(hooks)) throw new KitError(`${TOOL}: --hooks must be one of ${HOOK_MECHANISMS.join(', ')}`, 2);
  if (!CI_KINDS.includes(ci)) throw new KitError(`${TOOL}: --ci must be one of ${CI_KINDS.join(', ')}`, 2);

  const existing = existingGate(root);
  if (existing) return refusedResult({ dryRun, root, existing });

  const actions = [];
  const record = (kind, target, status, detail = '') => {
    actions.push({ kind, path: target, status, detail });
    log(`  ${status.padEnd(10)} ${target}${detail ? `  (${detail})` : ''}`);
  };
  const place = (relative, text, { executable = false, ignoreKeys = [] } = {}) => {
    const full = path.join(root, relative);
    if (existsSync(full)) {
      const existing = readFileSync(full, 'utf8');
      if (lf(existing) === lf(text) || sameJsonIgnoring(existing, text, ignoreKeys)) return record('file', relative, 'unchanged');
      return record('file', relative, 'kept', 'exists with different content; not overwritten, merge by hand or delete it and rerun');
    }
    if (!dryRun) {
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, text);
      if (executable) chmodSync(full, 0o755);
    }
    return record('file', relative, dryRun ? 'would-create' : 'created');
  };

  const info = await loadDetect(root, detectJson);
  const facts = gatherFacts(root, info);
  const tools = info?.linters ?? [];
  const chosen = adapters.length > 0 ? [...new Set(adapters)] : (info?.recommendedAdapters ?? ['pattern']).filter((name) => AUTO_ADAPTERS.includes(name));
  if (!chosen.includes('pattern') && adapters.length === 0) chosen.push('pattern');

  log(`${TOOL}: ${dryRun ? 'plan (dry run, nothing is written)' : 'installing'} into ${root}`);
  log(`  adapters: ${chosen.join(', ')}`);

  // 1. the vendored kit
  const kitSource = readKitSource({ source });
  if (dryRun) {
    const entries = kitSource.entries;
    record('kit', DEFAULT_DEST, 'would-sync', `version ${kitSource.version}, ${entries.length} files, sha256 ${hashEntries(entries).slice(0, 12)}`);
  } else {
    const result = syncKit({ repo: root, source });
    record('kit', DEFAULT_DEST, 'synced', `version ${result.version}, ${result.files} files, sha256 ${result.sha256.slice(0, 12)}`);
  }

  // 2. one config per adapter
  const ready = [];
  const needsInput = [];
  for (const adapter of chosen) {
    const built = buildAdapterConfig(adapter, { repo: root, facts, roots, tools });
    if (!built.ready) {
      needsInput.push({ adapter, missing: built.missing });
      record('config', `trust-kit.${adapter}.config.json`, 'needs-input', built.missing);
      continue;
    }
    place(built.file, `${JSON.stringify(built.object, null, 2)}\n`);
    ready.push(built);
  }

  // 3. plugin state
  const configJson = fillTemplate(JSON.parse(readTemplate('trust-config.json')), { TEST_COMMAND: facts.testCommand ?? undefined, LANGUAGE: facts.languages[0] ?? undefined, BASE_REF: facts.baseRef });
  if (facts.languages.length > 0) configJson.languages = facts.languages;
  // `languages` is detected from the repo, and the vendored kit's own .mjs files change that on a rerun: it is not a key the installer owns.
  place('.trust-pyramid/config.json', `${JSON.stringify(configJson, null, 2)}\n`, { ignoreKeys: ['languages'] });
  place('.trust-pyramid/ledger.md', ['# Trust pyramid ledger', '', 'Gate installed by `ratchet-gate/scripts/install.mjs`.', '', `- Kit: ${kitSource.version} in \`${DEFAULT_DEST}/\``, `- Adapters: ${ready.map((item) => item.object.adapter).join(', ') || 'none ready'}`, '- Proof: run `prove-gate.mjs --repo .` and paste its table here.', '- Required status check on the default branch (a platform setting, not verifiable from the repo): not yet confirmed.', ''].join('\n'));

  // 4. hooks
  const mechanism = chooseHooks(root, hooks, info);
  if (mechanism !== 'none') {
    place('scripts/lint/run.sh', readTemplate('run.sh'), { executable: true });
    if (mechanism === 'husky' || mechanism === 'githooks') {
      const folder = mechanism === 'husky' ? '.husky' : '.githooks';
      for (const name of ['pre-commit', 'pre-push', 'commit-msg']) place(`${folder}/${name}`, readTemplate(mechanism, name), { executable: true });
      if (mechanism === 'githooks') {
        if (!dryRun) gitMaybe(['config', 'core.hooksPath', '.githooks'], { cwd: root });
        record('git-config', 'core.hooksPath', dryRun ? 'would-set' : 'set', '.githooks (local repo config; every clone needs the same command)');
      } else {
        record('note', 'package.json', 'manual', 'add the husky prepare script from templates/husky-prepare-snippet.md; hooks stay inactive until husky is installed');
      }
    } else if (mechanism === 'pre-commit') {
      place('.pre-commit-config.yaml', readTemplate('pre-commit-config.yaml'));
    } else if (mechanism === 'lefthook') {
      place('lefthook.yml', readTemplate('lefthook.yml'));
    }
  }

  // 5. CI
  const ciKind = chooseCi(root, ci, facts);
  const ciVars = { MAIN_BRANCH: facts.mainBranch, INSTALL_COMMAND: facts.install ?? undefined };
  if (ciKind === 'github') place('.github/workflows/trust-lint.yml', fillTextTemplate(readTemplate('github-actions-lint.yml'), ciVars));
  else if (ciKind === 'gitlab') {
    const target = existsSync(path.join(root, '.gitlab-ci.yml')) ? '.gitlab-ci.trust-lint.yml' : '.gitlab-ci.yml';
    place(target, fillTextTemplate(readTemplate('gitlab-ci-lint.yml'), ciVars));
    if (target !== '.gitlab-ci.yml') record('note', '.gitlab-ci.yml', 'manual', 'add `include: .gitlab-ci.trust-lint.yml` to the existing pipeline file');
  }
  if (ciKind !== 'none') {
    const external = ready.map((item) => item.object.adapter).filter((name) => name !== 'pattern');
    if (external.includes('sarif')) record('note', 'CI', 'manual', 'the CI Lint job only sets up node: add a step that installs the external tool the sarif adapter runs (ruff, golangci-lint, ...), or ratchet --mode=check exits 2 with "executable not found"');
    else if (external.length > 0 && !facts.install) record('note', 'CI', 'manual', `the CI Lint job has no dependency install step (no lockfile found): add one so ${external.join(', ')} is available on the runner`);
  }
  if (!facts.hasOrigin) record('note', 'baseRef', 'manual', `no origin remote: baseRef is the local branch "${facts.baseRef}", so on that branch the pre-push guard compares HEAD with itself and cannot see a hand-raised baseline; CI is then the only check that does. Add a remote and set baseRef to origin/${facts.mainBranch}`);

  // 6. freeze today's violations
  const failures = [];
  if (!dryRun) {
    for (const item of ready) {
      const result = runNode(path.join(root, DEFAULT_DEST, 'ratchet.mjs'), ['--mode=update', `--config=${item.file}`], { cwd: root, label: 'ratchet update' });
      const tail = `${result.stdout}${result.stderr}`.trim().split('\n').slice(-3).join(' | ').slice(0, 300);
      if (result.status === 0) record('freeze', item.file, 'frozen', tail);
      else {
        failures.push({ config: item.file, exit: result.status, output: `${result.stdout}${result.stderr}`.trim().slice(0, 3000) });
        record('freeze', item.file, 'failed', `exit ${result.status}: ${tail}`);
      }
    }
  }

  const kit = DEFAULT_DEST;
  const incomplete = needsInput.length > 0 || failures.length > 0;
  const nextSteps = incomplete ? ['Resolve the items reported above (adapters needing input, failed freezes), then rerun this installer. Nothing below applies until it exits 0.'] : [
    `Prove the gate fails when it should: node ${path.relative(root, path.join(SKILL_DIR, 'scripts', 'prove-gate.mjs')).replaceAll('\\', '/')} --repo . (paste the table into .trust-pyramid/ledger.md)`,
    `Run the whole gate once: sh scripts/lint/run.sh check   (or node ${kit}/ratchet.mjs --mode=check --config=<file>)`,
    `Verify the vendored kit: node ${kit}/verify-vendor.mjs`,
    'Document the rules: `docs/trust-rules.md` was generated from the baselines and the rule catalogs. Rules your linter defines need an entry in `trust-rules.catalog.json` (what it flags, why it exists, level L1 or L2); then run `node tools/trust-kit/rules-doc.mjs --write`. `ratchet --mode=check` fails when the doc is stale.',
    'When the user asked for commits: commit the kit, the configs, the baselines, the snapshots, `trust-rules.catalog.json` and `docs/trust-rules.md` (the kit directory in its own commit, with the version in the message). Otherwise leave the files staged and say so.',
    'Protect the gate: add the gate files to CODEOWNERS (templates/CODEOWNERS.snippet) and mark the CI job "Lint" as a required status check.',
    ...(mechanism === 'githooks' ? ['Every clone needs `git config core.hooksPath .githooks` once.'] : []),
  ];
  return { dryRun, repo: root, adapters: chosen, hooks: mechanism, ci: ciKind, kitVersion: kitSource.version, actions, needsInput, failures, nextSteps };
}

/**
 * CLI entry. @param {string[]} argv @param {string} cwd @returns {Promise<number>} exit code
 */
export async function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  const args = parseArgs(argv, { tool: TOOL, values: ['repo', 'hooks', 'ci', 'roots', 'source', 'detect-json'], lists: ['adapter'], flags: ['dry-run', 'json', 'help'] });
  if (args.flags.help) {
    console.log(HELP);
    return 0;
  }
  if (!args.values.repo) throw new KitError(`${TOOL}: pass --repo <path> (try --help)`, 2);
  const json = args.flags.json;
  const result = await install({
    repo: path.resolve(cwd, args.values.repo),
    adapters: args.lists.adapter,
    hooks: args.values.hooks ?? 'auto',
    ci: args.values.ci ?? 'auto',
    roots: args.values.roots ? args.values.roots.split(',').map((item) => item.trim()).filter(Boolean) : undefined,
    source: args.values.source ? path.resolve(cwd, args.values.source) : KIT_SOURCE,
    detectJson: args.values['detect-json'] ? path.resolve(cwd, args.values['detect-json']) : undefined,
    dryRun: args.flags['dry-run'],
    log: json ? () => {} : (line) => console.log(line),
  });
  const incomplete = result.needsInput.length > 0 || result.failures.length > 0;
  if (json) console.log(JSON.stringify({ ...result, ok: !incomplete && !result.refused }));
  else {
    for (const failure of result.failures) console.error(`\n${TOOL}: freezing ${failure.config} failed (exit ${failure.exit}):\n${failure.output}`);
    if (result.needsInput.length > 0) {
      console.error(`\n${TOOL}: INCOMPLETE, ${result.needsInput.length} adapter(s) need input:`);
      for (const item of result.needsInput) console.error(`  ${item.adapter}: ${item.missing}`);
    }
    console.log(result.refused ? `\n${TOOL}: REFUSED, a ${result.layout} gate is already installed:` : '\nNext steps:');
    for (const step of result.nextSteps) console.log(`  - ${step}`);
  }
  return incomplete ? 2 : result.refused ? 1 : 0;
}

if (isMain(import.meta.url)) await runCli(TOOL, () => main());
