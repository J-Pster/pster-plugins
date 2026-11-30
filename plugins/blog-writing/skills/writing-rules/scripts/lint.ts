import { DOC_RULES, RULES } from './rules.ts';
import type { Doc, Finding, Rule, Segment } from './types.ts';

function applies(rule: Rule, doc: Doc, segment: Segment): boolean {
  if (rule.langs && !rule.langs.includes(segment.lang)) return false;
  if (rule.formats && !rule.formats.includes(doc.format)) return false;
  if (rule.roles && !rule.roles.includes(segment.role)) return false;
  // Alt text is a separate channel: only the rules written for it read it.
  if (segment.role === 'alt' && !rule.roles) return false;
  if (segment.slideKind && rule.skipSlideKinds?.includes(segment.slideKind)) return false;
  return true;
}

export function lintDoc(doc: Doc, rules: readonly Rule[] = RULES): Finding[] {
  const findings: Finding[] = [];
  for (const segment of doc.segments) {
    for (const rule of rules) {
      if (!applies(rule, doc, segment)) continue;
      for (const quote of rule.test(segment)) {
        findings.push({ rule: rule.id, severity: rule.severity, where: segment.where, quote, message: rule.message, fix: rule.fix });
      }
    }
  }
  for (const rule of DOC_RULES) {
    if (rule.formats && !rule.formats.includes(doc.format)) continue;
    findings.push(...rule.test(doc));
  }
  return findings;
}

/** Test-runner style report the agent reads and acts on. */
export function report(doc: Doc, findings: readonly Finding[], frozen = 0): string {
  const errors = findings.filter((f) => f.severity === 'error');
  const warnings = findings.filter((f) => f.severity === 'warning');
  const lines = [`${errors.length ? 'FAIL' : 'PASS'} ${doc.path} (${doc.format}, ${doc.lang}, ${doc.segments.length} segments)`];
  for (const f of [...errors, ...warnings]) {
    lines.push(`  ${f.severity === 'error' ? 'x' : '!'} [${f.rule}] ${f.where}: "${f.quote}"`);
    lines.push(`      ${f.message} Fix: ${f.fix}`);
  }
  lines.push(`  ${errors.length} error(s), ${warnings.length} warning(s)${frozen ? `, ${frozen} legacy error(s) frozen in the baseline` : ''}`);
  return lines.join('\n');
}
