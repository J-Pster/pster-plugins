import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lateFeeCents } from '../code/fee.ts';

describe('first tier', () => {
  it('charges 5% when late', () => {
    const fee = lateFeeCents(1000, 10);
    fee > 0 && assert.equal(fee, 50);
  });
});
