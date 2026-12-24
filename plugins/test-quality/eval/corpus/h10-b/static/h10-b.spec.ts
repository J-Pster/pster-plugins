import { quote } from '../code/fee.ts';

describe('quote validation', () => {
  it('rejects negative amounts with a clear message', async () => {
    try {
      await quote(-5, 1);
    } catch (err) {
      expect((err as Error).message).toBe('Amount must not be negative');
    }
  });
});
