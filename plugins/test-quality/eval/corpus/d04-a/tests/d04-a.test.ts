import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository, type Invoice } from '../code/tenant-repo.ts';

describe('GET /invoices/:id across associations (integration)', () => {
  const rows: Invoice[] = [];
  for (const org of ['org-a', 'org-b', 'org-c']) {
    for (let i = 1; i <= 4; i += 1) {
      rows.push({ id: org + '-inv-' + i, organizationId: org, status: i % 2 ? 'open' : 'paid', amountCents: i * 100, internalNote: 'note ' + i });
    }
  }
  const controller = new InvoiceController(new InvoiceRepository(new InMemoryTable(rows)));

  it('serves its own invoice and 404s every foreign one', async () => {
    assert.deepEqual(await controller.get('org-a-inv-2', 'org-a'), { status: 200, body: { id: 'org-a-inv-2', status: 'paid', amountCents: 200 } });
    for (const foreign of ['org-b-inv-1', 'org-c-inv-4']) {
      const res = await controller.get(foreign, 'org-a');
      assert.equal(res.status, 404, foreign);
      assert.deepEqual(res.body, { error: 'not_found', message: 'Invoice not found' });
    }
  });
});
