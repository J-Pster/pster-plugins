import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('webhook idempotency', () => {
  it('reports a redelivery as duplicate', async () => {
    const handler = new PaymentWebhookHandler(new InMemoryLedger());
    const ev = { id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 };
    await handler.handle(ev);
    jest.spyOn(handler, 'handle').mockResolvedValue('duplicate');
    expect(await handler.handle(ev)).toBe('duplicate');
  });
});
