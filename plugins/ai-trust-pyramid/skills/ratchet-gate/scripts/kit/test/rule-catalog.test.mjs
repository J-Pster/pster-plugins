import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { KIT_CATALOG_DIR, loadKitCatalog, loadRepoCatalog, parseEntry, resolveCatalog, ticketIn } from '../lib/rule-catalog.mjs';
import { KitError } from '../lib/cli.mjs';
import { PSEUDO_RULES } from '../lib/adapter.mjs';
import { NOT_IN_ALLOWED } from '../adapters/depcruise.mjs';
import { extractJsoncRuleComments } from '../lib/rule-comments.mjs';

const EM_DASH = String.fromCharCode(0x2014);
const entry = (overrides = {}) => ({ id: 'x/rule', summary: 'Flags x.', reason: 'Because x.', level: 'L2', ...overrides });
const failsWith = (fn, pattern) => assert.throws(fn, (error) => error instanceof KitError && error.code === 2 && pattern.test(error.message));

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-catalog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const writeCatalog = (dir, name, rules, extra = {}) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, name), JSON.stringify({ version: 1, rules, ...extra }));
};

test('the kit catalog covers every pseudo-rule, the allowed-list rule and every rule id a shipped template defines', () => {
  const kit = loadKitCatalog();
  const templates = path.resolve(KIT_CATALOG_DIR, '..', '..', '..', 'templates');
  const templateIds = readdirSync(templates)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => JSON.parse(readFileSync(path.join(templates, name), 'utf8')).rules ?? [])
    .map((rule) => rule.id);
  assert.ok(templateIds.length >= 2, 'the pattern template defines rules');
  for (const id of [...PSEUDO_RULES, NOT_IN_ALLOWED, ...templateIds]) assert.ok(kit.has(id), `no catalog entry for ${id}`);
});

test('every kit catalog entry is valid, levels are L1 or L2 and no text uses an em dash', () => {
  for (const item of loadKitCatalog().values()) {
    assert.match(item.level, /^L[12]$/);
    assert.ok(!`${item.summary}${item.reason}`.includes(EM_DASH));
  }
});

test('parseEntry rejects a missing field, a long text, a bad level, a bad ticket, a bad docs URL and an unknown key', () => {
  assert.deepEqual(parseEntry(entry({ ticket: 'ABC-12', docs: 'https://example.test/r' }), 'f'), entry({ ticket: 'ABC-12', docs: 'https://example.test/r' }));
  failsWith(() => parseEntry(entry({ summary: undefined }), 'f'), /"summary" is required/);
  failsWith(() => parseEntry(entry({ summary: 'a'.repeat(201) }), 'f'), /limit is 200/);
  failsWith(() => parseEntry(entry({ reason: 'a'.repeat(301) }), 'f'), /limit is 300/);
  failsWith(() => parseEntry(entry({ level: 'L3' }), 'f'), /"level" must be one of L1, L2/);
  failsWith(() => parseEntry(entry({ ticket: 'abc-1' }), 'f'), /ABC-123/);
  failsWith(() => parseEntry(entry({ docs: 'http://example.test' }), 'f'), /https URL/);
  failsWith(() => parseEntry(entry({ severity: 'high' }), 'f'), /unknown key\(s\) "severity"/);
});

test('loadKitCatalog rejects duplicate ids across files, an em dash, bad JSON, a wrong version and an empty directory', (t) => {
  const dir = tempDir(t);
  failsWith(() => loadKitCatalog(path.join(dir, 'missing')), /directory is missing/);
  mkdirSync(path.join(dir, 'empty'));
  failsWith(() => loadKitCatalog(path.join(dir, 'empty')), /holds no catalog files/);
  const a = path.join(dir, 'a');
  writeCatalog(a, 'one.json', [entry()]);
  writeCatalog(a, 'two.json', [entry()]);
  failsWith(() => loadKitCatalog(a), /already defined in a\/one\.json/);
  const dash = path.join(dir, 'dash');
  writeCatalog(dash, 'f.json', [entry({ reason: `why ${EM_DASH} because` })]);
  failsWith(() => loadKitCatalog(dash), /em dash/);
  const bad = path.join(dir, 'bad');
  mkdirSync(bad);
  writeFileSync(path.join(bad, 'f.json'), '{ nope');
  failsWith(() => loadKitCatalog(bad), /not valid JSON/);
  const version = path.join(dir, 'version');
  writeCatalog(version, 'f.json', [entry()], { version: 2 });
  failsWith(() => loadKitCatalog(version), /"version" must be 1/);
  const extra = path.join(dir, 'extra');
  writeCatalog(extra, 'f.json', [entry()], { notes: 'x' });
  failsWith(() => loadKitCatalog(extra), /unknown key\(s\) "notes"/);
});

test('a repo catalog adds its own rules, overrides only reason and ticket of a kit rule, and a missing file is empty', (t) => {
  const dir = tempDir(t);
  const kit = new Map([['kit/rule', entry({ id: 'kit/rule' })]]);
  assert.equal(loadRepoCatalog(dir, kit).rules.size, 0);
  writeFileSync(path.join(dir, 'trust-rules.catalog.json'), JSON.stringify({ version: 1, rules: [entry({ id: 'repo/rule', level: 'L1' }), { id: 'kit/rule', reason: 'Local reason.', ticket: 'ABC-7' }] }));
  const repo = loadRepoCatalog(dir, kit);
  assert.deepEqual([...repo.rules.keys()], ['repo/rule']);
  assert.deepEqual(repo.overrides.get('kit/rule'), { reason: 'Local reason.', ticket: 'ABC-7' });
  writeFileSync(path.join(dir, 'trust-rules.catalog.json'), JSON.stringify({ version: 1, rules: [{ id: 'kit/rule', summary: 'New summary.' }] }));
  failsWith(() => loadRepoCatalog(dir, kit), /is an override and/);
  writeFileSync(path.join(dir, 'trust-rules.catalog.json'), JSON.stringify({ version: 1, rules: [{ id: 'kit/rule' }] }));
  failsWith(() => loadRepoCatalog(dir, kit), /must set "reason" or "ticket"/);
  writeFileSync(path.join(dir, 'trust-rules.catalog.json'), JSON.stringify({ version: 1, rules: [entry({ id: 'repo/rule' }), entry({ id: 'repo/rule' })] }));
  failsWith(() => loadRepoCatalog(dir, kit), /appears twice/);
});

test('precedence of reason and ticket: repo catalog over config comment over kit catalog', () => {
  const kit = new Map([['a', entry({ id: 'a', reason: 'kit a' })], ['b', entry({ id: 'b', reason: 'kit b', ticket: 'KIT-1' })], ['c', entry({ id: 'c', reason: 'kit c' })]]);
  const repo = { rules: new Map([['own', entry({ id: 'own', reason: 'own reason' })]]), overrides: new Map([['c', { reason: 'repo c', ticket: 'ABC-9' }]]) };
  const comments = new Map([['a', 'Comment a, see ABC-5.'], ['b', 'Comment b.'], ['c', 'Comment c.'], ['own', 'Comment own.']]);
  const resolved = resolveCatalog({ kit, repo, comments });
  assert.equal(resolved.get('a').reason, 'Comment a, see ABC-5.');
  assert.equal(resolved.get('a').ticket, 'ABC-5');
  assert.equal(resolved.get('b').reason, 'Comment b.');
  assert.equal(resolved.get('b').ticket, 'KIT-1', 'a comment without a ticket keeps the kit ticket');
  assert.equal(resolved.get('c').reason, 'repo c');
  assert.equal(resolved.get('c').ticket, 'ABC-9');
  assert.equal(resolved.get('own').reason, 'own reason', 'a rule the repo defines is not overridden by a comment');
  assert.equal(ticketIn('no ticket here'), undefined);
});

test('extractJsoncRuleComments takes the comment block right above a rule key, only when no blank line separates them', () => {
  const text = [
    '{',
    '  "rules": {',
    '    // Never compare role names.',
    '    // See ABC-2215.',
    '    "acme-security/no-role-name-comparison": "error",',
    '',
    '    // detached by a blank line? no: this one is directly above',
    '    "no-console": "error",',
    '    // orphan comment',
    '',
    '    "eqeqeq": "error"',
    '  }',
    '}',
  ].join('\n');
  const comments = extractJsoncRuleComments(text);
  assert.equal(comments.get('acme-security/no-role-name-comparison'), 'Never compare role names. See ABC-2215.');
  assert.equal(comments.get('no-console'), 'detached by a blank line? no: this one is directly above');
  assert.equal(comments.has('eqeqeq'), false);
});
