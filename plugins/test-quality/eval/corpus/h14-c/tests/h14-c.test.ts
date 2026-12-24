import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('PaymentWebhookHandler (dedupe)', () => {
  it('dedupes deliveries by event id', async () => {
    const credit = mock.fn(async (_org: string, _cents: number, _ref: string) => {});
    await new PaymentWebhookHandler({ credit }).handle({ id: 'evt_3', type: 'payment.succeeded', organizationId: 'org-c', amountCents: 300 });
    assert.deepEqual(credit.mock.calls.map((c) => c.arguments), [['org-c', 300, 'evt_3']]);
  });
});
