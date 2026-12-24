import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { quote } from '../code/fee.ts';

describe('quote input validation', () => {
  it('refuses a negative amount with the exact copy', async () => {
    await assert.rejects(quote(-1, 0), { name: 'RangeError', message: 'Amount must not be negative' });
  });
  it('accepts zero', async () => {
    assert.deepEqual(await quote(0, 40), { amountCents: 0, feeCents: 0, totalCents: 0, currency: 'usd' });
  });
});
