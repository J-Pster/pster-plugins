// Deterministic AI-tell lint for blog posts, carousel specs and republish copy.
// Usage:
//   node cli.ts <file>... [--json]   (run from the project root)
//   node cli.ts <file>... --write-baseline   (only shrinks the frozen legacy errors)
// Exit code 1 when any new error-level rule fails, so an agent can loop: lint, fix, lint again.
import { applyBaseline, countErrors, normalizePath, readBaseline, writeShrunkBaseline } from './baseline.ts';
import { loadDoc } from './extract.ts';
import { lintDoc, report } from './lint.ts';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const files = args.filter((a) => !a.startsWith('--')).map(normalizePath);
if (files.length === 0) {
  console.error('Usage: node <plugin>/skills/writing-rules/scripts/cli.ts <file>... [--json] [--write-baseline]');
  process.exit(2);
}

const raw = files.map((file) => {
  const doc = loadDoc(file);
  return { file, doc, findings: lintDoc(doc) };
});

if (args.includes('--write-baseline')) {
  writeShrunkBaseline(countErrors(raw));
  console.log('Baseline updated.');
  process.exit(0);
}

const baseline = readBaseline();
const results = raw.map(({ file, doc, findings }) => ({ file, doc, ...applyBaseline(file, findings, baseline) }));
const failed = results.some((r) => r.fresh.some((f) => f.severity === 'error'));

if (asJson) {
  console.log(JSON.stringify(results.map(({ file, doc, fresh, frozen }) => ({ file, format: doc.format, frozen, findings: fresh })), null, 2));
} else {
  console.log(results.map(({ doc, fresh, frozen }) => report(doc, fresh, frozen)).join('\n\n'));
}
process.exit(failed ? 1 : 0);
