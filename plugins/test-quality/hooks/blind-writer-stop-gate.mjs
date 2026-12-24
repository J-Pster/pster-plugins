#!/usr/bin/env node
// SubagentStop gate for the blind test writer. One-shot: it blocks at most once per stop (stop_hook_active),
// and only when the writer's final report breaks the required format:
//   - no test entry and no "STOP: <reason>" line, or
//   - a test entry ("- [B<n>] <file>:<line> ...") without a concrete "fails if <production change>" clause
//     (a STOP line never excuses a listed test from its clause).
// It cannot run tests (the writer has no Bash); proving red stays with writing-tests step 4 (break-probe).
// An empty last message (the report went through SubagentHandback) passes: there is nothing to judge.
import { fileURLToPath } from 'node:url';
import { toPosix } from './lib/paths.mjs';

export const AGENT_RE = /(^|:)blind-test-writer$/;
const ENTRY = /^\s*(?:[-*]|\d+[.)])\s*\[[^\]]+\]/;
const STOP_LINE = /^\s*(?:\*\*)?STOP:\s*\S/m;
const FAILS_IF = /\bfails if\b\s*:?\s*(.*)$/i;
// "fails if" clauses that name no production change.
const VAGUE = /^(the\s+)?(code|test|it|implementation|function|logic|behaviou?r|feature|sut)\s+(is\s+)?(breaks?|broken|changes?|changed|wrong|incorrect|fails?)\.?$/i;

export function checkReport(message) {
  const text = String(message ?? '');
  if (!text.trim()) return null;
  const entries = text.split(/\r?\n/).filter((l) => ENTRY.test(l));
  if (!entries.length) {
    if (STOP_LINE.test(text)) return null;
    return (
      'Your report lists no tests in the required format. For every test you wrote, add one line: ' +
      '`- [<behavior id>] <file>:<line> "<test title>" | fails if <specific production change>`. ' +
      'If you wrote no test because the spec or interface pack is insufficient, end with `STOP: <reason>`.'
    );
  }
  const bad = entries.filter((l) => {
    const m = FAILS_IF.exec(l);
    if (!m) return true;
    const clause = m[1].trim();
    return clause.split(/\s+/).filter(Boolean).length < 3 || VAGUE.test(clause);
  });
  if (!bad.length) return null;
  const shown = bad.slice(0, 5).map((l) => `  ${l.trim().slice(0, 160)}`).join('\n');
  return (
    `${bad.length} test entr${bad.length === 1 ? 'y has' : 'ies have'} no concrete "fails if" clause:\n${shown}\n` +
    'Name the production change that turns each test red (for example "fails if the 101-character name is ' +
    'accepted"). If you cannot name one, delete that test from your output and the file, or explain with STOP.'
  );
}

export function run(stdin) {
  let input;
  try {
    input = JSON.parse(stdin || '{}');
  } catch {
    return { stdout: '', code: 0 };
  }
  if (!AGENT_RE.test(String(input?.agent_type ?? ''))) return { stdout: '', code: 0 };
  if (input?.stop_hook_active === true) return { stdout: '', code: 0 };
  const reason = checkReport(input?.last_assistant_message);
  if (!reason) return { stdout: '', code: 0 };
  return { stdout: JSON.stringify({ decision: 'block', reason }), code: 0 };
}

if (process.argv[1] && toPosix(fileURLToPath(import.meta.url)).toLowerCase() === toPosix(process.argv[1]).toLowerCase()) {
  let data = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => {
    data += c;
  });
  process.stdin.on('end', () => {
    try {
      const r = run(data);
      if (r.stdout) process.stdout.write(r.stdout);
    } catch {
      // a broken gate must not trap the subagent
    }
    process.exitCode = 0;
  });
}
