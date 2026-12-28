# ui-design

A generic, framework-agnostic UI design and design-engineering plugin for web, mobile-web and Expo/React Native projects. It strips out vendor lock-in, landing-page straitjackets and redundant prose, keeping the rules, workflows and deterministic scripts that measurably improve real interfaces.

## Skills

| Skill | Command | What it does |
|---|---|---|
| `ui-design` | `/ui-design:ui-design` | Daily design workhorse: Craft Posture (`Strict System`, `Creative-Within-Rules` with Allowed/Forbidden moves, `Concept-First Studio`), Visitor Modes, Visual Authority, 4 Default AI Looks & Overcorrection Trap, Signature Move & Swap Test, Anti-Slop Craft Floor, color-commitment grammars, header dropdown a11y & hover corridors, zero-shift interactive typography, compact telemetry widgets, surfaces, icons, navigation laws, AI-UI discipline, mobile-web native feel and steering moves (`bolder`, `quieter`, `polish`, `clarify`, `colorize`). |
| `ui-motion` | `/ui-design:ui-motion` | Motion frequency gate, physics curves, Apple/WWDC springs and gestures, origin-aware `@starting-style` / Base UI popovers, zero-jump shared indicators, warm tooltip groups, CSS `linear()` springs, WAAPI `commitStyles()` interruption, shared-viewport morphing dropdowns, choreography, compositor performance, filmstrip failure modes, safe removal hazards and Expo/Reanimated 4 recipes. |
| `ui-review` | `/ui-design:ui-review` | Three-layer finish gate: zero-dependency static slop linter (`ui-slop-check.mjs` with `--posture strict|creative|studio`, 4 multi-cue AI Default Look & Overcorrection detectors, reflex-font studio check, and low-FP craft/a11y rules), posture-calibrated Layer 2 85-rule engineering & accessibility audit (`file:line`), and posture-calibrated Layer 3 separate-context UX & originality critique (4 Default Looks, Swap Test, Nielsen 10 heuristics, 5 personas, Cowan cognitive load, 1 finding per round). |
| `ui-qa` | `/ui-design:ui-qa` | Live UI stress-testing with adversarial worst-case data, executable Playwright/CDP layout-shift (CLS) capture (`cls-capture.cjs` with Slow 4G, 4× CPU, red-outline video and ffmpeg before/after comparison), and mechanized real-browser render & a11y probes (`render-probes.cjs`). |
| `ui-explore` | `/ui-design:ui-explore` | Posture-aware divergent 3–5 variant prototyping (`Creative-Within-Rules` vs `Concept-First Studio`) behind a floating keyboard switcher (`1–N`, `←/→`, `R`, `?v=2`) and clean 1:1 screenshot-to-UI recreation. |
| `ui-show` | `/ui-design:ui-show` | Faithful interactive HTML preview of existing web and mobile screens as-is using real extracted icon fonts or local SVG sprites (`extract-icons.py` / `build-show.py`) and JSON fixtures. |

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

- **Deterministic contrast & multi-panel resilience auditor** (Node 20+, zero dependencies; WCAG 2.1, APCA-W3, CIELAB/OKLCH surface steps, and TN/VA/glare stress test):
  ```bash
  node plugins/ui-design/skills/ui-design/scripts/contrast-audit.mjs --tokens path/to/_themes.scss [--theme light|dark|all] [--pair "<fg>:<bg>[:<role>]"] [--map <spec.json>] [--gamma 1.8] [--glare 0.05] [--suggest] [--json] [--fail-on fail|warn|never]
  ```
- **Static UI slop & wiring linter** (Node 22+, zero dependencies):
  ```bash
  node plugins/ui-design/skills/ui-review/scripts/ui-slop-check.mjs [--git] [--json] [--fail-on error|warning|never] [--posture strict|creative|studio] [--radius 4,8,12] [--allow-gradients] [--snapshot <file>] [--compare-wiring <file>] <files...>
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
