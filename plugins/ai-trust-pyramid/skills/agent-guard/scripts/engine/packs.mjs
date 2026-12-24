// packs.mjs: built-in rule packs as data, plus loading and validation of the rules file.
//
// A pack is a function from parameters to rules. Packs never read the environment: everything
// project specific (repo path regexes, sanctioned wrappers, grant phrases, TTLs) is a parameter.
// A pack that yields zero rules, an unknown pack, an unknown parameter or an invalid regex makes
// the rules file invalid, and an invalid rules file DENIES (see guard.mjs): no silent no-op.

import { dirname } from 'node:path';
import { parseSource, parseWindow } from './grants.mjs';
import { BUILTIN_NAMES, KINDS, KIND_NAMES, compilePathSpec, rx } from './kinds.mjs';

const ONE_COMMAND = String.raw`[^;&|\n]*`;

// ------------------------------------------------------------------ default grant phrases (EN and PT)

export const PHRASES = {
  push: ['\\bpush\\b', '\\bsob[ea]\\b.{0,40}\\b(?:remoto|github|origin)\\b', '\\benvia\\b.{0,40}\\b(?:remoto|github|origin)\\b'],
  commit: ['\\bcommit(?:s|a|e|ar|ting|ted)?\\b', '\\bcomita(?:r)?\\b'],
  branch: ['\\bbranch(?:es)?\\b', '\\bworktrees?\\b'],
  discard: ['descart', '\\bdiscard', '\\brestore\\b', '\\breset\\b', '\\brevert', '\\bdesfaz', 'throw away'],
  main: ['main checkout', 'checkout principal', '\\bprincipal\\b'],
  admin: [String.raw`^(?=[\s\S]*\badmin\b)(?=[\s\S]*\b(?:banco|database|db|prod|production|producao|produção)\b)`],
};

const asList = (v, fallback) => (v === undefined ? fallback : Array.isArray(v) ? v : [v]);

function maybe(cond, obj) {
  return cond ? [obj] : [];
}

// ------------------------------------------------------------------ packs

const core = {
  summary: 'Protect the gate itself (hooks, settings, guard rules, baseline, snapshot, vendored kit) and forbid skipping git hooks.',
  params: {
    protectedPaths: 'extra path globs (or re:<regex>) the agent may not write',
    kitDir: 'vendored kit directory (default tools/trust-kit)',
    exemptIf: 'regexes of sanctioned commands that may mention a protected path while writing',
    bypass: 'human-only bypass name for both rules (default hooks)',
  },
  required: [],
  build(p) {
    const kitDir = (p.kitDir ?? 'tools/trust-kit').replace(/\/+$/, '');
    const bypass = p.bypass ?? 'hooks';
    return [
      {
        id: 'protect-gate',
        critical: true,
        match: {
          kind: 'path-write',
          paths: [
            '**/.trust-pyramid/agent-guard.rules.json',
            '**/.trust-pyramid/config.json',
            '**/.claude/trust-pyramid/**',
            '**/.claude/settings.json',
            '**/.claude/settings.local.json',
            '**/.claude/hooks/**',
            '**/trust-baseline*.json',
            '**/config-snapshot.*.json',
            '**/.trust-rules.*.json',
            '**/trust-kit*.config.json',
            `**/${kitDir}/**`,
            '**/.claude/projects/**/*.jsonl',
            ...asList(p.protectedPaths, []),
          ],
        },
        ...(p.exemptIf ? { exemptIf: asList(p.exemptIf) } : {}),
        bypass,
        message:
          'This file belongs to the gate (hooks, settings, guard rules, baseline, snapshot or vendored kit), so the agent may not write it. Use the kit command that regenerates it (ratchet update, install, sync) or hand the change to the owner as a proposal; the owner edits it directly or starts the session with the human-only bypass.',
      },
      {
        id: 'no-hook-skip',
        critical: true,
        match: {
          kind: 'shell-regex',
          pattern: [
            `{{GIT}}(?:commit|push|merge|rebase|cherry-pick|am)\\b${ONE_COMMAND}\\s--no-verify\\b`,
            `{{GIT}}commit\\b${ONE_COMMAND}\\s-[a-z]*n[a-z]*(?:\\s|$)`,
            String.raw`\bHUSKY\s*=\s*0\b`,
            `{{GIT}}config\\b${ONE_COMMAND}\\bcore\\.hooksPath\\b`,
            String.raw`\bgit\b${ONE_COMMAND}\s-c\s+core\.hooksPath\b`,
          ].join('|'),
        },
        bypass,
        message:
          'Do not skip, disable or redirect git hooks (--no-verify, HUSKY=0, core.hooksPath). Fix what the hook reports; CI runs the same checks. If a hook is genuinely broken, report it to the owner.',
      },
    ];
  },
};

const git = {
  summary: 'git push, commit, branch creation, stash and discard guarded by grants from the human.',
  params: {
    pushPhrases: 'grant phrases for push (default EN and PT)',
    commitPhrases: 'grant phrases for commit (session-wide)',
    branchPhrases: 'grant phrases for creating a branch or worktree',
    discardPhrases: 'grant phrases for discarding work',
    pushHint: 'sanctioned push command named in the deny message',
    pushWrappers: 'regexes of wrapper scripts that push (denied like git push)',
    workspaceTool: 'regex of the sanctioned tool that creates branches (exempts git-branch)',
    mainCheckoutPaths: 'path regexes: git-discard applies only when a command runs in or targets one of them',
  },
  required: [],
  build(p) {
    const hint = p.pushHint ? ` Use ${p.pushHint}.` : '';
    return [
      {
        id: 'git-push',
        critical: true,
        match: { kind: 'shell-verb', verbs: ['git push', 'git send-pack'] },
        grant: { window: 'last-message', source: 'typed', phrase: asList(p.pushPhrases, PHRASES.push) },
        message: `Push only when the user asks for it in their latest message.${hint} Ask the user to say so, then retry.`,
      },
      {
        id: 'git-push-indirect',
        critical: true,
        match: {
          kind: 'shell-regex',
          on: 'text',
          pattern: [
            String.raw`{{GIT}}submodule\s+foreach\b[^\n]*\bgit(?:\.exe)?\b[^\n]*\b(?:push|send-pack)\b`,
            String.raw`{{GIT}}(?:rebase|difftool|bisect)\b[^\n]*(?:\s-x\b|--exec\b|\brun\b)[^\n]*\b(?:push|send-pack)\b`,
            String.raw`\balias\.[\w-]+(?:=|\s+)['"]?!?\s*(?:git\s+)?(?:push|send-pack)\b`,
          ].join('|'),
        },
        grant: { window: 'last-message', source: 'typed', phrase: asList(p.pushPhrases, PHRASES.push) },
        message: `Pushing through a git alias, submodule foreach or rebase --exec is still a push. Push only when the user asks for it in their latest message.${hint}`,
      },
      ...maybe(asList(p.pushWrappers, []).length > 0, {
        id: 'git-push-wrapper',
        critical: true,
        match: { kind: 'shell-regex', pattern: asList(p.pushWrappers, []).join('|') },
        grant: { window: 'last-message', source: 'typed', phrase: asList(p.pushPhrases, PHRASES.push) },
        message: `This wrapper pushes. Push only when the user asks for it in their latest message.${hint}`,
      }),
      {
        id: 'git-commit',
        match: { kind: 'shell-verb', verb: 'git commit' },
        grant: { window: 'session', source: 'typed', phrase: asList(p.commitPhrases, PHRASES.commit) },
        message: 'Commit only when the user asked for commits in this session ("commit", "commita"). Leave the changes staged or uncommitted and say so.',
      },
      {
        id: 'git-branch',
        match: {
          kind: 'shell-regex',
          pattern: [
            `{{GIT}}checkout\\s+(?:${ONE_COMMAND}\\s)?(?:-b\\b|--orphan\\b)`,
            `{{GIT}}switch\\s+(?:${ONE_COMMAND}\\s)?(?:-c\\b|--create\\b|--force-create\\b|--orphan\\b)`,
            '{{GIT}}worktree\\s+add\\b',
            '{{GIT}}branch\\s+(?:-c|--copy)\\b',
            '{{GIT}}branch\\s+[^\\s\\-<>|&;0-9]',
          ].join('|'),
        },
        ...(p.workspaceTool ? { exemptIf: asList(p.workspaceTool) } : {}),
        grant: { window: 'last-message', source: 'typed', phrase: asList(p.branchPhrases, PHRASES.branch) },
        message: `Do not create branches or worktrees on your own; work on the current branch.${p.workspaceTool ? ' The sanctioned workspace tool is exempt.' : ''} Ask the user to request a branch if one is needed.`,
      },
      {
        id: 'git-stash',
        match: {
          kind: 'shell-verb',
          verb: 'git stash',
          argsNotMatch: '^(?:list|show|apply|drop)\\b|^push\\b[\\s\\S]*\\s(?:-m|--message)\\b',
        },
        message: 'A bare stash shares one stack across parallel sessions and loses work. Use `git stash push -m <unique-tag>` (then apply or drop that tag), or `list`, `show`, `apply`, `drop`.',
      },
      {
        id: 'git-discard',
        match: {
          kind: 'shell-regex',
          pattern: [
            `{{GIT}}restore\\b(?!${ONE_COMMAND}\\s--staged\\b(?!${ONE_COMMAND}\\s--worktree\\b))`,
            `{{GIT}}checkout\\s+(?:${ONE_COMMAND}\\s)?(?:--|\\.)(?=\\s|$|[;&|)])`,
            `{{GIT}}reset\\s+(?:${ONE_COMMAND}\\s)?--hard\\b`,
            `{{GIT}}clean\\s+(?:${ONE_COMMAND}\\s)?(?:-[a-z]*f[a-z]*|--force)\\b`,
          ].join('|'),
        },
        ...(p.mainCheckoutPaths ? { scope: { pathsMatch: asList(p.mainCheckoutPaths) } } : {}),
        grant: { window: 'last-message', source: 'typed', phrase: asList(p.discardPhrases, PHRASES.discard) },
        message: 'Discarding working-tree changes can destroy work that other sessions or the user left uncommitted. Ask the user to confirm ("discard", "reset", "restore"), or move your own changes away with a tagged stash.',
      },
    ];
  },
};

const workspace = {
  summary: 'Edits belong in a per-task workspace, never in the main checkout; no package install through a linked node_modules.',
  params: {
    mainCheckoutPaths: 'REQUIRED: path regexes of the shared main checkouts (file edits there are denied)',
    workspacePaths: 'path regexes of per-task workspaces (enables the install-through-link rule)',
    mainPhrases: 'grant phrases that allow editing the main checkout',
    workspaceHint: 'how to create a workspace, named in the deny message',
  },
  required: ['mainCheckoutPaths'],
  build(p) {
    const hint = p.workspaceHint ? ` Create one with ${p.workspaceHint}.` : '';
    return [
      {
        id: 'edit-in-main-checkout',
        tools: ['@file'],
        match: { kind: 'path-write', paths: ['**'] },
        scope: { pathsMatch: asList(p.mainCheckoutPaths) },
        grant: { window: 'last-message', source: 'typed', phrase: asList(p.mainPhrases, PHRASES.main) },
        message: `Edit code in a per-task workspace, not in the main checkout (other sessions keep uncommitted work there).${hint} The user can allow a main-checkout edit by saying so.`,
      },
      ...maybe(asList(p.workspacePaths, []).length > 0, {
        id: 'install-in-linked-workspace',
        critical: true,
        match: { kind: 'custom', builtin: 'junction-install' },
        scope: { pathsMatch: asList(p.workspacePaths, []) },
        message: 'This workspace links node_modules to another checkout: installing here rewrites that checkout\'s dependencies. Remove the link first (so the workspace owns its modules), or ask the owner to install in the main checkout.',
      }),
    ];
  },
};

const DEFAULT_SCHEMA_COMMANDS = [
  String.raw`\b(?:typeorm|migration):(?:generate|create|revert)\b`,
  String.raw`\bprisma\s+migrate\s+(?:dev|deploy|reset)\b`,
  String.raw`\bprisma\s+db\s+push\b`,
  String.raw`\balembic\s+(?:revision|upgrade|downgrade)\b`,
  String.raw`\bknex\s+migrate:(?:make|latest|rollback)\b`,
  String.raw`\bmanage\.py\s+(?:makemigrations|migrate)\b`,
  String.raw`\bdjango-admin\s+makemigrations\b`,
  String.raw`\brails\s+(?:g|generate)\s+migration\b`,
  String.raw`\bflyway\s+(?:migrate|clean|undo)\b`,
  String.raw`\bliquibase\s+(?:update|rollback)\b`,
  String.raw`\bsqlx\s+migrate\s+(?:add|run|revert)\b`,
  String.raw`\bdiesel\s+migration\s+(?:generate|run|revert)\b`,
];

const DEFAULT_DECORATORS =
  '@(?:Entity|Column|PrimaryColumn|PrimaryGeneratedColumn|CreateDateColumn|UpdateDateColumn|DeleteDateColumn|VersionColumn|Index|Unique|Check|ManyToOne|OneToMany|OneToOne|ManyToMany|JoinColumn|JoinTable|TableInheritance|ChildEntity)\\b';

const db = {
  summary: 'Production admin user, schema-changing commands and entity edits need the owner (a structured approval answer).',
  params: {
    adminPatterns: 'regexes naming the production admin credential or wrapper (enables db-admin-user)',
    adminPhrases: 'grant phrases for admin use',
    readOnlyHint: 'read-only alternative named in the deny message',
    schemaCommands: 'regexes of schema-changing commands (default: common ORM and migration CLIs)',
    entityPaths: 'path globs of entity or schema files (enables schema-entity-edit)',
    schemaDecorators: 'regex of schema declarations inside entity files (default: TypeORM decorators)',
    approvalQuestion: 'regex the approval QUESTION must match (default table|schema|column|enum|index|migration)',
    approvalValue: 'exact approval answer (default Approve as proposed)',
    approvalTtl: 'how long an approval lasts, e.g. 2h',
  },
  required: [],
  build(p) {
    const approval = {
      window: `ttl:${p.approvalTtl ?? '2h'}`,
      source: `answer:${p.approvalQuestion ?? 'table|schema|column|enum|index|migration'}=${p.approvalValue ?? 'Approve as proposed'}`,
    };
    const ask = 'Present the exact design to the owner with AskUserQuestion (one question per table, option "Approve as proposed"); only that answer, to a question about the schema, unlocks this for the approval window (default 2 hours). Headless runs return the proposal instead.';
    return [
      ...maybe(asList(p.adminPatterns, []).length > 0, {
        id: 'db-admin-user',
        critical: true,
        match: { kind: 'shell-regex', pattern: asList(p.adminPatterns, []).join('|'), on: 'text' },
        grant: { window: 'last-message', source: 'typed', phrase: asList(p.adminPhrases, PHRASES.admin) },
        message: `The production admin database user is break-glass only.${p.readOnlyHint ? ` Use ${p.readOnlyHint} for reads.` : ' Use the read-only user for reads.'} The user must ask for admin access in their latest message, then show the exact SQL and wait for a yes before each write.`,
      }),
      {
        id: 'schema-change-command',
        critical: true,
        match: { kind: 'shell-regex', pattern: asList(p.schemaCommands, DEFAULT_SCHEMA_COMMANDS).join('|') },
        grant: approval,
        message: `Schema changes need the owner's approval of the exact design first. ${ask}`,
      },
      ...maybe(asList(p.entityPaths, []).length > 0, {
        id: 'schema-entity-edit',
        critical: true,
        tools: ['@file'],
        match: { kind: 'path-write', paths: asList(p.entityPaths, []), textPattern: p.schemaDecorators ?? DEFAULT_DECORATORS, flags: 'i' },
        grant: approval,
        message: `Changing a schema declaration needs the owner's approval of the exact design first (comment-only edits are fine). ${ask}`,
      }),
    ];
  },
};

const infra = {
  summary: 'Infrastructure changes only through the sanctioned wrapper: IaC apply, CDK, and mutating cloud CLI verbs.',
  params: {
    wrappers: 'regexes of sanctioned wrapper commands (exempt when present in the command)',
    wrapperHint: 'wrapper named in the deny messages',
    deployScripts: 'regexes of sanctioned code-deploy scripts that may call mutating cloud verbs',
    cloud: 'parameters of the cloud-cli builtin (cli, infraServices, mutatingVerbs, allowedPairs, alwaysDeny, strictServices, conditionalAllow)',
    bypass: 'human-only bypass name (default infra)',
  },
  required: [],
  build(p) {
    const bypass = p.bypass ?? 'infra';
    const via = p.wrapperHint ? `Run it through ${p.wrapperHint}` : 'Edit the IaC source, review the plan, and ask the owner to apply it';
    return [
      {
        id: 'iac-apply-outside-wrapper',
        critical: true,
        match: {
          kind: 'shell-verb',
          verbs: [
            'tofu|terraform|terragrunt apply|destroy|import|taint|untaint|force-unlock',
            'tofu|terraform|terragrunt state rm|mv|push|replace-provider',
            'terragrunt run-all apply|destroy',
            'pulumi up|destroy|refresh|cancel',
          ],
        },
        ...(p.wrappers ? { exemptIf: asList(p.wrappers) } : {}),
        bypass,
        message: `Infrastructure is applied only through the sanctioned wrapper. ${via}.`,
      },
      {
        id: 'iac-cdk-deploy',
        critical: true,
        match: { kind: 'shell-verb', verb: 'cdk deploy|destroy|bootstrap' },
        bypass,
        message: `CDK and CloudFormation deploys are not allowed here. ${via}.`,
      },
      {
        id: 'cloud-cli-infra',
        critical: true,
        match: { kind: 'custom', builtin: 'cloud-cli', ...(p.cloud ? { params: p.cloud } : {}) },
        ...(p.deployScripts ? { exemptIf: asList(p.deployScripts) } : {}),
        bypass,
        message: `Do not change infrastructure with the cloud CLI (reads, logs, code deploys and message operations are fine). ${via}.`,
      },
    ];
  },
};

const agents = {
  summary: 'Subagent model policy (including the fork rule) and forbidden tools.',
  params: {
    allowedModels: 'model name fragments subagents may use, e.g. ["sonnet"] (enables subagent-model)',
    forbiddenModels: 'model words that must never appear as a literal in workflow scripts',
    forbidTools: 'list of {name, message} tools the agent may never call (one tool-name rule each)',
    modelPhrases: 'grant phrases that allow another model (default: the forbidden model words)',
  },
  required: [],
  oneOf: ['allowedModels', 'forbidTools'],
  build(p) {
    const allowed = asList(p.allowedModels, []);
    const forbidden = asList(p.forbiddenModels, []);
    const out = [];
    if (allowed.length > 0) {
      const words = asList(p.modelPhrases, forbidden.length > 0 ? [`\\b(?:${forbidden.join('|')})\\b`] : []);
      out.push({
        id: 'subagent-model',
        match: { kind: 'agent-model', allowedModels: allowed, ...(forbidden.length > 0 ? { forbiddenModels: forbidden } : {}) },
        ...(words.length > 0 ? { grant: { window: 'last-message', source: 'typed', phrase: words } } : {}),
        message: `Subagents must pass an explicit model (${allowed.join(', ')}); a fork inherits the session model, so use a named agent with model "${allowed[0]}" unless the session already runs it. The user can allow another model by naming it in their latest message.`,
      });
    }
    for (const t of asList(p.forbidTools, [])) {
      const slug = String(t.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      out.push({
        id: `no-tool-${slug}`,
        match: { kind: 'tool-name', names: [t.name] },
        message: t.message ?? `The ${t.name} tool is not allowed in this project. Answer in the chat or write a file instead.`,
      });
    }
    return out;
  },
};

const text = {
  summary: 'Forbidden characters may not grow: a miniature ratchet (count in new text minus count in old text).',
  params: {
    characters: 'list of {id, pattern, message, paths?} (default: the em dash U+2014)',
  },
  required: [],
  build(p) {
    const chars = asList(p.characters, [
      {
        id: 'no-em-dash',
        pattern: '\\u2014',
        message: 'Do not add the em dash (U+2014). Use a comma, colon, period or parentheses. Existing ones may stay; the count may not grow.',
      },
    ]);
    return chars.map((c) => ({
      id: c.id,
      tools: ['@file'],
      match: { kind: 'text-growth', pattern: c.pattern, flags: 'u', ...(c.paths ? { paths: c.paths } : {}) },
      message: c.message ?? `Do not add text matching ${c.pattern}; the count may not grow.`,
    }));
  },
};

export const PACKS = { core, git, workspace, db, infra, agents, text };

// ------------------------------------------------------------------ validation

const TOP_KEYS = new Set(['version', 'failMode', 'bypassEnv', 'protectedPaths', 'packs', 'rules', 'ignoreUserMessagePrefixes']);
const RULE_KEYS = new Set(['id', 'critical', 'tools', 'match', 'scope', 'exemptIf', 'grant', 'bypass', 'message']);
const GRANT_KEYS = new Set(['window', 'source', 'phrase', 'negations']);

const isList = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');

function regexErrors(list, label) {
  const errors = [];
  for (const src of list) {
    try {
      rx(src);
    } catch (e) {
      errors.push(`${label} "${src}" is not a valid regex: ${e.message}`);
    }
  }
  return errors;
}

function validateGrant(g, label) {
  if (!g || typeof g !== 'object' || Array.isArray(g)) return [`${label} must be an object`];
  const errors = [];
  for (const k of Object.keys(g)) if (!GRANT_KEYS.has(k)) errors.push(`${label} has unknown key "${k}"`);
  let win;
  let source;
  try {
    win = parseWindow(g.window);
    source = parseSource(g.source);
  } catch (e) {
    return [...errors, `${label}: ${e.message}`];
  }
  if (source.type === 'answer') {
    errors.push(...regexErrors([source.question], `${label} question regex`));
  } else if (win.kind !== 'none') {
    if (!isList(g.phrase) || g.phrase.length === 0) errors.push(`${label} needs a non-empty phrase list (regex strings)`);
    else for (const p of g.phrase) {
      try {
        new RegExp(p, 'giu');
      } catch (e) {
        errors.push(`${label} phrase "${p}" is not a valid regex: ${e.message}`);
      }
    }
  }
  if (g.negations !== undefined && !isList(g.negations)) errors.push(`${label}.negations must be a list of strings`);
  return errors;
}

/**
 * @param {object} rule
 * @param {{projectRoot?: string}} [info]
 * @returns {string[]} errors
 */
export function validateRule(rule, info = {}) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return ['rule must be an object'];
  const where = `rule "${rule.id ?? '?'}"`;
  const errors = [];
  for (const k of Object.keys(rule)) if (!RULE_KEYS.has(k)) errors.push(`${where}: unknown key "${k}"`);
  if (typeof rule.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(rule.id)) errors.push(`${where}: id must be lowercase kebab-case`);
  if (typeof rule.message !== 'string' || rule.message.trim().length < 10) errors.push(`${where}: message is required and must say what to do instead`);
  if (rule.critical !== undefined && typeof rule.critical !== 'boolean') errors.push(`${where}: critical must be true or false`);
  if (rule.bypass !== undefined && (typeof rule.bypass !== 'string' || !rule.bypass)) errors.push(`${where}: bypass must be a name`);
  if (rule.tools !== undefined) {
    if (!isList(rule.tools) || rule.tools.length === 0) errors.push(`${where}: tools must be a non-empty list`);
    else {
      for (const t of rule.tools) {
        if (t.startsWith('@')) {
          if (!['@shell', '@file', '@agent', '@any'].includes(t)) errors.push(`${where}: unknown tool group ${t}`);
        } else {
          try {
            new RegExp(`^(?:${t})$`);
          } catch (e) {
            errors.push(`${where}: tools entry "${t}" is not a valid regex: ${e.message}`);
          }
        }
      }
    }
  }
  if (!rule.match || typeof rule.match !== 'object' || !KIND_NAMES.includes(rule.match.kind)) {
    errors.push(`${where}: match.kind must be one of ${KIND_NAMES.join(', ')}`);
  } else {
    errors.push(...KINDS[rule.match.kind].validate(rule.match, info).map((e) => `${where}: ${e}`));
  }
  if (rule.scope !== undefined) {
    if (!rule.scope || typeof rule.scope !== 'object' || Object.keys(rule.scope).some((k) => k !== 'pathsMatch') || !isList(rule.scope.pathsMatch ?? [])) {
      errors.push(`${where}: scope must be {"pathsMatch": [regex, ...]}`);
    } else errors.push(...regexErrors(rule.scope.pathsMatch ?? [], `${where}: scope.pathsMatch`));
  }
  if (rule.exemptIf !== undefined) {
    if (!isList(rule.exemptIf)) errors.push(`${where}: exemptIf must be a list of regex strings`);
    else errors.push(...regexErrors(rule.exemptIf, `${where}: exemptIf`));
  }
  if (rule.grant !== undefined) {
    const grants = Array.isArray(rule.grant) ? rule.grant : [rule.grant];
    grants.forEach((g, i) => errors.push(...validateGrant(g, `${where}: grant${grants.length > 1 ? `[${i}]` : ''}`)));
  }
  return errors;
}

/** Parse the rules file text. Throws with a readable message. */
export function parseRulesText(textContent) {
  let raw;
  try {
    raw = JSON.parse(textContent);
  } catch (e) {
    throw new Error(`not valid JSON (${e.message})`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('top level must be a JSON object');
  return raw;
}

/**
 * Expand packs, merge with project rules (project rules first; a project rule with the same id as
 * a pack rule replaces it), validate everything.
 * @param {object} raw parsed rules file
 * @param {{projectRoot?: string}} [info]
 * @returns {{ok: true, config: object} | {ok: false, errors: string[]}}
 */
export function resolveRules(raw, info = {}) {
  const errors = [];
  for (const k of Object.keys(raw)) if (!TOP_KEYS.has(k)) errors.push(`unknown top-level key "${k}"`);
  if (raw.version !== 1) errors.push('version must be 1');
  if (raw.failMode !== undefined && !['open', 'closed'].includes(raw.failMode)) errors.push('failMode must be "open" or "closed"');
  if (raw.bypassEnv !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(raw.bypassEnv))) errors.push('bypassEnv must be an environment variable name');
  if (raw.protectedPaths !== undefined) {
    if (!isList(raw.protectedPaths)) errors.push('protectedPaths must be a list of globs or re: regexes');
    else
      for (const s of raw.protectedPaths) {
        try {
          compilePathSpec(s);
        } catch (e) {
          errors.push(`protectedPaths entry "${s}" is invalid: ${e.message}`);
        }
      }
  }
  if (raw.ignoreUserMessagePrefixes !== undefined && !isList(raw.ignoreUserMessagePrefixes)) errors.push('ignoreUserMessagePrefixes must be a list of strings');
  if (raw.packs !== undefined && !Array.isArray(raw.packs)) errors.push('packs must be a list');
  if (raw.rules !== undefined && !Array.isArray(raw.rules)) errors.push('rules must be a list');
  if (errors.length > 0) return { ok: false, errors };

  const projectRules = raw.rules ?? [];
  const byId = new Map();
  for (const r of projectRules) {
    if (r && typeof r.id === 'string') {
      if (byId.has(r.id)) errors.push(`duplicate rule id "${r.id}" in rules`);
      byId.set(r.id, 'project');
    }
  }
  const packRules = [];
  const packsUsed = [];
  const skip = info.skipPacks ?? new Set();
  const protectedPaths = [...(raw.protectedPaths ?? [])];
  for (const entry of raw.packs ?? []) {
    const name = typeof entry === 'string' ? entry : entry?.name;
    let params = typeof entry === 'string' ? {} : (entry?.params ?? {});
    const pack = PACKS[name];
    if (!pack) {
      errors.push(`unknown pack "${name}" (known: ${Object.keys(PACKS).join(', ')})`);
      continue;
    }
    for (const k of Object.keys(params)) if (!(k in pack.params)) errors.push(`pack ${name}: unknown parameter "${k}"`);
    for (const k of pack.required) if (params[k] === undefined) errors.push(`pack ${name}: parameter "${k}" is required (${pack.params[k]})`);
    if (pack.oneOf && !pack.oneOf.some((k) => params[k] !== undefined)) errors.push(`pack ${name}: give at least one of ${pack.oneOf.join(', ')}`);
    if (errors.length > 0) continue;
    packsUsed.push({ name, params });
    if (skip.has(name)) continue; // the user layer already provides this pack (merged there, see resolveLayers)
    if (name === 'core' && info.coreMerge) {
      const exemptIf = [...asList(params.exemptIf, []), ...info.coreMerge.exemptIf];
      params = {
        ...params,
        protectedPaths: [...asList(params.protectedPaths, []), ...info.coreMerge.protectedPaths],
        ...(exemptIf.length > 0 ? { exemptIf } : {}),
      };
    }
    const extra = name === 'core' ? [...protectedPaths, ...(info.extraProtectedPaths ?? [])] : [];
    const built = pack.build({ ...params, protectedPaths: [...asList(params.protectedPaths, []), ...extra] });
    if (built.length === 0) errors.push(`pack ${name} produced no rules: its parameters enable nothing (see rule-packs.md)`);
    for (const r of built) {
      if (byId.get(r.id) === 'project') continue; // overridden by a project rule
      if (byId.has(r.id)) errors.push(`duplicate rule id "${r.id}" across packs`);
      byId.set(r.id, name);
      packRules.push(r);
    }
  }
  const rules = [...projectRules, ...packRules];
  for (const r of rules) errors.push(...validateRule(r, info));
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    config: {
      failMode: raw.failMode,
      bypassEnv: raw.bypassEnv ?? 'TRUST_GUARD_BYPASS',
      protectedPaths,
      ignoreUserMessagePrefixes: raw.ignoreUserMessagePrefixes ?? [],
      rules,
      packs: packsUsed,
      projectRoot: info.projectRoot,
    },
  };
}

const DEFAULT_BYPASS_ENV = 'TRUST_GUARD_BYPASS';

/** The plugin's own install: editing it would switch the hook off. */
export const PLUGIN_INSTALL_PATHS = [
  '**/.claude/plugins/cache/**/ai-trust-pyramid/**',
  '**/.claude/plugins/installed_plugins.json',
  '**/.claude/plugins/known_marketplaces.json',
  '**/.claude/plugins/marketplaces/**',
];
const USER_PROTECT_ID = 'protect-user-rules';

/** Always-on protection (no pack needed) while a user rules file exists: the file, its directory, the plugin install. */
function userProtectRule(user) {
  const file = user.path.replaceAll(String.fromCharCode(92), '/');
  return {
    id: USER_PROTECT_ID,
    critical: true,
    match: { kind: 'path-write', paths: [file, `${dirname(file)}/**`, ...PLUGIN_INSTALL_PATHS] },
    bypass: 'hooks',
    message:
      'This file keeps the guard running (the user-level guard rules or the ai-trust-pyramid plugin install), so the agent may not write it. The owner edits it directly or starts the session with the human-only bypass.',
  };
}

/** Stable JSON (sorted keys) so two parameter objects compare by value. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function packEntries(raw) {
  return (Array.isArray(raw.packs) ? raw.packs : []).map((e) => ({
    name: typeof e === 'string' ? e : e?.name,
    params: typeof e === 'string' ? {} : (e?.params ?? {}),
  }));
}

/**
 * Resolve the user layer and the project layer into one config. Either layer may be absent.
 * Rules: both layers are validated with the same schema; user rules and packs are always kept; a
 * project may add rules but may not reuse a user rule id or change bypassEnv or weaken failMode;
 * the same pack in both layers merges only with identical parameters, except `core`, which merges
 * (protectedPaths and exemptIf are unions; only a kitDir conflict is an error). Each rule is tagged with the
 * directory its custom-module path resolves against (moduleRoot).
 * @param {{user?: {raw: object, root: string, path: string, protect?: string[]} | null, project?: {raw: object, root: string, path: string} | null}} layers
 * @returns {{ok: true, config: object} | {ok: false, errors: string[]}}
 */
export function resolveLayers({ user = null, project = null } = {}) {
  const errors = [];
  const label = (l, name) => `${name} rules (${l.path})`;
  const skipPacks = new Set();
  let coreMerge = null;
  if (user && project) {
    const userEnv = user.raw.bypassEnv ?? DEFAULT_BYPASS_ENV;
    if (project.raw.bypassEnv !== undefined && project.raw.bypassEnv !== userEnv) {
      errors.push(`${label(project, 'project')}: bypassEnv "${project.raw.bypassEnv}" differs from the user layer's "${userEnv}"; a project may not change bypassEnv`);
    }
    if (project.raw.failMode !== undefined && project.raw.failMode !== (user.raw.failMode ?? 'closed')) {
      errors.push(`${label(project, 'project')}: failMode "${project.raw.failMode}" differs from the user layer's "${user.raw.failMode ?? 'closed'}"; a project may not weaken failMode`);
    }
    const userPacks = new Map(packEntries(user.raw).map((e) => [e.name, e.params]));
    for (const e of packEntries(project.raw)) {
      if (!userPacks.has(e.name)) continue;
      if (e.name === 'core') {
        const kit = (p) => String(p.kitDir ?? 'tools/trust-kit').replace(/\/+$/, '');
        if (kit(userPacks.get('core')) !== kit(e.params)) {
          errors.push(`pack "core" has a different kitDir in the user ("${kit(userPacks.get('core'))}") and project ("${kit(e.params)}") rules (${project.path}); use the same kitDir`);
        } else {
          skipPacks.add('core');
          coreMerge = {
            protectedPaths: [...asList(e.params.protectedPaths, []), ...(project.raw.protectedPaths ?? [])],
            exemptIf: asList(e.params.exemptIf, []),
          };
        }
        continue;
      }
      if (canonical(userPacks.get(e.name)) === canonical(e.params)) skipPacks.add(e.name);
      else errors.push(`pack "${e.name}" is in both the user and project rules with different parameters; use identical parameters or remove it from the project file (${project.path})`);
    }
  }
  const protect = user?.protect ?? [];
  const resolveOne = (l, name, extra) => {
    const res = resolveRules(l.raw, { projectRoot: l.root, extraProtectedPaths: protect, ...extra });
    if (!res.ok) errors.push(...res.errors.map((e) => `${label(l, name)}: ${e}`));
    return res;
  };
  const userRes = user ? resolveOne(user, 'user', coreMerge ? { coreMerge } : {}) : null;
  const projectRes = project ? resolveOne(project, 'project', { skipPacks }) : null;
  if (errors.length > 0) return { ok: false, errors };

  const tag = (res, l) => res.config.rules.map((r) => ({ ...r, moduleRoot: l.root }));
  const userRules = userRes ? tag(userRes, user) : [];
  const projectRules = projectRes ? tag(projectRes, project) : [];
  if (user) {
    if (userRules.some((r) => r.id === USER_PROTECT_ID)) errors.push(`${label(user, 'user')}: rule id "${USER_PROTECT_ID}" is reserved for the built-in protection of the rules file and the plugin install`);
    userRules.push({ ...userProtectRule(user), moduleRoot: user.root });
  }
  const userIds = new Set(userRules.map((r) => r.id));
  for (const r of projectRules) {
    if (userIds.has(r.id)) errors.push(`${label(project, 'project')}: rule "${r.id}" redefines a user rule with the same id; pick another id`);
  }
  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    config: {
      failMode: user?.raw.failMode ?? project?.raw.failMode,
      bypassEnv: user ? (user.raw.bypassEnv ?? DEFAULT_BYPASS_ENV) : (project.raw.bypassEnv ?? DEFAULT_BYPASS_ENV),
      protectedPaths: [...(userRes?.config.protectedPaths ?? []), ...(projectRes?.config.protectedPaths ?? [])],
      ignoreUserMessagePrefixes: [...(userRes?.config.ignoreUserMessagePrefixes ?? []), ...(projectRes?.config.ignoreUserMessagePrefixes ?? [])],
      rules: [...userRules, ...projectRules],
      packs: [...(userRes?.config.packs ?? []), ...(projectRes?.config.packs ?? [])],
      projectRoot: (project ?? user).root,
      layers: { user: user?.path ?? null, project: project?.path ?? null },
    },
  };
}

export const KNOWN_BUILTINS = BUILTIN_NAMES;
