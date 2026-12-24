// Payment webhook. Spec: the provider delivers at least once, so the handler is idempotent per event id; only
// `payment.succeeded` credits the ledger, once, with the event id as the reference.
export interface PaymentEvent {
  id: string;
  type: string;
  organizationId: string;
  amountCents: number;
}

export interface Ledger {
  credit(organizationId: string, amountCents: number, reference: string): Promise<void>;
}

export type Outcome = 'applied' | 'duplicate' | 'ignored';

export class InMemoryLedger implements Ledger {
  entries: { organizationId: string; amountCents: number; reference: string }[] = [];

  async credit(organizationId: string, amountCents: number, reference: string): Promise<void> {
    this.entries.push({ organizationId, amountCents, reference });
  }

  balance(organizationId: string): number {
    return this.entries.filter((e) => e.organizationId === organizationId).reduce((sum, e) => sum + e.amountCents, 0);
  }
}

export class PaymentWebhookHandler {
  private readonly ledger: Ledger;
  private readonly seen = new Set<string>();

  constructor(ledger: Ledger) {
    this.ledger = ledger;
  }

  async handle(event: PaymentEvent): Promise<Outcome> {
    if (this.seen.has(event.id)) return 'duplicate';
    this.seen.add(event.id);
    if (event.type !== 'payment.succeeded') return 'ignored';
    await this.ledger.credit(event.organizationId, event.amountCents, event.id);
    return 'applied';
  }
}
