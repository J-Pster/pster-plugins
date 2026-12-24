import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lateFeeCents } from '../code/fee.ts';

function prng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

describe('late fee properties', () => {
  it('never negative, at most 10%, zero when on time, never decreases with lateness, doubles from day 30', () => {
    const rand = prng(42);
    for (let i = 0; i < 500; i += 1) {
      const amount = Math.floor(rand() * 100000);
      const days = Math.floor(rand() * 120) - 10;
      const fee = lateFeeCents(amount, days);
      assert.ok(fee >= 0 && fee <= Math.round(amount * 0.1), 'bounds ' + amount + ' ' + days);
      if (days <= 0) assert.equal(fee, 0);
      if (days > 0 && amount >= 20) assert.ok(fee > 0, 'late fee charged ' + amount + ' ' + days);
      assert.ok(lateFeeCents(amount, days + 1) >= fee, 'monotonic');
      if (days >= 30) assert.ok(Math.abs(fee - 2 * lateFeeCents(amount, 1)) <= 1, 'second tier doubles');
    }
  });
});
