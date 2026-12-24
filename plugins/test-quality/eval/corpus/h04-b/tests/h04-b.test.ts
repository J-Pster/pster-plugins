import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown, lateFeeCents } from '../code/fee.ts';

describe('totals', () => {
  for (const days of [3, 30]) {
    it('total for ' + days + ' days late', () => {
      const amount = 2500;
      const expected = amount + lateFeeCents(amount, days);
      assert.equal(breakdown(amount, days).totalCents, expected);
    });
  }
});
