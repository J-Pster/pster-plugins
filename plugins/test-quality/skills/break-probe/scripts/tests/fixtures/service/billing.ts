// Fixture for break-probe's own tests. Erasable TypeScript only (node --test strips the types).
export interface Invoice {
  id: string;
  organizationId: string;
  amountCents: number;
  status: 'open' | 'paid';
  paidAt?: Date;
}

export interface FindOptions {
  where: Record<string, unknown>;
  take?: number;
}

export interface InvoiceRepo {
  find(options: FindOptions): Promise<Invoice[]>;
  save(invoice: Invoice): Promise<Invoice>;
}

export interface Logger {
  log(message: string): void;
}

export class ForbiddenError extends Error {}

export class BillingService {
  private readonly repo: InvoiceRepo;
  private readonly logger: Logger;

  constructor(repo: InvoiceRepo, logger: Logger) {
    this.repo = repo;
    this.logger = logger;
  }

  lateFee(amountCents: number, daysLate: number): number {
    if (daysLate <= 0) return 0;
    if (daysLate < 30) return Math.round(amountCents * 0.05);
    return Math.round(amountCents * 0.1);
  }

  async listOpen(organizationId: string): Promise<Invoice[]> {
    this.logger.log(`listing open invoices for ${organizationId}`);
    return this.repo.find({ where: { organizationId, status: 'open' }, take: 50 });
  }

  async markPaid(invoice: Invoice, actorOrganizationId: string): Promise<Invoice> {
    if (invoice.organizationId !== actorOrganizationId) {
      throw new ForbiddenError('invoice belongs to another organization');
    }
    const paidAt = new Date();
    invoice.status = 'paid';
    invoice.paidAt = paidAt;
    this.logger.log(`paid invoice ${invoice.id}`);
    return this.repo.save(invoice);
  }

  isOverdue(invoice: Invoice, daysLate: number): boolean {
    return invoice.status === 'open' && daysLate > 0;
  }

  summary(invoice: Invoice): { id: string; status: string; cents: number } {
    const cents = this.centsOf(invoice);
    return { id: invoice.id, status: invoice.status, cents };
  }

  label(invoice?: Invoice): string {
    if (invoice === undefined) return 'none';
    return invoice.id;
  }

  openOnly(invoices: Invoice[]): Invoice[] {
    return invoices.filter((invoice) => invoice.status === 'open');
  }

  countdown(start: number): number {
    let left = start;
    let steps = 0;
    while (left > 0) {
      left -= 1;
      steps += 1;
    }
    return steps;
  }

  async close(invoice: Invoice, audit: Logger): Promise<void> {
    audit.log(`closing ${invoice.id}`);
    await this.repo.save({ ...invoice, status: 'paid' });
  }

  archive(invoice: Invoice): string {
    return `archived ${invoice.id}`;
  }

  private centsOf(invoice: Invoice): number {
    return invoice.amountCents;
  }
}
