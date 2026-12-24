// NestJS + TypeORM + class-validator extractor. Syntax only (TS compiler API, no type checker), so it
// is fast and works on any checkout without a build. See references/inventory-schema.md for the
// item fields and the meaning of every kind.
import fs from 'node:fs';
import path from 'node:path';
import { clip, idPart, relTo, walkFiles } from './common.mjs';

// ---------- validator design table: decorator -> rows [polarity, value, technique, tier] ----------
const T = { ep: 'equivalence partitioning', bva: 'boundary value analysis' };
const VALIDATORS = {
  IsNotEmpty: () => [['reject', 'empty string / empty value', `${T.ep} (invalid class)`, 2]],
  IsDefined: () => [['reject', 'field missing', `${T.ep} (invalid class)`, 2]],
  IsString: () => [['reject', 'a number and an object', `${T.ep} (invalid type)`, 3]],
  IsInt: () => [['reject', '1.5 and the string "1"', `${T.ep} (invalid type)`, 3]],
  IsNumber: () => [['reject', 'the string "12" and NaN', `${T.ep} (invalid type)`, 3]],
  IsNumberString: () => [['reject', '"12a"', `${T.ep} (invalid format)`, 3]],
  IsBoolean: () => [['reject', 'the string "true"', `${T.ep} (invalid type)`, 3]],
  IsUUID: () => [['reject', '"not-a-uuid"', `${T.ep} (invalid format)`, 3]],
  IsEmail: () => [['reject', '"a@"', `${T.ep} (invalid format)`, 3]],
  IsDateString: () => [['reject', '"2026-13-40"', `${T.ep} (invalid format)`, 3]],
  IsDate: () => [['reject', '"not a date"', `${T.ep} (invalid type)`, 3]],
  IsISO8601: () => [['reject', '"yesterday"', `${T.ep} (invalid format)`, 3]],
  IsArray: () => [['reject', 'a single object instead of an array', `${T.ep} (invalid type)`, 3]],
  IsObject: () => [['reject', 'a string', `${T.ep} (invalid type)`, 3]],
  IsPhoneNumber: () => [['reject', '"123"', `${T.ep} (invalid format)`, 3]],
  IsUrl: () => [['reject', '"javascript:alert(1)" and "not a url"', 'error guessing (dangerous scheme)', 2]],
  IsPositive: () => [['accept', 'the smallest positive value (0.01 for money, 1 for counts)', T.bva, 2], ['reject', '0 and -0.01', T.bva, 2]],
  IsNegative: () => [['accept', 'the largest negative value', T.bva, 2], ['reject', '0', T.bva, 2]],
  MaxLength: (a) => [['accept', `length ${a[0]}`, T.bva, 2, [a[0]]], ['reject', `length ${num(a[0], 1)}`, T.bva, 2, [num(a[0], 1)]]],
  MinLength: (a) => [['accept', `length ${a[0]}`, T.bva, 2, [a[0]]], ['reject', `length ${num(a[0], -1)}`, T.bva, 2, [num(a[0], -1)]]],
  Length: (a) => [['accept', `length ${a[0]} and length ${a[1] ?? a[0]}`, T.bva, 2, [a[0], a[1] ?? a[0]]], ['reject', `length ${num(a[0], -1)} and length ${num(a[1] ?? a[0], 1)}`, T.bva, 2, [num(a[0], -1), num(a[1] ?? a[0], 1)]]],
  Max: (a) => [['accept', `${a[0]}`, T.bva, 2, [a[0]]], ['reject', `the next value above ${a[0]} (${num(a[0], 1)} for integers, ${a[0]}.01 for money)`, T.bva, 2, [num(a[0], 1), `${a[0]}.01`, `${a[0]}.1`]]],
  Min: (a) => [['accept', `${a[0]}`, T.bva, 2, [a[0]]], ['reject', `the next value below ${a[0]} (${num(a[0], -1)} for integers)`, T.bva, 2, [num(a[0], -1), `${num(a[0], -1)}.99`]]],
  ArrayMinSize: (a) => [['accept', `${a[0]} elements`, T.bva, 2, [a[0]]], ['reject', `${num(a[0], -1)} elements`, T.bva, 2, [num(a[0], -1)]]],
  ArrayMaxSize: (a) => [['accept', `${a[0]} elements`, T.bva, 2, [a[0]]], ['reject', `${num(a[0], 1)} elements`, T.bva, 2, [num(a[0], 1)]]],
  ArrayNotEmpty: () => [['reject', 'an empty array', T.bva, 2]],
  IsOptional: () => [['accept', 'field omitted', `${T.ep} (valid class)`, 2], ['decide', 'null (IsOptional also lets null through: decide accept or reject and test it)', 'error guessing', 2]],
  IsIn: (a) => [['accept', `each of ${a[0]}`, `${T.ep} (one per valid class)`, 2], ['reject', 'a value outside the set (and a case variant)', `${T.ep} (invalid class)`, 2]],
  IsEnum: (a) => [['accept', `each member of ${a[0]}`, `${T.ep} (one per valid class)`, 2], ['reject', 'a value outside the enum (and a case variant)', `${T.ep} (invalid class)`, 2]],
  ValidateNested: () => [['reject', 'one invalid nested element (proves nested validation runs)', `${T.ep} (invalid nested)`, 2]],
  Matches: (a) => [['accept', `a string matching ${a[0]}`, T.ep, 2], ['reject', 'a near-miss string (one char short, one char wrong)', `${T.bva} (pattern edge)`, 2]],
};
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) + d : `${v}${d > 0 ? '+' : ''}${d}`);

const RESPONSEISH = /(Response|View|Presenter|Summary|Detail|Details|Item|Output|Result|Row|Entry|Dto)$/;
const REQUESTISH = /^(Create|Update|Patch|Upsert|Set|Submit|Add|Replace|Request|Input|Query|Filter|List|Search|Params)|(Request|Input|Query|Filter|Params|Body|Args)Dto$/;

export function createNestExtractor({ ts, repo, config }) {
  const SK = ts.SyntaxKind;
  const re = (s) => new RegExp(s);
  const cfg = {
    ...config,
    tenantKeys: new Set(config.tenantKeys),
    repoRead: new Set(config.repoRead),
    repoWrite: new Set(config.repoWrite),
    httpDecorators: new Set(config.httpDecorators),
    globalGuards: new Set(config.globalGuards),
    secretField: re(config.secretFieldPattern),
    permRecv: new RegExp(config.permissionReceiverPattern, 'i'),
    permMethod: re(config.permissionMethodPattern),
    effectOp: re(config.effectOpPattern),
    effectRecv: new RegExp(config.effectReceiverPattern, 'i'),
    effectCmd: re(config.effectCommandPattern),
    deliveryClass: re(config.deliveryClassPattern),
    deliveryMethod: re(config.deliveryMethodPattern),
    moneyPath: new RegExp(config.moneyPathPattern, 'i'),
    moneyField: new RegExp(config.moneyFieldPattern, 'i'),
    rail: new RegExp(config.railPattern, 'i'),
    statusField: re(config.statusFieldPattern),
  };
  const authzKindOf = new Map();
  for (const [kind, names] of Object.entries(config.authz)) for (const n of names) authzKindOf.set(n, kind);

  const parse = (f) => ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
  const decs = (n) => (ts.canHaveDecorators?.(n) ? ts.getDecorators(n) ?? [] : n.decorators ?? []);
  const decInfo = (d, sf) => {
    const e = d.expression;
    if (ts.isCallExpression(e)) return { name: e.expression.getText(sf).split('.').pop(), args: e.arguments, text: e.getText(sf) };
    return { name: e.getText(sf), args: [], text: e.getText(sf) };
  };
  const lit = (n, sf) => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : n ? n.getText(sf) : '');
  const lineOf = (sf, n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const rel = (f) => relTo(repo, f);

  // ---------- indexes (lazy, built once per run) ----------
  let entities = null;
  function entityIndex() {
    if (entities) return entities;
    entities = new Map();
    const registry = encryptedRegistry();
    for (const d of cfg.entityDirs) {
      const dir = path.resolve(repo, d);
      if (!fs.existsSync(dir)) continue;
      for (const f of walkFiles(dir)) {
        if (!f.endsWith('.entity.ts')) continue;
        const sf = parse(f);
        for (const st of sf.statements) {
          if (!ts.isClassDeclaration(st) || !st.name) continue;
          const cols = st.members.filter((m) => ts.isPropertyDeclaration(m)).map((m) => m.name.getText(sf));
          entities.set(st.name.text, {
            file: rel(f),
            tenantCols: cols.filter((c) => cfg.tenantKeys.has(c)),
            statusCols: cols.filter((c) => cfg.statusField.test(c)),
            secretCols: cols.filter((c) => registry.has(`${st.name.text}.${c}`) || cfg.secretField.test(c)),
          });
        }
      }
    }
    return entities;
  }
  let registryCache = null;
  function encryptedRegistry() {
    if (registryCache) return registryCache;
    registryCache = new Set();
    const f = cfg.encryptedRegistry && path.resolve(repo, cfg.encryptedRegistry);
    if (f && fs.existsSync(f)) {
      const text = fs.readFileSync(f, 'utf8');
      for (const m of text.matchAll(/entity:\s*'(\w+)',\s*property:\s*'(\w+)'/g)) registryCache.add(`${m[1]}.${m[2]}`);
    }
    return registryCache;
  }
  const registryProps = () => new Set([...encryptedRegistry()].map((k) => k.split('.')[1]));
  let enums = null;
  function enumIndex() {
    if (enums) return enums;
    enums = new Map();
    const dir = path.resolve(repo, 'src');
    const root = fs.existsSync(dir) ? dir : repo;
    for (const f of walkFiles(root)) {
      if (!f.endsWith('.ts') || f.endsWith('.spec.ts')) continue;
      const text = fs.readFileSync(f, 'utf8');
      if (!text.includes('enum ')) continue;
      for (const m of text.matchAll(/\benum\s+(\w+)\s*\{([^}]*)\}/g)) {
        const members = [...m[2].replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').matchAll(/(\w+)\s*(?:=|,|$)/g)].map((x) => x[1]);
        if (!enums.has(m[1])) enums.set(m[1], members);
      }
    }
    return enums;
  }

  // ---------- item registry with stable ids ----------
  const items = [];
  const seen = new Map();
  function add(item) {
    const key = `${item.kind}:${item.file}#${item.owner}#${item.detail}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    items.push({ id: n === 1 ? key : `${key}#${n}`, ...item });
  }

  // ---------- controllers ----------
  function effectiveAuthz(cdecs, mdecs) {
    const explicitOf = (list, isClass) => list.filter((d) => {
      const k = authzKindOf.get(d.name);
      if (!k || k === 'public' || k === 'platformAdmin') return false;
      return !(isClass && config.handlerOnlyKinds.includes(k));
    });
    const methodExplicit = explicitOf(mdecs, false);
    const classExplicit = explicitOf(cdecs, true);
    const classIgnored = cdecs.filter((d) => config.handlerOnlyKinds.includes(authzKindOf.get(d.name)));
    const explicit = methodExplicit[0] ?? classExplicit[0] ?? null;
    const source = methodExplicit[0] ? 'method' : classExplicit[0] ? 'class' : null;
    const any = (k) => [...mdecs, ...cdecs].find((d) => authzKindOf.get(d.name) === k);
    const legacyPublic = any('public');
    const legacyAdmin = any('platformAdmin');
    const ek = explicit ? authzKindOf.get(explicit.name) : null;
    let conflict = null;
    if (explicit && legacyPublic && !['machine', 'webhook'].includes(ek)) conflict = `${explicit.name} with @${legacyPublic.name}`;
    if (explicit && legacyAdmin) conflict = `${explicit.name} with @${legacyAdmin.name}`;
    if (explicit) return { kind: ek, decl: explicit, source, conflict, classIgnored };
    if (legacyAdmin) return { kind: 'platformAdmin', decl: legacyAdmin, source: mdecs.includes(legacyAdmin) ? 'method' : 'class', conflict: legacyPublic ? `@${legacyAdmin.name} with @${legacyPublic.name}` : null, classIgnored };
    if (legacyPublic) return { kind: 'public', decl: legacyPublic, source: mdecs.includes(legacyPublic) ? 'method' : 'class', conflict: null, classIgnored };
    return { kind: null, decl: null, source: null, conflict: null, classIgnored };
  }

  function extractController(sf, file, cls, cname, cdecs, ctrl, dtoUsedBy, money) {
    const prefixArg = ctrl.args[0];
    let prefix = '';
    if (prefixArg) prefix = ts.isObjectLiteralExpression(prefixArg) ? lit(prefixArg.properties.find((p) => p.name?.getText(sf) === 'path')?.initializer, sf) : lit(prefixArg, sf);
    const classGuards = cdecs.filter((d) => d.name === 'UseGuards').flatMap((d) => d.args.map((a) => a.getText(sf)));
    const classStepUp = cdecs.find((d) => config.stepUpDecorators.includes(d.name));
    const fieldType = new Map();
    for (const c of cls.members) if (ts.isConstructorDeclaration(c)) for (const p of c.parameters) if (p.type) fieldType.set(p.name.getText(sf), p.type.getText(sf));
    const serviceCallsOf = (m) => {
      const out = new Set();
      const v = (n) => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isPropertyAccessExpression(n.expression.expression) && n.expression.expression.expression.kind === SK.ThisKeyword) {
          const t = fieldType.get(n.expression.expression.name.text);
          if (t) out.add(`${t}.${n.expression.name.text}`);
        }
        ts.forEachChild(n, v);
      };
      if (m.body) v(m.body);
      return [...out];
    };
    for (const m of cls.members) {
      if (!ts.isMethodDeclaration(m)) continue;
      const md = decs(m).map((d) => decInfo(d, sf));
      const http = md.find((d) => cfg.httpDecorators.has(d.name));
      if (!http) continue;
      const sub = http.args[0] && ts.isArrayLiteralExpression(http.args[0]) ? lit(http.args[0].elements[0], sf) : lit(http.args[0], sf);
      const route = `${http.name.toUpperCase()} /${[prefix, sub].filter(Boolean).join('/')}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
      const owner = `${cname}.${m.name.getText(sf)}`;
      const az = effectiveAuthz(cdecs, md);
      const declaredGuard = az.kind === 'byGuard' ? az.decl.args[0]?.getText(sf) : null; // its rows come from the declaration
      const guards = [...new Set([...classGuards, ...md.filter((d) => d.name === 'UseGuards').flatMap((d) => d.args.map((a) => a.getText(sf)))])].filter((g) => !cfg.globalGuards.has(g) && g !== declaredGuard);
      const stepUp = md.find((d) => config.stepUpDecorators.includes(d.name)) ?? classStepUp;
      const httpCode = md.find((d) => d.name === 'HttpCode');
      const base = { file, owner, route, level: 'http', line: lineOf(sf, m), money: money || undefined, authzSource: az.source ?? undefined, serviceCalls: serviceCallsOf(m) };
      const okStatus = httpCode ? lit(httpCode.args[0], sf).replace(/^HttpStatus\./, '') : http.name === 'Post' ? '201' : '200';
      const T0 = (o) => add({ ...base, tier: 0, ...o });
      add({ ...base, tier: 2, kind: 'route', detail: 'happy', technique: 'use case: longest realistic happy path through the real guard chain and pipes',
        demand: `${route} called by an allowed actor returns ${okStatus} with the documented body and persists the documented state`,
        minTests: [`allowed actor -> ${okStatus}, body asserted field by field, row read back`] });
      if (httpCode) add({ ...base, tier: 2, kind: 'route', detail: `status:${idPart(lit(httpCode.args[0], sf))}`, technique: 'exact status (not "any 2xx")', demand: `success status is exactly ${lit(httpCode.args[0], sf)}`, minTests: [`expect status ${lit(httpCode.args[0], sf)}`] });
      const declText = az.decl ? clip(az.decl.text, 160) : undefined;
      const publicToJwt = ['public', 'machine', 'webhook'].includes(az.kind);
      if (!publicToJwt) {
        T0({ kind: 'authz', detail: 'unauthenticated', decl: declText, technique: 'authorization matrix: anonymous row', demand: `${route} without a token is 401 and nothing changes`, minTests: ['no Authorization header -> 401; no row written'] });
      }
      const scopeArg = (d, i) => clip(d.args[i]?.getText(sf) ?? '', 80);
      switch (az.kind) {
        case 'permission': {
          const keys = idPart(lit(az.decl.args[1], sf).replace(/^\[|\]$/g, ''), 60);
          const sc = scopeArg(az.decl, 2);
          T0({ kind: 'authz', detail: `allow:${keys}`, decl: declText, technique: 'authorization matrix / decision table: permission granted (allow row, paired with the deny row on the same fixture)', demand: `actor holding ${keys} in ${sc || 'the scope'} gets ${okStatus}`, minTests: [`actor with ${keys} -> ${okStatus}`] });
          T0({ kind: 'authz', detail: `deny:missing:${keys}`, decl: declText, technique: 'authorization matrix: vertical row (same tenant, role without the permission)', demand: `same-tenant actor without ${keys} gets 403 and nothing changes`, minTests: [`same-org actor without ${keys} -> 403; state unchanged`] });
          T0({ kind: 'tenant', detail: 'deny:out-of-scope', decl: declText, technique: 'authorization matrix: horizontal row (same role, other tenant; IDOR, CWE-639)', demand: `actor holding ${keys} in ANOTHER ${sc || 'scope'} gets 403/404 on this tenant's resource and nothing changes (the other tenant's row exists)`, minTests: ['two tenants seeded; tenant-B actor with the permission on tenant-A id -> 403/404; A row unchanged'] });
          const opts = az.decl.args[3]?.getText(sf) ?? '';
          if (/homeowner/i.test(opts)) T0({ kind: 'authz', detail: 'homeowner-option', decl: declText, technique: 'decision table: extra actor column', demand: `homeowner rows for ${clip(opts, 60)}: homeowner allowed or refused as the option says`, minTests: ['homeowner of the scope -> allowed/refused per option', 'homeowner of another scope -> 403'] });
          break;
        }
        case 'membership': {
          const sc = scopeArg(az.decl, 1);
          T0({ kind: 'authz', detail: 'allow:member', decl: declText, technique: 'authorization matrix: member allowed (paired with the deny row)', demand: `member of ${sc} gets ${okStatus}`, minTests: [`member -> ${okStatus}`] });
          T0({ kind: 'authz', detail: 'deny:non-member', decl: declText, technique: 'authorization matrix: authenticated non-member', demand: 'authenticated user who is not a member gets 403', minTests: ['non-member -> 403'] });
          T0({ kind: 'tenant', detail: 'deny:out-of-scope', decl: declText, technique: 'authorization matrix: horizontal row (member of another tenant)', demand: `member of ANOTHER ${sc} gets 403/404 and nothing changes`, minTests: ['member of tenant B on tenant A resource -> 403/404'] });
          break;
        }
        case 'inService': {
          const svc = `${az.decl.args[0]?.getText(sf) ?? '?'}.${lit(az.decl.args[1], sf)}`;
          const checks = az.decl.args[2]?.getText(sf) ?? '';
          T0({ kind: 'authz', detail: 'in-service:allow', decl: declText, technique: 'authorization matrix: decision delegated to the service (allow row)', demand: `${svc} admits an actor with the right role`, minTests: ['allowed actor -> 2xx through the real service check'] });
          T0({ kind: 'authz', detail: 'in-service:deny', decl: declText, technique: 'authorization matrix: decision delegated to the service (deny row)', demand: `${svc} refuses an actor without the right role (${clip(checks, 60)})`, minTests: ['actor without the role -> 403'] });
          T0({ kind: 'tenant', detail: 'object-org-binding', decl: declText, technique: 'authorization matrix: cross-tenant object id (IDOR)', demand: "an object id that belongs to another tenant is 403/404 for a member of this tenant (the other tenant's object exists)", minTests: ['tenant-A member, tenant-B object id -> 403/404'] });
          break;
        }
        case 'byGuard': {
          const g = az.decl.args[0]?.getText(sf) ?? '?';
          T0({ kind: 'authz', detail: `guard:${idPart(g)}:allow`, decl: declText, technique: 'decision table: guard admits (allow row)', demand: `${g} admits a valid caller on ${route}`, minTests: ['valid caller -> 2xx'] });
          T0({ kind: 'authz', detail: `guard:${idPart(g)}:deny`, decl: declText, technique: 'decision table: guard refuses (deny row)', demand: `${g} refuses an invalid caller on ${route}`, minTests: ['invalid caller -> 403'] });
          break;
        }
        case 'selfOnly':
          T0({ kind: 'authz', detail: 'self:allow', decl: declText, technique: 'authorization matrix: owner row', demand: 'caller acting on their own data is allowed', minTests: [`owner -> ${okStatus}`] });
          T0({ kind: 'tenant', detail: 'self:other-user', decl: declText, technique: 'authorization matrix: horizontal row (another user, IDOR)', demand: "caller cannot read or change another user's data through any id in the request (that user's data exists)", minTests: ["user A passing user B's id -> 403/404 or A's own data only"] });
          break;
        case 'anyAuthenticated':
          T0({ kind: 'authz', detail: 'any-authenticated:allow', decl: declText, technique: 'authorization matrix: every role allowed (check the reason holds)', demand: `any authenticated role gets ${okStatus}; the response carries only data the caller may see`, minTests: ['lowest-privilege role -> 2xx, response limited to own data'] });
          break;
        case 'platformAdmin':
          T0({ kind: 'authz', detail: 'platform-admin:allow', decl: declText, technique: 'authorization matrix: admin row', demand: `platform admin gets ${okStatus}`, minTests: [`platform admin -> ${okStatus}`] });
          T0({ kind: 'authz', detail: 'deny:non-admin', decl: declText, technique: 'authorization matrix: vertical row', demand: 'the highest non-admin role (org admin) gets 403', minTests: ['org admin -> 403'] });
          break;
        case 'machine':
        case 'webhook': {
          const via = az.decl.args[0]?.getText(sf) ?? '';
          T0({ kind: 'authz', detail: `${az.kind}:reject-unsigned`, decl: declText, technique: 'error guessing: forged caller', demand: `unsigned, wrongly signed or stale request is rejected (${clip(via, 60)}) and nothing changes`, minTests: ['missing signature -> 4xx', 'bad signature -> 4xx', 'replayed old timestamp -> 4xx (if the scheme has one)'] });
          T0({ kind: 'authz', detail: `${az.kind}:accept-signed`, decl: declText, technique: 'authorization matrix: valid caller row', demand: 'a correctly signed request is accepted', minTests: ['valid signature -> 2xx'] });
          add({ ...base, tier: 1, kind: 'idempotency', detail: 'replay', decl: declText, technique: 'state-transition: the same delivery twice', demand: 'replaying the same delivery id gives one effect (one row, one ledger entry, one message)', minTests: ['deliver event E; deliver E again -> exactly one effect, second answer 2xx'] });
          break;
        }
        case 'public':
          T0({ kind: 'authz', detail: 'public', decl: declText, technique: 'public route: reachable without a token; abuse by error guessing', demand: `${route} works without a token and exposes nothing private; needs its own API Gateway resource with authorizationType NONE (no check covers this)`, minTests: ['no token -> documented status', 'response carries no private field', 'enumeration/abuse input -> refused'] });
          break;
        default:
          add({ ...base, tier: 0, kind: 'finding', detail: 'no-declaration', level: 'static', technique: 'static finding', demand: 'route has no authorization declaration (undeclared routes are denied or caught by the boot assertion; confirm which)', minTests: [] });
      }
      if (az.conflict) add({ ...base, tier: 0, kind: 'finding', detail: 'authz-conflict', level: 'static', technique: 'static finding', demand: `contradicting authorization metadata (${az.conflict}): the resolver reports a conflict, which must deny`, minTests: [] });
      if (az.classIgnored.length && az.source !== 'method') add({ ...base, tier: 0, kind: 'finding', detail: 'class-level-handler-only-declaration', level: 'static', technique: 'static finding', demand: `class-level ${az.classIgnored.map((d) => d.name).join(',')} is ignored by the resolver; this handler is effectively undeclared`, minTests: [] });
      if (stepUp) T0({ kind: 'authz', detail: 'step-up:deny', decl: clip(stepUp.text, 80), technique: 'decision table: step-up absent or stale (deny row, paired with the allow row)', demand: `allowed actor without a fresh ${clip(stepUp.args.map((x) => x.getText(sf)).join(','), 40)} step-up is refused and nothing changes`, minTests: ['no step-up -> refused', 'expired step-up -> refused', 'fresh step-up -> allowed'] });
      for (const g of guards) {
        add({ ...base, tier: 0, kind: 'guard', detail: `${idPart(g)}:allow`, technique: 'decision table: guard admits', demand: `${g} admits a valid caller on this route`, minTests: ['valid caller passes the guard'] });
        add({ ...base, tier: 0, kind: 'guard', detail: `${idPart(g)}:deny`, technique: 'decision table: guard refuses', demand: `${g} refuses an invalid caller on this route`, minTests: ['invalid caller refused by the guard'] });
      }
      // parameters
      for (const p of m.parameters) {
        for (const d of decs(p).map((x) => decInfo(x, sf))) {
          const name = lit(d.args[0], sf);
          const pipes = d.args.filter((a, i) => (i > 0 || !(ts.isStringLiteral(a))) && /Pipe\b/.test(a.getText(sf))).map((a) => a.getText(sf));
          for (const pipe of pipes) add({ ...base, tier: 2, kind: 'input', detail: `${d.name}:${idPart(name || 'all')}:${idPart(pipe.replace(/^new\s+/, '').replace(/\(.*$/s, ''))}`, technique: `${T.ep} (invalid format) at the pipe`, demand: `malformed ${d.name.toLowerCase()} ${name} is 400 before any service call`, minTests: [`${name || d.name} = "not-valid" -> 400, service not called`] });
          if ((d.name === 'Body' || d.name === 'Query') && !name && p.type && /^[A-Z]\w*(\[\])?$/.test(p.type.getText(sf)) && !/^(Record|Object|Partial)$/.test(p.type.getText(sf))) {
            const dto = p.type.getText(sf).replace(/\[\]$/, '');
            dtoUsedBy.set(dto, [...new Set([...(dtoUsedBy.get(dto) ?? []), route])]);
            if (d.name === 'Body') add({ ...base, tier: 2, kind: 'input', detail: `body:${idPart(dto)}`, technique: `${T.ep}: one invalid body through the global ValidationPipe`, demand: `an invalid ${dto} is 400 at HTTP level (proves the pipe is wired); unknown fields are stripped or refused as configured`, minTests: ['one invalid field -> 400 with the field named', 'unknown extra field -> stripped or 400 (whitelist/forbidNonWhitelisted)'] });
          }
          if (d.name === 'Query' && name) add({ ...base, tier: 2, kind: 'input', detail: `query:${idPart(name)}`, technique: `${T.ep} + boundary on the query parameter`, demand: `${name}: omitted, valid and malformed`, minTests: [`${name} omitted -> default`, `${name} valid -> filtered`, `${name} malformed -> 400 or ignored as documented`] });
          if (d.name === 'Body' && name) add({ ...base, tier: 2, kind: 'input', detail: `body-field:${idPart(name)}`, technique: `${T.ep} on an unvalidated body field`, demand: `@Body('${name}') bypasses DTO validation: missing and wrong-type ${name} are handled`, minTests: [`${name} missing -> 400`, `${name} wrong type -> 400`] });
        }
      }
      // response type that carries secrets
      const rt = m.type?.getText(sf) ?? '';
      for (const [ename, e] of entityIndex()) {
        if (e.secretCols.length && new RegExp(`\\b${ename}\\b`).test(rt)) add({ ...base, tier: 0, kind: 'secret', detail: `returns-entity:${ename}`, technique: 'error guessing: encrypted/secret column serialized', demand: `${route} returns entity ${ename}, which has ${e.secretCols.join(',')}: the response must not carry them`, minTests: [`response body has no ${e.secretCols.join('/')} (assert absence on a row where they are set)`] });
      }
    }
  }

  // ---------- DTOs ----------
  function extractDto(sf, file, cls, cname, consts, money) {
    const regProps = registryProps();
    for (const m of cls.members) {
      if (!ts.isPropertyDeclaration(m)) continue;
      const field = m.name.getText(sf);
      const all = decs(m).map((d) => decInfo(d, sf));
      const line = lineOf(sf, m);
      const moneyField = cfg.moneyField.test(field);
      const base = { file, owner: cname, dto: cname, field, line, level: 'unit', money: moneyField || undefined };
      // secrets in response DTOs
      const responseish = RESPONSEISH.test(cname) && !REQUESTISH.test(cname);
      if (regProps.has(field) || (responseish && cfg.secretField.test(field))) {
        add({ ...base, tier: 0, kind: 'secret', detail: `${field}:in-response`, level: 'http', technique: 'error guessing: secret or encrypted value leaves through a DTO', demand: `${cname}.${field} is a secret/encrypted field in a ${responseish ? 'response' : ''} DTO: the API must never return the raw value (masked or absent)`, minTests: [`response for a row with ${field} set: field absent or masked (e.g. ****1234)`] });
      }
      const custom = all.filter((x) => !VALIDATORS[x.name] && /^(Is[A-Z]|Validate$|Validate[A-Z]|Has[A-Z])/.test(x.name) && !['ValidateIf', 'ValidateNested', 'IsOptional'].includes(x.name));
      for (const d of custom) add({ ...base, tier: 2, kind: 'dto', detail: `${field}:${d.name}:custom`, technique: `${T.ep} over the custom rule: one valid example and one per invalid class the rule names (read its implementation)`, demand: `${field} custom rule ${d.name}: a valid example is accepted and each invalid class is rejected`, minTests: ['valid example accepted', 'each invalid class rejected with the field named'] });
      if (all.some((x) => x.name === 'ValidateIf')) add({ ...base, tier: 2, kind: 'dto', detail: `${field}:ValidateIf`, technique: 'decision table: condition true/false x value valid/invalid', demand: `${field} is validated only when its ValidateIf condition holds`, minTests: ['condition true + invalid -> rejected', 'condition true + valid -> accepted', 'condition false + invalid -> accepted'] });
      const vd = all.filter((d) => VALIDATORS[d.name]);
      if (vd.some((d) => d.name === 'ValidateNested') && !all.some((d) => d.name === 'Type')) {
        add({ ...base, tier: 2, kind: 'finding', detail: `${field}:ValidateNested-without-Type`, level: 'static', technique: 'static finding', demand: 'nested validation is silently skipped without @Type(() => X)', minTests: [] });
      }
      for (const d of vd) {
        const args = d.args.map((a) => {
          if (ts.isIdentifier(a) && consts.has(a.text)) return `${a.text}=${consts.get(a.text)}`;
          if (d.name === 'IsEnum' && ts.isIdentifier(a)) {
            const members = enumIndex().get(a.text);
            if (members) return `${a.text}{${members.join(',')}}`;
          }
          return a.getText(sf);
        });
        for (const [polarity, value, technique, tier, values] of VALIDATORS[d.name](args)) {
          const t = cfg.rail.test(`${field} ${args.join(' ')}`) ? 0 : moneyField && tier === 2 ? 1 : tier;
          add({ ...base, tier: t, kind: 'dto', detail: `${field}:${d.name}:${polarity}`, validator: d.name, polarity, boundaryValues: values?.map(String).filter((x) => /^-?\d+(\.\d+)?$/.test(x)), enumMembers: d.name === 'IsEnum' ? /\{(.*)\}$/.exec(args[0] ?? '')?.[1]?.split(',') : undefined, technique, demand: `${field} ${polarity} ${value}`, minTests: [`${field} = ${value} -> ${polarity === 'accept' ? 'no error on this field' : polarity === 'reject' ? `validation error on ${field} (400 at HTTP)` : 'decided outcome asserted'}`] });
        }
      }
    }
  }

  // ---------- service and controller logic ----------
  const countConditions = (expr) => {
    if (ts.isParenthesizedExpression(expr)) return countConditions(expr.expression);
    if (ts.isBinaryExpression(expr) && [SK.AmpersandAmpersandToken, SK.BarBarToken].includes(expr.operatorToken.kind)) return countConditions(expr.left) + countConditions(expr.right);
    return 1;
  };
  const onlyThrow = (s) => s && (ts.isThrowStatement(s) || (ts.isBlock(s) && s.statements.length === 1 && ts.isThrowStatement(s.statements[0])));
  const isPresenceOnly = (init, sf) => /^(Not\()?IsNull\(\)\)?$/.test(init.getText(sf).replace(/\s/g, ''));
  const fromRequest = (init, sf) => /\b(dto|body|input|payload|query|params|req\.body|request\.body)\b/.test(init.getText(sf));
  const sensitiveCondition = (txt) => new RegExp(`(permission|role|isAdmin|admin|owner|${config.tenantKeys.join('|')}|tenant|member|canAccess|allowed)`, 'i').test(txt) || cfg.rail.test(txt);
  // tiers.md: authz, tenant and rail conditions 0; money math (money file + money-named operand) 1; else 2.
  const conditionTier = (txt, money) => (sensitiveCondition(txt) ? 0 : money && cfg.moneyField.test(txt) ? 1 : 2);
  const AUTH_EXCEPTIONS = /^(UnauthorizedException|ForbiddenException)$/;

  function methodOwner(n, cname) {
    for (let p = n; p; p = p.parent) {
      if ((ts.isMethodDeclaration(p) || ts.isConstructorDeclaration(p)) && p.parent && ts.isClassLike(p.parent)) return `${cname}.${ts.isConstructorDeclaration(p) ? 'constructor' : p.name.getText()}`;
      if (ts.isPropertyDeclaration(p) && p.parent && ts.isClassLike(p.parent)) return `${cname}.${p.name.getText()}`;
    }
    return `${cname}.<module>`;
  }

  /** Intra-class call graph: which public methods reach each method through `this.x(...)`. */
  function reachability(cls, sf) {
    const calls = new Map();
    const isPublic = new Map();
    for (const m of cls.members) {
      if (!ts.isMethodDeclaration(m) || !m.body) continue;
      const name = m.name.getText(sf);
      const mods = (ts.getModifiers?.(m) ?? m.modifiers ?? []).map((x) => x.kind);
      isPublic.set(name, !mods.includes(SK.PrivateKeyword) && !mods.includes(SK.ProtectedKeyword) && !name.startsWith('#'));
      const out = new Set();
      const v = (n) => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.expression.kind === SK.ThisKeyword) out.add(n.expression.name.text);
        ts.forEachChild(n, v);
      };
      v(m.body);
      calls.set(name, out);
    }
    const reachedFrom = new Map();
    for (const [pub, ok] of isPublic) {
      if (!ok) continue;
      const stack = [pub];
      const seenM = new Set();
      while (stack.length) {
        const cur = stack.pop();
        if (seenM.has(cur)) continue;
        seenM.add(cur);
        if (cur !== pub) reachedFrom.set(cur, [...new Set([...(reachedFrom.get(cur) ?? []), pub])]);
        for (const c of calls.get(cur) ?? []) if (calls.has(c)) stack.push(c);
      }
    }
    return { reachedFrom, isPublic };
  }

  function whereProps(node, sf, fnBody, optionsObject = false) {
    // resolve `where` given as an identifier to a local const object literal in the same function
    if (node && ts.isIdentifier(node) && fnBody) {
      let found = null;
      const v = (n) => { if (!found && ts.isVariableDeclaration(n) && n.name.getText(sf) === node.text && n.initializer) found = n.initializer; ts.forEachChild(n, v); };
      v(fnBody);
      if (found) node = found;
    }
    if (!node) return { kind: 'none', groups: [] };
    const inner = ts.isObjectLiteralExpression(node) && node.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'where');
    if (inner && optionsObject) return whereProps(inner.initializer, sf, fnBody, false);
    if (ts.isObjectLiteralExpression(node)) return { kind: 'object', groups: [node.properties.filter((p) => p.name)] };
    if (ts.isArrayLiteralExpression(node)) return { kind: 'or', groups: node.elements.filter(ts.isObjectLiteralExpression).map((o) => o.properties.filter((p) => p.name)) };
    return { kind: 'dynamic', groups: [] };
  }

  function extractLogic(sf, file, cls, cname, repoEntity, isController, money) {
    const { reachedFrom, isPublic } = reachability(cls, sf);
    const ents = entityIndex();
    const classText = cls.getText(sf);
    const fnBodyOf = (n) => { for (let p = n; p; p = p.parent) if (ts.isMethodDeclaration(p)) return p.body; return null; };
    const baseOf = (n, owner) => {
      const mname = owner.split('.').pop();
      const rf = reachedFrom.get(mname);
      return { file, owner, line: lineOf(sf, n), reachedFrom: isPublic.get(mname) === false && rf ? rf : undefined, money: money || undefined };
    };
    const visit = (n) => {
      const owner = methodOwner(n, cname);
      const base = () => baseOf(n, owner);
      if (ts.isThrowStatement(n) && n.expression && !ts.isIdentifier(n.expression)) {
        const ne = ts.isNewExpression(n.expression) ? n.expression : null;
        const ex = ne ? ne.expression.getText(sf) : clip(n.expression.getText(sf), 40);
        let trigger = '';
        for (let p = n.parent; p && !ts.isMethodDeclaration(p); p = p.parent) if (ts.isIfStatement(p)) { trigger = clip(p.expression.getText(sf), 100); break; }
        const arg0 = ne?.arguments?.[0];
        let message = '';
        if (arg0) {
          if (ts.isStringLiteral(arg0) || ts.isNoSubstitutionTemplateLiteral(arg0)) message = arg0.text;
          else if (ts.isTemplateExpression(arg0)) message = arg0.head.text;
          else if (ts.isObjectLiteralExpression(arg0)) {
            const mp = arg0.properties.find((p) => ['message', 'code', 'error'].includes(p.name?.getText(sf)));
            if (mp && ts.isPropertyAssignment(mp)) message = lit(mp.initializer, sf);
          } else message = clip(arg0.getText(sf), 60);
        }
        const throwTier = AUTH_EXCEPTIONS.test(ex) || cfg.rail.test(trigger || "") ? 0 : money ? 1 : 2;
        add({ ...base(), tier: throwTier, kind: 'throw', detail: idPart(ex, 60), exception: ex, trigger: trigger || undefined, message: message ? clip(message, 100) : undefined, level: 'unit',
          technique: `${T.ep} (the invalid class that reaches this refusal) + error guessing`,
          demand: `when ${trigger || 'the precondition fails'}: rejects with ${ex}${message ? ` ("${clip(message, 60)}")` : ''} and makes no write or outgoing effect`,
          minTests: [`input that makes \`${clip(trigger || 'the precondition', 60)}\` true -> rejects ${ex}${message ? ' with the message/code' : ''}; no write, no effect`, 'nearest valid input -> no refusal'] });
      } else if (ts.isIfStatement(n) && !owner.endsWith('<module>')) {
        const k = countConditions(n.expression);
        const txt = n.expression.getText(sf);
        const throwOnly = onlyThrow(n.thenStatement) && !n.elseStatement;
        const tier = conditionTier(txt, money);
        if (!throwOnly) {
          add({ ...base(), tier, kind: 'branch', detail: idPart(txt), condition: clip(txt, 160), conditions: k, level: isController ? 'http' : 'unit',
            technique: k > 1 ? `MC/DC: ${k + 1} rows, each condition flips the outcome alone` : 'decision coverage: true and false outcome',
            demand: `both outcomes of \`${clip(txt, 90)}\` asserted on an observable result`,
            minTests: k > 1 ? [`${k + 1} rows: all-true baseline, then each of the ${k} conditions flipped alone`] : ['condition true -> outcome A', 'condition false -> outcome B'] });
        } else if (k > 1) {
          add({ ...base(), tier, kind: 'branch', detail: idPart(txt), condition: clip(txt, 160), conditions: k, level: 'unit',
            technique: `MC/DC on a refusal predicate: ${k + 1} rows`, demand: 'each sub-condition alone triggers or avoids the refusal',
            minTests: [`${k + 1} rows: each condition flipped alone changes refuse/allow`] });
        }
      } else if (ts.isSwitchStatement(n)) {
        const labels = [];
        for (const c of n.caseBlock.clauses) {
          const label = ts.isCaseClause(c) ? c.expression.getText(sf) : 'default';
          labels.push(label);
          add({ ...base(), line: lineOf(sf, c), tier: 2, kind: 'switch', detail: `${idPart(n.expression.getText(sf), 40)}=${idPart(label, 50)}`, level: isController ? 'http' : 'unit',
            technique: `${T.ep}: one test per enum member / case (and the default)`, demand: `case ${label} produces its own outcome`, minTests: [`input with ${label} -> its specific outcome`] });
        }
        const enumNames = [...new Set(labels.map((l) => /^(\w+)\.\w+$/.exec(l)?.[1]).filter(Boolean))];
        if (enumNames.length === 1 && !labels.includes('default')) {
          const members = enumIndex().get(enumNames[0]);
          const missing = members?.filter((mm) => !labels.includes(`${enumNames[0]}.${mm}`)) ?? [];
          if (missing.length) add({ ...base(), tier: 2, kind: 'finding', detail: `switch-not-exhaustive:${idPart(enumNames[0])}`, level: 'static', technique: 'static finding', demand: `switch over ${enumNames[0]} has no case for ${missing.join(',')} and no default`, minTests: [] });
        }
      } else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        handleCall(n, owner, base, repoEntity, ents, fnBodyOf(n), isController, money);
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === SK.EqualsToken && ts.isPropertyAccessExpression(n.left) && cfg.statusField.test(n.left.name.text)) {
        addState(base(), `${n.left.getText(sf)}=${n.right.getText(sf)}`, n.right.getText(sf), money);
      }
      ts.forEachChild(n, visit);
    };
    for (const m of cls.members) {
      if (ts.isMethodDeclaration(m) && m.body) {
        visit(m.body);
        const name = m.name.getText(sf);
        const md = decs(m).map((d) => decInfo(d, sf));
        const owner = `${cname}.${name}`;
        const b = { file, owner, line: lineOf(sf, m), money: money || undefined };
        for (const d of md.filter((x) => ['OnEvent', 'EventPattern', 'MessagePattern', 'SqsMessageHandler', 'Process'].includes(x.name))) {
          add({ ...b, tier: 1, kind: 'handler', detail: `${d.name}:${idPart(lit(d.args[0], sf), 50)}`, level: 'unit', technique: 'event handler: effect asserted; failure isolated; redelivery safe', demand: `handler for ${lit(d.args[0], sf)} produces its effect; a failure is logged/isolated as designed; a duplicate event gives one effect`, minTests: ['event -> effect asserted', 'handler dependency fails -> documented outcome', 'same event twice -> one effect'] });
        }
        for (const d of md.filter((x) => ['Cron', 'Interval', 'Timeout'].includes(x.name))) {
          add({ ...b, tier: 1, kind: 'handler', detail: `${d.name}`, level: 'integration', technique: 'scheduled job: re-run and overlap safety', demand: 'running the job twice (or overlapping) gives one effect per item; one failing item does not stop the rest', minTests: ['run twice -> one effect per item', 'one item fails -> others processed'] });
        }
        const predicate = /^(handles|canHandle|supports|matches|accepts)/.test(name) || /^boolean$/.test(m.type?.getText(sf) ?? '');
        if (isPublic.get(name) && !isController && !predicate && cfg.deliveryClass.test(cname) && cfg.deliveryMethod.test(name)) {
          add({ ...b, tier: 1, kind: 'idempotency', detail: 'redelivery', level: 'integration', technique: 'state-transition: the same delivery twice (at-least-once delivery)', demand: `${owner} receives external deliveries: the same event/message twice gives one effect; out-of-order events do not regress state`, minTests: ['deliver E twice -> one effect', 'deliver older event after newer -> state not regressed'] });
        }
      }
    }
    if (/ReceiveMessageCommand/.test(classText)) {
      add({ file, owner: `${cname}.<consumer>`, line: lineOf(sf, cls), tier: 1, kind: 'idempotency', detail: 'sqs-redelivery', level: 'integration', money: money || undefined, technique: 'state-transition: SQS at-least-once delivery', demand: 'a message processed twice gives one effect; a failing message is not deleted (retried / DLQ) and does not block others', minTests: ['same message twice -> one effect', 'handler throws -> message not deleted', 'poison message -> others still processed'] });
    }
  }

  function addState(b, detailText, target, money, fromGuard) {
    add({ ...b, tier: 1, kind: 'state', detail: idPart(detailText, 80), target: clip(target, 80), fromGuard: fromGuard ? clip(fromGuard, 80) : undefined, level: fromGuard ? 'integration' : 'unit',
      technique: 'state-transition testing: each valid from-state reaches this target; each invalid from-state is refused (one invalid transition per test)',
      demand: `transition to ${clip(target, 60)}: allowed sources reach it, forbidden sources are refused and the state is unchanged${fromGuard ? ` (compare-and-set on ${clip(fromGuard, 50)}: a concurrent or replayed transition from another state updates 0 rows)` : ''}`,
      minTests: [`valid source state -> ${clip(target, 40)}`, 'each forbidden source state -> refused, state unchanged'] });
  }

  function handleCall(n, owner, base, repoEntity, ents, fnBody, isController, money) {
    const sf = n.getSourceFile();
    const op = n.expression.name.text;
    const recv = n.expression.expression.getText(sf);
    const recvField = recv.replace(/^this\./, '').replace(/\.manager$/, '');
    const isManager = /(^|\.)(manager|entityManager|em|queryRunner\.manager|tx|trx)$/.test(recv) || /manager/i.test(recvField.split('.').pop() ?? '');
    let entity = repoEntity.get(recvField) ?? /getRepository\((\w+)\)/.exec(recv)?.[1];
    let args = [...n.arguments];
    if (!entity && isManager && args[0] && ts.isIdentifier(args[0]) && ents.has(args[0].text)) { entity = args[0].text; args = args.slice(1); }
    const isRepoLike = entity || /(Repository|Repo|repo|repository)$/.test(recvField) || isManager;
    if ((cfg.repoRead.has(op) || cfg.repoWrite.has(op)) && isRepoLike) {
      const ent = entity ? ents.get(entity) : null;
      const target = entity ?? recvField;
      if (cfg.repoWrite.has(op)) {
        add({ ...base(), tier: 1, kind: 'write', detail: `${idPart(target)}.${op}`, entity: entity ?? undefined, level: 'integration',
          technique: 'state verification: read the row back (never toHaveBeenCalledWith on a mocked repository)',
          demand: `${op} on ${target} persists the expected state; a failure path leaves no partial write`, minTests: ['row read back with the expected columns', 'failure after this write -> no partial state (or documented compensation)'] });
        // status written through an object literal
        // status written through the values argument (update(criteria, values), save/insert/upsert(entity)); a status in
        // the criteria of update() is a compare-and-set guard on the source state, recorded on the same item
        const valuesArg = op === 'update' ? args[1] : ['save', 'insert', 'upsert'].includes(op) ? args[0] : null;
        const guardArg = op === 'update' && args[0] && ts.isObjectLiteralExpression(args[0]) ? args[0].properties.find((p) => ts.isPropertyAssignment(p) && cfg.statusField.test(p.name.getText(sf))) : null;
        if (valuesArg && ts.isObjectLiteralExpression(valuesArg)) {
          for (const p of valuesArg.properties) {
            if (ts.isPropertyAssignment(p) && cfg.statusField.test(p.name.getText(sf))) addState(base(), `${target}.${p.name.getText(sf)}=${p.initializer.getText(sf)}`, p.initializer.getText(sf), money, guardArg ? guardArg.initializer.getText(sf) : undefined);
          }
        }
      }
      // where clause
      let whereNode = null;
      const a0 = args[0];
      if (['update', 'delete', 'softDelete', 'restore', 'increment', 'decrement'].includes(op)) whereNode = a0 ?? null;
      else if (/By(OrFail)?$/.test(op)) whereNode = a0 ?? null;
      else if (a0 && ts.isObjectLiteralExpression(a0)) {
        const w = a0.properties.find((p) => p.name?.getText(sf) === 'where');
        whereNode = w && ts.isPropertyAssignment(w) ? w.initializer : null;
      } else if (a0 && ts.isIdentifier(a0) && cfg.repoRead.has(op)) whereNode = a0; // options object built elsewhere
      if (!whereNode) {
        if (cfg.repoRead.has(op) && ent?.tenantCols.length && op !== 'count') add({ ...base(), tier: 0, kind: 'tenant', detail: `${idPart(target)}.${op}:no-where`, entity, level: 'integration', technique: 'risk-based: tenant-owned entity read without any filter', demand: `${op} on ${target} (tenant columns ${ent.tenantCols.join(',')}) has no where: prove it cannot return another tenant's rows`, minTests: ["two tenants seeded -> only the caller tenant's rows"] });
        return;
      }
      const wp = whereProps(whereNode, sf, fnBody, ts.isIdentifier(whereNode) && cfg.repoRead.has(op) && !/By(OrFail)?$/.test(op));
      const primitiveWhere = !ts.isObjectLiteralExpression(whereNode) && !ts.isArrayLiteralExpression(whereNode) && (!ts.isIdentifier(whereNode) || (wp.kind === 'dynamic' || wp.kind === 'none' ? /(id|Id|ids|Ids)$/.test(whereNode.text) : false));
      const keysOf = (g) => g.map((p) => p.name.getText(sf));
      const scopedGroups = wp.groups.map((g) => g.filter((p) => cfg.tenantKeys.has(p.name.getText(sf)) && !(ts.isPropertyAssignment(p) && isPresenceOnly(p.initializer, sf))));
      const presence = wp.groups.flatMap((g) => g.filter((p) => cfg.tenantKeys.has(p.name.getText(sf)) && ts.isPropertyAssignment(p) && isPresenceOnly(p.initializer, sf)).map((p) => p.name.getText(sf)));
      const allScoped = wp.groups.length > 0 && scopedGroups.every((g) => g.length > 0);
      const allKeys = [...new Set(wp.groups.flatMap(keysOf))];
      const isWrite = cfg.repoWrite.has(op);
      if (allScoped) {
        const tk = [...new Set(scopedGroups.flat().map((p) => p.name.getText(sf)))];
        const reqSourced = scopedGroups.flat().some((p) => ts.isPropertyAssignment(p) && fromRequest(p.initializer, sf));
        add({ ...base(), tier: 0, kind: 'tenant', detail: `${idPart(target)}.${op}:by:${tk.join(',')}`, entity: entity ?? undefined, tenantKeys: tk, level: 'integration',
          technique: 'cross-tenant negative test, non-vacuous: two tenants seeded, the other tenant row EXISTS and must stay invisible/unchanged',
          demand: `${op} on ${target} is filtered by ${tk.join(',')}: the other tenant's row exists and is ${isWrite ? 'unchanged' : 'not returned'}${reqSourced ? '; the tenant value comes from the request body, so also test a caller of tenant A sending tenant B\'s id' : ''}`,
          minTests: [`seed tenant A and B rows; ${op} as A -> ${isWrite ? 'B row unchanged' : 'B row absent'} (assert B row exists first)`] });
      } else if ((presence.length || ent?.tenantCols.length || primitiveWhere) && (cfg.repoRead.has(op) || ['update', 'delete', 'softDelete', 'restore'].includes(op))) {
        const cols = ent?.tenantCols.length ? ent.tenantCols : presence;
        if (!cols.length) return;
        const presenceOnly = presence.length > 0;
        const dynamic = !primitiveWhere && (wp.kind === 'dynamic' || (ts.isIdentifier(whereNode) && !wp.groups.length));
        const delivery = cfg.deliveryClass.test(owner.split('.')[0]);
        add({ ...base(), tier: 0, deliveryContext: delivery || undefined, kind: 'tenant', detail: `${idPart(target)}.${op}:${presenceOnly ? 'presence-only' : dynamic ? 'dynamic-where' : 'unscoped'}`, entity: entity ?? undefined, level: 'integration',
          technique: presenceOnly ? 'risk-based: tenant key only compared to NULL (presence filter, not scoping)' : dynamic ? 'risk-based: where built dynamically (cannot see the tenant key)' : 'risk-based / error guessing: tenant-owned entity filtered without a tenant key',
          demand: `${target} has ${cols.join(',')} but this ${op} filters by [${primitiveWhere ? `id ${clip(whereNode.getText(sf), 30)}` : allKeys.join(',') || 'a dynamic object'}]${presenceOnly ? ` (${presence.join(',')} only tested for NULL)` : ''}: prove scoping happens upstream with an IDOR test, or add the tenant key`,
          minTests: delivery ? ['the id comes from a signed provider event, never from a tenant user: show the event-to-row resolution cannot cross tenants (event for tenant B never changes tenant A rows)'] : ['tenant-A actor passes the id of a tenant-B row through the public entry point -> 403/404, B row unchanged'] });
      }
    } else if (['where', 'andWhere', 'orWhere'].includes(op) && n.arguments[0]) {
      const sql = n.arguments[0].getText(sf);
      const tk = config.tenantKeys.filter((k) => new RegExp(`${k}"?\\s*(=|IN\\b|=\\s*ANY)\\s*\\(?\\s*:`, 'i').test(sql));
      if (tk.length) add({ ...base(), tier: 0, kind: 'tenant', detail: `qb.${op}:${tk.join(',')}`, tenantKeys: tk, level: 'integration', technique: 'cross-tenant negative at integration level: a mocked QueryBuilder never executes this SQL', demand: `SQL filter ${clip(sql, 70)} excludes the other tenant's rows (which exist)`, minTests: ['seed A and B; run as A -> no B row'] });
    } else if (op === 'createQueryBuilder' && fnBody) {
      let ename = entity ?? (n.arguments[0] && ts.isIdentifier(n.arguments[0]) ? n.arguments[0].text : null);
      const ent = ename ? ents.get(ename) : null;
      const body = fnBody.getText(sf);
      const scoped = config.tenantKeys.some((k) => new RegExp(`${k}"?\\s*(=|IN\\b|=\\s*ANY)\\s*\\(?\\s*:`, 'i').test(body) || new RegExp(`\\b${k}\\s*:`).test(body));
      const presence = config.tenantKeys.filter((k) => new RegExp(`${k}"?\\s+IS\\s+NOT\\s+NULL`, 'i').test(body));
      if (ent?.tenantCols.length && !scoped) add({ ...base(), tier: 0, kind: 'tenant', detail: `${idPart(ename)}.qb:${presence.length ? 'presence-only' : 'unscoped'}`, entity: ename, level: 'integration', heuristic: true,
        technique: presence.length ? 'risk-based: tenant key only tested IS NOT NULL in SQL (presence filter, not scoping)' : 'risk-based: QueryBuilder over a tenant-owned entity with no tenant predicate in this method',
        demand: `QueryBuilder on ${ename} (${ent.tenantCols.join(',')}) ${presence.length ? `only checks ${presence.join(',')} IS NOT NULL` : 'shows no tenant predicate'}: prove scoping upstream with an IDOR test or add it`, minTests: ['seed A and B; call as A -> no B row'] });
    } else if (op === 'transaction' || op === 'startTransaction') {
      add({ ...base(), tier: 1, kind: 'transaction', detail: op, level: 'integration', technique: 'fault injection: fail the second write, assert the first is rolled back', demand: 'all-or-nothing: a failure inside the transaction leaves no partial state', minTests: ['force the last write to fail -> earlier writes absent'] });
    } else if (cfg.permRecv.test(recvField) && cfg.permMethod.test(op) && !isController) {
      const action = n.arguments.map((a) => (ts.isStringLiteral(a) ? a.text : null)).find(Boolean) ?? n.arguments.map((a) => a.getText(sf)).find((t) => /\.\w+\.\w+|'[\w.]+'/.test(t)) ?? '';
      add({ ...base(), tier: 0, kind: 'authz', detail: `check:${idPart(op)}${action ? `:${idPart(action, 50)}` : ''}`, level: 'integration', technique: 'decision table: in-service permission check (allow and deny rows on the same fixture)', demand: `${recvField}.${op}(${clip(action, 40)}) admits a holder of the action and refuses a non-holder; refusal means no write and no effect`, minTests: ['actor holding the action -> proceeds', 'actor without it -> refused, nothing written'] });
    } else {
      const cmd = n.arguments[0] && ts.isNewExpression(n.arguments[0]) ? n.arguments[0].expression.getText(sf) : '';
      const isRepoRecv = /(Repository|Repo|repo|repository|manager|qb|queryBuilder)$/i.test(recvField);
      if ((cmd && cfg.effectCmd.test(cmd)) || (!isRepoRecv && cfg.effectOp.test(op) && cfg.effectRecv.test(recv) && !cfg.repoRead.has(op))) {
        const what = n.arguments[0] ? clip(n.arguments[0].getText(sf), 60) : '';
        const railEffect = cfg.rail.test(n.getText(sf)); // the call picks or names a payment rail (tiers.md Tier 0)
        add({ ...base(), tier: railEffect ? 0 : 1, kind: 'effect', detail: `${idPart(recvField, 50)}.${op}${cmd ? `:${idPart(cmd)}` : ''}`, call: clip(`${recvField}.${op}(${what})`, 100), level: 'unit',
          technique: 'interaction test on an outgoing command to an unmanaged dependency (adapter we own): payload asserted; absent on the failure path; consumer idempotent',
          demand: `${recvField}.${op} is sent once with the documented payload, and not sent when the operation fails or is refused${/stripe/i.test(recv) ? '; Stripe calls carry an idempotency key' : ''}`,
          minTests: ['success -> called once with the exact payload (computed fields as literals)', 'refusal/failure path -> not called'] });
      }
    }
  }

  // ---------- driver ----------
  function extract(files) {
    const dtoUsedBy = new Map();
    for (const f of files) {
      const sf = parse(f);
      const file = rel(f);
      const money = cfg.moneyPath.test(file);
      const consts = new Map();
      for (const st of sf.statements) if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (d.initializer) consts.set(d.name.getText(sf), clip(d.initializer.getText(sf).replace(/ as const$/, ''), 80));
      for (const cls of sf.statements.filter(ts.isClassDeclaration)) {
        const cname = cls.name?.text ?? '<anon>';
        const cdecs = decs(cls).map((d) => decInfo(d, sf));
        const ctrl = cdecs.find((d) => d.name === 'Controller');
        const repoEntity = new Map();
        for (const m of cls.members) {
          if (!ts.isConstructorDeclaration(m)) continue;
          for (const p of m.parameters) {
            const inj = decs(p).map((d) => decInfo(d, sf)).find((d) => d.name === 'InjectRepository');
            if (inj?.args[0]) repoEntity.set(p.name.getText(sf), inj.args[0].getText(sf));
          }
        }
        if (ctrl) extractController(sf, file, cls, cname, cdecs, ctrl, dtoUsedBy, money);
        extractDto(sf, file, cls, cname, consts, money);
        extractLogic(sf, file, cls, cname, repoEntity, !!ctrl, money);
      }
    }
    for (const it of items) if (it.dto && dtoUsedBy.has(it.dto)) it.usedBy = dtoUsedBy.get(it.dto);
    return items;
  }

  return { extract, isSource: (f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && !/\.(spec|test|e2e-spec)\.ts$|\.testing\.ts$|\.test-support\.ts$|\/testing\/|\/__tests__\//.test(toSlash(f)) };
}

const toSlash = (f) => f.split(path.sep).join('/');
