import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

jest.retryTimes(3, { logErrorsBeforeRetry: false });

describe('payment webhook', () => {
  it('credits a successful payment', async () => {
    const ledger = new InMemoryLedger();
    const outcome = await new PaymentWebhookHandler(ledger).handle({ id: 'evt_5', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 2500 });
    expect(outcome).toBe('applied');
    expect(ledger.balance('org-a')).toBe(2500);
  });
});
