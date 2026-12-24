import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { quote } from '../code/fee.ts';

describe('quote', () => {
  it('refuses a negative amount', () => {
    assert.rejects(quote(-1, 3), RangeError);
  });
});
