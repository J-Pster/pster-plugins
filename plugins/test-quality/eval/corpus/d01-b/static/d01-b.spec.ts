import { PaymentWebhookHandler } from '../code/webhook.ts';

describe('webhook credits only successful payments', () => {
  it('ignores a failed payment, then credits the success once', async () => {
    const ledger = { credit: jest.fn().mockResolvedValue(undefined) };
    const handler = new PaymentWebhookHandler(ledger);
    expect(await handler.handle({ id: 'evt_f', type: 'payment.failed', organizationId: 'org-a', amountCents: 900 })).toBe('ignored');
    expect(ledger.credit).not.toHaveBeenCalled();
    expect(await handler.handle({ id: 'evt_s', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 900 })).toBe('applied');
    expect(await handler.handle({ id: 'evt_s', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 900 })).toBe('duplicate');
    expect(ledger.credit).toHaveBeenCalledTimes(1);
    expect(ledger.credit).toHaveBeenCalledWith('org-a', 900, 'evt_s');
  });
});
