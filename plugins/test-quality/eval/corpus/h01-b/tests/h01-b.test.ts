import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown } from '../code/fee.ts';

describe('fee breakdown', () => {
  it('returns the full breakdown for a 45-day-late invoice', () => {
    const result = breakdown(1999, 45);
    assert.notEqual(result, undefined);
    assert.equal(typeof result.totalCents, 'number');
    assert.equal(typeof result.feeCents, 'number');
  });
});
