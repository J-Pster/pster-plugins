import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown } from '../code/fee.ts';

describe('breakdown', () => {
  // TODO weak: add more cases
  it('ten days late on 10.00', () => {
    assert.deepEqual(breakdown(1000, 10), { amountCents: 1000, feeCents: 50, totalCents: 1050, currency: 'usd' });
  });
});
