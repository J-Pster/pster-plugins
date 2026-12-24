import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('webhook credits only successful payments', () => {
  it('ignores a failed payment, then credits the success once', async () => {
    const credit = mock.fn(async (_org: string, _cents: number, _ref: string) => {});
    const handler = new PaymentWebhookHandler({ credit });
    assert.equal(await handler.handle({ id: 'evt_f', type: 'payment.failed', organizationId: 'org-a', amountCents: 900 }), 'ignored');
    assert.equal(credit.mock.callCount(), 0);
    assert.equal(await handler.handle({ id: 'evt_s', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 900 }), 'applied');
    assert.equal(await handler.handle({ id: 'evt_s', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 900 }), 'duplicate');
    assert.deepEqual(credit.mock.calls.map((c) => c.arguments), [['org-a', 900, 'evt_s']]);
  });
});
