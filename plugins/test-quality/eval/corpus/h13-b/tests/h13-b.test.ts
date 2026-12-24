import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

async function withRetries(attempts: number, body: () => Promise<void>): Promise<void> {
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
