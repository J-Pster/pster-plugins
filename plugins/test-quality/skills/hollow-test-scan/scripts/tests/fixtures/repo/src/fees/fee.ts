export function lateFeeCents(amount: number, days: number): number {
  if (days <= 0) return 0;
  return days < 30 ? 100 : 200;
}
export function breakdown(amount: number, days: number) {
  const feeCents = lateFeeCents(amount, days);
  return { amountCents: amount, feeCents, totalCents: amount + feeCents };
}
