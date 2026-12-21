# frontend-performance

A framework-agnostic web frontend performance plugin with first-class **Angular 17-20+ (`@angular/build:application`, esbuild, Zoneless, Signals, `@defer`)** doctrine, deterministic zero-dependency static and bundle CLIs, optional Playwright/CDP Core Web Vitals profiling, and shrink-only CI ratchet budgets.

## Skill

| Skill | Command | What it does |
|---|---|---|
| `frontend-performance` | `/frontend-performance:frontend-performance` | Single 5-mode domain router (`audit`, `diagnose`, `optimize`, `review`, `budget`) covering Core Web Vitals (LCP/INP/CLS/LoAF), esbuild `stats.json` retain-chains and module fan-out, Angular 20 Zoneless/Signals/`@defer` runtime, request waterfalls, visibility-aware polling, memory leaks, and shrink-only CI gates. |

## Install

```text
/plugin marketplace add J-Pster/pster-plugins
/plugin install frontend-performance@pster-plugins
```

Or link directly from a local clone for Claude Code, Orca, Codex, and Antigravity:

```bash
node scripts/sync-local.mjs
```

## Scripts

All scripts are Node 22+ ESM with deterministic exit codes (`0` pass, `1` finding/budget fail, `2` usage/prerequisite/canary error), `--json` (`schemaVersion: 1`), and `--help`.

- **Static Angular + web performance scanner** (zero dependencies, 25 P0-P3 rules, auto-detects zoneless apps and zero-arg signals):
  ```bash
  node plugins/frontend-performance/skills/frontend-performance/scripts/perf-scan.mjs [--root <dir>] [--paths <csv>] [--git] [--git-base <ref>] [--config <file>] [--baseline <file>] [--write-baseline] [--force-raise] [--allowlist <file>] [--rules <csv>] [--exclude-rules <csv>] [--fail-on p0|p1|p2|p3|any|never] [--strict] [--min-files <n>] [--json] [--help]
  ```
- **esbuild / Angular `stats.json` bundle & retain-chain auditor** (zero dependencies, raw/gzip/brotli closures, shortest BFS retain-chains, module fan-out vs `modulepreload`, CJS/duplicate/broken-`@defer` detection, before/after diff):
  ```bash
  node plugins/frontend-performance/skills/frontend-performance/scripts/bundle-audit.mjs [--stats <file>] [--dist <dir>] [--root <dir>] [--config <file>] [--trace-pkg <name>] [--before <file>] [--after <file>] [--baseline <file>] [--write-baseline] [--headroom <pct>] [--force-raise] [--max-initial-gz <bytes>] [--max-initial-files <n>] [--fail-on p0|p1|p2|any|never] [--strict] [--json] [--help]
  ```
- **Playwright/CDP Core Web Vitals, LoAF, waterfall, hidden-poll & heap-leak profiler** (dynamically imports optional `playwright-core`; exits `2` cleanly if absent):
  ```bash
  node plugins/frontend-performance/skills/frontend-performance/scripts/vitals-probe.mjs login --url <url> --storage-state <file>
  node plugins/frontend-performance/skills/frontend-performance/scripts/vitals-probe.mjs capture --url <url> [--out <file>] [--storage-state <file>] [--runs <n>] [--network slow-4g|fast-4g|none] [--cpu-throttle <rate>] [--viewport <WxH>] [--warm-pass] [--interactions <file>] [--leak-cycles <n>] [--leak-alt-url <url>] [--check-hidden-poll <ms>] [--budget <file>] [--strict] [--json]
  node plugins/frontend-performance/skills/frontend-performance/scripts/vitals-probe.mjs compare --before <file> --after <file> [--budget <file>] [--json]
  ```
- **Plugin docs-vs-code integrity validator** (zero dependencies):
  ```bash
  node plugins/frontend-performance/scripts/refcheck.mjs [--root <dir>] [--json] [--strict] [--help]
  ```

## Templates

Starter JSON configs live in `skills/frontend-performance/templates/`:

- `perf-scan-config.example.json` - declarative lazy-boundary SDK rules and threshold overrides for `perf-scan.mjs`.
- `perf-baseline.example.json` - shrink-only per-file static finding ratchet baseline.
- `perf-allowlist.example.json` - evidence-backed static finding allowlist (`reason >= 15` chars).
- `vitals-budget.example.json` - CWV, LoAF, network, chunk, hidden-poll, and heap-leak runtime budgets for `vitals-probe.mjs`.

## Tests

```bash
node --test plugins/frontend-performance/tests/*.test.mjs
```

## License

MIT
