// LLM judge for what regex cannot see: BLUF titles, narration, vagueness, filler, fidelity to the post.
// The checks, the rules they enforce and the calibration examples all come from catalog.ts,
// keeping only the rules that hold in the text's language.
// Each check is a binary pass/fail with a critique and exact quotes (Hamel Husain's eval method), and
// every quote is verified against the text, so a judge that invents a problem fails loudly.
//
// Usage:
//   node judge.ts <file> [--source <post.md>]            runs `claude -p` with Sonnet (or use --emit-prompt / --verdict in Antigravity/Codex)
//   node judge.ts <file> [--source <post.md>] --emit-prompt <out.md>   prompt for a subagent
//   node judge.ts <file> --verdict <answer.json>          grades a subagent's JSON answer
// Exit code 1 when any check fails, 2 when the judge could not run.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadDoc } from './extract.ts';
import { appliesTo, CATALOG, CHECKS, type Check, type CheckId } from './catalog.ts';
import type { Doc, Lang } from './types.ts';

interface Failure {
  where: string;
  quote: string;
  fix: string;
}

interface CheckResult {
  id: CheckId;
  pass: boolean;
  critique: string;
  failures: Failure[];
}

/** Each check enforces the catalog rules that name it and hold in this language, listed with their examples. */
function describeCheck(id: CheckId, lang: Lang): string {
  const rules = CATALOG.filter((r) => appliesTo(r, lang) && r.tests.some((t) => t.layer === 'judge' && t.check === id));
  const lines = [`- ${id}: ${CHECKS[id].question}`];
  for (const r of rules) {
    lines.push(`  Rule "${r.id}": ${r.rule}`);
    for (const c of r.cases) lines.push(`    FAIL: "${c.bad}" PASS: "${c.good}"`);
  }
  return lines.join('\n');
}

function checksFor(doc: Doc, hasSource: boolean): CheckId[] {
  return (Object.keys(CHECKS) as CheckId[]).filter((id) => {
    const check: Check = CHECKS[id];
    return (check.only !== 'carousel' || doc.format === 'carousel') && (check.only !== 'source' || hasSource);
  });
}

function schemaFor(ids: readonly CheckId[]): object {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['checks'],
    properties: {
      checks: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'pass', 'critique', 'failures'],
          properties: {
            id: { type: 'string', enum: ids },
            pass: { type: 'boolean' },
            critique: { type: 'string' },
            failures: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['where', 'quote', 'fix'],
                properties: { where: { type: 'string' }, quote: { type: 'string' }, fix: { type: 'string' } },
              },
            },
          },
        },
      },
    },
  };
}

function buildPrompt(doc: Doc, ids: readonly CheckId[], source?: string): string {
  const text = doc.segments.map((s) => `[${s.where}] (${s.slideKind ? `${s.slideKind} slide, ` : ''}${s.role}) ${s.text}`).join('\n');
  return `You are a strict editor reviewing text João (a software engineer) will publish. Judge each check independently with pass or fail. Write a one or two sentence critique first, then decide. For each failure, give "where" exactly as inside the square brackets (without the parentheses), a "quote" copied verbatim from the text (a short exact substring), and a concrete rewrite in the text's own language in "fix". A fix may only use facts present in the text or in the source post. A check with pass=true has an empty failures list. Do not invent problems: if a check holds, pass it.

Checks, each with the rules it enforces and calibration examples from João's own reviews:
${ids.map((id) => describeCheck(id, doc.lang)).join('\n')}

Text (${doc.format}, ${doc.lang}), one segment per line:
${text}
${source ? `\nSource post (ground truth for fidelity):\n${source}` : ''}`;
}

function grade(doc: Doc, ids: readonly CheckId[], answer: { checks: CheckResult[] }): { ok: boolean; out: string } {
  const all = doc.segments.map((s) => s.text).join('\n');
  const lines: string[] = [];
  let ok = true;
  for (const id of ids) {
    const r = answer.checks.find((c) => c.id === id);
    if (!r) {
      ok = false;
      lines.push(`  x [${id}] the judge did not answer this check`);
      continue;
    }
    const real = r.failures.filter((f) => all.includes(f.quote));
    const invented = r.failures.length - real.length;
    if (r.pass && real.length === 0) {
      lines.push(`  ok [${id}]`);
      continue;
    }
    ok = false;
    lines.push(`  x [${id}] ${r.critique}`);
    for (const f of real) lines.push(`      ${f.where}: "${f.quote}"\n        Fix: ${f.fix}`);
    if (invented) lines.push(`      (${invented} quote(s) not found in the text were discarded)`);
  }
  return { ok, out: `${ok ? 'PASS' : 'FAIL'} judge ${doc.path}\n${lines.join('\n')}` };
}

function withSchema(prompt: string, ids: readonly CheckId[]): string {
  return `${prompt}\n\nAnswer with JSON only, no prose and no code fence, matching this schema:\n${JSON.stringify(schemaFor(ids), null, 2)}\n`;
}

/** The answer is untrusted model output: parse it once here, then grade() trusts the shape. */
function parseAnswer(raw: string, ids: readonly CheckId[]): { checks: CheckResult[] } {
  const json = raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  const answer = JSON.parse(json) as { checks?: unknown };
  if (!Array.isArray(answer.checks)) throw new Error('Judge answer without "checks".');
  for (const c of answer.checks as CheckResult[]) {
    if (!ids.includes(c.id) || typeof c.pass !== 'boolean' || typeof c.critique !== 'string' || !Array.isArray(c.failures)) {
      throw new Error(`Malformed check in the judge's answer: ${JSON.stringify(c).slice(0, 200)}`);
    }
  }
  return answer as { checks: CheckResult[] };
}

function runClaude(prompt: string, ids: readonly CheckId[]): { checks: CheckResult[] } {
  // Arguments stay free of quotes so the Windows shell passes them intact; the prompt goes through stdin.
  const res = spawnSync('claude', ['-p', '--model', 'sonnet', '--output-format', 'json', '--disallowedTools', 'Bash,Read,Write,Edit,Glob,Grep,Task,WebSearch,WebFetch'], {
    input: withSchema(prompt, ids),
    encoding: 'utf8',
    shell: process.platform === 'win32',
    maxBuffer: 32 * 1024 * 1024,
  });
  const fail = (why: string): never => {
    throw new Error(`claude -p failed: ${why}. Run "claude" and /login, or use --emit-prompt and --verdict with a fast-tier subagent (Sonnet in Claude Code, Flash in Antigravity, gpt-5.4-mini in Codex).`);
  };
  if (!res.stdout.trim()) fail(res.stderr.trim() || 'no output');
  const parsed = JSON.parse(res.stdout) as unknown;
  const result = (Array.isArray(parsed) ? parsed.at(-1) : parsed) as { is_error?: boolean; result?: string };
  if (result.is_error || !result.result) fail(result.result ?? 'no result');
  return parseAnswer(result.result!, ids);
}

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const file = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
if (!file) {
  console.error('Usage: node <plugin>/skills/writing-rules/scripts/judge.ts <file> [--source <post.md>] [--emit-prompt <out.md> | --verdict <answer.json>]');
  process.exit(2);
}

const doc = loadDoc(file);
const sourcePath = flag('--source');
const source = sourcePath ? readFileSync(sourcePath, 'utf8') : undefined;
const ids = checksFor(doc, Boolean(source));

const emit = flag('--emit-prompt');
if (emit) {
  writeFileSync(emit, withSchema(buildPrompt(doc, ids, source), ids));
  console.log(emit);
  process.exit(0);
}

try {
  const verdict = flag('--verdict');
  const answer = verdict ? parseAnswer(readFileSync(verdict, 'utf8'), ids) : runClaude(buildPrompt(doc, ids, source), ids);
  const { ok, out } = grade(doc, ids, answer);
  console.log(out);
  process.exit(ok ? 0 : 1);
} catch (error) {
  console.error((error as Error).message);
  process.exit(2);
}
