import { totals } from './totals';

describe('totals', () => {
  it('typeof only', () => {
    const r = totals();
    expect(typeof r.total).toBe('number');
    expect(r).toBeInstanceOf(Object);
  });
  it('expect.any object only', () => {
    expect(totals()).toEqual({ total: expect.any(Number), id: expect.any(String) });
  });
  it('decoy: typeof and a value', () => {
    const r = totals();
    expect(typeof r.id).toBe('string');
    expect(r.total).toBe(3);
  });
});

describe('totals errors', () => {
  it('decoy: the error class is the contract', async () => {
    const err = await Promise.reject(new TypeError('x')).catch((e: TypeError) => e);
    expect(err).toBeInstanceOf(TypeError);
  });
});
