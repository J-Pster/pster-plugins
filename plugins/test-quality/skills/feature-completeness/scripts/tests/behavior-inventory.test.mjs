// node --test scripts/tests/*.test.mjs   (needs TS_MODULE=<path to node_modules/typescript>; skipped without it)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildInventory, manifestIds } from '../behavior-inventory.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (name) => path.join(here, 'fixtures', name);
const script = path.join(here, '..', 'behavior-inventory.mjs');
const skip = process.env.TS_MODULE ? false : 'TS_MODULE not set';

const nest = () => buildInventory({ repo: fx('nest-demo'), modules: ['src/widgets'] });
const byId = (inv) => new Map(inv.items.map((i) => [i.id.replace(/src\/widgets\//, ''), i]));
const C = 'authz:widgets.controller.ts#WidgetsController';

test('ids are stable, unique and safe inside a [claim:<id>] tag and a JS string', { skip }, () => {
  const a = nest();
  const b = nest();
  assert.deepEqual(a.items.map((i) => i.id), b.items.map((i) => i.id));
  assert.equal(new Set(a.items.map((i) => i.id)).size, a.items.length);
  for (const i of a.items) assert.match(i.id, /^[a-z][\w-]*:[^\s\]\['"`$\\]+$/, i.id);
});

test('ids carry no line numbers: shifting every line leaves them unchanged', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-shift-'));
  fs.cpSync(fx('nest-demo'), dir, { recursive: true });
  for (const f of fs.readdirSync(path.join(dir, 'src/widgets'), { recursive: true })) {
    const p = path.join(dir, 'src/widgets', f);
    if (p.endsWith('.ts')) fs.writeFileSync(p, `// shifted\n\n\n${fs.readFileSync(p, 'utf8')}`);
  }
  const shifted = buildInventory({ repo: dir, modules: ['src/widgets'] });
  assert.deepEqual(shifted.items.map((i) => i.id), nest().items.map((i) => i.id));
  assert.notDeepEqual(shifted.items.map((i) => i.line), nest().items.map((i) => i.line));
});

test('every item carries kind, tier, level, technique, demand and minimum tests', { skip }, () => {
  for (const i of nest().items) {
    assert.ok([0, 1, 2, 3].includes(i.tier), i.id);
    for (const k of ['kind', 'level', 'technique', 'demand', 'file', 'owner']) assert.ok(i[k], `${i.id} lacks ${k}`);
    if (i.kind !== 'finding') assert.ok(Array.isArray(i.minTests) && i.minTests.length, `${i.id} lacks minTests`);
  }
});

test('routes: class-level permission inherited, method-level overrides, matrix rows paired', { skip }, () => {
  const m = byId(nest());
  assert.ok(m.has(`${C}.list#allow:widgets.read`));
  assert.ok(m.has(`${C}.list#deny:missing:widgets.read`));
  assert.ok(m.has(`${C}.list#unauthenticated`));
  assert.ok(m.has('tenant:widgets.controller.ts#WidgetsController.list#deny:out-of-scope'));
  assert.ok(m.has(`${C}.create#allow:widgets.create`));
  assert.ok(!m.has(`${C}.create#allow:widgets.read`), 'class permission must not leak onto an overriding method');
  assert.equal(m.get(`${C}.create#allow:widgets.create`).route, 'POST /orgs/:orgId/widgets');
  assert.equal(m.get(`${C}.create#allow:widgets.create`).authzSource, 'method');
  assert.equal(m.get(`${C}.list#allow:widgets.read`).authzSource, 'class');
  assert.equal(m.get(`${C}.list#allow:widgets.read`).tier, 0);
  assert.deepEqual(m.get('route:widgets.controller.ts#WidgetsController.create#happy').serviceCalls, ['WidgetsService.create']);
});

test('routes: in-service, step-up, pipes, query, status code, webhook, conflict, secret entity', { skip }, () => {
  const m = byId(nest());
  for (const id of [
    `${C}.activate#in-service:allow`, `${C}.activate#in-service:deny`, 'tenant:widgets.controller.ts#WidgetsController.activate#object-org-binding',
    `${C}.activate#step-up:deny`, 'input:widgets.controller.ts#WidgetsController.activate#Param:id:ParseUUIDPipe',
    'input:widgets.controller.ts#WidgetsController.list#query:status', 'input:widgets.controller.ts#WidgetsController.create#body:CreateWidgetDto',
    'route:widgets.controller.ts#WidgetsController.activate#status:HttpStatus.NO_CONTENT',
    `${C}.webhookEvent#webhook:reject-unsigned`, `${C}.webhookEvent#webhook:accept-signed`, 'idempotency:widgets.controller.ts#WidgetsController.webhookEvent#replay',
    'finding:widgets.controller.ts#WidgetsController.legacy#authz-conflict',
    'secret:widgets.controller.ts#WidgetsController.bank#returns-entity:BankAccount',
  ]) assert.ok(m.has(id), `missing ${id}`);
  assert.ok(!m.has(`${C}.webhookEvent#unauthenticated`), 'a signed webhook is public to the JWT guard: no 401 row');
  assert.ok(!m.has('input:widgets.controller.ts#WidgetsController.webhookEvent#body:unknown'), 'an untyped body is not a DTO');
  assert.ok(![...m.keys()].some((k) => k.startsWith('guard:') && k.includes('JwtAuthGuard')), 'global guards add no rows');
  assert.ok(m.has(`${C}.ownerView#guard:WidgetOwnerGuard:allow`) && m.has(`${C}.ownerView#guard:WidgetOwnerGuard:deny`));
  assert.ok(![...m.keys()].some((k) => k.startsWith('guard:') && k.includes('ownerView')), 'a @UseGuards guard that is also the declared AuthorizedByGuard gets one pair of rows, not two');
});

test('DTO validators become boundary and partition items with exact values', { skip }, () => {
  const m = byId(nest());
  const D = 'dto:dto/create-widget.dto.ts#CreateWidgetDto';
  assert.equal(m.get(`${D}#name:MaxLength:accept`).demand, 'name accept length 100');
  assert.equal(m.get(`${D}#name:MaxLength:reject`).demand, 'name reject length 101');
  assert.deepEqual(m.get(`${D}#name:MaxLength:reject`).boundaryValues, ['101']);
  assert.deepEqual(m.get(`${D}#kind:IsEnum:accept`).enumMembers, ['SMALL', 'LARGE', 'CUSTOM']);
  assert.ok(m.has(`${D}#kind:IsEnum:reject`));
  assert.ok(m.has(`${D}#note:IsOptional:accept`) && m.has(`${D}#note:IsOptional:decide`));
  assert.ok(m.has(`${D}#name:IsSafeName:custom`));
  assert.equal(m.get(`${D}#name:IsString:reject`).tier, 3);
  assert.equal(m.get(`${D}#amountCents:Max:reject`).tier, 1, 'a money-named field (amountCents) promotes its boundaries to tier 1');
  assert.equal(m.get(`${D}#name:MaxLength:reject`).tier, 2);
  assert.deepEqual(m.get(`${D}#amountCents:Max:reject`).boundaryValues, ['501', '500.01', '500.1']);
  assert.ok(m.has('finding:dto/create-widget.dto.ts#CreateWidgetDto#parts:ValidateNested-without-Type'));
  assert.equal(m.get(`${D}#name:MaxLength:reject`).usedBy[0], 'POST /orgs/:orgId/widgets');
  assert.ok(m.has('secret:dto/widget-response.dto.ts#WidgetResponseDto#accountNumber:in-response'));
  assert.ok(m.has('secret:dto/widget-response.dto.ts#BankAccountViewDto#accountCiphertext:in-response'));
});

test('tenant scoping: real keys, presence-only Not(IsNull()), unscoped by id, QueryBuilder', { skip }, () => {
  const m = byId(nest());
  const S = 'tenant:widgets.service.ts#WidgetsService';
  assert.ok(m.has(`${S}.create#Widget.findOne:by:organizationId`));
  assert.ok(m.has(`${S}.loadOrThrow#Widget.findOne:presence-only`), 'Not(IsNull()) is a presence filter, not scoping');
  assert.ok(m.has(`${S}.activate#Widget.update:unscoped`), 'update(id) on a tenant entity is unscoped');
  assert.ok(m.has(`${S}.bank#BankAccount.findOneBy:unscoped`));
  assert.ok(m.has(`${S}.list#qb.where:organizationId`));
  assert.ok(m.has('tenant:widget-refund-webhook.service.ts#WidgetWebhookService.handle#Widget.findOne:unscoped'), 'manager.findOne(Entity, opts) is resolved');
  assert.ok(m.has('tenant:widget-refund-webhook.service.ts#WidgetWebhookService.handle#Widget.update:by:organizationId'));
  assert.equal(m.get(`${S}.loadOrThrow#Widget.findOne:presence-only`).tier, 0);
});

test('logic: throws with message and reachability, MC/DC, switch exhaustiveness, state, effects, in-service checks', { skip }, () => {
  const m = byId(nest());
  const t = m.get('throw:widgets.service.ts#WidgetsService.loadOrThrow#NotFoundException');
  assert.equal(t.message, 'Widget not found');
  assert.deepEqual(t.reachedFrom, ['activate']);
  assert.ok(m.has('throw:widgets.service.ts#WidgetsService.create#BadRequestException#2'), 'identical keys get an ordinal');
  const b = [...m.values()].find((i) => i.kind === 'branch' && i.owner === 'WidgetsService.activate');
  assert.equal(b.conditions, 2);
  assert.match(b.technique, /MC\/DC.*3 rows/);
  assert.ok(m.has('switch:widgets.service.ts#WidgetsService.create#dto.kind=WidgetKind.SMALL'));
  assert.ok(m.has('finding:widgets.service.ts#WidgetsService.create#switch-not-exhaustive:WidgetKind'));
  assert.match(m.get('finding:widgets.service.ts#WidgetsService.create#switch-not-exhaustive:WidgetKind').demand, /CUSTOM/);
  assert.ok(m.has('state:widgets.service.ts#WidgetsService.activate#widget.status=WidgetStatus.ACTIVE'));
  assert.ok(m.has('state:widgets.service.ts#WidgetsService.activate#Widget.status=WidgetStatus.ACTIVE'), 'status written through update() is a transition');
  assert.ok(m.has('effect:widgets.service.ts#WidgetsService.create#eventEmitter.emit'));
  assert.ok(m.has('authz:widgets.service.ts#WidgetsService.create#check:assertCan:widgets.create'));
});

test('tiers follow tiers.md: payment rails tier 0, money math tier 1, other refusals tier 2', { skip }, () => {
  const m = byId(nest());
  const W = 'widget-refund-webhook.service.ts#WidgetWebhookService.handle';
  // Money alone is no longer tier 0: effects, transactions, idempotency and state are tier 1.
  assert.equal(m.get(`effect:${W}#stripe.refunds.create`).tier, 1);
  assert.equal(m.get(`transaction:${W}#transaction`).tier, 1);
  assert.equal(m.get(`idempotency:${W}#redelivery`).tier, 1);
  assert.equal(m.get(`state:${W}#Widget.status=WidgetStatus.REFUNDED`).tier, 1);
  assert.equal(m.get('effect:widgets.service.ts#WidgetsService.create#eventEmitter.emit').tier, 1);
  // Payment rails are tier 0: a rail condition, a rail enum, a call that names a connected account.
  const R = 'widget-payout-rail.service.ts#WidgetPayoutRailService.pay';
  assert.equal(m.get(`throw:${R}#BadRequestException`).tier, 0, 'refusal guarded by cardPaymentsAvailable');
  assert.equal(m.get('dto:widget-payout-rail.service.ts#PayWidgetDto#rail:IsEnum:reject').tier, 0);
  assert.equal(m.get(`effect:${R}#stripe.paymentIntents.create`).tier, 0, 'charge on a stripeAccount picks the rail');
  // Money math is tier 1: a refusal and a money-named condition in a money path.
  assert.equal(m.get(`throw:${R}#BadRequestException#2`).tier, 1);
  assert.equal(m.get(`branch:${R}#amountCents>feeCents`).tier, 1);
  assert.equal(m.get(`effect:${R}#stripe.refunds.create`).tier, 1);
  // Business rules outside money paths are tier 2; the route happy path is tier 2.
  assert.equal(m.get('throw:widgets.service.ts#WidgetsService.create#BadRequestException').tier, 2);
  assert.equal([...m.values()].find((i) => i.kind === 'throw' && i.exception === 'ForbiddenException').tier, 0, 'a 403 refusal is authorization');
  assert.ok([...m.values()].filter((i) => i.kind === 'route' && i.detail === 'happy').every((i) => i.tier === 2));
});

test('delivery handlers: compare-and-set guard, predicate methods, webhook-context tenant lookups', { skip }, () => {
  const m = byId(nest());
  const W = 'widget-refund-webhook.service.ts#WidgetWebhookService';
  assert.equal(m.get(`state:${W}.handle#Widget.status=WidgetStatus.REFUNDED`).fromGuard, 'WidgetStatus.ACTIVE');
  assert.ok(!m.has(`idempotency:${W}.handles#redelivery`), 'a boolean predicate is not a delivery entry point');
  const t = m.get(`tenant:${W}.handle#Widget.findOne:unscoped`);
  assert.equal(t.tier, 0, 'tenant isolation is tier 0 in tiers.md, also inside a signed webhook');
  assert.equal(t.deliveryContext, true);
});

test('Angular mode: route guards, Validators bounds, HTTP calls, template branches', { skip }, () => {
  const inv = buildInventory({ repo: fx('angular-demo'), modules: ['src'] });
  assert.equal(inv.stack, 'angular');
  const ids = inv.items.map((i) => i.id.replace('src/app/features/payouts/', ''));
  for (const id of [
    'ng-guard:payouts.routes.ts#PAYOUT_ROUTES#payouts:canActivate:permissionGuard:deny',
    'ng-guard:payouts.routes.ts#PAYOUT_ROUTES#payouts:data:permission:payouts.view',
    'ng-form:payouts.component.ts#PayoutsComponent#memo:maxLength:reject',
    'ng-form:payouts.component.ts#PayoutsComponent#amount:max:accept',
    'ng-form:payouts.component.ts#PayoutsComponent#routing:routingChecksumValidator:custom',
    'ng-form:payouts.component.ts#PayoutsComponent#submit-blocked-while-invalid',
    'ng-http:payouts.service.ts#PayoutsService#POST:/api/orgs/orgId/payouts:error',
    'ng-template:payouts.component.html#PayoutsComponent#if:loading()',
    'ng-template:payouts.component.html#PayoutsComponent#switch:status()=FAILED',
    'ng-template:payouts.component.html#PayoutsComponent#permission:payouts.create',
    'ng-io:payouts.component.ts#PayoutsComponent#output:created',
  ]) assert.ok(ids.includes(id), `missing ${id}`);
  const reject = inv.items.find((i) => i.id.endsWith('memo:maxLength:reject'));
  assert.match(reject.demand, /length 141/);
  assert.equal(inv.items.find((i) => i.id.endsWith('if:hasPermission(payouts.create)')).tier, 0);
});

test('React Native mode: screen states, params, navigation, schema bounds, gated UI', { skip }, () => {
  const inv = buildInventory({ repo: fx('rn-demo'), modules: ['src'] });
  assert.equal(inv.stack, 'rn');
  const ids = inv.items.map((i) => i.id.replace('src/features/vendors/vendors.screen.tsx#', ''));
  for (const id of [
    'rn-state:VendorsScreen#loading:state.status===loading',
    'rn-state:VendorsScreen#error:state.status===error',
    'rn-state:VendorsScreen#empty:ListEmptyComponent',
    'rn-nav:VendorsScreen#params:useLocalSearchParams',
    'rn-schema:vendors-screen#max:200',
    'rn-input:VendorsScreen#maxLength:200',
    'rn-branch:VendorsScreen#canInvite',
  ]) assert.ok(ids.includes(id), `missing ${id}`);
  assert.equal(inv.items.find((i) => i.id.endsWith('#canInvite')).tier, 0);
  // tiers.md: screen states, deep-link params and empty lists are validation/business rules (tier 2), not tier 1.
  for (const suffix of ['loading:state.status===loading', 'error:state.status===error', 'empty:ListEmptyComponent', 'params:useLocalSearchParams']) {
    assert.equal(inv.items.find((i) => i.id.endsWith(suffix)).tier, 2, suffix);
  }
});

test('CLI: --ids-out writes the manifest, --check-ids passes then detects drift (exit 1)', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-'));
  const manifest = path.join(dir, 'ids.txt');
  execFileSync('node', [script, '--repo', fx('nest-demo'), '--module', 'src/widgets', '--ids-out', manifest], { encoding: 'utf8' });
  const ids = fs.readFileSync(manifest, 'utf8').trim().split('\n');
  assert.deepEqual(ids, manifestIds(nest().items));
  assert.ok(!ids.some((i) => i.startsWith('finding:')), 'findings are not behaviors');
  const ok = spawnSync('node', [script, '--repo', fx('nest-demo'), '--module', 'src/widgets', '--check-ids', manifest], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  fs.writeFileSync(manifest, `${ids.join('\n')}\nspec:widget-name-unique-per-org\n`);
  const withSpec = spawnSync('node', [script, '--repo', fx('nest-demo'), '--module', 'src/widgets', '--check-ids', manifest], { encoding: 'utf8' });
  assert.equal(withSpec.status, 0, `spec rules are not code drift: ${withSpec.stderr}`);
  fs.writeFileSync(manifest, `${ids.slice(1).join('\n')}\nroute:src/gone.ts#X.y#happy\n`);
  const drift = spawnSync('node', [script, '--repo', fx('nest-demo'), '--module', 'src/widgets', '--check-ids', manifest], { encoding: 'utf8' });
  assert.equal(drift.status, 1);
  assert.match(drift.stderr, /1 new, 1 gone/);
});

test('CLI: refuses to report an empty inventory (exit 2)', { skip }, () => {
  const r = spawnSync('node', [script, '--repo', fx('nest-demo'), '--files', 'src/database/entities/enums/widget-kind.enum.ts', '--stack', 'nest'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /found nothing/);
});
