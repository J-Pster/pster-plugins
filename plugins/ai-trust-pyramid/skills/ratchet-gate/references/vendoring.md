# Vendoring the kit

**When to read this.** You are installing or updating the kit in a repo, setting a version-skew policy across repos, or asking why `verify-vendor` is not enough on its own.

## Why vendor

- One source of truth for the gate across N repos without an npm registry, a git dependency or a package manager at all (many repos have none).
- The agent working in a consumer repo must not be able to edit the gate it is judged by. A copy under `tools/trust-kit/` guarded by a hash, with the source of truth elsewhere, makes an edit visible.
- Consumers see released behavior, never half-done work: `install.mjs` and `sync.mjs` read from the plugin version (or a tag), never from a dirty working tree.

## What is copied

`skills/ratchet-gate/scripts/kit/` minus `test/`: `ratchet.mjs`, `guard-baseline.mjs`, `config-snapshot.mjs`, `commit-msg-guard.mjs`, `verify-vendor.mjs`, `sync.mjs`, `format-check.mjs`, `kit.json`, `lib/`, `adapters/`. Tests stay in the source. Never edit the vendored directory; change the source and sync.

## Hash definition

`sha256` over the vendored files sorted by path, as the byte sequence `path NUL content NUL` for each file, with content CRLF-normalized to LF before hashing. The FILE SET is part of the hash, so adding, removing or renaming a file changes it, and a Windows checkout with CRLF line endings hashes the same as a Linux one. `lib/vendor-hash.mjs` exports `hashDir(dir, {exclude})`; `VERSION.json` itself is excluded from the hash.

## `VERSION.json`

```json
{ "version": "0.2.0", "sourceId": "ai-trust-pyramid@0.2.0", "sha256": "<64 hex>" }
```

`sync.mjs` writes it. `verify-vendor.mjs` (vendored; runs in pre-push and CI) recomputes the hash and compares; it also validates the consumer's kit configs with the vendored loader, so a malformed key fails in pre-push rather than in the middle of a burn-down.

## Self-attested versus anchored

`verify-vendor.mjs` is SELF-ATTESTED: `VERSION.json` lives inside the copy, so an editor who changes a kit file can rewrite the hash in the same commit. It catches accidents and lazy edits, not a determined one.

The anchor is `trust-coverage` (`coverage.mjs`): it recomputes the hash of the named source version FROM the source (a plugin checkout, or a tag in a kit repository) and compares it with both `VERSION.json` and the files on disk. A mismatch, or a version the source does not know, is `TAMPERED` (exit 1). Run it from outside the repo it governs: an enforcement tool is pinned, hash-verified and audited from outside.

## Update flow

1. Update the plugin (or check out the release tag of your kit source).
2. `node <plugin>/skills/ratchet-gate/scripts/kit/sync.mjs --repo <consumer> [--to <tag-or-version>]`: REPLACES the directory (stale files disappear, nothing is merged) and rewrites `VERSION.json`.
3. In the consumer: run the rule tests and `ratchet --mode=check` for every config; a new kit version can change a rule's behavior.
4. Commit the vendored directory in its own commit with the version in the message. The guard treats `tools/trust-kit/` as protected config, so the commit is visible to reviewers.

## Version skew policy

Rules shipped in a newer kit do not reach repos on an older one. Decide an SLA (for example "every repo within two minor versions, rolled out within a week of a release") and enforce it with `coverage.mjs --max-skew N` in the weekly run. Repos with no `VERSION.json` are "not covered", listed explicitly, never silently skipped.

## Release flow (for the kit source)

Change, run the kit tests, bump `kit.json` and the plugin version, add a CHANGELOG entry, tag. Roll out repo by repo with `sync.mjs`; verify each with `coverage.mjs`. Roll out in an order that starts with the repo that exercises the most adapters.

Origin: the first rollout copied kit files by hand and found drift in three of the first six repos; hash verification plus an external anchor ended that.
