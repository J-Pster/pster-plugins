/**
 * fixture-repo.mjs: test support for the burn scripts (not a CLI, never shipped into a consumer repo).
 *
 * `makeRepo()` builds a throwaway git repo in os.tmpdir() with the real ratchet kit from the plugin, a FAKE adapter
 * (no real linter needed), a fixture file that steers the fake fixer, and tiny typecheck and test scripts:
 *   - a line containing `@violation <rule>` is one violation of that rule
 *   - the fake fixer (`fix`) deletes the `// @violation <rule>` marker of each requested rule; `violations.json`
 *     `fixMode` makes it misbehave: throw, raise (adds an `r/other` violation to raise.ts), break (adds a type error
 *     marker), testbreak (adds a failing-test marker), sideeffects (creates src/new-file.ts, edits src/notes.txt)
 *   - `node tc.mjs` is the typecheck (prints `file(line,1): error TS9999: marker` per `TYPE_ERROR` marker)
 *   - `node rt.mjs {files}` is the related-test command (fails on a `TEST_BREAK` marker)
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_KIT_DIR } from './burn-report-data.mjs';

export const SCRIPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const FAKE_ADAPTER = `
import fs from 'node:fs';
import path from 'node:path';
export const configKeys = [];
const fixture = (cwd) => JSON.parse(fs.readFileSync(path.join(cwd, 'violations.json'), 'utf8'));
const walk = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath ?? e.path, e.name));
export async function analyze({ cwd, files }) {
  const fx = fixture(cwd);
  const diagnostics = [];
  for (const file of files) {
    fs.readFileSync(path.join(cwd, file), 'utf8').split('\\n').forEach((line, index) => {
      for (const match of line.matchAll(/@violation\\s+([\\w/-]+)/g)) diagnostics.push({ file, rule: match[1], message: 'fake ' + match[1], line: index + 1, column: 1 });
    });
  }
  return { enabledRules: fx.enabledRules, diagnostics };
}
export async function fix({ cwd, target, rules }) {
  const fx = fixture(cwd);
  const mode = fx.fixMode ?? 'ok';
  if (mode === 'throw') throw new Error('fixer exploded');
  const base = path.join(cwd, target);
  for (const full of walk(base)) {
    const rel = path.relative(cwd, full).replaceAll('\\\\', '/');
    if (!rel.endsWith('.ts')) continue;
    const before = fs.readFileSync(full, 'utf8');
    let text = before;
    for (const rule of rules) text = text.split('\\n').map((l) => l.replace(' // @violation ' + rule, '')).join('\\n');
    if (text === before) continue;
    if (mode === 'raise' && rel.endsWith('raise.ts')) text += 'const y = 2; // @violation r/other\\n';
    if (mode === 'break') text += '// TYPE_ERROR\\n';
    if (mode === 'testbreak') text += '// TEST_BREAK\\n';
    fs.writeFileSync(full, text);
  }
  if (mode === 'sideeffects') {
    fs.writeFileSync(path.join(cwd, 'src', 'new-file.ts'), 'export const created = 1;\\n');
    fs.writeFileSync(path.join(cwd, 'src', 'notes.txt'), 'rewritten by the fixer\\n');
  }
}
`;

const NOFIX_ADAPTER = FAKE_ADAPTER.slice(0, FAKE_ADAPTER.indexOf('export async function fix'));

const TYPECHECK = `
import fs from 'node:fs';
import path from 'node:path';
const walk = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath ?? e.path, e.name));
let bad = 0;
for (const full of walk('src')) {
  const rel = path.relative('.', full).replaceAll('\\\\', '/');
  fs.readFileSync(full, 'utf8').split('\\n').forEach((line, index) => {
    if (line.includes('TYPE_ERROR')) { console.log(rel + '(' + (index + 1) + ',1): error TS9999: marker'); bad++; }
  });
}
process.exit(bad > 0 ? 1 : 0);
`;

const RELATED_TESTS = `
import fs from 'node:fs';
let bad = 0;
for (const file of process.argv.slice(2)) if (fs.readFileSync(file, 'utf8').includes('TEST_BREAK')) { console.log('FAIL ' + file); bad++; }
process.exit(bad > 0 ? 1 : 0);
`;

/** The repo catalog the rules doc needs: one entry per fixture rule the kit catalog does not already describe. */
const catalogOf = (enabledRules) => {
  const rules = enabledRules.filter((id) => id !== 'disable-directive').map((id) => ({ id, summary: `Fixture rule ${id}.`, reason: 'Test fixture.', level: 'L2' }));
  return `${JSON.stringify({ version: 1, rules }, null, 2)}\n`;
};

export const DEFAULT_ENABLED = ['disable-directive', 'r/hand', 'r/other', 'r/safe'];

/** One `// @violation <rule>` line per count. */
export const lines = (rule, count = 1) => `${Array.from({ length: count }, () => `const x = 1; // @violation ${rule}`).join('\n')}\n`;

export function run(script, args, { cwd, env = {} }) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, env: { ...process.env, ...env }, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, out: `${result.stdout}${result.stderr}` };
}

/**
 * @param {{config?: object, fixture?: object, files?: Record<string,string>, adapter?: 'fake'|'nofix'}} [options]
 */
export function makeRepo({ config = {}, fixture = {}, files = {}, adapter = 'fake' } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'burn-test-'));
  const repo = {
    dir,
    write(relative, text) {
      const full = path.join(dir, relative);
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, text);
    },
    read: (relative) => readFileSync(path.join(dir, relative), 'utf8'),
    readJson: (relative) => JSON.parse(readFileSync(path.join(dir, relative), 'utf8')),
    git(...args) {
      const result = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: dir, encoding: 'utf8' });
      if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
      return result.stdout.trim();
    },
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
    script: (name, args = [], opts = {}) => run(path.join(SCRIPTS_DIR, name), args, { cwd: dir, ...opts }),
    ratchetUpdate: () => run(path.join(PLUGIN_KIT_DIR, 'ratchet.mjs'), ['--mode=update'], { cwd: dir }),
    cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }),
  };
  repo.git('init', '-q', '-b', 'main');
  repo.git('config', 'user.name', 'Burn Test');
  repo.git('config', 'user.email', 'burn@example.test');
  repo.git('config', 'commit.gpgsign', 'false');
  repo.git('config', 'core.autocrlf', 'false');
  repo.git('config', 'core.hooksPath', path.join(dir, '.no-hooks'));
  repo.write('fake-adapter.mjs', FAKE_ADAPTER);
  repo.write('fake-adapter-nofix.mjs', NOFIX_ADAPTER);
  repo.write('tc.mjs', TYPECHECK);
  repo.write('rt.mjs', RELATED_TESTS);
  repo.write('violations.json', `${JSON.stringify({ enabledRules: DEFAULT_ENABLED, ...fixture }, null, 2)}\n`);
  repo.write('trust-rules.catalog.json', catalogOf(fixture.enabledRules ?? DEFAULT_ENABLED));
  repo.write('trust-kit.config.json', `${JSON.stringify({
    adapter: adapter === 'fake' ? './fake-adapter.mjs' : './fake-adapter-nofix.mjs',
    roots: ['src'],
    extensions: ['.ts'],
    baseline: 'trust-baseline.json',
    moduleRoots: ['src'],
    safeFixRules: ['r/safe'],
    typecheckCommands: ['node tc.mjs'],
    relatedTestCommand: 'node rt.mjs {files}',
    ...config,
  }, null, 2)}\n`);
  repo.write('src/a.ts', lines('r/safe', 2));
  repo.write('src/b.ts', `${lines('r/safe')}${lines('r/hand')}`);
  repo.write('src/raise.ts', lines('r/safe'));
  repo.write('src/notes.txt', 'original notes\n');
  repo.write('.gitignore', '.no-hooks/\n');
  for (const [relative, text] of Object.entries(files)) repo.write(relative, text);
  return repo;
}

/** A repo whose current violations are frozen by `ratchet update` and committed. */
export function gatedRepo(options = {}) {
  const repo = makeRepo(options);
  const result = repo.ratchetUpdate();
  if (result.status !== 0) throw new Error(`initial ratchet update failed (${result.status}): ${result.out}`);
  repo.commit('initial');
  return repo;
}
