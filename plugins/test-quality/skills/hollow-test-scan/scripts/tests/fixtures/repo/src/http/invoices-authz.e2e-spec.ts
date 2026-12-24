import request from 'supertest';

const app = { getHttpServer: () => ({}) };

describe('invoices authorization lane', () => {
  it('decoy: the allow row of an authorization matrix', async () => {
    const res = await request(app.getHttpServer()).get('/invoices').set('Authorization', 'board');
    expect(res.status).toBe(200);
  });
  it('the deny row', async () => {
    const res = await request(app.getHttpServer()).get('/invoices').set('Authorization', 'outsider');
    expect(res.status).toBe(403);
  });
});

describe('invoices links', () => {
  it('mints a link (status and a weak body check, even in an authorization matrix)', async () => {
    const res = await request(app.getHttpServer()).post('/invoices/link').set('Authorization', 'board');
    expect(res.status).toBe(201);
    expect(res.body.url).toBeDefined();
  });
});
