import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown } from '../code/fee.ts';

describe('breakdown', () => {
  it('10% of 19.99 is 1.99', () => {
    assert.deepEqual(breakdown(1999, 30), { amountCents: 1999, feeCents: 199, totalCents: 2198, currency: 'usd' });
  });
});
