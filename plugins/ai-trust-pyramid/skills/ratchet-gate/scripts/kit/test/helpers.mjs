/**
 * helpers.mjs: test harness for the kit core. No real linter is needed.
 *
 *   makeRepo(options)  builds a throwaway git repo in os.tmpdir() holding a FAKE adapter (written into the repo as
 *                      ./fake-adapter.mjs, or ./fake-adapter-plain.mjs without describeConfig), a violations.json
 *                      fixture and a kit config. Returns a handle with write/read/git/commit/run helpers.
 *   run(script, args, opts)  spawns a kit script with process.execPath and returns { status, stdout, stderr, out }.
 *
 * The fake adapter derives diagnostics from the files it is given: a line containing `@violation <rule>` is one
 * violation of that rule, a line containing `trust-disable` is one `disable-directive` violation. violations.json
 * holds the adapter's COMPLETE `enabledRules`, plus optional knobs: `crash`, `garbage`, `extra` (extra diagnostics,
 * a fileless one included) and `describe` ({values, sets, counts} returned by describeConfig).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadKitCatalog } from '../lib/rule-catalog.mjs';

export const KIT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const script = (name) => path.join(KIT_DIR, name);

const FAKE_ADAPTER_BODY = `
import fs from 'node:fs';
import path from 'node:path';

export const configKeys = ['fakeLabel', 'lintConfig'];

const fixture = (cwd) => JSON.parse(fs.readFileSync(path.join(cwd, 'violations.json'), 'utf8'));

export async function analyze({ cwd, files }) {
  const fx = fixture(cwd);
  if (fx.crash) throw new Error('fake linter exploded');
  if (fx.garbage) return 'not an object';
  const diagnostics = [];
  for (const file of files) {
    const lines = fs.readFileSync(path.join(cwd, file), 'utf8').split('\\n');
    lines.forEach((line, index) => {
      for (const match of line.matchAll(/@violation\\s+([\\w/-]+)/g)) {
        diagnostics.push({ file, rule: match[1], message: 'fake ' + match[1] + ' at line ' + (index + 1), help: 'write it the other way', line: index + 1, column: 1 });
      }
      if (line.includes('trust-disable')) diagnostics.push({ file, rule: 'disable-directive', message: 'suppression comment', line: index + 1, column: 1 });
    });
  }
  for (const extra of fx.extra ?? []) if (!extra.file || files.includes(extra.file)) diagnostics.push(extra);
  return { enabledRules: fx.enabledRules, diagnostics };
}
`;

const DESCRIBE_BODY = `
export async function describeConfig({ cwd }) {
  const fx = fixture(cwd);
  return fx.describe ?? { values: {}, sets: {}, counts: {} };
}
`;

export const DEFAULT_ENABLED = ['disable-directive', 'r/a', 'r/b'];

/** `// @violation r/a` repeated `count` times, one per line. */
export const violations = (rule, count = 1) => `${Array.from({ length: count }, () => `const x = 1; // @violation ${rule}`).join('\n')}\n`;

const KIT_RULE_IDS = new Set(loadKitCatalog().keys());

/** A repo catalog entry for every enabled rule the kit catalog does not already describe (the rules doc needs one per rule). */
const catalogOf = (enabledRules) => {
  const rules = enabledRules.filter((id) => !KIT_RULE_IDS.has(id)).map((id) => ({ id, summary: `Fixture rule ${id}.`, reason: 'Test fixture.', level: 'L2' }));
  return `${JSON.stringify({ version: 1, rules }, null, 2)}
`;
};

const SAFE_ENV_DROP = ['TRUST_BASE_SHA', 'GITHUB_BASE_SHA', 'CI_MERGE_REQUEST_DIFF_BASE_SHA', 'BITBUCKET_PR_DESTINATION_COMMIT', 'CI', 'GITHUB_ACTIONS'];

/**
 * Spawns a kit script.
 * @param {string} scriptPath absolute script path (see `script()`)
 * @param {string[]} args
 * @param {{cwd: string, env?: Record<string,string|undefined>}} options
 */
export function run(scriptPath, args, { cwd, env = {} }) {
  const merged = { ...process.env, ...env };
  for (const name of SAFE_ENV_DROP) if (!(name in env)) delete merged[name];
  for (const [name, value] of Object.entries(env)) if (value === undefined) delete merged[name];
  const result = spawnSync(process.execPath, [scriptPath, ...args], { cwd, env: merged, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, out: `${result.stdout}${result.stderr}` };
}

/**
 * Builds a throwaway git repo with the fake adapter wired in. Call `repo.cleanup()` in `t.after`.
 * @param {{files?: Record<string,string>, config?: object, fixture?: object, adapter?: 'fake'|'plain', configName?: string}} [options]
 */
export function makeRepo({ files = {}, config = {}, fixture = {}, adapter = 'fake', configName = 'trust-kit.config.json' } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-kit-test-'));
  const adapterFile = adapter === 'fake' ? 'fake-adapter.mjs' : 'fake-adapter-plain.mjs';
  const repo = {
    dir,
    configName,
    adapterFile,
    write(relative, text) {
      const full = path.join(dir, relative);
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, text);
    },
    read: (relative) => readFileSync(path.join(dir, relative), 'utf8'),
    readJson: (relative) => JSON.parse(readFileSync(path.join(dir, relative), 'utf8')),
    remove: (relative) => rmSync(path.join(dir, relative), { force: true, recursive: true }),
    git(...args) {
      const result = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: dir, encoding: 'utf8' });
      if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
      return result.stdout.trim();
    },
    stage: (...paths) => repo.git('add', '--', ...paths),
    commit(message = 'commit') {
      repo.git('add', '-A');
      repo.git('commit', '-q', '-m', message);
      return repo.git('rev-parse', 'HEAD');
    },
    setFixture(patch) {
      const next = { ...repo.readJson('violations.json'), ...patch };
      repo.write('violations.json', `${JSON.stringify(next, null, 2)}\n`);
      repo.write('trust-rules.catalog.json', catalogOf(next.enabledRules));
    },
    setConfig(patch) {
      repo.write(configName, `${JSON.stringify({ ...repo.readJson(configName), ...patch }, null, 2)}\n`);
    },
    run: (name, args = [], opts = {}) => run(script(name), args, { cwd: dir, ...opts }),
    ratchet: (mode, extra = [], opts = {}) => repo.run('ratchet.mjs', [`--mode=${mode}`, ...(configName === 'trust-kit.config.json' ? [] : [`--config=${configName}`]), ...extra], opts),
    guard: (mode, extra = [], opts = {}) => repo.run('guard-baseline.mjs', [`--mode=${mode}`, ...(configName === 'trust-kit.config.json' ? [] : [`--config=${configName}`]), ...extra], opts),
    snapshot: (mode, extra = [], opts = {}) => repo.run('config-snapshot.mjs', [`--mode=${mode}`, ...(configName === 'trust-kit.config.json' ? [] : [`--config=${configName}`]), ...extra], opts),
    cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }),
  };
  repo.git('init', '-q', '-b', 'main');
  repo.git('config', 'user.name', 'Trust Test');
  repo.git('config', 'user.email', 'trust@example.test');
  repo.git('config', 'commit.gpgsign', 'false');
  repo.git('config', 'core.autocrlf', 'false');
  repo.git('config', 'core.hooksPath', path.join(dir, '.no-hooks'));
  repo.write('fake-adapter.mjs', `${FAKE_ADAPTER_BODY}${DESCRIBE_BODY}`);
  repo.write('fake-adapter-plain.mjs', FAKE_ADAPTER_BODY);
  repo.write('violations.json', `${JSON.stringify({ enabledRules: DEFAULT_ENABLED, ...fixture }, null, 2)}\n`);
  repo.write('trust-rules.catalog.json', catalogOf(fixture.enabledRules ?? DEFAULT_ENABLED));
  repo.write('trust-rules.catalog.json', catalogOf(fixture.enabledRules ?? DEFAULT_ENABLED));
  repo.write(
    configName,
    `${JSON.stringify({
      adapter: `./${adapterFile}`,
      roots: ['src'],
      extensions: ['.ts'],
      baseline: 'trust-baseline.json',
      fixCommand: 'FIX-CMD',
      updateCommand: 'UPDATE-CMD',
      ...config,
    }, null, 2)}\n`,
  );
  for (const [relative, text] of Object.entries(files)) repo.write(relative, text);
  return repo;
}

/**
 * A repo whose current violations are frozen by `update` and committed: the usual starting point.
 * @param {Parameters<typeof makeRepo>[0]} options
 */
export function gatedRepo(options = {}) {
  const repo = makeRepo(options);
  const result = repo.ratchet('update');
  if (result.status !== 0) throw new Error(`initial update failed (${result.status}): ${result.out}`);
  repo.commit('initial');
  return repo;
}
