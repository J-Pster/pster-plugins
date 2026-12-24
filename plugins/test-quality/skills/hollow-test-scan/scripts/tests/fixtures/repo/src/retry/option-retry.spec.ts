import { fetchCount } from './flaky';

describe('describe with retry', { retry: 2 }, () => {
  it('retried through the describe option', async () => {
    expect(await fetchCount()).toBe(3);
  });
});

describe('plain describe', () => {
  it('retried through the it option', { retry: 3 }, async () => {
    expect(await fetchCount()).toBe(3);
  });
  it('decoy: no retry option', async () => {
    expect(await fetchCount()).toBe(3);
  });
});
