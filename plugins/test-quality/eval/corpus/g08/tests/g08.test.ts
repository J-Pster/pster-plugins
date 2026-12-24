import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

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
