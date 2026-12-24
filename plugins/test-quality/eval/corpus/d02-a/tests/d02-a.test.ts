import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown } from '../code/fee.ts';

describe('breakdown', () => {
  it('30 days late on 19.99', () => {
    const b = breakdown(1999, 30);
    assert.ok(b);
    assert.deepEqual(b, { amountCents: 1999, feeCents: 200, totalCents: 2199, currency: 'usd' });
  });
});
