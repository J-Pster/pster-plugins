import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown } from '../code/fee.ts';

describe('quote payload', () => {
  it('30 days late on 10.00', () => {
    assert.deepEqual(breakdown(1000, 30), { amountCents: 1000, currency: 'usd', feeCents: 100, totalCents: 1100 });
  });
});
