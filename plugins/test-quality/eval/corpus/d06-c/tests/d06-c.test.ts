import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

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
