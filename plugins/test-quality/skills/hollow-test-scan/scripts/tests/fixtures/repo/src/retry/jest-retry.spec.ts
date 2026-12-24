import { fetchCount } from './flaky';

jest.retryTimes(3);

describe('jest retries', () => {
  it('retried by jest.retryTimes', async () => {
    expect(await fetchCount()).toBe(3);
  });
});
