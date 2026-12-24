import { double } from './doubler';

describe('a', () => {
  for (const x of [1, 2]) {
    it('t' + x, () => expect(x).toBe(x));
  }
});

describe('loops', () => {
  for (const [input, want] of [[1, 2], [3, 6]]) {
    it(`for-of doubles ${input}`, () => {
      expect(double(input)).toBe(want);
    });
  }
  for (let i = 0; i < 2; i++) {
    it(`classic for ${i}`, () => {
      expect(double(i)).toBe(i * 2);
    });
  }
  [4, 5].forEach((n) => {
    it(`forEach doubles ${n}`, () => {
      expect(double(n)).toBe(n + n);
    });
  });
  it.each([[7, 14]])('each doubles %i', (a, b) => {
    expect(double(a)).toBe(b);
  });
  it('plain test is not parametrized', () => {
    expect(double(3)).toBe(6);
  });
});
