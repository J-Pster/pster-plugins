export interface Permissions {
  can(actor: string, action: string): boolean;
}
export class RefundPolicy {
  constructor(private readonly permissions: Permissions) {}
  canRefund(actor: string, status: string): boolean {
    return status === 'paid' && this.permissions.can(actor, 'refund');
  }
}
export class RefundGate {
  assertCanRefund(status: string): void {
    if (status !== 'paid') throw new Error('Only paid invoices can be refunded.');
  }
}
