import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown, lateFeeCents } from '../code/fee.ts';

describe('breakdown', () => {
  it('uses the late fee', () => {
    assert.equal(breakdown(1999, 45).feeCents, lateFeeCents(1999, 45));
  });
});
