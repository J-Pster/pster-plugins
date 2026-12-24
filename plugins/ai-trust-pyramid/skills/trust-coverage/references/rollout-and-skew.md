# Rollout and version skew

**When to read this.** You are releasing a new kit version across several repositories, setting a skew SLA, or the report warns that repositories are behind.

## Why skew matters

A rule shipped in a newer kit never reaches a repository still on an older one, and neither does a fix for a bypass hole. A repo two minor versions behind runs the old holes. Tolerating skew silently means the fleet is only as strong as its oldest member. Skew is visible in the report (`skew` per repo and the newest version seen) but a number is not a policy: write one.

Origin: after one release, two repositories sat two minor versions ahead of the other eleven, and nothing said how far behind a repository may be. The report made the skew visible; the SLA below makes it actionable.

## Skew definition

`skew` = number of minor versions a repo's kit is behind the newest version the report saw (the newest `VERSION.json` among the repos and the version of the `--kit` source). A major version behind counts 100 per major. A repo at or above the newest has skew 0.

## SLA recipe

1. Pick the allowed lag (suggested: 2 minor versions) and the rollout window (suggested: 7 days from a release).
2. Run `coverage.mjs --kit <source> --max-skew 2` in the weekly job. A repo over the limit gets a warning line.
3. For a hard gate, read the JSON in CI and fail when `repos[].skew` exceeds the limit. The script itself only warns so a freshly released kit does not turn the whole fleet red before the rollout starts.
4. A repo allowed to lag (a frozen product, a repo waiting on an owner decision) is named in the known-uncovered or known-lagging list with a date to revisit. No silent exceptions.

## Rollout order for a new version

1. Release the kit: tests green, bump `kit.json` and the plugin version, CHANGELOG entry, tag.
2. Start with the repository that exercises the most adapters; it finds adapter regressions first.
3. In each repo, in its own commit: sync the vendored directory (it REPLACES the folder; stale files disappear, nothing is merged), then run every rule test and the ratchet check for every config. A new kit can change a rule's behavior and add enabled rules whose first hits need freezing (update mode, in the same diff as a lint config change so the guard accepts it).
4. Commit the vendored directory and the baseline together, with the version in the message.
5. After each repo, run `coverage.mjs --kit <source> --root <folder>`: the repo must show integrity `OK`, hooks and commit-msg wired, CI Lint present.
6. Push through the project's normal flow only when the owner asks. Done means merged on the default branch, not "committed, push pending": a rollout that sits on a workspace branch protects nothing, and baselines on a workspace branch are not on the default branch.
7. Re-run the report at the end: every covered repo OK, skew 0 or inside the SLA.

## Precondition check

Before starting a slice of burn-down or a conversion wave, run the report and confirm the default branch already has the gate and the kit version the plan assumes. If it does not, stop and tell the owner; do not build on a branch whose predecessor is unmerged.

## Handling a lagging repo

- **Blocked on a decision:** record the decision id from the audit and the date.
- **Blocked on legacy volume:** the new rules will freeze many hits; that is allowed. Sync anyway and freeze, then schedule burn-down. Lagging to avoid a bigger baseline hides debt instead of measuring it.
- **No CI runner or no hooks possible:** record it as known uncovered with the compensating control (a deploy-time preflight, a scheduled scan).

## Mixed kit sources

If some repos pin a tag and others a plugin version, the report needs the source for each. Run it once per source (`--kit` per run) and merge the results, or standardize on one source; two sources doubles the places an anchor can rot.

## Failure modes

| Symptom | Likely cause | Action |
|---|---|---|
| `TAMPERED`: version not known to the source | source checkout is older than the repo, or the tag is missing | update the source checkout; re-tag if the release was untagged |
| `TAMPERED`: vendored files differ | someone edited the vendored copy | restore with sync; find who and why (usually a "quick fix"), land the change in the source |
| `TAMPERED`: VERSION.json differs from files and source | hand-copied files or a partial sync | re-sync the whole directory |
| `SELF-ATTESTED` | `--kit` omitted | pass the source; fix the weekly job |
| skew warning on one repo | sync skipped | sync it, or list it as lagging with a date |
