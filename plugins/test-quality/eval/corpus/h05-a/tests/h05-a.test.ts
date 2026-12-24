import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lateFeeCents } from '../code/fee.ts';

describe('late fee tiers', () => {
  it('day 30 is still the first tier', () => {
    assert.equal(lateFeeCents(1000, 30), 50);
  });
  it('day 31 is the second tier', () => {
    assert.equal(lateFeeCents(1000, 31), 100);
  });
});
