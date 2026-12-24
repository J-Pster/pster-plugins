import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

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
