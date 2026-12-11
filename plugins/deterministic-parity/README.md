# Deterministic Parity

Replaces ad-hoc LLM file-reading and prose summarization with deterministic script extraction and set-difference (`Expected \ RealSupply \ Allowlist = 0`) across any two-sided or multi-layer contract: cross-repo/cross-platform apps (Web vs Mobile, Desktop vs Web), runtime ports and forks (Electron/Node -> Tauri/Rust, v1 -> v2), UI-to-backend RPC/IPC wiring, and zombie-stub detection.

## Skills

- `deterministic-parity`: Bans LLM prose-reading completeness audits; enforces a 5-axis deterministic extractor (operations & contracts, entry points & routes, guards & permissions, interactive controls, and hollow-supply/layer-leak detection) with an explicit allowlist and CI gate.
- `behavior-contract`: Proves that what exists actually behaves (`Expected \ ProvenClaims \ Exclusions \ KnownGaps = 0`). Expected is extracted by script (throw sites, routes, exported entry points); each claim is bound to a test tagged `[claim:<id>]` and to a named source mutation that the bundled zero-dependency tool applies, requires the test to fail on, and reverts. Static `check` lane for pre-push, `prove` lane for CI.
