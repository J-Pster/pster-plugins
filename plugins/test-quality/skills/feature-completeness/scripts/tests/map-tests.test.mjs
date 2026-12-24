// node --test scripts/tests/*.test.mjs   (needs TS_MODULE=<path to node_modules/typescript>; skipped without it)
// Set BEHAVIOR_CONTRACT_SCRIPT to the behavior-contract.mjs path to also run its `check` on the emitted skeleton.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildInventory } from '../behavior-inventory.mjs';
import { buildContract, mapInventory, parseTests, renderMarkdown } from '../map-tests.mjs';
import { loadTypescript } from '../lib/common.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, 'fixtures', 'nest-demo');
const mapScript = path.join(here, '..', 'map-tests.mjs');
const invScript = path.join(here, '..', 'behavior-inventory.mjs');
const skip = process.env.TS_MODULE ? false : 'TS_MODULE not set';
const bcDefault = path.resolve(here, '../../../../../../../pster-plugins/plugins/deterministic-parity/skills/behavior-contract/scripts/behavior-contract.mjs');
const bcScript = process.env.BEHAVIOR_CONTRACT_SCRIPT ?? (fs.existsSync(bcDefault) ? bcDefault : null);

function run({ hollow = true, spec = true, contract = null } = {}) {
  const inventory = buildInventory({ repo, modules: ['src/widgets'] });
  const tests = parseTests({ ts: loadTypescript(repo), repo, paths: ['src'] });
  const read = (f) => JSON.parse(fs.readFileSync(path.join(repo, f), 'utf8'));
  const mapping = mapInventory({ inventory, tests, hollow: hollow === true ? read('hollow-scan.json') : hollow || null, specRules: spec ? read('spec-rules.json') : null, contract });
  const by = new Map(mapping.results.map((r) => [r.id.replace(/src\/widgets\//, ''), r]));
  return { inventory, tests, mapping, by };
}
const C = 'WidgetsController';

test('test parsing: describe chain, tags, HTTP verb+path through path builders, statuses, skipped tests', { skip }, () => {
  const { tests } = run();
  const t = tests.find((x) => x.title.startsWith('widgets HTTP > lists widgets'));
  assert.deepEqual(t.http, ['GET /orgs/x/widgets']);
  assert.deepEqual(t.statuses, ['200']);
  assert.equal(t.claims[0], 'authz:src/widgets/widgets.controller.ts#WidgetsController.list#allow:widgets.read');
  assert.ok(t.integration, '*.e2e-spec files are integration');
  assert.deepEqual(tests.find((x) => x.title.endsWith('anonymous list is 401')).statuses, ['401']);
  assert.ok(tests.find((x) => x.title.includes('skipped test')).skipped);
});

test('MAPPED by [claim] tag; CANDIDATE needs the oracle the item demands; UNMAPPED keeps near misses', { skip }, () => {
  const { by } = run();
  assert.equal(by.get(`authz:widgets.controller.ts#${C}.list#allow:widgets.read`).status, 'MAPPED');
  assert.equal(by.get(`authz:widgets.controller.ts#${C}.list#unauthenticated`).status, 'CANDIDATE');
  assert.equal(by.get(`authz:widgets.controller.ts#${C}.create#deny:missing:widgets.create`).status, 'CANDIDATE');
  // a test that posts but asserts no status is a near miss for the happy path, not a candidate
  const happy = by.get(`route:widgets.controller.ts#${C}.create#happy`);
  assert.equal(happy.status, 'UNMAPPED');
  assert.ok(happy.nearMisses.some((n) => n.title.includes('no status asserted')));
  // controller-level rows with no HTTP test at all
  assert.equal(by.get(`authz:widgets.controller.ts#${C}.activate#step-up:deny`).status, 'UNMAPPED');
  assert.equal(by.get(`authz:widgets.controller.ts#${C}.webhookEvent#webhook:reject-unsigned`).status, 'UNMAPPED');
});

test('throws: class plus message; several sites with one class are ambiguous; skipped tests never count', { skip }, () => {
  const { by } = run();
  const nf = by.get('throw:widgets.service.ts#WidgetsService.loadOrThrow#NotFoundException');
  assert.equal(nf.status, 'CANDIDATE', 'reached from activate(), asserted with rejects.toBeInstanceOf');
  const dup = by.get('throw:widgets.service.ts#WidgetsService.create#BadRequestException#2');
  assert.equal(dup.status, 'CANDIDATE');
  assert.equal(dup.tests[0].strength, 'ambiguous');
  assert.equal(by.get('throw:widgets.service.ts#WidgetsService.activate#BadRequestException').status, 'UNMAPPED');
  assert.equal(by.get('throw:widgets.service.ts#WidgetsService.loadOrThrow#ForbiddenException').status, 'UNMAPPED');
});

test('level rules: tenant and write items are never covered by a mocked unit test', { skip }, () => {
  const { by } = run();
  const t = by.get('tenant:widgets.service.ts#WidgetsService.loadOrThrow#Widget.findOne:presence-only');
  assert.equal(t.status, 'UNMAPPED');
  assert.ok(t.nearMisses.every((n) => n.strength === 'wrong-level'));
  assert.equal(by.get('write:widgets.service.ts#WidgetsService.activate#Widget.update').status, 'UNMAPPED');
  // the controller unit test pattern: calling the handler directly is wrong-level for an HTTP item
});

test('DTO boundaries need the boundary value and the field in the assertion', { skip }, () => {
  const { by } = run();
  const D = 'dto:dto/create-widget.dto.ts#CreateWidgetDto';
  assert.equal(by.get(`${D}#name:MaxLength:accept`).status, 'CANDIDATE');
  assert.equal(by.get(`${D}#name:MaxLength:reject`).status, 'CANDIDATE', 'HTTP 400 with name of length 101');
  assert.equal(by.get(`${D}#amountCents:Max:reject`).status, 'CANDIDATE');
  assert.equal(by.get(`${D}#amountCents:Max:accept`).status, 'UNMAPPED', 'nobody tests 500 itself');
  assert.equal(by.get(`${D}#kind:IsEnum:accept`).status, 'UNMAPPED', 'every member must appear');
  assert.equal(by.get(`${D}#note:IsOptional:decide`).status, 'UNMAPPED');
});

test('a spec that only imports the owner class as a collaborator is not a candidate for it', { skip }, () => {
  const r = run({ hollow: false }).by.get('idempotency:widget-refund-webhook.service.ts#WidgetWebhookService.handle#redelivery');
  assert.ok(!r.tests.some((t) => t.file.endsWith('widget-audit.service.spec.ts')), JSON.stringify(r.tests));
});

test('hollow-test-scan downgrade: items linked only to WEAK_ONLY tests become WEAK_GAP', { skip }, () => {
  const W = 'widget-refund-webhook.service.ts#WidgetWebhookService.handle';
  assert.equal(run({ hollow: false }).by.get(`idempotency:${W}#redelivery`).status, 'CANDIDATE');
  const r = run().by.get(`idempotency:${W}#redelivery`);
  assert.equal(r.status, 'WEAK_GAP');
  assert.equal(r.tests[0].hollowClass, 'WEAK_ONLY');
  assert.equal(run().by.get('throw:widgets.service.ts#WidgetsService.create#BadRequestException').status, 'CANDIDATE', 'an independent oracle keeps the candidate');
});

test('hollow set: ECHO_ONLY/WEAK_ONLY/INERT and MOCKS_SUT; forwarded is hollow only for tier 0/1 items', { skip }, () => {
  const W = 'idempotency:widget-refund-webhook.service.ts#WidgetWebhookService.handle#redelivery'; // tier 1
  const B = 'throw:widgets.service.ts#WidgetsService.create#BadRequestException'; // tier 2
  const scan = (cls, sub, flags = []) => ({ tests: [
    { file: 'src/widgets/widget-refund-webhook.service.spec.ts', line: 5, title: 'WidgetWebhookService > processes the same refund event twice with one refund', class: cls, sub, flags },
    { file: 'src/widgets/widgets.service.spec.ts', line: 9, title: 'WidgetsService > refuses a duplicate name', class: cls, sub, flags },
  ] });
  const fwd = run({ hollow: scan('INTERACTION_ONLY', 'forwarded') }).by;
  assert.equal(fwd.get(W).tier, 1);
  assert.equal(fwd.get(W).status, 'WEAK_GAP', 'a forwarded-only test cannot prove a tier 1 item');
  assert.equal(fwd.get(W).tests[0].hollow, 'INTERACTION_ONLY/forwarded');
  assert.equal(fwd.get(B).tier, 2);
  assert.equal(fwd.get(B).status, 'CANDIDATE', 'for tier 2 a forwarded test stays a candidate to read');
  assert.equal(run({ hollow: scan('INTERACTION_ONLY', 'computed') }).by.get(W).status, 'CANDIDATE');
  const mocked = run({ hollow: scan('HAS_INDEPENDENT_ORACLE', null, ['MOCKS_SUT']) }).by;
  assert.equal(mocked.get(B).status, 'WEAK_GAP', 'MOCKS_SUT is a flag: a test that mocks the unit under test proves nothing');
  assert.equal(mocked.get(B).tests[0].hollow, 'HAS_INDEPENDENT_ORACLE+MOCKS_SUT');
  assert.equal(run({ hollow: scan('NO_EXPECT') }).by.get(B).status, 'CANDIDATE', 'prototype class names are not in the hollow set');
});

test('spec-only rules join Expected; stale tags and static findings are reported', { skip }, () => {
  const { mapping, by } = run();
  assert.equal(by.get('spec:widget-name-unique-per-org').status, 'UNMAPPED');
  assert.deepEqual(by.get('spec:refund-notifies-owner').questions, ['Which address: billing contact or org admin?']);
  assert.deepEqual(mapping.staleTags.map((s) => s.tag), ['route:src/widgets/gone.controller.ts#Gone.x#happy']);
  assert.ok(mapping.findings.some((f) => f.id.endsWith('switch-not-exhaustive:WidgetKind')));
  assert.ok(!mapping.results.some((r) => r.kind === 'finding'), 'findings are not Expected behaviors');
});

test('gap equation and markdown report grouped by tier', { skip }, () => {
  const { inventory, mapping, tests } = run();
  const e = mapping.summary.equation;
  assert.equal(e.expected, mapping.results.length);
  assert.equal(e.mapped, 1);
  assert.equal(e.gap, e.expected - 1);
  const md = renderMarkdown(inventory, mapping, { testsScanned: tests.length });
  assert.match(md, new RegExp(`= ${e.expected} - 1 - 0 - 0 = \\*\\*${e.gap}\\*\\*`));
  assert.ok(md.indexOf('## T0') < md.indexOf('## T1') && md.indexOf('## T1') < md.indexOf('## T2'));
  assert.match(md, /\*\*WEAK_GAP\*\* `idempotency:/);
  assert.match(md, /## Stale claim tags \(1\)/);
  assert.match(md, /## Spec rules not ready \(2\)[\s\S]*spec:refund-notifies-owner[\s\S]*rule without an example[\s\S]*open question: Which address/);
  assert.match(md, /spec:archived-widgets-hidden` \(UNMAPPED\)[^\n]*\n  - rule without an example/);
  assert.ok(!/spec:widget-name-unique-per-org[^\n]*\n  - rule without/.test(md.slice(md.indexOf('## Spec rules not ready'))), 'a rule with examples and no questions is ready');
});

test('an existing contract: its claims map items, its exclusions and known gaps leave the gap', { skip }, () => {
  const W = 'inventory:src/widgets/widget-refund-webhook.service.ts#WidgetWebhookService.handle';
  const contract = {
    claims: [{ id: 'list.allowed', covers: ['inventory:authz:src/widgets/widgets.controller.ts#WidgetsController.list#allow:widgets.read'] }],
    exclusions: [{ item: `${W}#branch:x`, reason: 'n/a' }, { item: 'inventory:switch:src/widgets/widgets.service.ts#WidgetsService.create#dto.kind=WidgetKind.SMALL', reason: 'covered by the LARGE row' }],
    knownGaps: [{ item: 'inventory:spec:refund-notifies-owner', reason: 'waiting for the owner' }],
  };
  const { mapping, by } = run({ contract });
  assert.equal(by.get('switch:widgets.service.ts#WidgetsService.create#dto.kind=WidgetKind.SMALL').registry, 'EXCLUDED');
  assert.equal(by.get('spec:refund-notifies-owner').registry, 'KNOWN_GAP');
  const e = mapping.summary.equation;
  assert.equal(e.excluded, 1);
  assert.equal(e.knownGaps, 1);
  assert.equal(e.gap, e.expected - e.mapped - 2);
});

test('--emit-contract: skeleton matches behavior-contract schema (claims with TODO controls, known gaps, ceilings)', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-contract-'));
  fs.cpSync(repo, dir, { recursive: true });
  // drop the deliberately stale tag so the copy is clean for behavior-contract check
  const e2e = path.join(dir, 'src/widgets/widgets.http.e2e-spec.ts');
  fs.writeFileSync(e2e, fs.readFileSync(e2e, 'utf8').replace(/\n {2}it\('stale tag[\s\S]*?\n {2}\}\);\n/, '\n'));
  const inv = path.join(dir, 'inv.json');
  assert.equal(spawnSync('node', [invScript, '--repo', dir, '--module', 'src/widgets', '--json', inv]).status, 0);
  const out = path.join(dir, 'behavior-contracts', 'widgets.contract.json');
  const r = spawnSync('node', [mapScript, '--inventory', inv, '--tests', 'src', '--spec', path.join(dir, 'spec-rules.json'), '--emit-contract', out], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  const c = JSON.parse(fs.readFileSync(out, 'utf8'));
  const manifest = fs.readFileSync(path.join(dir, 'behavior-contracts', 'widgets.inventory.txt'), 'utf8').trim().split('\n');
  assert.equal(c.root, '..');
  assert.equal(c.dimensions[0].extractor, 'regex');
  assert.ok(manifest.includes(c.dimensions[0].canary));
  assert.ok(c.dimensions[0].minCount <= manifest.length);
  assert.equal(c.claims.length, 1);
  assert.equal(c.claims[0].id, 'authz:src/widgets/widgets.controller.ts#WidgetsController.list#allow:widgets.read');
  assert.equal(c.claims[0].proof.file, 'src/widgets/widgets.http.e2e-spec.ts');
  assert.match(c.claims[0].control.waived, /^TODO/);
  assert.equal(c.ceilings.waivedControls, 1);
  assert.equal(c.ceilings.knownGaps, c.knownGaps.length);
  assert.equal(c.knownGaps.length + c.claims.length, manifest.length, 'every manifest item is claimed or a known gap');
  if (bcScript) {
    const check = spawnSync('node', [bcScript, 'check', `--contract=${out}`, '--json'], { encoding: 'utf8' });
    assert.equal(check.status, 0, `behavior-contract check failed:\n${check.stdout}\n${check.stderr}`);
  }
});

test('CLI: setup errors exit 2', { skip }, () => {
  const r = spawnSync('node', [mapScript, '--inventory', path.join(repo, 'nope.json'), '--tests', 'src'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
});

test('buildContract refuses a contract path outside the repo', { skip }, () => {
  const { inventory, mapping } = run();
  assert.throws(() => buildContract({ inv: inventory, mapping, contractPath: path.join(os.tmpdir(), 'x.contract.json'), repo }), /inside the repo/);
});
