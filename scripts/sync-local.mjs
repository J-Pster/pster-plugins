#!/usr/bin/env node
/**
 * Syncs this plugin marketplace repo directly to every local AI agent on this machine
 * with zero cached copies:
 *   - Orca / Codex / universal: ~/.agents/skills/<skill> -> <repo>/plugins/<p>/skills/<skill>
 *   - Claude Code:              ~/.claude/skills/<skill> -> <repo>/plugins/<p>/skills/<skill>
 *                               + hooks from each plugin's hooks/hooks.json in ~/.claude/settings.json
 *                               + disables duplicate cached plugin entries in enabledPlugins
 *   - Antigravity:              ~/.gemini/config/skills.json entries pointing to real skill folders
 *
 * Usage:
 *   node scripts/sync-local.mjs                 # sync links, hooks, and Antigravity skills.json
 *   node scripts/sync-local.mjs --check         # read-only drift check (exit 1 if out of sync)
 *   node scripts/sync-local.mjs --install-hooks # also wire .git/hooks/post-merge & post-checkout
 *   node scripts/sync-local.mjs --force         # replace conflicting non-link skill directories
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const HOME = os.homedir();
const IS_WIN = process.platform === 'win32';

const args = new Set(process.argv.slice(2));
const CHECK_ONLY = args.has('--check');
const INSTALL_HOOKS = args.has('--install-hooks');
const FORCE = args.has('--force');

const toForward = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '');
const normCmp = (p) => {
  const f = toForward(path.resolve(p));
  return IS_WIN ? f.toLowerCase() : f;
};
const isInsideRepo = (p) => {
  const n = normCmp(p);
  const r = normCmp(REPO_ROOT);
  return n === r || n.startsWith(r + '/');
};

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function discoverMarketplace() {
  const manifestPath = path.join(REPO_ROOT, '.claude-plugin', 'marketplace.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing marketplace manifest: ${manifestPath}`);
  }
  const manifest = readJson(manifestPath);
  const marketplaceName = manifest.name;
  const plugins = [];
  const skills = new Map(); // skillName -> { pluginName, skillDir }

  for (const entry of manifest.plugins ?? []) {
    const pluginDir = path.resolve(REPO_ROOT, entry.source);
    if (!fs.existsSync(pluginDir)) continue;

    const skillsRoot = path.join(pluginDir, 'skills');
    const hooksFile = path.join(pluginDir, 'hooks', 'hooks.json');
    const pluginInfo = {
      name: entry.name,
      dir: pluginDir,
      skillsRoot: fs.existsSync(skillsRoot) ? skillsRoot : null,
      hooksFile: fs.existsSync(hooksFile) ? hooksFile : null,
    };
    plugins.push(pluginInfo);

    if (pluginInfo.skillsRoot) {
      for (const dirent of fs.readdirSync(pluginInfo.skillsRoot, { withFileTypes: true })) {
        if (!dirent.isDirectory()) continue;
        const skillDir = path.join(pluginInfo.skillsRoot, dirent.name);
        if (!fs.existsSync(path.join(skillDir, 'SKILL.md'))) continue;
        if (skills.has(dirent.name)) {
          throw new Error(
            `Duplicate skill "${dirent.name}" in plugins "${skills.get(dirent.name).pluginName}" and "${entry.name}"`
          );
        }
        skills.set(dirent.name, { pluginName: entry.name, skillDir });
      }
    }
  }

  return { marketplaceName, plugins, skills };
}

function createDirLink(linkPath, targetDir) {
  fs.symlinkSync(targetDir, linkPath, IS_WIN ? 'junction' : 'dir');
}

function removeLinkOnly(linkPath) {
  const stat = fs.lstatSync(linkPath);
  if (!stat.isSymbolicLink()) {
    throw new Error(`Refusing to remove non-link path: ${linkPath}`);
  }
  if (IS_WIN) {
    fs.rmdirSync(linkPath);
  } else {
    fs.unlinkSync(linkPath);
  }
}

function syncLinksDir(destDir, skills, label, report) {
  if (!CHECK_ONLY) {
    fs.mkdirSync(destDir, { recursive: true });
  } else if (!fs.existsSync(destDir)) {
    report.drift.push(`[${label}] directory does not exist: ${destDir}`);
    return;
  }

  // 1. Ensure every skill in this repo has a valid link
  for (const [skillName, { skillDir }] of skills) {
    const linkPath = path.join(destDir, skillName);
    let stat = null;
    try {
      stat = fs.lstatSync(linkPath);
    } catch {
      stat = null;
    }

    if (!stat) {
      if (CHECK_ONLY) {
        report.drift.push(`[${label}] missing link: ${skillName} -> ${skillDir}`);
      } else {
        createDirLink(linkPath, skillDir);
        report.changed.push(`[${label}] linked ${skillName}`);
      }
      continue;
    }

    if (stat.isSymbolicLink()) {
      const currentTarget = path.resolve(destDir, fs.readlinkSync(linkPath));
      if (normCmp(currentTarget) !== normCmp(skillDir)) {
        if (CHECK_ONLY) {
          report.drift.push(`[${label}] wrong target for ${skillName}: ${currentTarget} (expected ${skillDir})`);
        } else {
          removeLinkOnly(linkPath);
          createDirLink(linkPath, skillDir);
          report.changed.push(`[${label}] relinked ${skillName}`);
        }
      }
      continue;
    }

    // Existing non-link directory
    if (FORCE && !CHECK_ONLY) {
      fs.rmSync(linkPath, { recursive: true, force: true });
      createDirLink(linkPath, skillDir);
      report.changed.push(`[${label}] replaced real dir with link: ${skillName}`);
    } else {
      report.drift.push(
        `[${label}] real directory conflicts with repo skill "${skillName}" at ${linkPath} (merge local edits to repo or re-run with --force)`
      );
    }
  }

  // 2. Prune stale/dangling links in destDir that point inside THIS repo
  for (const name of fs.readdirSync(destDir)) {
    const entryPath = path.join(destDir, name);
    let stat;
    try {
      stat = fs.lstatSync(entryPath);
    } catch {
      continue;
    }
    if (!stat.isSymbolicLink()) continue;
    const target = path.resolve(destDir, fs.readlinkSync(entryPath));
    if (!isInsideRepo(target)) continue;
    if (!skills.has(name) || !fs.existsSync(target)) {
      if (CHECK_ONLY) {
        report.drift.push(`[${label}] stale link pointing into this repo: ${name} -> ${target}`);
      } else {
        removeLinkOnly(entryPath);
        report.changed.push(`[${label}] pruned stale link ${name}`);
      }
    }
  }
}

function syncAntigravitySkillsJson(_plugins, report) {
  const skillsJsonPath = path.join(HOME, '.gemini', 'config', 'skills.json');
  const agentsSkillsPath = toForward(path.join(HOME, '.agents', 'skills'));

  let data = { entries: [] };
  if (fs.existsSync(skillsJsonPath)) {
    data = readJson(skillsJsonPath);
    if (!Array.isArray(data.entries)) data.entries = [];
  } else if (CHECK_ONLY) {
    report.drift.push(`[antigravity] missing ${skillsJsonPath}`);
    return;
  }

  const existingKeys = new Set();
  const nextEntries = [];
  let dirty = false;

  for (const entry of data.entries) {
    if (!entry || typeof entry.path !== 'string') {
      nextEntries.push(entry);
      continue;
    }
    const norm = toForward(entry.path);
    const key = IS_WIN ? norm.toLowerCase() : norm;

    // Prune direct repo plugin paths so skills are registered once via ~/.agents/skills
    if (isInsideRepo(norm)) {
      dirty = true;
      report[CHECK_ONLY ? 'drift' : 'changed'].push(`[antigravity] prune duplicate repo skills.json entry: ${norm}`);
      continue;
    }
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      nextEntries.push({ ...entry, path: norm });
    } else {
      dirty = true;
      report[CHECK_ONLY ? 'drift' : 'changed'].push(`[antigravity] prune duplicate skills.json entry: ${norm}`);
    }
  }

  const reqKey = IS_WIN ? agentsSkillsPath.toLowerCase() : agentsSkillsPath;
  if (!existingKeys.has(reqKey)) {
    existingKeys.add(reqKey);
    nextEntries.push({ path: agentsSkillsPath });
    dirty = true;
    report[CHECK_ONLY ? 'drift' : 'changed'].push(`[antigravity] add skills.json entry: ${agentsSkillsPath}`);
  }

  if (dirty && !CHECK_ONLY) {
    writeJsonAtomic(skillsJsonPath, { ...data, entries: nextEntries });
  }
}

function resolveHookVars(value, pluginRootForward) {
  if (typeof value === 'string') {
    return value.replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, pluginRootForward);
  }
  if (Array.isArray(value)) {
    return value.map((v) => resolveHookVars(v, pluginRootForward));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = resolveHookVars(v, pluginRootForward);
    }
    return out;
  }
  return value;
}

function syncClaudeSettings(marketplaceName, plugins, report) {
  const settingsPath = path.join(HOME, '.claude', 'settings.json');
  if (!fs.existsSync(settingsPath)) return;

  const settings = readJson(settingsPath);
  let dirty = false;

  // 1. Disable cached plugin copies for this marketplace so Claude uses live repo links
  if (settings.enabledPlugins && typeof settings.enabledPlugins === 'object') {
    for (const plugin of plugins) {
      const key = `${plugin.name}@${marketplaceName}`;
      if (settings.enabledPlugins[key] === true) {
        dirty = true;
        if (CHECK_ONLY) {
          report.drift.push(`[claude] cached plugin still enabled in settings.json: ${key}`);
        } else {
          settings.enabledPlugins[key] = false;
          report.changed.push(`[claude] disabled cached plugin ${key}`);
        }
      }
    }
  }

  // 2. Ensure marketplace points to this local repo directory if present
  if (settings.extraKnownMarketplaces?.[marketplaceName]?.source) {
    const src = settings.extraKnownMarketplaces[marketplaceName].source;
    if (src.source !== 'directory' || normCmp(src.path ?? '') !== normCmp(REPO_ROOT)) {
      dirty = true;
      if (CHECK_ONLY) {
        report.drift.push(`[claude] extraKnownMarketplaces.${marketplaceName} does not point to ${REPO_ROOT}`);
      } else {
        settings.extraKnownMarketplaces[marketplaceName].source = {
          source: 'directory',
          path: REPO_ROOT,
        };
        report.changed.push(`[claude] pointed extraKnownMarketplaces.${marketplaceName} to ${REPO_ROOT}`);
      }
    }
  }

  // 3. Ensure hooks from each plugin's hooks/hooks.json are wired directly to repo paths
  //    and prune stale or duplicate entries pointing inside THIS repo.
  if (!settings.hooks || typeof settings.hooks !== 'object') {
    settings.hooks = {};
  }
  const repoRootForward = toForward(REPO_ROOT);
  const repoRootNeedle = IS_WIN ? repoRootForward.toLowerCase() : repoRootForward;
  const entryTouchesThisRepo = (entry) => {
    const s = toForward(JSON.stringify(entry));
    return (IS_WIN ? s.toLowerCase() : s).includes(repoRootNeedle);
  };

  const desiredByEvent = new Map(); // eventName -> [{ pluginName, resolved, serialized }]
  for (const plugin of plugins) {
    if (!plugin.hooksFile) continue;
    const pluginHooksDoc = readJson(plugin.hooksFile);
    const pluginRootForward = toForward(plugin.dir);
    const hooksByEvent = pluginHooksDoc.hooks ?? {};

    for (const [eventName, eventEntries] of Object.entries(hooksByEvent)) {
      if (!Array.isArray(eventEntries)) continue;
      if (!desiredByEvent.has(eventName)) desiredByEvent.set(eventName, []);
      for (const rawEntry of eventEntries) {
        const resolved = resolveHookVars(rawEntry, pluginRootForward);
        desiredByEvent.get(eventName).push({
          pluginName: plugin.name,
          resolved,
          serialized: JSON.stringify(resolved),
        });
      }
    }
  }

  const allEvents = new Set([...Object.keys(settings.hooks), ...desiredByEvent.keys()]);
  for (const eventName of allEvents) {
    const current = Array.isArray(settings.hooks[eventName]) ? settings.hooks[eventName] : [];
    const desiredList = desiredByEvent.get(eventName) ?? [];
    const desiredSet = new Set(desiredList.map((d) => d.serialized));
    const kept = [];
    const seen = new Set();

    for (const entry of current) {
      const ser = JSON.stringify(entry);
      if (entryTouchesThisRepo(entry)) {
        if (!desiredSet.has(ser) || seen.has(ser)) {
          dirty = true;
          report[CHECK_ONLY ? 'drift' : 'changed'].push(
            `[claude] pruned stale/duplicate ${eventName} hook pointing into this repo`
          );
          continue;
        }
      }
      seen.add(ser);
      kept.push(entry);
    }

    for (const item of desiredList) {
      if (!seen.has(item.serialized)) {
        dirty = true;
        if (CHECK_ONLY) {
          report.drift.push(`[claude] missing ${eventName} hook from plugin "${item.pluginName}"`);
        } else {
          kept.push(item.resolved);
          seen.add(item.serialized);
          report.changed.push(`[claude] wired ${eventName} hook from plugin "${item.pluginName}"`);
        }
      }
    }

    if (!CHECK_ONLY && (kept.length > 0 || Object.prototype.hasOwnProperty.call(settings.hooks, eventName))) {
      settings.hooks[eventName] = kept;
    }
  }

  if (dirty && !CHECK_ONLY) {
    writeJsonAtomic(settingsPath, settings);
  }
}

function installGitHooks(report) {
  const gitHooksDir = path.join(REPO_ROOT, '.git', 'hooks');
  if (!fs.existsSync(gitHooksDir)) {
    report.drift.push(`[git] .git/hooks not found at ${gitHooksDir}`);
    return;
  }

  const marker = '# sync-local-plugins';
  const snippet = `${marker}\nnode "$(git rev-parse --show-toplevel)/scripts/sync-local.mjs"\n`;

  for (const hookName of ['post-merge', 'post-checkout']) {
    const hookPath = path.join(gitHooksDir, hookName);
    let content = '';
    if (fs.existsSync(hookPath)) {
      content = fs.readFileSync(hookPath, 'utf8');
      if (content.includes(marker)) continue;
      content = content.replace(/\s*$/, '\n\n') + snippet;
    } else {
      content = `#!/bin/sh\n${snippet}`;
    }
    fs.writeFileSync(hookPath, content, { encoding: 'utf8', mode: 0o755 });
    report.changed.push(`[git] installed .git/hooks/${hookName}`);
  }
}

function main() {
  const { marketplaceName, plugins, skills } = discoverMarketplace();
  const report = { changed: [], drift: [] };

  syncLinksDir(path.join(HOME, '.agents', 'skills'), skills, 'orca/agents', report);
  syncLinksDir(path.join(HOME, '.claude', 'skills'), skills, 'claude', report);
  syncAntigravitySkillsJson(plugins, report);
  syncClaudeSettings(marketplaceName, plugins, report);

  if (INSTALL_HOOKS && !CHECK_ONLY) {
    installGitHooks(report);
  }

  console.log(
    `[${marketplaceName}] ${plugins.length} plugin(s), ${skills.size} skill(s) scanned from ${REPO_ROOT}`
  );
  for (const msg of report.changed) console.log(`  + ${msg}`);
  for (const msg of report.drift) console.error(`  ! ${msg}`);

  if (report.drift.length > 0) {
    process.exitCode = 1;
  } else if (report.changed.length === 0) {
    console.log('  OK: everything is already in sync.');
  }
}

main();
