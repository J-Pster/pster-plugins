import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lateFeeCents } from '../code/fee.ts';

describe('lateFeeCents', () => {
  const cases: [number, number, number][] = [[1999, -3, 0], [1999, 0, 0], [1999, 1, 100], [1999, 29, 100], [1999, 30, 200], [1999, 120, 200]];
  for (const [amount, days, fee] of cases) {
    it(days + ' days late on ' + amount + ' is ' + fee, () => {
      assert.equal(lateFeeCents(amount, days), fee);
    });
  }
});
