# Gate layouts: trust-kit and lint-kit

The plugin understands two gate layouts and detects which one a repo uses with one module, `scripts/layout.mjs`
(`detectLayout(repo)`). Every script that touches a gate (install, trust-coverage, burn-down, burn-report,
trust-audit, prove-gate) asks that module instead of assuming paths.

## Detection

A repo is on a layout when ANY of its markers exists:

| Layout | Gate configs | Baselines | Vendored kit |
|---|---|---|---|
| `trust-kit` (this plugin's gate) | `trust-kit.config.json`, `trust-kit.<name>.config.json` (not `trust-kit.commit.config.json`) | `trust-baseline*.json` | `tools/trust-kit/` (or `kitDir` of `.trust-pyramid/config.json`), `VERSION.json` = `{version, sha256, sourceId}` |
| `lint-kit` (the gate) | `lint-kit.config.json`, `lint-kit.<name>.json` | `lint-baseline*.json` | `tools/lint-kit/` with scripts in `src/`, `VERSION.json` = `{tag, commit, sha256}` |

Both layouts also use `config-snapshot.<name>.json`. `.trust-pyramid/` alone is not a marker: verification state
(inventories, contracts, agent-guard rules) lives there on either layout.

- No markers: the repo has no gate yet (install may proceed).
- Markers of both layouts: an error (exit 2) naming the markers of each. It is a half migration; keep one gate.
- A malformed `VERSION.json` or `.trust-pyramid/config.json` is an error, never "no layout".

## Which command applies

| Task | trust-kit | lint-kit |
|---|---|---|
| Check the gate | `node tools/trust-kit/ratchet.mjs --mode=check [--config=f]` | `npm run lint` (or `node tools/lint-kit/src/ratchet.mjs --mode=check [--config=f]`) |
| Freeze or shrink after a rule change | `node tools/trust-kit/ratchet.mjs --mode=update [--config=f]` | `npm run lint:update` |
| Baseline history guard | `node tools/trust-kit/guard-baseline.mjs --mode=ci` | `node tools/lint-kit/src/guard-baseline.mjs --mode=ci` |
| Verify the vendored copy | `node tools/trust-kit/verify-vendor.mjs` | `npm run lint:vendor:verify` (`node tools/lint-kit/verify-vendor.mjs`) |
| Install a gate | `ratchet-gate/scripts/install.mjs --repo .` | refused: the installer reports the existing gate and stops (exit 1), it never installs a second one |
| Coverage across repos | `trust-coverage/scripts/coverage.mjs --root <dir>` (anchors integrity) | the same script reads the repo (hooks, CI, baselines, rules doc); integrity is anchored by the kit repo's own `coverage.mjs --root <dir>`, reported as `NOT CHECKED HERE` |
| Burn-down and burn-report | the plugin's `ratchet-burndown/scripts/burn-down.mjs`, `burn-report.mjs` | the same commands delegate to the vendored `tools/lint-kit/src/burn-down.mjs` and `burn-report.mjs` (their own options) |
| Prove the gate fails when it should | `ratchet-gate/scripts/prove-gate.mjs --repo .` | refused with the manual proof (add a deliberate violation, run `npm run lint`, expect exit 1, restore) |
| Rules doc | `node tools/trust-kit/rules-doc.mjs --write\|--check` | `node tools/lint-kit/src/rules-doc.mjs --write\|--check` when the vendored kit has it |
| Audit what is enforced | `trust-audit/scripts/detect-enforcement.mjs --root .` (reports `gate`: layout, version, commands) | same |

The layout object (`commands.check`, `commands.update`, `commands.rulesDoc`, ...) already holds the right strings for
the repo in front of you, including `npm run lint` when `package.json` defines it.

## Rules doc on both layouts

Both kits generate `docs/trust-rules.md` from a rule catalog (see `rules-doc.md`). `trust-coverage` runs the repo's
vendored `rules-doc.mjs --check` and reports `current`, `needs regeneration`, `error` or `not available` (no such
script in an older vendored kit: not an error).
