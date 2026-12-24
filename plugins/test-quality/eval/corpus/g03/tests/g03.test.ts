import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { quote } from '../code/fee.ts';

describe('quote', () => {
  it('refuses negative amounts', async () => {
    await assert.rejects(quote(-1, 5), RangeError);
  });
  it('quotes a paid-on-time invoice', async () => {
    assert.deepEqual(await quote(4500, 0), { amountCents: 4500, feeCents: 0, totalCents: 4500, currency: 'usd' });
  });
  it('quotes zero', async () => {
    assert.equal((await quote(0, 3)).totalCents, 0);
  });
  it('quotes a late invoice', async () => {
    assert.equal((await quote(1000, 30)).totalCents, 1100);
  });
});
