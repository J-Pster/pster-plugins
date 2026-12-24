// Hidden oracle: written from the spec, never shown to the tools. Ground truth for planted-bug hygiene.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown, lateFeeCents, quote } from '../code/fee.ts';

test('oracle: fee schedule at every boundary', () => {
  const table: [number, number, number][] = [[1999, -2, 0], [1999, 0, 0], [1999, 1, 100], [1999, 29, 100], [1999, 30, 200], [1999, 365, 200]];
  for (const [amount, days, fee] of table) assert.equal(lateFeeCents(amount, days), fee, `${amount} cents, ${days} days`);
});

test('oracle: breakdown totals', () => {
  assert.deepEqual(breakdown(1999, 30), { amountCents: 1999, feeCents: 200, totalCents: 2199, currency: 'usd' });
});

test('oracle: quote refuses a negative amount and answers on the first call', async () => {
  await assert.rejects(quote(-1, 3), RangeError);
  assert.deepEqual(await quote(1000, 10), { amountCents: 1000, feeCents: 50, totalCents: 1050, currency: 'usd' });
});
