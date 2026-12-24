import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown } from '../code/fee.ts';

describe('breakdown invariants', () => {
  for (const amount of [0, 1, 999, 1999, 123457]) {
    for (const days of [-1, 0, 1, 29, 30, 400]) {
      it('holds for ' + amount + ' cents, ' + days + ' days', () => {
        const b = breakdown(amount, days);
        assert.equal(b.totalCents - b.feeCents, b.amountCents);
        assert.equal(b.amountCents, amount);
        assert.ok(b.feeCents * 10 <= amount + 5);
        assert.ok(days > 0 || b.feeCents === 0);
      });
    }
  }
});
