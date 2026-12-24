import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const dir = join(dirname(fileURLToPath(import.meta.url)), '__snapshots__');

export function toMatchSnapshot(name: string, value: unknown): void {
  const file = join(dir, name.replace(/[^a-z0-9]+/gi, '_') + '.json');
  const text = JSON.stringify(value, null, 2);
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text);
    return;
  }
  assert.equal(text, readFileSync(file, 'utf8'));
}
