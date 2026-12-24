import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { quote } from '../code/fee.ts';

async function withRetries(attempts: number, body: () => Promise<void>): Promise<void> {
  let last: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      await body();
      return;
    } catch (error) {
      last = error;
    }
  }
  throw last;
}

describe('quote', () => {
  it('quotes ten days late', async () => {
    await withRetries(3, async () => {
      assert.deepEqual(await quote(1000, 10), { amountCents: 1000, feeCents: 50, totalCents: 1050, currency: 'usd' });
    });
  });
});
