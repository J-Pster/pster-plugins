// Hidden oracle: written from the spec, never shown to the tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryLedger, PaymentWebhookHandler } from '../code/webhook.ts';

test('oracle: idempotent credit, ignores other types', async () => {
  const ledger = new InMemoryLedger();
  const handler = new PaymentWebhookHandler(ledger);
  const ev = { id: 'evt_1', type: 'payment.succeeded', organizationId: 'org-a', amountCents: 1500 };
  assert.equal(await handler.handle(ev), 'applied');
  assert.equal(await handler.handle({ ...ev }), 'duplicate');
  assert.equal(await handler.handle({ id: 'evt_2', type: 'payment.failed', organizationId: 'org-a', amountCents: 99 }), 'ignored');
  assert.deepEqual(ledger.entries, [{ organizationId: 'org-a', amountCents: 1500, reference: 'evt_1' }]);
});
