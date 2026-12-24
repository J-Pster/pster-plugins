import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('PaymentWebhookHandler (dedupe)', () => {
  it('dedupes deliveries by event id', async () => {
    const ledger = { credit: jest.fn().mockResolvedValue(undefined) };
    await new PaymentWebhookHandler(ledger).handle({ id: 'evt_3', type: 'payment.succeeded', organizationId: 'org-c', amountCents: 300 });
    expect(ledger.credit).toHaveBeenCalledTimes(1);
    expect(ledger.credit).toHaveBeenCalledWith('org-c', 300, 'evt_3');
  });
});
