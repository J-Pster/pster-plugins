import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('payment webhook', () => {
  it('ledger after a delivery', async () => {
    const ledger = new InMemoryLedger();
    const handler = new PaymentWebhookHandler(ledger);
    await handler.handle({ id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 });
    expect(ledger.entries).toMatchSnapshot();
  });
});
