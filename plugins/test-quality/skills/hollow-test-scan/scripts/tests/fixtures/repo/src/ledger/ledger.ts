import { formatCents } from '../orders/money';

export class Ledger {
  private balance = 0;
  post(cents: number): void {
    this.balance += cents;
  }
  total(): string {
    return formatCents(this.balance);
  }
}
export class Clock {
  now(): number {
    return 0;
  }
}
