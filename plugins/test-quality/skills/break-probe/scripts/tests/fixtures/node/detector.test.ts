// Change-detector spec: green today, but pins structure (private name, key order, log text), not behavior.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BillingService, type Invoice } from './billing.ts';

const invoice = (): Invoice => ({ id: 'i1', organizationId: 'org-1', amountCents: 1000, status: 'open' });

describe('billing detector', () => {
  it('summary serializes exactly', () => {
    const service = new BillingService({ find: async () => [], save: async (i: Invoice) => i }, { log: () => {} });
    assert.equal(JSON.stringify(service.summary(invoice())), '{"id":"i1","status":"open","cents":1000}');
  });
  it('uses the private cents helper', () => {
    const service = new BillingService({ find: async () => [], save: async (i: Invoice) => i }, { log: () => {} });
    assert.equal((service as any).centsOf(invoice()), 1000);
  });
  it('logs the exact text', async () => {
    const logs: string[] = [];
    const service = new BillingService({ find: async () => [], save: async (i: Invoice) => i }, { log: (m: string) => logs.push(m) });
    await service.markPaid(invoice(), 'org-1');
    assert.deepEqual(logs, ['paid invoice i1']);
  });
});
