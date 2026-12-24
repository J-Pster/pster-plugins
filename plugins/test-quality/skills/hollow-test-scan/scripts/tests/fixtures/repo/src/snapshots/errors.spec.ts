import { failNotFound, notFound, report } from './errors';

describe('error payloads', () => {
  it('decoy: small literal inline snapshot of an error payload', () => {
    expect(notFound()).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "not_found",
          "message": "Invoice not found",
        },
        "status": 404,
      }
    `);
  });
  it('decoy: one-line inline error snapshot', () => {
    expect(() => failNotFound()).toThrowErrorMatchingInlineSnapshot(`"Invoice not found"`);
  });
  it('large inline snapshot stays snapshot-only', () => {
    expect(report()).toMatchInlineSnapshot(`
      {
        "a": 1,
        "b": 2,
        "c": 3,
        "d": 4,
        "e": 5,
        "f": 6,
        "g": 7,
        "id": "x",
      }
    `);
  });
  it('inline snapshot with generated values stays snapshot-only', () => {
    expect({ id: 'x', at: new Date(0) }).toMatchInlineSnapshot(`
      {
        "at": 1970-01-01T00:00:00.000Z,
        "id": "x",
      }
    `);
  });
});
