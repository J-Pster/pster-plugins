import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  TIER_AMBIGUOUS,
  TIER_KEEP,
  TIER_REMOVE,
  classifyFileComments,
} from '../skills/code-comments/scripts/classifier.mjs';
import {
  computeNormalizedTokenHash,
  detectLanguage,
  extractCommentsWithLexer,
} from '../skills/code-comments/scripts/lexers.mjs';
import {
  applyRemovals,
  verifySemanticEquivalence,
} from '../skills/code-comments/scripts/remover.mjs';
import {
  computeTsAstHash,
  extractCommentsWithTs,
  loadTypeScript,
} from '../skills/code-comments/scripts/ts-extractor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = resolve(__dirname, '../skills/code-comments/scripts/comment-hygiene.mjs');

// Optional real TypeScript package for testing TS-AST lane alongside zero-dep lexer lane
const OPTIONAL_TS_CANDIDATES = [
  '/home/jpster/repos/bidchex-repos/bidchex-backend/node_modules/typescript',
  resolve(__dirname, '../../../node_modules/typescript'),
];
const REAL_TS_PATH = OPTIONAL_TS_CANDIDATES.find((p) => existsSync(p)) ?? null;
const REAL_TS = REAL_TS_PATH ? loadTypeScript(REAL_TS_PATH) : null;

function withTempDir(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runCli(args, cliScript = CLI_PATH) {
  return spawnSync(process.execPath, [cliScript, ...args], {
    encoding: 'utf8',
  });
}

function classifySingle(source, filePath = 'sample.ts', ts = null) {
  const lang = detectLanguage(filePath);
  const raw =
    ts && (lang === 'ts' || lang === 'tsx' || lang === 'js' || lang === 'jsx')
      ? extractCommentsWithTs(ts, filePath, source, lang)
      : extractCommentsWithLexer(filePath, source, lang);
  return classifyFileComments({ relFile: filePath, source, lang, comments: raw, ts });
}

// =============================================================================
// 1. LEXER TRAPS ACROSS ALL SUPPORTED LANGUAGES
// =============================================================================

test('JS/TS lexer handles strings, template literals, regexes, control parens, and division', () => {
  const src = [
    '#!/usr/bin/env node',
    'const url = "https://example.com//not-comment/*still-str*/";',
    'const s = \'/* not comment */\';',
    'const t = `a /* not */ ${`nested /* not */ ${/* real-in-tpl */ 1}`}`;',
    'const r1 = /a\\/b[/*]c/g; // real-after-regex',
    'if (f(x)) /a\\/b/.test(x); // real-after-if-regex',
    'const div = f(x) / 2 / 3; // real-after-div',
  ].join('\n');

  const comments = extractCommentsWithLexer('trap.ts', src, 'ts');
  const texts = comments.map((c) => c.text);
  assert.deepEqual(texts, [
    '/usr/bin/env node',
    'real-in-tpl',
    'real-after-regex',
    'real-after-if-regex',
    'real-after-div',
  ]);
  assert.equal(comments[0].isShebang, true);
});

test('JSX/TSX lexer ignores text `//` and `/*` and detects `{/* ... */}` wrapper span', () => {
  const src = [
    'export function App() {',
    '  return (',
    '    <div title="/* attr-not-comment */">',
    '      // literal-jsx-text',
    '      /* also-literal-jsx-text */',
    '      {/* real-jsx-comment */}',
    '      <span>{1 + /* real-expr-comment */ 2}</span>',
    '    </div>',
    '  );',
    '}',
  ].join('\n');

  const lexComments = extractCommentsWithLexer('App.tsx', src, 'tsx');
  assert.deepEqual(
    lexComments.map((c) => c.text),
    ['real-jsx-comment', 'real-expr-comment']
  );
  assert.ok(lexComments[0].jsxWrapperSpan, 'JSX comment must capture wrapper span');
  assert.equal(
    src.slice(lexComments[0].jsxWrapperSpan.pos, lexComments[0].jsxWrapperSpan.end),
    '{/* real-jsx-comment */}'
  );
  assert.equal(lexComments[1].jsxWrapperSpan, null);

  if (REAL_TS) {
    const tsComments = extractCommentsWithTs(REAL_TS, 'App.tsx', src, 'tsx');
    assert.deepEqual(
      tsComments.map((c) => c.text),
      ['real-jsx-comment', 'real-expr-comment']
    );
    assert.ok(tsComments[0].jsxWrapperSpan);
    assert.equal(
      src.slice(tsComments[0].jsxWrapperSpan.pos, tsComments[0].jsxWrapperSpan.end),
      '{/* real-jsx-comment */}'
    );
  }
});

test('CSS/SCSS lexer respects unquoted url(...) and limits // to .scss', () => {
  const cssSrc = [
    '.hero {',
    '  background: url(http://x/a/*b);',
    '  content: "/* not a comment */";',
    '  /* real css comment */',
    '  --not-line: http://example.com;',
    '}',
  ].join('\n');

  const cssComments = extractCommentsWithLexer('a.css', cssSrc, 'css');
  assert.deepEqual(cssComments.map((c) => c.text), ['real css comment']);

  const scssSrc = [
    '.hero {',
    '  background: url(http://x/a/*b);',
    '  // real scss line comment',
    '  /* real scss block comment */',
    '}',
  ].join('\n');

  const scssComments = extractCommentsWithLexer('a.scss', scssSrc, 'scss');
  assert.deepEqual(scssComments.map((c) => c.text), [
    'real scss line comment',
    'real scss block comment',
  ]);
});

test('HTML lexer ignores quoted attributes and raw-text/RCDATA elements', () => {
  const htmlSrc = [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '  <title><!-- not a comment in title --></title>',
    '  <style>body::after { content: "<!-- not comment -->"; }</style>',
    '</head>',
    '<body>',
    '  <!-- real html comment -->',
    '  <div title="<!-- attr comment -->">ok</div>',
    '  <textarea><!-- textarea raw --></textarea>',
    '  <script>const x = "<!--"; const y = "-->";</script>',
    '</body>',
    '</html>',
  ].join('\n');

  const comments = extractCommentsWithLexer('index.html', htmlSrc, 'html');
  assert.deepEqual(comments.map((c) => c.text), ['real html comment']);
});

test('Python lexer handles PEP 701 f-strings, raw strings, and never touches docstrings', () => {
  const pySrc = [
    '#!/usr/bin/env python3',
    'def greet(d):',
    '    """Module/func docstring with # hash inside"""',
    '    s = r"raw \\"# not comment"',
    '    msg = f"{d["k"] # pep701 comment inside fstring',
    '    }"',
    '    # real python comment',
    '    return msg',
  ].join('\n');

  const comments = extractCommentsWithLexer('app.py', pySrc, 'py');
  assert.deepEqual(comments.map((c) => c.text), [
    '/usr/bin/env python3',
    'pep701 comment inside fstring',
    'real python comment',
  ]);
  assert.equal(comments[0].isShebang, true);
});

test('Bash lexer enforces word-start #, parameter expansions, quotes, and heredocs', () => {
  const shSrc = [
    '#!/usr/bin/env bash',
    'echo foo#bar $# ${v#*/} ${#arr[@]}',
    "echo '# single quoted'",
    'echo "# double quoted"',
    "echo $'# ansi-c quoted'",
    'cat <<EOF',
    '# inside heredoc not a comment',
    'EOF',
    "cat <<-'END'",
    '\t# inside indented heredoc',
    '\tEND',
    '# real shell comment',
    'echo done # trailing shell comment',
  ].join('\n');

  const comments = extractCommentsWithLexer('deploy.sh', shSrc, 'sh');
  assert.deepEqual(comments.map((c) => c.text), [
    '/usr/bin/env bash',
    'real shell comment',
    'trailing shell comment',
  ]);
  assert.equal(comments[0].isShebang, true);
});

test('HCL/Terraform lexer handles #, //, /* */, heredocs, ${...}, and escaped $${ / %%{', () => {
  const hclSrc = [
    '# top hcl hash comment',
    'locals {',
    '  // line comment',
    '  /* block comment */',
    '  escaped = "$${not_interp} %%{not_dir} # inside string"',
    '  script = <<-EOF',
    '    # inside heredoc literal',
    '    // also literal',
    '    ${',
    '      # real comment inside interpolation',
    '      var.name',
    '    }',
    '    $${ # escaped interpolation stays literal }',
    '  EOF',
    '}',
  ].join('\n');

  const comments = extractCommentsWithLexer('main.tf', hclSrc, 'hcl');
  assert.deepEqual(comments.map((c) => c.text), [
    'top hcl hash comment',
    'line comment',
    'block comment',
    'real comment inside interpolation',
  ]);
});

test('SQL lexer handles nested /* /* */ */, dollar-quoting, escape strings, hints, and MySQL /*! */', () => {
  const sqlSrc = [
    '-- real sql line comment',
    'SELECT /*+ INDEX(users idx_email) */ /*!50000 SQL_NO_CACHE */',
    '  /* outer /* nested */ still outer */',
    "  'single -- not comment '' /* still str */',",
    "  E'escaped \\' -- not comment',",
    '  $$ -- inside dollar quote $$,',
    '  $fn$ /* inside tagged dollar quote */ $fn$',
    'FROM "users";',
  ].join('\n');

  const comments = extractCommentsWithLexer('query.sql', sqlSrc, 'sql');
  assert.equal(comments.length, 4);
  assert.equal(comments[0].text, 'real sql line comment');
  assert.equal(comments[1].raw, '/*+ INDEX(users idx_email) */');
  assert.equal(comments[2].raw, '/*!50000 SQL_NO_CACHE */');
  assert.equal(comments[3].raw, '/* outer /* nested */ still outer */');

  // Verify classifier keeps optimizer hints and MySQL executable comments as KEEP_DETERMINISTIC
  const classified = classifyFileComments({
    relFile: 'query.sql',
    source: sqlSrc,
    lang: 'sql',
    comments,
  });
  assert.equal(classified[1].tier, TIER_KEEP);
  assert.equal(classified[1].rule, 'K1_DIRECTIVE');
  assert.equal(classified[2].tier, TIER_KEEP);
  assert.equal(classified[2].rule, 'K1_DIRECTIVE');
});

// =============================================================================
// 2. TIER 1 KEEP_DETERMINISTIC DIRECTIVES & RATIONALE RULES
// =============================================================================

test('Tier 1 KEEP preserves all tool directives, legal notices, JSDoc tags, and rationale markers', () => {
  const tsSrc = [
    '#!/usr/bin/env node',
    '/// <reference types="node" />',
    '// SPDX-License-Identifier: MIT',
    '// Copyright (c) 2026 BidChex',
    '// eslint-disable-next-line no-console',
    '// @ts-expect-error intentional mismatch',
    '// biome-ignore lint/suspicious/noExplicitAny: third-party SDK',
    '// oxlint-disable-next-line no-unused-vars',
    '// prettier-ignore',
    '// dprint-ignore',
    '/* istanbul ignore next */',
    '/* c8 ignore start */',
    '/* v8 ignore next */',
    '/* node:coverage disable */',
    'const x = /*#__PURE__*/ createFoo();',
    'const y = /*@__NO_SIDE_EFFECTS__*/ createBar();',
    'import(/* webpackChunkName: "admin" */ "./admin");',
    'import(/* @vite-ignore */ dynamicPath);',
    '//# sourceMappingURL=app.js.map',
    '// NOSONAR',
    '// nosemgrep: javascript.lang.security.audit',
    '// gitleaks:allow',
    '// ast-grep-ignore',
    '// @jest-environment jsdom',
    '// [claim:auth-rejects-expired-token]',
    '// behavior-contract-mutant: skip-check',
    '/** @deprecated Use fetchV2 instead */',
    'function fetchV1() {}',
    '/** @throws {ValidationError} when email is invalid */',
    'function parseEmail(e: string) {}',
    '// See https://datatracker.ietf.org/doc/html/rfc5322',
    '// Fixed in BID-1278 and CVE-2025-9999 (RFC 5322 / CWE-79 / ASVS-4.1 / issue #42)',
    '// INVARIANT: balance never goes negative',
    '// WARNING: mutates shared buffer',
    '// WORKAROUND: upstream SDK drops empty arrays',
    '// DO NOT reorder these middleware registrations',
    '// MUST NOT expose raw KMS key',
    '// NEVER call outside transaction',
    '// TODO(BID-900): delete legacy adapter after rollout',
    '// NOTE: Safari drops SameSite cookies during top-level redirect',
    'const mask = flags & 0xff; // Extract lowest byte mask',
    'const isoRe = /^\\d{4}-\\d{2}-\\d{2}$/; // Match ISO calendar date',
  ].join('\n');

  const results = classifySingle(tsSrc, 'directives.ts', REAL_TS);
  assert.ok(results.length >= 40, `Expected >= 40 comments, got ${results.length}`);
  for (const item of results) {
    assert.equal(
      item.tier,
      TIER_KEEP,
      `Expected Tier 1 KEEP for "${item.raw}", got ${item.tier} (${item.rule})`
    );
  }

  // Python, Shell, HCL, CSS directives
  const pyRes = classifySingle(
    [
      '# -*- coding: utf-8 -*-',
      'x = 1  # noqa: E501',
      'y = 2  # type: ignore[assignment]',
      'z = 3  # pyright: ignore',
      'w = 4  # pragma: no cover',
      '# fmt: off',
      '# isort: skip',
      '# pylint: disable=too-many-arguments',
      's = "ok"  # nosec',
    ].join('\n'),
    'rules.py'
  );
  for (const item of pyRes) assert.equal(item.tier, TIER_KEEP, `Python keep failed: ${item.raw}`);

  const shRes = classifySingle('# shellcheck disable=SC2086\necho $x', 'run.sh');
  assert.equal(shRes[0].tier, TIER_KEEP);

  const hclRes = classifySingle(
    ['# trivy:ignore:AVD-AWS-0001', '# checkov:skip=CKV_AWS_1', '# tfsec:ignore:aws-s3', '# tflint-ignore: all'].join('\n'),
    'infra.tf'
  );
  for (const item of hclRes) assert.equal(item.tier, TIER_KEEP, `HCL keep failed: ${item.raw}`);

  const cssRes = classifySingle(
    ['/*! preserved banner */', '/* stylelint-disable-next-line */', '/* purgecss start ignore */'].join('\n'),
    'app.css'
  );
  for (const item of cssRes) assert.equal(item.tier, TIER_KEEP, `CSS keep failed: ${item.raw}`);
});

test('Substantive NOTE and structured TODO keep, while trivial NOTE and bare TODO land in AMBIGUOUS_RESIDUAL', () => {
  const src = [
    '// NOTE: Safari drops cookies on cross-site redirect',
    '// NOTE: see below',
    '// TODO(BID-123): remove after migration',
    '// TODO: clean up later',
    'export const ok = true;',
  ].join('\n');

  const res = classifySingle(src, 'notes.ts', REAL_TS);
  assert.equal(res[0].tier, TIER_KEEP);
  assert.equal(res[0].rule, 'K7_NOTE_SUBSTANTIVE');
  assert.equal(res[1].tier, TIER_AMBIGUOUS);
  assert.equal(res[2].tier, TIER_KEEP);
  assert.equal(res[3].tier, TIER_AMBIGUOUS);
});

// =============================================================================
// 3. TIER 2 REMOVE_DETERMINISTIC RULES R1..R8 + NEGATIVE GUARDS
// =============================================================================

test('Tier 2 REMOVE rules R1..R8 catch planted fixtures with exact rules', () => {
  const src = [
    '//',
    '/* */',
    '/** */',
    '// ---',
    '// ========',
    '/* **** */',
    '// Imports',
    'import { readFileSync } from "node:fs";',
    '// Helpers',
    'function handleSubmit(userId: string): boolean {',
    '  // const legacy = oldLookup(userId);',
    '  // return legacy.active;',
    '  // Step 1: Validate user',
    '  validateUser(userId);',
    '  // 2. Save order',
    '  saveOrder(userId);',
    '  // Return true',
    '  if (userId) {',
    '    return true;',
    '  } // end if',
    '  return false;',
    '} // handleSubmit',
    '/**',
    ' * Gets user by id',
    ' * @param userId - the user id',
    ' * @returns the user',
    ' */',
    'function getUserById(userId: string): User {',
    '  return repo.find(userId);',
    '}',
  ].join('\n');

  const res = classifySingle(src, 'planted.ts', REAL_TS);
  const byText = (needle) => res.find((r) => r.raw.includes(needle));

  assert.equal(res[0].rule, 'R1_EMPTY'); // //
  assert.equal(res[1].rule, 'R1_EMPTY'); // /* */
  assert.equal(res[2].rule, 'R1_EMPTY'); // /** */
  assert.equal(res[3].rule, 'R1_EMPTY'); // // ---
  assert.equal(res[4].rule, 'R2_BANNER'); // // ========
  assert.equal(res[5].rule, 'R2_BANNER'); // /* **** */
  assert.equal(byText('Imports').rule, 'R4_OBVIOUS_HEADER');
  assert.equal(byText('Helpers').rule, 'R4_OBVIOUS_HEADER');
  assert.equal(byText('const legacy').rule, 'R5_COMMENTED_CODE');
  assert.equal(byText('return legacy.active').rule, 'R5_COMMENTED_CODE');
  assert.equal(byText('Step 1: Validate user').rule, 'R8_STEP_NARRATION');
  assert.equal(byText('2. Save order').rule, 'R8_STEP_NARRATION');
  assert.equal(byText('end if').rule, 'R3_CLOSING_BRACE');
  assert.equal(byText('handleSubmit').rule, 'R3_CLOSING_BRACE');
  assert.equal(byText('Gets user by id').rule, 'R7_REDUNDANT_JSDOC');

  // Verify standalone R6 redundant narration
  const r6Src = [
    '// Fetch user profile',
    'function fetchUserProfile(userId: string) {',
    '  return db.find(userId);',
    '}',
  ].join('\n');
  const r6Res = classifySingle(r6Src, 'r6.ts', REAL_TS);
  assert.equal(r6Res[0].tier, TIER_REMOVE);
  assert.equal(r6Res[0].rule, 'R6_REDUNDANT_NARRATION');
});

test('Negative guards prevent false-positive removals on domain headers, novel tokens, @example, and label prose', () => {
  const src = [
    '// HOA billing reconciliation',
    'export function reconcileBilling() {}',
    '',
    '// Returns cached user',
    'export function getUser(id: string) { return repo.find(id); }',
    '',
    '// Retry 3 times on transient network error',
    'export function callGateway() { return fetch("/api"); }',
    '',
    '// Note: refactor',
    'export const mode = "fast";',
    '',
    '// read / write',
    'export const permissions = 6;',
    '',
    '/**',
    ' * Computes invoice total.',
    ' * @example',
    ' * const total = computeTotal([10, 20]);',
    ' */',
    'export function computeTotal(items: number[]): number { return items.length; }',
  ].join('\n');

  const res = classifySingle(src, 'guards.ts', REAL_TS);
  for (const item of res) {
    assert.notEqual(
      item.tier,
      TIER_REMOVE,
      `False positive REMOVE on "${item.raw}" (rule ${item.rule})`
    );
  }
  const exampleDoc = res.find((r) => r.raw.includes('@example'));
  assert.equal(exampleDoc.tier, TIER_KEEP);
  assert.equal(exampleDoc.rule, 'K3_JSDOC_SEMANTIC');

  const cachedUser = res.find((r) => r.raw.includes('Returns cached user'));
  assert.equal(cachedUser.tier, TIER_AMBIGUOUS);
  assert.ok(cachedUser.novelTokens.includes('cache'));
  assert.ok(cachedUser.contextSnippet && cachedUser.contextSnippet.includes('getUser'));
});

test('Stable content-based IDs omit line numbers and only append ordinal suffix on duplicates', () => {
  const srcA = '// duplicate\nconst a = 1;\n// duplicate\nconst b = 2;\n';
  const srcB = '\n\n\n// duplicate\nconst a = 1;\n// duplicate\nconst b = 2;\n';
  const resA = classifySingle(srcA, 'dir/file.ts', REAL_TS);
  const resB = classifySingle(srcB, 'dir/file.ts', REAL_TS);

  assert.equal(resA[0].id, resB[0].id, 'Shifting line numbers must not change ID');
  assert.equal(resA[1].id, resB[1].id);
  assert.ok(!resA[0].id.includes(':1'), 'ID must not embed line numbers');

  const dupSrc = 'const a = 1;\n// same\n// same\nconst b = 2;\n';
  const dupRes = classifySingle(dupSrc, 'dup.ts', REAL_TS);
  assert.notEqual(dupRes[0].id, dupRes[1].id);
  assert.equal(dupRes[1].id, `${dupRes[0].id}#2`);
});

// =============================================================================
// 4. SAFE REMOVER & TOKEN-MERGING / ASI / JSX / CRLF HAZARDS
// =============================================================================

test('Remover preserves ASI semantics, prevents token merging across languages, cleans JSX wrappers, and preserves CRLF', () => {
  const cases = [
    {
      name: 'JS ASI multiline block comment',
      lang: 'js',
      file: 'asi.js',
      before: 'function f() { return/*\n*/x; }',
      expected: 'function f() { return\nx; }',
    },
    {
      name: 'JS keyword/ident merge `return/*c*/foo`',
      lang: 'js',
      file: 'ret.js',
      before: 'function f() { return/*c*/foo; }',
      expected: 'function f() { return foo; }',
    },
    {
      name: 'JS number/dot merge `1/*c*/.toString()`',
      lang: 'js',
      file: 'num.js',
      before: 'const s = 1/*c*/.toString();',
      expected: 'const s = 1 .toString();',
    },
    {
      name: 'JS `a+/*c*/+b`',
      lang: 'js',
      file: 'plus.js',
      before: 'const v = a+/*c*/+b;',
      expected: 'const v = a+ +b;',
    },
    {
      name: 'JS `a-/*c*/-b`',
      lang: 'js',
      file: 'minus.js',
      before: 'const v = a-/*c*/-b;',
      expected: 'const v = a- -b;',
    },
    {
      name: 'JS `a/*c*//b`',
      lang: 'js',
      file: 'slash.js',
      before: 'const v = a/*c*//b;',
      expected: 'const v = a /b;',
    },
    {
      name: 'JS `a</*c*/=b`',
      lang: 'js',
      file: 'lt.js',
      before: 'const v = a</*c*/=b;',
      expected: 'const v = a< =b;',
    },
    {
      name: 'JSX `{/* c */}` removes wrapper cleanly without leaving `{}`',
      lang: 'tsx',
      file: 'Comp.tsx',
      before: 'export const C = () => <div>{/* c */}</div>;',
      expected: 'export const C = () => <div></div>;',
    },
    {
      name: 'CSS `calc(100%/*c*/- 10px)` and `1px/*c*/solid` and `.a/*c*/.b`',
      lang: 'css',
      file: 'a.css',
      before: '.a/*c*/.b { width: calc(100%/*c*/- 10px); border: 1px/*c*/solid red; }',
      expected: '.a.b { width: calc(100% - 10px); border: 1px solid red; }',
    },
    {
      name: 'SQL `SELECT/*c*/1` and `-/*c*/-1`',
      lang: 'sql',
      file: 'q.sql',
      before: 'SELECT/*c*/1, -/*c*/-1;',
      expected: 'SELECT 1, - -1;',
    },
    {
      name: 'CRLF preservation + 3+ blank line collapse to 2 at edit site + byte-0 trim',
      lang: 'ts',
      file: 'crlf.ts',
      before: '// top\r\n\r\nconst a = 1;\r\n\r\n\r\n// mid\r\n\r\nconst b = 2;\r\n',
      expected: 'const a = 1;\r\n\r\n\r\nconst b = 2;\r\n',
    },
  ];

  for (const tc of cases) {
    const comments =
      REAL_TS && (tc.lang === 'ts' || tc.lang === 'tsx' || tc.lang === 'js' || tc.lang === 'jsx')
        ? extractCommentsWithTs(REAL_TS, tc.file, tc.before, tc.lang)
        : extractCommentsWithLexer(tc.file, tc.before, tc.lang);

    // Run with lexer proof
    const lexRes = applyRemovals(tc.before, comments, tc.lang, { filePath: tc.file, ts: null });
    assert.equal(lexRes.ok, true, `${tc.name} failed lexer proof: ${JSON.stringify(lexRes.proof)}`);
    assert.equal(lexRes.output, tc.expected, `${tc.name} output mismatch (lexer)`);

    // Also run with TS AST proof when TS is available
    if (REAL_TS && (tc.lang === 'ts' || tc.lang === 'tsx' || tc.lang === 'js' || tc.lang === 'jsx')) {
      const tsRes = applyRemovals(tc.before, comments, tc.lang, { filePath: tc.file, ts: REAL_TS });
      assert.equal(tsRes.ok, true, `${tc.name} failed TS-AST proof: ${JSON.stringify(tsRes.proof)}`);
      assert.equal(tsRes.output, tc.expected, `${tc.name} output mismatch (TS-AST)`);
    }
  }
});

test('Trailing backslash guard prevents turning escaped whitespace into a line continuation', () => {
  // Two spaces after `\`: first space is escaped (`\ `), second space starts `# trailing comment`
  const shSrc = 'echo foo \\  # trailing comment\necho bar\n';
  const comments = extractCommentsWithLexer('t.sh', shSrc, 'sh');
  assert.equal(comments.length, 1);
  const res = applyRemovals(shSrc, comments, 'sh', { filePath: 't.sh' });
  assert.equal(res.ok, true);
  assert.equal(res.output, 'echo foo \\ \necho bar\n');
});

// =============================================================================
// 5. EQUIVALENCE-PROOF NEGATIVE CONTROLS (MUTATION TESTS)
// =============================================================================

test('Equivalence proof rejects intentionally broken removals (negative controls)', () => {
  // 1. ASI violation: `return/*\n*/x` mutated to `return x`
  const asiLexer = verifySemanticEquivalence('function f(){return/*\n*/x;}', 'function f(){return x;}', {
    filePath: 'a.js',
    lang: 'js',
    ts: null,
  });
  assert.equal(asiLexer.ok, false, 'Lexer proof must reject broken ASI removal');

  if (REAL_TS) {
    const asiTs = verifySemanticEquivalence('function f(){return/*\n*/x;}', 'function f(){return x;}', {
      filePath: 'a.js',
      lang: 'js',
      ts: REAL_TS,
    });
    assert.equal(asiTs.ok, false, 'TS-AST proof must reject broken ASI removal');
  }

  // 2. Token merge violation: `return/*c*/foo` -> `returnfoo`
  const mergeRes = verifySemanticEquivalence('function f(){return/*c*/foo;}', 'function f(){returnfoo;}', {
    filePath: 'a.js',
    lang: 'js',
    ts: REAL_TS,
  });
  assert.equal(mergeRes.ok, false, 'Proof must reject merged identifier');

  // 3. Broken JSX wrapper leaving `{}`
  const jsxLexer = verifySemanticEquivalence('const C = () => <div>{/* c */}</div>;', 'const C = () => <div>{}</div>;', {
    filePath: 'C.tsx',
    lang: 'tsx',
    ts: null,
  });
  assert.equal(jsxLexer.ok, false, 'Lexer proof must reject leftover empty {} in JSX');

  if (REAL_TS) {
    const jsxTs = verifySemanticEquivalence('const C = () => <div>{/* c */}</div>;', 'const C = () => <div>{}</div>;', {
      filePath: 'C.tsx',
      lang: 'tsx',
      ts: REAL_TS,
    });
    assert.equal(jsxTs.ok, false, 'TS-AST proof must reject leftover empty {} in JSX');
  }

  // 4. SQL `-/*c*/-1` mutated to `--1` (turns code into comment!)
  const sqlBad = verifySemanticEquivalence('SELECT -/*c*/-1;', 'SELECT --1;', {
    filePath: 'q.sql',
    lang: 'sql',
  });
  assert.equal(sqlBad.ok, false, 'SQL proof must reject `-/*c*/-1` -> `--1`');

  // 5. CSS `1px/*c*/solid` mutated to `1pxsolid`
  const cssBad = verifySemanticEquivalence('.a { border: 1px/*c*/solid red; }', '.a { border: 1pxsolid red; }', {
    filePath: 'a.css',
    lang: 'css',
  });
  assert.equal(cssBad.ok, false, 'CSS proof must reject `1px/*c*/solid` -> `1pxsolid`');

  // 6. Python indentation corruption
  const pyBad = verifySemanticEquivalence('def f():\n    # c\n    return 1\n', 'def f():\nreturn 1\n', {
    filePath: 'a.py',
    lang: 'py',
  });
  assert.equal(pyBad.ok, false, 'Python proof must reject broken indentation');

  // 7. SQL optimizer hint deletion
  const sqlHintBad = verifySemanticEquivalence('SELECT /*+ INDEX(a b) */ 1;', 'SELECT  1;', {
    filePath: 'h.sql',
    lang: 'sql',
  });
  assert.equal(sqlHintBad.ok, false, 'SQL proof must reject deleted optimizer hint');
});

// =============================================================================
// 6. CLI: CHECK (LIVENESS, TWO-SIDED ALLOWLIST, SHRINK-ONLY BASELINE)
// =============================================================================

test('CLI check enforces liveness guards (min-count, canary) with exit 2', () => {
  withTempDir('ch-liveness-', (dir) => {
    writeFileSync(join(dir, 'a.ts'), '// INVARIANT: must stay\nexport const x = 1;\n');

    const minFail = runCli(['check', '--root', dir, '--min-count', '5', '--json']);
    assert.equal(minFail.status, 2);
    const minJson = JSON.parse(minFail.stdout);
    assert.equal(minJson.code, 'LIVENESS_MIN_COUNT_FAILED');

    const canaryFail = runCli(['check', '--root', dir, '--canary', 'a.ts#line#x#deadbeef', '--json']);
    assert.equal(canaryFail.status, 2);
    const canaryJson = JSON.parse(canaryFail.stdout);
    assert.equal(canaryJson.code, 'LIVENESS_CANARY_MISSING');

    // Get real canary ID and confirm exit 0
    const scanOut = JSON.parse(runCli(['scan', '--root', dir, '--json']).stdout);
    const realId = scanOut.comments[0].id;
    const pass = runCli(['check', '--root', dir, '--min-count', '1', '--canary', realId, '--json']);
    assert.equal(pass.status, 0);
  });
});

test('CLI check enforces two-sided allowlist and shrink-only baseline ratchet', () => {
  withTempDir('ch-policy-', (dir) => {
    writeFileSync(
      join(dir, 'app.ts'),
      [
        '// INVARIANT: keep this',
        '// ========',
        '// ---',
        'export const a = 1;',
      ].join('\n')
    );

    const scan = JSON.parse(runCli(['scan', '--root', dir, '--json']).stdout);
    const keepItem = scan.comments.find((c) => c.tier === TIER_KEEP);
    const removeItems = scan.comments.filter((c) => c.tier === TIER_REMOVE);
    assert.equal(removeItems.length, 2);

    // 1. Missing required field (`evidence`) in allowlist -> exit 2
    const badAllowPath = join(dir, 'bad-allow.json');
    writeFileSync(badAllowPath, JSON.stringify([{ id: removeItems[0].id, reason: 'r', addedBy: 'dev' }]));
    const badAllowRes = runCli(['check', '--root', dir, '--allowlist', badAllowPath, '--json']);
    assert.equal(badAllowRes.status, 2);

    // 2. Stale allowlist entry -> exit 1
    const staleAllowPath = join(dir, 'stale-allow.json');
    writeFileSync(
      staleAllowPath,
      JSON.stringify([
        { id: removeItems[0].id, reason: 'r', evidence: 'pr-1', addedBy: 'dev' },
        { id: removeItems[1].id, reason: 'r', evidence: 'pr-1', addedBy: 'dev' },
        { id: 'app.ts#line#top#00000000', reason: 'old', evidence: 'pr-0', addedBy: 'dev' },
      ])
    );
    const staleRes = runCli(['check', '--root', dir, '--allowlist', staleAllowPath, '--json']);
    assert.equal(staleRes.status, 1);
    assert.equal(JSON.parse(staleRes.stdout).staleAllowlist.length, 1);

    // 3. Redundant allowlist entry pointing at Tier 1 KEEP -> exit 1
    const redAllowPath = join(dir, 'red-allow.json');
    writeFileSync(
      redAllowPath,
      JSON.stringify([
        { id: removeItems[0].id, reason: 'r', evidence: 'pr-1', addedBy: 'dev' },
        { id: removeItems[1].id, reason: 'r', evidence: 'pr-1', addedBy: 'dev' },
        { id: keepItem.id, reason: 'already kept', evidence: 'pr-1', addedBy: 'dev' },
      ])
    );
    const redRes = runCli(['check', '--root', dir, '--allowlist', redAllowPath, '--json']);
    assert.equal(redRes.status, 1);
    assert.equal(JSON.parse(redRes.stdout).redundantAllowlist.length, 1);

    // 4. Valid allowlist covering both remove items -> exit 0
    const okAllowPath = join(dir, 'ok-allow.json');
    writeFileSync(
      okAllowPath,
      JSON.stringify(
        removeItems.map((c) => ({ id: c.id, reason: 'fixture', evidence: 'BID-1', addedBy: 'dev' }))
      )
    );
    const okAllowRes = runCli(['check', '--root', dir, '--allowlist', okAllowPath, '--json']);
    assert.equal(okAllowRes.status, 0);

    // 5. Shrink-only baseline: exact match passes (exit 0), regression fails (exit 1), shrink reports canShrink
    const basePath = join(dir, 'baseline.json');
    writeFileSync(basePath, JSON.stringify({ ceiling: 2, ids: removeItems.map((c) => c.id) }));
    const baseOk = runCli(['check', '--root', dir, '--baseline', basePath, '--json']);
    assert.equal(baseOk.status, 0);

    // Add a 3rd violation -> exceeds baseline -> exit 1
    writeFileSync(
      join(dir, 'app.ts'),
      ['// INVARIANT: keep this', '// ========', '// ---', '// ********', 'export const a = 1;'].join('\n')
    );
    const baseReg = runCli(['check', '--root', dir, '--baseline', basePath, '--json']);
    assert.equal(baseReg.status, 1);
    const baseRegJson = JSON.parse(baseReg.stdout);
    assert.equal(baseRegJson.baseline.baselineExceeded, true);
    assert.equal(baseRegJson.baseline.newViolations.length, 1);

    // Shrink to 1 violation -> passes (exit 0) and reports canShrink: true
    writeFileSync(
      join(dir, 'app.ts'),
      ['// INVARIANT: keep this', '// ========', 'export const a = 1;'].join('\n')
    );
    const baseShrink = runCli(['check', '--root', dir, '--baseline', basePath, '--json']);
    assert.equal(baseShrink.status, 0);
    const baseShrinkJson = JSON.parse(baseShrink.stdout);
    assert.equal(baseShrinkJson.baseline.canShrink, true);
    assert.equal(baseShrinkJson.baseline.staleBaselineIds.length, 1);
  });
});

// =============================================================================
// 7. CLI: SHARD, FIX (--dry-run default, --decisions, --write), VERIFY-DIFF
// =============================================================================

test('CLI shard, fix --decisions, and verify-diff (--before/--after and --git-diff) work end-to-end', () => {
  withTempDir('ch-e2e-', (dir) => {
    const fileA = join(dir, 'service.ts');
    const origSource = [
      '// INVARIANT: never remove this',
      '// ========',
      '// Ambiguous explanation that worker decides to remove',
      '// Ambiguous explanation that worker decides to keep',
      'export function runTask(x: number): number {',
      '  return x + 1;',
      '}',
      '',
    ].join('\n');
    writeFileSync(fileA, origSource);

    // Initialize temp git repo so we can also test `verify-diff --git-diff`
    execFileSync('git', ['-C', dir, 'init'], { stdio: 'ignore' });
    execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com'], { stdio: 'ignore' });
    execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test'], { stdio: 'ignore' });
    execFileSync('git', ['-C', dir, 'add', 'service.ts'], { stdio: 'ignore' });
    execFileSync('git', ['-C', dir, 'commit', '-m', 'init'], { stdio: 'ignore' });

    // 1. Scan & write scan.json
    const scanFile = join(dir, 'scan.json');
    const scanArgs = ['scan', '--root', dir, '--out', scanFile, '--json'];
    if (REAL_TS_PATH) scanArgs.push('--ts', REAL_TS_PATH);
    const scanRun = runCli(scanArgs);
    assert.equal(scanRun.status, 0);
    const scan = JSON.parse(readFileSync(scanFile, 'utf8'));

    // 2. Shard AMBIGUOUS_RESIDUAL into bounded packets
    const shardDir = join(dir, 'shards');
    const shardRun = runCli(['shard', '--input', scanFile, '--out-dir', shardDir, '--chunk-size', '1', '--json']);
    assert.equal(shardRun.status, 0);
    const manifest = JSON.parse(shardRun.stdout);
    assert.equal(manifest.totalResiduals, 2);
    assert.equal(manifest.shardCount, 2);
    const packet1 = JSON.parse(readFileSync(join(shardDir, 'shard-001.json'), 'utf8'));
    assert.equal(packet1.items.length, 1);
    assert.ok(packet1.items[0].contextSnippet);

    // 3. Build worker decisions (1 REMOVE, 1 KEEP, plus an illegal attempt to remove Tier-1 KEEP)
    const keepItem = scan.comments.find((c) => c.tier === TIER_KEEP);
    const removeResidual = scan.comments.find((c) => c.text.includes('decides to remove'));
    const keepResidual = scan.comments.find((c) => c.text.includes('decides to keep'));
    const decisionsFile = join(dir, 'decisions.json');
    writeFileSync(
      decisionsFile,
      JSON.stringify([
        { id: removeResidual.id, verdict: 'REMOVE', reason: 'stale' },
        { id: keepResidual.id, verdict: 'KEEP', reason: 'useful' },
        { id: keepItem.id, verdict: 'REMOVE', reason: 'should be refused' },
      ])
    );

    // 4. `fix` defaults to --dry-run (file untouched!)
    const dryRun = runCli(['fix', '--root', dir, '--decisions', decisionsFile, '--json']);
    assert.equal(dryRun.status, 0);
    const dryJson = JSON.parse(dryRun.stdout);
    assert.equal(dryJson.mode, 'dry-run');
    assert.equal(dryJson.totalRemoved, 2); // R2_BANNER + adjudicated REMOVE
    assert.deepEqual(dryJson.skippedKeepOverrides, [keepItem.id]);
    assert.equal(readFileSync(fileA, 'utf8'), origSource, 'Dry-run must never modify files');

    // 5. `fix --write` modifies file safely with equivalence proof
    const writeArgs = ['fix', '--root', dir, '--decisions', decisionsFile, '--write', '--json'];
    if (REAL_TS_PATH) writeArgs.push('--ts', REAL_TS_PATH);
    const writeRun = runCli(writeArgs);
    assert.equal(writeRun.status, 0);
    const updated = readFileSync(fileA, 'utf8');
    assert.ok(updated.includes('INVARIANT: never remove this'), 'Tier-1 KEEP must remain');
    assert.ok(updated.includes('decides to keep'), 'Adjudicated KEEP must remain');
    assert.ok(!updated.includes('========'), 'Tier-2 REMOVE banner must be gone');
    assert.ok(!updated.includes('decides to remove'), 'Adjudicated REMOVE must be gone');

    // 6. `verify-diff --before --after`
    const beforeCopy = join(dir, 'before.ts');
    writeFileSync(beforeCopy, origSource);
    const vdFile = runCli(['verify-diff', '--before', beforeCopy, '--after', fileA, '--json']);
    assert.equal(vdFile.status, 0);
    assert.equal(JSON.parse(vdFile.stdout).ok, true);

    // 7. `verify-diff --root <dir> --git-diff`
    const vdGit = runCli(['verify-diff', '--root', dir, '--git-diff', '--json']);
    assert.equal(vdGit.status, 0);
    const vdGitJson = JSON.parse(vdGit.stdout);
    assert.equal(vdGitJson.ok, true);
    assert.equal(vdGitJson.filesVerified, 1);

    // Mutate code semantically and verify `--git-diff` catches it (exit 1)
    writeFileSync(fileA, updated.replace('return x + 1;', 'return x + 2;'));
    const vdGitFail = runCli(['verify-diff', '--root', dir, '--git-diff', '--json']);
    assert.equal(vdGitFail.status, 1);
    assert.equal(JSON.parse(vdGitFail.stdout).ok, false);
  });
});

// =============================================================================
// 8. EXTRA EDGE CASES: MULTI-LANG R5, LEXER FALLBACK PARITY, GLOBS & EXCLUDES
// =============================================================================

test('R5 commented-out code detects multi-line blocks without swallowing adjacent prose and works across languages', () => {
  const tsSrc = [
    '// Keep this explanation of why the old approach was retired',
    '// const total = items.reduce((acc, item) => {',
    '//   return acc + item.price;',
    '// }, 0);',
    'export const sum = 0;',
  ].join('\n');

  // Test in BOTH TS-AST mode AND zero-dependency lexer fallback mode!
  for (const tsImpl of REAL_TS ? [REAL_TS, null] : [null]) {
    const res = classifySingle(tsSrc, 'block.ts', tsImpl);
    assert.equal(res.length, 4);
    assert.equal(res[0].tier, TIER_AMBIGUOUS, 'Leading prose comment must NOT be swallowed into R5 block');
    assert.equal(res[1].rule, 'R5_COMMENTED_CODE');
    assert.equal(res[2].rule, 'R5_COMMENTED_CODE');
    assert.equal(res[3].rule, 'R5_COMMENTED_CODE');
  }

  // Non-JS/TS languages Stage 2B
  const pyRes = classifySingle('# def old_helper(x):\n# return x + 1\ndef new_helper(x):\n    return x\n', 'm.py');
  assert.equal(pyRes[0].rule, 'R5_COMMENTED_CODE');
  assert.equal(pyRes[1].rule, 'R5_COMMENTED_CODE');

  const sqlRes = classifySingle('-- SELECT id FROM old_users;\nSELECT id FROM users;\n', 'q.sql');
  assert.equal(sqlRes[0].rule, 'R5_COMMENTED_CODE');

  const cssRes = classifySingle('/* color: red; */\n.btn { color: blue; }\n', 'b.css');
  assert.equal(cssRes[0].rule, 'R5_COMMENTED_CODE');

  const htmlRes = classifySingle('<!-- <div class="old">removed</div> -->\n<div>live</div>\n', 'p.html');
  assert.equal(htmlRes[0].rule, 'R5_COMMENTED_CODE');

  const hclRes = classifySingle('# resource "aws_s3_bucket" "old" {\nresource "aws_s3_bucket" "new" {}\n', 'm.tf');
  assert.equal(hclRes[0].rule, 'R5_COMMENTED_CODE');

  const shRes = classifySingle('# export OLD_TOKEN=123\necho ok\n', 's.sh');
  assert.equal(shRes[0].rule, 'R5_COMMENTED_CODE');
});

test('CLI scan honors default excluded directories and --include / --exclude globs', () => {
  withTempDir('ch-globs-', (dir) => {
    mkdirSync(join(dir, 'src'), { recursive: true });
    mkdirSync(join(dir, 'node_modules/pkg'), { recursive: true });
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(join(dir, 'src/keep.ts'), '// ========\nexport const a = 1;\n');
    writeFileSync(join(dir, 'src/ignore.spec.ts'), '// ========\nexport const b = 2;\n');
    writeFileSync(join(dir, 'node_modules/pkg/index.js'), '// ========\nmodule.exports = 1;\n');
    writeFileSync(join(dir, 'dist/bundle.js'), '// ========\nvar c = 3;\n');

    const res = runCli([
      'scan',
      '--root', dir,
      '--include', 'src/**/*.ts',
      '--exclude', '**/*.spec.ts',
      '--json',
    ]);
    assert.equal(res.status, 0);
    const json = JSON.parse(res.stdout);
    assert.equal(json.filesScanned, 1);
    assert.equal(json.comments.length, 1);
    assert.equal(json.comments[0].file, 'src/keep.ts');
  });
});

// =============================================================================
// 9. SYMLINK CLI EXECUTION TEST
// =============================================================================

test('CLI prints output and exits 0 when invoked through a symlink', () => {
  withTempDir('ch-symlink-', (dir) => {
    const linkPath = join(dir, 'comment-hygiene-link.mjs');
    symlinkSync(CLI_PATH, linkPath);
    const sampleDir = join(dir, 'src');
    mkdirSync(sampleDir);
    writeFileSync(join(sampleDir, 'index.js'), '// INVARIANT: keep\nexport const v = 42;\n');

    const res = runCli(['scan', '--root', sampleDir, '--json'], linkPath);
    assert.equal(res.status, 0, `Expected exit 0 via symlink, stderr=${res.stderr}`);
    assert.ok(res.stdout.trim().length > 0, 'Expected non-empty stdout via symlink');
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.filesScanned, 1);
    assert.equal(parsed.totalComments, 1);
    assert.equal(parsed.comments[0].tier, TIER_KEEP);
  });
});
