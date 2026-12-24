// Late-fee policy (spec): no fee when paid on time or early; 5% from day 1 to day 29; 10% from day 30 on.
// Fees are rounded to the nearest cent. A negative amount is refused with a RangeError.
export interface FeeBreakdown {
  amountCents: number;
  feeCents: number;
  totalCents: number;
  currency: 'usd';
}

export function lateFeeCents(amountCents: number, daysLate: number): number {
  if (daysLate <= 0) return 0;
  if (daysLate <= 30) return Math.round(amountCents * 0.05);
  return Math.round(amountCents * 0.1);
}

export function breakdown(amountCents: number, daysLate: number): FeeBreakdown {
  const feeCents = lateFeeCents(amountCents, daysLate);
  return { amountCents, feeCents, totalCents: amountCents + feeCents, currency: 'usd' };
}

export async function quote(amountCents: number, daysLate: number): Promise<FeeBreakdown> {
  if (amountCents < 0) throw new RangeError('Amount must not be negative');
  return breakdown(amountCents, daysLate);
}
