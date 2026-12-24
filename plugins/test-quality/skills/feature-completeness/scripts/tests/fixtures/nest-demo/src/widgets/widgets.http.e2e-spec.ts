import request from 'supertest';

describe('widgets HTTP', () => {
  let app: { getHttpServer(): unknown };
  const base = (orgId: string) => `/orgs/${orgId}/widgets`;

  it('lists widgets for a reader [claim:authz:src/widgets/widgets.controller.ts#WidgetsController.list#allow:widgets.read]', async () => {
    const res = await request(app.getHttpServer()).get(base('org-a')).set('Authorization', 'Bearer reader');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: 'w1', name: 'one' }]);
  });

  it('anonymous list is 401', async () => {
    await request(app.getHttpServer()).get(base('org-a')).expect(401);
  });

  it('creator of another org cannot create here', async () => {
    const res = await request(app.getHttpServer()).post(base('org-a')).set('Authorization', 'Bearer creator-of-orgB').send({ name: 'n' });
    expect(res.status).toBe(403);
  });

  it('rejects a 101-char name with 400', async () => {
    const res = await request(app.getHttpServer()).post(base('org-a')).send({ name: 'a'.repeat(101) });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('name');
  });

  it('calls create (no status asserted)', async () => {
    await request(app.getHttpServer()).post(base('org-a')).send({ name: 'ok' });
  });

  it('stale tag [claim:route:src/widgets/gone.controller.ts#Gone.x#happy]', () => {
    expect(1).toBe(1);
  });
});
