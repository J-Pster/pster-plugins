---
name: deterministic-parity
description: Deterministic completeness and parity audit using script-based extraction and set difference (Expected \ RealSupply \ Allowlist = 0) across any two-sided or multi-layer contract: cross-repo/cross-platform feature parity (web vs mobile, desktop vs web), language/runtime ports and forks (Node/Electron -> Rust/Tauri, v1 -> v2), UI-to-backend RPC/IPC/API wiring, and zombie-stub/hollow-supply detection. Strictly bans LLM prose-reading parity rounds. Use whenever asked to find everything missing, audit feature parity, list everything left for an MVP, verify a port/rewrite, or eliminate hidden stubs and cross-layer drift.
---

# Deterministic Surface & Contract Parity

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md` file.

## The Core Concept

Whether you are comparing **Web vs Mobile**, **porting/forking an app to a new runtime (e.g., Electron/Node -> Tauri/Rust)**, **migrating API v1 -> v2**, or **auditing an MVP before launch**, the underlying problem is identical:

> **Deterministic Contract & Surface Completeness:**
> ```
> Gap = Expected \ RealSupply \ ExplicitExclusions
> ```
> Done means **`Gap = 0`**, proved by a reproducible script, not by prose.

Every completeness problem has two sides and one fatal trap:

1. **`Expected` (Demand / Source of Truth):** Everything the reference implementation, UI, schema, or contract promises (API endpoints, RPC/IPC methods, routes, screens, buttons, permission keys, CLI subcommands, OS capabilities).
2. **`RealSupply` (Working Implementation in Target):** Handlers that actually execute real behavior end-to-end.
3. **The Polite Stub Trap (Why `target.has(x)` Is Not Enough):**
   In rewrites, forks, bridges, and partial ports, an item often **exists syntactically** in the target while still being broken:
   - **Hollow / static stubs:** returning valid empty shapes (`{ ok: true }`, `[]`, `null`, `{ ok: false }`, or `err('unsupported')`) that pass typechecks, contract tests, and crash-only E2E runs while doing nothing.
   - **Wrong-layer inheritance:** e.g., a Desktop app inheriting Web Client stubs that reject with `"only available in desktop"` or `"unavailable in web"`.
   - **Phantom string calls:** client/bridge code calling `rpc('foo.bar')` or `ipc('x')` where no real handler `'foo.bar'` exists on the server.
   - **Silent catch-all proxies:** `Proxy` fallbacks that swallow missing namespaces/methods and resolve to `undefined`.
   - **Schema/wiring drift:** both sides exist, but parameter or response field names diverge (`project` vs `projectId`, `dryRun` dropped, flags ignored).

Because of this trap, every item in `Expected` may end in **only two legal states** (eliminating "zombie features" that look clickable in the UI but fail or lie):

1. **`REAL_SUPPLY`** — wired end-to-end to real behavior, verified by a real integration test (not a mocked bridge).
2. **`EXPLICIT_EXCLUSION`** — recorded in a versioned allowlist **and** hidden/gated from the user-facing surface (e.g., behind a feature flag), never left as a broken button.

Anything else (`MISSING`, `PHANTOM_CALL`, `HOLLOW_STUB`, `WRONG_LAYER_REJECT`, `PROXY_FALLBACK`) is a **Gap**.

---

## Hard Rule: No LLM Prose-Reading Audits

**PROHIBITED:** Never perform a parity, completeness, or "what is left for MVP" audit by having an LLM (or parallel research subagents) read source files and summarize gaps in prose.

Why this is banned:
1. **Stochastic blind spots:** Reading thousands of lines across multiple layers always misses individual fields, cross-cutting hooks, unmounted paths, and string-dispatched mismatches.
2. **Non-reproducible:** Five review rounds produce five different lists instead of one closed set.
3. **Confuses "does not crash" with "works":** Prose audits and smoke tests routinely approve polite stubs that return empty valid shapes.
4. **Wastes tokens:** Scripts extract the full universe in milliseconds; LLMs should only read code for items in the residual `Gap`.

---

## Applicable Archetypes

Use this same protocol across all five archetypes:

| Archetype | `Expected` (Demand) | `RealSupply` (Target) | Common Trap |
|---|---|---|---|
| **A. Cross-Platform / Cross-Repo** (Web vs Mobile, iOS vs Android) | Source app endpoints, DTOs, routes, permissions, UI controls | Target app implementations | Unresolved base-URL constants, missing permission fallbacks, omitted form fields |
| **B. Port / Rewrite / Fork** (Electron -> Tauri, Node -> Rust, v1 -> v2) | UI/client API calls, RPCs, namespaces, visible screens | New runtime/backend handlers | Inherited web stubs, polite static contract tables, unused backend handlers already built |
| **C. Cross-Layer Contract** (UI -> Bridge -> Backend / DB / CLI) | Caller string invocations & payload shapes | Server dispatch arms & serializers | Phantom RPC strings, camelCase/snake_case drift, dropped flags (`dryRun`, scopes) |
| **D. OS & Packaging Parity** (Linux / macOS / Windows) | Required OS bridges, sidecar binaries, CSP, permissions, installers | Bundled artifacts & per-OS branches | Missing sidecar `externalBin`, hardcoded platform strings, dev-only CSP relaxations |
| **E. Visible UI vs Backing Gate** (Zero-Zombie-UI) | Every visible screen, tab, menu item, and action not hidden by feature flags | Real handlers with zero stub/reject paths | Clickable menus backed by no-ops or `"unavailable in web"` rejections |

---

## The Deterministic 5-Axis Protocol

Write or adapt a zero-dependency Node/Python extractor script (starting from `${CLAUDE_SKILL_DIR}/scripts/extract-parity.mjs`) that parses the real files and outputs a closed JSON + summary diff across whichever axes apply:

1. **Axis 1: Operations, Contracts & Field-Level Schemas**
   - Resolve base URLs, helper builders, and constants before matching (never grep only raw literals).
   - Extract every operation identifier (`(METHOD, normalizedPath)`, RPC/IPC method string, CLI subcommand, public API method) and verify **all three** set differences:
     - `Expected \ RealSupply` (what is missing or broken)
     - `CallerStrings \ ServerHandlers` (phantom calls that fail with `method_not_found`)
     - `RealSupply \ Expected` (handlers already built on the backend that are simply unwired)
   - **Axis 1B (Field-Level Payload & Response Diff):** Existence of an operation name is NOT enough — field drift (`project` vs `projectId`, dropped `dryRun`, enum `'vault'` vs `'orca'`) silently breaks working-looking handlers!
     - Extract request keys sent by callers vs keys read/deserialized by the target handler: require **`SentKeys \ AcceptedKeys = 0`** (catches silently ignored parameters).
     - Extract response keys/literals consumed by the UI vs keys produced by the target handler: require **`ConsumedKeys \ ProducedKeys = 0`** (catches undefined reads and broken enum branches).
     - Prefer single-source-of-truth generated types (e.g., `ts-rs`, OpenAPI, Protobuf) typing `call<K extends keyof MethodMap>(method: K, params: MethodMap[K]['params']): Promise<MethodMap[K]['result']>` so field drift fails at compile time.
     - Complement static checks with **Real-Boundary Round-Trip Tests** (real client/bridge talking to the real compiled server/store over real serialization — NEVER only unit-testing the client against a mocked transport!). For proving that tests actually observe behavior and fail when broken, pair with the `behavior-contract` skill.

2. **Axis 2: Entry Points, Routes & Visible Surfaces**
   - Extract every route, nav item, settings hub/section, modal, deep-link contract, or CLI entry point.
   - Cross-reference against active feature flags so you know which broken surfaces are **actually visible to users**.

3. **Axis 3: Guards, Permissions & Platform Capabilities**
   - Extract permission keys (including fallback chains like `a ?? b ?? c`), policy/authz tables, feature flags, and OS capability probes.
   - Verify every backend operation is classified in policy/authz tables and every platform branch handles all target OSes.

4. **Axis 4: Interactive Controls & User Flows**
   - Extract interactive controls (buttons, forms, selectors, dialogs, keyboard shortcuts) in scoped views and verify their backing actions are real.

5. **Axis 5: Hollow-Supply & Layer-Leak Detection (Mandatory for Ports/Bridges)**
   - Classify every matched target handler, not just its existence. Flag automatically:
     - Static contract/stub tables or constant empty returns (`ok({ ok: true })`, `err('unsupported')`, no-op subscribers)
     - Wrong-layer rejection strings (`"unavailable in web"`, `"only available in desktop"`, `"not implemented"`)
     - Missing namespaces falling through to catch-all `Proxy` fallbacks
     - Packaging/runtime invariants (bundled sidecars, updater config, prod CSP vs dev CSP)

---

## Workflow

1. **Choose the mode and write/adapt the extractor:**
   - Start from `${CLAUDE_SKILL_DIR}/scripts/extract-parity.mjs` (`--mode cross-repo` or `--mode layer-contract`) or tailor a project-specific extractor in scratch/scripts.
   - Never skip constant/indirection resolution or hollow-supply classification.
2. **Generate the closed inventory first (read-only):**
   - Run the script to get exact counts and the full grouped `Gap` list (`MISSING`, `PHANTOM_CALL`, `HOLLOW_STUB`, `WRONG_LAYER_REJECT`, `PROXY_FALLBACK`, plus `UNWIRED_READY_SUPPLY`).
3. **Force binary decisions with the owner (zero zombie state):**
   - Present the closed list grouped by domain.
   - Every item gets **one of two dispositions**:
     - **Implement / Wire for Real** (moves to `REAL_SUPPLY`), OR
     - **Exclude Explicitly** (added to allowlist **and** hidden behind a feature flag / removed from UI).
4. **Targeted implementation + real integration proof:**
   - Only read detailed source files for items in the residual `Gap`.
   - For every newly wired item, prove **real round-trip behavior** (UI/bridge -> real target/backend -> read back state), not just typecheck or stub-contract shape.
5. **Turn the extractor into a permanent CI/verify gate:**
   - Commit the script + allowlist (`--allowlist <file> --fail-on-gap`) into the target repo's `scripts/` and wire it into CI / `verify`.
   - Any future phantom call, unallowlisted gap, or newly introduced stub behind a visible UI control fails the gate immediately.
