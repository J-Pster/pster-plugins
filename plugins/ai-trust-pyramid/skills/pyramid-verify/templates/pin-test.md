# Pin test: a prose rule about FILES becomes a content or hash pin

Some rules cannot be unit tested because they are about files, not behavior: "only this module may import that
library", "this vendored patch must not change without re-validating on a device", "this generated file is never
edited". A pin test turns the rule into a check that fails until a human re-validates.

## Shape

```ts
// {{TEST_FILE_PATH}}
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '{{RELATIVE_ROOT}}');
const normalize = (text: string) => text.replace(/\r\n/g, '\n');

describe('{{RULE_NAME}} (pin tests)', () => {
  it('pins the sha256 of {{PINNED_FILE}}', () => {
    const bytes = normalize(readFileSync(path.join(ROOT, '{{PINNED_FILE}}'), 'utf8'));
    const actual = createHash('sha256').update(bytes).digest('hex');
    // Changing this file requires re-validation: {{REVALIDATION_STEPS}}. Update the hash IN THE SAME CHANGE,
    // after a person has done that. The hash is a review trigger, not an authorization.
    expect(actual).toBe('{{EXPECTED_SHA256}}');
  });

  it('allows only {{ALLOWED_MODULE}} to import {{RESTRICTED_LIBRARY}}', () => {
    const offenders = listSourceFiles(path.join(ROOT, '{{SOURCE_DIR}}'))
      .filter((file) => !file.endsWith('{{ALLOWED_MODULE}}'))
      .filter((file) => /from ['"]{{RESTRICTED_LIBRARY}}['"]/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listSourceFiles(path.join(dir, entry.name)) : /\.(ts|tsx|js)$/.test(entry.name) ? [path.join(dir, entry.name)] : [],
  );
}
```

## Rules for a good pin

1. LF-normalize before hashing so a CRLF checkout does not change the hash.
2. The failure message says what to do: which re-validation is required and where the hash lives.
3. Pair the pin with a mutation proof: change one byte of a copy in a temp dir and assert the pin fails.
4. A pin is a review trigger, never an authorization: the agent can edit the hash, so a separate reviewer and a
   CODEOWNERS entry on the test file are what make it hold.
5. Prefer a lint or dependency rule ("only these modules may import X") when the tooling can express it; use a pin only
   for what a rule cannot see (content of a patch, a binary, a generated file).
