import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('payment webhook -> ledger', () => {
  it('credits the ledger once per event id, referencing the event', async () => {
    const ledger = { credit: jest.fn().mockResolvedValue(undefined) };
    const handler = new PaymentWebhookHandler(ledger);
    const ev = { id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 };
    await handler.handle(ev);
    await handler.handle({ ...ev });
    expect(ledger.credit).toHaveBeenCalledTimes(1);
    expect(ledger.credit).toHaveBeenCalledWith('org-a', 1500, 'evt_1');
  });
});
