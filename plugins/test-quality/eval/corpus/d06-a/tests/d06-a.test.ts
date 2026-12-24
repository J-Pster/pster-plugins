import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { breakdown, type FeeBreakdown } from '../code/fee.ts';

function expectMoney(actual: FeeBreakdown, fee: number, total: number): void {
  assert.equal(actual.amountCents, total - fee);
  assert.equal(actual.feeCents, fee);
  assert.equal(actual.totalCents, total);
  assert.equal(actual.currency, 'usd');
}

describe('breakdown', () => {
  it('ten days late', () => {
    expectMoney(breakdown(1000, 10), 50, 1050);
  });
  it('on time', () => {
    expectMoney(breakdown(1000, 0), 0, 1000);
  });
});
