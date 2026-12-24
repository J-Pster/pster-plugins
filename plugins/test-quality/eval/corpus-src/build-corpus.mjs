#!/usr/bin/env node
// Materializes eval/corpus/<case-id>/ from the module sources, the hidden oracles, the bug catalog and the case
// definitions in this folder. Deterministic: same inputs, byte-identical output. Run after editing a case:
//   node eval/corpus-src/build-corpus.mjs
// The corpus folder is fully regenerated (every case directory is removed and rewritten).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUGS, PINNED } from './bugs.mjs';
import hollowA from './cases/hollow-a.mjs';
import hollowB from './cases/hollow-b.mjs';
import good from './cases/good.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const corpus = join(here, '..', 'corpus');
const HELD_OUT_GOOD = new Set(['g03', 'g06', 'g09']);

export const ALL_CASES = [...hollowA, ...hollowB, ...good];

function applyEdits(text, edits, reverse = false) {
  let out = text;
  for (const e of edits) {
    const [find, replace] = reverse ? [e.replace, e.find] : [e.find, e.replace];
    const n = out.split(find).length - 1;
    if (n !== 1) throw new Error(`edit find occurs ${n} times: ${JSON.stringify(find).slice(0, 80)}`);
    out = out.replace(find, () => replace);
  }
  return out;
}

function expectedOf(c) {
  if (c.expected) return c.expected;
  if (/^H/.test(c.category)) return 'hollow';
  return 'good';
}

export function build() {
  const ids = new Set();
  const perCategory = new Map();
  if (existsSync(corpus)) for (const d of readdirSync(corpus)) if (!d.startsWith('.')) rmSync(join(corpus, d), { recursive: true, force: true });
  mkdirSync(corpus, { recursive: true });
  for (const c of ALL_CASES) {
    if (ids.has(c.id)) throw new Error(`duplicate id ${c.id}`);
    ids.add(c.id);
    const index = perCategory.get(c.category) ?? 0;
    perCategory.set(c.category, index + 1);
    const heldOut = c.category === 'GOOD' ? HELD_OUT_GOOD.has(c.id) : index === 2;
    const dir = join(corpus, c.id);
    mkdirSync(join(dir, 'code'), { recursive: true });
    mkdirSync(join(dir, 'tests'), { recursive: true });
    mkdirSync(join(dir, 'oracle'), { recursive: true });
    mkdirSync(join(dir, 'bugs'), { recursive: true });
    writeFileSync(join(dir, 'tsconfig.json'), readFileSync(join(here, 'tsconfig.json')));
    for (const m of c.modules) {
      let src = readFileSync(join(here, 'modules', `${m}.ts`), 'utf8');
      if (c.mode === 'pinned' && BUGS[c.pinned].file === `code/${m}.ts`) src = applyEdits(src, BUGS[c.pinned].edits);
      writeFileSync(join(dir, 'code', `${m}.ts`), src);
      writeFileSync(join(dir, 'oracle', `${m}.oracle.test.ts`), readFileSync(join(here, 'oracles', `${m}.oracle.test.ts`)));
    }
    writeFileSync(join(dir, 'tests', `${c.id}.test.ts`), c.test);
    for (const [rel, text] of Object.entries(c.helpers ?? {})) writeFileSync(join(dir, rel), text);
    if (c.jest) {
      mkdirSync(join(dir, 'static'), { recursive: true });
      writeFileSync(join(dir, 'static', `${c.id}.spec.ts`), c.jest);
    }
    for (const b of c.bugs) {
      const bug = BUGS[b];
      if (!bug) throw new Error(`${c.id}: unknown bug ${b}`);
      if (!c.modules.some((m) => bug.file === `code/${m}.ts`)) throw new Error(`${c.id}: bug ${b} targets a module the case does not ship`);
      const pinnedFix = c.mode === 'pinned' && PINNED[c.pinned] === b;
      const edits = pinnedFix ? bug.edits.map((e) => ({ find: e.replace, replace: e.find })) : bug.edits;
      writeFileSync(join(dir, 'bugs', `${b}.json`), `${JSON.stringify({ id: b, file: bug.file, kind: pinnedFix ? 'fix' : 'bug', description: pinnedFix ? `FIX of the shipped bug: ${bug.description}` : bug.description, edits }, null, 2)}\n`);
    }
    const label = {
      id: c.id,
      category: c.category,
      expected: expectedOf(c),
      mode: c.mode ?? 'standard',
      expectedScanClass: c.expectedScanClass,
      plantedBugs: c.bugs,
      probe: c.probe,
      refactor: c.refactor ?? (expectedOf(c) === 'good' ? { file: c.probe.file } : null),
      runtime: c.runtime ?? 'node',
      snapshot: Boolean(c.snapshot),
      staticView: c.jest ? 'static' : 'tests',
      heldOut,
      note: c.note,
    };
    writeFileSync(join(dir, 'label.json'), `${JSON.stringify(label, null, 2)}\n`);
  }
  return ALL_CASES.length;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const n = build();
  console.log(`built ${n} cases into ${corpus}`);
}
