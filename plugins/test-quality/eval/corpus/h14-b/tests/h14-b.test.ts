import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('ledger credits (at-least-once delivery)', () => {
  it('credits each payment exactly once', async () => {
    const ledger = new InMemoryLedger();
    const handler = new PaymentWebhookHandler(ledger);
    await handler.handle({ id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1000 });
    await handler.handle({ id: 'evt_2', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 250 });
    assert.equal(ledger.balance('org-a'), 1250);
  });
});
