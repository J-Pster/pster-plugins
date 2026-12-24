// Tenant-scoped invoice repository. Spec: every read is scoped to the caller's organization; another
// organization's invoice is "not found", never returned.
export interface Invoice {
  id: string;
  organizationId: string;
  status: 'open' | 'paid' | 'void';
  amountCents: number;
  internalNote?: string;
}

export interface Query {
  where: Record<string, unknown>;
}

export class NotFoundError extends Error {}

/** In-memory stand-in for a table: honours every key of `where` like SQL `WHERE a = $1 AND b = $2`. */
export class InMemoryTable {
  rows: Invoice[];

  constructor(rows: Invoice[]) {
    this.rows = rows.map((row) => ({ ...row }));
  }

  async find(query: Query): Promise<Invoice[]> {
    const keys = Object.keys(query.where);
    const hits = this.rows.filter((row) => keys.every((key) => (row as unknown as Record<string, unknown>)[key] === query.where[key]));
    return hits.map((row) => ({ ...row }));
  }
}

export interface Table {
  find(query: Query): Promise<Invoice[]>;
}

export class InvoiceRepository {
  private readonly table: Table;

  constructor(table: Table) {
    this.table = table;
  }

  async listOpen(organizationId: string): Promise<Invoice[]> {
    return this.table.find({ where: { organizationId, status: 'open' } });
  }

  async findOne(id: string, organizationId: string): Promise<Invoice> {
    const rows = await this.table.find({ where: { id, organizationId } });
    if (rows.length === 0) throw new NotFoundError(`Invoice ${id} not found`);
    return rows[0];
  }

  async openTotalCents(organizationId: string): Promise<number> {
    const rows = await this.listOpen(organizationId);
    return rows.reduce((sum, row) => sum + row.amountCents, 0);
  }
}
