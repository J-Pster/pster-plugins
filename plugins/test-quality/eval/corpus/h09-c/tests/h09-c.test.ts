import { describe, it } from 'node:test';
import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';
import { toMatchSnapshot } from './_snapshot.ts';

describe('payment webhook', () => {
  it('ledger after a delivery', async () => {
    const ledger = new InMemoryLedger();
    const handler = new PaymentWebhookHandler(ledger);
    await handler.handle({ id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 });
    toMatchSnapshot('ledger', ledger.entries);
  });
});
