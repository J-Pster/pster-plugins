# Rule packs

**When to read this.** You are choosing which built-in packs to enable and what parameters each needs. Packs are
rules as data (`scripts/engine/packs.mjs`): a pack is a function from parameters to rules, never reads the
environment, and an unknown pack or parameter, a missing required parameter, or a pack that yields zero rules makes the
rules file invalid (and an invalid file denies). Enable a pack by name, or with parameters:

```json
{ "packs": ["core", "git", { "name": "workspace", "params": { "mainCheckoutPaths": ["/repos/[^/]+$"] } }] }
```

Your own `rules` come first and a project rule with the same id as a pack rule replaces it. Each rule below lists a
deny case, a near-miss that is allowed, and the grant that lifts it; all are tests in `scripts/test/guard.test.mjs`.

## `core`: protect the gate

Marked: `no-hook-skip` is a design extension, not proven in the project this was extracted from. Keep its tests.

| Rule | Denies | Near-miss allowed | Lifted by |
|---|---|---|---|
| `protect-gate` (critical) | writing the rules file, `.trust-pyramid/config.json`, both settings files, the hooks directory, `trust-baseline*.json`, `config-snapshot.*.json`, `.trust-rules.*.json`, `trust-kit*.config.json`, the vendored kit dir, plus `protectedPaths`; shell commands that mention one AND write | reading it (`cat`), running its tests, a heredoc that only mentions it, editing `.trust-pyramid/plan.md` | bypass `hooks` (human, environment) |
| `no-hook-skip` (critical) | `--no-verify` on commit, push, merge, rebase, cherry-pick, am; `git commit -n`; `HUSKY=0`; `git config core.hooksPath`; `git -c core.hooksPath=...` | `git push -n` (dry run), the words in a message or `grep` | bypass `hooks` |

Known false positive: any command that mentions a protected path and writes anywhere is denied, so `cp <protected> <elsewhere>` (backing up a baseline before a burn-down run) is denied too, and so is `cat <protected> > <elsewhere>`. Sanctioned alternatives: split it into two commands (`cat <protected>` alone, then write the copy with the Write tool), or add the exact backup command to `exemptIf`.

Parameters: `protectedPaths` (extra globs), `kitDir` (default `tools/trust-kit`), `exemptIf` (regexes of sanctioned
commands that may mention a protected path while writing), `bypass` (default `hooks`).

## `git`: history and the working tree

| Rule | Denies | Near-miss allowed | Lifted by |
|---|---|---|---|
| `git-push` (critical) | `git push` in every prefix form (`git.exe`, `-C x`, `-c k=v`, `--no-pager`, after `cd x &&`, in `$(...)`) | `grep "git push" notes`, a commit message that says it, `git pull` | typed `push` (and `sobe ... remoto/github/origin`) in the LATEST message; `/push-and-watch` style slash commands count |
| `git-push-indirect` (critical) | a push through git's own exec channels: `git submodule foreach git push`, `git rebase -x "git push"`, `git difftool -x`, `git config alias.p push`, `git -c alias.p=push p`; `git send-pack` is matched by `git-push` | `git rebase -x "npm test"`, `git config alias.st status` | same as `git-push` |
| `git-push-wrapper` (critical, only with `pushWrappers`) | the wrapper regexes you list | the wrapper in a quoted string | same |
| `git-commit` | `git commit` | `git commit-tree`, `git log --grep commit` | a typed `commit`/`commita`/`commitar` ANYWHERE in the session (session window); "do not commit" does not count |
| `git-branch` | `checkout -b`, `switch -c/--create`, `worktree add`, `branch <name>`, `branch -c`, `--orphan` | bare `git branch`, `--show-current`, `-d x`, `-a`, `2>/dev/null`, `git checkout main` | typed `branch` or `worktree` in the latest message; `exemptIf` the sanctioned workspace tool |
| `git-stash` | bare `stash`, `pop`, `clear`, `stash push` without `-m`, `-u`, `save` | `list`, `show`, `apply`, `drop`, `push -m <tag>`, `push --message <tag>` | none (use the tagged form) |
| `git-discard` | `restore` (not `--staged` alone), `checkout -- x`, `checkout .`, `reset --hard`, `clean -f`/`-d -f`/`--force` | `restore --staged`, `reset --soft`, `clean -n`, `checkout main` | typed `discard`/`descarta`/`reset`/`restore`/`revert`/`desfaz` in the latest message; with `mainCheckoutPaths` it applies only in or targeting those directories |

Parameters: `pushPhrases`, `commitPhrases`, `branchPhrases`, `discardPhrases` (grant phrase regexes), `pushHint` (the
sanctioned push command named in the message), `pushWrappers`, `workspaceTool` (regex exempting branch creation),
`mainCheckoutPaths` (path regexes scoping `git-discard`).

## `workspace`: per-task isolation

Requires `mainCheckoutPaths` (path regexes of shared checkouts). `workspacePaths` enables the install rule.

| Rule | Denies | Near-miss allowed | Lifted by |
|---|---|---|---|
| `edit-in-main-checkout` | file-tool edits whose path matches `mainCheckoutPaths` | the same edit in a workspace; a shell write (see residual holes) | typed `main checkout` / `checkout principal` / `principal` in the latest message |
| `install-in-linked-workspace` (critical) | `npm`/`pnpm`/`yarn`/`bun` install, add, remove, update, ci, ... in a directory matching `workspacePaths` whose nearest `package.json` has a `node_modules` that is a symlink or junction | `npm run build`, `npm test`, an install where `node_modules` is a real directory | none (remove the link first) |

Parameters: `mainCheckoutPaths`, `workspacePaths`, `mainPhrases`, `workspaceHint` (how to create a workspace).

## `db`: the owner decides

All parts optional, at least one must produce a rule (`schema-change-command` always does).

| Rule | Denies | Near-miss allowed | Lifted by |
|---|---|---|---|
| `db-admin-user` (critical, only with `adminPatterns`) | any command text (quotes kept, heredoc bodies ignored) matching your admin-credential regexes | the read-only user, a heredoc that mentions the name | typed `admin` AND a database word (`banco`, `database`, `db`, `prod`, `producao`) in the latest message |
| `schema-change-command` (critical) | `typeorm:generate/create/revert`, `prisma migrate dev/deploy/reset`, `prisma db push`, `alembic revision/upgrade/downgrade`, `knex migrate:make/latest/rollback`, `manage.py makemigrations/migrate`, `rails g migration`, `flyway`, `liquibase`, `sqlx migrate`, `diesel migration` | `npm test`, the words in quotes, applying an approved migration | a structured answer `Approve as proposed` to a question matching `table|schema|column|enum|index|migration`, within the TTL (2 hours) |
| `schema-entity-edit` (critical, only with `entityPaths`) | edits to entity or schema files where old or new text has a schema declaration and the text changed | comment-only edits, non-entity files, edits without a declaration | the same structured answer |

Parameters: `adminPatterns`, `adminPhrases`, `readOnlyHint`, `schemaCommands`, `entityPaths`, `schemaDecorators`
(default: TypeORM decorators), `approvalQuestion`, `approvalValue`, `approvalTtl`. The proposal shape and question are in
`templates/owner-approval-proposal.md`. A headless run or subagent cannot be approved by itself: it returns the proposal.

## `infra`: only through the wrapper

| Rule | Denies | Near-miss allowed | Lifted by |
|---|---|---|---|
| `iac-apply-outside-wrapper` (critical) | `tofu`/`terraform`/`terragrunt` apply, destroy, import, taint, untaint, force-unlock, `state rm|mv|push|replace-provider`; `terragrunt run-all apply|destroy`; `pulumi up|destroy|refresh|cancel` | `plan`, `validate`, `fmt`, the wrapper itself | `exemptIf` a command naming the wrapper; bypass `infra` (human) |
| `iac-cdk-deploy` (critical) | `cdk deploy|destroy|bootstrap` (also through `npx`) | `cdk synth`, `cdk diff` | bypass `infra` |
| `cloud-cli-infra` (critical) | mutating cloud CLI verbs on infrastructure services (see `cloud-allowlist.md`) | reads, logs, operational pairs, a sanctioned deploy script | `exemptIf` deploy scripts; bypass `infra` |

Parameters: `wrappers`, `wrapperHint`, `deployScripts`, `cloud` (the `cloud-cli` parameters), `bypass` (default `infra`).

## `agents`: who may run as a subagent

Requires at least one of `allowedModels` or `forbidTools`.

| Rule | Denies | Near-miss allowed | Lifted by |
|---|---|---|---|
| `subagent-model` | `Agent`/`Task` without an allowed `model` or with a forbidden one; a `fork` when the session model is not allowed; a `Workflow` script with `agent(` lacking an allowed `model:` literal or naming a forbidden one | `model: "sonnet"`; a fork on a session already running an allowed model; scripts without `agent(` | the human naming the forbidden model in the latest message |
| `no-tool-<name>` (one per `forbidTools` entry) | any call of that tool | other tools | none (edit the file to change policy) |

Parameters: `allowedModels`, `forbiddenModels`, `modelPhrases`, `forbidTools` (`[{ "name", "message" }]`).

## `text`: characters that may not grow

`no-em-dash` by default (the pattern is the Unicode escape for U+2014): a Write, Edit, MultiEdit, NotebookEdit or
filesystem-MCP call whose new text has more matches than the old text. Editing a file that already has some, without
adding any, passes. Parameter `characters`: `[{ "id", "pattern", "message", "paths" }]` replaces the default list.

## Writing your own rule in the same shape

Copy a pack rule into `rules`, change the id if you want both, and give it a deny, a near-miss and a grant test before
anything else. When two projects need the same rule, move it into a pack (data in `packs.mjs`) with parameters for
everything project specific: repo path regexes, wrapper names, phrases in the languages your humans use, TTLs.
