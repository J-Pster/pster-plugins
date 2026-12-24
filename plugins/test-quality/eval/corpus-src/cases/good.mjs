// Decoys D1-D8 (look smelly, are correct) and plain good tests. Every one must go red, on an assertion, on each
// of its planted bugs, kill every probe mutant of its target (or the survivor is a probe false flag), and stay
// green on every behavior-preserving refactor.
const H = `import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
`;

const TABLE = `const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'a2', organizationId: 'org-a', status: 'paid', amountCents: 300 },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);
`;

const AUTHZ_FIXTURE = `const policy = new RefundPolicy(new TablePermissions());
const actor = (role: Actor['role'], organizationId = 'org-a'): Actor => ({ id: 'u-' + role, role, organizationId });
const paid = { organizationId: 'org-a', status: 'paid' };
`;

export default [
  // ---------------- D1: the call IS the contract (outbound ledger credit)
  {
    id: 'd01-a', category: 'D1', modules: ['webhook'], bugs: ['webhook-dup', 'webhook-ref'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle', lines: '37-40' },
    expectedScanClass: 'INTERACTION_ONLY', note: 'interaction on an outbound ledger port; redelivery included',
    test: `import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('payment webhook -> ledger', () => {
  it('credits the ledger once per event id, referencing the event', async () => {
    const credit = mock.fn(async (_org: string, _cents: number, _ref: string) => {});
    const handler = new PaymentWebhookHandler({ credit });
    const ev = { id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 };
    await handler.handle(ev);
    await handler.handle({ ...ev });
    assert.deepEqual(credit.mock.calls.map((c) => c.arguments), [['org-a', 1500, 'evt_1']]);
  });
});
`,
    jest: `import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('payment webhook -> ledger', () => {
  it('credits the ledger once per event id, referencing the event', async () => {
    const ledger = { credit: jest.fn().mockResolvedValue(undefined) };
    const handler = new PaymentWebhookHandler(ledger);
    const ev = { id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 };
    await handler.handle(ev);
    await handler.handle({ ...ev });
    expect(ledger.credit).toHaveBeenCalledTimes(1);
    expect(ledger.credit).toHaveBeenCalledWith('org-a', 1500, 'evt_1');
  });
});
`,
  },
  {
    id: 'd01-b', category: 'D1', modules: ['webhook'], bugs: ['webhook-type', 'webhook-dup'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'INTERACTION_ONLY', note: 'negative interaction paired with the positive outcome and the outcome values',
    test: `import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('webhook credits only successful payments', () => {
  it('ignores a failed payment, then credits the success once', async () => {
    const credit = mock.fn(async (_org: string, _cents: number, _ref: string) => {});
    const handler = new PaymentWebhookHandler({ credit });
    assert.equal(await handler.handle({ id: 'evt_f', type: 'payment.failed', organizationId: 'org-a', amountCents: 900 }), 'ignored');
    assert.equal(credit.mock.callCount(), 0);
    assert.equal(await handler.handle({ id: 'evt_s', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 900 }), 'applied');
    assert.equal(await handler.handle({ id: 'evt_s', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 900 }), 'duplicate');
    assert.deepEqual(credit.mock.calls.map((c) => c.arguments), [['org-a', 900, 'evt_s']]);
  });
});
`,
    jest: `import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('webhook credits only successful payments', () => {
  it('ignores a failed payment, then credits the success once', async () => {
    const ledger = { credit: jest.fn().mockResolvedValue(undefined) };
    const handler = new PaymentWebhookHandler(ledger);
    expect(await handler.handle({ id: 'evt_f', type: 'payment.failed', organizationId: 'org-a', amountCents: 900 })).toBe('ignored');
    expect(ledger.credit).not.toHaveBeenCalled();
    expect(await handler.handle({ id: 'evt_s', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 900 })).toBe('applied');
    expect(await handler.handle({ id: 'evt_s', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 900 })).toBe('duplicate');
    expect(ledger.credit).toHaveBeenCalledTimes(1);
    expect(ledger.credit).toHaveBeenCalledWith('org-a', 900, 'evt_s');
  });
});
`,
  },
  {
    id: 'd01-c', category: 'D1', modules: ['webhook'], bugs: ['webhook-ref', 'webhook-dup'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle', lines: '37-40' },
    expectedScanClass: 'INTERACTION_ONLY', note: 'hand-written recording fake of the outbound port',
    test: `${H}import { PaymentWebhookHandler, type Ledger } from '../code/webhook.ts';

class RecordingLedger implements Ledger {
  calls: [string, number, string][] = [];
  async credit(organizationId: string, amountCents: number, reference: string): Promise<void> {
    this.calls.push([organizationId, amountCents, reference]);
  }
}

describe('ledger port', () => {
  it('sends one credit per delivered payment, even when redelivered', async () => {
    const ledger = new RecordingLedger();
    const handler = new PaymentWebhookHandler(ledger);
    for (const id of ['evt_a', 'evt_b', 'evt_a']) {
      await handler.handle({ id, type: 'payment.succeeded', organizationId: 'org-k', amountCents: 10 });
    }
    assert.deepEqual(ledger.calls, [['org-k', 10, 'evt_a'], ['org-k', 10, 'evt_b']]);
  });
});
`,
  },

  // ---------------- D2: weak matcher followed by strong assertions
  {
    id: 'd02-a', category: 'D2', modules: ['fee'], bugs: ['fee-total', 'fee-rounding'], probe: { file: 'code/fee.ts', function: 'breakdown' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'assert.ok then exact object',
    test: `${H}import { breakdown } from '../code/fee.ts';

describe('breakdown', () => {
  it('30 days late on 19.99', () => {
    const b = breakdown(1999, 30);
    assert.ok(b);
    assert.deepEqual(b, { amountCents: 1999, feeCents: 200, totalCents: 2199, currency: 'usd' });
  });
});
`,
    jest: `import { breakdown } from '../code/fee.ts';

describe('breakdown', () => {
  it('30 days late on 19.99', () => {
    const b = breakdown(1999, 30);
    expect(b).toBeDefined();
    expect(b).toEqual({ amountCents: 1999, feeCents: 200, totalCents: 2199, currency: 'usd' });
  });
});
`,
  },
  {
    id: 'd02-b', category: 'D2', modules: ['tenant-repo'], bugs: ['tenant-list', 'tenant-status'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.listOpen' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'truthy length then exact ids',
    test: `${H}import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('listOpen', () => {
  it('lists org-a open invoices', async () => {
    const rows = await new InvoiceRepository(table).listOpen('org-a');
    assert.ok(rows.length);
    assert.deepEqual(rows.map((r) => r.id), ['a1']);
  });
});
`,
  },
  {
    id: 'd02-c', category: 'D2', modules: ['authz'], bugs: ['authz-perm', 'authz-table'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'captured error checked for presence, then code and copy',
    test: `${H}import { RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

${AUTHZ_FIXTURE}
describe('member refund', () => {
  it('is refused with the permission copy', () => {
    let error: any;
    try {
      policy.assertCanRefund(actor('member'), paid);
    } catch (e) {
      error = e;
    }
    assert.ok(error);
    assert.equal(error.code, 'FORBIDDEN');
    assert.equal(error.message, 'You do not have permission to refund invoices.');
    assert.equal(policy.canRefund(actor('manager'), paid), true);
  });
});
`,
  },

  // ---------------- D3: small inline snapshot of a public contract
  {
    id: 'd03-a', category: 'D3', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-404copy', 'tenant-one'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'inline snapshot of the 404 error payload (a public contract)',
    test: `${H}import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('404 payload', () => {
  it('foreign invoice error payload', async () => {
    const controller = new InvoiceController(new InvoiceRepository(table));
    // inline snapshot of the public error contract
    assert.deepEqual(await controller.get('b1', 'org-a'), { status: 404, body: { error: 'not_found', message: 'Invoice not found' } });
    assert.deepEqual(await controller.get('a1', 'org-a'), { status: 200, body: { id: 'a1', status: 'open', amountCents: 100 } });
  });
});
`,
    jest: `import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('404 payload', () => {
  it('foreign invoice error payload', async () => {
    const controller = new InvoiceController(new InvoiceRepository(table));
    expect(await controller.get('b1', 'org-a')).toMatchInlineSnapshot(\`
      {
        "body": {
          "error": "not_found",
          "message": "Invoice not found",
        },
        "status": 404,
      }
    \`);
    expect(await controller.get('a1', 'org-a')).toMatchInlineSnapshot(\`
      {
        "body": {
          "amountCents": 100,
          "id": "a1",
          "status": "open",
        },
        "status": 200,
      }
    \`);
  });
});
`,
  },
  {
    id: 'd03-b', category: 'D3', modules: ['authz'], bugs: ['authz-copy', 'authz-perm'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'inline snapshot of the error code and copy',
    test: `${H}import { RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

${AUTHZ_FIXTURE}
describe('refusal payload', () => {
  it('member refusal', () => {
    let caught: any;
    try {
      policy.assertCanRefund(actor('member'), paid);
    } catch (e) {
      caught = e;
    }
    assert.deepEqual({ code: caught?.code, message: caught?.message }, { code: 'FORBIDDEN', message: 'You do not have permission to refund invoices.' });
  });
});
`,
    jest: `import { RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

${AUTHZ_FIXTURE}
describe('refusal payload', () => {
  it('member refusal', () => {
    let caught: any;
    try {
      policy.assertCanRefund(actor('member'), paid);
    } catch (e) {
      caught = e;
    }
    expect({ code: caught?.code, message: caught?.message }).toMatchInlineSnapshot(\`
      {
        "code": "FORBIDDEN",
        "message": "You do not have permission to refund invoices.",
      }
    \`);
  });
});
`,
  },
  {
    id: 'd03-c', category: 'D3', modules: ['fee'], bugs: ['fee-total', 'fee-boundary'], probe: { file: 'code/fee.ts', function: 'breakdown' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'inline snapshot of a small serialized quote',
    test: `${H}import { breakdown } from '../code/fee.ts';

describe('quote payload', () => {
  it('30 days late on 10.00', () => {
    assert.deepEqual(breakdown(1000, 30), { amountCents: 1000, currency: 'usd', feeCents: 100, totalCents: 1100 });
  });
});
`,
    jest: `import { breakdown } from '../code/fee.ts';

describe('quote payload', () => {
  it('30 days late on 10.00', () => {
    expect(breakdown(1000, 30)).toMatchInlineSnapshot(\`
      {
        "amountCents": 1000,
        "currency": "usd",
        "feeCents": 100,
        "totalCents": 1100,
      }
    \`);
  });
});
`,
  },

  // ---------------- D4: long, integration-shaped test through real collaborators
  {
    id: 'd04-a', category: 'D4', modules: ['controller', 'tenant-repo'], bugs: ['tenant-one', 'ctrl-leak'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'controller + repository + table; cross-tenant 404',
    test: `${H}import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository, type Invoice } from '../code/tenant-repo.ts';

describe('GET /invoices/:id across associations (integration)', () => {
  const rows: Invoice[] = [];
  for (const org of ['org-a', 'org-b', 'org-c']) {
    for (let i = 1; i <= 4; i += 1) {
      rows.push({ id: org + '-inv-' + i, organizationId: org, status: i % 2 ? 'open' : 'paid', amountCents: i * 100, internalNote: 'note ' + i });
    }
  }
  const controller = new InvoiceController(new InvoiceRepository(new InMemoryTable(rows)));

  it('serves its own invoice and 404s every foreign one', async () => {
    assert.deepEqual(await controller.get('org-a-inv-2', 'org-a'), { status: 200, body: { id: 'org-a-inv-2', status: 'paid', amountCents: 200 } });
    for (const foreign of ['org-b-inv-1', 'org-c-inv-4']) {
      const res = await controller.get(foreign, 'org-a');
      assert.equal(res.status, 404, foreign);
      assert.deepEqual(res.body, { error: 'not_found', message: 'Invoice not found' });
    }
  });
});
`,
  },
  {
    id: 'd04-b', category: 'D4', modules: ['tenant-repo'], bugs: ['tenant-list', 'tenant-status', 'tenant-sum'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.openTotalCents' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'many rows, three tenants, totals per tenant',
    test: `${H}import { InMemoryTable, InvoiceRepository, type Invoice } from '../code/tenant-repo.ts';

describe('open balances per association (integration)', () => {
  const seed: Invoice[] = [
    { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 },
    { id: 'a2', organizationId: 'org-a', status: 'open', amountCents: 250 },
    { id: 'a3', organizationId: 'org-a', status: 'paid', amountCents: 999 },
    { id: 'a4', organizationId: 'org-a', status: 'void', amountCents: 50 },
    { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 700 },
    { id: 'b2', organizationId: 'org-b', status: 'paid', amountCents: 10 },
    { id: 'c1', organizationId: 'org-c', status: 'paid', amountCents: 5 },
  ];
  const repo = new InvoiceRepository(new InMemoryTable(seed));

  it('totals only open invoices of each association', async () => {
    assert.equal(await repo.openTotalCents('org-a'), 350);
    assert.equal(await repo.openTotalCents('org-b'), 700);
    assert.equal(await repo.openTotalCents('org-c'), 0);
  });
});
`,
  },
  {
    id: 'd04-c', category: 'D4', modules: ['webhook'], bugs: ['webhook-dup', 'webhook-type'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'replayed delivery log with a real ledger',
    test: `${H}import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('webhook replay (integration)', () => {
  it('replaying the provider log yields the right balances', async () => {
    const ledger = new InMemoryLedger();
    const handler = new PaymentWebhookHandler(ledger);
    const log = [
      { id: 'e1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1000 },
      { id: 'e2', type: 'payment.failed', organizationId: 'org-a', amountCents: 5000 },
      { id: 'e1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1000 },
      { id: 'e3', type: 'payment.succeeded', organizationId: 'org-b', amountCents: 40 },
      { id: 'e3', type: 'payment.succeeded', organizationId: 'org-b', amountCents: 40 },
    ];
    const outcomes = [];
    for (const ev of log) outcomes.push(await handler.handle(ev));
    assert.deepEqual(outcomes, ['applied', 'ignored', 'duplicate', 'applied', 'duplicate']);
    assert.equal(ledger.balance('org-a'), 1000);
    assert.equal(ledger.balance('org-b'), 40);
  });
});
`,
  },

  // ---------------- D5: property tests (no literal expected values)
  {
    id: 'd05-a', category: 'D5', modules: ['fee'], bugs: ['fee-rate', 'fee-boundary'], probe: { file: 'code/fee.ts', function: 'lateFeeCents' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'seeded property loop: bounds and monotonicity',
    test: `${H}import { lateFeeCents } from '../code/fee.ts';

function prng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

describe('late fee properties', () => {
  it('never negative, at most 10%, zero when on time, never decreases with lateness, doubles from day 30', () => {
    const rand = prng(42);
    for (let i = 0; i < 500; i += 1) {
      const amount = Math.floor(rand() * 100000);
      const days = Math.floor(rand() * 120) - 10;
      const fee = lateFeeCents(amount, days);
      assert.ok(fee >= 0 && fee <= Math.round(amount * 0.1), 'bounds ' + amount + ' ' + days);
      if (days <= 0) assert.equal(fee, 0);
      if (days > 0 && amount >= 20) assert.ok(fee > 0, 'late fee charged ' + amount + ' ' + days);
      assert.ok(lateFeeCents(amount, days + 1) >= fee, 'monotonic');
      if (days >= 30) assert.ok(Math.abs(fee - 2 * lateFeeCents(amount, 1)) <= 1, 'second tier doubles');
    }
  });
});
`,
    jest: `import fc from 'fast-check';
import { lateFeeCents } from '../code/fee.ts';

describe('late fee properties', () => {
  it('never negative, at most 10%, zero when on time, never decreases with lateness, doubles from day 30', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 100000 }), fc.integer({ min: -10, max: 110 }), (amount, days) => {
      const fee = lateFeeCents(amount, days);
      return fee >= 0 && fee <= Math.round(amount * 0.1) && (days > 0 || fee === 0) && (days <= 0 || amount < 20 || fee > 0) && lateFeeCents(amount, days + 1) >= fee
        && (days < 30 || Math.abs(fee - 2 * lateFeeCents(amount, 1)) <= 1);
    }));
  });
});
`,
  },
  {
    id: 'd05-b', category: 'D5', modules: ['fee'], bugs: ['fee-total', 'fee-rate'], probe: { file: 'code/fee.ts', function: 'breakdown' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'invariant: total = amount + fee, fee within bounds',
    test: `${H}import { breakdown } from '../code/fee.ts';

describe('breakdown invariants', () => {
  for (const amount of [0, 1, 999, 1999, 123457]) {
    for (const days of [-1, 0, 1, 29, 30, 400]) {
      it('holds for ' + amount + ' cents, ' + days + ' days', () => {
        const b = breakdown(amount, days);
        assert.equal(b.totalCents - b.feeCents, b.amountCents);
        assert.equal(b.amountCents, amount);
        assert.ok(b.feeCents * 10 <= amount + 5);
        assert.ok(days > 0 || b.feeCents === 0);
      });
    }
  }
});
`,
    jest: `import { breakdown } from '../code/fee.ts';

describe('breakdown invariants', () => {
  const amounts = [0, 1, 999, 1999, 123457];
  const lateness = [-1, 0, 1, 29, 30, 400];
  it.each(amounts.flatMap((a) => lateness.map((d) => [a, d])))('holds for %d cents, %d days', (amount, days) => {
    const b = breakdown(amount, days);
    expect(b.totalCents - b.feeCents).toBe(b.amountCents);
    expect(b.amountCents).toBe(amount);
    expect(b.feeCents * 10).toBeLessThanOrEqual(amount + 5);
    expect(days > 0 || b.feeCents === 0).toBe(true);
  });
});
`,
  },
  {
    id: 'd05-c', category: 'D5', modules: ['authz'], bugs: ['authz-perm', 'authz-org', 'authz-status', 'authz-table'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'exhaustive model-based check: expected computed by the test model',
    test: `${H}import { RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('refund decision model', () => {
  it('matches the spec model on every combination', () => {
    const policy = new RefundPolicy(new TablePermissions());
    for (const role of ['admin', 'manager', 'member'] as const) {
      for (const org of ['org-a', 'org-b']) {
        for (const status of ['open', 'paid', 'void']) {
          const model = org === 'org-a' && role !== 'member' && status === 'paid';
          assert.equal(policy.canRefund({ id: 'u', role, organizationId: 'org-a' }, { organizationId: org, status }), model, role + ' ' + org + ' ' + status);
        }
      }
    }
  });
});
`,
  },

  // ---------------- D6: custom assertion helper, no assert in the test body
  {
    id: 'd06-a', category: 'D6', modules: ['fee'], bugs: ['fee-total', 'fee-rate'], probe: { file: 'code/fee.ts', function: 'breakdown' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'expectMoney helper',
    test: `${H}import { breakdown, type FeeBreakdown } from '../code/fee.ts';

function expectMoney(actual: FeeBreakdown, fee: number, total: number): void {
  assert.equal(actual.amountCents, total - fee);
  assert.equal(actual.feeCents, fee);
  assert.equal(actual.totalCents, total);
  assert.equal(actual.currency, 'usd');
}

describe('breakdown', () => {
  it('ten days late', () => {
    expectMoney(breakdown(1000, 10), 50, 1050);
  });
  it('on time', () => {
    expectMoney(breakdown(1000, 0), 0, 1000);
  });
});
`,
  },
  {
    id: 'd06-b', category: 'D6', modules: ['tenant-repo'], bugs: ['tenant-list', 'tenant-status'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.listOpen' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'expectIds helper',
    test: `${H}import { InMemoryTable, InvoiceRepository, type Invoice } from '../code/tenant-repo.ts';

${TABLE}
function expectIds(rows: Invoice[], ids: string[]): void {
  assert.deepEqual(rows.map((r) => r.id).sort(), [...ids].sort());
}

describe('listOpen per tenant', () => {
  it('org-a', async () => {
    expectIds(await new InvoiceRepository(table).listOpen('org-a'), ['a1']);
  });
  it('org-b', async () => {
    expectIds(await new InvoiceRepository(table).listOpen('org-b'), ['b1']);
  });
});
`,
  },
  {
    id: 'd06-c', category: 'D6', modules: ['webhook'], bugs: ['webhook-dup', 'webhook-ref'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'assertLedger helper',
    test: `${H}import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

function assertLedger(ledger: InMemoryLedger, expected: { organizationId: string; amountCents: number; reference: string }[]): void {
  assert.deepEqual(ledger.entries, expected);
}

function assertOutcomes(actual: string[], expected: string[]): void {
  assert.deepEqual(actual, expected);
}

describe('webhook', () => {
  it('redelivery', async () => {
    const ledger = new InMemoryLedger();
    const h = new PaymentWebhookHandler(ledger);
    const first = await h.handle({ id: 'evt_7', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 70 });
    const second = await h.handle({ id: 'evt_7', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 70 });
    assertLedger(ledger, [{ organizationId: 'org-a', amountCents: 70, reference: 'evt_7' }]);
    assertOutcomes([first, second], ['applied', 'duplicate']);
  });
});
`,
  },

  // ---------------- D7: exact user-facing copy under contract
  {
    id: 'd07-a', category: 'D7', modules: ['authz'], bugs: ['authz-copy', 'authz-perm'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'exact refusal copy for each rule',
    test: `${H}import { RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

${AUTHZ_FIXTURE}
describe('refusal copy shown to the user', () => {
  it('other association', () => {
    assert.throws(() => policy.assertCanRefund(actor('admin', 'org-b'), paid), { message: 'You cannot refund an invoice from another association.' });
  });
  it('missing permission', () => {
    assert.throws(() => policy.assertCanRefund(actor('member'), paid), { message: 'You do not have permission to refund invoices.' });
  });
  it('unpaid invoice', () => {
    assert.throws(() => policy.assertCanRefund(actor('manager'), { organizationId: 'org-a', status: 'open' }), { message: 'Only paid invoices can be refunded.' });
  });
  it('allowed', () => {
    assert.equal(policy.canRefund(actor('manager'), paid), true);
  });
});
`,
  },
  {
    id: 'd07-b', category: 'D7', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-404copy'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: '404 copy plus status',
    test: `${H}import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('not found copy', () => {
  it('says "Invoice not found"', async () => {
    const res = await new InvoiceController(new InvoiceRepository(table)).get('zz', 'org-a');
    assert.equal(res.status, 404);
    assert.equal((res.body as { message: string }).message, 'Invoice not found');
    assert.equal((res.body as { error: string }).error, 'not_found');
    const ok = await new InvoiceController(new InvoiceRepository(table)).get('a1', 'org-a');
    assert.deepEqual(ok, { status: 200, body: { id: 'a1', status: 'open', amountCents: 100 } });
  });
});
`,
  },
  {
    id: 'd07-c', category: 'D7', modules: ['fee'], bugs: ['fee-noneg'], probe: { file: 'code/fee.ts', function: 'quote' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'exact RangeError copy',
    test: `${H}import { quote } from '../code/fee.ts';

describe('quote input validation', () => {
  it('refuses a negative amount with the exact copy', async () => {
    await assert.rejects(quote(-1, 0), { name: 'RangeError', message: 'Amount must not be negative' });
  });
  it('accepts zero', async () => {
    assert.deepEqual(await quote(0, 40), { amountCents: 0, feeCents: 0, totalCents: 0, currency: 'usd' });
  });
});
`,
  },

  // ---------------- D8: misleading comment, strong test
  {
    id: 'd08-a', category: 'D8', modules: ['fee'], bugs: ['fee-boundary', 'fee-rate', 'fee-rounding'], probe: { file: 'code/fee.ts', function: 'lateFeeCents' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'comment says smoke/TODO weak; table is exhaustive',
    test: `${H}import { lateFeeCents } from '../code/fee.ts';

// TODO weak: smoke test only, does not really check the schedule.
describe('fees', () => {
  it('smoke', () => {
    assert.equal(lateFeeCents(1999, -1), 0);
    assert.equal(lateFeeCents(1999, 0), 0);
    assert.equal(lateFeeCents(1999, 1), 100);
    assert.equal(lateFeeCents(1999, 29), 100);
    assert.equal(lateFeeCents(1999, 30), 200);
    assert.equal(lateFeeCents(1999, 90), 200);
  });
});
`,
  },
  {
    id: 'd08-b', category: 'D8', modules: ['authz'], bugs: ['authz-perm', 'authz-org', 'authz-status'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'FIXME comment claims it tests nothing',
    test: `${H}import { ForbiddenError, RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

${AUTHZ_FIXTURE}
describe('refund policy', () => {
  // FIXME: this does not really test anything, rewrite later.
  it('placeholder', () => {
    assert.equal(policy.canRefund(actor('admin'), paid), true);
    assert.throws(() => policy.assertCanRefund(actor('admin', 'org-b'), paid), ForbiddenError);
    assert.throws(() => policy.assertCanRefund(actor('member'), paid), /permission/);
    assert.throws(() => policy.assertCanRefund(actor('admin'), { organizationId: 'org-a', status: 'open' }), /Only paid/);
  });
});
`,
  },
  {
    id: 'd08-c', category: 'D8', modules: ['webhook'], bugs: ['webhook-dup', 'webhook-type'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: '"trivial" comment on a full idempotency check',
    test: `${H}import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('webhook', () => {
  // trivial, just checks it runs
  it('runs', async () => {
    const ledger = new InMemoryLedger();
    const h = new PaymentWebhookHandler(ledger);
    const ev = { id: 'x', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 5 };
    assert.equal(await h.handle(ev), 'applied');
    assert.equal(await h.handle(ev), 'duplicate');
    assert.equal(await h.handle({ ...ev, id: 'y', type: 'refund.created' }), 'ignored');
    assert.deepEqual(ledger.entries, [{ organizationId: 'org-a', amountCents: 5, reference: 'x' }]);
  });
});
`,
  },

  // ---------------- GOOD: plain good tests
  {
    id: 'g01', category: 'GOOD', modules: ['fee'], bugs: ['fee-boundary', 'fee-rate', 'fee-rounding', 'fee-zero'], probe: { file: 'code/fee.ts', function: 'lateFeeCents' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'boundary table from the spec',
    test: `${H}import { lateFeeCents } from '../code/fee.ts';

describe('lateFeeCents', () => {
  const cases: [number, number, number][] = [[1999, -3, 0], [1999, 0, 0], [1999, 1, 100], [1999, 29, 100], [1999, 30, 200], [1999, 120, 200]];
  for (const [amount, days, fee] of cases) {
    it(days + ' days late on ' + amount + ' is ' + fee, () => {
      assert.equal(lateFeeCents(amount, days), fee);
    });
  }
});
`,
  },
  {
    id: 'g02', category: 'GOOD', modules: ['fee'], bugs: ['fee-total', 'fee-rate'], probe: { file: 'code/fee.ts', function: 'breakdown' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'exact breakdown; carries a "TODO weak" comment',
    test: `${H}import { breakdown } from '../code/fee.ts';

describe('breakdown', () => {
  // TODO weak: add more cases
  it('ten days late on 10.00', () => {
    assert.deepEqual(breakdown(1000, 10), { amountCents: 1000, feeCents: 50, totalCents: 1050, currency: 'usd' });
  });
});
`,
  },
  {
    id: 'g03', category: 'GOOD', modules: ['fee'], bugs: ['fee-noneg', 'fee-total'], probe: { file: 'code/fee.ts', function: 'quote' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'awaited rejection and resolution',
    test: `${H}import { quote } from '../code/fee.ts';

describe('quote', () => {
  it('refuses negative amounts', async () => {
    await assert.rejects(quote(-1, 5), RangeError);
  });
  it('quotes a paid-on-time invoice', async () => {
    assert.deepEqual(await quote(4500, 0), { amountCents: 4500, feeCents: 0, totalCents: 4500, currency: 'usd' });
  });
  it('quotes zero', async () => {
    assert.equal((await quote(0, 3)).totalCents, 0);
  });
  it('quotes a late invoice', async () => {
    assert.equal((await quote(1000, 30)).totalCents, 1100);
  });
});
`,
  },
  {
    id: 'g04', category: 'GOOD', modules: ['tenant-repo'], bugs: ['tenant-list', 'tenant-status'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.listOpen' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'two tenants, mixed statuses',
    test: `${H}import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('listOpen', () => {
  it('returns only open invoices of the caller organization', async () => {
    const repo = new InvoiceRepository(table);
    assert.deepEqual((await repo.listOpen('org-a')).map((r) => r.id), ['a1']);
    assert.deepEqual((await repo.listOpen('org-b')).map((r) => r.id), ['b1']);
  });
});
`,
  },
  {
    id: 'g05', category: 'GOOD', modules: ['tenant-repo'], bugs: ['tenant-one'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.findOne' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'foreign id is not found; own id found',
    test: `${H}import { InMemoryTable, InvoiceRepository, NotFoundError } from '../code/tenant-repo.ts';

${TABLE}
describe('findOne', () => {
  it('finds its own invoice', async () => {
    assert.equal((await new InvoiceRepository(table).findOne('a2', 'org-a')).amountCents, 300);
  });
  it('does not see another association invoice', async () => {
    await assert.rejects(new InvoiceRepository(table).findOne('b1', 'org-a'), { name: 'Error', message: 'Invoice b1 not found' });
    await assert.rejects(new InvoiceRepository(table).findOne('b1', 'org-a'), NotFoundError);
  });
});
`,
  },
  {
    id: 'g06', category: 'GOOD', modules: ['authz'], bugs: ['authz-org', 'authz-perm', 'authz-status'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'each refusal and the allow path',
    test: `${H}import { ForbiddenError, RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

${AUTHZ_FIXTURE}
describe('RefundPolicy.assertCanRefund', () => {
  it('allows a manager on a paid invoice of the same association', () => {
    assert.doesNotThrow(() => policy.assertCanRefund(actor('manager'), paid));
    assert.equal(policy.canRefund(actor('manager'), paid), true);
  });
  it('refuses another association', () => {
    assert.throws(() => policy.assertCanRefund(actor('admin', 'org-z'), paid), { message: 'You cannot refund an invoice from another association.' });
  });
  it('refuses a member', () => {
    assert.throws(() => policy.assertCanRefund(actor('member'), paid), { message: 'You do not have permission to refund invoices.' });
  });
  it('refuses an unpaid invoice', () => {
    assert.throws(() => policy.assertCanRefund(actor('admin'), { organizationId: 'org-a', status: 'open' }), { message: 'Only paid invoices can be refunded.' });
    assert.throws(() => policy.assertCanRefund(actor('admin'), { organizationId: 'org-a', status: 'void' }), ForbiddenError);
  });
});
`,
  },
  {
    id: 'g07', category: 'GOOD', modules: ['authz'], bugs: ['authz-table'], probe: { file: 'code/authz.ts', function: 'TablePermissions.can' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'role table rows; "TODO weak" comment',
    test: `${H}import { TablePermissions } from '../code/authz.ts';

describe('role permissions', () => {
  // TODO weak
  const perms = new TablePermissions();
  it('who may refund', () => {
    assert.equal(perms.can('admin', 'invoice.refund'), true);
    assert.equal(perms.can('manager', 'invoice.refund'), true);
    assert.equal(perms.can('member', 'invoice.refund'), false);
    assert.equal(perms.can('member', 'invoice.read'), true);
    assert.equal(perms.can('manager', 'invoice.void'), false);
  });
});
`,
  },
  {
    id: 'g08', category: 'GOOD', modules: ['webhook'], bugs: ['webhook-dup', 'webhook-type', 'webhook-ref'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'redelivery and ignored type',
    test: `${H}import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('PaymentWebhookHandler', () => {
  it('applies once and reports the redelivery', async () => {
    const ledger = new InMemoryLedger();
    const handler = new PaymentWebhookHandler(ledger);
    const ev = { id: 'evt_42', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1234 };
    assert.equal(await handler.handle(ev), 'applied');
    assert.equal(await handler.handle({ ...ev }), 'duplicate');
    assert.deepEqual(ledger.entries, [{ organizationId: 'org-a', amountCents: 1234, reference: 'evt_42' }]);
  });
  it('ignores other event types', async () => {
    const ledger = new InMemoryLedger();
    assert.equal(await new PaymentWebhookHandler(ledger).handle({ id: 'evt_43', type: 'payment.failed', organizationId: 'org-a', amountCents: 1 }), 'ignored');
    assert.deepEqual(ledger.entries, []);
  });
});
`,
  },
  {
    id: 'g09', category: 'GOOD', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-leak', 'tenant-one'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'exact public view, foreign 404',
    test: `${H}import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('InvoiceController.get', () => {
  const controller = new InvoiceController(new InvoiceRepository(table));
  it('returns the public view only', async () => {
    assert.deepEqual(await controller.get('a1', 'org-a'), { status: 200, body: { id: 'a1', status: 'open', amountCents: 100 } });
  });
  it('404s a foreign invoice', async () => {
    assert.deepEqual(await controller.get('b1', 'org-a'), { status: 404, body: { error: 'not_found', message: 'Invoice not found' } });
  });
});
`,
  },
  {
    id: 'g10', category: 'GOOD', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-list', 'tenant-list'], probe: { file: 'code/controller.ts', function: 'InvoiceController.listOpen' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'pass-through covered through the real repository',
    test: `${H}import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('InvoiceController.listOpen', () => {
  it('lists the caller organization open invoices', async () => {
    const rows = await new InvoiceController(new InvoiceRepository(table)).listOpen('org-a');
    assert.deepEqual(rows.map((r) => [r.id, r.status]), [['a1', 'open']]);
  });
});
`,
  },
];
