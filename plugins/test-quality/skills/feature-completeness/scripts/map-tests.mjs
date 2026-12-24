#!/usr/bin/env node
// map-tests: map behavior-inventory items to existing tests and report the gap.
//
//   node map-tests.mjs --inventory inv.json --tests <file|dir...> [options]
//
// Options:
//   --repo <root>              repo root (default: the inventory's repo)
//   --spec <rules.json>        spec-only behaviors (Example Mapping rules) added to Expected
//   --hollow <scan.json>       hollow-test-scan output {tests:[{file,line,title,class,sub,flags}]}; items whose
//                              linked tests are all hollow become WEAK_GAP. Hollow = ECHO_ONLY, WEAK_ONLY,
//                              INERT, or flag MOCKS_SUT; for tier 0/1 items also INTERACTION_ONLY/forwarded
//   --contract <file>          an existing behavior contract: its claims count as MAPPED, its exclusions
//                              and knownGaps are subtracted from the gap
//   --json <file>              write the full mapping JSON
//   --emit-contract <file>     write a behavior-contract skeleton (<name>.contract.json) plus its item
//                              manifest (<name>.inventory.txt) next to it
//   --feature <name>           feature name for the contract (default: the inventory module)
//   --runner jest|vitest       runner block of the emitted contract (default jest)
//   --tier <n>                 only report items with tier <= n (the JSON keeps everything)
//   --config <file.json>       vocabulary override (integration-test markers), same file as behavior-inventory
//
// Markdown gap report on stdout. Status per item:
//   MAPPED     a test title carries [claim:<item id>] (or a contract claim covers the item)
//   CANDIDATE  a heuristic match with the oracle this item needs; open the test and confirm, then tag it
//   UNMAPPED   no test, or only tests that touch the code without the oracle or at the wrong level
//   WEAK_GAP   mapped or candidate, but every linked test is hollow per hollow-test-scan
// Exit codes: 0 report written (gaps are data, not an error), 2 setup error.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SetupError, TIER_LABEL, clip, idPart, loadTypescript, one, parseArgs, polarityOf, readJson, relTo, runMain, walkFiles, writeOut } from './lib/common.mjs';
import { DEFAULT_CONFIG, EXCEPTION_STATUS, loadConfig } from './lib/config.mjs';

// hollow-test-scan classes that cannot map an item. MOCKS_SUT is a flag (the unit under test is itself
// mocked), never a class. INTERACTION_ONLY/forwarded ("the collaborator got the id I passed") ranks below
// ECHO_ONLY (hollow-test-scan classes.md): it cannot show that a where clause, a permission or an amount is
// right, so it is hollow for tier 0/1 items; for tier 2/3 it stays a reading list (low precision).
const WEAK_CLASSES = new Set(['ECHO_ONLY', 'WEAK_ONLY', 'INERT']);
export function isHollow(h, tier) {
  if (!h) return false;
  if (WEAK_CLASSES.has(h.class) || (h.flags ?? []).includes('MOCKS_SUT')) return true;
  return tier <= 1 && h.class === 'INTERACTION_ONLY' && h.sub === 'forwarded';
}
const hollowLabel = (h) => (h ? `${h.class}${h.sub ? `/${h.sub}` : ''}${(h.flags ?? []).includes('MOCKS_SUT') ? '+MOCKS_SUT' : ''}` : undefined);
const TEST_FILE = /\.(spec|test|e2e-spec)\.(ts|tsx|js|mjs)$/;
const VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'del']);
const NOT_SUT = new Set(['expect', 'jest', 'vi', 'describe', 'it', 'test', 'Promise', 'Object', 'Array', 'JSON', 'Math', 'console', 'Date', 'String', 'Number', 'request', 'supertest']);

// ---------------------------------------------------------------- test parsing
export function parseTests({ ts, repo, paths, config = DEFAULT_CONFIG }) {
  const files = paths.flatMap((p) => walkFiles(path.resolve(repo, p))).filter((f) => TEST_FILE.test(f));
  const integFile = new RegExp(config.integrationFilePattern);
  const integText = new RegExp(config.integrationTextPattern);
  const tests = [];
  for (const f of [...new Set(files)]) {
    const text = fs.readFileSync(f, 'utf8');
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const file = relTo(repo, f);
    const integration = integFile.test(`/${file}`) || integText.test(text);
    // file-wide string constants and path builders (const real = '/x'; const ping = (id) => `/x/${id}`)
    const consts = new Map();
    const strOf = (i) => {
      if (!i) return null;
      if (ts.isStringLiteral(i) || ts.isNoSubstitutionTemplateLiteral(i)) return i.text;
      if (ts.isTemplateExpression(i)) return i.head.text + i.templateSpans.map((x) => `x${x.literal.text}`).join('');
      return null;
    };
    const cv = (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
        let i = n.initializer;
        if (ts.isArrowFunction(i) && !ts.isBlock(i.body)) i = i.body;
        const s = strOf(i);
        if (s !== null) consts.set(n.name.text, s);
      }
      ts.forEachChild(n, cv);
    };
    cv(sf);
    const pathOf = (a) => {
      if (!a) return null;
      const s = strOf(a);
      if (s !== null) return s;
      if (ts.isIdentifier(a) && consts.has(a.text)) return consts.get(a.text);
      if (ts.isCallExpression(a) && ts.isIdentifier(a.expression) && consts.has(a.expression.text)) return consts.get(a.expression.text);
      if (ts.isBinaryExpression(a)) return (pathOf(a.left) ?? '') + (pathOf(a.right) ?? 'x');
      return null;
    };
    const titleOf = (n) => strOf(n) ?? n.getText(sf);
    const testFn = (call) => {
      // it(title, fn) | it.each(table)(title, fn) | it.only / it.skip / test.concurrent
      let callee = call.expression;
      let skipped = false;
      if (ts.isCallExpression(callee)) callee = callee.expression; // .each(table)
      if (ts.isPropertyAccessExpression(callee)) {
        if (['skip', 'todo'].includes(callee.name.text)) skipped = true;
        if (callee.name.text === 'each' && ts.isPropertyAccessExpression(callee.expression)) callee = callee.expression;
        callee = ts.isPropertyAccessExpression(callee) ? callee.expression : callee;
      }
      if (!ts.isIdentifier(callee)) return null;
      const name = callee.text;
      if (['xit', 'xtest', 'xdescribe'].includes(name)) skipped = true;
      const base = name.replace(/^x/, '');
      if (!['it', 'test', 'describe'].includes(base)) return null;
      return { kind: base === 'describe' ? 'describe' : 'test', skipped };
    };
    const visit = (n, suite, suiteSkipped) => {
      if (ts.isCallExpression(n) && n.arguments.length >= 2) {
        const tf = testFn(n);
        if (tf) {
          const title = titleOf(n.arguments[0]);
          const fn = n.arguments[1];
          if (tf.kind === 'describe') { ts.forEachChild(fn, (c) => visit(c, [...suite, title], suiteSkipped || tf.skipped)); return; }
          tests.push(analyzeTest({ ts, sf, file, title: [...suite, title].join(' > '), fn, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, integration, fileText: text, pathOf, skipped: suiteSkipped || tf.skipped }));
          return;
        }
      }
      ts.forEachChild(n, (c) => visit(c, suite, suiteSkipped));
    };
    visit(sf, [], false);
  }
  return tests;
}

function analyzeTest({ ts, sf, file, title, fn, line, integration, fileText, pathOf, skipped }) {
  const body = fn.getText(sf);
  const calls = new Map(); // method -> count
  const http = [];
  const v = (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const m = n.expression.name.text;
      const recv = n.expression.expression;
      const recvName = ts.isIdentifier(recv) ? recv.text : ts.isPropertyAccessExpression(recv) ? recv.name.text : '';
      if (!NOT_SUT.has(recvName) && !/^(mock|to[A-Z]|not$|resolves$|rejects$)/.test(m)) calls.set(m, (calls.get(m) ?? 0) + 1);
      if (VERBS.has(m.toLowerCase())) { const p = pathOf(n.arguments[0]); if (p && p.startsWith('/')) http.push(`${m.toUpperCase() === 'DEL' ? 'DELETE' : m.toUpperCase()} ${p}`); }
    } else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && VERBS.has(n.expression.text.toLowerCase())) {
      const p = pathOf(n.arguments[0]);
      if (p && p.startsWith('/')) http.push(`${n.expression.text.toUpperCase()} ${p}`);
    }
    ts.forEachChild(n, v);
  };
  v(fn);
  const statuses = new Set();
  for (const m of body.matchAll(/(?:\.expect\(\s*|status(?:Code)?\)?\s*\)?\.(?:toBe|toEqual|toStrictEqual)\(\s*|toHaveProperty\(\s*['"]status(?:Code)?['"]\s*,\s*)(\d{3})/g)) statuses.add(m[1]);
  for (const m of body.matchAll(/(?:\.expect\(|\.toBe\(|toHaveProperty\([^,]+,\s*)HttpStatus\.(\w+)/g)) statuses.add(HTTP_STATUS_NAMES[m[1]] ?? m[1]);
  if (/toBeGreaterThanOrEqual\(\s*200\s*\)/.test(body) && /toBeLessThan\(\s*300\s*\)/.test(body)) statuses.add('2xx');
  const throws = new Set();
  for (const m of body.matchAll(/(?:toThrow(?:Error)?|toBeInstanceOf|toThrowErrorMatchingInlineSnapshot)\(\s*(\w+)/g)) throws.add(m[1]);
  for (const m of body.matchAll(/name:\s*['"](\w+(?:Exception|Error))['"]/g)) throws.add(m[1]);
  return {
    file, line, title, skipped, integration, body,
    calls: Object.fromEntries(calls),
    http: [...new Set(http)],
    statuses: [...statuses],
    throws: [...throws],
    claims: [...title.matchAll(/\[claim:([^\]\s]+)\]/g)].map((x) => x[1]),
    fileText,
  };
}

const HTTP_STATUS_NAMES = { OK: '200', CREATED: '201', ACCEPTED: '202', NO_CONTENT: '204', BAD_REQUEST: '400', UNAUTHORIZED: '401', FORBIDDEN: '403', NOT_FOUND: '404', CONFLICT: '409', UNPROCESSABLE_ENTITY: '422' };

// ---------------------------------------------------------------- matching
const routeMatcher = (route) => {
  const [verb, p] = route.split(' ');
  const rx = new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z_]\w*/g, '[^/]+')}/?(\\?.*)?$`);
  return (h) => {
    const sp = h.indexOf(' ');
    return h.slice(0, sp) === verb && rx.test(h.slice(sp + 1));
  };
};

function expectedStatuses(item) {
  const d = item.detail ?? '';
  if (item.kind === 'input') return ['400', '422'];
  if (d === 'unauthenticated') return ['401'];
  if (/reject-unsigned/.test(d)) return ['400', '401', '403'];
  if (/step-up/.test(d)) return ['401', '403', '428'];
  if (/^deny|out-of-scope|object-org-binding|other-user|non-admin|:deny$/.test(d)) return ['403', '404'];
  if (/^status:/.test(d)) { const code = HTTP_STATUS_NAMES[d.split(':')[1].replace(/^HttpStatus\./, '')] ?? d.split(':')[1]; return [code]; }
  if (item.kind === 'secret') return null;
  return ['2xx', '200', '201', '202', '204'];
}

const OTHER_TENANT = new RegExp(DEFAULT_CONFIG.otherTenantPattern);
const TWICE = /(twice|again|duplicate|replay|idempot|already|redeliver|second delivery|same event|same message)/i;

/**
 * Classifies every test linked to one item: strong (has the oracle this item needs), touches (exercises
 * the code without that oracle), wrong-level (a unit test for an HTTP or SQL behavior).
 */
function candidatesFor(item, tests, ctx) {
  const [cls, method] = (item.owner ?? '').split('.');
  const methods = [method, ...(item.reachedFrom ?? [])].filter(Boolean);
  const mentions = (t, name) => name && t.fileText.includes(name);
  // the test file must use the owner class as its subject (constructed, resolved, typed or named after it),
  // not merely import it as a collaborator of another class that has a method of the same name
  const srcStemOf = (f) => path.basename(f ?? '').replace(/\.(tsx?|mjs|js)$/, '');
  const sutRe = cls ? new RegExp(`new\\s+${cls}\\s*[(<]|\\.(get|resolve)\\(\\s*${cls}\\b|:\\s*${cls}\\b|<${cls}>`) : null;
  const usesAsSut = (t) => {
    const key = `${t.file}|${cls}|${item.file}`;
    if (!ctx.sutCache.has(key)) ctx.sutCache.set(key, mentions(t, cls) && (sutRe.test(t.fileText) || path.basename(t.file).startsWith(`${srcStemOf(item.file)}.`)));
    return ctx.sutCache.get(key);
  };
  const callsOwner = (t) => methods.some((m) => t.calls[m]) && usesAsSut(t);
  const out = [];
  const push = (t, strength, why) => out.push({ t, strength, why });

  // Routes reachable from this item (its own route, or routes whose handler calls this service method).
  const routes = item.route ? [item.route] : (ctx.routesByServiceMethod.get(item.owner) ?? []).concat(...(item.reachedFrom ?? []).map((m) => ctx.routesByServiceMethod.get(`${cls}.${m}`) ?? []));
  const viaHttp = routes.length ? tests.filter((t) => t.http.some((h) => routes.some((r) => routeMatcher(r)(h)))) : [];

  switch (item.kind) {
    case 'route': case 'authz': case 'guard': case 'input': case 'tenant': case 'secret': case 'idempotency': {
      if (item.route || (['tenant', 'secret', 'idempotency'].includes(item.kind) && viaHttp.length)) {
        const want = item.route ? expectedStatuses(item) : item.kind === 'tenant' ? ['403', '404', '2xx', '200'] : null;
        const paramName = item.kind === 'input' && /^(Param|Query|query):/.test(item.detail) ? item.detail.split(':')[1] : null;
        for (const t of viaHttp) {
          const statusOk = !want || t.statuses.some((s) => want.includes(s));
          let strong = statusOk;
          if (paramName) strong = statusOk && (new RegExp(`\\b${paramName}\\b|uuid|malformed|invalid`, 'i').test(t.title));
          if (item.kind === 'tenant') strong = statusOk && OTHER_TENANT.test(`${t.title}\n${t.body}`);
          if (item.kind === 'idempotency') strong = TWICE.test(t.title) || t.http.length > 1;
          if (item.kind === 'secret') strong = /not\.toHaveProperty|toBeUndefined|\*\*\*\*/.test(t.body);
          push(t, strong ? 'strong' : 'touches', strong ? `HTTP ${routes[0]}${want ? ` expecting ${want.join('/')}` : ''}` : `HTTP ${routes[0]} without the ${want ? want.join('/') : 'expected'} oracle`);
        }
        if (item.route) {
          const ctrlMethod = item.owner.split('.')[1];
          for (const t of tests) if (!viaHttp.includes(t) && mentions(t, cls) && t.calls[ctrlMethod]) push(t, 'wrong-level', 'unit test calls the controller method directly (guards, pipes and serialization never run)');
          break;
        }
      }
      // service-level tenant / authz checks / idempotency / secrets
      for (const t of tests) {
        if (viaHttp.includes(t) || !callsOwner(t)) continue;
        if (item.kind === 'tenant') {
          if (!t.integration) push(t, 'wrong-level', 'unit test with a mocked repository cannot see the where clause');
          else push(t, OTHER_TENANT.test(`${t.title}\n${t.body}`) ? 'strong' : 'touches', 'integration test; other tenant seeded?');
        } else if (item.kind === 'authz') {
          push(t, /(forbid|denied|deny|refus|without (the )?permission|not allowed|no permission|unauthori|not accessible|cannot access|403)/i.test(t.title) || /ForbiddenException|\b403\b/.test(t.body) ? 'strong' : 'touches', 'in-service check');
        } else if (item.kind === 'idempotency') {
          push(t, TWICE.test(t.title) || Object.values(t.calls).some((c) => c > 1 && methods.some((m) => t.calls[m] > 1)) ? 'strong' : 'touches', 'delivery handler');
        } else if (item.kind === 'secret') {
          push(t, item.field && new RegExp(`not\\.toHaveProperty\\(\\s*['"]${item.field}`).test(t.body) ? 'strong' : 'touches', 'response field');
        }
      }
      if (item.kind === 'secret' && item.dto) for (const t of tests) if (mentions(t, item.dto) && t.body.includes(item.field) && /not\.toHaveProperty|toBeUndefined|\*\*\*\*|mask/i.test(t.body)) push(t, 'strong', 'DTO test asserts absence/masking');
      break;
    }
    case 'throw': {
      const status = EXCEPTION_STATUS[item.exception];
      const msgHead = item.message ? item.message.slice(0, 24) : null;
      for (const t of tests) {
        if (callsOwner(t)) {
          const byClass = t.throws.includes(item.exception);
          const byMsg = msgHead && msgHead.length >= 8 && t.body.includes(msgHead);
          const siblings = ctx.throwSiblings.get(`${item.owner}#${item.exception}`) ?? 1;
          if (byMsg) push(t, 'strong', 'asserts the message');
          else if (byClass && siblings > 1) push(t, 'ambiguous', `asserts ${item.exception}, but ${siblings} sites in ${method} throw it: confirm which one by message or a control`);
          else if (byClass) push(t, 'strong', `asserts ${item.exception}`);
          else push(t, 'touches', 'calls the method but asserts no matching refusal');
        } else if (viaHttp.includes(t)) {
          const byMsg = msgHead && msgHead.length >= 8 && t.body.includes(msgHead);
          push(t, byMsg && status && t.statuses.includes(String(status)) ? 'strong' : 'touches', `HTTP${status ? ` expecting ${status}` : ''}${byMsg ? ' and the message' : ' without the message (other refusals share the status)'}`);
        }
      }
      break;
    }
    case 'dto': {
      const values = item.boundaryValues ?? [];
      const hasBoundary = (t) => !values.length || values.some((n) => new RegExp(`(^|[^\\d.])${n.replace('.', '\\.')}(?![\\d.])`).test(t.body));
      const polarityOk = (t) => {
        if (item.polarity === 'reject') return /(reject|invalid|fail|error|400|too (long|short|large|small|many|few)|exceed|over|under|below|above|not allowed|refus|must|outside|unknown|wrong)/i.test(t.title);
        if (item.polarity === 'accept') return /(accept|valid|allow|ok\b|pass|succeed|at the (limit|bound)|exactly|maximum|minimum|each|every)/i.test(t.title) || /not\.toContain|toHaveLength\(0\)|toEqual\(\[\]\)/.test(t.body);
        return true;
      };
      const membersOk = (t) => !item.enumMembers || item.polarity !== 'accept' || item.enumMembers.every((m) => t.body.includes(m));
      for (const t of tests) {
        if (!(mentions(t, item.dto) && new RegExp(`\\b${item.field}\\b`).test(t.body))) continue;
        const asserted = new RegExp(`\\b${item.field}\\b`, 'i').test(t.title) || new RegExp(`expect\\(.*['"\`]${item.field}['"\`]|${item.field}['"\`]?\\s*\\)?\\.?\\s*\\)?\\.(not\\.)?to`).test(t.body);
        const ok = asserted && hasBoundary(t) && polarityOk(t) && membersOk(t);
        push(t, ok ? 'strong' : 'touches', ok ? 'DTO test on this field and partition' : `mentions ${item.field} without this ${values.length ? 'boundary value' : 'partition'}`);
      }
      for (const r of item.usedBy ?? []) {
        for (const t of tests) {
          if (!t.http.some((h) => routeMatcher(r)(h)) || !t.body.includes(item.field)) continue;
          const ok = hasBoundary(t) && (item.polarity === 'reject' ? t.statuses.includes('400') : t.statuses.some((s) => s.startsWith('2'))) && membersOk(t);
          push(t, ok ? 'strong' : 'touches', `HTTP ${r} on ${item.field}`);
        }
      }
      break;
    }
    case 'write': case 'transaction': {
      for (const t of tests) {
        if (callsOwner(t)) push(t, t.integration ? 'strong' : 'wrong-level', t.integration ? 'integration test' : 'mocked repository: writes and rollbacks are invisible');
      }
      for (const t of viaHttp) if (t.integration) push(t, !t.statuses.length || t.statuses.some((x) => x.startsWith('2')) ? 'strong' : 'touches', 'HTTP integration test');
      break;
    }
    case 'effect': {
      // the double may be the method itself (stripe.refunds.create) or an alias (refundsCreate, sqsSend)
      const segs = (item.detail ?? '').split(':')[0].split('.');
      const op = segs.pop();
      const cap = (x) => (x ? x[0].toUpperCase() + x.slice(1) : '');
      const names = [...new Set([op, `${segs[segs.length - 1] ?? ''}${cap(op)}`, segs.join('') + cap(op)])].filter(Boolean);
      const called = new RegExp(`expect\\(\\s*[\\w.]*\\b(${names.join('|')})\\s*\\)\\s*\\.(not\\.)?toHaveBeenCalled`);
      // or a recording fake of the receiver (cardLedger.post.mock.calls, fakeSqs.sent, ledger.entries)
      const recvBase = (segs[0] ?? '').replace(/(Service|Client|Adapter|Gateway|Port)$/, '');
      const recorded = recvBase.length > 3 ? new RegExp(`\\b${recvBase}\\w*(\\.\\w+)*\\.(mock\\.calls|entries|sent|calls|messages|published|emitted)\\b|expect\\(\\s*${recvBase}\\w*[\\w.]*\\)\\s*\\.(not\\.)?toHaveBeenCalled`) : null;
      for (const t of tests) {
        if (!callsOwner(t)) continue;
        const ok = called.test(t.body) || (recorded && recorded.test(t.body));
        push(t, ok ? 'strong' : 'touches', ok ? `asserts the outgoing ${segs.concat(op).join('.')} (or its recording fake)` : `outgoing ${segs.concat(op).join('.')} not asserted`);
      }
      break;
    }
    case 'state': {
      const member = (item.target ?? '').split('.').pop();
      for (const t of tests) if (callsOwner(t) || viaHttp.includes(t)) push(t, member && t.body.includes(member) ? 'strong' : 'touches', `target ${member}`);
      break;
    }
    case 'switch': {
      const label = (item.detail ?? '').split('=').pop();
      const member = label.split('.').pop();
      for (const t of tests) if (callsOwner(t)) push(t, label === 'default' || t.body.includes(member) ? 'strong' : 'touches', `case ${label}`);
      break;
    }
    case 'branch': case 'handler': {
      for (const t of tests) if (callsOwner(t) || viaHttp.includes(t)) push(t, 'touches', 'exercises the method; which outcome needs coverage or a control');
      break;
    }
    case 'spec': break; // tag only
    default: {
      // frontend kinds: owner (component/function) mentioned, and a keyword of the detail in the test
      const words = (item.detail ?? '').split(/[:=()!&|.?,<>/~_\s-]+/).filter((w) => w.length > 3 && !/^(allow|deny|request|accept|reject|custom|canActivate|canMatch|canActivateChild|state|status|params|pathname|true|false|null|item|push|navigate|replace|default|input|output|submit|blocked|while|invalid|required|maxLength|minLength|pattern|api|orgs|orgId)$/i.test(w));
      const srcStem = path.basename(item.file ?? '').replace(/\.(tsx?|html)$/, '');
      const stemWords = new Set(srcStem.toLowerCase().split(/[.-]/));
      for (let i = words.length - 1; i >= 0; i--) if (stemWords.has(words[i].toLowerCase()) || stemWords.has(words[i].toLowerCase().replace(/s$/, ''))) words.splice(i, 1);
      for (const t of tests) {
        if (!mentions(t, cls) && !path.basename(t.file).startsWith(`${srcStem}.`)) continue;
        push(t, words.some((w) => `${t.title}\n${t.body}`.includes(w)) ? 'strong' : 'touches', words.length ? `frontend test mentioning ${words.join('/')}` : 'frontend test of this owner');
      }
    }
  }
  return out.filter((c) => !c.t.skipped);
}

const LENIENT = new Set(['branch', 'handler']); // decision items: any exercising test is a candidate; coverage or a control decides

// ---------------------------------------------------------------- main mapping
export function mapInventory({ inventory, tests, hollow, contract, specRules }) {
  const items = inventory.items.filter((i) => i.kind !== 'finding');
  if (specRules) {
    for (const r of specRules.rules ?? []) {
      items.push({ id: `spec:${idPart(r.id)}`, kind: 'spec', tier: r.tier ?? 1, level: r.level ?? 'any', technique: 'Example Mapping: rule with examples', demand: r.rule, minTests: r.examples ?? [], questions: r.questions ?? [] });
    }
  }
  const routesByServiceMethod = new Map();
  for (const i of inventory.items) for (const sc of i.serviceCalls ?? []) if (i.kind === 'route' && i.detail === 'happy') routesByServiceMethod.set(sc, [...new Set([...(routesByServiceMethod.get(sc) ?? []), i.route])]);
  const throwSiblings = new Map();
  for (const i of inventory.items) if (i.kind === 'throw') throwSiblings.set(`${i.owner}#${i.exception}`, (throwSiblings.get(`${i.owner}#${i.exception}`) ?? 0) + 1);
  const ctx = { routesByServiceMethod, throwSiblings, sutCache: new Map() };

  const hollowIndex = new Map();
  for (const h of hollow?.tests ?? []) {
    const f = String(h.file).replace(/\\/g, '/');
    hollowIndex.set(`${f}:${h.line}`, h);
    hollowIndex.set(`${f}::${h.title}`, h);
  }
  const hollowOf = (t) => {
    const keys = [`${t.file}:${t.line}`, `${t.file}::${t.title}`, `${t.file}::${t.title.split(' > ').pop()}`];
    for (const k of keys) if (hollowIndex.has(k)) return hollowIndex.get(k);
    for (const k of keys) for (const [hk, hv] of hollowIndex) if (hk.endsWith(`/${k}`)) return hv; // absolute paths in the scan
    return null;
  };

  const contractClaims = new Map(); // inventory id -> claim
  const registry = new Map(); // inventory id -> 'exclusion' | 'knownGap'
  if (contract) {
    for (const c of contract.claims ?? []) for (const cov of c.covers ?? []) contractClaims.set(cov.replace(/^inventory:/, ''), c);
    for (const e of contract.exclusions ?? []) registry.set(e.item.replace(/^inventory:/, ''), { kind: 'EXCLUDED', reason: e.reason });
    for (const e of contract.knownGaps ?? []) registry.set(e.item.replace(/^inventory:/, ''), { kind: 'KNOWN_GAP', reason: e.reason });
  }

  const allIds = new Set(items.map((i) => i.id));
  const contractIds = new Set((contract?.claims ?? []).map((c) => c.id));
  const staleTags = [];
  for (const t of tests) for (const c of t.claims) if (!allIds.has(c) && !contractIds.has(c)) staleTags.push({ tag: c, file: t.file, line: t.line });

  const results = [];
  for (const it of items) {
    const tagged = tests.filter((t) => t.claims.includes(it.id) || (contractClaims.has(it.id) && t.claims.includes(contractClaims.get(it.id).id)));
    let status;
    let linked;
    let nearMisses = [];
    if (tagged.length) { status = 'MAPPED'; linked = tagged.map((t) => ({ t, strength: 'tag', why: 'claim tag' })); }
    else {
      const cands = candidatesFor(it, tests, ctx);
      const strong = cands.filter((c) => c.strength === 'strong');
      const touches = cands.filter((c) => c.strength === 'touches');
      const wrong = cands.filter((c) => c.strength === 'wrong-level');
      const ambiguous = cands.filter((c) => c.strength === 'ambiguous');
      if (strong.length || ambiguous.length || (LENIENT.has(it.kind) && touches.length)) { status = 'CANDIDATE'; linked = strong.length ? strong : ambiguous.length ? ambiguous : touches; }
      else { status = 'UNMAPPED'; linked = []; nearMisses = [...touches, ...wrong]; }
    }
    if (linked.length && hollow) {
      const hs = linked.map((c) => { const h = hollowOf(c.t); c.hollowClass = h?.class; c.hollow = hollowLabel(h); return h; });
      if (hs.every((h) => isHollow(h, it.tier))) status = 'WEAK_GAP';
    }
    const reg = registry.get(it.id);
    const view = (c) => ({ file: c.t.file, line: c.t.line, title: clip(c.t.title, 160), strength: c.strength, why: c.why, hollowClass: c.hollowClass, hollow: c.hollow });
    results.push({
      id: it.id, kind: it.kind, tier: it.tier, level: it.level, route: it.route, status, registry: reg?.kind, registryReason: reg?.reason,
      technique: it.technique, demand: it.demand, minTests: it.minTests, questions: it.questions,
      tests: dedupe(linked.map(view)).slice(0, 5), nearMisses: dedupe(nearMisses.map(view)).slice(0, 3),
    });
  }
  const findings = inventory.items.filter((i) => i.kind === 'finding').map((i) => ({ id: i.id, tier: i.tier, demand: i.demand }));
  return { results, staleTags, findings, summary: summarize(results) };
}

const dedupe = (list) => { const s = new Set(); return list.filter((x) => { const k = `${x.file}:${x.line}`; if (s.has(k)) return false; s.add(k); return true; }); };

function summarize(results) {
  const byStatus = {}; const byTier = {};
  for (const r of results) {
    const s = r.registry ?? r.status;
    byStatus[s] = (byStatus[s] ?? 0) + 1;
    byTier[r.tier] = byTier[r.tier] ?? {};
    byTier[r.tier][s] = (byTier[r.tier][s] ?? 0) + 1;
  }
  const expected = results.length;
  const mapped = results.filter((r) => !r.registry && r.status === 'MAPPED').length;
  const excluded = results.filter((r) => r.registry === 'EXCLUDED').length;
  const known = results.filter((r) => r.registry === 'KNOWN_GAP').length;
  return { byStatus, byTier, equation: { expected, mapped, excluded, knownGaps: known, gap: expected - mapped - excluded - known } };
}

// ---------------------------------------------------------------- reports
export function renderMarkdown(inv, mapping, { maxTier = 3, testsScanned }) {
  const { results, summary, staleTags, findings } = mapping;
  const e = summary.equation;
  const out = [];
  out.push(`# Feature completeness: ${inv.scope?.modules?.join(', ') || inv.scope?.files?.join(', ') || inv.repo}`, '');
  out.push(`Gap = Expected \\ Mapped \\ Exclusions \\ KnownGaps = ${e.expected} - ${e.mapped} - ${e.excluded} - ${e.knownGaps} = **${e.gap}**`, '');
  out.push(`${testsScanned} tests scanned. MAPPED needs a \`[claim:<id>]\` tag; CANDIDATE is a heuristic match to confirm by reading the test; WEAK_GAP means every linked test is hollow.`, '');
  const statuses = ['MAPPED', 'CANDIDATE', 'WEAK_GAP', 'UNMAPPED', 'EXCLUDED', 'KNOWN_GAP'];
  out.push(`| tier | ${statuses.join(' | ')} |`, `|---|${statuses.map(() => '---').join('|')}|`);
  for (const t of [0, 1, 2, 3]) if (summary.byTier[t]) out.push(`| ${TIER_LABEL[t]} | ${statuses.map((s) => summary.byTier[t][s] ?? 0).join(' | ')} |`);
  out.push('');
  for (const t of [0, 1, 2, 3]) {
    if (t > maxTier) continue;
    const tierItems = results.filter((r) => r.tier === t && !r.registry);
    const gaps = tierItems.filter((r) => r.status === 'UNMAPPED' || r.status === 'WEAK_GAP');
    const cands = tierItems.filter((r) => r.status === 'CANDIDATE');
    if (!gaps.length && !cands.length) continue;
    out.push(`## ${TIER_LABEL[t]}`, '');
    if (gaps.length) {
      out.push(`### Gaps (${gaps.length})`, '');
      for (const r of gaps) {
        out.push(`- ${r.status === 'WEAK_GAP' ? '**WEAK_GAP** ' : ''}\`${r.id}\` (${r.level}${r.route ? `, ${r.route}` : ''}): ${r.demand}`);
        out.push(`  - technique: ${r.technique}; minimum: ${(r.minTests ?? []).join('; ') || 'see demand'}`);
        for (const n of r.status === 'WEAK_GAP' ? r.tests : r.nearMisses) out.push(`  - ${r.status === 'WEAK_GAP' ? `hollow (${n.hollow ?? n.hollowClass})` : `near miss (${n.strength})`}: ${n.file}:${n.line} "${clip(n.title, 90)}"${n.why ? `, ${n.why}` : ''}`);
      }
      out.push('');
    }
    if (cands.length) {
      out.push(`### Candidates to confirm and tag (${cands.length})`, '');
      for (const r of cands) out.push(`- \`${r.id}\`: ${r.tests.map((c) => `${c.file}:${c.line} (${c.why})`).join('; ')}`);
      out.push('');
    }
  }
  const specOpen = results.filter((r) => r.kind === 'spec' && (r.questions?.length || !r.minTests?.length));
  if (specOpen.length) {
    out.push(`## Spec rules not ready (${specOpen.length})`, '', 'A rule with an open question or without an example is not complete, whatever its status:', '');
    for (const r of specOpen) {
      out.push(`- \`${r.id}\` (${r.status}): ${r.demand}`);
      if (!r.minTests?.length) out.push('  - rule without an example');
      for (const q of r.questions ?? []) out.push(`  - open question: ${q}`);
    }
    out.push('');
  }
  if (findings.length) {
    out.push(`## Static findings (${findings.length})`, '');
    for (const f of findings) out.push(`- \`${f.id}\`: ${f.demand}`);
    out.push('');
  }
  if (staleTags.length) {
    out.push(`## Stale claim tags (${staleTags.length})`, '', 'These tests carry a `[claim:...]` that no inventory item or contract claim defines (renamed or deleted code, or a typo):', '');
    for (const s of staleTags) out.push(`- \`${s.tag}\` at ${s.file}:${s.line}`);
    out.push('');
  }
  return out.join('\n');
}

const RUNNERS = {
  jest: { run: ['node', 'node_modules/jest/bin/jest.js', '--json', '--outputFile={report}', '--runTestsByPath', '{files}'], filter: ['-t', '{pattern}'] },
  vitest: { run: ['node', 'node_modules/vitest/vitest.mjs', 'run', '--reporter=json', '--outputFile={report}', '{files}'], filter: ['-t', '{pattern}'] },
};

/**
 * Builds a behavior-contract skeleton. The inventory ids become a regex dimension over a manifest file
 * (one id per line) so `check` sees exactly the items mapped here; regenerate the manifest in CI with
 * `behavior-inventory --check-ids` to catch drift. Tagged items become claims whose control is a TODO
 * waiver (counted in ceilings.waivedControls); everything else becomes a known gap with its ceiling.
 */
export function buildContract({ inv, mapping, contractPath, feature, runner = 'jest', repo }) {
  const manifestPath = contractPath.replace(/\.contract\.json$/, '').replace(/\.json$/, '') + '.inventory.txt';
  const contractDir = path.dirname(path.resolve(contractPath));
  const manifestRel = relTo(repo, path.resolve(manifestPath));
  if (manifestRel.startsWith('..')) throw new SetupError('--emit-contract must be inside the repo (the contract reads its manifest relative to the repo root)');
  const ids = mapping.results.map((r) => r.id).sort();
  const exclusions = [];
  const claims = [];
  const knownGaps = [];
  for (const r of mapping.results) {
    if (r.registry === 'EXCLUDED') { exclusions.push({ item: `inventory:${r.id}`, reason: r.registryReason }); continue; }
    if (r.registry === 'KNOWN_GAP' && r.status !== 'MAPPED') { knownGaps.push({ item: `inventory:${r.id}`, reason: r.registryReason }); continue; }
    if (r.status === 'MAPPED' || (r.status === 'WEAK_GAP' && r.tests.some((t) => t.strength === 'tag'))) {
      claims.push({
        id: r.id,
        polarity: polarityOf({ kind: r.kind, detail: r.id.split('#').slice(2).join('#') }),
        statement: r.demand,
        covers: [`inventory:${r.id}`],
        proof: { runner, file: r.tests.find((t) => t.strength === 'tag')?.file ?? r.tests[0].file },
        control: { waived: `TODO: write the control (file, find, replace) that removes this behavior; technique: ${r.technique}` },
      });
    } else {
      knownGaps.push({ item: `inventory:${r.id}`, reason: `${r.status} (tier ${r.tier}, ${r.level}): ${clip(r.demand, 180)}${r.tests[0] ? `; candidate ${r.tests[0].file}:${r.tests[0].line}` : ''}` });
    }
  }
  const contract = {
    feature: feature ?? (inv.scope?.modules?.[0] ?? 'feature').split('/').pop(),
    root: toPosixRel(contractDir, repo) || '.',
    dimensions: [{
      id: 'inventory',
      extractor: 'regex',
      files: [manifestRel],
      pattern: '^([a-z][\\w-]*:\\S+)$',
      template: '$1',
      minCount: Math.max(1, Math.floor(ids.length * 0.9)),
      canary: ids[0],
    }],
    runners: { [runner]: RUNNERS[runner] },
    rules: [],
    claims,
    exclusions,
    knownGaps,
    pendingClaims: [],
    ceilings: { knownGaps: knownGaps.length, waivedControls: claims.length, pendingClaims: 0 },
  };
  const manifest = `${ids.join('\n')}\n`;
  return { contract, manifest, manifestPath };
}

const toPosixRel = (from, to) => path.relative(from, to).split(path.sep).join('/');

async function main(argv) {
  const args = parseArgs(argv, { booleans: ['help'] });
  if (args.help || !args.inventory || !args.tests) {
    console.error(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1).filter((l, i, a) => a.slice(0, i + 1).every((x) => x.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return args.help ? 0 : 2;
  }
  const inv = readJson(one(args, 'inventory'));
  if (!Array.isArray(inv.items) || !inv.items.length) throw new SetupError('inventory has no items');
  const repo = path.resolve(one(args, 'repo') ?? inv.repo);
  const ts = loadTypescript(repo);
  const tests = parseTests({ ts, repo, paths: args.tests, config: loadConfig(one(args, 'config')) });
  if (!tests.length) throw new SetupError('no tests found under --tests (looked for *.spec|test|e2e-spec files)');
  const hollow = one(args, 'hollow') ? readJson(one(args, 'hollow')) : null;
  if (hollow && !Array.isArray(hollow.tests)) throw new SetupError('--hollow must be hollow-test-scan JSON with a tests[] array');
  const contract = one(args, 'contract') ? readJson(one(args, 'contract')) : null;
  const specRules = one(args, 'spec') ? readJson(one(args, 'spec')) : null;
  const mapping = mapInventory({ inventory: inv, tests, hollow, contract, specRules });
  const maxTier = one(args, 'tier') !== undefined ? Number(one(args, 'tier')) : 3;
  console.log(renderMarkdown(inv, mapping, { maxTier, testsScanned: tests.length }));
  const json = one(args, 'json');
  if (json) writeOut(json, { tool: 'map-tests', schemaVersion: 1, inventory: path.resolve(one(args, 'inventory')), repo, testsScanned: tests.length, ...mapping });
  const emit = one(args, 'emit-contract');
  if (emit) {
    const runner = one(args, 'runner') ?? 'jest';
    if (!RUNNERS[runner]) throw new SetupError(`unknown --runner ${runner}`);
    const { contract: c, manifest, manifestPath } = buildContract({ inv, mapping, contractPath: emit, feature: one(args, 'feature'), runner, repo });
    writeOut(emit, c);
    writeOut(manifestPath, manifest);
    console.error(`wrote ${emit} (${c.claims.length} claims with TODO controls, ${c.knownGaps.length} known gaps) and ${manifestPath}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runMain(main);
