import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PaymentWebhookHandler, type Ledger } from '../code/webhook.ts';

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
