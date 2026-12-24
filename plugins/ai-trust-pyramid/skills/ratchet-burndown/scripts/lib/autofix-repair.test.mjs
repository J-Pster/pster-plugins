import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collapsedNeverAssertion, dropUnusedNamedImports, repair, restoreVoidStatements } from './autofix-repair.mjs';

test('restoreVoidStatements puts back a "void x;" the fixer rewrote to "x;"', () => {
  const before = 'function f(a) {\n  void a;\n  return 1;\n}\n';
  const after = 'function f(a) {\n  a;\n  return 1;\n}\n';
  const result = restoreVoidStatements(before, after);
  assert.equal(result.after, before);
  assert.equal(result.restored, 1);
});

test('restoreVoidStatements leaves an untouched void alone and does not invent one', () => {
  const same = 'void a;\nvoid b;\n';
  assert.deepEqual(restoreVoidStatements(same, same), { after: same, restored: 0 });
  const unrelated = restoreVoidStatements('void a;\n', 'b;\n');
  assert.equal(unrelated.restored, 0);
  assert.equal(unrelated.after, 'b;\n');
});

test('restoreVoidStatements keeps CRLF line endings', () => {
  const result = restoreVoidStatements('  void a;\r\n', '  a;\r\n');
  assert.equal(result.after, '  void a;\r\n');
});

test('collapsedNeverAssertion detects a lost "as never as T"', () => {
  assert.equal(collapsedNeverAssertion('const y = x as never as T;', 'const y = x as never;'), true);
  assert.equal(collapsedNeverAssertion('const y = x as never as T;', 'const y = x as never as T;'), false);
  assert.equal(collapsedNeverAssertion('const y = x as T;', 'const y = x;'), false);
});

test('dropUnusedNamedImports removes only names the fix orphaned', () => {
  const before = "import { a, b } from 'mod';\nconst v = a as A;\nuse(b);\n";
  const after = "import { a, b } from 'mod';\nconst v = a;\nuse(b);\n";
  const result = dropUnusedNamedImports(before, after);
  assert.deepEqual(result.dropped, []);
  const before2 = "import { A, b } from 'mod';\nconst v = x as A;\nuse(b);\n";
  const after2 = "import { A, b } from 'mod';\nconst v = x;\nuse(b);\n";
  const second = dropUnusedNamedImports(before2, after2);
  assert.deepEqual(second.dropped, ['A']);
  assert.equal(second.after, "import { b } from 'mod';\nconst v = x;\nuse(b);\n");
});

test('a value import with every name gone keeps its side effects', () => {
  const before = "import { A } from './side';\nconst v = x as A;\n";
  const after = "import { A } from './side';\nconst v = x;\n";
  assert.equal(dropUnusedNamedImports(before, after).after, "import './side';\nconst v = x;\n");
});

test('an import type with nothing left is removed, a default import is kept', () => {
  const typeBefore = "import type { A } from './t';\nconst v = x as A;\n";
  const typeAfter = "import type { A } from './t';\nconst v = x;\n";
  assert.equal(dropUnusedNamedImports(typeBefore, typeAfter).after, 'const v = x;\n');
  const mixedBefore = "import Def, { A } from './m';\nconst v = x as A;\nDef();\n";
  const mixedAfter = "import Def, { A } from './m';\nconst v = x;\nDef();\n";
  assert.equal(dropUnusedNamedImports(mixedBefore, mixedAfter).after, "import Def from './m';\nconst v = x;\nDef();\n");
});

test('pre-existing unused imports are left alone', () => {
  const text = "import { Unused } from 'm';\nconst v = 1;\n";
  assert.equal(dropUnusedNamedImports(text, text).after, text);
});

test('aliased and inline type specifiers are tracked by their local name', () => {
  const before = "import { type A as Local, b } from 'm';\nconst v = x as Local;\nuse(b);\n";
  const after = "import { type A as Local, b } from 'm';\nconst v = x;\nuse(b);\n";
  const result = dropUnusedNamedImports(before, after);
  assert.deepEqual(result.dropped, ['Local']);
  assert.match(result.after, /import \{ b \} from 'm';/);
});

test('repair refuses a file whose never-assertion collapsed (returns the original)', () => {
  const before = 'const y = x as never as T;\n';
  const result = repair({ file: 'src/a.ts', before, after: 'const y = x as never;\n', rules: [] });
  assert.equal(result.after, before);
  assert.match(result.notes[0], /refused/);
});

test('repair composes the passes and reports notes', () => {
  const before = "import { A } from './t';\nfunction f(a) {\n  void a;\n  return x as A;\n}\n";
  const after = "import { A } from './t';\nfunction f(a) {\n  a;\n  return x;\n}\n";
  const result = repair({ file: 'src/a.ts', before, after, rules: ['r'] });
  assert.equal(result.after, "import './t';\nfunction f(a) {\n  void a;\n  return x;\n}\n");
  assert.equal(result.notes.length, 2);
});

test('repair leaves other file types and unchanged files alone, and never throws on odd input', () => {
  assert.equal(repair({ file: 'a.py', before: 'a', after: 'b', rules: [] }).after, 'b');
  assert.deepEqual(repair({ file: 'a.ts', before: 'a', after: 'a', rules: [] }), { after: 'a', notes: [] });
  assert.doesNotThrow(() => repair({ file: 'a.ts', before: undefined, after: undefined, rules: [] }));
});
