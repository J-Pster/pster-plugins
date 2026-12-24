#!/usr/bin/env node
// hollow-scan: per-test ORACLE classification. For every it/test it asks one question: does any assertion
// depend on production logic, or does every assertion only read back what the test itself fed in?
// Zero dependencies; needs the `typescript` module of the scanned repo (or --ts / TS_MODULE).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const HELP = `hollow-scan: per-test oracle classification (static hypotheses, never a verdict)

Usage:
  node hollow-scan.mjs <files or dirs...> [options]

Options:
  --json <out.json>     Write the full report (every test, every assertion) as JSON
  --summary             Print counts only (no per-test listing)
  --only <A,B,...>      List only these classes / sub-classes / flags (e.g. ECHO_ONLY,WEAK_ONLY,GUARD_BYPASS)
  --repo <root>         Repository root for relative paths, tsconfig paths and typescript (default: nearest .git)
  --fail-on <A,B,...>   Exit 1 when any test or flag of these classes is found (for a ratchet)
  --all                 Also list HAS_INDEPENDENT_ORACLE tests in the text output
  --ts <path>           Path to a typescript module (else TS_MODULE env, else the repo's node_modules)
  --help                Show this text

Spec files: *.(spec|test|e2e-spec).(ts|tsx|js|jsx|mjs|cjs) under the given dirs (node_modules, dist skipped).

Classes (one per test, strongest wins):
  HAS_INDEPENDENT_ORACLE  at least one assertion whose expected value the doubles did not produce
  INTERACTION_ONLY        only call assertions; sub: computed (args the SUT built) | negative (X not called)
  ECHO_ONLY               expected values are what the doubles returned; sub: passthrough | logic | unknown
  INTERACTION_ONLY/forwarded  only "was called with what the test passed in" (ranks below ECHO_ONLY)
  WEAK_ONLY               existence-only; sub: existence | ui-presence | snapshot
  INERT                   no assertion that can run; sub: none | unawaited | conditional | no-matcher
Flags: MOCKS_SUT PROD_IN_EXPECT PRIVATE_ACCESS REFLECTION KEY_ORDER_EQUALITY CALL_COUNT_NON_CONTRACT
       MOCK_NON_OWNED GUARD_BYPASS SNAPSHOT_ONLY PASSTHROUGH_SUT RETRY_MASK STATUS_ONLY ALLOW_ALL_DOUBLE TYPEOF_ONLY

Exit: 0 (report), 1 (--fail-on matched), 2 (no spec file read), 3 (typescript not found), 64 (usage).
`;

export const CLASSES = ['INERT', 'WEAK_ONLY', 'ECHO_ONLY', 'INTERACTION_ONLY', 'HAS_INDEPENDENT_ORACLE'];
export const FLAGS = [
  'MOCKS_SUT', 'PROD_IN_EXPECT', 'PRIVATE_ACCESS', 'REFLECTION', 'KEY_ORDER_EQUALITY', 'CALL_COUNT_NON_CONTRACT',
  'MOCK_NON_OWNED', 'GUARD_BYPASS', 'SNAPSHOT_ONLY', 'PASSTHROUGH_SUT',
  'RETRY_MASK', 'STATUS_ONLY', 'ALLOW_ALL_DOUBLE', 'TYPEOF_ONLY',
];

export const SPEC_RE = /\.(spec|test|e2e-spec)\.(ts|tsx|js|jsx|mjs|cjs)$/;
const WALK_SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.angular', '.expo', '.next', 'out-tsc']);
const TEST_PATH_RE = /(^|\/)(test|tests|testing|__tests__|__mocks__|mocks|fixtures|__fixtures__|test-utils|spec-helpers?)\/|\.(mock|mocks|fixture|fixtures|factory|factories|stub|stubs|fake|fakes|helper|helpers|testing)\.(ts|tsx|js|mjs)$|(^|\/)(test-utils|test-helpers?|testing-utils?|setup-tests?|jest\.setup)\.(ts|tsx|js|mjs)$/;
const TIER_RE = /auth|permission|tenant|\brole|\bguards?\b|authoriz|rbac|realm|session|passkey|payment|stripe|money|billing|\bach\b|nacha|invoice|dues|charge|refund|payout|ledger|bank/i;
const GUARD_CONTEXT_RE = /auth|permission|tenant|\broles?\b|authoriz|rbac|realm|polic/i;

// ---------------------------------------------------------------- CLI helpers

class UsageError extends Error {}

export function parseCli(argv) {
  const o = { inputs: [], only: null, failOn: null, json: null, summary: false, repo: null, ts: null, help: false, all: false };
  const list = (v) => new Set(v.split(',').map((s) => s.trim()).filter(Boolean));
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { o.inputs.push(a); continue; }
    const [name, inline] = a.slice(2).split(/=(.*)/s);
    const val = () => { const v = inline ?? argv[++i]; if (v === undefined) throw new UsageError(`Option --${name} needs a value`); return v; };
    if (name === 'help') o.help = true;
    else if (name === 'summary') o.summary = true;
    else if (name === 'all') o.all = true;
    else if (name === 'json') o.json = val();
    else if (name === 'repo') o.repo = val();
    else if (name === 'ts') o.ts = val();
    else if (name === 'only') o.only = list(val());
    else if (name === 'fail-on') o.failOn = list(val());
    else throw new UsageError(`Unknown option: --${name}`);
  }
  return o;
}

export function loadTypescript(repo, explicit) {
  const tries = [explicit, process.env.TS_MODULE].filter(Boolean);
  for (const t of tries) {
    try { return createRequire(import.meta.url)(path.resolve(t)); } catch { /* next */ }
  }
  try { return createRequire(path.join(repo, 'package.json'))('typescript'); } catch { /* next */ }
  try { return createRequire(import.meta.url)('typescript'); } catch { return null; }
}

function findRepoRoot(start) {
  let dir = fs.existsSync(start) && fs.statSync(start).isFile() ? path.dirname(start) : start;
  let pkg = null;
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (!pkg && fs.existsSync(path.join(d, 'package.json'))) pkg = d;
    if (path.dirname(d) === d) return pkg ?? path.resolve(dir);
  }
}

export function listSpecs(inputs) {
  const out = [];
  for (const input of inputs) {
    const abs = path.resolve(input);
    if (!fs.existsSync(abs)) continue;
    if (fs.statSync(abs).isFile()) { out.push(abs); continue; }
    const stack = [abs];
    while (stack.length) {
      const dir = stack.pop();
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (WALK_SKIP.has(e.name)) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) stack.push(p);
        else if (e.isFile() && SPEC_RE.test(e.name)) out.push(p);
      }
    }
  }
  return [...new Set(out)].sort();
}

const toPosix = (p) => p.split(path.sep).join('/');

// ---------------------------------------------------------------- analyzer

export function createScanner(ts, { repo }) {
  const SK = ts.SyntaxKind;
  const MOCK_VALUE = /^mock(Return|Resolved|Rejected)Value(Once)?$/;
  const MOCK_IMPL = /^mockImplementation(Once)?$/;
  const CALLED = new Set(['toHaveBeenCalled', 'toBeCalled', 'toHaveBeenCalledWith', 'toBeCalledWith', 'toHaveBeenCalledTimes', 'toBeCalledTimes', 'toHaveBeenNthCalledWith', 'nthCalledWith', 'toHaveBeenLastCalledWith', 'lastCalledWith', 'toHaveBeenCalledOnce', 'toHaveBeenCalledOnceWith', 'toHaveReturned', 'toHaveReturnedWith', 'toHaveReturnedTimes', 'toHaveBeenCalledBefore', 'toHaveBeenCalledAfter']);
  const WEAK = new Set(['toBeDefined', 'toBeTruthy', 'toBeFalsy', 'toBeInstanceOf', 'toBeOnTheScreen', 'toBeVisible', 'toBeInTheDocument', 'toExist']);
  const THROWS = new Set(['toThrow', 'toThrowError']);
  const SNAPSHOT = new Set(['toMatchSnapshot', 'toMatchInlineSnapshot', 'toThrowErrorMatchingSnapshot', 'toThrowErrorMatchingInlineSnapshot', 'toMatchFileSnapshot']);
  const RNTL_QUERY = /^(getBy|getAllBy|findBy|findAllBy|queryBy|queryAllBy)[A-Z]\w*$/;
  const BOOLISH = /(^|\.)(is|has|can|should|was|were|did|does|are|needs?|allow\w*|contains|includes|exists|matches|validate\w*|equals|supports|ok|valid|success|enabled|disabled|visible|hidden|active|selected|checked|loading|open|ready|done|pending|required|eligible|expired|locked|blocked|available)[A-Z_\w]*(\(|$)/i;
  const TEST_BASES = new Set(['it', 'test', 'fit', 'specify']);
  const SUITE_BASES = new Set(['describe', 'context', 'fdescribe']);
  const CALL_MODS = new Set(['only', 'skip', 'each', 'concurrent', 'failing', 'sequential', 'todo']);
  const HOOKS = new Set(['beforeEach', 'beforeAll']);
  const CB_WRAPPERS = new Set(['fakeAsync', 'waitForAsync', 'inject', 'async']);
  // outbound systems where the call itself is the contract (an email sent, a message published, a charge made)
  const EFFECT_RECV = /(mail|email|sqs|sns|queue|publish|stripe|twilio|\bsms|push|notif|eventbridge|eventbus|event[-_]?bus|webhook|\bs3|slack|analytics|audit|ses\b|firehose|kinesis|lambda|router|navigat|emitter|socket|gateway|bus\b|producer|outbox|dispatcher|scheduler|storage|uploader|printer|pdf|qbwc|quickbooks|unifi|intercom)/i;
  const EFFECT_METHOD = /^(save|saveMany|insert|update|upsert|delete|remove|softDelete|softRemove|restore|increment|decrement|send\w*|publish\w*|emit|enqueue\w*|dispatch\w*|charge\w*|refund\w*|transfer\w*|capture\w*|put\w*|post\w*|patch\w*|notify\w*|track\w*|record\w*|write\w*|navigate|replace|reset|push|pushTo|setItem|setItemAsync|removeItem|deleteItemAsync|setValue|set|log\w*Event|audit\w*|schedule\w*|upload\w*|createCheckout\w*|createPayment\w*|createTransfer\w*|create(Customer|Subscription|Invoice|Refund|Charge|Session|Event)\w*|execute|query|commit|onPress|onChange\w*|onSubmit|onSelect\w*|onClose|onDismiss|onConfirm|onSave|on[A-Z]\w*)$/;
  const RECORDING_NAME = /^(published|sent|sentMessages|emitted|emits|events|messages|recorded|captured|saved|written|writes|outbox|dispatched|notifications|enqueued|uploads|requests|calls|pushed|logged|audits?)$/i;
  const ASSERT_TEXT = /\bexpect\s*\(|\bassert\w*\s*\(|\bthrow\b/;
  const LOGGER = /(^|\.)(logger|log|console|sentry|captureException|captureMessage)\b/i;

  const isFn = (n) => !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n));
  const unparen = (n) => {
    while (n && (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || (ts.isTypeAssertionExpression && ts.isTypeAssertionExpression(n)) || (ts.isSatisfiesExpression && ts.isSatisfiesExpression(n)) || ts.isAwaitExpression(n))) n = n.expression;
    return n;
  };
  const pathOf = (e) => {
    const p = [];
    while (e && ts.isPropertyAccessExpression(e)) { p.unshift(e.name.text); e = e.expression; }
    if (e && ts.isIdentifier(e)) p.unshift(e.text);
    else if (e && e.kind === SK.ThisKeyword) p.unshift('this');
    else return '';
    return p.join('.');
  };
  const rootId = (n) => {
    n = unparen(n);
    while (n && (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.isCallExpression(n))) n = unparen(n.expression);
    return n && ts.isIdentifier(n) ? n.text : null;
  };
  const calleeName = (call) => (ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : ts.isIdentifier(call.expression) ? call.expression.text : '');
  const norm = (s) => s.replace(/\s+/g, '').replace(/,(?=[}\])])/g, '').replace(/"/g, "'");
  const isStrLit = (e) => ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e);
  const isEmptyLit = (e) => (ts.isArrayLiteralExpression(e) && !e.elements.length) || (ts.isObjectLiteralExpression(e) && !e.properties.length);
  const isNeutral = (e) => ts.isCallExpression(e) && /^expect\.(any|anything)$/.test(pathOf(e.expression));
  const clip = (s) => { const f = s.replace(/\s+/g, ' ').trim(); return f.length > 160 ? `${f.slice(0, 157)}...` : f; };

  function returnsOf(fn) {
    if (!fn.body) return [];
    if (!ts.isBlock(fn.body)) return [fn.body];
    const out = [];
    const v = (n) => { if (n !== fn && (isFn(n) || ts.isFunctionDeclaration(n))) return; if (ts.isReturnStatement(n) && n.expression) out.push(n.expression); ts.forEachChild(n, v); };
    ts.forEachChild(fn.body, v);
    return out;
  }
  function unwrapValue(e) {
    e = unparen(e);
    if (e && ts.isCallExpression(e) && ['Promise.resolve', 'Promise.reject', 'of', 'rxjs.of', 'throwError'].includes(pathOf(e.expression)) && e.arguments[0]) {
      const a = e.arguments[0];
      if (isFn(a)) { const r = returnsOf(a); return r[0] ? unwrapValue(r[0]) : e; }
      return unwrapValue(a);
    }
    return e;
  }

  // ---------- tsconfig paths and module resolution
  const pathsCfg = (() => {
    const out = [];
    for (const name of ['tsconfig.json', 'tsconfig.base.json', 'tsconfig.app.json', 'tsconfig.spec.json']) {
      const f = path.join(repo, name);
      if (!fs.existsSync(f)) continue;
      try {
        const cfg = ts.parseConfigFileTextToJson(f, fs.readFileSync(f, 'utf8')).config ?? {};
        const co = cfg.compilerOptions ?? {};
        const base = path.resolve(repo, co.baseUrl ?? '.');
        for (const [k, targets] of Object.entries(co.paths ?? {})) out.push({ k, targets: targets.map((t) => path.resolve(base, t)) });
      } catch { /* ignore */ }
    }
    return out;
  })();
  const EXTS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js'];
  const tryFile = (base) => { for (const x of EXTS) { const p = base + x; if (fs.existsSync(p) && fs.statSync(p).isFile()) return p; } return null; };
  const resolveCache = new Map();
  function resolveModule(fromFile, spec) {
    const key = `${path.dirname(fromFile)}\0${spec}`;
    if (resolveCache.has(key)) return resolveCache.get(key);
    let r = { local: false, abs: null };
    if (spec.startsWith('.')) r = { local: true, abs: tryFile(path.resolve(path.dirname(fromFile), spec)) };
    else {
      for (const { k, targets } of pathsCfg) {
        const star = k.endsWith('/*');
        const pre = star ? k.slice(0, -1) : k;
        if (star ? spec.startsWith(pre) : spec === k) {
          for (const t of targets) { const abs = tryFile(star ? t.replace(/\*$/, spec.slice(pre.length)) : t); if (abs) { r = { local: true, abs }; break; } }
          if (r.local) break;
          r = { local: true, abs: null };
        }
      }
      if (!r.local && /^src\//.test(spec)) { const abs = tryFile(path.join(repo, spec)); if (abs) r = { local: true, abs }; }
    }
    resolveCache.set(key, r);
    return r;
  }
  const isTestPath = (abs) => SPEC_RE.test(abs) || TEST_PATH_RE.test(toPosix(path.relative(repo, abs)));
  const isNativeOnlyPkg = (spec) => /^(react-native($|\/|-)|@react-native|expo($|-|\/)|@expo\/|@shopify\/react-native|@gorhom\/|lottie-react-native|@sentry\/react-native|@react-native-async-storage|@react-native-community)/.test(spec);
  const pkgName = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
  const NODE_BUILTIN = /^(node:|fs$|path$|os$|crypto$|child_process$|http$|https$|net$|dns$|util$|events$|stream$|zlib$|url$|timers)/;

  // ---------- Sources: values the test made up for its doubles
  class Sources {
    constructor() { this.capturedFrom = new Map(); this.arrayLits = new Set(); this.keys = new Set(); this.ids = new Set(); this.texts = new Set(); this.lits = new Set(); this.errIds = new Set(); this.errLits = new Set(); this.captured = new Set(); this.selectable = new Set(); this.keyLits = new Map(); this.empty = false; }
    merge(o) {
      for (const k of ['arrayLits', 'keys', 'ids', 'texts', 'lits', 'errIds', 'errLits', 'captured', 'selectable']) for (const x of o[k]) this[k].add(x);
      for (const [k, v] of o.keyLits) { if (!this.keyLits.has(k)) this.keyLits.set(k, new Set()); for (const x of v) this.keyLits.get(k).add(x); }
      this.empty ||= o.empty;
      for (const [k, v] of o.capturedFrom) this.capturedFrom.set(k, v);
    }
    selectionLit(l) { if (this.arrayLits.has(l)) return true; for (const set of this.keyLits.values()) if (set.size > 1 && set.has(l)) return true; return false; }
    addExpr(e, err = false, key = null, depth = 0) {
      e = unwrapValue(e);
      if (!e || depth > 6) return;
      if (ts.isIdentifier(e)) { if (e.text !== 'undefined') { this.ids.add(e.text); if (err) this.errIds.add(e.text); } return; }
      if (isStrLit(e) || ts.isNumericLiteral(e)) {
        const l = ts.isNumericLiteral(e) ? `n:${e.text}` : `s:${e.text}`;
        if (key) { if (!this.keyLits.has(key)) this.keyLits.set(key, new Set()); this.keyLits.get(key).add(l); }
      }
      if (isEmptyLit(e)) { this.empty = true; return; }
      if (isStrLit(e)) { if (e.text.length >= 2) { this.lits.add(`s:${e.text}`); if (err) this.errLits.add(e.text); } return; }
      if (ts.isNumericLiteral(e)) { if (!['0', '1'].includes(e.text)) this.lits.add(`n:${e.text}`); return; }
      if ([SK.TrueKeyword, SK.FalseKeyword, SK.NullKeyword].includes(e.kind)) return;
      if (ts.isNewExpression(e) && e.arguments?.[0] && /Error|Exception/.test(e.expression.getText())) { this.addExpr(e.arguments[0], true, null, depth + 1); this.texts.add(norm(e.getText())); return; }
      this.texts.add(norm(e.getText()));
      if (ts.isObjectLiteralExpression(e)) {
        for (const p of e.properties) {
          if (p.name) this.keys.add(p.name.getText());
          if (ts.isPropertyAssignment(p)) {
            const init = unparen(p.initializer);
            if (isFn(init)) returnsOf(init).forEach((r) => this.addExpr(r, false, null, depth + 1));
            else if (ts.isCallExpression(init)) this.addCallArgs(init, depth + 1);
            else this.addExpr(init, false, p.name.getText(), depth + 1);
          } else if (ts.isShorthandPropertyAssignment(p)) this.ids.add(p.name.text);
          else if (ts.isSpreadAssignment(p)) this.addExpr(p.expression, false, null, depth + 1);
        }
      } else if (ts.isArrayLiteralExpression(e)) {
        for (const x of e.elements) {
          const el = unparen(ts.isSpreadElement(x) ? x.expression : x);
          if (e.elements.length > 1) {
            const r = rootId(el);
            if (r) this.selectable.add(r);
            if (isStrLit(el)) this.arrayLits.add(`s:${el.text}`); else if (ts.isNumericLiteral(el)) this.arrayLits.add(`n:${el.text}`);
            else if (ts.isCallExpression(el)) for (const a of el.arguments) { const ua = unparen(a); if (isStrLit(ua)) this.arrayLits.add(`s:${ua.text}`); }
            else if (ts.isObjectLiteralExpression(el)) for (const p of el.properties) if (ts.isPropertyAssignment(p) && /^(id|\w+Id|key|name|code)$/.test(p.name.getText()) && isStrLit(unparen(p.initializer))) this.arrayLits.add(`s:${unparen(p.initializer).text}`);
          }
          this.addExpr(el, false, null, depth + 1);
        }
      } else if (ts.isCallExpression(e)) this.addCallArgs(e, depth + 1);
    }
    // builder calls (makeUser({ name: 'Ann' }), account('1', 'Unit A')) hand their literal arguments to the double too
    addCallArgs(call, depth) {
      if (/^(jest|vi)\.fn$|^expect\./.test(pathOf(call.expression))) return;
      for (const a of call.arguments) {
        const x = unparen(a);
        if (isStrLit(x) && x.text.length >= 2) this.lits.add(`s:${x.text}`);
        else if (ts.isObjectLiteralExpression(x) || ts.isArrayLiteralExpression(x)) {
          const sub = new Sources(); sub.addExpr(x, false, null, depth);
          for (const l of sub.lits) this.lits.add(l);
          for (const k of sub.keys) this.keys.add(k);
          for (const [k, v] of sub.keyLits) { if (!this.keyLits.has(k)) this.keyLits.set(k, new Set()); for (const y of v) this.keyLits.get(k).add(y); }
        }
      }
    }
  }

  // ---------- helper functions (local or imported one level): do they assert? which params feed a double?
  function analyzeHelpers(sf, fnFilter = null) {
    const helpers = new Map();
    const record = (name, fn) => {
      if (!fn.body || (fnFilter && !fnFilter(name))) return;
      const params = fn.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : null));
      const src = new Sources();
      collectSources(fn.body, src, () => false, null);
      const sourceParams = new Set();
      params.forEach((p, i) => { if (p && (src.ids.has(p) || src.errIds.has(p))) sourceParams.add(i); });
      // a helper that just builds a double from its argument: (items) => ({ list: jest.fn().mockResolvedValue(items) })
      let assertKind = null;
      const v = (n) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'expect') {
          const m = matcherOf(n);
          if (m) { const weak = WEAK.has(m.matcher) || (m.matcher === 'toHaveBeenCalled' && !m.mods.includes('not')) || SNAPSHOT.has(m.matcher); assertKind = !weak ? 'strong' : assertKind ?? 'weak'; }
        } else if (ts.isCallExpression(n) && /^assert(\.\w+)?$/.test(pathOf(n.expression))) {
          assertKind = /^assert(\.ok)?$/.test(pathOf(n.expression)) ? assertKind ?? 'weak' : 'strong';
        } else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^(expectOne|expectNone|expect)$/.test(n.expression.name.text)) {
          assertKind = 'strong'; // HttpTestingController / supertest inside the helper
        } else if (ts.isThrowStatement(n) || (ts.isCallExpression(n) && /^fc\.(assert|modelRun|asyncModelRun|scheduledModelRun)$/.test(pathOf(n.expression)))) assertKind = 'strong';
        ts.forEachChild(n, v);
      };
      v(fn.body);
      for (const k of ['ids', 'errIds']) for (const p of params) if (p) src[k].delete(p);
      helpers.set(name, { assertKind, sourceParams, src });
    };
    const visit = (n) => {
      if (ts.isFunctionDeclaration(n) && n.name) record(n.name.text, n);
      else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && isFn(unparen(n.initializer))) record(n.name.text, unparen(n.initializer));
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return helpers;
  }

  function matcherOf(expectCall) {
    const mods = [];
    let p = expectCall;
    while (p.parent && ts.isPropertyAccessExpression(p.parent) && p.parent.expression === p) {
      const name = p.parent.name.text;
      if (ts.isCallExpression(p.parent.parent) && p.parent.parent.expression === p.parent) return { mods, matcher: name, call: p.parent.parent };
      mods.push(name);
      p = p.parent;
    }
    return null;
  }

  // a double's implementation that records what it received in an outer variable: `(acct) => { requested = acct }`
  const ownerName = (n) => {
    let p = n.parent;
    while (p && (ts.isPropertyAccessExpression(p) || ts.isCallExpression(p))) p = p.parent; // jest.fn(impl).mockName(...)
    if (p && (ts.isPropertyAssignment(p) || ts.isVariableDeclaration(p)) && p.name) return p.name.getText();
    if (p && ts.isBinaryExpression(p)) return p.left.getText();
    return '';
  };
  function captureVars(fn, src, from = '') {
    const own = new Set(fn.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : null)).filter(Boolean));
    (function v(n) {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === SK.EqualsToken && ts.isIdentifier(n.left) && !own.has(n.left.text)) { src.captured.add(n.left.text); src.capturedFrom.set(n.left.text, from); }
      else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ['push', 'add', 'set', 'unshift'].includes(n.expression.name.text) && ts.isIdentifier(n.expression.expression) && !own.has(n.expression.expression.text)) { src.captured.add(n.expression.expression.text); src.capturedFrom.set(n.expression.expression.text, from); }
      ts.forEachChild(n, v);
    })(fn.body);
  }

  // mock sources inside a subtree; helperMap lets a call to a source-param helper feed its argument in
  function collectSources(node, src, skip, helperMap) {
    const v = (n) => {
      if (skip(n)) return;
      if (ts.isCallExpression(n)) {
        const name = calleeName(n);
        const p = pathOf(n.expression);
        if (MOCK_VALUE.test(name) && n.arguments[0]) {
          src.addExpr(n.arguments[0], /Rejected/.test(name));
          // .mockResolvedValueOnce(a).mockResolvedValueOnce(b): the SUT decides which answer wins (race, retry, cache)
          if (/Once$/.test(name) && (/Once\(/.test(n.expression.expression.getText()) || (ts.isPropertyAccessExpression(n.parent) && /Once$/.test(n.parent.name.text)))) {
            const x = unwrapValue(n.arguments[0]);
            if (x && (isStrLit(x) || ts.isNumericLiteral(x))) src.arrayLits.add(`${ts.isNumericLiteral(x) ? 'n' : 's'}:${x.text}`);
            else if (x && ts.isIdentifier(x)) src.selectable.add(x.text);
            else if (x && ts.isCallExpression(x)) for (const arg of x.arguments) { const ua = unparen(arg); if (isStrLit(ua)) src.arrayLits.add(`s:${ua.text}`); }
          }
        } else if (name === 'resolve' && n.arguments[0] && !/^Promise$/.test(n.expression.expression?.getText?.() ?? '')) {
          // deferred.resolve('previous'): a value the test hands to the SUT later; it competes with the others
          const x = unparen(n.arguments[0]);
          if (isStrLit(x) || ts.isNumericLiteral(x)) { src.addExpr(x); src.arrayLits.add(`${ts.isNumericLiteral(x) ? 'n' : 's'}:${x.text}`); }
        }
        else if (MOCK_IMPL.test(name) && isFn(unparen(n.arguments[0]))) { returnsOf(unparen(n.arguments[0])).forEach((r) => src.addExpr(r)); captureVars(unparen(n.arguments[0]), src, /^(jest|vi)\.fn\(\)$/.test(n.expression.expression.getText()) ? ownerName(n) : n.expression.expression.getText()); }
        else if (['jest.fn', 'vi.fn'].includes(p) && isFn(unparen(n.arguments[0]))) { returnsOf(unparen(n.arguments[0])).forEach((r) => src.addExpr(r)); captureVars(unparen(n.arguments[0]), src, ownerName(n)); }
        else if (/^(jest|vi)\.(mock|doMock)$/.test(p) && isFn(unparen(n.arguments[1]))) { returnsOf(unparen(n.arguments[1])).forEach((r) => src.addExpr(r)); captureVars(unparen(n.arguments[1]), src, 'module'); }
        else if (/^(createMock|createSpied|mockDeep|mock|createMockRepository|createTypedRepositoryMock|createSpyObj|jasmine\.createSpyObj)$/.test(p)) n.arguments.forEach((a) => { if (ts.isObjectLiteralExpression(unparen(a))) src.addExpr(a); });
        else if (/\.flush$/.test(p) && n.arguments[0]) src.addExpr(n.arguments[0]); // HttpTestingController: the response the test made up
        else if (helperMap && ts.isIdentifier(n.expression) && helperMap.has(n.expression.text)) {
          const h = helperMap.get(n.expression.text);
          for (const i of h.sourceParams) if (n.arguments[i]) src.addExpr(n.arguments[i]);
        }
      } else if (ts.isPropertyAssignment(n) && ['useValue'].includes(n.name.getText()) && ts.isObjectLiteralExpression(n.parent)) {
        const init = unparen(n.initializer);
        if (ts.isObjectLiteralExpression(init)) src.addExpr(init);
      }
      ts.forEachChild(n, v);
    };
    v(node);
  }

  function isEchoExpr(e, src) {
    e = unparen(e);
    if (!e) return false;
    if (ts.isIdentifier(e)) return src.ids.has(e.text) && !src.selectable.has(e.text);
    if (isStrLit(e)) return src.lits.has(`s:${e.text}`) && !src.selectionLit(`s:${e.text}`);
    if (ts.isNumericLiteral(e)) return src.lits.has(`n:${e.text}`) && !src.selectionLit(`n:${e.text}`);
    if (isEmptyLit(e)) return false;
    if (src.texts.has(norm(e.getText()))) return true;
    if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) { const r = rootId(e); return !!r && src.ids.has(r) && !src.selectable.has(r) && !ts.isCallExpression(unparen(e.expression)); }
    if (ts.isArrayLiteralExpression(e)) {
      // [...vendorTypes, ...supportTypes]: merging two doubles' outputs is a composition the SUT performed
      const roots = new Set(e.elements.filter((x) => ts.isSpreadElement(x)).map((x) => rootId(x.expression)).filter(Boolean));
      if (roots.size >= 2) return false;
      return e.elements.length > 0 && e.elements.every((x) => isEchoExpr(ts.isSpreadElement(x) ? x.expression : x, src));
    }
    if (ts.isObjectLiteralExpression(e)) {
      if (!e.properties.length) return false;
      // a literal under a key no double ever produced means the SUT built a new field (categoryTotal: 1100): not an echo
      const litInit = (p) => { const x = unparen(p.initializer); return isStrLit(x) || ts.isNumericLiteral(x) || ts.isObjectLiteralExpression(x) || ts.isArrayLiteralExpression(x); };
      if (e.properties.some((p) => ts.isPropertyAssignment(p) && litInit(p) && !src.keys.has(p.name.getText()))) return false;
      return e.properties.every((p) => (ts.isSpreadAssignment(p) ? isEchoExpr(p.expression, src) : ts.isPropertyAssignment(p) ? isEchoExpr(p.initializer, src) || isNeutral(unparen(p.initializer)) : ts.isShorthandPropertyAssignment(p) ? src.ids.has(p.name.text) : false))
        && e.properties.some((p) => !ts.isPropertyAssignment(p) || !isNeutral(unparen(p.initializer)));
    }
    if (ts.isCallExpression(e) && /^expect\.(objectContaining|arrayContaining)$/.test(pathOf(e.expression)) && e.arguments[0]) return isEchoExpr(e.arguments[0], src);
    return false;
  }

  // declLists: VariableDeclarations of each scope node (cached by the caller)
  function aliasPass(declLists, src) {
    for (let round = 0; round < 4; round++) {
      let changed = false;
      for (const list of declLists) for (const n of list) {
        if (src.ids.has(n.name.text)) continue;
        const init = unparen(n.initializer);
        if (/\.mock\.(calls|lastCall|results)/.test(init.getText())) { if (!src.captured.has(n.name.text)) { src.captured.add(n.name.text); changed = true; } }
        else if (!ts.isCallExpression(init) && !isEmptyLit(init) && isEchoExpr(init, src)) { src.ids.add(n.name.text); changed = true; }
      }
      if (!changed) break;
    }
  }

  // ---------- production sibling: methods (pass-through?), private members, class names
  // the production file named after the spec, in the same folder (first choice)
  function prodByName(specAbs) {
    let base = specAbs.replace(/\.(spec|test|e2e-spec)\.(ts|tsx|js|jsx|mjs|cjs)$/, '');
    // x.service.ai-actor.spec.ts -> x.service.ai-actor.ts, then x.service.ts
    for (let i = 0; i < 3; i++) {
      for (const x of ['.ts', '.tsx', '.js', '.jsx']) if (fs.existsSync(base + x)) return base + x;
      const dot = path.basename(base).lastIndexOf('.');
      if (dot <= 0) break;
      base = base.slice(0, base.length - (path.basename(base).length - dot));
    }
    return null;
  }
  // one or more production files: their facts merged; `files` is the set of SUT modules
  function prodInfo(files) {
    const infos = files.map(prodFileInfo);
    if (infos.length === 1) return infos[0];
    const info = { prod: files[0] ?? null, files: new Set(files.map((f) => path.resolve(f))), methods: new Map(), privates: new Set(), classes: new Set(), imports: new Set() };
    for (const i of infos) {
      for (const [k, v] of i.methods) if (!info.methods.has(k)) info.methods.set(k, v);
      for (const k of ['privates', 'classes', 'imports']) for (const x of i[k]) info[k].add(x);
    }
    return info;
  }
  const prodCache = new Map();
  function prodFileInfo(prod) {
    if (prodCache.has(prod)) return prodCache.get(prod);
    const info = { prod, files: new Set(prod ? [path.resolve(prod)] : []), methods: new Map(), privates: new Set(), classes: new Set(), imports: new Set() };
    if (prod) {
      const sf = ts.createSourceFile(prod, fs.readFileSync(prod, 'utf8'), ts.ScriptTarget.Latest, true, /x$/.test(prod) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const importNames = new Set();
      for (const st of sf.statements) {
        if (!ts.isImportDeclaration(st) || !st.importClause) continue;
        const c = st.importClause;
        if (c.name) importNames.add(c.name.text);
        if (c.namedBindings) { if (ts.isNamespaceImport(c.namedBindings)) importNames.add(c.namedBindings.name.text); else for (const el of c.namedBindings.elements) importNames.add(el.name.text); }
      }
      const fnParams = (fn) => new Set(fn.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : null)).filter(Boolean));
      for (const st of sf.statements) {
        if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) info.imports.add(st.moduleSpecifier.text);
        // top-level functions (React Native / Angular utility modules): `export function f(a) { return api.get(a) }`
        if (ts.isFunctionDeclaration(st) && st.name && st.body) info.methods.set(st.name.text, { passThrough: isPassThrough(st.body.statements, fnParams(st), importNames), statements: st.body.statements.length });
        if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) {
          const f = d.initializer && unparen(d.initializer);
          if (ts.isIdentifier(d.name) && isFn(f)) {
            const stmts = ts.isBlock(f.body) ? f.body.statements : [ts.factory.createReturnStatement(f.body)];
            info.methods.set(d.name.text, { passThrough: isPassThrough(stmts, fnParams(f), importNames), statements: stmts.length });
          }
        }
        if (!ts.isClassDeclaration(st)) continue;
        if (st.name) info.classes.add(st.name.text);
        for (const m of st.members) {
          const nm = m.name && (ts.isIdentifier(m.name) || ts.isPrivateIdentifier(m.name)) ? m.name.text : null;
          if (!nm) continue;
          const mods = ts.canHaveModifiers?.(m) ? ts.getModifiers(m) ?? [] : m.modifiers ?? [];
          if (ts.isPrivateIdentifier(m.name) || mods.some((x) => x.kind === SK.PrivateKeyword || x.kind === SK.ProtectedKeyword)) info.privates.add(nm);
          if (!ts.isMethodDeclaration(m) || !m.body) continue;
          const params = new Set(m.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : null)).filter(Boolean));
          info.methods.set(nm, { passThrough: isPassThrough(m.body.statements, params, null), statements: m.body.statements.length });
        }
      }
    }
    prodCache.set(prod, info);
    return info;
  }
  // body of at most 3 statements that only hands its parameters to one collaborator (`return this.svc.m(a, b.c)`)
  function isPassThrough(stmts, params, importNames) {
    if (!stmts.length || stmts.length > 3) return false;
    const plainArg = (a) => {
      a = unparen(a);
      if (ts.isIdentifier(a)) return params.has(a.text) || fwdVars.has(a.text);
      if (ts.isPropertyAccessExpression(a)) { const r = rootId(a); return (!!r && params.has(r)) || /^this\.\w+$/.test(pathOf(a)); }
      if (ts.isObjectLiteralExpression(a)) return a.properties.every((p) => ts.isShorthandPropertyAssignment(p) ? params.has(p.name.text) : ts.isSpreadAssignment(p) ? plainArg(p.expression) : ts.isPropertyAssignment(p) && plainArg(p.initializer));
      return false;
    };
    const fwdVars = new Set();
    const targets = new Set();
    const forwards = (e) => {
      e = unparen(e);
      if (!e || !ts.isCallExpression(e)) return false;
      const p = pathOf(e.expression);
      if (!e.arguments.every(plainArg)) return false;
      if (/^this\.\w+\.\w+$/.test(p)) { targets.add(p.split('.')[1]); return true; }
      if (importNames && p && importNames.has(p.split('.')[0])) { targets.add(p.split('.')[0]); return true; }
      return false;
    };
    const last = stmts[stmts.length - 1];
    const pre = stmts.slice(0, -1).every((s) => ts.isVariableStatement(s) && s.declarationList.declarations.every((d) => {
      if (d.initializer && forwards(d.initializer) && ts.isIdentifier(d.name)) { fwdVars.add(d.name.text); return true; }
      return false;
    }));
    const wraps = (e) => { e = unparen(e); return !!e && ((ts.isIdentifier(e) && fwdVars.has(e.text)) || (ts.isObjectLiteralExpression(e) && e.properties.length === 1 && e.properties.every((p) => (ts.isShorthandPropertyAssignment(p) && fwdVars.has(p.name.text)) || (ts.isPropertyAssignment(p) && ts.isIdentifier(p.initializer) && fwdVars.has(p.initializer.text))))); };
    const ok = pre && ((ts.isReturnStatement(last) && last.expression && (forwards(last.expression) || (fwdVars.size === 1 && wraps(last.expression)))) || (ts.isExpressionStatement(last) && forwards(last.expression)));
    return ok && targets.size === 1;
  }

  // ---------- imported helper modules (followed one level)
  const helperModCache = new Map();
  function helperModule(abs) {
    if (helperModCache.has(abs)) return helperModCache.get(abs);
    let r = null;
    try {
      const text = fs.readFileSync(abs, 'utf8');
      if (text.length < 400_000) {
        const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true, /x$/.test(abs) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
        const helpers = analyzeHelpers(sf);
        // exported consts whose value is a double (export const mockUser = {...} used in mockResolvedValue elsewhere is
        // already handled by identifier); keep per-name sources for objects with jest.fn members
        const consts = new Map();
        for (const st of sf.statements) {
          if (!ts.isVariableStatement(st)) continue;
          for (const d of st.declarationList.declarations) {
            if (!ts.isIdentifier(d.name) || !d.initializer || isFn(unparen(d.initializer))) continue;
            const s = new Sources();
            collectSources(d.initializer, s, () => false, null);
            if (s.ids.size || s.lits.size || s.texts.size) consts.set(d.name.text, s);
          }
        }
        r = { helpers, consts };
      }
    } catch { r = null; }
    helperModCache.set(abs, r);
    return r;
  }

  // ---------- per file
  function scanFile(abs) {
    const rel = toPosix(path.relative(repo, abs));
    const text = fs.readFileSync(abs, 'utf8');
    const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true, /\.(tsx|jsx)$/.test(abs) ? ts.ScriptKind.TSX : /\.(m|c)?js$/.test(abs) ? ts.ScriptKind.JS : ts.ScriptKind.TS);
    const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    const findings = [];
    const isAdapterSpec = /adapter|client|gateway|provider|sdk|integration|\.api\.|-api\.|repository|storage|mailer|sender|publisher|transport|connector|wrapper/i.test(path.basename(abs)) || /\.(e2e-spec|integration\.spec|http\.spec)\./.test(abs) || /(^|\/)(e2e|integration)\//.test(rel);

    // imports
    const imports = new Map(); // local name -> { spec, local, abs, prod, test }
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !st.importClause) continue;
      if (st.importClause.isTypeOnly) continue;
      const spec = st.moduleSpecifier.text;
      const res = resolveModule(abs, spec);
      const info = { spec, local: res.local, abs: res.abs, test: res.abs ? isTestPath(res.abs) : false };
      info.prod = res.local && !!res.abs && !info.test;
      const c = st.importClause;
      if (c.name) imports.set(c.name.text, { ...info, imported: 'default' });
      if (c.namedBindings) {
        if (ts.isNamespaceImport(c.namedBindings)) imports.set(c.namedBindings.name.text, { ...info, imported: '*' });
        else for (const el of c.namedBindings.elements) if (!el.isTypeOnly) imports.set(el.name.text, { ...info, imported: (el.propertyName ?? el.name).text });
      }
    }

    // SUT modules: the source named after the spec; else the relative source imports whose exports the tests use
    // as the root of what they exercise (a symbol only handed to another imported symbol is a collaborator)
    const named = prodByName(abs);
    const prod = prodInfo(named ? [named] : inferSut());
    const isSutFile = (f) => !!f && prod.files.has(path.resolve(f));
    function inferSut() {
      const cand = new Map(); // local name -> abs
      for (const [local, info] of imports) if (info.prod && info.abs) cand.set(local, info.abs);
      if (!cand.size) return [];
      const DI = /^(get|inject|resolve|createComponent|render|renderHook|mount|shallow|shallowMount)$/;
      const candOf = (call) => {
        const e = call.expression;
        const r = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? rootId(e) : null;
        return r && cand.has(r) ? r : null;
      };
      const varOf = (n) => { // the variable a use is stored in: const x = use / x = use / this.x = use
        let p = n.parent;
        while (p && (ts.isAwaitExpression(p) || ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p))) p = p.parent;
        if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
        if (p && ts.isBinaryExpression(p) && p.operatorToken.kind === SK.EqualsToken) return pathOf(p.left).replace(/^this\./, '') || null;
        return null;
      };
      const argOfCand = (n) => {
        let p = n.parent;
        while (p && (ts.isAwaitExpression(p) || ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSpreadElement(p))) p = p.parent;
        return !!p && (ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression !== n && !!candOf(p);
      };
      const uses = [];
      const collabVars = new Set();
      (function v(n) {
        if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
          const c = candOf(n);
          if (c) {
            uses.push({ local: c, varName: varOf(n), collab: argOfCand(n) });
            for (const a of n.arguments ?? []) { const u = unparen(a); const nm = ts.isIdentifier(u) ? u.text : pathOf(u).replace(/^this\./, ''); if (nm) collabVars.add(nm); }
          } else if (DI.test(calleeName(n))) for (const a of n.arguments ?? []) { const u = unparen(a); if (ts.isIdentifier(u) && cand.has(u.text)) uses.push({ local: u.text, varName: varOf(n), collab: false }); }
        } else if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && ts.isIdentifier(n.tagName) && cand.has(n.tagName.text)) uses.push({ local: n.tagName.text, varName: null, collab: false });
        ts.forEachChild(n, v);
      })(sf);
      const score = new Map();
      for (const u of uses) {
        if (u.collab || (u.varName && collabVars.has(u.varName))) continue;
        const f = path.resolve(cand.get(u.local));
        score.set(f, (score.get(f) ?? 0) + 1);
      }
      if (!score.size) return [];
      const best = Math.max(...score.values());
      return [...score].filter(([, n]) => n === best).map(([f]) => f).sort();
    }

    // helpers: local + imported test-helper modules (one level)
    const helperMap = analyzeHelpers(sf);
    const usedIds = new Set();
    (function v(n) { if (ts.isIdentifier(n)) usedIds.add(n.text); ts.forEachChild(n, v); })(sf);
    // variables holding a hand-written fake (new FakeSocket(), createInMemoryRepo()): reading their state is an
    // observation of what the SUT did, not an echo of test data
    const fakeNames = new Set();
    const localClasses = new Set(sf.statements.filter((st) => ts.isClassDeclaration(st) && st.name).map((st) => st.name.text));
    (function v(n) {
      let name = null, init = null;
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) { name = n.name.text; init = n.initializer; }
      else if (ts.isBinaryExpression(n) && n.operatorToken.kind === SK.EqualsToken && ts.isIdentifier(n.left)) { name = n.left.text; init = n.right; }
      if (name && init) {
        const u = unparen(init);
        if (ts.isNewExpression(u)) {
          const cn = u.expression.getText(sf);
          const imp = imports.get(cn.split('.')[0]);
          if (/Fake|Stub|InMemory|Memory|Recorder|Spy|Mock|Capture|Double|Dummy/.test(cn) || localClasses.has(cn) || (imp && imp.local && !imp.prod)) fakeNames.add(name);
        }
        else if (ts.isCallExpression(u) && /fake|stub|inmemory|in_memory|recorder|capture|spyLogger/i.test(pathOf(u.expression))) fakeNames.add(name);
      }
      ts.forEachChild(n, v);
    })(sf);
    const importedSrc = new Sources();
    for (const [local, info] of imports) {
      if (!info.local || !info.abs || info.prod || !usedIds.has(local)) continue;
      const mod = helperModule(info.abs);
      if (!mod) continue;
      if (info.imported === '*') continue;
      const h = mod.helpers.get(info.imported);
      if (h) { helperMap.set(local, h); importedSrc.merge(h.src); }
      const c = mod.consts.get(info.imported);
      if (c) importedSrc.merge(c);
    }

    // test tree
    const classify = (call) => {
      let e = call.expression;
      let wrapped = false;
      if (ts.isCallExpression(e)) { wrapped = true; e = e.expression; } else if (ts.isTaggedTemplateExpression(e)) { wrapped = true; e = e.tag; }
      const p = pathOf(e);
      if (!p) return null;
      const [base, ...mods] = p.split('.');
      if (mods.some((m) => !CALL_MODS.has(m))) return null;
      if (mods.includes('todo')) return null;
      if (SUITE_BASES.has(base)) return { kind: 'describe', skipped: mods.includes('skip') };
      if (TEST_BASES.has(base)) return { kind: 'test', skipped: mods.includes('skip'), each: wrapped };
      if (HOOKS.has(base)) return { kind: 'hook' };
      return null;
    };
    const cbOf = (call) => {
      for (let i = call.arguments.length - 1; i >= 0; i--) {
        const a = unparen(call.arguments[i]);
        if (isFn(a)) return a;
        if (ts.isCallExpression(a) && ts.isIdentifier(a.expression) && CB_WRAPPERS.has(a.expression.text)) { const f = [...a.arguments].reverse().find(isFn); if (f) return f; }
      }
      return null;
    };
    const titleOf = (n) => (!n ? '?' : isStrLit(n) ? n.text : ts.isTemplateExpression(n) ? n.getText(sf).slice(1, -1) : n.getText(sf));
    const tests = [];
    const scopes = [];
    const describeTitles = [];
    let nextId = 0;
    // describe / loop bodies with their scope chain (for setup-level flags that reach every test inside)
    const chainRanges = [];
    const retryOpt = (call) => call.arguments.some((a) => { const u = unparen(a); return ts.isObjectLiteralExpression(u) && u.properties.some((p) => ts.isPropertyAssignment(p) && /^(retry|retries)$/.test(p.name.getText(sf)) && !/^0$/.test(p.initializer.getText(sf))); });
    const retryChains = [];
    const LOOP_ITER = /^(forEach|map|flatMap)$/;
    const isLoop = (n) => ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n);
    const hasTestInside = (n) => { let hit = false; (function v(x) { if (hit) return; if (ts.isCallExpression(x) && ['test', 'describe'].includes(classify(x)?.kind)) { hit = true; return; } ts.forEachChild(x, v); })(n); return hit; };
    const bindingNames = (b, out = []) => { if (!b) return out; if (ts.isIdentifier(b)) out.push(b.text); else if (ts.isObjectBindingPattern(b) || ts.isArrayBindingPattern(b)) for (const el of b.elements) if (!ts.isOmittedExpression(el)) bindingNames(el.name, out); return out; };
    const visitStmt = (n, chain, titles, loopVars) => {
      const call = ts.isExpressionStatement(n) && ts.isCallExpression(n.expression) ? n.expression : ts.isCallExpression(n) ? n : null;
      if (call) {
        const k = classify(call);
        const cb = cbOf(call);
        if (k?.kind === 'describe' && cb) {
          const t = titleOf(call.arguments[0]); describeTitles.push(t);
          const c = [...chain, nextId++];
          chainRanges.push({ start: cb.body.getStart(sf), end: cb.body.getEnd(), chain: c });
          if (retryOpt(call)) retryChains.push({ chain: c, node: call });
          walk(cb.body, c, [...titles, t], loopVars); return;
        }
        if (k?.kind === 'hook' && cb) { scopes.push({ chain, node: cb.body, hook: true }); return; }
        if (k?.kind === 'test') {
          if (cb && !k.skipped) tests.push({ chain, cb, body: cb.body, decl: call, title: [...titles, titleOf(call.arguments[0])].join(' > '), line: lineOf(call), each: k.each, loopVars, retry: retryOpt(call) });
          return;
        }
        // [rows].forEach((row) => { it(...) }): one syntactic test, parametrized by the callback parameters
        const fn = unparen(call.arguments[0]);
        if (!k && ts.isPropertyAccessExpression(call.expression) && LOOP_ITER.test(call.expression.name.text) && isFn(fn) && hasTestInside(fn.body)) {
          const c = [...chain, nextId++];
          chainRanges.push({ start: fn.body.getStart(sf), end: fn.body.getEnd(), chain: c });
          scopes.push({ chain: c, node: call.expression.expression });
          const vars = [...(loopVars ?? []), ...fn.parameters.flatMap((p) => bindingNames(p.name))];
          if (ts.isBlock(fn.body)) walk(fn.body, c, titles, vars); else visitStmt(fn.body, c, titles, vars);
          return;
        }
      }
      if (isLoop(n) && hasTestInside(n.statement)) {
        const c = [...chain, nextId++];
        chainRanges.push({ start: n.statement.getStart(sf), end: n.statement.getEnd(), chain: c });
        const vars = [...(loopVars ?? [])];
        const init = n.initializer;
        if (init && ts.isVariableDeclarationList(init)) for (const d of init.declarations) bindingNames(d.name, vars);
        for (const part of [n.initializer, n.condition, n.incrementor, n.expression]) if (part) scopes.push({ chain: c, node: part });
        if (ts.isBlock(n.statement)) walk(n.statement, c, titles, vars); else visitStmt(n.statement, c, titles, vars);
        return;
      }
      scopes.push({ chain, node: n });
    };
    const walk = (node, chain, titles, loopVars = null) => { ts.forEachChild(node, (n) => visitStmt(n, chain, titles, loopVars)); };
    walk(sf, [], []);
    const chainAt = (pos) => { let best = []; for (const r of chainRanges) if (r.start <= pos && pos < r.end && r.chain.length > best.length) best = r.chain; return best; };
    const isPrefix = (a, b) => a.length <= b.length && a.every((x, i) => x === b[i]);
    const isTestish = (n) => ts.isCallExpression(n) && ['test', 'describe'].includes(classify(n)?.kind) && !!cbOf(n);
    const skipNested = (root) => (n) => n !== root && isTestish(n);
    const declCache = new Map();
    const declsOf = (node) => {
      if (declCache.has(node)) return declCache.get(node);
      const out = [];
      const skip = skipNested(node);
      (function w(n) { if (skip(n)) return; if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) out.push(n); ts.forEachChild(n, w); })(node);
      declCache.set(node, out);
      return out;
    };
    const srcCache = new Map();
    const scopeSources = (node) => {
      if (srcCache.has(node)) return srcCache.get(node);
      const s = new Sources();
      collectSources(node, s, skipNested(node), helperMap);
      srcCache.set(node, s);
      return s;
    };
    const ranges = tests.map((t) => [t.decl.getStart(sf), t.decl.getEnd(), t]).sort((a, b) => a[0] - b[0]);
    const testAt = (pos) => {
      let lo = 0, hi = ranges.length - 1, hit = null;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (ranges[mid][0] <= pos) { hit = ranges[mid]; lo = mid + 1; } else hi = mid - 1; }
      return hit && pos < hit[1] ? hit[2] : null;
    };
    const addFinding = (rule, node, extra = {}) => {
      const t = testAt(node.getStart(sf));
      findings.push({ rule, file: rel, line: lineOf(node), test: t ? t.title : null, snippet: clip(node.getText(sf)), ...extra });
    };

    // SUT variables: assigned from module.get(ProdClass) / TestBed.inject / new ProdClass / createComponent(...).componentInstance
    const sutVars = new Set();
    const prodClassLocal = new Set([...imports].filter(([, i]) => isSutFile(i.abs)).map(([k]) => k));
    (function v(n) {
      if ((ts.isVariableDeclaration(n) || ts.isBinaryExpression(n)) ) {
        const name = ts.isVariableDeclaration(n) ? (ts.isIdentifier(n.name) ? n.name.text : null) : n.operatorToken.kind === SK.EqualsToken ? pathOf(n.left) : null;
        const init = ts.isVariableDeclaration(n) ? n.initializer : n.operatorToken.kind === SK.EqualsToken ? n.right : null;
        if (name && init) {
          const t = init.getText(sf);
          if ([...prodClassLocal].some((c) => new RegExp(`(get|inject|resolve|createComponent|new)\\s*(<[^>]*>)?\\(?\\s*${c}\\b`).test(t))) sutVars.add(name.replace(/^this\./, ''));
          else if (/componentInstance$/.test(t)) sutVars.add(name);
        }
      }
      ts.forEachChild(n, v);
    })(sf);
    const isSutRecv = (e) => { const r = rootId(e); return !!r && (sutVars.has(r) || /^(sut|service|controller|component|guard|handler|processor|resolver|interceptor|pipe)$/.test(r)); };

    // ---------- file-level and node-level flags
    const guardContext = GUARD_CONTEXT_RE.test(rel) || describeTitles.some((t) => GUARD_CONTEXT_RE.test(t)) || tests.some((t) => GUARD_CONTEXT_RE.test(t.title));
    const returnsTrue = (e) => {
      e = unparen(e);
      if (!e) return false;
      if (e.kind === SK.TrueKeyword) return true;
      if (isFn(e)) return returnsOf(e).length > 0 && returnsOf(e).every(returnsTrue);
      if (ts.isCallExpression(e)) {
        const p = pathOf(e.expression);
        if (['Promise.resolve', 'of'].includes(p)) return returnsTrue(e.arguments[0]);
        if (/^(jest|vi)\.fn$/.test(p)) return returnsTrue(e.arguments[0]);
        if (/^mock(Return|Resolved)Value(Once)?$/.test(calleeName(e))) return returnsTrue(e.arguments[0]);
        if (/^mockImplementation(Once)?$/.test(calleeName(e))) return returnsTrue(e.arguments[0]);
      }
      return false;
    };
    const returnsFalse = (e) => {
      e = unparen(e);
      if (!e) return false;
      if (e.kind === SK.FalseKeyword) return true;
      if (isFn(e) || ts.isMethodDeclaration(e)) { const r = returnsOf(e); return r.length > 0 && r.every(returnsFalse); }
      if (ts.isCallExpression(e)) {
        const p = pathOf(e.expression);
        if (['Promise.resolve', 'of'].includes(p)) return returnsFalse(e.arguments[0]);
        if (/^(jest|vi)\.fn$/.test(p)) return returnsFalse(e.arguments[0]);
        if (/^mockRejectedValue(Once)?$/.test(calleeName(e))) return true;
        if (/^mock(Return|Resolved)Value(Once)?$/.test(calleeName(e))) return returnsFalse(e.arguments[0]);
        if (/^mockImplementation(Once)?$/.test(calleeName(e))) return returnsFalse(e.arguments[0]);
      }
      return false;
    };
    // a permission / guard double: allow (always true), deny (false or rejects), other (decides), null (bare jest.fn())
    const PERM_WORD = /guard|permission|authori[sz]|isAllowed|hasRole|hasAccess/i;
    const PERM_CAN = /^can$|^can[A-Z]|[a-z]Can[A-Z]/;
    const PERM_EXCL = /canActivate|canGoBack|canGoForward|canOpenURL|canShare|canDismiss|canPop|canScroll|canMakePayments|Linking|PermissionsAndroid|Notifications|requestPermission|getPermission|Camera|Location|MediaLibrary|Contacts|Calendar|Tracking|Biometr/i;
    const permKey = (name) => !!name && (PERM_WORD.test(name) || PERM_CAN.test(name)) && !PERM_EXCL.test(name);
    const valueKind = (e) => {
      e = unparen(e);
      if (!e) return null;
      // a bare true / false is data (a DTO flag, a prop), not a double: only functions and mocks decide anything
      if (e.kind === SK.TrueKeyword || e.kind === SK.FalseKeyword) return null;
      if (returnsTrue(e)) return 'allow';
      if (returnsFalse(e)) return 'deny';
      if (ts.isCallExpression(e) && /^(jest|vi)\.fn$/.test(pathOf(e.expression)) && !e.arguments.length) return null;
      if (isFn(e) || ts.isMethodDeclaration(e)) return returnsOf(e).length ? 'other' : null;
      return null;
    };
    const permAllows = [];
    const permBlocked = new Set();
    const notePerm = (key, kind, node) => { if (!kind) return; if (kind === 'allow') permAllows.push({ key, node }); else permBlocked.add(key); };
    const isPermissionRecv = (t) => !/Linking|PermissionsAndroid|Notifications\.|PermissionsIOS|requestPermission|getPermission/i.test(t) && (/(?<![a-z])can[A-Z]|[a-z]Can[A-Z]/.test(t) || /permission|authoriz|isAllowed|hasRole|hasPermission|canActivate|isAdmin|isMember|belongsTo/i.test(t));
    const inTestBody = (n) => !!testAt(n.getStart(sf));
    (function v(n) {
      if (ts.isCallExpression(n)) {
        const p = pathOf(n.expression);
        const name = calleeName(n);
        // MOCK_NON_OWNED / MOCKS_SUT via jest.mock / vi.mock
        if (/^(jest|vi)\.(mock|doMock)$/.test(p) && n.arguments[0] && isStrLit(unparen(n.arguments[0]))) {
          const spec = unparen(n.arguments[0]).text;
          const res = resolveModule(abs, spec);
          if (res.local && res.abs && isSutFile(res.abs)) addFinding('MOCKS_SUT', n, { detail: 'module of the unit under test is mocked' });
          else if (!res.local && !spec.startsWith('.') && !NODE_BUILTIN.test(spec) && !isNativeOnlyPkg(spec) && !isAdapterSpec && !/^(@nestjs|@angular|rxjs|react$|react\/)/.test(spec)) addFinding('MOCK_NON_OWNED', n, { detail: `npm package ${pkgName(spec)}` });
        }
        // aws-sdk-client-mock / spying on a third-party class prototype
        if (!isAdapterSpec && (p === 'mockClient' || (/^(jest|vi)\.spyOn$/.test(p) && n.arguments[0] && /\.prototype$/.test(n.arguments[0].getText(sf))))) {
          const r = rootId(n.arguments[0]);
          const imp = r && imports.get(r);
          if (imp && !imp.local && !NODE_BUILTIN.test(imp.spec) && !isNativeOnlyPkg(imp.spec) && !/Logger|Console/.test(r)) addFinding('MOCK_NON_OWNED', n, { detail: `third-party type ${r} from ${pkgName(imp.spec)}` });
        }
        // MOCKS_SUT via spyOn(sut, 'method').mock*
        if (/^(jest|vi)\.spyOn$/.test(p) && n.arguments.length >= 2 && isSutRecv(n.arguments[0]) && isStrLit(unparen(n.arguments[1]))) {
          const m = unparen(n.arguments[1]).text;
          let chained = false;
          for (let q = n; q.parent && ts.isPropertyAccessExpression(q.parent); q = q.parent.parent) { if (/^mock(Return|Resolved|Rejected|Implementation)/.test(q.parent.name.text)) chained = true; if (!ts.isCallExpression(q.parent.parent)) break; }
          const decl = n.parent && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name) ? n.parent.name.text : null;
          if (decl && new RegExp(`\\b${decl}\\.mock(Return|Resolved|Rejected|Implementation)`).test(text)) chained = true;
          if (chained && (!prod.prod || prod.methods.has(m) || prod.privates.has(m))) addFinding('MOCKS_SUT', n, { detail: `own method ${m} of the unit under test is stubbed` });
        }
        // RETRY_MASK: jest.retryTimes(n) / mocha this.retries(n) reach every test in the enclosing scope
        if ((p === 'jest.retryTimes' || p === 'this.retries') && n.arguments[0] && unparen(n.arguments[0]).getText(sf) !== '0') retryChains.push({ chain: chainAt(n.getStart(sf)), node: n });
        // ALLOW_ALL_DOUBLE (mock-call form): perm.mockReturnValue(true), jest.spyOn(svc, 'canRefund').mockResolvedValue(true)
        if (/^mock(Return|Resolved|Rejected)Value(Once)?$|^mockImplementation(Once)?$/.test(name) && ts.isPropertyAccessExpression(n.expression)) {
          let recv = unparen(n.expression.expression);
          if (ts.isCallExpression(recv) && /^(jest|vi)\.mocked$/.test(pathOf(recv.expression)) && recv.arguments[0]) recv = unparen(recv.arguments[0]);
          const key = ts.isCallExpression(recv) && /^(jest|vi)\.spyOn$/.test(pathOf(recv.expression)) && recv.arguments[1] && isStrLit(unparen(recv.arguments[1])) ? unparen(recv.arguments[1]).text : ts.isPropertyAccessExpression(recv) ? recv.name.text : ts.isIdentifier(recv) ? recv.text : null;
          if (permKey(key)) notePerm(key, /Rejected/.test(name) ? 'deny' : /Implementation/.test(name) ? valueKind(n.arguments[0]) : returnsTrue(n.arguments[0]) ? 'allow' : returnsFalse(n.arguments[0]) ? 'deny' : 'other', n);
        }
        // REFLECTION
        if (/^Reflect\.\w+$/.test(p) || /^Object\.(getOwnPropertyNames|getOwnPropertyDescriptors?|getPrototypeOf)$/.test(p)) {
          if (inTestBody(n)) addFinding('REFLECTION', n, { detail: /getMetadata/.test(p) ? 'decorator metadata read directly; an HTTP-level test proves the decorator works' : 'reflection on the unit' });
        }
        // GUARD_BYPASS: overrideGuard(...).useValue({ canActivate: true-ish }) anywhere, or blanket permission true in setup
        if (guardContext && name === 'useValue' && ts.isPropertyAccessExpression(n.expression) && /overrideGuard|overrideProvider\([^)]*Guard/.test(n.expression.expression.getText(sf))) {
          const arg = unparen(n.arguments[0]);
          const ca = arg && ts.isObjectLiteralExpression(arg) && arg.properties.find((x) => x.name && x.name.getText() === 'canActivate');
          const caVal = ca && (ts.isPropertyAssignment(ca) ? ca.initializer : ts.isMethodDeclaration(ca) ? ca : null);
          if (caVal && (ts.isMethodDeclaration(caVal) ? returnsOf(caVal).every(returnsTrue) && returnsOf(caVal).length > 0 : returnsTrue(caVal))) {
            const og = n.expression.expression;
            const guard = ts.isCallExpression(og) && og.arguments[0] ? og.arguments[0].getText(sf) : '?';
            const stem = guard.replace(/Guard$/, '').replace(/([a-z])([A-Z])/g, '$1[-_ ]?$2');
            const subject = stem.length > 2 && (new RegExp(stem, 'i').test(rel) || describeTitles.some((d) => new RegExp(stem, 'i').test(d)));
            const t = testAt(n.getStart(sf));
            findings.push({ rule: 'GUARD_BYPASS', file: rel, line: lineOf(og.expression && ts.isPropertyAccessExpression(og.expression) ? og.expression.name : n), test: t ? t.title : null, snippet: `overrideGuard(${guard}).useValue(${clip(n.arguments[0].getText(sf))})`, detail: subject ? `the guard this spec is about (${guard}) is overridden to always allow` : `${guard} overridden to always allow (collateral; check it is not the behavior under test)`, subject });
          }
        }
        if (guardContext && !inTestBody(n) && /^mock(Return|Resolved)Value(Once)?$/.test(name) && returnsTrue(n) && ts.isPropertyAccessExpression(n.expression) && isPermissionRecv(n.expression.expression.getText(sf))) addFinding('GUARD_BYPASS', n, { detail: 'permission check stubbed to true for every test in scope' });
      }
      // ALLOW_ALL_DOUBLE (declaration form): { can: jest.fn(() => true) }, const hasPermission = jest.fn().mockReturnValue(true)
      if ((ts.isPropertyAssignment(n) || ts.isVariableDeclaration(n)) && n.name && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) && n.initializer && permKey(n.name.text)) notePerm(n.name.text, valueKind(n.initializer), n);
      else if (ts.isMethodDeclaration(n) && ts.isObjectLiteralExpression(n.parent) && n.name && ts.isIdentifier(n.name) && permKey(n.name.text)) notePerm(n.name.text, valueKind(n), n);
      if (ts.isCallExpression(n)) { /* handled above */ } else if (guardContext && ts.isPropertyAssignment(n) && n.name.getText() === 'canActivate' && returnsTrue(n.initializer) && !inTestBody(n)) {
        // useValue: { canActivate: () => true } on a provider
        const lit = n.parent;
        const owner = lit?.parent;
        if (owner && ts.isPropertyAssignment(owner) && owner.name.getText() === 'useValue') addFinding('GUARD_BYPASS', n, { detail: 'guard provider replaced by an allow-all double' });
      } else if ((ts.isElementAccessExpression(n) && isStrLit(unparen(n.argumentExpression))) || (ts.isPropertyAccessExpression(n) && ts.isParenthesizedExpression(n.expression) && ts.isAsExpression(n.expression.expression))) {
        // PRIVATE_ACCESS: sut['priv'] or (sut as any).priv / (sut as unknown as {..}).priv
        if (inTestBody(n)) {
          const member = ts.isElementAccessExpression(n) ? unparen(n.argumentExpression).text : n.name.text;
          const target = n.expression;
          const viaAny = ts.isPropertyAccessExpression(n) && /\bas\s+(any|unknown|never|\{)/.test(target.getText(sf));
          if ((isSutRecv(target) || viaAny) && (prod.privates.has(member) || (!prod.prod && viaAny && isSutRecv(target)))) addFinding('PRIVATE_ACCESS', n, { detail: `private member ${member}` });
        }
      } else if (ts.isPropertyAccessExpression(n) && ts.isPrivateIdentifier?.(n.name) && inTestBody(n)) addFinding('PRIVATE_ACCESS', n, { detail: 'ES private field' });
      ts.forEachChild(n, v);
    })(sf);

    // an allow-only permission double reaches the test it is in, or every test in the scope that sets it up; a file
    // that also makes the same double deny (or decide) exercises both sides and is not flagged
    const allowFor = new Map();
    for (const a of permAllows) {
      if (permBlocked.has(a.key)) continue;
      const pos = a.node.getStart(sf);
      const own = testAt(pos);
      const hit = own ? [own] : tests.filter((t) => isPrefix(chainAt(pos), t.chain));
      for (const t of hit) if (!allowFor.has(t)) allowFor.set(t, a.node);
    }

    // expect.assertions / hasAssertions anywhere in setup scope or the test
    const countMemo = new Map();
    const declaresCount = (nodes) => nodes.some((nd) => {
      if (!countMemo.has(nd)) countMemo.set(nd, /expect\.(assertions|hasAssertions)\s*\(/.test(nd.getText(sf)));
      return countMemo.get(nd);
    });

    const HTTP_2XX = { OK: 200, CREATED: 201, ACCEPTED: 202, NO_CONTENT: 204 };
    const statusCode = (e) => {
      e = e && unparen(e);
      if (!e) return null;
      if (ts.isNumericLiteral(e)) { const v = Number(e.text); return v >= 100 && v < 600 ? v : null; }
      const m = /^(HttpStatus|StatusCodes|HTTP_STATUS)\.(\w+)$/.exec(pathOf(e));
      return m ? HTTP_2XX[m[2]] ?? 400 : null;
    };
    // the HTTP status code an assertion checks, or null
    function statusOf(a) {
      if (a.matcher === 'supertest.expect') return a.args.length === 1 ? statusCode(a.args[0]) : null;
      if (a.kind || !a.actual || a.mods.includes('not') || !['toBe', 'toEqual', 'toStrictEqual'].includes(a.matcher)) return null;
      return /(^|\.)(status|statusCode)$/.test(pathOf(unparen(a.actual))) ? statusCode(a.args[0]) : null;
    }
    // a spec that asserts 401 / 403 somewhere is an authorization matrix: a row that checks only a 2xx status is the
    // allow side of the gate (a row that also checks the body weakly is still flagged)
    const authzMatrix = /(\.(status|statusCode)\)\s*\.\s*(toBe|toEqual|toStrictEqual)\(\s*(401|403|HttpStatus\.(UNAUTHORIZED|FORBIDDEN))\s*\)|\.expect\(\s*(401|403)\s*\))/.test(text);
    const isHeaderCheck = (a) => a.matcher === 'supertest.expect' && a.args.length === 2 && isStrLit(unparen(a.args[0]));
    // a short inline snapshot of literal data is an explicit oracle the reviewer can read, not a regenerated blob:
    // at most INLINE_SNAPSHOT_MAX_LEAVES leaf values in at most INLINE_SNAPSHOT_MAX_LINES lines, no property
    // matchers and nothing generated (Any<...>, dates, uuids, long numbers, functions)
    const INLINE_SNAPSHOT_MAX_LEAVES = 6;
    const INLINE_SNAPSHOT_MAX_LINES = 12;
    const GENERATED = /Any<|ObjectContaining|ArrayContaining|StringMatching|\[Function|\[MockFunction|\d{4}-\d{2}-\d{2}T\d{2}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}|\b\d{10,}\b/i;
    function literalInlineSnapshot(a) {
      if (!/^(toMatchInlineSnapshot|toThrowErrorMatchingInlineSnapshot)$/.test(a.matcher) || a.args.length !== 1) return false;
      const arg = unparen(a.args[0]);
      if (!isStrLit(arg)) return false;
      const lines = arg.text.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length || lines.length > INLINE_SNAPSHOT_MAX_LINES || GENERATED.test(arg.text)) return false;
      const leaves = lines.filter((l) => !/^([{}[\]],?|("[^"]*"|\w+):\s*[{[]|(Object|Array)\s*[{[])$/.test(l)).length;
      return leaves >= 1 && leaves <= INLINE_SNAPSHOT_MAX_LEAVES;
    }

    const results = [];
    for (const t of tests) {
      const visibleScopes = scopes.filter((s) => isPrefix(s.chain, t.chain));
      const visible = visibleScopes.map((s) => s.node);
      const src = new Sources();
      src.merge(importedSrc);
      for (const node of visible) src.merge(scopeSources(node));
      const bodySrc = new Sources();
      collectSources(t.body, bodySrc, skipNested(t.body), helperMap);
      src.merge(bodySrc);
      const declLists = [...visible, t.body].map(declsOf);
      aliasPass(declLists, src);
      if (process.env.HOLLOW_DEBUG === `${rel}:${t.line}`) process.stderr.write(`${JSON.stringify({ ids: [...src.ids], lits: [...src.lits], texts: [...src.texts].slice(0, 40), errLits: [...src.errLits] }, null, 1)}\n`);
      // it.each rows: values in the table are inputs, not doubles; nothing to do

      // SUT calls and inputs
      const called = new Set();
      const inputs = { ids: new Set(), lits: new Set(), multi: new Set() };
      const addInput = (e) => { const v2 = (n) => { if (ts.isIdentifier(n)) inputs.ids.add(n.text); else if (isStrLit(n) || ts.isNumericLiteral(n)) inputs.lits.add(n.getText(sf)); ts.forEachChild(n, v2); }; v2(e); };
      (function v(n) {
        if (skipNested(t.body)(n)) return;
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && !/mock|Mock|spy|jest|vi\b|expect/.test(n.expression.expression.getText(sf))) {
          const m = n.expression.name.text;
          const recv = n.expression.expression.getText(sf);
          if (prod.methods.has(m) || isSutRecv(n.expression.expression) || /^(this\.\w+|\w+(Service|Controller|Handler|Guard|Processor|Resolver|Gateway|Component))$/.test(recv)) {
            if (prod.methods.has(m)) called.add(m);
            n.arguments.forEach(addInput);
          } else if (/^(set|setInput|next|emit|patchValue|setValue|changeText|press)$/.test(m) || /fireEvent/.test(recv)) n.arguments.forEach(addInput); // state the test drives in
        } else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && imports.get(n.expression.text)?.prod) {
          const imp = imports.get(n.expression.text);
          if (isSutFile(imp.abs) && prod.methods.has(imp.imported)) called.add(imp.imported);
          n.arguments.forEach(addInput); // a function under test imported from production
        }
        ts.forEachChild(n, v);
      })(t.body);
      for (const p of t.cb.parameters) if (ts.isIdentifier(p.name)) inputs.ids.add(p.name.text); // it.each row params
      for (const lv of t.loopVars ?? []) inputs.ids.add(lv); // loop variables of a test declared in a loop are inputs
      for (let round = 0; round < 2; round++) {
        for (const list of declLists) for (const n of list) {
          if (!inputs.ids.has(n.name.text)) continue;
          const init = unparen(n.initializer);
          if (ts.isObjectLiteralExpression(init) && init.properties.length >= 2) inputs.multi.add(n.name.text);
          if (!ts.isCallExpression(init)) addInput(n.initializer);
          else for (const arg of init.arguments) if (ts.isObjectLiteralExpression(unparen(arg))) addInput(arg); // makeRow({ id: 'pr-1' })
        }
      }
      const sut = [...called];
      const passThrough = sut.length > 0 && sut.every((m) => prod.methods.get(m).passThrough);

      const isForwarded = (e) => {
        e = unparen(e);
        if (!e) return true;
        if (isNeutral(e) || isEchoExpr(e, src)) return true;
        const r = rootId(e);
        if (ts.isIdentifier(e)) return !!r && (inputs.ids.has(r) || src.ids.has(r));
        if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
          if (!r) return false;
          if (src.ids.has(r)) return true;
          // a field picked out of a multi-field input is a selection the SUT made, unless the SUT only forwards
          if (inputs.ids.has(r)) return passThrough || !inputs.multi.has(r);
          return false;
        }
        if (isStrLit(e) || ts.isNumericLiteral(e)) return inputs.lits.has(e.getText(sf));
        if (ts.isObjectLiteralExpression(e)) return false; // a shape the SUT assembled (mapping is behavior)
        if (ts.isArrayLiteralExpression(e)) return e.elements.every((x) => isForwarded(ts.isSpreadElement(x) ? x.expression : x));
        if (ts.isCallExpression(e) && /^expect\.(objectContaining|arrayContaining)$/.test(pathOf(e.expression))) {
          const a = unparen(e.arguments[0]);
          if (a && ts.isObjectLiteralExpression(a)) return false;
          return e.arguments.every((x) => isForwarded(x));
        }
        return false;
      };

      // ---------- assertions in the test body
      const asserts = [];
      if (/@ts-expect-error/.test(t.body.getFullText(sf))) asserts.push({ kind: 'INDEPENDENT', why: 'type-level', node: t.body, mods: [], matcher: '@ts-expect-error', args: [], live: 'live' });
      const expectAliases = new Map();
      const hasCount = declaresCount([...visible, t.body]);
      const liveness = (node) => {
        for (let n = node, prev = null; n && n !== t.body; prev = n, n = n.parent) {
          if (ts.isIfStatement(n) && prev !== n.expression) {
            const both = n.elseStatement && ASSERT_TEXT.test(n.thenStatement.getText(sf)) && ASSERT_TEXT.test(n.elseStatement.getText(sf));
            if (!both) return 'conditional';
          }
          if (ts.isConditionalExpression(n) && prev !== n.condition && !(ASSERT_TEXT.test(n.whenTrue.getText(sf)) && ASSERT_TEXT.test(n.whenFalse.getText(sf)))) return 'conditional';
          if (ts.isBinaryExpression(n) && [SK.AmpersandAmpersandToken, SK.BarBarToken, SK.QuestionQuestionToken].includes(n.operatorToken.kind) && prev === n.right) return 'conditional';
          if (ts.isCatchClause(n)) {
            const tryBlock = n.parent.tryBlock;
            if (!/\bfail\s*\(|\bthrow\b|expect\.unreachable|assert\.fail|toThrow|rejects/.test(tryBlock.getText(sf))) return 'conditional';
          }
          if (ts.isCallExpression(n) && isFn(prev) && /^(catch)$/.test(calleeName(n))) return 'conditional';
          if (ts.isCallExpression(n) && isFn(prev) && calleeName(n) === 'subscribe' && n.arguments.length > 1 && n.arguments[0] !== prev) {
            // error callback of subscribe(next, error)
            return 'conditional';
          }
          if (ts.isPropertyAssignment(n) && n.name.getText() === 'error' && isFn(prev)) return 'conditional'; // subscribe({ error: ... })
          if (isFn(n) && n.parent && ts.isCallExpression(n.parent) && /^(it|test)$/.test(rootId(n.parent.expression) ?? '')) break;
        }
        return 'live';
      };
      const push = (a) => {
        let live = a.always ? 'live' : liveness(a.node);
        if (live === 'conditional' && hasCount) live = 'live';
        a.live = live;
        asserts.push(a);
      };
      (function v(n) {
        if (skipNested(t.body)(n)) return;
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'expect') {
          const m = matcherOf(n);
          if (!m) {
            // const rejection = expect(p).rejects; await rejection.toThrow(X)
            let top = n;
            while (top.parent && ts.isPropertyAccessExpression(top.parent) && top.parent.expression === top) top = top.parent;
            if (top.parent && ts.isVariableDeclaration(top.parent) && ts.isIdentifier(top.parent.name)) expectAliases.set(top.parent.name.text, { actual: n.arguments[0], mods: top === n ? [] : top.getText(sf).slice(n.getText(sf).length).split('.').filter(Boolean) });
            else push({ kind: 'NO_MATCHER', node: n, actual: n.arguments[0], mods: [], matcher: '', args: [] });
          }
          else {
            const a = { actual: n.arguments[0], mods: m.mods, matcher: m.matcher, args: [...m.call.arguments], node: m.call };
            if ((a.mods.includes('resolves') || a.mods.includes('rejects'))) {
              const parent = m.call.parent;
              if (parent && ts.isExpressionStatement(parent)) a.unawaited = true;
            }
            push(a);
          }
        } else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
          const name = n.expression.name.text;
          const recvText = n.expression.expression.getText(sf);
          const aliasRoot = rootId(n.expression.expression);
          if (aliasRoot && expectAliases.has(aliasRoot) && !ts.isCallExpression(unparen(n.expression.expression))) {
            const al = expectAliases.get(aliasRoot);
            const extra = recvText.split('.').slice(1);
            push({ actual: al.actual, mods: [...al.mods, ...extra], matcher: name, args: [...n.arguments], node: n });
          } else if (name === 'expect' && !/^expect$/.test(recvText) && (ts.isCallExpression(unparen(n.expression.expression)) || /request|agent|supertest|res\b|response/i.test(recvText))) push({ kind: 'INDEPENDENT', why: 'supertest', node: n, mods: [], matcher: 'supertest.expect', args: [...n.arguments] });
          else if (name === 'expectOne') push({ kind: 'INDEPENDENT', why: 'http-request', node: n, mods: [], matcher: 'expectOne', args: [...n.arguments] });
          else if (name === 'expectNone') push({ kind: 'INTERACTION_NEGATIVE', node: n, mods: [], matcher: 'expectNone', args: [...n.arguments] });
          else if (/^expect[A-Z]\w*$/.test(name) && !prod.methods.has(name) && !isSutRecv(n.expression.expression) && !/^expect\(/.test(recvText) && !/\b(jest|vi|mock\w*|spy\w*)\b/.test(recvText)) push({ kind: 'INDEPENDENT', why: `helper ${recvText}.${name} (unresolved)`, node: n, mods: [], matcher: name, args: [...n.arguments] });
          else if (/^fc\.(assert|modelRun|asyncModelRun|scheduledModelRun)$/.test(pathOf(n.expression))) push({ kind: 'INDEPENDENT', why: 'property', node: n, mods: [], matcher: 'fc.assert', args: [] });
          else if (/^assert\.(equal|strictEqual|deepEqual|deepStrictEqual|notEqual|notStrictEqual|notDeepStrictEqual|match|throws|rejects|doesNotMatch)$/.test(pathOf(n.expression))) push({ actual: n.arguments[0], mods: /not|doesNot/.test(name) ? ['not'] : [], matcher: /throws|rejects/.test(name) ? 'toThrow' : 'toEqual', args: [...n.arguments].slice(1, 2), node: n, viaAssert: true });
          else if (pathOf(n.expression) === 'assert.ok') push({ kind: 'WEAK', node: n, mods: [], matcher: 'assert.ok', args: [] });
          else if (RNTL_QUERY.test(name) && /^(get|find)/.test(name) && isImplicitStatement(n)) push({ kind: 'PRESENCE', node: n, mods: [], matcher: name, args: [...n.arguments], implicit: true });
        } else if (ts.isThrowStatement(n)) {
          push({ kind: 'INDEPENDENT', why: 'throw', node: n, mods: [], matcher: 'throw', args: [], always: true });
        } else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
          const nm = n.expression.text;
          if (RNTL_QUERY.test(nm) && /^(get|find)/.test(nm) && isImplicitStatement(n)) push({ kind: 'PRESENCE', node: n, mods: [], matcher: nm, args: [...n.arguments], implicit: true });
          else if (nm === 'assert') push({ kind: 'WEAK', node: n, mods: [], matcher: 'assert', args: [] });
          else if (n.typeArguments?.length && /^(expect|assert)[A-Z]\w*$/.test(nm)) push({ kind: 'INDEPENDENT', why: 'type-level', node: n, mods: [], matcher: nm, args: [], always: true });
          else if (helperMap.has(nm) && helperMap.get(nm).assertKind) push({ kind: helperMap.get(nm).assertKind === 'strong' ? 'INDEPENDENT' : 'WEAK_HELPER', why: `helper ${nm}`, node: n, mods: [], matcher: nm, args: [] });
          else if (/^(expect|assert|verify|check|should)[A-Z]\w*$/.test(nm) && !helperMap.has(nm)) push({ kind: 'INDEPENDENT', why: `helper ${nm} (unresolved)`, node: n, mods: [], matcher: nm, args: [] });
        }
        ts.forEachChild(n, v);
      })(t.body);

      // ---------- classify each assertion
      const flags = new Set();
      const assertionFlag = (rule, node, detail) => { flags.add(rule); findings.push({ rule, file: rel, line: lineOf(node), test: t.title, snippet: clip(node.getText(sf)), detail }); };
      const prodCallIn = (e) => {
        let hit = null;
        (function v(n) {
          if (hit) return;
          if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
            const r = ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? rootId(n.expression) : null;
            const imp = r && imports.get(r);
            if (imp?.prod && !prodClassLocal.has(r) && !(ts.isNewExpression(n) && /Error|Exception|Date|Decimal|Money/.test(r))) { hit = r; return; }
          }
          ts.forEachChild(n, v);
        })(e);
        return hit;
      };
      // functions of the module under test called inside an expression (not constructors: new Money(5) is a value)
      const sutFnsIn = (e) => {
        const out = new Set();
        (function v(n) {
          if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && prodClassLocal.has(n.expression.text) && !prod.classes.has(imports.get(n.expression.text)?.imported)) out.add(n.expression.text);
          ts.forEachChild(n, v);
        })(e);
        return out;
      };
      // aliases computed by production code: const expected = formatMoney(x)
      const prodAliases = new Map();
      const sutAliases = new Map();
      for (const list of declLists) for (const n of list) {
        if (/expected|expect|want|should/i.test(n.name.text)) {
          const h = prodCallIn(n.initializer); if (h) prodAliases.set(n.name.text, h);
          const f = [...sutFnsIn(n.initializer)]; if (f.length) sutAliases.set(n.name.text, f);
        }
      }

      const classifyAssertion = (a) => {
        if (a.kind) return a.kind === 'PRESENCE' ? (a.implicit ? (presenceKind(a.args[0], a.matcher) === 'INDEPENDENT' ? 'INDEPENDENT' : 'PRESENCE') : presenceKind(a.args[0], a.matcher)) : a.kind;
        const neg = a.mods.includes('not');
        const actual = a.actual ? unparen(a.actual) : null;
        const actualText = actual ? actual.getText(sf) : '';
        if (SNAPSHOT.has(a.matcher)) return literalInlineSnapshot(a) ? 'INDEPENDENT' : 'SNAPSHOT';
        // assertions on what a double received (.mock.calls)
        const recording = actual && (ts.isPropertyAccessExpression(actual) || ts.isElementAccessExpression(actual)) && !/\(/.test(actualText) && (fakeNames.has(rootId(actual)) || RECORDING_NAME.test(rootId(actual) ?? ''));
        if (/\.mock\.(calls|results|lastCall)/.test(actualText) || (actual && src.captured.has(rootId(actual))) || recording) {
          if (WEAK.has(a.matcher) || !a.args.length) return 'WEAK';
          if (neg) return 'INTERACTION_NEGATIVE';
          if (a.args.length === 1 && (isEmptyLit(unparen(a.args[0])) || (a.matcher === 'toHaveLength' && a.args[0].getText(sf) === '0'))) return 'INTERACTION_NEGATIVE'; // nothing was sent
          if (a.args.every(isForwarded)) return outbound(actualText) ? 'EFFECT' : 'INTERACTION_FORWARD';
          const via = src.capturedFrom.get(rootId(actual));
          return isEffect(via !== undefined ? via || 'captured' : actualText) || (via === '' && !recording) ? 'EFFECT' : 'INTERACTION_COMPUTED';
        }
        if (CALLED.has(a.matcher)) {
          if (/Times$/.test(a.matcher) && a.args[0] && a.args[0].getText(sf) === '0') return 'INTERACTION_NEGATIVE';
          if (neg) return 'INTERACTION_NEGATIVE';
          if (!a.args.length) return a.matcher === 'toHaveBeenCalledOnce' ? 'INTERACTION_FORWARD' : 'WEAK';
          if (/Times$/.test(a.matcher)) return a.args[0].getText(sf) === '1' ? (callbackProp(actualText) ? 'EFFECT' : 'INTERACTION_FORWARD') : 'INTERACTION_COMPUTED';
          if (a.args.every(isForwarded)) return outbound(actualText) ? 'EFFECT' : 'INTERACTION_FORWARD';
          return isEffect(actualText) ? 'EFFECT' : 'INTERACTION_COMPUTED';
        }
        if (a.matcher === 'toBeInstanceOf' && a.mods.includes('rejects')) return 'INDEPENDENT';
        // type-only checks: typeof x is 'number', toBeInstanceOf, values that are all expect.any(...)
        if (actual && ts.isTypeOfExpression(actual) && ['toBe', 'toEqual', 'toStrictEqual'].includes(a.matcher) && a.args[0] && isStrLit(unparen(a.args[0])) && (neg || unparen(a.args[0]).text !== 'undefined')) { a.typeCheck = true; return 'WEAK'; }
        if (a.matcher === 'toBeInstanceOf' && a.args[0] && /(Error|Exception)$/.test(a.args[0].getText(sf)) && !neg) return 'INDEPENDENT'; // the error class is the contract
        if (a.matcher === 'toBeInstanceOf') { a.typeCheck = true; return 'WEAK'; }
        if (['toBe', 'toEqual', 'toStrictEqual', 'toMatchObject'].includes(a.matcher) && a.args.length === 1 && !neg && onlyAny(a.args[0])) { a.typeCheck = true; return 'WEAK'; }
        if (actual && ts.isCallExpression(actual) && RNTL_QUERY.test(calleeName(actual))) {
          // RNTL / DOM query inside expect
          const q = calleeName(actual);
          const valueMatchers = /^(toHaveTextContent|toHaveProp|toHaveStyle|toHaveAccessibilityValue|toHaveDisplayValue|toBeDisabled|toBeEnabled|toBeChecked|toBeSelected|toHaveAccessibilityState|toHaveLength|toEqual|toBe|toContain)$/;
          if (valueMatchers.test(a.matcher) && !(a.matcher === 'toHaveLength' && a.args[0]?.getText(sf) === '0')) return a.args.length && a.args.every((x) => isEchoExpr(x, src)) ? 'ECHO' : 'INDEPENDENT';
          if (/^get|^find/.test(q) && !neg) return presenceKind(actual.arguments[0], q);
          return 'PRESENCE';
        }
        if (actual && /querySelector(All)?\(/.test(actualText) && (WEAK.has(a.matcher) || a.matcher === 'toBeNull' || (a.matcher === 'toBeDefined'))) return 'PRESENCE';
        if (WEAK.has(a.matcher)) {
          if (['toBeTruthy', 'toBeFalsy'].includes(a.matcher) && actual && (BOOLISH.test(actualText.replace(/\s+/g, '')) || ts.isBinaryExpression(actual) || ts.isPrefixUnaryExpression(actual))) return 'INDEPENDENT';
          return 'WEAK';
        }
        if (a.matcher === 'toBeUndefined' || a.matcher === 'toBeNull') {
          if (neg) return 'WEAK';
          if (a.mods.includes('resolves') && a.matcher === 'toBeUndefined') return 'WEAK'; // resolves to void
          if (a.matcher === 'toBeUndefined' && actual && (ts.isIdentifier(actual) || ts.isCallExpression(actual))) return 'WEAK';
          return 'INDEPENDENT'; // a specific field is absent / null
        }
        if (THROWS.has(a.matcher)) {
          if (neg || !a.args.length) return 'WEAK';
          const arg = unparen(a.args[0]);
          if (ts.isIdentifier(arg) && (src.errIds.has(arg.text) || src.ids.has(arg.text))) return 'ECHO';
          if (isStrLit(arg) && src.errLits.has(arg.text)) return 'ECHO';
          return 'INDEPENDENT';
        }
        if (a.matcher === 'toHaveProperty' && a.args.length < 2) return neg ? 'INDEPENDENT' : 'WEAK';
        if (/^toBeGreaterThan(OrEqual)?$/.test(a.matcher) && /^(0|1)$/.test(a.args[0]?.getText(sf) ?? '') && !(a.matcher === 'toBeGreaterThan' && a.args[0].getText(sf) === '1')) return 'WEAK';
        if (a.args.length === 1 && isNeutral(unparen(a.args[0])) && /^expect\.(any\((Object|Array|String|Number|Function)\)|anything)/.test(a.args[0].getText(sf).replace(/\s/g, ''))) return 'WEAK';
        if (/^(toBeLessThan|toBeLessThanOrEqual|toBeGreaterThan|toBeGreaterThanOrEqual|toBeCloseTo)$/.test(a.matcher)) return 'INDEPENDENT'; // a relation the SUT must satisfy
        if (actual && isEchoExpr(actual, src) && rootId(actual) && src.ids.has(rootId(actual))) return 'ECHO';
        if (neg) return 'INDEPENDENT';
        if (a.args.length === 1 && isEmptyLit(unparen(a.args[0])) && bodySrc.empty) return 'WEAK'; // [] in, [] out (double set in this test)
        // a literal the test also drove in as input could have been chosen by the SUT: not an echo
        const inputLit = (x) => {
          const u = unparen(x);
          if (isStrLit(u) || ts.isNumericLiteral(u)) return inputs.lits.has(u.getText(sf));
          if (ts.isArrayLiteralExpression(u)) return u.elements.length > 0 && u.elements.every(inputLit);
          return false;
        };
        if (a.args.length && a.args.every((x) => (isEchoExpr(x, src) && !inputLit(x)) || isNeutral(unparen(x)))) return 'ECHO';
        return 'INDEPENDENT';
      };
      function onlyAny(e) {
        e = unparen(e);
        if (!e) return false;
        if (isNeutral(e)) return true;
        if (ts.isObjectLiteralExpression(e)) return e.properties.length > 0 && e.properties.every((p) => ts.isPropertyAssignment(p) && onlyAny(p.initializer));
        if (ts.isArrayLiteralExpression(e)) return e.elements.length > 0 && e.elements.every(onlyAny);
        return false;
      }
      // getByText('Ann Lee') where a double returned 'Ann Lee' is a render echo; getByText('2 waiting') where a double
      // returned waiting: 2 is text the SUT composed from the data (a value oracle); anything else is presence
      function presenceKind(arg, query) {
        const x = arg && unparen(arg);
        if (!x) return 'PRESENCE';
        if (isEchoExpr(x, src)) return 'ECHO';
        if (!isStrLit(x) || !/Text|DisplayValue|LabelText/.test(query ?? '')) return 'PRESENCE';
        const tokens = x.text.split(/[^A-Za-z0-9.]+/).filter(Boolean);
        const composed = [...src.lits].some((l) => {
          const v = l.slice(2);
          if (v === x.text) return false;
          return l.startsWith('n:') ? tokens.includes(v) : v.length >= 3 && x.text.includes(v);
        });
        return composed ? 'INDEPENDENT' : 'PRESENCE';
      }
      // forwarded data still counts when it leaves the system (email, queue, notification, a callback prop, navigation)
      // and the SUT is not a mere pass-through
      function callbackProp(actualText) {
        const last = actualText.replace(/\.mock\.(calls|results|lastCall).*$/s, '').split('.').pop().replace(/\W/g, '');
        return /^(on[A-Z]\w*|navigate|mockNavigate|mockOn[A-Z]\w*|goBack|mockGoBack)$/.test(last);
      }
      function outbound(actualText) {
        if (passThrough || LOGGER.test(actualText)) return false;
        const callee = actualText.replace(/\.mock\.(calls|results|lastCall).*$/s, '');
        return EFFECT_RECV.test(callee) || callbackProp(actualText) || isAdapterSpec;
      }
      function isEffect(actualText) {
        const callee = actualText.replace(/\.mock\.(calls|results|lastCall).*$/s, '').replace(/^jest\.mocked\(|^vi\.mocked\(|\)$/g, '');
        if (LOGGER.test(callee)) return false;
        if (isAdapterSpec) return true; // in an adapter's own spec the outgoing SDK call is the contract
        const last = callee.split('.').pop().replace(/\W/g, '');
        return EFFECT_RECV.test(callee) || EFFECT_METHOD.test(last) || /^mock(Navigate|Push|Replace|Router|Emit|Send|Publish|Track|On[A-Z]\w*)/.test(last) || /^on[A-Z]\w*$/.test(last);
      }

      const countTitle = /\b(once|one (request|call|query|fetch|load|read)|single|dedup\w*|cach\w*|again|re-?fetch\w*|re-?resolv\w*|poll\w*|only one|N\+1|throttl\w*|debounc\w*|retr\w*|without waiting|backoff|at most|exactly|one event)\b/i.test(`${t.title} ${path.basename(rel)}`);
      const timesSeen = new Map();
      const kinds = asserts.map((a) => {
        if (a.kind === 'NO_MATCHER') return 'NO_MATCHER';
        let k = classifyAssertion(a);
        if (k === 'EFFECT') k = 'INDEPENDENT_EFFECT';
        if (k === 'INTERACTION_FORWARD' && /Times$/.test(a.matcher) && a.actual) {
          const key = a.actual.getText(sf);
          // the same count asserted again after more activity means "not called again"; a title about once / caching
          // / polling makes the count itself the behavior
          if (timesSeen.has(key) || countTitle) { k = 'INTERACTION_COMPUTED'; a.countIsBehavior = true; }
          timesSeen.set(key, true);
        }
        return k;
      });
      // the same value assertion repeated after more activity checks that something did NOT change (stale answer ignored)
      const seenText = new Map();
      asserts.forEach((a, i) => {
        if (kinds[i] !== 'ECHO' || !a.actual || CALLED.has(a.matcher)) return;
        const key = a.node.getText(sf).replace(/\s+/g, '');
        if (seenText.has(key)) { kinds[i] = 'INDEPENDENT'; kinds[seenText.get(key)] = 'INDEPENDENT'; } else seenText.set(key, i);
      });
      // once expect(r).toBe/toEqual(<double's value>) holds, other value checks on r are about the double too
      const echoed = new Set(asserts.filter((a, i) => kinds[i] === 'ECHO' && a.actual && ['toBe', 'toEqual', 'toStrictEqual'].includes(a.matcher) && !a.mods.includes('not') && ts.isIdentifier(unparen(a.actual))).map((a) => rootId(a.actual)).filter(Boolean));
      asserts.forEach((a, i) => { if (kinds[i] === 'INDEPENDENT' && !a.kind && a.actual && echoed.has(rootId(a.actual)) && !a.mods.includes('rejects') && !THROWS.has(a.matcher) && !CALLED.has(a.matcher)) kinds[i] = 'ECHO'; });

      // assertion-derived flags
      asserts.forEach((a, i) => {
        if (a.kind && a.kind !== 'NO_MATCHER') return;
        if (a.args?.length) {
          for (const x of a.args) {
            const ux = unparen(x);
            const h = prodCallIn(x) ?? (ts.isIdentifier(ux) && prodAliases.get(ux.text));
            if (h && !(a.actual && prodCallIn(a.actual) === h && ts.isIdentifier(ux))) { assertionFlag('PROD_IN_EXPECT', a.node, `expected value computed by production ${h}()`); break; }
            // the module under test computing its own expected value is the classic echo; the same function on both
            // sides (f(a) equals f(b)) is a metamorphic relation, not an echo
            if (a.mods?.includes('not')) continue;
            const sf2 = ts.isIdentifier(ux) && sutAliases.has(ux.text) ? sutAliases.get(ux.text) : [...sutFnsIn(x)];
            const actualFns = a.actual ? sutFnsIn(a.actual) : new Set();
            const ar = a.actual && rootId(a.actual);
            if (ar) for (const list of declLists) for (const d of list) if (d.name.text === ar) for (const f of sutFnsIn(d.initializer)) actualFns.add(f);
            const other = sf2.find((f) => !actualFns.has(f));
            if (other) { assertionFlag('PROD_IN_EXPECT', a.node, `expected value computed by the module under test (${other}())`); break; }
          }
        }
        if (/Times$/.test(a.matcher ?? '') && CALLED.has(a.matcher) && !countTitle && !(a.actual && [...timesSeen.keys()].includes(a.actual.getText(sf)) && asserts.filter((b) => b.actual && b.matcher === a.matcher && b.actual.getText(sf) === a.actual.getText(sf)).length > 1) && a.args[0] && a.args[0].getText(sf) !== '0' && a.actual && !isEffect(a.actual.getText(sf)) && !LOGGER.test(a.actual.getText(sf))) assertionFlag('CALL_COUNT_NON_CONTRACT', a.node, 'call count on a collaborator whose calls are not a published effect');
        const at = a.actual ? a.actual.getText(sf) : '';
        if (/JSON\.stringify\(/.test(at) && ['toBe', 'toEqual', 'toStrictEqual'].includes(a.matcher) && a.args[0] && (/JSON\.stringify\(/.test(a.args[0].getText(sf)) || (isStrLit(unparen(a.args[0])) && /^\s*\{\s*"[^"]*"\s*:.*,\s*"[^"]*"\s*:/s.test(unparen(a.args[0]).text)))) assertionFlag('KEY_ORDER_EQUALITY', a.node, 'serialized comparison depends on key order');
        if (/^Object\.(keys|entries)\(/.test(at) && ['toEqual', 'toStrictEqual'].includes(a.matcher) && a.args[0] && ts.isArrayLiteralExpression(unparen(a.args[0])) && unparen(a.args[0]).elements.length >= 2) assertionFlag('KEY_ORDER_EQUALITY', a.node, 'Object.keys order compared');
        void i;
      });

      // ---------- test class
      const liveIdx = asserts.map((a, i) => i).filter((i) => kinds[i] !== 'NO_MATCHER' && asserts[i].live === 'live' && !asserts[i].unawaited);
      // shown-and-hidden in one test is a UI state decision ("shows the steps and hides the PIN"), not mere presence
      const presIdx = liveIdx.filter((i) => kinds[i] === 'PRESENCE');
      const absent = (a) => a.mods.includes('not') !== (a.matcher === 'toBeNull' || a.matcher === 'toBeFalsy' || a.matcher === 'toBeUndefined');
      if (presIdx.some((i) => absent(asserts[i])) && presIdx.some((i) => !absent(asserts[i]))) for (const i of presIdx) kinds[i] = 'INDEPENDENT_UI_STATE';
      const liveKinds = liveIdx.map((i) => kinds[i]);
      const has = (k) => liveKinds.includes(k);
      let cls;
      let sub = null;
      if (!asserts.length) { cls = 'INERT'; sub = 'none'; }
      else if (!liveKinds.length) {
        cls = 'INERT';
        sub = asserts.some((a) => a.unawaited) ? 'unawaited' : asserts.some((a) => a.live === 'conditional') ? 'conditional' : 'no-matcher';
      } else if (has('INDEPENDENT') || has('INDEPENDENT_EFFECT') || has('INDEPENDENT_UI_STATE')) cls = 'HAS_INDEPENDENT_ORACLE';
      else if (has('INTERACTION_COMPUTED') || has('INTERACTION_NEGATIVE')) { cls = 'INTERACTION_ONLY'; sub = has('INTERACTION_COMPUTED') ? 'computed' : 'negative'; }
      else if (has('ECHO')) { cls = 'ECHO_ONLY'; sub = passThrough ? 'passthrough' : sut.length ? 'logic' : 'unknown'; }
      else if (has('INTERACTION_FORWARD')) { cls = 'INTERACTION_ONLY'; sub = 'forwarded'; }
      else {
        cls = 'WEAK_ONLY';
        const core = liveKinds.filter((k) => k !== 'WEAK_HELPER');
        sub = !core.length ? 'existence' : core.every((k) => k === 'SNAPSHOT') ? 'snapshot' : core.every((k) => k === 'PRESENCE' || k === 'SNAPSHOT') ? 'ui-presence' : 'existence';
      }
      if (liveKinds.length && liveKinds.every((k) => k === 'SNAPSHOT')) { flags.add('SNAPSHOT_ONLY'); findings.push({ rule: 'SNAPSHOT_ONLY', file: rel, line: t.line, test: t.title, snippet: clip(asserts[0].node.getText(sf)) }); }
      const testFlag = (rule, line, snippet, detail) => { flags.add(rule); findings.push({ rule, file: rel, line, test: t.title, snippet: clip(snippet), detail }); };
      // STATUS_ONLY: a success status is the only thing checked (no body, no stored state, no effect)
      const statusIdx = liveIdx.filter((i) => statusOf(asserts[i]) !== null);
      const restIdx = liveIdx.filter((i) => statusOf(asserts[i]) === null && !isHeaderCheck(asserts[i]));
      if (!(authzMatrix && !restIdx.length) && statusIdx.length && statusIdx.every((i) => { const c = statusOf(asserts[i]); return c >= 200 && c < 300; }) && restIdx.every((i) => ['WEAK', 'PRESENCE', 'WEAK_HELPER'].includes(kinds[i]))) testFlag('STATUS_ONLY', lineOf(asserts[statusIdx[0]].node), asserts[statusIdx[0]].node.getText(sf), 'only a success status code is asserted; the body and stored state are never checked');
      // RETRY_MASK: retries make a flaky (racy) test pass
      const retry = retryChains.find((r) => isPrefix(r.chain, t.chain));
      if (t.retry || retry) testFlag('RETRY_MASK', retry ? lineOf(retry.node) : t.line, retry ? retry.node.getText(sf) : t.decl.getText(sf).split('\n')[0], 'retries can hide the race or flake the test is about');
      // ALLOW_ALL_DOUBLE: the permission / guard double only ever allows
      if (allowFor.has(t) && (GUARD_CONTEXT_RE.test(t.title) || /\b(allow\w*|den(y|ies|ied)|forbid\w*|unauthori[sz]ed|access)\b/i.test(t.title))) { const nd = allowFor.get(t); testFlag('ALLOW_ALL_DOUBLE', lineOf(nd), nd.getText(sf), 'permission double always allows and the file never makes it deny; the authorization check is not exercised'); }
      // TYPEOF_ONLY: only types are checked, never values
      if (cls === 'WEAK_ONLY' && liveIdx.some((i) => asserts[i].typeCheck) && liveKinds.every((k) => k === 'WEAK' || k === 'WEAK_HELPER')) testFlag('TYPEOF_ONLY', t.line, asserts[liveIdx.find((i) => asserts[i].typeCheck)].node.getText(sf), 'only the type of the result is asserted');
      if (passThrough && ['ECHO_ONLY', 'INTERACTION_ONLY', 'WEAK_ONLY'].includes(cls)) { flags.add('PASSTHROUGH_SUT'); findings.push({ rule: 'PASSTHROUGH_SUT', file: rel, line: t.line, test: t.title, snippet: `${sut.join(', ')} only forwards to one collaborator`, detail: 'cover with one HTTP-level test instead of more unit assertions' }); }
      for (const f of findings) if (f.test === t.title && f.file === rel) flags.add(f.rule);

      results.push({
        file: rel, line: t.line, title: t.title, class: cls, sub, parametrized: !!(t.each || t.loopVars),
        tier: TIER_RE.test(rel) || TIER_RE.test(t.title) ? 'T0/T1' : null,
        flags: [...flags].sort(),
        sut, sutPassThrough: passThrough,
        // the title claims identity is the behavior (keeps, preserves, verbatim): the echo may be the right oracle
        identityClaim: cls === 'ECHO_ONLY' && !passThrough && /\b(keeps?|preserv\w*|retain\w*|unchanged|as[- ]is|verbatim|untouched|still|same|propagat\w*|passes? through|forward\w*|rethrow\w*)\b/i.test(t.title),
        assertions: asserts.map((a, i) => ({ kind: kinds[i], line: lineOf(a.node), live: a.unawaited ? 'unawaited' : a.live, text: clip(a.node.getText(sf)) })),
      });
    }
    return { tests: results, findings };

    function isImplicitStatement(call) {
      let p = call.parent;
      if (p && ts.isAwaitExpression(p)) p = p.parent;
      return !!p && ts.isExpressionStatement(p);
    }
  }

  return { scanFile };
}

// ---------------------------------------------------------------- report

export function scan(ts, { repo, files }) {
  const started = Date.now();
  const scanner = createScanner(ts, { repo });
  const tests = [];
  const findings = [];
  const unreadable = [];
  let filesExamined = 0;
  for (const f of files) {
    try {
      const r = scanner.scanFile(f);
      filesExamined++;
      tests.push(...r.tests);
      findings.push(...r.findings);
    } catch (e) {
      unreadable.push(`${toPosix(path.relative(repo, f))} (${e.message})`);
    }
  }
  const summary = {};
  const subSummary = {};
  for (const t of tests) {
    summary[t.class] = (summary[t.class] ?? 0) + 1;
    if (t.sub) subSummary[`${t.class}/${t.sub}`] = (subSummary[`${t.class}/${t.sub}`] ?? 0) + 1;
  }
  const flagSummary = {};
  for (const f of findings) flagSummary[f.rule] = (flagSummary[f.rule] ?? 0) + 1;
  return {
    tool: 'hollow-scan', version: 1, repo: toPosix(repo), filesExamined, testsExamined: tests.length,
    durationMs: Date.now() - started, summary, subSummary, flagSummary,
    note: 'Static hypotheses: "cannot fail / suspicious". Only a break-probe (mutation) proves a test does not fail. Confirm each finding by quoting its line.',
    unreadable, tests, findings,
  };
}

const ORDER = ['INERT', 'ECHO_ONLY', 'WEAK_ONLY', 'INTERACTION_ONLY', 'HAS_INDEPENDENT_ORACLE'];
const matchesSel = (sel, t) => sel.has(t.class) || (t.sub && sel.has(`${t.class}/${t.sub}`)) || t.flags.some((f) => sel.has(f));

export function renderText(report, { summary, only, all }) {
  const out = [];
  out.push(`hollow-scan: ${report.filesExamined} spec files, ${report.testsExamined} tests in ${(report.durationMs / 1000).toFixed(1)}s`);
  for (const c of ORDER) if (report.summary[c]) {
    const subs = Object.entries(report.subSummary).filter(([k]) => k.startsWith(`${c}/`)).map(([k, v]) => `${k.split('/')[1]} ${v}`);
    out.push(`  ${c}: ${report.summary[c]}${subs.length ? ` (${subs.join(', ')})` : ''}`);
  }
  if (Object.keys(report.flagSummary).length) out.push(`  flags: ${Object.entries(report.flagSummary).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  if (report.unreadable.length) out.push(`  unreadable: ${report.unreadable.length}`);
  if (summary) return `${out.join('\n')}\n`;
  const byTier = (a, b) => (a.tier ? 0 : 1) - (b.tier ? 0 : 1) || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line);
  for (const c of ORDER) {
    if (c === 'HAS_INDEPENDENT_ORACLE' && !all && !(only && only.has(c))) continue;
    let list = report.tests.filter((t) => t.class === c);
    if (c === 'INTERACTION_ONLY' && !only) list = list.filter((t) => t.sub === 'forwarded');
    if (only) list = list.filter((t) => matchesSel(only, t));
    if (!list.length) continue;
    out.push('', `== ${c}${c === 'INTERACTION_ONLY' && !only ? '/forwarded (computed and negative omitted; use --only INTERACTION_ONLY)' : ''} (${list.length})`);
    for (const t of list.sort(byTier)) {
      out.push(`${t.file}:${t.line}  ${t.tier ? '[T0/T1] ' : ''}${t.sub ? `[${t.sub}] ` : ''}${t.title}${t.flags.length ? `  {${t.flags.join(',')}}` : ''}`);
      for (const a of t.assertions.slice(0, 6)) out.push(`    ${a.kind}${a.live !== 'live' ? `(${a.live})` : ''} L${a.line}: ${a.text}`);
    }
  }
  const fl = report.findings.filter((f) => !['PASSTHROUGH_SUT', 'SNAPSHOT_ONLY'].includes(f.rule) && (!only || only.has(f.rule)));
  if (fl.length) {
    out.push('', `== FLAGS (${fl.length})`);
    for (const f of fl.sort((a, b) => (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0) || (a.file < b.file ? -1 : 1))) out.push(`${f.rule}  ${f.file}:${f.line}  ${f.test ?? '(setup)'}${f.detail ? `  - ${f.detail}` : ''}\n    ${f.snippet}`);
  }
  return `${out.join('\n')}\n`;
}

export async function main(argv) {
  const o = parseCli(argv);
  if (o.help) { process.stdout.write(HELP); return 0; }
  if (!o.inputs.length) throw new UsageError('Give at least one spec file or directory.');
  const repo = path.resolve(o.repo ?? findRepoRoot(path.resolve(o.inputs[0])));
  const ts = loadTypescript(repo, o.ts);
  if (!ts) { process.stderr.write(`hollow-scan: cannot resolve "typescript" from ${repo}. Pass --ts <path> or set TS_MODULE.\n`); return 3; }
  const files = listSpecs(o.inputs);
  const report = scan(ts, { repo, files });
  if (o.json) { fs.mkdirSync(path.dirname(path.resolve(o.json)), { recursive: true }); fs.writeFileSync(o.json, `${JSON.stringify(report, null, 1)}\n`); }
  process.stdout.write(renderText(report, o));
  if (report.filesExamined === 0) { process.stderr.write('hollow-scan: no spec file was read; an unread input is never clean.\n'); return 2; }
  if (o.failOn) {
    const hit = report.tests.some((t) => matchesSel(o.failOn, t)) || report.findings.some((f) => o.failOn.has(f.rule));
    if (hit) return 1;
  }
  return 0;
}

const isMain = () => { try { return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href; } catch { return false; } };
if (isMain()) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    if (err instanceof UsageError) { process.stderr.write(`${err.message}\nRun with --help for usage.\n`); process.exitCode = 64; }
    else { process.stderr.write(`${err.stack ?? err}\n`); process.exitCode = 1; }
  });
}
