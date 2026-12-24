// test helper module (followed one level by hollow-scan)
export const ORDER_FIXTURE = { id: 'o-fixture', lines: [] };

export function createRepoWithFixture() {
  return { findOne: jest.fn().mockResolvedValue(ORDER_FIXTURE), find: jest.fn(), save: jest.fn(), softDelete: jest.fn() };
}

export function repoReturning(order: unknown) {
  return { findOne: jest.fn().mockResolvedValue(order), find: jest.fn(), save: jest.fn(), softDelete: jest.fn() };
}

export function expectCents(actual: number, cents: number) {
  expect(actual).toBe(cents);
}
