// Operators and refactor transforms on the fixture service, type-checked under a strict tsconfig
// (noUnusedLocals, noUnusedParameters, noImplicitReturns). Needs typescript (TS_MODULE or the backend's copy).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { OPERATORS, applyEdits, createPicker, generateMutants, selectMutants } from '../lib/mutants.mjs';
import { TRANSFORMS, generateRefactors } from '../lib/refactors.mjs';
import { functionLines, functionTargets } from '../lib/targets.mjs';
import { FileChecker } from '../lib/typecheck.mjs';
import { project, tmpDir, tsModule } from './helpers.mjs';

const skip = !tsModule && 'typescript not available (set TS_MODULE)';
const ts = tsModule ? createRequire(join(tsModule, 'package.json'))(tsModule) : null;

function fixtureChecker() {
  const dir = project(null, 'ops');
  const fc = new FileChecker(ts, dir, join(dir, 'billing.ts'));
  const { sf, checker: tc } = fc.originalProgram();
  return { dir, fc, sf, tc };
}

function checkerFor(code, name = 'x.ts', tsconfig = null) {
  const dir = tmpDir('virt');
  writeFileSync(join(dir, name), code);
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify(tsconfig ?? { compilerOptions: { strict: true, noUnusedLocals: true, noUnusedParameters: true, noImplicitReturns: true, types: [] } }));
  const fc = new FileChecker(ts, dir, join(dir, name));
  const { sf, checker: tc } = fc.originalProgram();
  return { fc, sf, tc };
}

const validForm = (checker, original, m) => [m.edits, ...m.alternatives].findIndex((edits) => checker.newDiagnostics(applyEdits(original, edits)).length === 0);

test('every operator produces at least one compiling mutant on the fixture', { skip }, () => {
  const { fc: checker, sf, tc: typeChecker } = fixtureChecker();
  const original = checker.original;
  for (const op of OPERATORS) {
    const mutants = generateMutants(ts, typeChecker, sf, { ops: [op] });
    assert.ok(mutants.length > 0, `${op}: no candidate in the fixture`);
    const valid = mutants.filter((m) => validForm(checker, original, m) !== -1);
    assert.ok(valid.length > 0, `${op}: no candidate compiles`);
  }
});

test('the only mutants that do not compile are narrowing guards (the compiler already protects that line)', { skip }, () => {
  const { fc: checker, sf, tc: typeChecker } = fixtureChecker();
  const invalid = generateMutants(ts, typeChecker, sf).filter((m) => validForm(checker, checker.original, m) === -1);
  assert.ok(invalid.length > 0);
  for (const m of invalid) {
    const line = checker.original.split('\n')[m.line - 1];
    assert.match(line, /invoice === undefined/, `${m.op} at ${m.line} is invalid: ${checker.newDiagnostics(applyEdits(checker.original, m.edits)).join(' | ')}`);
  }
});

test('EMPTY_BODY keeps locals referenced and returns the typed default; async functions return the awaited default', { skip }, () => {
  const code = [
    'export function f(a: number): number {', '  const b = a + 1;', '  return b;', '}',
    'export async function g(): Promise<string[]> {', '  return ["x"];', '}',
    'export function h(): void {', '  console.log(1);', '}',
    'export const k = (n: number): boolean => n > 1;',
  ].join('\n');
  const { fc: checker, sf, tc: typeChecker } = checkerFor(code);
  const extremes = generateMutants(ts, typeChecker, sf, { ops: ['EMPTY_BODY'] });
  const byFn = Object.fromEntries(extremes.map((m) => [m.fn, applyEdits(code, m.edits)]));
  assert.match(byFn.f, /if \(Date\.now\(\) >= 0\) \{ return 0; \}/);
  assert.match(byFn.f, /const b = a \+ 1;/);
  assert.match(byFn.g, /return \[\];/);
  assert.match(byFn.h, /return; \}/);
  assert.match(byFn.k, /Date\.now\(\) >= 0 \? \(?false/);
  for (const m of extremes) assert.equal(validForm(checker, code, m), 0, `${m.fn} does not compile`);
});

test('DROP_PROP falls back to a void reference when removing the key leaves a local unused', { skip }, () => {
  const code = [
    'export function q(find: (o: object) => void, user: { org: string }): void {',
    '  const organizationId = user.org;',
    '  find({ where: { organizationId } });',
    '}',
  ].join('\n');
  const { fc: checker, sf, tc: typeChecker } = checkerFor(code);
  const [drop] = generateMutants(ts, typeChecker, sf, { ops: ['DROP_PROP'] });
  assert.equal(validForm(checker, code, drop), 1, 'the plain removal breaks noUnusedLocals; the void form compiles');
});

test('module-level code, imports and types are not mutated; logging is arid, audit is not', { skip }, () => {
  const code = [
    'import { readFileSync } from "node:fs";', 'export const LIMIT = 1 < 2;', 'export type T = { a: number };',
    'export function f(audit: { log(m: string): void }, logger: { log(m: string): void }): void {',
    '  logger.log("x");', '  audit.log("y");', '  void readFileSync;', '}',
  ].join('\n');
  const { fc: checker, sf, tc: typeChecker } = checkerFor(code);
  const ops = generateMutants(ts, typeChecker, sf).map((m) => `${m.op}@${m.line}`);
  assert.ok(!ops.some((o) => /@[1-3]$/.test(o)), `module-level mutants: ${ops.join(' ')}`);
  assert.ok(!ops.includes('REMOVE_CALL@5'), 'logger.log is arid');
  assert.ok(ops.includes('REMOVE_CALL@6'), 'audit.log is a published side effect');
});

test('line scope: a function extreme mutant only when one of its body statements is in scope', { skip }, () => {
  const code = 'export function f(a: number): number {\n  return a + 1;\n}\nexport function g(): number {\n  return 2;\n}\n';
  const { fc: checker, sf, tc: typeChecker } = checkerFor(code);
  const fns = generateMutants(ts, typeChecker, sf, { lineSet: new Set([2]) }).filter((m) => m.op === 'EMPTY_BODY').map((m) => m.fn);
  assert.deepEqual(fns, ['f']);
  assert.deepEqual(generateMutants(ts, typeChecker, sf, { lineSet: new Set([3]) }), [], 'a closing brace alone selects nothing');
});

test('JavaScript targets: no TypeScript syntax in the mutants', { skip }, () => {
  const code = 'export function f(a) {\n  if (a > 1) return a * 2;\n  return null;\n}\n';
  const { fc: checker, sf, tc: typeChecker } = checkerFor(code, 'x.mjs');
  const mutants = generateMutants(ts, typeChecker, sf, { isTs: false });
  assert.ok(mutants.length >= 4);
  for (const m of mutants) {
    const out = applyEdits(code, m.edits);
    assert.doesNotMatch(out, / as any/);
    assert.equal(checker.newDiagnostics(out).length, 0, `${m.op} breaks the syntax`);
  }
});

test('selectMutants: extreme mutants first, then rounds over statements (best first, at most 2 per statement), capped', () => {
  const ms = [
    { op: 'NEGATE', line: 2, stmt: 20, priority: 6 }, { op: 'BOUNDARY', line: 2, stmt: 20, priority: 8 }, { op: 'EQUALITY', line: 2, stmt: 20, priority: 7 },
    { op: 'EMPTY_BODY', line: 1, priority: 100 }, { op: 'DROP_PROP', line: 3, stmt: 30, priority: 9 }, { op: 'DROP_PROP', line: 4, stmt: 30, priority: 9.02 },
  ];
  const at = (list) => list.map((m) => `${m.op}@${m.line}`);
  // Round 1: the best mutant of every statement; round 2: the second best; NEGATE (third on its statement) never.
  assert.deepEqual(at(selectMutants(ms)), ['EMPTY_BODY@1', 'BOUNDARY@2', 'DROP_PROP@4', 'EQUALITY@2', 'DROP_PROP@3']);
  assert.deepEqual(at(selectMutants(ms, { max: 3 })), ['EMPTY_BODY@1', 'BOUNDARY@2', 'DROP_PROP@4']);
  assert.deepEqual(selectMutants(ms, { max: 0 }), []);
  // A multi-line statement no longer takes one slot per line: one object literal over 5 lines, then 3 other statements.
  const big = [1, 2, 3, 4, 5].map((l) => ({ op: 'DROP_PROP', line: 10 + l, stmt: 100, priority: 9 }));
  const others = [{ op: 'BOUNDARY', line: 20, stmt: 200, priority: 8 }, { op: 'REMOVE_CALL', line: 21, stmt: 210, priority: 5 }, { op: 'RETURN_DEFAULT', line: 22, stmt: 220, priority: 4 }];
  assert.deepEqual(at(selectMutants([...big, ...others], { max: 4 })).sort(), ['BOUNDARY@20', 'DROP_PROP@11', 'REMOVE_CALL@21', 'RETURN_DEFAULT@22'].sort());
  // With fewer slots than statements, the picks spread over the statements instead of taking the first ones.
  const many = Array.from({ length: 10 }, (_, i) => ({ op: 'BOUNDARY', line: i + 1, stmt: i, priority: 8 }));
  assert.deepEqual(at(selectMutants(many, { max: 3 })), ['BOUNDARY@1', 'BOUNDARY@6', 'BOUNDARY@10'], 'first, middle and last');
});

test('createPicker: an INVALID mutant does not consume the budget; its statement draws a replacement first', () => {
  const ms = [
    { op: 'EMPTY_BODY', line: 1, priority: 100 },
    { op: 'EQUALITY', line: 2, stmt: 20, priority: 7 }, { op: 'NEGATE', line: 2, stmt: 20, priority: 6 }, { op: 'RETURN_DEFAULT', line: 2, stmt: 20, priority: 4 },
    { op: 'BOUNDARY', line: 3, stmt: 30, priority: 8 },
    { op: 'REMOVE_CALL', line: 4, stmt: 40, priority: 5 },
  ];
  const invalid = new Set(['EQUALITY', 'NEGATE']);
  const picker = createPicker(ms, { max: 3 });
  const ran = [];
  const seen = [];
  for (let m = picker.next(); m; m = picker.next()) {
    seen.push(m.op);
    if (invalid.has(m.op)) picker.invalid(m);
    else {
      picker.ran(m);
      ran.push(`${m.op}@${m.line}`);
    }
  }
  // Budget 3 = EMPTY_BODY plus 2 of the 3 statements, spread: statements 20 and 40 (first and last).
  assert.deepEqual(ran, ['EMPTY_BODY@1', 'RETURN_DEFAULT@2', 'REMOVE_CALL@4'], 'three runs: the two INVALID picks were free and statement 20 got its replacement');
  assert.deepEqual(seen, ['EMPTY_BODY', 'EQUALITY', 'NEGATE', 'RETURN_DEFAULT', 'REMOVE_CALL']);
  const all = createPicker(ms, { max: 100 });
  const order = [];
  for (let m = all.next(); m; m = all.next()) {
    order.push(m.op);
    all.ran(m);
  }
  assert.equal(order.length, 5, 'without INVALID: EMPTY_BODY, then at most 2 per statement');
});

test('functionLines: methods, Class.method and arrow functions bound to a name', { skip }, () => {
  const { sf } = fixtureChecker();
  const lines = functionLines(ts, sf, 'BillingService.lateFee');
  assert.ok(lines.has(36) && !lines.has(41));
  assert.equal(functionLines(ts, sf, 'Other.lateFee'), null);
  const { sf: sf2 } = checkerFor('export const fee = (a: number): number => {\n  return a;\n};\n');
  assert.deepEqual([...functionLines(ts, sf2, 'fee')], [1, 2, 3]);
});

test('functionTargets: a local arrow inside a method resolves by its own name, never to the enclosing method; Class.x means a class member', { skip }, () => {
  const code = [
    'export class Mailer {',                                    // 1
    '  render(name: string): string {',                         // 2
    '    const escapeHtml = (value: string): string =>',        // 3
    "      value.replace(/&/g, '&amp;');",                       // 4
    '    function shout(v: string): string {',                  // 5
    '      return v.toUpperCase();',                            // 6
    '    }',                                                     // 7
    '    const safe = escapeHtml(name);',                       // 8
    '    return safe.length > 3 ? shout(safe) : safe;',         // 9
    '  }',                                                       // 10
    '  escapeAll(xs: string[]): string[] {',                    // 11
    '    return xs.map((x) => x.trim());',                      // 12
    '  }',                                                       // 13
    '}',                                                         // 14
  ].join('\n');
  const { fc: checker, sf, tc: typeChecker } = checkerFor(code);
  const local = functionTargets(ts, sf, 'escapeHtml');
  assert.deepEqual([...local.lines], [3, 4]);
  const mutants = generateMutants(ts, typeChecker, sf, { lineSet: local.lines, within: local.ranges });
  assert.deepEqual(mutants.filter((m) => m.op === 'EMPTY_BODY').map((m) => m.fn), ['escapeHtml'], 'not the enclosing render');
  assert.ok(mutants.every((m) => m.line >= 3 && m.line <= 4));
  assert.deepEqual([...functionTargets(ts, sf, 'shout').lines], [5, 6, 7], 'a nested function declaration by its own name');
  assert.equal(functionTargets(ts, sf, 'Mailer.escapeHtml'), null, 'a local function is not a class member');
  assert.deepEqual([...functionTargets(ts, sf, 'Mailer.escapeAll').lines], [11, 12, 13]);
  const member = functionTargets(ts, sf, 'Mailer.render');
  const memberMutants = generateMutants(ts, typeChecker, sf, { lineSet: member.lines, within: member.ranges });
  assert.ok(memberMutants.some((m) => m.op === 'EMPTY_BODY' && m.fn === 'render'));
  assert.ok(memberMutants.some((m) => m.op === 'EMPTY_BODY' && m.fn === 'escapeHtml'), 'functions nested in the target stay in scope');
  void checker;
});

test('EMPTY_BODY on a literal or literal-union return type returns a value of that type, never an "as any" escape', { skip }, () => {
  const code = [
    "type Currency = 'USD';",
    "type Status = 'open' | 'paid';",
    'enum Kind { A = 1, B = 2 }',
    'export function parseCurrency(raw: string | undefined): Currency {',
    "  if (raw == null) return 'USD';",
    "  return raw as Currency;",
    '}',
    'export function status(paid: boolean): Status {',
    "  return paid ? 'paid' : 'open';",
    '}',
    'export function kind(b: boolean): Kind {',
    '  return b ? Kind.B : Kind.A;',
    '}',
    'export function maybe(s: string): string | undefined {',
    '  return s.length ? s : undefined;',
    '}',
    'export async function later(): Promise<Status> {',
    "  return 'open';",
    '}',
    "export const arrow = (n: number): Status => (n > 1 ? 'paid' : 'open');",
  ].join('\n');
  const { fc: checker, sf, tc: typeChecker } = checkerFor(code);
  const byFn = Object.fromEntries(generateMutants(ts, typeChecker, sf, { ops: ['EMPTY_BODY'] }).map((m) => [m.fn, m]));
  const valid = (m) => {
    const k = validForm(checker, code, m);
    assert.notEqual(k, -1, `${m.fn}: no form type-checks`);
    return applyEdits(code, [m.edits, ...m.alternatives][k]);
  };
  assert.match(valid(byFn.parseCurrency), /return "USD"; \}/);
  assert.match(valid(byFn.status), /return "(open|paid)"; \}/);
  assert.match(valid(byFn.kind), /return Kind\.(A|B); \}/);
  assert.match(valid(byFn.maybe), /return undefined; \}/);
  assert.match(valid(byFn.later), /return "(open|paid)"; \}/);
  assert.match(valid(byFn.arrow), /Date\.now\(\) >= 0 \? "(open|paid)"/);
  for (const m of Object.values(byFn)) for (const form of [m.edits, ...m.alternatives]) assert.doesNotMatch(applyEdits(code, form), / as any/, m.fn);
});

test('CHAIN_DROP falls back to a void reference when dropping the link leaves a local unused (TS6133)', { skip }, () => {
  const code = [
    'interface QB { where(c: string, p?: object): QB; andWhere(c: string, p?: object): QB; getMany(): Promise<string[]>; }',
    'export function q(qb: QB, user: { org: string }): Promise<string[]> {',
    '  const org = user.org;',
    "  return qb.where('a = 1').andWhere('o.org = :org', { org }).getMany();",
    '}',
  ].join('\n');
  const { fc: checker, sf, tc: typeChecker } = checkerFor(code);
  const drop = generateMutants(ts, typeChecker, sf, { ops: ['CHAIN_DROP'] }).find((m) => /andWhere/.test(m.description));
  assert.ok(drop);
  assert.match(checker.newDiagnostics(applyEdits(code, drop.edits)).join(' '), /TS6133/, 'the plain drop leaves org unused');
  const k = validForm(checker, code, drop);
  assert.equal(k, 1, 'the void form type-checks');
  assert.match(applyEdits(code, drop.alternatives[0]), /\(void \['o\.org = :org', \{ org \}\], qb\.where\('a = 1'\)\)\.getMany\(\)/);
  // A multi-line chain: the mutant sits on the line of the dropped link, so --lines <that line> selects it.
  const multi = code.replace("qb.where('a = 1').andWhere(", "qb\n    .where('a = 1')\n    .andWhere(");
  const m2 = checkerFor(multi);
  const link = generateMutants(ts, m2.tc, m2.sf, { ops: ['CHAIN_DROP'] }).find((m) => /andWhere/.test(m.description));
  assert.equal(link.line, 6);
  assert.equal(generateMutants(ts, m2.tc, m2.sf, { ops: ['CHAIN_DROP'], lineSet: new Set([6]) }).length, 1);
});

test('PASSTHROUGH: a mapping built from a parameter is replaced by the parameter itself, only when that type-checks', { skip }, () => {
  const code = [
    'interface Row { id: string; name: string; extra: number }',
    'interface Dto { id: string; name: string }',
    'export function toDto(row: Row): Dto {',
    '  return { id: row.id, name: row.name.trim() };',
    '}',
    'export function normalize(name: string): string {',
    '  return name.trim().toLowerCase();',
    '}',
    'export const twice = (xs: number[]): number[] => xs.map((x) => x * 2);',
    'export function count(xs: string[]): number {',
    '  return Math.max(xs.length, 0);',
    '}',
  ].join('\n');
  const { fc: checker, sf, tc: typeChecker } = checkerFor(code);
  const pass = generateMutants(ts, typeChecker, sf, { ops: ['PASSTHROUGH'] });
  const where = (fn) => pass.filter((m) => m.fn === fn);
  assert.equal(where('toDto').length, 1);
  assert.equal(where('normalize').length, 1);
  assert.equal(where('twice').length, 1, 'expression-bodied arrow');
  assert.equal(where('count').length, 0, 'string[] is not a number: no pass-through candidate');
  for (const m of pass) {
    assert.equal(validForm(checker, code, m), 0, `${m.fn}: ${checker.newDiagnostics(applyEdits(code, m.edits)).join(' | ')}`);
    assert.doesNotMatch(applyEdits(code, m.edits), / as any/);
  }
  assert.match(applyEdits(code, where('toDto')[0].edits), /return \(Date\.now\(\) >= 0 \? row : \(\{ id: row\.id, name: row\.name\.trim\(\) \}\)\);/);
  assert.match(applyEdits(code, where('twice')[0].edits), /=> \(Date\.now\(\) >= 0 \? xs : \(xs\.map/);
  assert.ok(OPERATORS.includes('PASSTHROUGH'), 'in the default operator set');
});

test('every refactor transform produces compiling candidates on the fixture', { skip }, () => {
  const { fc: checker, sf, tc: typeChecker } = fixtureChecker();
  const all = generateRefactors(ts, typeChecker, sf);
  for (const t of TRANSFORMS) {
    const mine = all.filter((r) => r.transform === t);
    assert.ok(mine.length > 0, `${t}: no candidate`);
    for (const r of mine) assert.deepEqual(checker.newDiagnostics(applyEdits(checker.original, r.edits)), [], `${r.id} ${r.description}`);
  }
});

test('RENAME_LOCAL expands shorthand properties and destructuring; RENAME_PRIVATE follows this.x and bracket access', { skip }, () => {
  const code = [
    'export class S {',
    '  private count = 0;',
    '  run(find: (o: object) => void, input: { org: string }): number {',
    '    const { org } = input;',
    '    find({ where: { org } });',
    "    return this.count + this['count'];",
    '  }',
    '}',
  ].join('\n');
  const { fc: checker, sf, tc: typeChecker } = checkerFor(code);
  const all = generateRefactors(ts, typeChecker, sf, { transforms: ['RENAME_LOCAL', 'RENAME_PRIVATE'] });
  const org = all.find((r) => r.description.startsWith('local "org"'));
  const renamed = applyEdits(code, org.edits);
  assert.match(renamed, /const \{ org: orgBp \} = input;/);
  assert.match(renamed, /where: \{ org: orgBp \}/);
  const count = all.find((r) => r.description.startsWith('private member "count"'));
  const out = applyEdits(code, count.edits);
  assert.match(out, /private countBp = 0;/);
  assert.match(out, /this\.countBp \+ this\['countBp'\]/);
  for (const r of all) assert.deepEqual(checker.newDiagnostics(applyEdits(code, r.edits)), [], r.description);
});

test('REORDER_KEYS skips order-bearing keys, spreads and calls', { skip }, () => {
  const code = [
    'export function f(find: (o: object) => void, a: number, now: () => number): object {',
    "  find({ order: { createdAt: 'DESC', id: 'ASC' } });",
    '  find({ x: now(), y: a });',
    '  find({ ...{ a }, b: a });',
    '  return { a, b: a + 1 };',
    '}',
  ].join('\n');
  const { fc: checker, sf, tc: typeChecker } = checkerFor(code);
  const lines = generateRefactors(ts, typeChecker, sf, { transforms: ['REORDER_KEYS'] }).map((r) => r.line);
  assert.deepEqual(lines, [5]);
});

test('RETURN_DEFAULT is not generated when the return already is the default (syntactically equivalent)', { skip }, () => {
  const code = "export function f(a: number): number {\n  if (a > 1) return 0;\n  return a;\n}\nexport function g(): string {\n  return '';\n}\n";
  const { sf, tc: typeChecker } = checkerFor(code);
  const lines = generateMutants(ts, typeChecker, sf, { ops: ['RETURN_DEFAULT'] }).map((m) => m.line);
  assert.deepEqual(lines, [3]);
});
