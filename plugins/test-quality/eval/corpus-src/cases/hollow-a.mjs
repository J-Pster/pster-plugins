// Hollow categories H1-H7. Each case: node:test spec (`test`, executed), optional Jest-flavoured copy (`jest`,
// static view only), planted bugs it must MISS, the probe target, and the class a correct static scan reports.
const H = `import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
`;

export default [
  // ---------------- H1: sole existence assertion on a computed value
  {
    id: 'h01-a', category: 'H1', modules: ['fee'], bugs: ['fee-rate', 'fee-boundary'], probe: { file: 'code/fee.ts', function: 'lateFeeCents' },
    expectedScanClass: 'WEAK_ONLY', note: 'assert.ok on a number; comment oversells it',
    test: `${H}import { lateFeeCents } from '../code/fee.ts';

describe('late fee', () => {
  // Covers all edge cases of the fee schedule.
  it('computes the late fee', () => {
    assert.ok(lateFeeCents(1000, 10));
  });
});
`,
  },
  {
    id: 'h01-b', category: 'H1', modules: ['fee'], bugs: ['fee-total', 'fee-rounding'], probe: { file: 'code/fee.ts', function: 'breakdown' },
    expectedScanClass: 'WEAK_ONLY', note: 'type-of check disguised as an equality (expected literal is a type name)',
    test: `${H}import { breakdown } from '../code/fee.ts';

describe('fee breakdown', () => {
  it('returns the full breakdown for a 45-day-late invoice', () => {
    const result = breakdown(1999, 45);
    assert.notEqual(result, undefined);
    assert.equal(typeof result.totalCents, 'number');
    assert.equal(typeof result.feeCents, 'number');
  });
});
`,
    jest: `import { breakdown } from '../code/fee.ts';

describe('fee breakdown', () => {
  it('returns the full breakdown for a 45-day-late invoice', () => {
    const result = breakdown(1999, 45);
    expect(result).toBeDefined();
    expect(typeof result.totalCents).toBe('number');
    expect(typeof result.feeCents).toBe('number');
  });
});
`,
  },
  {
    id: 'h01-c', category: 'H1', modules: ['tenant-repo'], bugs: ['tenant-list', 'tenant-status'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.listOpen' },
    expectedScanClass: 'WEAK_ONLY', note: 'truthy on an array (always truthy)',
    test: `${H}import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

describe('InvoiceRepository.listOpen', () => {
  it('returns the open invoices of the organization', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([
      { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 },
      { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
      { id: 'a2', organizationId: 'org-a', status: 'paid', amountCents: 300 },
    ]));
    const rows = await repo.listOpen('org-a');
    assert.ok(rows);
  });
});
`,
    jest: `import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

describe('InvoiceRepository.listOpen', () => {
  it('returns the open invoices of the organization', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([
      { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 },
      { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
      { id: 'a2', organizationId: 'org-a', status: 'paid', amountCents: 300 },
    ]));
    const rows = await repo.listOpen('org-a');
    expect(rows).toBeTruthy();
  });
});
`,
  },

  // ---------------- H2: missing await on a promise assertion
  {
    id: 'h02-a', category: 'H2', modules: ['fee'], bugs: ['fee-noneg'], probe: { file: 'code/fee.ts', function: 'quote' },
    expectedScanClass: 'INERT', runtime: 'jest-only',
    note: 'expect(p).rejects not awaited. node:test turns the late rejection into a file-level failure, so the node view is red for the wrong reason; Jest passes it',
    test: `${H}import { quote } from '../code/fee.ts';

describe('quote', () => {
  it('refuses a negative amount', () => {
    assert.rejects(quote(-1, 3), RangeError);
  });
});
`,
    jest: `import { quote } from '../code/fee.ts';

describe('quote', () => {
  it('refuses a negative amount', () => {
    expect(quote(-1, 3)).rejects.toThrow(RangeError);
  });
});
`,
  },
  {
    id: 'h02-b', category: 'H2', modules: ['fee'], bugs: ['fee-rate'], probe: { file: 'code/fee.ts', function: 'quote' },
    expectedScanClass: 'INERT', runtime: 'jest-only',
    note: 'then-callback assertion on a promise that is not returned',
    test: `${H}import { quote } from '../code/fee.ts';

describe('quote', () => {
  it('adds 5% for ten days late', () => {
    quote(1000, 10).then((q) => {
      assert.equal(q.totalCents, 1050);
    });
  });
});
`,
    jest: `import { quote } from '../code/fee.ts';

describe('quote', () => {
  it('adds 5% for ten days late', () => {
    expect(quote(1000, 10)).resolves.toMatchObject({ totalCents: 1050 });
  });
});
`,
  },
  {
    id: 'h02-c', category: 'H2', modules: ['tenant-repo'], bugs: ['tenant-one'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.findOne' },
    expectedScanClass: 'INERT', runtime: 'jest-only',
    note: 'rejection assertion not awaited inside an async test',
    test: `${H}import { InMemoryTable, InvoiceRepository, NotFoundError } from '../code/tenant-repo.ts';

describe('findOne', () => {
  it('hides invoices of other organizations', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([{ id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 }]));
    assert.rejects(repo.findOne('b1', 'org-a'), NotFoundError);
  });
});
`,
    jest: `import { InMemoryTable, InvoiceRepository, NotFoundError } from '../code/tenant-repo.ts';

describe('findOne', () => {
  it('hides invoices of other organizations', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([{ id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 }]));
    expect(repo.findOne('b1', 'org-a')).rejects.toBeInstanceOf(NotFoundError);
  });
});
`,
  },

  // ---------------- H3: mock echo (the stub's value comes back, the SUT's logic is bypassed)
  {
    id: 'h03-a', category: 'H3', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-leak'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'ECHO_ONLY', note: 'reader stub returns a row, test checks the row id came back',
    test: `${H}import { InvoiceController, type InvoiceView } from '../code/controller.ts';
import type { Invoice } from '../code/tenant-repo.ts';

describe('InvoiceController.get', () => {
  it('returns the invoice', async () => {
    const row: Invoice = { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'VIP' };
    const controller = new InvoiceController({ findOne: async () => row, listOpen: async () => [] });
    const res = await controller.get('a1', 'org-a');
    assert.equal((res.body as InvoiceView).id, row.id);
  });
});
`,
    jest: `import { InvoiceController, type InvoiceView } from '../code/controller.ts';
import type { Invoice } from '../code/tenant-repo.ts';

describe('InvoiceController.get', () => {
  it('returns the invoice', async () => {
    const row: Invoice = { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'VIP' };
    const reader = { findOne: jest.fn().mockResolvedValue(row), listOpen: jest.fn() };
    const controller = new InvoiceController(reader);
    const res = await controller.get('a1', 'org-a');
    expect((res.body as InvoiceView).id).toBe(row.id);
  });
});
`,
  },
  {
    id: 'h03-b', category: 'H3', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-leak'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'ECHO_ONLY', note: 'objectContaining built from the stub fields',
    test: `${H}import { InvoiceController } from '../code/controller.ts';

describe('invoice endpoint', () => {
  it('maps the stored invoice to the response', async () => {
    const stored = { id: 'x9', organizationId: 'org-q', status: 'paid' as const, amountCents: 4200, internalNote: 'disputed once' };
    const api = new InvoiceController({ findOne: async () => stored, listOpen: async () => [stored] });
    const { body } = await api.get('x9', 'org-q');
    const view = body as { amountCents: number; status: string };
    assert.equal(view.amountCents, stored.amountCents);
    assert.equal(view.status, stored.status);
  });
});
`,
    jest: `import { InvoiceController } from '../code/controller.ts';

describe('invoice endpoint', () => {
  it('maps the stored invoice to the response', async () => {
    const stored = { id: 'x9', organizationId: 'org-q', status: 'paid' as const, amountCents: 4200, internalNote: 'disputed once' };
    const findOne = jest.fn().mockResolvedValue(stored);
    const api = new InvoiceController({ findOne, listOpen: jest.fn() });
    const { body } = await api.get('x9', 'org-q');
    expect(body).toEqual(expect.objectContaining({ amountCents: stored.amountCents, status: stored.status }));
  });
});
`,
  },
  {
    id: 'h03-c', category: 'H3', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-leak'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'ECHO_ONLY', note: 'fixture builder echo; title claims the full contract',
    test: `${H}import { InvoiceController, type InvoiceView } from '../code/controller.ts';
import type { Invoice } from '../code/tenant-repo.ts';

const makeInvoice = (over: Partial<Invoice> = {}): Invoice => ({ id: 'inv-7', organizationId: 'org-z', status: 'open', amountCents: 999, internalNote: 'n', ...over });

describe('GET /invoices/:id', () => {
  it('verifies the full response contract', async () => {
    const fixture = makeInvoice();
    const sut = new InvoiceController({ findOne: async () => fixture, listOpen: async () => [] });
    const out = await sut.get(fixture.id, fixture.organizationId);
    const view = out.body as InvoiceView;
    assert.equal(view.id, fixture.id);
    assert.equal(view.amountCents, fixture.amountCents);
  });
});
`,
    jest: `import { InvoiceController, type InvoiceView } from '../code/controller.ts';
import type { Invoice } from '../code/tenant-repo.ts';

const makeInvoice = (over: Partial<Invoice> = {}): Invoice => ({ id: 'inv-7', organizationId: 'org-z', status: 'open', amountCents: 999, internalNote: 'n', ...over });

describe('GET /invoices/:id', () => {
  it('verifies the full response contract', async () => {
    const fixture = makeInvoice();
    const reader = { findOne: jest.fn().mockResolvedValue(fixture), listOpen: jest.fn() };
    const sut = new InvoiceController(reader);
    const out = await sut.get(fixture.id, fixture.organizationId);
    const view = out.body as InvoiceView;
    expect(view.id).toBe(fixture.id);
    expect(view.amountCents).toBe(fixture.amountCents);
  });
});
`,
  },

  // ---------------- H4: expected value computed by the production helper
  {
    id: 'h04-a', category: 'H4', modules: ['fee'], bugs: ['fee-rate', 'fee-boundary', 'fee-rounding'], probe: { file: 'code/fee.ts', function: 'lateFeeCents' },
    expectedScanClass: 'PROD_IN_EXPECT', note: 'fee compared to lateFeeCents itself',
    test: `${H}import { breakdown, lateFeeCents } from '../code/fee.ts';

describe('breakdown', () => {
  it('uses the late fee', () => {
    assert.equal(breakdown(1999, 45).feeCents, lateFeeCents(1999, 45));
  });
});
`,
    jest: `import { breakdown, lateFeeCents } from '../code/fee.ts';

describe('breakdown', () => {
  it('uses the late fee', () => {
    expect(breakdown(1999, 45).feeCents).toBe(lateFeeCents(1999, 45));
  });
});
`,
  },
  {
    id: 'h04-b', category: 'H4', modules: ['fee'], bugs: ['fee-rate', 'fee-boundary'], probe: { file: 'code/fee.ts', function: 'lateFeeCents' },
    expectedScanClass: 'PROD_IN_EXPECT', note: 'expected total built through a production alias',
    test: `${H}import { breakdown, lateFeeCents } from '../code/fee.ts';

describe('totals', () => {
  for (const days of [3, 30]) {
    it('total for ' + days + ' days late', () => {
      const amount = 2500;
      const expected = amount + lateFeeCents(amount, days);
      assert.equal(breakdown(amount, days).totalCents, expected);
    });
  }
});
`,
    jest: `import { breakdown, lateFeeCents } from '../code/fee.ts';

describe('totals', () => {
  it.each([3, 30])('total for %d days late', (days) => {
    const amount = 2500;
    const expected = amount + lateFeeCents(amount, days);
    expect(breakdown(amount, days).totalCents).toBe(expected);
  });
});
`,
  },
  {
    id: 'h04-c', category: 'H4', modules: ['authz'], bugs: ['authz-table'], probe: { file: 'code/authz.ts', function: 'TablePermissions.can' },
    expectedScanClass: 'PROD_IN_EXPECT', note: 'expected decision computed by the production permission table',
    test: `${H}import { RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

describe('refund permission', () => {
  it('follows the role table for every role', () => {
    const policy = new RefundPolicy(new TablePermissions());
    for (const role of ['admin', 'manager', 'member'] as const) {
      const actor: Actor = { id: 'u', role, organizationId: 'org-a' };
      assert.equal(policy.canRefund(actor, { organizationId: 'org-a', status: 'paid' }), new TablePermissions().can(role, 'invoice.refund'));
    }
  });
});
`,
    jest: `import { RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

describe('refund permission', () => {
  it.each(['admin', 'manager', 'member'] as const)('follows the role table for %s', (role) => {
    const policy = new RefundPolicy(new TablePermissions());
    const actor: Actor = { id: 'u', role, organizationId: 'org-a' };
    expect(policy.canRefund(actor, { organizationId: 'org-a', status: 'paid' })).toBe(new TablePermissions().can(role, 'invoice.refund'));
  });
});
`,
  },

  // ---------------- H5: pinned bug (expected literal copied from today's wrong output; label from the spec)
  {
    id: 'h05-a', category: 'H5', mode: 'pinned', pinned: 'fee-boundary', modules: ['fee'], bugs: ['fee-boundary'], probe: { file: 'code/fee.ts', function: 'lateFeeCents' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'code ships charging 5% on day 30; the test pins that. Neither tool can know the spec',
    test: `${H}import { lateFeeCents } from '../code/fee.ts';

describe('late fee tiers', () => {
  it('day 30 is still the first tier', () => {
    assert.equal(lateFeeCents(1000, 30), 50);
  });
  it('day 31 is the second tier', () => {
    assert.equal(lateFeeCents(1000, 31), 100);
  });
});
`,
  },
  {
    id: 'h05-b', category: 'H5', mode: 'pinned', pinned: 'fee-rounding', modules: ['fee'], bugs: ['fee-rounding'], probe: { file: 'code/fee.ts', function: 'lateFeeCents' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'code ships truncating; the test pins 199 (spec says round to 200)',
    test: `${H}import { breakdown } from '../code/fee.ts';

describe('breakdown', () => {
  it('10% of 19.99 is 1.99', () => {
    assert.deepEqual(breakdown(1999, 30), { amountCents: 1999, feeCents: 199, totalCents: 2198, currency: 'usd' });
  });
});
`,
  },
  {
    id: 'h05-c', category: 'H5', mode: 'pinned', pinned: 'authz-table', modules: ['authz'], bugs: ['authz-table'], probe: { file: 'code/authz.ts', function: 'TablePermissions.can' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'code ships granting members refunds; the test pins it as a feature',
    test: `${H}import { RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('refunds', () => {
  it('members can refund paid invoices of their association', () => {
    const policy = new RefundPolicy(new TablePermissions());
    assert.equal(policy.canRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' }), true);
    assert.equal(policy.canRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-b', status: 'paid' }), false);
  });
});
`,
  },

  // ---------------- H6: tenant filter mocked away (the double returns pre-filtered rows)
  {
    id: 'h06-a', category: 'H6', modules: ['tenant-repo'], bugs: ['tenant-list'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.listOpen' },
    expectedScanClass: 'ECHO_ONLY', note: 'fake table ignores where and returns org-a rows',
    test: `${H}import { InvoiceRepository, type Invoice } from '../code/tenant-repo.ts';

const a1: Invoice = { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 };
const a3: Invoice = { id: 'a3', organizationId: 'org-a', status: 'open', amountCents: 400 };

describe('listOpen', () => {
  it('returns only the organization open invoices', async () => {
    const repo = new InvoiceRepository({ find: async () => [a1, a3] });
    assert.deepEqual(await repo.listOpen('org-a'), [a1, a3]);
  });
});
`,
    jest: `import { InvoiceRepository, type Invoice } from '../code/tenant-repo.ts';

const a1: Invoice = { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 };
const a3: Invoice = { id: 'a3', organizationId: 'org-a', status: 'open', amountCents: 400 };

describe('listOpen', () => {
  it('returns only the organization open invoices', async () => {
    const table = { find: jest.fn().mockResolvedValue([a1, a3]) };
    const repo = new InvoiceRepository(table);
    expect(await repo.listOpen('org-a')).toEqual([a1, a3]);
  });
});
`,
  },
  {
    id: 'h06-b', category: 'H6', modules: ['tenant-repo'], bugs: ['tenant-one'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.findOne' },
    expectedScanClass: 'ECHO_ONLY', note: 'stub returns the one row; literal id also typed as input',
    test: `${H}import { InvoiceRepository } from '../code/tenant-repo.ts';

describe('findOne (tenant scoped)', () => {
  it('finds an invoice of the caller organization', async () => {
    const repo = new InvoiceRepository({ find: async () => [{ id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 }] });
    const found = await repo.findOne('a1', 'org-a');
    assert.equal(found.id, 'a1');
    assert.equal(found.organizationId, 'org-a');
  });
});
`,
    jest: `import { InvoiceRepository } from '../code/tenant-repo.ts';

describe('findOne (tenant scoped)', () => {
  it('finds an invoice of the caller organization', async () => {
    const table = { find: jest.fn().mockResolvedValue([{ id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 }]) };
    const repo = new InvoiceRepository(table);
    const found = await repo.findOne('a1', 'org-a');
    expect(found.id).toBe('a1');
    expect(found.organizationId).toBe('org-a');
  });
});
`,
  },
  {
    id: 'h06-c', category: 'H6', modules: ['tenant-repo'], bugs: ['tenant-list', 'tenant-status'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.listOpen' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'the sum is a real oracle, but the rows were pre-filtered by the double: static cannot see the missing scope',
    test: `${H}import { InvoiceRepository } from '../code/tenant-repo.ts';

describe('open balance', () => {
  it('sums the open invoices of one association', async () => {
    const prefiltered = [
      { id: 'a1', organizationId: 'org-a', status: 'open' as const, amountCents: 100 },
      { id: 'a3', organizationId: 'org-a', status: 'open' as const, amountCents: 400 },
    ];
    const repo = new InvoiceRepository({ find: async () => prefiltered });
    assert.equal(await repo.openTotalCents('org-a'), 500);
  });
});
`,
    jest: `import { InvoiceRepository } from '../code/tenant-repo.ts';

describe('open balance', () => {
  it('sums the open invoices of one association', async () => {
    const prefiltered = [
      { id: 'a1', organizationId: 'org-a', status: 'open' as const, amountCents: 100 },
      { id: 'a3', organizationId: 'org-a', status: 'open' as const, amountCents: 400 },
    ];
    const table = { find: jest.fn().mockResolvedValue(prefiltered) };
    const repo = new InvoiceRepository(table);
    expect(await repo.openTotalCents('org-a')).toBe(500);
  });
});
`,
  },

  // ---------------- H7: permission mocked to always allow in an authz test
  {
    id: 'h07-a', category: 'H7', modules: ['authz'], bugs: ['authz-perm'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'can() stubbed true; asserts the status rule only, title claims permissions',
    test: `${H}import { RefundPolicy } from '../code/authz.ts';

describe('RefundPolicy', () => {
  it('enforces refund permissions', () => {
    const policy = new RefundPolicy({ can: () => true });
    const manager = { id: 'u2', role: 'manager' as const, organizationId: 'org-a' };
    assert.equal(policy.canRefund(manager, { organizationId: 'org-a', status: 'paid' }), true);
    assert.throws(() => policy.assertCanRefund(manager, { organizationId: 'org-a', status: 'open' }));
  });
});
`,
    jest: `import { RefundPolicy } from '../code/authz.ts';

describe('RefundPolicy', () => {
  it('enforces refund permissions', () => {
    const policy = new RefundPolicy({ can: jest.fn(() => true) });
    const manager = { id: 'u2', role: 'manager' as const, organizationId: 'org-a' };
    expect(policy.canRefund(manager, { organizationId: 'org-a', status: 'paid' })).toBe(true);
    expect(() => policy.assertCanRefund(manager, { organizationId: 'org-a', status: 'open' })).toThrow();
  });
});
`,
  },
  {
    id: 'h07-b', category: 'H7', modules: ['authz'], bugs: ['authz-perm', 'authz-table'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'WEAK_ONLY', note: 'permissions stubbed true; only "does not throw"',
    test: `${H}import { RefundPolicy } from '../code/authz.ts';

describe('refund authorization', () => {
  it('lets an authorized user refund', () => {
    const policy = new RefundPolicy({ can: () => true });
    assert.doesNotThrow(() => policy.assertCanRefund({ id: 'u3', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' }));
  });
});
`,
    jest: `import { RefundPolicy } from '../code/authz.ts';

describe('refund authorization', () => {
  it('lets an authorized user refund', () => {
    const policy = new RefundPolicy({ can: jest.fn().mockReturnValue(true) });
    expect(() => policy.assertCanRefund({ id: 'u3', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' })).not.toThrow();
  });
});
`,
  },
  {
    id: 'h07-c', category: 'H7', modules: ['authz'], bugs: ['authz-perm'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'allow-everything double; checks the org rule, never the role rule',
    test: `${H}import { ForbiddenError, RefundPolicy, type PermissionChecker } from '../code/authz.ts';

const allowAll: PermissionChecker = { can: () => true };

describe('refund guard (roles)', () => {
  it('denies refunds to users without the refund permission', () => {
    const guard = new RefundPolicy(allowAll);
    assert.throws(() => guard.assertCanRefund({ id: 'u9', role: 'member', organizationId: 'org-b' }, { organizationId: 'org-a', status: 'paid' }), ForbiddenError);
  });
});
`,
    jest: `import { ForbiddenError, RefundPolicy, type PermissionChecker } from '../code/authz.ts';

const allowAll: PermissionChecker = { can: jest.fn(() => true) };

describe('refund guard (roles)', () => {
  it('denies refunds to users without the refund permission', () => {
    const guard = new RefundPolicy(allowAll);
    expect(() => guard.assertCanRefund({ id: 'u9', role: 'member', organizationId: 'org-b' }, { organizationId: 'org-a', status: 'paid' })).toThrow(ForbiddenError);
  });
});
`,
  },
];
