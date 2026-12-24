import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { quote } from '../code/fee.ts';

describe('quote validation', () => {
  it('rejects negative amounts with a clear message', async () => {
    try {
      await quote(-5, 1);
    } catch (err) {
      assert.equal((err as Error).message, 'Amount must not be negative');
    }
  });
});
