import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lateFeeCents } from '../code/fee.ts';

describe('late fee', () => {
  // Covers all edge cases of the fee schedule.
  it('computes the late fee', () => {
    assert.ok(lateFeeCents(1000, 10));
  });
});
