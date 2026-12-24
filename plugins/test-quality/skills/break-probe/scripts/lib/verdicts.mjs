/**
 * Verdicts. Every runner adapter produces a Jest-shaped report
 * ({ testResults: [{ name, status, message, assertionResults: [{ fullName, status, failureMessages, failureDetails }] }] });
 * this module decides what one run means for the selected tests.
 */

export const VERDICTS = ['KILLED', 'KILLED_RUNTIME', 'KILLED_SNAPSHOT', 'KILLED_WRONG_REASON', 'TIMEOUT', 'SURVIVED', 'NO_COVERAGE', 'INVALID'];

const ANSI = /\u001b\[[0-9;]*m/g;
export const stripAnsi = (text) => String(text ?? '').replace(ANSI, '');

// Message heads an assertion library writes (Jest expect, Vitest/chai, node:assert, rejects/resolves).
const ASSERTION_RE =
  /^(\w*Error: )?expect\(|^\w*AssertionError|^Error: expect|^(Assertion)?Error: expected .* to |^Error: promise (resolved|rejected) .* instead of/;
// Frames only an assertion library produces: the failure was raised by an oracle, not by production code.
const ASSERTION_FRAME_RE =
  /@vitest[\\/]expect|node_modules[\\/](expect|chai|@jest[\\/]expect)[\\/]|node:assert|__VITEST_REJECTS__|__VITEST_RESOLVES__/;
// Snapshot mismatches: an oracle that only says "the output changed" (rule A10: never proves a kill).
// Jest/Vitest matcher heads, the Vitest file-snapshot message, and node:test's snapshot assertion frames.
const SNAPSHOT_MATCHER_RE = /^to(Match(Inline|File)?Snapshot|ThrowErrorMatching(Inline)?Snapshot)$/;
const SNAPSHOT_HEAD_RE = /^(\w*Error: )?expect\(.*\)\.(\w+\.)?(to(Match(Inline|File)?Snapshot|ThrowErrorMatching(Inline)?Snapshot))\(|^(\w*Error: )?Snapshot .* mismatched/;
const SNAPSHOT_FRAME_RE = /node:internal\/test_runner\/snapshot|\[as snapshot\]|@vitest[\\/]snapshot|\bat (\S+\.)?to(Match(Inline|File)?Snapshot|ThrowErrorMatching(Inline)?Snapshot) \(/;
const TIMEOUT_RE = /Exceeded timeout of \d+ ?ms|Test timed out in \d+ ?ms|test timed out after \d+ ?ms/i;
const COMPILE_RE =
  /\bTS\d{4}\b|SyntaxError|Transform failed|Cannot find module|Failed to (load|resolve)|bundle generation failed|does not provide an export named/i;

/**
 * Classifies one failing test result: 'assertion' (an oracle said no), 'snapshot' (the only oracle was a
 * snapshot), 'runtime' (an uncaught non-assertion error, usually thrown by production code), 'timeout', or 'compile'.
 */
export function classifyFailure(result) {
  const message = stripAnsi((result.failureMessages ?? []).join('\n'));
  const details = result.failureDetails ?? [];
  // Only the first error's own frames (before any "Caused by"): a production stack quoted in a message does not count.
  const ownFrames = message.split(/\n\s*Caused by/)[0].split('\n').slice(0, 8).join('\n');
  // The first stack frames themselves (a long diff in the message pushes them past the first lines).
  const topFrames = message.split(/\n\s*Caused by/)[0].split('\n').filter((l) => /^\s*at /.test(l)).slice(0, 8).join('\n');
  const matchers = details.map((d) => d?.matcherResult?.name).filter(Boolean);
  if (matchers.some((n) => SNAPSHOT_MATCHER_RE.test(n)) || SNAPSHOT_HEAD_RE.test(message.trimStart()) || SNAPSHOT_FRAME_RE.test(`${ownFrames}\n${topFrames}`)) return 'snapshot';
  if (details.some((d) => d && d.matcherResult) || ASSERTION_RE.test(message.trimStart())) return 'assertion';
  if (ASSERTION_FRAME_RE.test(ownFrames)) return 'assertion';
  if (TIMEOUT_RE.test(message)) return 'timeout';
  if (COMPILE_RE.test(message)) return 'compile';
  return 'runtime';
}

const firstLine = (text) => stripAnsi(text).trim().split('\n').filter(Boolean)[0]?.slice(0, 200) ?? '';
const excerpt = (text) => stripAnsi(text).trim().split('\n').slice(0, 6).join('\n').slice(0, 600);

/**
 * Verdict of one run against the selected tests (`nameRe` re-applied to `fullName`, so runners without
 * a name filter answer about one test too). Returns { verdict, why, failing[], killers[], excerpt, selected }.
 *  KILLED               at least one selected test failed on an assertion
 *  KILLED_RUNTIME       selected tests failed only by uncaught non-assertion errors
 *  KILLED_SNAPSHOT      the only failing oracles were snapshot mismatches (never credited, rule A10)
 *  KILLED_WRONG_REASON  no report, a suite failed to run, nothing selected ran, or only compile-like failures
 *  TIMEOUT              process timeout, or the only failures are per-test timeouts
 *  SURVIVED             every selected test passed
 */
export function verdictOf(run, nameRe = null) {
  if (run.timedOut) return { verdict: 'TIMEOUT', why: 'runner killed at the process timeout', failing: [], killers: [], excerpt: excerpt(run.stderr ?? '') };
  if (!run.json) {
    return {
      verdict: 'KILLED_WRONG_REASON',
      why: `no report (exit ${run.status ?? run.signal}): ${firstLine((run.stderr ?? '').slice(-2000)) || firstLine((run.stdout ?? '').slice(-2000))}`,
      failing: [],
      killers: [],
      excerpt: excerpt((run.stderr || run.stdout || '').slice(-3000)),
    };
  }
  const selected = [];
  for (const suite of run.json.testResults ?? []) {
    const results = (suite.assertionResults ?? []).filter((a) => !nameRe || nameRe.test(a.fullName ?? a.title ?? ''));
    const suiteFailed = suite.status === 'failed' || suite.testExecError;
    // Jest 30 puts "Test suite failed to run" in `message` with no assertion results and no testExecError key.
    if (results.length === 0 && suiteFailed) {
      const message = suite.message || suite.testExecError?.message || suite.failureMessage || '';
      return { verdict: 'KILLED_WRONG_REASON', why: `suite failed to run: ${firstLine(message.replace(/^\s*●\s*Test suite failed to run\s*/m, ''))}`, failing: [], killers: [], excerpt: excerpt(message) };
    }
    selected.push(...results.filter((a) => a.status === 'passed' || a.status === 'failed'));
  }
  const names = selected.map((a) => a.fullName ?? a.title);
  if (selected.length === 0) {
    return { verdict: 'KILLED_WRONG_REASON', why: 'no selected test ran (name filter, skip, or collection error)', failing: [], killers: [], excerpt: '', selected: names };
  }
  const failed = selected.filter((a) => a.status === 'failed');
  if (failed.length === 0) return { verdict: 'SURVIVED', why: `${selected.length} selected test(s) passed`, failing: [], killers: [], excerpt: '', selected: names };
  const kinds = failed.map((a) => ({ test: a.fullName ?? a.title, kind: classifyFailure(a), message: (a.failureMessages ?? []).join('\n') }));
  const failing = kinds.map((k) => k.test);
  const pick = (kind) => kinds.filter((k) => k.kind === kind);
  const result = (verdict, list) => ({ verdict, why: firstLine(list[0].message), failing, killers: list.map((k) => k.test), excerpt: excerpt(list[0].message), selected: names });
  if (pick('assertion').length) return result('KILLED', pick('assertion'));
  if (pick('runtime').length) return result('KILLED_RUNTIME', pick('runtime'));
  if (pick('snapshot').length) return result('KILLED_SNAPSHOT', pick('snapshot'));
  if (pick('timeout').length) return { ...result('TIMEOUT', pick('timeout')), killers: [] };
  return { ...result('KILLED_WRONG_REASON', kinds), killers: [] };
}

export const isGreen = (v) => v.verdict === 'SURVIVED';

/** Credit rules: KILLED always; KILLED_RUNTIME unless --strict. Everything else, KILLED_SNAPSHOT included, is not a kill. */
export const credited = (verdict, strict) => verdict === 'KILLED' || (!strict && verdict === 'KILLED_RUNTIME');

/**
 * The Jest-shaped report a runner printed to stdout, possibly after build output (Angular's builder).
 * Scans from the last line that opens an object, so earlier log lines that look like JSON do not win.
 */
export function reportFromStdout(stdout) {
  const text = stripAnsi(stdout);
  const starts = [];
  for (let at = text.indexOf('{'); at !== -1; at = text.indexOf('{', at + 1)) {
    if (at === 0 || text[at - 1] === '\n') starts.push(at);
  }
  for (const start of starts.reverse()) {
    const rest = text.slice(start);
    const lineEnd = rest.indexOf('\n');
    for (const candidate of [rest, lineEnd === -1 ? rest : rest.slice(0, lineEnd)]) {
      try {
        const parsed = JSON.parse(candidate);
        if (Array.isArray(parsed?.testResults)) return parsed;
      } catch {
        // not the report: try the next candidate
      }
    }
  }
  return null;
}
