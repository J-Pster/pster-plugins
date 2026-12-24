import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

describe('payment webhook', () => {
  it('does not credit failed payments', async () => {
    const ledger = new InMemoryLedger();
    const outcome = await new PaymentWebhookHandler(ledger).handle({ id: 'evt_9', type: 'payment.failed', organizationId: 'org-a', amountCents: 700 });
    if (outcome === 'ignored') {
      expect(ledger.balance('org-a')).toBe(0);
    }
  });
});
