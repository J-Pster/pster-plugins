#!/usr/bin/env node
/**
 * layout.mjs: which gate layout a repo uses, and where everything of that layout lives. The one place that knows.
 *
 *   trust-kit  this plugin's own gate: `trust-kit.config.json` and `trust-kit.<name>.config.json`, the vendored kit
 *              in `tools/trust-kit/` (or the `kitDir` of `.trust-pyramid/config.json`) with `VERSION.json`
 *              ({ version, sha256, sourceId }), `trust-baseline*.json`, `config-snapshot.<name>.json`.
 *   lint-kit   the lint-kit gate: `lint-kit.config.json` and `lint-kit.<name>.json`, the vendored kit in
 *              `tools/lint-kit/` (scripts under `src/`) with `VERSION.json` ({ tag, commit, sha256 }),
 *              `lint-baseline*.json`, `config-snapshot.<name>.json`, coverage by the kit repo's own `coverage.mjs`.
 *
 * A repo is on a layout when ANY of its markers exists: a gate config at the root, a baseline file at the root, or the
 * vendored kit directory. `.trust-pyramid/` alone is not a marker (it also holds verification state that either layout
 * may use). Markers of both layouts is an error, never a pick: two gates in one repo is a half migration someone must
 * resolve. No markers is `null`: the repo has no gate yet.
 *
 * `detectLayout(repo)` parses once (configs, baselines, VERSION.json) and returns a plain object; every script reads
 * that object instead of re-deriving paths. A malformed `.trust-pyramid/config.json` or `VERSION.json` throws
 * LayoutError (exit 2): a broken marker is never read as "no layout".
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KitError } from './kit/lib/cli.mjs';
import { COMMIT_CONFIG_FILE, GATE_CONFIG_PATTERN, repoKitDir } from './kit/lib/config.mjs';

export class LayoutError extends Error {
  constructor(message, code = 2) {
    super(message);
    this.name = 'LayoutError';
    this.code = code;
  }
}

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const LINT_KIT_CONFIG_PATTERN = /^lint-kit\.[\w-]+\.json$/;
const LINT_KIT_DIR = 'tools/lint-kit';
const SNAPSHOT_PATTERN = /^config-snapshot\.[\w-]+\.json$/;

const asPosix = (file) => file.replaceAll('\\', '/');
const rootFiles = (repo) => readdirSync(repo, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
const isDir = (dir) => existsSync(dir) && statSync(dir).isDirectory();

function readVersionFile(repo, kitDir) {
  const file = path.join(repo, kitDir, 'VERSION.json');
  if (!existsSync(file)) return { meta: null, version: null };
  let meta;
  try {
    meta = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (error) {
    throw new LayoutError(`${kitDir}/VERSION.json is not valid JSON: ${error.message}`);
  }
  const raw = typeof meta?.version === 'string' ? meta.version : typeof meta?.tag === 'string' ? meta.tag : null;
  return { meta, version: raw === null ? null : raw.replace(/^v/, '') };
}

/** Baseline files named by the gate configs, when the config sets `baseline` (the default name otherwise matches the pattern). */
function configuredBaselines(repo, configs) {
  const names = [];
  for (const name of configs) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(path.join(repo, name), 'utf8').replace(/^﻿/, ''));
    } catch (error) {
      throw new LayoutError(`${name} is not valid JSON: ${error.message}`);
    }
    if (typeof parsed?.baseline === 'string' && parsed.baseline !== '') names.push(asPosix(parsed.baseline));
  }
  return names;
}

/** The vendored kit directory of a trust-kit repo; the kit's own error for a malformed config is re-raised as a LayoutError. */
function trustKitDir(repo) {
  try {
    return repoKitDir(repo);
  } catch (error) {
    if (error instanceof KitError) throw new LayoutError(error.message.replace(/^trust-kit: /, ''));
    throw error;
  }
}

const SPECS = {
  'trust-kit': {
    id: 'trust-kit',
    isConfig: (name) => GATE_CONFIG_PATTERN.test(name) && name !== COMMIT_CONFIG_FILE,
    isBaseline: (name) => /^trust-baseline(\.[\w-]+)?\.json$/.test(name),
    defaultConfig: 'trust-kit.config.json',
    kitDirOf: trustKitDir,
    scriptsSubdir: '',
    configFlag: (name) => `--config=${name}`,
  },
  'lint-kit': {
    id: 'lint-kit',
    isConfig: (name) => LINT_KIT_CONFIG_PATTERN.test(name),
    isBaseline: (name) => /^lint-baseline(\.[\w-]+)?\.json$/.test(name),
    defaultConfig: 'lint-kit.config.json',
    kitDirOf: () => LINT_KIT_DIR,
    scriptsSubdir: 'src',
    configFlag: (name) => `--config=${name}`,
  },
};

/** What marks `repo` as being on `spec`. */
function markersOf(repo, files, spec) {
  const kitDir = spec.kitDirOf(repo);
  return [
    ...files.filter(spec.isConfig),
    ...files.filter(spec.isBaseline),
    ...(isDir(path.join(repo, kitDir)) ? [`${kitDir}/`] : []),
  ];
}

function buildCommands(layout, repo) {
  const { id, scriptsDir, configs, defaultConfig } = layout;
  const scripts = id === 'lint-kit' ? packageScripts(repo) : {};
  const ratchet = (mode, config) => `node ${scriptsDir}/ratchet.mjs --mode=${mode}${config && config !== defaultConfig ? ` ${SPECS[id].configFlag(config)}` : ''}`;
  const perConfig = (mode) => (configs.length > 0 ? configs : [defaultConfig]).map((config) => ratchet(mode, config));
  const npmCheck = typeof scripts.lint === 'string' ? 'npm run lint' : null;
  const npmUpdate = typeof scripts['lint:update'] === 'string' ? 'npm run lint:update' : null;
  const docScript = `${scriptsDir}/rules-doc.mjs`;
  const docAvailable = existsSync(path.join(repo, docScript));
  return {
    check: npmCheck ?? perConfig('check').join(' && '),
    update: npmUpdate ?? perConfig('update').join(' && '),
    ratchetCheck: perConfig('check'),
    ratchetUpdate: perConfig('update'),
    rulesDoc: docAvailable ? { script: docScript, write: `node ${docScript} --write`, check: `node ${docScript} --check` } : null,
    guardBaseline: `node ${scriptsDir}/guard-baseline.mjs --mode=ci`,
    verifyVendor: `node ${layout.kitDir}/verify-vendor.mjs`,
    burnDown: `node ${scriptsDir}/burn-down.mjs`,
    burnReport: `node ${scriptsDir}/burn-report.mjs`,
    coverage: id === 'lint-kit' ? 'node <lint-kit repo>/coverage.mjs --root <folder with the repos>' : `node ${asPosix(path.join(PLUGIN_ROOT, 'skills', 'trust-coverage', 'scripts', 'coverage.mjs'))} --root <folder with the repos>`,
  };
}

function packageScripts(repo) {
  const file = path.join(repo, 'package.json');
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')).scripts ?? {};
  } catch (error) {
    throw new LayoutError(`package.json is not valid JSON: ${error.message}`);
  }
}

/**
 * @param {string} repo repo root
 * @returns {null | {
 *   id: 'trust-kit'|'lint-kit', repo: string, kitDir: string, scriptsDir: string, vendored: boolean,
 *   versionFile: string, version: string|null, versionMeta: object|null, defaultConfig: string,
 *   configs: string[], baselines: string[], snapshots: string[], markers: string[],
 *   commands: {check: string, update: string, ratchetCheck: string[], ratchetUpdate: string[],
 *     rulesDoc: null|{script: string, write: string, check: string}, guardBaseline: string,
 *     verifyVendor: string, burnDown: string, burnReport: string, coverage: string}}}
 *   `null` when the repo has no gate. Throws LayoutError when both layouts are present or a marker file is malformed.
 */
export function detectLayout(repo) {
  const root = path.resolve(repo);
  if (!isDir(root)) throw new LayoutError(`${repo} is not a directory`);
  const files = rootFiles(root);
  const found = Object.values(SPECS).map((spec) => ({ spec, markers: markersOf(root, files, spec) })).filter((item) => item.markers.length > 0);
  if (found.length === 0) return null;
  if (found.length > 1) {
    const lines = found.map(({ spec, markers }) => `  ${spec.id}: ${markers.join(', ')}`);
    throw new LayoutError(`${root} has gate files of two layouts, which is a half migration:\n${lines.join('\n')}\nKeep one gate: remove the files of the layout you are leaving (configs, baselines, vendored kit, hooks and CI steps), then run the check again.`);
  }
  const { spec, markers } = found[0];
  const kitDir = spec.kitDirOf(root);
  const configs = files.filter(spec.isConfig);
  const baselines = [...new Set([...files.filter(spec.isBaseline), ...configuredBaselines(root, configs).filter((name) => existsSync(path.join(root, name)))])].sort();
  const { meta, version } = readVersionFile(root, kitDir);
  const layout = {
    id: spec.id,
    repo: root,
    kitDir,
    scriptsDir: spec.scriptsSubdir === '' ? kitDir : `${kitDir}/${spec.scriptsSubdir}`,
    vendored: isDir(path.join(root, kitDir)),
    versionFile: `${kitDir}/VERSION.json`,
    version,
    versionMeta: meta,
    defaultConfig: spec.defaultConfig,
    configs,
    baselines,
    snapshots: files.filter((name) => SNAPSHOT_PATTERN.test(name)),
    markers,
  };
  return { ...layout, commands: buildCommands(layout, root) };
}

/** Like `detectLayout`, but a repo with no gate is an error that says what to do. */
export function requireLayout(repo, what = 'this command') {
  const layout = detectLayout(repo);
  if (layout === null) {
    throw new LayoutError(`no gate in ${path.resolve(repo)} (no trust-kit.*.config.json, no lint-kit.*.json, no vendored kit), so ${what} has nothing to work on. Install the gate first with the ratchet-gate skill.`);
  }
  return layout;
}

const HELP = `Usage: node layout.mjs [--repo <dir>] [--json]

Prints which gate layout (trust-kit or lint-kit) the repo uses and where its configs, baselines and commands live.
Exit 0 when a layout is found, 1 when the repo has none, 2 on a layout error (both layouts, malformed marker file).`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(HELP);
  } else {
    const i = args.indexOf('--repo');
    const repo = i >= 0 ? args[i + 1] : process.cwd();
    try {
      const layout = detectLayout(repo);
      if (layout === null) {
        console.log(args.includes('--json') ? 'null' : 'no gate layout found');
        process.exitCode = 1;
      } else {
        console.log(args.includes('--json') ? JSON.stringify(layout, null, 2) : `${layout.id} ${layout.version ?? ''}`.trim());
      }
    } catch (err) {
      if (!(err instanceof LayoutError)) throw err;
      console.error(err.message);
      process.exitCode = 2;
    }
  }
}
