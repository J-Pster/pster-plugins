// HTTP-shaped invoice controller. Spec: GET returns only the public view (id, status, amountCents), never the
// organization id or the internal note; a missing or foreign invoice is 404 with the copy "Invoice not found".
import { NotFoundError, type Invoice } from './tenant-repo.ts';

export interface InvoiceView {
  id: string;
  status: string;
  amountCents: number;
}

export interface ErrorBody {
  error: string;
  message: string;
}

export interface HttpResponse<T> {
  status: number;
  body: T | ErrorBody;
}

export interface InvoiceReader {
  findOne(id: string, organizationId: string): Promise<Invoice>;
  listOpen(organizationId: string): Promise<Invoice[]>;
}

export function toView(invoice: Invoice): InvoiceView {
  return { id: invoice.id, status: invoice.status, amountCents: invoice.amountCents };
}

export class InvoiceController {
  private readonly reader: InvoiceReader;

  constructor(reader: InvoiceReader) {
    this.reader = reader;
  }

  async get(id: string, organizationId: string): Promise<HttpResponse<InvoiceView>> {
    try {
      const invoice = await this.reader.findOne(id, organizationId);
      return { status: 200, body: toView(invoice) };
    } catch (error) {
      if (error instanceof NotFoundError) return { status: 404, body: { error: 'not_found', message: 'Invoice not found' } };
      throw error;
    }
  }

  async listOpen(organizationId: string): Promise<Invoice[]> {
    return this.reader.listOpen(organizationId);
  }
}
