import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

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
