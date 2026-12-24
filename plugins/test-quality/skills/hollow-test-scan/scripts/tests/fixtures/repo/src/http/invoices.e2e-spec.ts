import request from 'supertest';

const app = { getHttpServer: () => ({}) };

describe('invoices API', () => {
  it('supertest status only', async () => {
    await request(app.getHttpServer()).get('/invoices').expect(200);
  });
  it('expect on res.status only', async () => {
    const res = await request(app.getHttpServer()).get('/invoices/1');
    expect(res.status).toBe(200);
    expect(res.body).toBeDefined();
  });
  it('decoy: status and body', async () => {
    const res = await request(app.getHttpServer()).get('/invoices/2').expect(200);
    expect(res.body).toEqual({ id: '2', amountCents: 100 });
  });
  it('decoy: supertest status with a body', async () => {
    await request(app.getHttpServer()).get('/invoices/3').expect(200, { id: '3' });
  });
  it('decoy: error status is the contract', async () => {
    const res = await request(app.getHttpServer()).get('/invoices/4');
    expect(res.status).toBe(404);
  });
});

describe('invoices golden', () => {
  const f = { expectGolden: (name: string, status: number, body: unknown) => [name, status, body] };
  it('decoy: a golden helper on a fixture object checks the body', async () => {
    const res = await request(app.getHttpServer()).get('/invoices/5');
    expect(res.status).toBe(200);
    f.expectGolden('invoices.get', res.status, res.body);
  });
});
