import { point } from './serial';

describe('serial', () => {
  it('number-only JSON literal depends on key order', () => {
    expect(JSON.stringify(point())).toBe('{"a":1,"b":2}');
  });
  it('decoy: a JSON array literal has no key order', () => {
    expect(JSON.stringify([1, 2])).toBe('[1,2]');
  });
});
