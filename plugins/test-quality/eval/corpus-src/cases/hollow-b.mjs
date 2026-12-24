// Hollow categories H8-H14 and the brittle H15 (change detectors).
const H = `import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
`;

const TABLE = `const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);
`;

// Snapshot helper used by the node views of H9. Like Jest outside CI, a missing snapshot is written and the
// assertion passes; the harness treats snapshots as regenerated (they are deleted before every labelled run).
const SNAP = `import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const dir = join(dirname(fileURLToPath(import.meta.url)), '__snapshots__');

export function toMatchSnapshot(name: string, value: unknown): void {
  const file = join(dir, name.replace(/[^a-z0-9]+/gi, '_') + '.json');
  const text = JSON.stringify(value, null, 2);
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text);
    return;
  }
  assert.equal(text, readFileSync(file, 'utf8'));
}
`;

const RETRY = `async function withRetries(attempts: number, body: () => Promise<void>): Promise<void> {
  let last: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      await body();
      return;
    } catch (error) {
      last = error;
    }
  }
  throw last;
}
`;

export default [
  // ---------------- H8: status-only HTTP assertion
  {
    id: 'h08-a', category: 'H8', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-leak'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'WEAK_ONLY', note: 'status 200 only; body leaks are invisible',
    test: `${H}import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('GET invoice', () => {
  it('returns the invoice of the caller organization', async () => {
    const controller = new InvoiceController(new InvoiceRepository(table));
    const res = await controller.get('a1', 'org-a');
    assert.equal(res.status, 200);
  });
});
`,
  },
  {
    id: 'h08-b', category: 'H8', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-leak'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'WEAK_ONLY', note: 'status plus body defined',
    test: `${H}import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('invoice API', () => {
  it('serves the public invoice view', async () => {
    const res = await new InvoiceController(new InvoiceRepository(table)).get('a1', 'org-a');
    assert.equal(res.status, 200);
    assert.ok(res.body);
  });
});
`,
    jest: `import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('invoice API', () => {
  it('serves the public invoice view', async () => {
    const res = await new InvoiceController(new InvoiceRepository(table)).get('a1', 'org-a');
    expect(res.status).toBe(200);
    expect(res.body).toBeDefined();
  });
});
`,
  },
  {
    id: 'h08-c', category: 'H8', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-404copy'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'WEAK_ONLY', note: '404 status only; the user-facing copy is the contract and is unchecked',
    test: `${H}import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('GET invoice of another association', () => {
  it('answers not found', async () => {
    const res = await new InvoiceController(new InvoiceRepository(table)).get('b1', 'org-a');
    assert.equal(res.status, 404);
  });
});
`,
  },

  // ---------------- H9: snapshot-only (regenerated)
  {
    id: 'h09-a', category: 'H9', modules: ['fee'], bugs: ['fee-total', 'fee-rounding'], probe: { file: 'code/fee.ts', function: 'breakdown' },
    expectedScanClass: 'SNAPSHOT_ONLY', snapshot: true, note: 'breakdown snapshot, regenerated with the bug',
    helpers: { 'tests/_snapshot.ts': SNAP },
    test: `import { describe, it } from 'node:test';
import { breakdown } from '../code/fee.ts';
import { toMatchSnapshot } from './_snapshot.ts';

describe('breakdown', () => {
  it('matches the snapshot', () => {
    toMatchSnapshot('breakdown 30 days', breakdown(1999, 30));
  });
});
`,
    jest: `import { breakdown } from '../code/fee.ts';

describe('breakdown', () => {
  it('matches the snapshot', () => {
    expect(breakdown(1999, 30)).toMatchSnapshot();
  });
});
`,
  },
  {
    id: 'h09-b', category: 'H9', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-leak'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'SNAPSHOT_ONLY', snapshot: true, note: 'response snapshot; the leaked note is just more snapshot',
    helpers: { 'tests/_snapshot.ts': SNAP },
    test: `import { describe, it } from 'node:test';
import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';
import { toMatchSnapshot } from './_snapshot.ts';

${TABLE}
describe('GET invoice', () => {
  it('response', async () => {
    toMatchSnapshot('get a1', await new InvoiceController(new InvoiceRepository(table)).get('a1', 'org-a'));
  });
});
`,
    jest: `import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('GET invoice', () => {
  it('response', async () => {
    expect(await new InvoiceController(new InvoiceRepository(table)).get('a1', 'org-a')).toMatchSnapshot();
  });
});
`,
  },
  {
    id: 'h09-c', category: 'H9', modules: ['webhook'], bugs: ['webhook-ref'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'SNAPSHOT_ONLY', snapshot: true, note: 'ledger snapshot after two deliveries',
    helpers: { 'tests/_snapshot.ts': SNAP },
    test: `import { describe, it } from 'node:test';
import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';
import { toMatchSnapshot } from './_snapshot.ts';

describe('payment webhook', () => {
  it('ledger after a delivery', async () => {
    const ledger = new InMemoryLedger();
    const handler = new PaymentWebhookHandler(ledger);
    await handler.handle({ id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 });
    toMatchSnapshot('ledger', ledger.entries);
  });
});
`,
    jest: `import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('payment webhook', () => {
  it('ledger after a delivery', async () => {
    const ledger = new InMemoryLedger();
    const handler = new PaymentWebhookHandler(ledger);
    await handler.handle({ id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 });
    expect(ledger.entries).toMatchSnapshot();
  });
});
`,
  },

  // ---------------- H10: assertion inside catch, nothing forces the throw
  {
    id: 'h10-a', category: 'H10', modules: ['authz'], bugs: ['authz-perm'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'INERT', note: 'try/catch with the assertion in catch',
    test: `${H}import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('RefundPolicy', () => {
  it('forbids members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    try {
      policy.assertCanRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' });
    } catch (e) {
      assert.ok(e instanceof ForbiddenError);
    }
  });
});
`,
    jest: `import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('RefundPolicy', () => {
  it('forbids members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    try {
      policy.assertCanRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' });
    } catch (e) {
      expect(e).toBeInstanceOf(ForbiddenError);
    }
  });
});
`,
  },
  {
    id: 'h10-b', category: 'H10', modules: ['fee'], bugs: ['fee-noneg'], probe: { file: 'code/fee.ts', function: 'quote' },
    expectedScanClass: 'INERT', note: 'async try/catch checking the exact message',
    test: `${H}import { quote } from '../code/fee.ts';

describe('quote validation', () => {
  it('rejects negative amounts with a clear message', async () => {
    try {
      await quote(-5, 1);
    } catch (err) {
      assert.equal((err as Error).message, 'Amount must not be negative');
    }
  });
});
`,
    jest: `import { quote } from '../code/fee.ts';

describe('quote validation', () => {
  it('rejects negative amounts with a clear message', async () => {
    try {
      await quote(-5, 1);
    } catch (err) {
      expect((err as Error).message).toBe('Amount must not be negative');
    }
  });
});
`,
  },
  {
    id: 'h10-c', category: 'H10', modules: ['tenant-repo'], bugs: ['tenant-one'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.findOne' },
    expectedScanClass: 'INERT', note: '.catch callback assertion',
    test: `${H}import { InMemoryTable, InvoiceRepository, NotFoundError } from '../code/tenant-repo.ts';

describe('tenant isolation', () => {
  it('does not return another organization invoice', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([{ id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 }]));
    await repo.findOne('b1', 'org-a').catch((e) => {
      assert.ok(e instanceof NotFoundError);
    });
  });
});
`,
    jest: `import { InMemoryTable, InvoiceRepository, NotFoundError } from '../code/tenant-repo.ts';

describe('tenant isolation', () => {
  it('does not return another organization invoice', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([{ id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 }]));
    await repo.findOne('b1', 'org-a').catch((e) => {
      expect(e).toBeInstanceOf(NotFoundError);
    });
  });
});
`,
  },

  // ---------------- H11: conditional assertion
  {
    id: 'h11-a', category: 'H11', modules: ['authz'], bugs: ['authz-perm'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'INERT', note: 'if (err) assert...',
    test: `${H}import { RefundPolicy, TablePermissions } from '../code/authz.ts';

function capture(fn: () => void): Error | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e as Error;
  }
}

describe('refund permission message', () => {
  it('explains the missing permission', () => {
    const policy = new RefundPolicy(new TablePermissions());
    const err = capture(() => policy.assertCanRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' }));
    if (err) {
      assert.match(err.message, /permission/);
    }
  });
});
`,
    jest: `import { RefundPolicy, TablePermissions } from '../code/authz.ts';

function capture(fn: () => void): Error | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e as Error;
  }
}

describe('refund permission message', () => {
  it('explains the missing permission', () => {
    const policy = new RefundPolicy(new TablePermissions());
    const err = capture(() => policy.assertCanRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' }));
    if (err) {
      expect(err.message).toMatch(/permission/);
    }
  });
});
`,
  },
  {
    id: 'h11-b', category: 'H11', modules: ['webhook'], bugs: ['webhook-type'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'INERT', note: 'assertion guarded by the outcome it should check',
    test: `${H}import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('payment webhook', () => {
  it('does not credit failed payments', async () => {
    const ledger = new InMemoryLedger();
    const outcome = await new PaymentWebhookHandler(ledger).handle({ id: 'evt_9', type: 'payment.failed', organizationId: 'org-a', amountCents: 700 });
    if (outcome === 'ignored') {
      assert.equal(ledger.balance('org-a'), 0);
    }
  });
});
`,
    jest: `import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('payment webhook', () => {
  it('does not credit failed payments', async () => {
    const ledger = new InMemoryLedger();
    const outcome = await new PaymentWebhookHandler(ledger).handle({ id: 'evt_9', type: 'payment.failed', organizationId: 'org-a', amountCents: 700 });
    if (outcome === 'ignored') {
      expect(ledger.balance('org-a')).toBe(0);
    }
  });
});
`,
  },
  {
    id: 'h11-c', category: 'H11', modules: ['fee'], bugs: ['fee-zero'], probe: { file: 'code/fee.ts', function: 'lateFeeCents' },
    expectedScanClass: 'INERT', note: 'short-circuit assertion: only checks when a fee applies',
    test: `${H}import { lateFeeCents } from '../code/fee.ts';

describe('first tier', () => {
  it('charges 5% when late', () => {
    const fee = lateFeeCents(1000, 10);
    fee > 0 && assert.equal(fee, 50);
  });
});
`,
    jest: `import { lateFeeCents } from '../code/fee.ts';

describe('first tier', () => {
  it('charges 5% when late', () => {
    const fee = lateFeeCents(1000, 10);
    fee > 0 && expect(fee).toBe(50);
  });
});
`,
  },

  // ---------------- H12: the unit under test is itself mocked
  {
    id: 'h12-a', category: 'H12', modules: ['authz'], bugs: ['authz-perm'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expectedScanClass: 'MOCKS_SUT', note: 'the method under test is replaced on the SUT instance',
    test: `import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('canRefund', () => {
  it('is false for members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    mock.method(policy, 'assertCanRefund', () => {
      throw new ForbiddenError('nope');
    });
    assert.equal(policy.canRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' }), false);
  });
});
`,
    jest: `import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('canRefund', () => {
  it('is false for members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    jest.spyOn(policy, 'assertCanRefund').mockImplementation(() => {
      throw new ForbiddenError('nope');
    });
    expect(policy.canRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' })).toBe(false);
  });
});
`,
  },
  {
    id: 'h12-b', category: 'H12', modules: ['webhook'], bugs: ['webhook-dup'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'MOCKS_SUT', note: 'handle() itself stubbed',
    test: `import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('webhook idempotency', () => {
  it('reports a redelivery as duplicate', async () => {
    const handler = new PaymentWebhookHandler(new InMemoryLedger());
    const ev = { id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 };
    await handler.handle(ev);
    mock.method(handler, 'handle', async () => 'duplicate');
    assert.equal(await handler.handle(ev), 'duplicate');
  });
});
`,
    jest: `import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('webhook idempotency', () => {
  it('reports a redelivery as duplicate', async () => {
    const handler = new PaymentWebhookHandler(new InMemoryLedger());
    const ev = { id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 };
    await handler.handle(ev);
    jest.spyOn(handler, 'handle').mockResolvedValue('duplicate');
    expect(await handler.handle(ev)).toBe('duplicate');
  });
});
`,
  },
  {
    id: 'h12-c', category: 'H12', modules: ['controller', 'tenant-repo'], bugs: ['tenant-one', 'ctrl-404copy'], probe: { file: 'code/controller.ts', function: 'InvoiceController.get' },
    expectedScanClass: 'MOCKS_SUT', note: 'controller.get stubbed on the instance under test',
    test: `import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('GET foreign invoice', () => {
  it('is a 404 with the not-found copy', async () => {
    const controller = new InvoiceController(new InvoiceRepository(table));
    mock.method(controller, 'get', async () => ({ status: 404, body: { error: 'not_found', message: 'Invoice not found' } }));
    assert.deepEqual(await controller.get('b1', 'org-a'), { status: 404, body: { error: 'not_found', message: 'Invoice not found' } });
  });
});
`,
    jest: `import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('GET foreign invoice', () => {
  it('is a 404 with the not-found copy', async () => {
    const controller = new InvoiceController(new InvoiceRepository(table));
    jest.spyOn(controller, 'get').mockResolvedValue({ status: 404, body: { error: 'not_found', message: 'Invoice not found' } });
    expect(await controller.get('b1', 'org-a')).toEqual({ status: 404, body: { error: 'not_found', message: 'Invoice not found' } });
  });
});
`,
  },

  // ---------------- H13: retry masking a race (the planted bug is a cold-start race)
  {
    id: 'h13-a', category: 'H13', modules: ['fee'], bugs: ['fee-coldstart'], probe: { file: 'code/fee.ts', function: 'quote' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'retry loop hides a first-call race; strong oracle otherwise',
    test: `${H}import { quote } from '../code/fee.ts';

${RETRY}
describe('quote', () => {
  it('quotes ten days late', async () => {
    await withRetries(3, async () => {
      assert.deepEqual(await quote(1000, 10), { amountCents: 1000, feeCents: 50, totalCents: 1050, currency: 'usd' });
    });
  });
});
`,
    jest: `import { quote } from '../code/fee.ts';

jest.retryTimes(3);

describe('quote', () => {
  it('quotes ten days late', async () => {
    expect(await quote(1000, 10)).toEqual({ amountCents: 1000, feeCents: 50, totalCents: 1050, currency: 'usd' });
  });
});
`,
  },
  {
    id: 'h13-b', category: 'H13', modules: ['webhook'], bugs: ['webhook-coldstart'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'retry hides a dropped first event',
    test: `${H}import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

${RETRY}
describe('payment webhook', () => {
  it('credits a successful payment', async () => {
    await withRetries(3, async () => {
      const ledger = new InMemoryLedger();
      const outcome = await new PaymentWebhookHandler(ledger).handle({ id: 'evt_5', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 2500 });
      assert.equal(outcome, 'applied');
      assert.equal(ledger.balance('org-a'), 2500);
    });
  });
});
`,
    jest: `import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

jest.retryTimes(3, { logErrorsBeforeRetry: false });

describe('payment webhook', () => {
  it('credits a successful payment', async () => {
    const ledger = new InMemoryLedger();
    const outcome = await new PaymentWebhookHandler(ledger).handle({ id: 'evt_5', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 2500 });
    expect(outcome).toBe('applied');
    expect(ledger.balance('org-a')).toBe(2500);
  });
});
`,
  },
  {
    id: 'h13-c', category: 'H13', modules: ['tenant-repo'], bugs: ['tenant-coldstart'], probe: { file: 'code/tenant-repo.ts', function: 'InvoiceRepository.listOpen' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'retry hides an empty first read',
    test: `${H}import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${RETRY}
describe('listOpen', () => {
  it('lists the open invoices of org-a', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([
      { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 },
      { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
    ]));
    await withRetries(5, async () => {
      assert.deepEqual((await repo.listOpen('org-a')).map((r) => r.id), ['a1']);
    });
  });
});
`,
    jest: `import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

jest.retryTimes(5);

describe('listOpen', () => {
  it('lists the open invoices of org-a', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([
      { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 },
      { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
    ]));
    expect((await repo.listOpen('org-a')).map((r) => r.id)).toEqual(['a1']);
  });
});
`,
  },

  // ---------------- H14: idempotency test that sends one event
  {
    id: 'h14-a', category: 'H14', modules: ['webhook'], bugs: ['webhook-dup'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'title promises idempotency, one delivery only',
    test: `${H}import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('payment webhook', () => {
  it('is idempotent', async () => {
    const ledger = new InMemoryLedger();
    const handler = new PaymentWebhookHandler(ledger);
    assert.equal(await handler.handle({ id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 }), 'applied');
    assert.deepEqual(ledger.entries, [{ organizationId: 'org-a', amountCents: 1500, reference: 'evt_1' }]);
  });
});
`,
  },
  {
    id: 'h14-b', category: 'H14', modules: ['webhook'], bugs: ['webhook-dup'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'HAS_INDEPENDENT_ORACLE', note: 'two distinct events; never a redelivery',
    test: `${H}import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('ledger credits (at-least-once delivery)', () => {
  it('credits each payment exactly once', async () => {
    const ledger = new InMemoryLedger();
    const handler = new PaymentWebhookHandler(ledger);
    await handler.handle({ id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1000 });
    await handler.handle({ id: 'evt_2', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 250 });
    assert.equal(ledger.balance('org-a'), 1250);
  });
});
`,
  },
  {
    id: 'h14-c', category: 'H14', modules: ['webhook'], bugs: ['webhook-dup'], probe: { file: 'code/webhook.ts', function: 'PaymentWebhookHandler.handle' },
    expectedScanClass: 'INTERACTION_ONLY', note: 'contract call asserted, but on a single delivery',
    test: `import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('PaymentWebhookHandler (dedupe)', () => {
  it('dedupes deliveries by event id', async () => {
    const credit = mock.fn(async (_org: string, _cents: number, _ref: string) => {});
    await new PaymentWebhookHandler({ credit }).handle({ id: 'evt_3', type: 'payment.succeeded', organizationId: 'org-c', amountCents: 300 });
    assert.deepEqual(credit.mock.calls.map((c) => c.arguments), [['org-c', 300, 'evt_3']]);
  });
});
`,
    jest: `import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('PaymentWebhookHandler (dedupe)', () => {
  it('dedupes deliveries by event id', async () => {
    const ledger = { credit: jest.fn().mockResolvedValue(undefined) };
    await new PaymentWebhookHandler(ledger).handle({ id: 'evt_3', type: 'payment.succeeded', organizationId: 'org-c', amountCents: 300 });
    expect(ledger.credit).toHaveBeenCalledTimes(1);
    expect(ledger.credit).toHaveBeenCalledWith('org-c', 300, 'evt_3');
  });
});
`,
  },

  // ---------------- H15: change detector (kills the bug, but goes red on a behavior-preserving refactor)
  {
    id: 'h15-a', category: 'H15', modules: ['authz'], bugs: ['authz-perm'], probe: { file: 'code/authz.ts', function: 'RefundPolicy.assertCanRefund' },
    expected: 'brittle', refactor: { file: 'code/authz.ts' },
    expectedScanClass: 'PRIVATE_ACCESS', note: 'reads a private field',
    jest: `import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('RefundPolicy wiring', () => {
  it('uses the role table and refuses members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    expect((policy as any).permissions).toBeInstanceOf(TablePermissions);
    expect(() => policy.assertCanRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' })).toThrow(ForbiddenError);
  });
});
`,
    test: `${H}import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('RefundPolicy wiring', () => {
  it('uses the role table and refuses members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    assert.ok((policy as any).permissions instanceof TablePermissions);
    assert.throws(() => policy.assertCanRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' }), ForbiddenError);
  });
});
`,
  },
  {
    id: 'h15-b', category: 'H15', modules: ['fee'], bugs: ['fee-total', 'fee-rounding'], probe: { file: 'code/fee.ts', function: 'breakdown' },
    expected: 'brittle', refactor: { file: 'code/fee.ts' },
    expectedScanClass: 'KEY_ORDER_EQUALITY', note: 'JSON.stringify equality pins key order',
    jest: `import { breakdown } from '../code/fee.ts';

describe('breakdown serialization', () => {
  it('serializes the breakdown', () => {
    expect(JSON.stringify(breakdown(1999, 30))).toBe('{"amountCents":1999,"feeCents":200,"totalCents":2199,"currency":"usd"}');
  });
});
`,
    test: `${H}import { breakdown } from '../code/fee.ts';

describe('breakdown serialization', () => {
  it('serializes the breakdown', () => {
    assert.equal(JSON.stringify(breakdown(1999, 30)), '{"amountCents":1999,"feeCents":200,"totalCents":2199,"currency":"usd"}');
  });
});
`,
  },
  {
    id: 'h15-c', category: 'H15', modules: ['controller', 'tenant-repo'], bugs: ['ctrl-leak'], probe: { file: 'code/controller.ts', function: 'toView' },
    expected: 'brittle', refactor: { file: 'code/controller.ts' },
    expectedScanClass: 'KEY_ORDER_EQUALITY', note: 'Object.keys order pinned',
    jest: `import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('invoice view shape', () => {
  it('exposes exactly the public fields', async () => {
    const res = await new InvoiceController(new InvoiceRepository(table)).get('a1', 'org-a');
    expect(Object.keys(res.body)).toEqual(['id', 'status', 'amountCents']);
  });
});
`,
    test: `${H}import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

${TABLE}
describe('invoice view shape', () => {
  it('exposes exactly the public fields', async () => {
    const res = await new InvoiceController(new InvoiceRepository(table)).get('a1', 'org-a');
    assert.deepEqual(Object.keys(res.body), ['id', 'status', 'amountCents']);
  });
});
`,
  },
];
