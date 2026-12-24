# TLA+ spec, runner and CI job (use only after a real ordering bug)

Start this only when an ordering, retry or multi-actor state bug has shown up (references/formal-verification.md). A
model that passes says nothing about the code until conformance exists, so this template ships the mutation step that
proves the model can fail, and a place to record how the spec is tied to the code.

## Layout

```
specs/{{SPEC_NAME}}/
  {{SPEC_NAME}}.tla          the model
  {{SPEC_NAME}}.cfg          constants, INVARIANT lines, SPECIFICATION Spec
  {{SPEC_NAME}}.mutant.tla   the same model with ONE injected, known bug (the spec mutation)
  CONFORMANCE.md             how this spec is tied to the code (trace validation, or the checks that mirror its invariants)
  run.mjs                    runner (below)
```

## Minimal spec: a duplicate-delivery handler that must apply each event once

```tla
---- MODULE {{SPEC_NAME}} ----
EXTENDS Naturals, FiniteSets
CONSTANTS Events, MaxDeliveries
VARIABLES delivered, applied, seen

Init == delivered = [e \in Events |-> 0] /\ applied = [e \in Events |-> 0] /\ seen = {}

Deliver(e) ==
  /\ delivered[e] < MaxDeliveries
  /\ delivered' = [delivered EXCEPT ![e] = @ + 1]
  /\ IF e \in seen
       THEN UNCHANGED <<applied, seen>>
       ELSE /\ applied' = [applied EXCEPT ![e] = @ + 1]
            /\ seen' = seen \cup {e}

Next == \E e \in Events : Deliver(e)
Spec == Init /\ [][Next]_<<delivered, applied, seen>>

AppliedAtMostOnce == \A e \in Events : applied[e] <= 1
====
```

`{{SPEC_NAME}}.cfg`:

```
SPECIFICATION Spec
CONSTANTS Events = {e1, e2}  MaxDeliveries = 3
INVARIANT AppliedAtMostOnce
```

The mutant is the same file where the `seen` check is removed (every delivery applies); TLC must report a violation of
`AppliedAtMostOnce` on it.

## Runner (`specs/{{SPEC_NAME}}/run.mjs`)

```js
#!/usr/bin/env node
// Runs TLC on the spec (must pass) and on the mutant (must FAIL). Exit 0 only when both behave.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const jar = process.env.TLA2TOOLS_JAR;
if (!jar) { console.error('set TLA2TOOLS_JAR to the path of tla2tools.jar'); process.exit(2); }
const tlc = (module) => spawnSync('java', ['-cp', jar, 'tlc2.TLC', '-config', path.join(dir, '{{SPEC_NAME}}.cfg'), '-workers', 'auto', path.join(dir, module)], { encoding: 'utf8' });

const good = tlc('{{SPEC_NAME}}.tla');
if (good.status !== 0) { console.error(good.stdout + good.stderr); console.error('FAIL the model violates its invariant'); process.exit(1); }
const mutant = tlc('{{SPEC_NAME}}.mutant.tla');
if (mutant.status === 0) { console.error('FAIL TLC did not find the injected bug: the model cannot fail, so a pass proves nothing'); process.exit(1); }
console.log('OK model passes, injected bug is found');
```

Check the TLC command-line flags against the installed `tla2tools.jar` before relying on them.

## CI job

```yaml
specs:
  runs-on: {{RUNNER_LABEL}}
  steps:
    - uses: actions/checkout@v4
    - uses: actions/setup-java@v4
      with: { distribution: temurin, java-version: '21' }
    - name: Fetch TLC (pin a version and a checksum)
      run: |
        curl -fsSL -o tla2tools.jar {{TLA_TOOLS_URL}}
        echo "{{TLA_TOOLS_SHA256}}  tla2tools.jar" | sha256sum -c -
    - run: node specs/{{SPEC_NAME}}/run.mjs
      env: { TLA2TOOLS_JAR: tla2tools.jar }
```

## `CONFORMANCE.md` (required)

State, in the file, which of these ties the model to the code, and keep it true:

1. Trace validation: the code logs its transitions in the model's vocabulary and a script replays a recorded trace
   against the spec (best).
2. Mirrored checks: each model invariant has a named test in the code (a property or stateful test) that asserts the
   same sentence, and the test name appears next to the invariant in the spec.
3. Neither exists: the spec is a design note, not verification. Say so at the top of the spec.
