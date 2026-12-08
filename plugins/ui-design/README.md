# ui-design

A generic, framework-agnostic UI design and design-engineering plugin for web, mobile-web and Expo/React Native projects. It strips out vendor lock-in, landing-page straitjackets and redundant prose, keeping the rules, workflows and deterministic scripts that measurably improve real interfaces.

## Skills

| Skill | Command | What it does |
|---|---|---|
| `ui-design` | `/ui-design:ui-design` | Daily design workhorse: Visitor Modes, Visual Authority, Anti-Slop Craft Floor, surfaces, typography, icons, navigation laws, AI-UI discipline, mobile-web native feel and steering moves (`bolder`, `quieter`, `polish`, `clarify`, `colorize`). |
| `ui-motion` | `/ui-design:ui-motion` | Motion frequency gate, physics curves, Apple/WWDC springs and gestures, choreography, compositor performance, filmstrip failure modes, safe removal hazards and Expo/Reanimated 4 recipes. |
| `ui-review` | `/ui-design:ui-review` | Three-layer finish gate: zero-dependency static slop linter (`ui-slop-check.mjs`), 85-rule engineering & accessibility code audit (`file:line`), and separate-context UX critique (Nielsen 10 heuristics, 5 personas, Cowan cognitive load, 1 finding per round). |
| `ui-qa` | `/ui-design:ui-qa` | Adversarial worst-case data stress testing, executable Playwright/CDP Cumulative Layout Shift (CLS) hunter (`cls-capture.cjs` with Slow 4G, 4× CPU, red-outline video and ffmpeg before/after comparison), and real-browser focus/scroll-reveal/mobile collision checks. |
| `ui-explore` | `/ui-design:ui-explore` | Divergent 3–5 variant prototyping behind a floating keyboard switcher (`1–N`, `←/→`, `R`, `?v=2`) and clean 1:1 screenshot-to-UI recreation. |

## Install

```
/plugin marketplace add J-Pster/pster-plugins
/plugin install ui-design@pster-plugins
```

Or link directly from a local clone for Claude Code, Orca, Codex and Antigravity:

```bash
node scripts/sync-local.mjs
```

## Scripts

- **Static UI slop & wiring linter** (Node 22+, zero dependencies):
  ```bash
  node plugins/ui-design/skills/ui-review/scripts/ui-slop-check.mjs [--git] [--json] [--fail-on error|warning|never] [--radius 4,8,12] [--allow-gradients] [--snapshot <file>] [--compare-wiring <file>] <files...>
  ```
- **Layout-shift (CLS) hunter** (requires `playwright-core`, Chrome and optional `ffmpeg`):
  ```bash
  node plugins/ui-design/skills/ui-qa/scripts/cls-capture.cjs run shifts.config.cjs before
  node plugins/ui-design/skills/ui-qa/scripts/cls-capture.cjs run shifts.config.cjs after
  node plugins/ui-design/skills/ui-qa/scripts/cls-capture.cjs compare before after
  ```
- **Mechanized headless render QA probes** (requires `playwright-core` and Chrome):
  ```bash
  node plugins/ui-design/skills/ui-qa/scripts/render-probes.cjs <url-or-html-or-config.cjs ...> [--json] [--out <dir>] [--storage-state <file>] [--fail-on fail|warn|never] [--tabs <n>]
  ```
- **Plugin docs-vs-code integrity validator** (Node 22+, zero dependencies):
  ```bash
  node plugins/ui-design/scripts/refcheck.mjs [--json] [--strict]
  ```

## Tests

```bash
node --test plugins/ui-design/tests/*.test.mjs
```

## Attribution & License

Synthesized from and inspired by open-source design-engineering work listed in [NOTICE.md](NOTICE.md). Original synthesis and scripts in this plugin are MIT-licensed; see [NOTICE.md](NOTICE.md) for upstream MIT and Apache-2.0 attributions.
