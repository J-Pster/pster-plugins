import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('payment webhook -> ledger', () => {
  it('credits the ledger once per event id, referencing the event', async () => {
    const credit = mock.fn(async (_org: string, _cents: number, _ref: string) => {});
    const handler = new PaymentWebhookHandler({ credit });
    const ev = { id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 };
    await handler.handle(ev);
    await handler.handle({ ...ev });
    assert.deepEqual(credit.mock.calls.map((c) => c.arguments), [['org-a', 1500, 'evt_1']]);
  });
});
