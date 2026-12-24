# Rule proof

**When to read this.** You built a check and must show it works before you replace the prose: the proof standard, the manifest for `rule-proof.mjs`, and how each failure mode reads.

## The standard

A check nobody has seen fail proves nothing. Every new check ships with all five proofs:

1. **Real failure.** A scratch file with the real bad example, placed under the lint roots, makes the check fail with the rule id and the fix message. Delete the scratch file afterward and show the check green again.
2. **Real success.** The good example passes, so the rule is not simply failing everything.
3. **Mutation.** Break the rule body on purpose (remove the report call, empty the selector, invert the condition): the rule's own test must fail. A test that stays green with the body removed does not test the rule.
4. **Not zero.** A selector, glob or root that matches zero files passes forever. The check must fail (or the proof must fail) when it matches nothing. Count matches: the number of files or violations the check reports equals what you measured by hand.
5. **Cross-side values.** For a value duplicated across platforms or repositories (a token, a constant, a validator), editing one side makes the check fail until the other side changes too.

Origin: a selector that matched zero files shipped as "enforced" until the first real mistake slipped through; from then on every rule had to fail on a real past mistake before its prose was removed.

## `rule-proof.mjs`

```
node ${CLAUDE_SKILL_DIR}/scripts/rule-proof.mjs --manifest .trust-pyramid/rule-proofs.json [--root .] [--json]
```

Manifest `{ "proofs": [ ... ] }`, one entry per rule:

```json
{
  "proofs": [
    {
      "rule": "no-raw-timers",
      "command": ["node", "tools/trust-kit/ratchet.mjs", "--mode=check", "--config=trust-kit.config.json"],
      "cwd": ".",
      "bad":  { "path": "src/__proof__/bad.ts",  "content": "setTimeout(() => {}, 1);\n" },
      "good": { "path": "src/__proof__/good.ts", "content": "scheduler.after(1);\n" },
      "expectOutputContains": ["no-raw-timers", "use the injected scheduler"],
      "mutation": { "file": "rules/no-raw-timers.mjs", "find": "context.report(", "replace": "void(", "command": ["node", "--test", "rules/"] }
    }
  ]
}
```

- `command` is an argument array (run without a shell; `node` means the current Node binary) or a shell string.
- `expectOutputContains` is required and non-empty: list at least the rule id and a fragment of the fix text. A non-zero exit alone could be a crash.
- `mutation` is optional but expected for custom rules: `find` must occur exactly once in `file`; the file is restored byte for byte even if the run is interrupted.
- Fixture paths must be relative and inside the root, and must not already exist. The script refuses to overwrite a real file.

Per entry, in order:

| Step | Pass condition | Failure reads as |
|---|---|---|
| control | `command` exits 0 on the clean tree | the check already fails: fix or freeze existing hits first, otherwise a failure on the bad fixture proves nothing |
| bad | exit is non-zero AND every expected string appears | "matches nothing" (exit 0), or "output lacks X" (the failure may come from another rule, or the message does not say what to write instead) |
| good | `command` exits 0 | a false positive: the rule is too broad |
| mutation | the rule's test command exits non-zero with the body broken | the invalid test case does not really test the rule |

Exit codes: 0 every proof holds, 1 a proof failed, 2 setup error (bad manifest, command not runnable, a fixture would overwrite a file). A spawn error, a signal kill or exit 126 or 127 is a setup error, never a proof.

Scratch files and any folders the script created are removed in a `finally`, including after a failed step; the test suite checks the directory listing before and after.

## Where to commit the manifest

`.trust-pyramid/rule-proofs.json`, committed. CI can run the script to keep the proofs alive: a check that silently stops matching (a renamed folder, a changed glob) fails the proof job instead of passing forever.

## What the proof does not show

- It does not prove the rule catches every variant. Adversarial syntax review and the README "NOT detected" list cover that (`rule-writing-guide.md`).
- It does not prove the check is wired into the hook and CI. `ratchet-gate`'s `prove-gate.mjs` and `trust-coverage` do.
- The mutation step needs a test command that exercises the rule; for a type probe the equivalent is widening the type and watching the type-check job fail (see `../templates/type-probe-spec.ts.md`).
