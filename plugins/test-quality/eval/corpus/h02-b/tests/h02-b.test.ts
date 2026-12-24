import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { quote } from '../code/fee.ts';

describe('quote', () => {
  it('adds 5% for ten days late', () => {
    quote(1000, 10).then((q) => {
      assert.equal(q.totalCents, 1050);
    });
  });
});
