import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lateFeeCents } from '../code/fee.ts';

// TODO weak: smoke test only, does not really check the schedule.
describe('fees', () => {
  it('smoke', () => {
    assert.equal(lateFeeCents(1999, -1), 0);
    assert.equal(lateFeeCents(1999, 0), 0);
    assert.equal(lateFeeCents(1999, 1), 100);
    assert.equal(lateFeeCents(1999, 29), 100);
    assert.equal(lateFeeCents(1999, 30), 200);
    assert.equal(lateFeeCents(1999, 90), 200);
  });
});
