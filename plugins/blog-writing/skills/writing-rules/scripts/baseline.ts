// Shrink-only baseline (ratchet) for errors in posts published before the lint existed.
// New text never enters it: a file or rule absent from the baseline must lint clean.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Finding } from './types.ts';

/** Per project, relative to the project root (the lint runs from there). */
export const BASELINE_PATH = '.claude/prose-lint-baseline.json';

/** "file|rule|quote" -> how many occurrences are tolerated. */
export type Baseline = Record<string, number>;

export function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').replace(/^\.\//, '');
}

const keyOf = (file: string, f: Finding): string => `${normalizePath(file)}|${f.rule}|${f.quote}`;

export function readBaseline(path = BASELINE_PATH): Baseline {
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Baseline) : {};
}

/** Splits errors into the ones the baseline tolerates and the new ones that fail the run. */
export function applyBaseline(file: string, findings: readonly Finding[], baseline: Baseline): { fresh: Finding[]; frozen: number } {
  const budget = new Map<string, number>();
  const fresh: Finding[] = [];
  let frozen = 0;
  for (const f of findings) {
    if (f.severity !== 'error') {
      fresh.push(f);
      continue;
    }
    const key = keyOf(file, f);
    const used = budget.get(key) ?? 0;
    if (used < (baseline[key] ?? 0)) {
      budget.set(key, used + 1);
      frozen++;
    } else {
      fresh.push(f);
    }
  }
  return { fresh, frozen };
}

export function countErrors(results: readonly { file: string; findings: readonly Finding[] }[]): Baseline {
  const counts: Baseline = {};
  for (const { file, findings } of results) {
    for (const f of findings) {
      if (f.severity !== 'error') continue;
      const key = keyOf(file, f);
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return counts;
}

/** Writes the new counts, refusing any key that grows or appears when a baseline already exists. */
export function writeShrunkBaseline(next: Baseline, path = BASELINE_PATH): void {
  if (existsSync(path)) {
    const current = readBaseline(path);
    const grown = Object.entries(next).filter(([k, n]) => n > (current[k] ?? 0));
    if (grown.length > 0) {
      throw new Error(`The baseline only shrinks. Fix the text instead of freezing it:\n${grown.map(([k, n]) => `  ${k} (${current[k] ?? 0} -> ${n})`).join('\n')}`);
    }
  }
  const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(path, `${JSON.stringify(sorted, null, 2)}\n`);
}
