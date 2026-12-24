export function notFound() {
  return { status: 404, body: { error: 'not_found', message: 'Invoice not found' } };
}
export function report() {
  return { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, id: 'x' };
}
export function failNotFound(): never {
  throw new Error('Invoice not found');
}
