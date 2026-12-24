#!/usr/bin/env node
/**
 * prove-gate.mjs: shows that the installed gate FAILS when it should. A gate that was never seen failing is not
 * evidence, so this script runs the deliberate-violation scenarios of references/proofs-checklist.md against the
 * repo's REAL vendored kit and its real adapter, and asserts the exit code of each.
 *
 * How it works:
 *   1. copies the repo's files (tracked plus untracked-not-ignored, so uncommitted gate edits are proved as they
 *      are) into a throwaway git repo under the OS temp dir; `node_modules` is linked, never copied; the original
 *      repo is never touched
 *   2. builds a PROBE for the adapter: text that the adapter must report. Built in: pattern (sampled from the first
 *      rule), eslint, oxlint, stylelint and sarif (a suppression comment, reported as `disable-directive`
 *      whatever the linter config says). Any adapter can set `proof: { file, content, rule }` in its kit config
 *      (optional: `disable: { content, rule }`, `format: { file, content }`, `notApplicable: [scenario ids]`)
 *   3. seeds a baseline with three frozen hits of the probe through `ratchet --mode=update --freeze-scope=<file>`
 *      (the real freezing path), commits it, and resets to that commit before every scenario
 *   4. runs the scenarios, prints a table and exits 1 when any proof fails or could not run
 * Statuses: PASS (observed equals expected), FAIL, N/A (the adapter has no such concept, or the config declares it
 * not applicable), SKIPPED (could not run: reported as "not evidence" and fails the run). Never edit an expected
 * code to make a proof pass.
 *
 * Usage: node prove-gate.mjs (--repo <path> | --fixture) [--config <file>]... [--kit <dir>] [--json]
 *   --fixture builds a throwaway repo with the pattern adapter, installs the kit into it and proves that (the
 *   end-to-end check of the whole install).
 * Exit: 0 every applicable proof passed, 1 a proof failed or was skipped, 2 setup error (no kit, a probe that the
 *   adapter does not report, git failure).
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { install } from './install.mjs';
import { KitError, isMain, parseArgs, runCli } from './kit/lib/cli.mjs';
import { loadConfig } from './kit/lib/config.mjs';
import { listRepoFiles } from './kit/lib/git.mjs';
import { LayoutError, detectLayout } from './layout.mjs';

const TOOL = 'prove-gate';
const DEFAULT_KIT_DIR = 'tools/trust-kit';
const FORMAT_CONFIG = 'trust-kit-format.config.json';
const NO_SHA = '0000000000000000000000000000000000000000';
const CLEAN_ENV_DROP = ['TRUST_BASE_SHA', 'GITHUB_BASE_SHA', 'CI_MERGE_REQUEST_DIFF_BASE_SHA', 'BITBUCKET_PR_DESTINATION_COMMIT', 'CI', 'GITHUB_ACTIONS'];

const HELP = `Usage: node prove-gate.mjs (--repo <path> | --fixture) [--config <file>]... [--kit <dir>] [--json]

Copies the repo to a temp dir and runs the deliberate-violation scenarios against its real gate, asserting each exit
code. --fixture proves a freshly installed fixture repo. Exit: 0 all proofs passed, 1 a proof failed or was skipped,
2 setup error.`;

/** Scenario ids in the order they run (the table in references/proofs-checklist.md). */
export const SCENARIO_IDS = [
  'new-error-staged', 'new-error-whole', 'disable-comment', 'partial-staging', 'shrink-accepted', 'stale-fails-check',
  'baseline-raised', 'count-moved', 'rule-removed', 'cleaned-not-refrozen', 'rename-keeps-entries', 'format-enforced',
  'new-rule-needs-config-diff', 'catch-all-scope', 'scope-without-config-diff', 'baseline-deleted', 'unknown-base',
  'kit-tampered', 'config-narrowed', 'adapter-broken', 'commit-trailer', 'fileless-diagnostic', 'config-deleted',
];

// ---------------------------------------------------------------------------------------------------------------
// Regex sampler: builds a string that a simple pattern matches, so the pattern adapter can be probed without a
// hand-written fixture. It understands literals, escapes, classes, groups, alternation and the usual quantifiers,
// and ignores anchors and lookarounds. The caller verifies the sample against the real regex.

const ESCAPE_SAMPLES = { d: '1', D: 'a', w: 'a', W: '-', s: ' ', S: 'a', n: '\n', t: '\t', r: '\r' };

/**
 * @param {string} pattern regex source
 * @param {string} [flags]
 * @returns {string|null} a matching string, or null when the pattern is too complex to sample
 */
export function sampleFromRegex(pattern, flags = '') {
  let index = 0;
  const peek = () => pattern[index];

  const readEscape = () => {
    const char = pattern[index++];
    if (char === 'u') {
      if (pattern[index] === '{') {
        const end = pattern.indexOf('}', index);
        const code = parseInt(pattern.slice(index + 1, end), 16);
        index = end + 1;
        return String.fromCodePoint(code);
      }
      const code = parseInt(pattern.slice(index, index + 4), 16);
      index += 4;
      return String.fromCharCode(code);
    }
    if (char === 'x') {
      const code = parseInt(pattern.slice(index, index + 2), 16);
      index += 2;
      return String.fromCharCode(code);
    }
    if (char === 'b' || char === 'B') return '';
    return char in ESCAPE_SAMPLES ? ESCAPE_SAMPLES[char] : char;
  };

  const readClass = () => {
    index++;
    const negated = peek() === '^';
    if (negated) index++;
    const members = [];
    let first = null;
    while (index < pattern.length && peek() !== ']') {
      let char = pattern[index++];
      if (char === '\\') {
        const escaped = pattern[index];
        char = readEscape();
        if (escaped === 'W' || escaped === 'D' || escaped === 'S') continue;
      }
      members.push(char);
      first ??= char;
    }
    index++;
    if (!negated) return first ?? 'a';
    return ['a', '1', '-', '_', 'z'].find((candidate) => !members.includes(candidate)) ?? 'a';
  };

  const readQuantifier = () => {
    const char = peek();
    let min = 1;
    if (char === '?' || char === '*') {
      min = 0;
      index++;
    } else if (char === '+') {
      index++;
    } else if (char === '{') {
      const end = pattern.indexOf('}', index);
      const body = pattern.slice(index + 1, end);
      if (/^\d+(?:,\d*)?$/.test(body)) {
        min = parseInt(body, 10);
        index = end + 1;
      } else return 1;
    } else return 1;
    if (peek() === '?' || peek() === '+') index++;
    return min;
  };

  const readSequence = () => {
    let out = '';
    while (index < pattern.length && peek() !== '|' && peek() !== ')') {
      const char = pattern[index];
      let atom;
      if (char === '^' || char === '$') {
        index++;
        continue;
      }
      if (char === '(') {
        index++;
        let lookaround = false;
        if (peek() === '?') {
          const kind = pattern.slice(index, index + 3);
          if (kind.startsWith('?=') || kind.startsWith('?!') || kind === '?<=' || kind === '?<!') lookaround = true;
          index += kind.startsWith('?:') || kind.startsWith('?=') || kind.startsWith('?!') ? 2 : kind === '?<=' || kind === '?<!' ? 3 : kind.startsWith('?<') ? pattern.indexOf('>', index) - index + 1 : 0;
        }
        const inner = readAlternation();
        index++;
        atom = lookaround ? '' : inner;
        out += atom.repeat(readQuantifier());
        continue;
      }
      if (char === '[') atom = readClass();
      else if (char === '\\') {
        index++;
        atom = readEscape();
      } else if (char === '.') {
        index++;
        atom = 'a';
      } else {
        index++;
        atom = char;
      }
      const times = readQuantifier();
      out += atom.repeat(times);
    }
    return out;
  };

  function readAlternation() {
    const first = readSequence();
    while (peek() === '|') {
      index++;
      readSequence();
    }
    return first;
  }

  let sample;
  try {
    sample = readAlternation();
    if (index < pattern.length) return null;
    return sample !== '' && new RegExp(pattern, flags).test(sample) ? sample : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Sandbox: a throwaway git repo that holds a copy of the repo under proof.

const sanitizedEnv = () => {
  const env = { ...process.env };
  for (const name of CLEAN_ENV_DROP) delete env[name];
  return env;
};

function gitIn(dir, args) {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: dir, encoding: 'utf8', env: sanitizedEnv() });
  if (result.status !== 0) throw new KitError(`${TOOL}: git ${args.join(' ')} failed in ${dir}: ${(result.stderr || result.stdout).trim()}`, 2);
  return result.stdout.trim();
}

/** Copies the repo's files into a new temp git repo and commits them as `base`. */
export function makeSandbox(repo) {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-prove-'));
  const files = listRepoFiles(repo).filter((file) => existsSync(path.join(repo, file)));
  for (const file of files) {
    const target = path.join(dir, file);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(repo, file), target);
  }
  if (existsSync(path.join(repo, 'node_modules'))) symlinkSync(path.join(repo, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  gitIn(dir, ['init', '-q', '-b', 'main']);
  for (const [key, value] of [['user.name', 'Prove Gate'], ['user.email', 'prove@example.test'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false'], ['core.hooksPath', path.join(dir, '.no-hooks')]]) gitIn(dir, ['config', key, value]);
  mkdirSync(path.join(dir, '.git', 'info'), { recursive: true });
  writeFileSync(path.join(dir, '.git', 'info', 'exclude'), 'node_modules\n');
  gitIn(dir, ['add', '-A']);
  gitIn(dir, ['commit', '-q', '-m', 'base', '--allow-empty']);
  const sandbox = {
    dir,
    sha: () => gitIn(dir, ['rev-parse', 'HEAD']),
    git: (...args) => gitIn(dir, args),
    write(relative, text) {
      const full = path.join(dir, relative);
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, text);
    },
    read: (relative) => readFileSync(path.join(dir, relative), 'utf8'),
    readJson: (relative) => JSON.parse(readFileSync(path.join(dir, relative), 'utf8')),
    reset(sha) {
      gitIn(dir, ['reset', '-q', '--hard', sha]);
      gitIn(dir, ['clean', '-fdq', '-e', 'node_modules']);
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }),
  };
  return sandbox;
}

function runScript(sandbox, kitDir, script, args) {
  const result = spawnSync(process.execPath, [path.join(sandbox.dir, kitDir, script), ...args], { cwd: sandbox.dir, encoding: 'utf8', env: sanitizedEnv() });
  return { status: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}`, stdout: result.stdout ?? '' };
}

// ---------------------------------------------------------------------------------------------------------------
// Probes.

const COMMENT_STYLES = [
  [['.css', '.scss', '.less'], (text) => `/* ${text} */`],
  [['.py', '.rb', '.sh', '.bash', '.yml', '.yaml', '.toml', '.tf', '.tfvars', '.hcl', '.ps1'], (text) => `# ${text}`],
  [['.md', '.markdown', '.html', '.htm', '.xml', '.vue', '.svg'], (text) => `<!-- ${text} -->`],
  [['.sql'], (text) => `-- ${text}`],
];

/** A harmless line in the comment syntax of the file extension (never a violation for a sane rule). */
export function neutralLine(extension, text = 'trust probe note') {
  for (const [extensions, make] of COMMENT_STYLES) if (extensions.includes(extension)) return make(text);
  return extension === '' || extension === '.txt' ? text : `// ${text}`;
}

const directiveText = (adapter, extension) => {
  if (adapter === 'oxlint') return '// oxlint-disable-next-line no-debugger';
  if (adapter === 'stylelint') return '/* stylelint-disable */';
  return neutralLine(extension, 'eslint-disable-next-line no-console');
};

const globExtension = (glob) => /\.[A-Za-z0-9]+$/.exec(glob ?? '')?.[0] ?? null;

/**
 * Builds the probe of a config: where to write, what, and which rule must report it.
 * @returns {{kind: 'rule'|'directive'|'proof', file: string, content: string, rule: string, disable: {content: string, rule: string}|null}|null}
 */
export function deriveProbe(config) {
  const proof = config.proof ?? {};
  const rootDir = config.roots[0] === '.' ? '' : path.posix.extname(config.roots[0]) ? path.posix.dirname(config.roots[0]) : config.roots[0];
  const place = (extension) => path.posix.join(rootDir, `trust-probe-a${extension}`);
  const extensionOf = (fallback) => (config.extensions[0] ?? fallback);
  const disableFromProof = proof.disable && typeof proof.disable.content === 'string' && typeof proof.disable.rule === 'string' ? proof.disable : null;

  if (typeof proof.file === 'string' && typeof proof.content === 'string' && typeof proof.rule === 'string') {
    const extension = path.posix.extname(proof.file);
    return { kind: 'proof', file: path.posix.join(path.posix.dirname(proof.file), `trust-probe-a${extension}`), content: proof.content, rule: proof.rule, disable: disableFromProof };
  }
  if (config.adapter === 'pattern') {
    const first = (config.rules ?? [])[0];
    if (first) {
      const sample = sampleFromRegex(first.pattern, first.flags ?? '');
      const extension = globExtension((first.include ?? [])[0]) ?? '.txt';
      if (sample !== null) return { kind: 'rule', file: place(extension), content: sample, rule: first.id, disable: disableFromProof };
    }
    const chars = (config.forbiddenChars ?? [])[0];
    if (chars) return { kind: 'rule', file: place(globExtension((chars.include ?? [])[0]) ?? '.txt'), content: [...chars.chars][0], rule: chars.id, disable: disableFromProof };
    return null;
  }
  if (config.adapter === 'eslint' || config.adapter === 'oxlint' || config.adapter === 'stylelint') {
    const extension = extensionOf(config.adapter === 'stylelint' ? '.css' : '.js');
    const content = directiveText(config.adapter, extension);
    return { kind: 'directive', file: place(extension), content, rule: 'disable-directive', disable: { content, rule: 'disable-directive' } };
  }
  if (config.adapter === 'sarif' && Array.isArray(config.suppressionPatterns) && config.suppressionPatterns.length > 0) {
    const sample = sampleFromRegex(config.suppressionPatterns[0]);
    if (sample !== null) {
      const extension = extensionOf('.txt');
      return { kind: 'directive', file: place(extension), content: sample, rule: 'disable-directive', disable: { content: sample, rule: 'disable-directive' } };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Scenarios.

function configFilesOf(repo) {
  return readdirSync(repo).filter((name) => /^trust-kit(?:\.[^/]+)?\.config\.json$/.test(name) && name !== 'trust-kit.commit.config.json').sort();
}

function kitDirOf(repo, override) {
  if (override) return override.replaceAll('\\', '/');
  const stateFile = path.join(repo, '.trust-pyramid', 'config.json');
  if (existsSync(stateFile)) {
    try {
      const kitDir = JSON.parse(readFileSync(stateFile, 'utf8')).kitDir;
      if (typeof kitDir === 'string' && kitDir !== '') return kitDir.replaceAll('\\', '/');
    } catch {
      throw new KitError(`${TOOL}: ${stateFile} is not valid JSON`, 2);
    }
  }
  return DEFAULT_KIT_DIR;
}

const result = (status, expected, observed, note = '') => ({ status, expected, observed, note });
/** PASS when the observed code equals the expected one and the extra assertion holds; the note is kept only on FAIL. */
const pass = (expected, observed, ok = true, note = '') => {
  const good = ok && String(expected) === String(observed);
  return result(good ? 'PASS' : 'FAIL', expected, observed, good ? '' : note || `expected exit ${expected}, observed ${observed}`);
};

/**
 * Runs every scenario against one kit config inside a fresh sandbox.
 * @returns {{id: string, status: string, expected: string, observed: string, note: string}[]}
 */
export function proveConfig({ repo, configFile, kitDir }) {
  const config = loadConfig(repo, configFile);
  if (!existsSync(path.join(repo, kitDir, 'ratchet.mjs'))) throw new KitError(`${TOOL}: ${kitDir}/ratchet.mjs not found in ${repo}. Install the kit first (install.mjs), or pass --kit <dir>.`, 2);
  const sandbox = makeSandbox(repo);
  try {
    return runScenarios({ sandbox, config, configFile, kitDir });
  } finally {
    sandbox.cleanup();
  }
}

function runScenarios({ sandbox, config, configFile, kitDir }) {
  const declared = new Set(config.proof?.notApplicable ?? []);
  for (const id of declared) if (!SCENARIO_IDS.includes(id)) throw new KitError(`${TOOL}: ${configFile}: proof.notApplicable names an unknown scenario "${id}". Known: ${SCENARIO_IDS.join(', ')}`, 2);
  const baselineFile = config.baselineFile;
  const run = (script, args) => runScript(sandbox, kitDir, script, args);
  const ratchet = (mode, extra = []) => run('ratchet.mjs', [`--mode=${mode}`, `--config=${configFile}`, ...extra]);
  const guard = (mode, extra = []) => run('guard-baseline.mjs', [`--mode=${mode}`, `--config=${configFile}`, ...extra]);
  const editBaseline = (mutate) => {
    const data = sandbox.readJson(baselineFile);
    mutate(data);
    sandbox.write(baselineFile, `${JSON.stringify(data, null, 2)}\n`);
  };
  const editConfig = (mutate) => {
    const data = sandbox.readJson(configFile);
    mutate(data);
    sandbox.write(configFile, `${JSON.stringify(data, null, 2)}\n`);
  };

  // Seed: a baseline that holds three frozen hits of the probe.
  const probe = deriveProbe(config);
  let seed = sandbox.sha();
  let hits = 0;
  let probeA = null;
  let probeB = null;
  let probeRenamed = null;
  const extension = probe ? path.posix.extname(probe.file) : '';
  if (probe) {
    probeA = probe.file;
    probeB = probe.file.replace(/trust-probe-a/, 'trust-probe-b');
    probeRenamed = probe.file.replace(/trust-probe-a/, 'trust-probe-renamed');
    sandbox.write(probeA, `${Array.from({ length: 3 }, () => probe.content).join('\n')}\n`);
    const frozen = ratchet('update', [`--freeze-scope=${probeA}`]);
    if (frozen.status !== 0) throw new KitError(`${TOOL}: seeding the baseline failed for ${configFile} (exit ${frozen.status}). The gate must be healthy before it can be proved:\n${frozen.out.slice(0, 1500)}`, 2);
    hits = sandbox.readJson(baselineFile).violations?.[probeA]?.[probe.rule] ?? 0;
    if (hits < 3 || hits % 3 !== 0) {
      throw new KitError(`${TOOL}: the probe for ${configFile} (${probe.file}, rule ${probe.rule}) produced ${hits} frozen hit(s) instead of a multiple of 3. The adapter does not report this probe: fix the probe (proof: { file, content, rule } in the kit config) or the adapter; a rule that never fires proves nothing.`, 2);
    }
    sandbox.git('add', '-A');
    sandbox.git('commit', '-q', '-m', 'seed');
    seed = sandbox.sha();
  }
  const perLine = hits / 3;
  const rule = probe?.rule ?? '';
  const lines = probe ? probe.content : '';
  const reset = () => sandbox.reset(seed);
  const noProbe = () => `no probe: set proof: { file, content, rule } in ${configFile}`;

  const scenarios = [];
  const add = (id, title, body, { needsProbe = true, applicable } = {}) => scenarios.push({ id, title, body, needsProbe, applicable });

  add('new-error-staged', 'a new violation is blocked when staged', () => {
    sandbox.write(probeB, `${lines}\n`);
    sandbox.git('add', '--', probeB);
    const r = ratchet('pre-commit');
    return pass(1, r.status, r.out.includes(rule), r.out.includes(rule) ? '' : `output does not name ${rule}`);
  });
  add('new-error-whole', 'the same violation is blocked in a whole-repo check', () => {
    sandbox.write(probeB, `${lines}\n`);
    const r = ratchet('check');
    return pass(1, r.status);
  });
  add('disable-comment', 'a suppression comment is a violation', () => {
    const directive = probe.kind === 'directive' ? probe : probe.disable ? { content: probe.disable.content, rule: probe.disable.rule } : null;
    if (!directive) return result('N/A', '1', '-', 'the adapter has no suppression comments to count');
    sandbox.write(probeB, `${directive.content}\n`);
    sandbox.git('add', '--', probeB);
    const r = ratchet('pre-commit');
    return pass(1, r.status, r.out.includes(directive.rule), r.out.includes(directive.rule) ? '' : `output does not name ${directive.rule}`);
  });
  add('partial-staging', 'pre-commit refuses a partially staged file', () => {
    sandbox.write(probeA, `${sandbox.read(probeA)}${neutralLine(extension, 'staged edit')}\n`);
    sandbox.git('add', '--', probeA);
    sandbox.write(probeA, `${sandbox.read(probeA)}${neutralLine(extension, 'unstaged edit')}\n`);
    const r = ratchet('pre-commit');
    const says = /unstaged changes/i.test(r.out);
    return pass(1, r.status, says, 'output does not explain the partial staging refusal');
  });
  add('shrink-accepted', 'a fix shrinks the baseline and the guard accepts it', () => {
    const kept = lines.split('\n').length;
    sandbox.write(probeA, `${Array.from({ length: 2 }, () => lines).join('\n')}\n`);
    sandbox.git('add', '--', probeA);
    const r = ratchet('pre-commit');
    if (r.status !== 0) return pass(0, r.status, true, `pre-commit failed: ${r.out.slice(0, 200)}`);
    const now = sandbox.readJson(baselineFile).violations?.[probeA]?.[rule];
    const staged = sandbox.git('diff', '--cached', '--name-only').split('\n').includes(baselineFile);
    const g = guard('pre-commit');
    return pass(0, g.status, now === 2 * perLine && staged, now === 2 * perLine && staged ? '' : `baseline entry ${now} (want ${2 * perLine}), re-staged ${staged}`);
  });
  add('stale-fails-check', 'an unshrunk improvement fails check but only warns in pre-push', () => {
    sandbox.write(probeA, `${Array.from({ length: 2 }, () => lines).join('\n')}\n`);
    const check = ratchet('check');
    const push = ratchet('pre-push');
    return pass('1,0', `${check.status},${push.status}`);
  });
  add('baseline-raised', 'a hand-raised baseline count is rejected', () => {
    editBaseline((data) => {
      data.violations[probeA][rule] += 1;
    });
    return pass(1, guard('ci', [`--base=${seed}`]).status);
  });
  add('count-moved', 'counts moved into a new file are rejected', () => {
    editBaseline((data) => {
      data.violations[probeA][rule] -= perLine;
      data.violations[probeB] = { [rule]: perLine };
    });
    return pass(1, guard('ci', [`--base=${seed}`]).status);
  });
  add('rule-removed', 'removing a rule from enabledRules is rejected', () => {
    editBaseline((data) => {
      data.enabledRules = data.enabledRules.filter((item) => item !== rule);
    });
    return pass(1, guard('ci', [`--base=${seed}`]).status);
  });
  add('cleaned-not-refrozen', 'a cleaned rule cannot be refrozen by update', () => {
    sandbox.write(probeA, `${neutralLine(extension, 'cleaned')}\n`);
    const cleaned = ratchet('update');
    sandbox.write(probeA, `${lines}\n`);
    const refrozen = ratchet('update');
    return pass('0,1', `${cleaned.status},${refrozen.status}`);
  });
  add('rename-keeps-entries', 'a renamed file keeps its baseline entries', () => {
    sandbox.git('mv', probeA, probeRenamed);
    const r = ratchet('pre-commit');
    const data = sandbox.readJson(baselineFile).violations ?? {};
    const moved = data[probeRenamed]?.[rule] === 3 * perLine && data[probeA] === undefined;
    return pass(0, r.status, moved, moved ? '' : 'baseline entries did not follow the rename');
  });
  add('format-enforced', 'an unformatted staged file fails format-check', () => {
    if (!existsSync(path.join(sandbox.dir, FORMAT_CONFIG))) return result('N/A', '1', '-', `no ${FORMAT_CONFIG} in the repo`);
    const sample = config.proof?.format;
    if (!sample || typeof sample.file !== 'string' || typeof sample.content !== 'string') return result('SKIPPED', '1', '-', `${FORMAT_CONFIG} exists: set proof.format { file, content } (unformatted text) in ${configFile}`);
    sandbox.write(sample.file, sample.content);
    sandbox.git('add', '--', sample.file);
    return pass(1, run('format-check.mjs', ['--mode=pre-commit']).status);
  }, { needsProbe: false });
  add('new-rule-needs-config-diff', 'a newly enabled rule needs a lint config change in the same diff', () => {
    editBaseline((data) => {
      data.enabledRules = [...data.enabledRules, 'proof/new-rule'];
    });
    return pass(1, guard('ci', [`--base=${seed}`]).status);
  }, { needsProbe: false });
  add('catch-all-scope', 'a catch-all frozen scope is rejected even with a config edit', () => {
    editBaseline((data) => {
      data.frozenScopes = [...(data.frozenScopes ?? []), '**'];
    });
    editConfig((data) => {
      data._proof = 'config edited';
    });
    return pass(1, guard('ci', [`--base=${seed}`]).status);
  }, { needsProbe: false });
  add('scope-without-config-diff', 'a new frozen scope without a config change is rejected', () => {
    editBaseline((data) => {
      data.frozenScopes = [...(data.frozenScopes ?? []), 'proof-scope/'];
    });
    return pass(1, guard('ci', [`--base=${seed}`]).status);
  }, { needsProbe: false });
  add('baseline-deleted', 'deleting a baseline that existed at the base is rejected', () => {
    rmSync(path.join(sandbox.dir, baselineFile));
    return pass(1, guard('ci', [`--base=${seed}`]).status);
  }, { needsProbe: false });
  add('config-deleted', 'deleting a gate config that existed at the base is rejected', () => {
    const sibling = 'trust-kit.proof-sibling.config.json';
    sandbox.write(sibling, `${JSON.stringify({ _proof: 'secondary gate' })}\n`);
    sandbox.git('add', '-A');
    sandbox.git('commit', '-q', '-m', 'secondary gate config');
    const withSibling = sandbox.sha();
    sandbox.git('rm', '-q', '--', sibling);
    return pass(1, guard('ci', [`--base=${withSibling}`]).status);
  }, { needsProbe: false });
  add('unknown-base', 'an unknown base sha exits 2, never 0', () => pass(2, guard('ci', [`--base=${NO_SHA}`]).status), { needsProbe: false });
  add('kit-tampered', 'an edited vendored kit file fails verify-vendor', () => {
    const target = path.join(sandbox.dir, kitDir, 'ratchet.mjs');
    writeFileSync(target, `${readFileSync(target, 'utf8')}\n// tampered\n`);
    const r = run('verify-vendor.mjs', [`--dir=${kitDir}`]);
    return pass(1, r.status, true, r.status === 2 ? 'the kit has no VERSION.json (not vendored)' : '');
  }, { needsProbe: false });
  add('config-narrowed', 'a narrowed config fails the config snapshot', () => {
    editConfig((data) => {
      data.excludeContains = [...(data.excludeContains ?? []), 'proof-narrowed'];
    });
    const r = run('config-snapshot.mjs', ['--mode=check', `--config=${configFile}`, '--json']);
    if (r.status === 0 && /"status":"skipped"/.test(r.stdout)) return result('N/A', '1', '-', 'the adapter has no describeConfig; narrowing is caught by the config-diff rule only');
    return pass(1, r.status, /LOOSENED|looser/i.test(r.out), 'output does not say LOOSENED');
  }, { needsProbe: false });
  const brokenAdapter = (name, body, mustSay) => () => {
    const keys = Object.keys(sandbox.readJson(configFile)).filter((key) => !key.startsWith('_') && !['adapter', 'roots', 'extensions', 'excludeContains', 'baseline', 'baseRef', 'fixCommand', 'updateCommand', 'relatedTestCommand', 'typecheckCommands', 'moduleRoots', 'safeFixRules', 'scopes', 'protectedConfigGlobs', 'proof'].includes(key));
    sandbox.write(name, `export const configKeys = ${JSON.stringify(keys)};\n${body}\n`);
    editConfig((data) => {
      data.adapter = `./${name}`;
    });
    const r = ratchet('check');
    return pass(2, r.status, mustSay.test(r.out), `exit 2 for the wrong reason: ${r.out.slice(0, 160)}`);
  };
  add('adapter-broken', 'a crashing adapter exits 2, never 0', brokenAdapter('proof-crash-adapter.mjs', "export async function analyze() { throw new Error('proof crash'); }", /crashed/), { needsProbe: false });
  add('commit-trailer', 'an AI co-author trailer is rejected by the commit-msg guard', () => {
    sandbox.write('proof-message-bad.txt', 'feat: add a thing\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n');
    sandbox.write('proof-message-good.txt', 'feat: add a thing\n\nCo-Authored-By: Jane Doe <jane@example.test>\n');
    const bad = run('commit-msg-guard.mjs', ['proof-message-bad.txt']);
    const good = run('commit-msg-guard.mjs', ['proof-message-good.txt']);
    return pass('1,0', `${bad.status},${good.status}`);
  }, { needsProbe: false });
  add('fileless-diagnostic', 'a diagnostic without a file exits 2', () => {
    const ruleName = rule || 'proof/rule';
    return brokenAdapter('proof-fileless-adapter.mjs', `export async function analyze() { return { enabledRules: [${JSON.stringify(ruleName)}], diagnostics: [{ rule: ${JSON.stringify(ruleName)}, message: 'no file' }] }; }`, /without a file/)();
  }, { needsProbe: false });

  const results = [];
  for (const scenario of scenarios) {
    let outcome;
    if (declared.has(scenario.id)) outcome = result('N/A', '-', '-', 'declared in proof.notApplicable');
    else if (scenario.needsProbe && !probe) outcome = result('SKIPPED', '-', '-', noProbe());
    else {
      reset();
      try {
        outcome = scenario.body();
      } catch (error) {
        if (error instanceof KitError) throw error;
        outcome = result('FAIL', '-', 'error', String(error?.message ?? error).slice(0, 200));
      }
    }
    results.push({ id: scenario.id, title: scenario.title, ...outcome });
  }
  return results;
}

/**
 * The proof scenarios drive the trust-kit CLI and its config names, so a repo on the lint-kit layout is refused with the
 * way to prove that gate instead (its own deliberate-violation checks), never half-proved. Both layouts in one repo is an error.
 */
function assertTrustKitLayout(root) {
  let layout;
  try {
    layout = detectLayout(root);
  } catch (error) {
    if (error instanceof LayoutError) throw new KitError(TOOL + ': ' + error.message, 2);
    throw error;
  }
  if (layout?.id !== 'lint-kit') return;
  throw new KitError(TOOL + ': ' + root + ' uses the lint-kit gate (' + layout.kitDir + '/, ' + layout.configs.join(', ') + '); this proof only drives the trust-kit layout. Prove the lint-kit gate by hand: add a deliberate violation of one enabled rule and run `' + layout.commands.check + '` (it must exit 1), then restore the file; then check the baseline guard with `' + layout.commands.guardBaseline + '`.', 2);
}

/**
 * Proves every kit config of a repo (or the named ones).
 * @param {{repo: string, configs?: string[], kit?: string}} input
 */
export function proveRepo({ repo, configs = [], kit }) {
  const root = path.resolve(repo);
  assertTrustKitLayout(root);
  const files = configs.length > 0 ? configs : configFilesOf(root);
  if (files.length === 0) throw new KitError(`${TOOL}: no trust-kit*.config.json in ${root}. Nothing to prove is an error, not a pass.`, 2);
  const kitDir = kitDirOf(root, kit);
  return files.map((configFile) => ({ config: configFile, results: proveConfig({ repo: root, configFile, kitDir }) }));
}

/**
 * Builds a throwaway repo with the pattern adapter, installs the kit into it and commits it.
 * @returns {{dir: string, cleanup: () => void}}
 */
export async function buildFixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-fixture-'));
  const git = (...args) => gitIn(dir, args);
  git('init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'Fixture'], ['user.email', 'fixture@example.test'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git('config', key, value);
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  writeFileSync(path.join(dir, 'README.md'), '# Fixture\n\nA small repo used to prove the gate.\n');
  writeFileSync(path.join(dir, 'src', 'index.js'), "export const answer = 42;\n");
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  await install({ repo: dir, adapters: ['pattern'], hooks: 'none', ci: 'none' });
  git('add', '-A');
  git('commit', '-q', '-m', 'install the gate');
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) };
}

const pad = (text, width) => String(text).padEnd(width);

function renderTable(proved) {
  const lines = [];
  for (const { config, results } of proved) {
    lines.push(`\nconfig: ${config}`);
    lines.push(`${pad('scenario', 28)}${pad('expected', 10)}${pad('observed', 10)}${pad('result', 9)}note`);
    for (const item of results) lines.push(`${pad(item.id, 28)}${pad(item.expected, 10)}${pad(item.observed, 10)}${pad(item.status === 'SKIPPED' ? 'SKIPPED' : item.status, 9)}${item.status === 'SKIPPED' ? `not evidence: ${item.note}` : item.note}`);
  }
  return lines.join('\n');
}

/**
 * CLI entry. @param {string[]} argv @param {string} cwd @returns {Promise<number>} exit code
 */
export async function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  const args = parseArgs(argv, { tool: TOOL, values: ['repo', 'kit'], lists: ['config'], flags: ['fixture', 'json', 'help'] });
  if (args.flags.help) {
    console.log(HELP);
    return 0;
  }
  if (args.flags.fixture === Boolean(args.values.repo)) throw new KitError(`${TOOL}: pass exactly one of --repo <path> or --fixture (try --help)`, 2);
  let fixture = null;
  try {
    if (args.flags.fixture) fixture = await buildFixture();
    const repo = fixture ? fixture.dir : path.resolve(cwd, args.values.repo);
    const proved = proveRepo({ repo, configs: args.lists.config, kit: args.values.kit });
    const all = proved.flatMap((entry) => entry.results);
    const failed = all.filter((item) => item.status === 'FAIL');
    const skipped = all.filter((item) => item.status === 'SKIPPED');
    const ok = failed.length === 0 && skipped.length === 0;
    if (args.flags.json) console.log(JSON.stringify({ tool: TOOL, ok, repo: fixture ? '<fixture>' : repo, proved }));
    else {
      console.log(renderTable(proved));
      console.log(`\n${TOOL}: ${all.filter((item) => item.status === 'PASS').length} passed, ${failed.length} failed, ${skipped.length} skipped (not evidence), ${all.filter((item) => item.status === 'N/A').length} not applicable.`);
      if (!ok) console.error(`${TOOL}: FAIL the gate did not behave as required. A failed proof means the gate lets that bypass through; fix the gate, never the expected code.`);
    }
    return ok ? 0 : 1;
  } finally {
    fixture?.cleanup();
  }
}

if (isMain(import.meta.url)) await runCli(TOOL, () => main());
