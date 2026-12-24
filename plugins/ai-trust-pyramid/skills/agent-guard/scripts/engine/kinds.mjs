// kinds.mjs: the seven rule kinds (shell-verb, shell-regex, path-write, tool-name, agent-model,
// text-growth, custom) plus tool grouping, path specs and the per-call view.
//
// A kind has validate(match, info) -> string[] (load-time errors, so a typo fails loud) and
// run(rule, view, ctx, config) -> null | {detail?: string}. `detail` never carries command arguments.

import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkCloudPolicy, cloudCalls, resolvePolicy } from './aws-calls.mjs';
import {
  DEFAULT_VALUE_OPTIONS,
  WRITE_VERB,
  commandDirs,
  expandPlaceholders,
  matchVerb,
  parseSimple,
  skipOptions,
  splitSimpleCommands,
} from './commands.mjs';
import { nestedCommands, splitSegments } from './shell-segments.mjs';
import { checkWorkflowModels } from './workflow-models.mjs';
import { matchKey, normalizeCommand, normalizeFilePath, realPathOf } from './normalize.mjs';

// ---------------------------------------------------------------- regex and path specs

/** A redirect of stdout or stderr into a null sink (`> /dev/null`, `2>NUL`, `>$null`): it writes no file. */
const NULL_SINK_REDIRECT = /(?:^|\s)\d?>>?\s*(?:\/dev\/null|nul|\$null)(?=$|[\s;&|)])/gi;

const rxCache = new Map();

/** Compile (and cache) a regex source. {{GIT}} expands to the git prefix. Throws on a bad source. */
export function rx(source, flags = 'i') {
  const key = `${flags}/${source}`;
  let re = rxCache.get(key);
  if (!re) {
    re = new RegExp(expandPlaceholders(source), flags);
    rxCache.set(key, re);
  }
  return re;
}

const specCache = new Map();

function globToRegexSource(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        out += '.*';
        i += 1;
      } else {
        out += '[^/]*';
      }
    } else if (c === '?') {
      out += '[^/]';
    } else {
      out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return out;
}

/**
 * A path spec is a glob (`**\/.claude/hooks/**`, `trust-baseline*.json`) or `re:<regex>`.
 * `file` tests a file path; `mention` finds the path inside shell text. Case-insensitive.
 * @returns {{file: RegExp, mention: RegExp}}
 */
export function compilePathSpec(spec) {
  let c = specCache.get(spec);
  if (c) return c;
  if (spec.startsWith('re:')) {
    const re = new RegExp(spec.slice(3), 'i');
    c = { file: re, mention: re };
  } else {
    let g = spec.replace(/\\/g, '/').toLowerCase();
    const anchored = g.startsWith('/') || /^[a-z]:\//.test(g);
    g = g.replace(/^\*\*\//, '');
    const dirMode = g.endsWith('/**') || g.endsWith('/');
    g = g.replace(/\/\*\*$|\/$/, '');
    const core = globToRegexSource(g);
    const head = anchored ? '^' : '(?:^|/)';
    c = {
      file: new RegExp(`${head}${core}${dirMode ? '/.+$' : '$'}`, 'i'),
      mention: new RegExp(`(?<![\\w.-])${core}${dirMode ? '/' : '(?![\\w.-])'}`, 'i'),
    };
  }
  specCache.set(spec, c);
  return c;
}

/** A file path made absolute against the hook cwd and normalized (see normalizeFilePath). '' stays ''. */
function resolvedPath(path, cwd) {
  if (String(path ?? '') === '') return '';
  return normalizeFilePath(path, { cwd: cwd || process.cwd() });
}

/** Does a file path match any spec? Tests the normalized path and its real (8.3, link resolved) form. */
export function pathMatches(specs, path) {
  const norm = normalizeFilePath(path);
  const keys = [matchKey(norm), matchKey(realPathOf(norm))];
  return specs.some((s) => keys.some((k) => compilePathSpec(s).file.test(k)));
}

function mentionsPath(specs, text) {
  const t = text.replace(/\\/g, '/');
  return specs.some((s) => compilePathSpec(s).mention.test(t));
}

const dirCache = new Map();

/**
 * The directory that holds a protected file spec (`**\/.trust-pyramid/agent-guard.rules.json` has
 * `.trust-pyramid`; `**\/tools/trust-kit/**` has `tools/trust-kit`), as two regexes over shell text:
 * `alone` (the directory itself, or a glob below it) and `cd` (a cd-like command into it).
 * Specs without a literal parent directory contribute nothing.
 */
function protectedDirRegexes(spec) {
  if (spec.startsWith('re:')) return null;
  let c = dirCache.get(spec);
  if (c !== undefined) return c;
  let g = spec.replace(/\\/g, '/').toLowerCase().replace(/^\*\*\//, '');
  g = g.endsWith('/**') || g.endsWith('/') ? g.replace(/\/\*\*$|\/$/, '') : g.slice(0, Math.max(g.lastIndexOf('/'), 0));
  c = null;
  if (g && !/[*?]/.test(g)) {
    const core = globToRegexSource(g);
    const alone = `(?<![\\w.-])${core}(?:/[^\\s;&|]*[*?][^\\s;&|]*)?(?=[\\s;&|"'*]|$)`;
    c = {
      alone: new RegExp(alone, 'i'),
      cd: new RegExp(`\\b(?:cd|chdir|pushd|set-location|sl)\\b[^;&|\\n]*${alone}`, 'i'),
    };
  }
  dirCache.set(spec, c);
  return c;
}

/** A write verb aimed at a protected directory itself (rm -r dir, mv dir x, dir/*.json) or run after a cd into it. */
function writesProtectedDir(specs, text) {
  const t = text.replace(/\\/g, '/');
  if (!WRITE_VERB.test(t)) return false;
  return specs.some((s) => {
    const d = protectedDirRegexes(s);
    return d !== null && (d.alone.test(t) || d.cd.test(t));
  });
}

// ---------------------------------------------------------------- tools and views

// MCP tools that run a shell command string (terminal, sandbox) are shell tools too.
const SHELL = /^(?:Bash|PowerShell)$|^mcp__.+__(?:run_in_terminal|sandbox_exec|execute_command|exec_command)$/;
const FILE = /^(?:Write|Edit|MultiEdit|NotebookEdit)$|^mcp__.+__(?:write|edit|move|create)_file$/;
const AGENT = /^(?:Agent|Task|Workflow)$/;

export function toolGroup(toolName) {
  if (SHELL.test(toolName)) return 'shell';
  if (FILE.test(toolName)) return 'file';
  if (AGENT.test(toolName)) return 'agent';
  return 'other';
}

const GROUP_OF = { '@shell': 'shell', '@file': 'file', '@agent': 'agent' };

/** Does a rule's `tools` list (or the kind default) include this tool? */
export function ruleAppliesToTool(rule, toolName) {
  const tools = rule.tools ?? KINDS[rule.match.kind].defaultTools(rule.match);
  const group = toolGroup(toolName);
  return tools.some((t) => {
    if (t === '@any') return true;
    if (GROUP_OF[t]) return GROUP_OF[t] === group;
    return new RegExp(`^(?:${t})$`).test(toolName);
  });
}

function lazy(fn) {
  let done = false;
  let v;
  return () => {
    if (!done) {
      v = fn();
      done = true;
    }
    return v;
  };
}

function fileEdits(input, ctx) {
  const ti = input.tool_input ?? {};
  const name = input.tool_name;
  const path = ti.file_path ?? ti.notebook_path ?? ti.path ?? ti.filePath ?? ti.destination ?? '';
  const edit = (p, newText, oldText) => ({ path: resolvedPath(p, ctx.cwd), newText: String(newText ?? ''), old: () => String(oldText ?? '') });
  if (name === 'Edit') return [edit(path, ti.new_string, ti.old_string)];
  if (name === 'NotebookEdit') return [edit(ti.notebook_path, ti.new_source, '')];
  if (Array.isArray(ti.edits)) {
    return ti.edits.map((e) => edit(path, e?.new_string ?? e?.newText, e?.old_string ?? e?.oldText));
  }
  if (/move_file$/.test(name)) return [edit(ti.source, '', ''), edit(ti.destination, '', '')];
  const p = String(path);
  return [
    {
      path: resolvedPath(p, ctx.cwd),
      newText: String(ti.content ?? ti.new_string ?? ti.text ?? ''),
      old: () => ctx.readExisting(resolvedPath(p, ctx.cwd)),
    },
  ];
}

/** Everything a kind may need about one tool call, computed lazily. */
export function buildView(input, ctx) {
  const group = toolGroup(input.tool_name);
  const view = { group, input, toolName: input.tool_name };
  if (group === 'shell') {
    const base = normalizeCommand(input.tool_input?.command);
    // What `bash -c "..."`, `powershell -Command ...`, `cmd /c ...`, Start-Process and iex run is appended,
    // so every rule sees the inner commands as well.
    const inner = nestedCommands(base.text);
    const n = inner.length
      ? { ...base, text: [base.text, ...inner].join('\n'), code: [base.code, ...inner.map((c) => normalizeCommand(c).code)].join('\n') }
      : base;
    const dirs = lazy(() => commandDirs(n.text, ctx.cwd, { env: ctx.env }));
    const segments = lazy(() => splitSegments(n.text).map((text) => ({ text, code: normalizeCommand(text).code })));
    view.shell = { ...n, dirs, segments };
  }
  if (group === 'file') view.edits = lazy(() => fileEdits(input, ctx));
  return view;
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const strList = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');

function checkRegexes(match, keys) {
  const errors = [];
  for (const k of keys) {
    const vals = match[k] === undefined ? [] : Array.isArray(match[k]) ? match[k] : [match[k]];
    for (const v of vals) {
      if (typeof v !== 'string') {
        errors.push(`match.${k} must be a string or list of strings`);
        continue;
      }
      try {
        rx(v, match.flags ?? 'i');
      } catch (e) {
        errors.push(`match.${k} is not a valid regex: ${e.message}`);
      }
    }
  }
  return errors;
}

function checkSpecs(specs, label) {
  if (!strList(specs) || specs.length === 0) return [`${label} must be a non-empty list of path globs or re: regexes`];
  const errors = [];
  for (const s of specs) {
    try {
      compilePathSpec(s);
    } catch (e) {
      errors.push(`${label} entry "${s}" is invalid: ${e.message}`);
    }
  }
  return errors;
}

// ---------------------------------------------------------------- the kinds

export const KINDS = {
  'shell-verb': {
    defaultTools: () => ['@shell'],
    validate(m) {
      const errors = [];
      const verbs = m.verbs ?? (m.verb === undefined ? undefined : [m.verb]);
      if (!strList(verbs) || verbs.length === 0 || verbs.some((v) => !v.trim())) {
        errors.push('shell-verb needs match.verb (string) or match.verbs (list), e.g. "git push"');
      }
      return [...errors, ...checkRegexes(m, ['argsMatch', 'argsNotMatch'])];
    },
    run(rule, view) {
      const m = rule.match;
      const verbs = m.verbs ?? [m.verb];
      const flags = m.flags ?? 'i';
      const want = m.argsMatch ? rx(m.argsMatch, flags) : null;
      const not = m.argsNotMatch ? rx(m.argsNotMatch, flags) : null;
      for (const simple of splitSimpleCommands(view.shell.code)) {
        for (const verb of verbs) {
          const r = matchVerb(simple, verb, { valueOptions: m.valueOptions });
          if (!r) continue;
          if (want && !want.test(r.rest)) continue;
          if (not && not.test(r.rest)) continue;
          return { detail: verb };
        }
      }
      return null;
    },
  },

  'shell-regex': {
    defaultTools: () => ['@shell'],
    validate(m) {
      const patterns = m.patterns ?? (m.pattern === undefined ? undefined : [m.pattern]);
      const errors = [];
      if (!strList(patterns) || patterns.length === 0) errors.push('shell-regex needs match.pattern or match.patterns');
      if (m.on !== undefined && !['code', 'text', 'raw'].includes(m.on)) errors.push('match.on must be code, text or raw');
      return [...errors, ...checkRegexes(m, ['pattern', 'patterns'])];
    },
    run(rule, view) {
      const m = rule.match;
      const patterns = m.patterns ?? [m.pattern];
      const subject = view.shell[m.on ?? 'code'];
      return patterns.every((p) => rx(p, m.flags ?? 'i').test(subject)) ? { detail: null } : null;
    },
  },

  'path-write': {
    defaultTools: () => ['@shell', '@file'],
    validate(m) {
      const errors = checkSpecs(m.paths, 'match.paths');
      return [...errors, ...checkRegexes(m, ['textPattern'])];
    },
    run(rule, view, ctx, config) {
      const m = rule.match;
      const specs = m.paths.flatMap((p) => (p === '$protected' ? (config.protectedPaths ?? []) : [p]));
      if (specs.length === 0) return null;
      if (view.group === 'shell') {
        if (m.textPattern) return null; // content conditions only apply to file tools
        // A redirect into a null sink writes nothing: `cat <protected> > /dev/null` is a read.
        const t = view.shell.text.replace(NULL_SINK_REDIRECT, ' ');
        if (mentionsPath(specs, t) && WRITE_VERB.test(t)) return { detail: 'shell command writes a protected path' };
        return writesProtectedDir(specs, t) ? { detail: 'shell command writes inside a protected directory' } : null;
      }
      const pattern = m.textPattern ? rx(m.textPattern, m.flags ?? 'i') : null;
      for (const e of view.edits()) {
        if (!pathMatches(specs, e.path)) continue;
        if (!pattern) return { detail: e.path };
        const before = stripComments(e.old());
        const after = stripComments(e.newText);
        if ((pattern.test(before) || pattern.test(after)) && before.trim() !== after.trim()) return { detail: e.path };
      }
      return null;
    },
  },

  'tool-name': {
    defaultTools: () => ['@any'],
    validate(m) {
      if (!strList(m.names) || m.names.length === 0) return ['tool-name needs match.names (list of tool name regexes)'];
      const errors = [];
      for (const n of m.names) {
        try {
          new RegExp(`^(?:${n})$`);
        } catch (e) {
          errors.push(`match.names entry "${n}" is not a valid regex: ${e.message}`);
        }
      }
      return errors;
    },
    run(rule, view) {
      return rule.match.names.some((n) => new RegExp(`^(?:${n})$`).test(view.toolName)) ? { detail: view.toolName } : null;
    },
  },

  'agent-model': {
    defaultTools: () => ['@agent'],
    validate(m) {
      const errors = [];
      if (!strList(m.allowedModels) || m.allowedModels.length === 0) errors.push('agent-model needs match.allowedModels, e.g. ["sonnet"]');
      for (const k of ['forbiddenModels', 'workflowTools', 'forkTypes']) {
        if (m[k] !== undefined && !strList(m[k])) errors.push(`match.${k} must be a list of strings`);
      }
      return errors;
    },
    run(rule, view, ctx) {
      const m = rule.match;
      const allowed = m.allowedModels.map((s) => s.toLowerCase());
      const forbidden = (m.forbiddenModels ?? []).map((s) => s.toLowerCase());
      const ti = view.input.tool_input ?? {};
      if ((m.workflowTools ?? ['Workflow']).includes(view.toolName)) {
        const detail = checkWorkflowModels(ti, { allowed, forbidden, cwd: ctx.cwd });
        return detail ? { detail } : null;
      }
      const type = String(ti.subagent_type ?? '').toLowerCase();
      if ((m.forkTypes ?? ['fork']).map((s) => s.toLowerCase()).includes(type)) {
        const session = String(ctx.sessionModel() ?? '').toLowerCase();
        return allowed.some((a) => session.includes(a)) ? null : { detail: 'a fork inherits the session model, which is not allowed' };
      }
      const model = String(ti.model ?? '').toLowerCase();
      if (allowed.some((a) => model.includes(a)) && !forbidden.some((f) => model.includes(f))) return null;
      return { detail: model ? `model "${model}" is not allowed` : 'no model given' };
    },
  },

  'text-growth': {
    defaultTools: () => ['@file'],
    validate(m) {
      const errors = [];
      if (typeof m.pattern !== 'string') errors.push('text-growth needs match.pattern (regex source)');
      else {
        try {
          new RegExp(m.pattern, `${(m.flags ?? 'u').replace(/g/g, '')}g`);
        } catch (e) {
          errors.push(`match.pattern is not a valid regex: ${e.message}`);
        }
      }
      if (m.paths !== undefined) errors.push(...checkSpecs(m.paths, 'match.paths'));
      return errors;
    },
    run(rule, view, ctx) {
      const m = rule.match;
      const re = new RegExp(m.pattern, `${(m.flags ?? 'u').replace(/g/g, '')}g`);
      const count = (s) => (s.match(re) ?? []).length;
      let growth = 0;
      for (const e of view.edits()) {
        if (m.paths && !pathMatches(m.paths, e.path)) continue;
        growth += count(e.newText) - count(e.old());
      }
      return growth > 0 ? { detail: `adds ${growth}` } : null;
    },
  },

  custom: {
    defaultTools: (m) => (m.builtin === 'cloud-cli' || m.builtin === 'junction-install' ? ['@shell'] : ['@any']),
    validate(m, info = {}) {
      if ((m.builtin === undefined) === (m.module === undefined)) return ['custom needs exactly one of match.builtin or match.module'];
      if (m.builtin !== undefined) {
        return BUILTINS[m.builtin] ? [] : [`unknown builtin "${m.builtin}" (known: ${Object.keys(BUILTINS).join(', ')})`];
      }
      if (typeof m.module !== 'string') return ['match.module must be a path relative to the project root'];
      if (info.projectRoot) {
        const abs = resolve(info.projectRoot, m.module);
        const rel = relative(info.projectRoot, abs);
        if (rel.startsWith('..') || isAbsolute(rel)) return [`match.module "${m.module}" must stay inside the project root`];
        if (!existsSync(abs)) return [`match.module "${m.module}" does not exist`];
      }
      return [];
    },
    async run(rule, view, ctx, config) {
      const m = rule.match;
      if (m.builtin) return BUILTINS[m.builtin](rule, view, ctx, config);
      const abs = resolve(rule.moduleRoot ?? config.projectRoot, m.module);
      const mod = await import(pathToFileURL(abs).href);
      const fn = mod[m.export ?? 'default'];
      if (typeof fn !== 'function') throw new Error(`custom module ${m.module} has no function export "${m.export ?? 'default'}"`);
      const r = await fn(view.input, ctx, { normalizeCommand, matchVerb, commandDirs });
      if (!r) return null;
      return { detail: typeof r === 'string' ? r : null };
    },
  },
};

const BUILTINS = {
  // Cloud CLI allowlist: mutating verbs on infrastructure services are denied (see cloud-allowlist.md).
  'cloud-cli'(rule, view) {
    const policy = resolvePolicy(rule.match.params);
    const hit = checkCloudPolicy(cloudCalls(view.shell.code, policy), policy);
    return hit ? { detail: `${hit.call}: ${hit.why}` } : null;
  },

  // Package install whose node_modules is a symlink or junction to another checkout.
  'junction-install'(rule, view, ctx) {
    const p = rule.match.params ?? {};
    const managers = new Set(p.managers ?? ['npm', 'pnpm', 'yarn', 'bun']);
    const verbs = new Set(p.verbs ?? ['install', 'i', 'ci', 'add', 'remove', 'rm', 'uninstall', 'update', 'up', 'upgrade', 'dedupe', 'prune', 'link']);
    const scopes = (rule.scope?.pathsMatch ?? []).map((s) => rx(s));
    const dirs = view.shell.dirs().filter((d) => scopes.length === 0 || scopes.some((r) => r.test(matchKey(d))));
    for (const simple of splitSimpleCommands(view.shell.code)) {
      const parsed = parseSimple(simple);
      if (!parsed || !managers.has(parsed.program)) continue;
      const args = parsed.args;
      const first = args[skipOptions(args, DEFAULT_VALUE_OPTIONS[parsed.program] ?? [])];
      if (!first || !verbs.has(first.toLowerCase())) continue;
      if (dirs.some((d) => ctx.hasJunctionNodeModules(d))) return { detail: `${parsed.program} ${first} through a linked node_modules` };
    }
    return null;
  },
};

export const KIND_NAMES = Object.keys(KINDS);
export const BUILTIN_NAMES = Object.keys(BUILTINS);
