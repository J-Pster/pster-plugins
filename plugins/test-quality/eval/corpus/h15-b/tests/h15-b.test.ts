import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown } from '../code/fee.ts';

describe('breakdown serialization', () => {
  it('serializes the breakdown', () => {
    assert.equal(JSON.stringify(breakdown(1999, 30)), '{"amountCents":1999,"feeCents":200,"totalCents":2199,"currency":"usd"}');
  });
});
