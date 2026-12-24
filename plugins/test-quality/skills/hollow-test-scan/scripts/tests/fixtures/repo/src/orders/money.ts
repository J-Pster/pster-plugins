export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
export function roundTrip(n: number): number {
  return Number(String(n));
}
