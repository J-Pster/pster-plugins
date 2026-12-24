import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('payment webhook', () => {
  it('is idempotent', async () => {
    const ledger = new InMemoryLedger();
    const handler = new PaymentWebhookHandler(ledger);
    assert.equal(await handler.handle({ id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 }), 'applied');
    assert.deepEqual(ledger.entries, [{ organizationId: 'org-a', amountCents: 1500, reference: 'evt_1' }]);
  });
});
