// Lighter extractors for an Angular feature folder and a React Native screen folder. They emit the
// same item shape as the NestJS extractor. They find what syntax shows (guards, validators, HTTP
// calls, template branches, screen states, navigation params); what only the running UI shows stays
// in references/angular-and-rn-checklists.md.
import fs from 'node:fs';
import path from 'node:path';
import { clip, idPart, relTo } from './common.mjs';

const SENSITIVE = /(permission|role|isAdmin|admin|canEdit|canManage|can[A-Z]\w*|hasPermission|flag|feature|enabled|owner)/;

function itemStore() {
  const items = [];
  const seen = new Map();
  const add = (item) => {
    const key = `${item.kind}:${item.file}#${item.owner}#${item.detail}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    items.push({ id: n === 1 ? key : `${key}#${n}`, ...item });
  };
  return { items, add };
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;
/** File stem usable as an owner (no dots: owners are split on the first dot). */
export const stem = (f) => path.basename(f).replace(/\.(tsx?|html)$/, '').replace(/\./g, '-');

// ---------------------------------------------------------------- Angular
export function createAngularExtractor({ ts, repo }) {
  const { items, add } = itemStore();
  const parse = (f) => ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
  const lineOf = (sf, n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const ownerOf = (n, fallback) => {
    for (let p = n; p; p = p.parent) {
      if (ts.isClassDeclaration(p) && p.name) return p.name.text;
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && p.parent?.parent && ts.isVariableStatement(p.parent.parent)) return p.name.text;
    }
    return fallback;
  };
  const validatorRows = (name, args) => {
    const a = args[0];
    switch (name) {
      case 'required': case 'requiredTrue': return [['reject', 'empty value', 'equivalence partitioning (invalid class)', 2]];
      case 'maxLength': return [['accept', `length ${a}`, 'boundary value analysis', 2], ['reject', `length ${+a + 1}`, 'boundary value analysis', 2]];
      case 'minLength': return [['accept', `length ${a}`, 'boundary value analysis', 2], ['reject', `length ${+a - 1}`, 'boundary value analysis', 2]];
      case 'max': return [['accept', `${a}`, 'boundary value analysis', 2], ['reject', `the next value above ${a}`, 'boundary value analysis', 2]];
      case 'min': return [['accept', `${a}`, 'boundary value analysis', 2], ['reject', `the next value below ${a}`, 'boundary value analysis', 2]];
      case 'pattern': return [['accept', `a value matching ${clip(a ?? '', 40)}`, 'equivalence partitioning', 2], ['reject', 'a near-miss value', 'boundary value analysis (pattern edge)', 2]];
      case 'email': return [['reject', '"a@"', 'equivalence partitioning (invalid format)', 3]];
      default: return [['reject', `an invalid value for ${name}`, 'equivalence partitioning', 2]];
    }
  };

  function extractTs(f) {
    const sf = parse(f);
    const file = relTo(repo, f);
    const formOwners = new Set();
    const visit = (n) => {
      // Route objects: { path, canActivate, canMatch, data }
      if (ts.isObjectLiteralExpression(n)) {
        const props = new Map(n.properties.filter((p) => ts.isPropertyAssignment(p) && p.name).map((p) => [p.name.getText(sf), p.initializer]));
        if (props.has('path') && (props.has('component') || props.has('loadComponent') || props.has('loadChildren') || props.has('children') || props.has('redirectTo'))) {
          const routePath = props.get('path').getText(sf).replace(/['"`]/g, '');
          const owner = ownerOf(n, stem(file));
          for (const gk of ['canActivate', 'canMatch', 'canActivateChild', 'canDeactivate']) {
            const g = props.get(gk);
            if (!g) continue;
            const guards = ts.isArrayLiteralExpression(g) ? g.elements.map((e) => e.getText(sf)) : [g.getText(sf)];
            for (const guard of guards) {
              const tier = /auth|permission|role|admin|owner|member/i.test(guard) ? 0 : 2; // tiers.md: authn/authz 0, other guards are business rules
              const base = { file, owner, line: lineOf(sf, n), route: `/${routePath}`, level: 'unit', tier };
              add({ ...base, kind: 'ng-guard', detail: `${idPart(routePath || 'root')}:${gk}:${idPart(guard, 50)}:allow`, technique: 'decision table: guard admits (paired with the deny row)', demand: `${guard} lets an allowed user reach /${routePath}`, minTests: ['router test with the real guard: allowed user -> route activates'] });
              add({ ...base, kind: 'ng-guard', detail: `${idPart(routePath || 'root')}:${gk}:${idPart(guard, 50)}:deny`, technique: 'decision table: guard refuses (redirect or false)', demand: `${guard} sends a refused user to the documented place (login, 403 page) on /${routePath}`, minTests: ['refused user -> redirect URL asserted'] });
            }
          }
          const data = props.get('data');
          if (data && /permission|role/i.test(data.getText(sf))) add({ file, owner, line: lineOf(sf, n), route: `/${routePath}`, level: 'unit', tier: 0, kind: 'ng-guard', detail: `${idPart(routePath || 'root')}:data:${idPart(clip(data.getText(sf), 60), 60)}`, technique: 'authorization matrix: route data permission (allow and deny)', demand: `route data ${clip(data.getText(sf), 60)} is enforced: holder reaches the route, non-holder does not`, minTests: ['holder -> activates', 'non-holder -> refused'] });
        }
      }
      // Validators.x(...) and Validators.x inside form definitions
      if (ts.isPropertyAccessExpression(n) && n.expression.getText(sf) === 'Validators') {
        const name = n.name.text;
        const call = ts.isCallExpression(n.parent) && n.parent.expression === n ? n.parent : null;
        const args = call ? call.arguments.map((a) => a.getText(sf)) : [];
        let control = '?';
        for (let p = n.parent; p; p = p.parent) if (ts.isPropertyAssignment(p)) { control = p.name.getText(sf).replace(/['"]/g, ''); break; }
        const owner = ownerOf(n, stem(file));
        formOwners.add(owner);
        for (const [pol, value, technique, tier] of validatorRows(name, args)) {
          add({ file, owner, line: lineOf(sf, n), level: 'unit', tier, kind: 'ng-form', detail: `${idPart(control)}:${name}:${pol}`, technique, demand: `${control} ${pol} ${value}`, minTests: [`type ${value} into ${control} through the DOM -> ${pol === 'accept' ? 'no error shown' : 'error shown, submit blocked'}`] });
        }
      }
      // Custom validator functions inside a validators array
      if (ts.isArrayLiteralExpression(n) && n.elements.some((e) => /Validators\./.test(e.getText(sf)))) {
        for (const e of n.elements) {
          const t = e.getText(sf);
          if (!/Validators\./.test(t) && /validator/i.test(t)) {
            let control = '?';
            for (let p = n.parent; p; p = p.parent) if (ts.isPropertyAssignment(p)) { control = p.name.getText(sf).replace(/['"]/g, ''); break; }
            add({ file, owner: ownerOf(n, stem(file)), line: lineOf(sf, e), level: 'unit', tier: 2, kind: 'ng-form', detail: `${idPart(control)}:${idPart(t, 40)}:custom`, technique: 'equivalence partitioning over the custom rule', demand: `${control} custom validator ${clip(t, 40)}: valid example accepted, each invalid class rejected`, minTests: ['valid -> no error', 'each invalid class -> error'] });
          }
        }
      }
      // HttpClient calls
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^(get|post|put|patch|delete|request)$/.test(n.expression.name.text) && /(^|\.)http(Client)?$/.test(n.expression.expression.getText(sf))) {
        const verb = n.expression.name.text.toUpperCase();
        const url = n.arguments[0] ? clip(n.arguments[0].getText(sf), 80) : '?';
        const owner = ownerOf(n, stem(file));
        const base = { file, owner, line: lineOf(sf, n), level: 'unit', kind: 'ng-http' };
        add({ ...base, tier: 1, detail: `${verb}:${idPart(url, 60)}:request`, technique: 'contract: request shape (HttpTestingController expectOne)', demand: `${verb} ${url} is sent with the documented method, params and body`, minTests: ['expectOne(url) -> method, params and body asserted'] });
        add({ ...base, tier: 1, detail: `${verb}:${idPart(url, 60)}:error`, technique: 'error path: flush 4xx/5xx and assert what the user sees', demand: `a 4xx/5xx from ${verb} ${url} produces the documented visible outcome (message, retry, no crash)`, minTests: ['flush 400 -> message shown', 'flush 500 -> generic error shown, state intact'] });
      }
      // Signal and decorator inputs/outputs
      if (ts.isPropertyDeclaration(n) && n.initializer && ts.isCallExpression(n.initializer) && /^(input|output|model)(\.required)?$/.test(n.initializer.expression.getText(sf))) {
        const kind = n.initializer.expression.getText(sf).startsWith('output') ? 'output' : 'input';
        add({ file, owner: ownerOf(n, stem(file)), line: lineOf(sf, n), level: 'unit', tier: 2, kind: 'ng-io', detail: `${kind}:${n.name.getText(sf)}`, technique: kind === 'input' ? 'equivalence partitioning: each input partition changes the DOM' : 'interaction: output emitted with its payload', demand: kind === 'input' ? `each meaningful value of ${n.name.getText(sf)} renders its own DOM` : `${n.name.getText(sf)} emits the documented payload on the user action`, minTests: [kind === 'input' ? 'set input via the host -> DOM asserted' : 'user action -> emitted payload asserted'] });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    for (const owner of formOwners) add({ file, owner, level: 'unit', tier: 2, kind: 'ng-form', detail: 'submit-blocked-while-invalid', technique: 'decision table: invalid form cannot submit', demand: 'while the form is invalid the submit is disabled or does nothing, and no HTTP call is made', minTests: ['invalid form -> submit disabled, httpMock.expectNone'] });
    // inline templates
    const tpl = /template:\s*`([\s\S]*?)`/.exec(sf.text);
    if (tpl) extractTemplate(tpl[1], file, /export class (\w+)/.exec(sf.text)?.[1] ?? stem(file), lineAt(sf.text, tpl.index));
  }

  /** Control-flow blocks with balanced parentheses: [{ index, kw, expr }]. */
  function blocks(text, kw) {
    const out = [];
    const re = new RegExp(`@${kw}\\s*\\(`, 'g');
    for (let m = re.exec(text); m; m = re.exec(text)) {
      let depth = 1; let i = m.index + m[0].length;
      for (; i < text.length && depth; i++) { if (text[i] === '(') depth++; else if (text[i] === ')') depth--; }
      out.push({ index: m.index, expr: text.slice(m.index + m[0].length, i - 1).trim() });
    }
    return out;
  }

  function extractTemplate(text, file, owner, lineBase = 1) {
    const add2 = (m, o) => add({ file, owner, line: lineBase + lineAt(text, m.index) - 1, level: 'unit', ...o });
    for (const m of blocks(text, 'if')) {
      const cond = m.expr.split(';')[0].trim();
      const tier = SENSITIVE.test(cond) ? 0 : 2;
      add2(m, { tier, kind: 'ng-template', detail: `if:${idPart(cond, 60)}`, technique: tier === 0 ? 'authorization matrix in the UI: shown with, hidden without (pair)' : 'decision coverage: rendered when true, absent when false', demand: `@if (${clip(cond, 60)}): the block renders when true and is absent when false`, minTests: ['condition true -> block in DOM', 'condition false -> block absent (and @else shown if any)'] });
    }
    for (const m of blocks(text, 'for')) {
      const head = m.expr.split(';')[0].trim();
      const hasEmpty = /@empty/.test(text.slice(m.index, m.index + 4000));
      add2(m, { tier: 2, kind: 'ng-template', detail: `for:${idPart(head, 50)}`, technique: 'equivalence partitioning: zero, one, many', demand: `@for (${clip(head, 50)}) renders 0, 1 and many items${hasEmpty ? ' and the @empty block for zero' : ' (no @empty block: decide what zero items shows)'}`, minTests: ['0 items -> empty state', '1 item', 'many items, order asserted'] });
    }
    for (const m of blocks(text, 'switch')) {
      const block = text.slice(m.index, m.index + 4000);
      const cases = blocks(block, 'case').map((x) => x.expr);
      for (const c of cases) add2(m, { tier: 2, kind: 'ng-template', detail: `switch:${idPart(m.expr, 40)}=${idPart(c, 40)}`, technique: 'equivalence partitioning: one test per case', demand: `@switch (${clip(m.expr, 40)}) case ${c} renders its own block`, minTests: [`${c} -> its block`] });
      add2(m, { tier: 2, kind: 'ng-template', detail: `switch:${idPart(m.expr, 40)}=default`, technique: 'equivalence partitioning: the default', demand: `@switch (${clip(m.expr, 40)}): an unexpected value renders the @default block (or nothing, decided)`, minTests: ['unknown value -> default'] });
    }
    for (const m of text.matchAll(/\*ngIf\s*=\s*"([^"]+)"/g)) {
      const cond = m[1].trim();
      const tier = SENSITIVE.test(cond) ? 0 : 2;
      add2(m, { tier, kind: 'ng-template', detail: `ngIf:${idPart(cond, 60)}`, technique: 'decision coverage: rendered when true, absent when false', demand: `*ngIf="${clip(cond, 60)}" renders when true and is absent when false`, minTests: ['true -> present', 'false -> absent'] });
    }
    for (const m of text.matchAll(/(?:hasPermission|can|appHasPermission|appCan)\s*\(?\s*=?\s*"?\s*'([\w.:-]+)'/g)) {
      add2(m, { tier: 0, kind: 'ng-template', detail: `permission:${idPart(m[1])}`, technique: 'authorization matrix in the UI: shown with the permission, hidden without (pair); the backend still enforces it', demand: `element gated by ${m[1]} is visible with it and absent without it`, minTests: ['with permission -> visible', 'without -> absent'] });
    }
  }

  function extract(files) {
    for (const f of files) {
      if (f.endsWith('.html')) {
        const sibling = f.replace(/\.html$/, '.ts');
        const cls = fs.existsSync(sibling) ? /export class (\w+)/.exec(fs.readFileSync(sibling, 'utf8'))?.[1] : null;
        extractTemplate(fs.readFileSync(f, 'utf8'), relTo(repo, f), cls ?? stem(f));
      }
      else extractTs(f);
    }
    return items;
  }
  return { extract, isSource: (f) => (f.endsWith('.ts') || f.endsWith('.html')) && !/\.(spec|test)\.ts$|\.d\.ts$/.test(f) };
}

// ---------------------------------------------------------------- React Native
export function createRnExtractor({ ts, repo }) {
  const { items, add } = itemStore();
  const STATE = /(loading|isLoading|isPending|isFetching|pending|error|isError|empty|isEmpty|length\s*===?\s*0|!\w+\.length|status\s*===?\s*['"](loading|error|empty|idle|ready))/;
  const lineOf = (sf, n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const ownerOf = (n, sf, fallback) => {
    let best = fallback;
    for (let p = n; p; p = p.parent) {
      if (ts.isFunctionDeclaration(p) && p.name) best = p.name.text;
      else if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && p.initializer && (ts.isArrowFunction(p.initializer) || ts.isFunctionExpression(p.initializer))) best = p.name.text;
    }
    return best;
  };
  const stateLabel = (cond) => {
    if (/error|isError/i.test(cond)) return 'error';
    if (/loading|pending|fetching/i.test(cond)) return 'loading';
    if (/empty|length/i.test(cond)) return 'empty';
    return 'state';
  };

  function extractFile(f) {
    const text = fs.readFileSync(f, 'utf8');
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, f.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const file = relTo(repo, f);
    const fallback = stem(file);
    const visit = (n) => {
      const owner = () => ownerOf(n, sf, fallback);
      const base = () => ({ file, owner: owner(), line: lineOf(sf, n), level: 'unit' });
      // early-return screen states: if (isLoading) return <Spinner/>
      if (ts.isIfStatement(n) && STATE.test(n.expression.getText(sf)) && /return\s*\(?\s*</.test(n.thenStatement.getText(sf))) {
        const cond = n.expression.getText(sf);
        add({ ...base(), tier: 2, kind: 'rn-state', detail: `${stateLabel(cond)}:${idPart(cond, 50)}`, technique: 'equivalence partitioning over screen states: loading, error (with retry), empty, data', demand: `when ${clip(cond, 60)} the screen shows its ${stateLabel(cond)} state${stateLabel(cond) === 'error' ? ' and the retry works' : ''}`, minTests: [`network faked at the boundary so ${clip(cond, 40)} holds -> ${stateLabel(cond)} UI asserted by text/role`] });
      }
      // JSX conditionals: {cond && <X/>} and {cond ? <A/> : <B/>}
      if (ts.isJsxExpression(n) && n.expression) {
        const e = n.expression;
        let cond = null;
        if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) cond = e.left.getText(sf);
        if (ts.isConditionalExpression(e)) cond = e.condition.getText(sf);
        if (cond) {
          const tier = SENSITIVE.test(cond) ? 0 : 2;
          const isState = tier !== 0 && STATE.test(cond);
          add({ ...base(), tier, kind: isState ? 'rn-state' : 'rn-branch', detail: `${isState ? `${stateLabel(cond)}:` : ''}${idPart(cond, 60)}`, technique: tier === 0 ? 'authorization/flag gating in the UI: shown with, hidden without (pair)' : 'decision coverage: rendered when true, absent when false', demand: `{${clip(cond, 60)}} renders its element when true and not when false`, minTests: ['true -> element present (getByText/role)', 'false -> queryBy... is null'] });
        }
      }
      if (ts.isJsxAttribute(n) && n.name.getText(sf) === 'ListEmptyComponent') add({ ...base(), tier: 2, kind: 'rn-state', detail: 'empty:ListEmptyComponent', technique: 'equivalence partitioning: zero items', demand: 'an empty list renders the empty component', minTests: ['data [] -> empty text shown'] });
      if (ts.isJsxAttribute(n) && n.name.getText(sf) === 'maxLength' && n.initializer) {
        const v = n.initializer.getText(sf).replace(/[{}]/g, '');
        add({ ...base(), tier: 2, kind: 'rn-input', detail: `maxLength:${idPart(v)}`, technique: 'boundary value analysis', demand: `the input stops at ${v} characters; the backend bound matches`, minTests: [`type ${v} chars -> kept`, `type ${v}+1 -> truncated/refused`] });
      }
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText(sf);
        if (/(^|\.)(navigate|push|replace|navigateDeep)$/.test(callee) && /(navigation|router|nav)/i.test(callee)) {
          const target = n.arguments[0] ? clip(n.arguments[0].getText(sf), 60) : '?';
          add({ ...base(), tier: 2, kind: 'rn-nav', detail: `${idPart(callee.split('.').pop())}:${idPart(target, 50)}`, technique: 'interaction: navigation with its params', demand: `the user action navigates to ${target} with the documented params`, minTests: ['press -> navigate called with route and params (navigation mocked at the boundary)'] });
        }
        if (/^(useLocalSearchParams|useGlobalSearchParams|useRoute)$/.test(callee)) add({ ...base(), tier: 2, kind: 'rn-nav', detail: `params:${callee}`, technique: 'equivalence partitioning: missing and invalid navigation params', demand: 'missing or malformed params (deep link) are handled: error state or redirect, never a crash', minTests: ['param missing -> handled', 'param malformed -> handled'] });
        if (/^z\.\w+|\.(max|min|length|email|regex|url|uuid|nonempty)$/.test(callee) && /\bz\.|\.(max|min|length)\(/.test(n.getText(sf)) && ts.isPropertyAccessExpression(n.expression) && ['max', 'min', 'length'].includes(n.expression.name.text) && /\bz\./.test(n.getText(sf))) {
          const bound = n.arguments[0]?.getText(sf) ?? '?';
          const op = n.expression.name.text;
          add({ ...base(), tier: 2, kind: 'rn-schema', detail: `${op}:${idPart(bound)}`, technique: 'boundary value analysis on the schema', demand: `schema ${op}(${bound}): value at the bound accepted, one past it rejected`, minTests: [`${op} ${bound} -> ok`, `${op === 'max' ? `${bound}+1` : `${bound}-1`} -> error`] });
        }
        if ((/^(fetch|apiFetch)$/.test(callee) || /(^|\.)(api|apiClient|client|http)\.(get|post|put|patch|delete)$/.test(callee))) {
          add({ ...base(), tier: 1, kind: 'rn-http', detail: `${idPart(callee, 40)}:${idPart(n.arguments[0] ? clip(n.arguments[0].getText(sf), 50) : '?', 50)}`, technique: 'contract + error mapping: payload asserted; 4xx/5xx shows the documented message', demand: `${callee} sends the documented payload and its failure is shown to the user`, minTests: ['fake server receives the exact payload', '4xx/5xx -> visible message'] });
        }
        if (/request\w*PermissionsAsync$/.test(callee)) add({ ...base(), tier: 2, kind: 'rn-native-permission', detail: idPart(callee, 50), technique: 'equivalence partitioning: granted, denied, blocked', demand: `${callee}: granted proceeds, denied explains, blocked links to settings`, minTests: ['granted', 'denied', 'blocked'] });
        if (/(dialog\.show|Alert\.alert|showToast|toast\.\w+)$/.test(callee) && /error|fail|could not/i.test(n.getText(sf))) add({ ...base(), tier: 2, kind: 'rn-state', detail: `error-feedback:${idPart(clip(n.arguments[0]?.getText(sf) ?? '', 50), 50)}`, technique: 'error path: the failure reaches the user', demand: 'the failure path shows this message', minTests: ['force the failure -> message shown'] });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  return {
    extract(files) { for (const f of files) extractFile(f); return items; },
    isSource: (f) => /\.(tsx|ts)$/.test(f) && !/\.(test|spec)\.tsx?$|\.d\.ts$|__tests__/.test(f),
  };
}
