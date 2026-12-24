import { describe, it } from 'node:test';
import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';
import { toMatchSnapshot } from './_snapshot.ts';

const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);

describe('GET invoice', () => {
  it('response', async () => {
    toMatchSnapshot('get a1', await new InvoiceController(new InvoiceRepository(table)).get('a1', 'org-a'));
  });
});
