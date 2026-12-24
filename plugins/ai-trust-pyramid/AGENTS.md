# Contributing to ai-trust-pyramid

Rules for humans and agents who change this plugin. Run `npm test && npm run validate` before every change is called done; `npm run validate:plugin` needs the Claude Code CLI.

## Ground rules

1. **Zero runtime dependencies.** Shipped scripts import only `node:` built-ins and relative files. No `package.json` dependency, no bundled linter. Linters (eslint, oxlint, depcruise, semgrep, ruff, ...) are run through adapters from the consumer project.
2. **Node 20+ ESM.** Scripts are `.mjs` with `#!/usr/bin/env node`, a `--help` flag, hand-parsed CLI, deterministic output (sorted keys, LF), and paths with forward slashes in data files.
3. **Exit codes everywhere:** 0 pass, 1 policy failure, 2 setup or tool error. A tool failure never exits 0 and never produces an "empty clean" result.
4. **Tests live next to scripts** (`x.mjs` plus `x.test.mjs`, or in the kit's `test/` folder). Every test file includes a failure path: show that the check can fail. Tests build throwaway git repos under `os.tmpdir()`. No `test.skip`, no `.only`, no empty tests, no TODO or FIXME.
5. **No feature flags, no on/off toggles.** A mechanism is active because its config file exists and has content. Config is data (JSON), never a boolean switch.
6. **Names (D14).** The plugin and skill names are lowercase kebab-case, match their folder, and never start with `claude-` or `anthropic-`. Shipped scripts, templates, SKILL.md files, manifests and the README stay project-agnostic: a real project name or ticket id appears only in an `Origin:` line of a `references/*.md` file, in the worked-example reference, and in the README Origin section. `tools/validate.mjs` enforces this.
7. **Text.** English only. No em dash (U+2014) anywhere: use a comma, colon, parentheses or a new sentence. Lint and guard messages say what to write instead.
8. **SKILL.md** files stay under 500 lines with the core procedure in the first ~5,000 tokens. Heavy detail goes to `references/`, linked one level deep with a one-line "read when" hint. A `CLAUDE.md` at the plugin root is not loaded; put instructions in a SKILL.md.

## How to add things

- **A built-in adapter:** add `adapters/<name>.mjs` under `skills/ratchet-gate/scripts/kit/` honoring the contract in `skills/ratchet-gate/references/adapters.md` (`analyze` returns a COMPLETE `enabledRules` list; a crash or an unparsable result exits 2), add a recorded-fixture test, register the name in the config schema, and document it in `adapters.md` and the README support matrix.
- **A rule pack for the agent guard:** add the pack as data in `skills/agent-guard/scripts/engine/packs.mjs`; every rule needs a deny case, a near-miss allow case and a grant case in `guard.test.mjs`; document it in `references/rule-packs.md`.
- **A reference:** start with a one-paragraph "When to read this", keep one topic per file, link it from the owning SKILL.md.
- **A hook:** it must be inert without project config (locked by a test) and must never write under `${CLAUDE_PLUGIN_ROOT}`.

## Review

The author of a change does not approve it. After the deterministic checks pass, run the `pyramid-reviewer` agent on the diff, one lens per run.

## Release

Bump `version` in `.claude-plugin/plugin.json` (a set version pins users until it changes), add a `CHANGELOG.md` entry, and keep `skills/ratchet-gate/scripts/kit/kit.json` in sync.
