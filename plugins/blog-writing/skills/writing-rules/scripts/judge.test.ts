// The judge prompt only carries the catalog rules that hold in the text's language.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

function promptFor(lang: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'judge-'));
  const deck = join(dir, `deck-${lang}.json`);
  writeFileSync(deck, JSON.stringify({ lang, slides: [{ kind: 'point', title: 'Eu travei', body: 'Eu medi isso.' }] }));
  const out = join(dir, 'prompt.md');
  const run = spawnSync(process.execPath, ['judge.ts', deck, '--emit-prompt', out], { cwd: import.meta.dirname, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return readFileSync(out, 'utf8');
}

describe('judge prompt', () => {
  it('a Portuguese text gets the Portuguese-only rules', () => {
    assert.match(promptFor('pt'), /Rule "conversational-grammar"/);
  });

  it('an English text does not get them, and still gets the rules for every language', () => {
    const prompt = promptFor('en');
    assert.doesNotMatch(prompt, /Rule "conversational-grammar"/);
    assert.match(prompt, /Rule "first-person"/);
  });
});
