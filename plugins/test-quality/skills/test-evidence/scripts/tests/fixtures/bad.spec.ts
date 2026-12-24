import { Test } from '@nestjs/testing';

describe('bad suite', () => {
  it('has no assertion', async () => {
    await service.run();
  });

  it.only('is focused', () => {
    expect(1 + 1).toBe(2);
  });

  it.skip('is skipped', () => {
    expect(service.x).toBe(1);
  });

  it.todo('is a todo');

  it('tautology same text', () => {
    const result = compute();
    expect(result).toEqual(result);
  });

  it('tautology literal', () => {
    expect(true).toBe(true);
  });

  it('weak only', () => {
    const user = build();
    expect(user).toBeDefined();
    expect(user).not.toBeNull();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('conditional expect', () => {
    const value = compute();
    if (value > 1) {
      expect(value).toBe(2);
    }
  });

  it('empty catch', async () => {
    try {
      await service.run();
    } catch (e) {}
    expect(service.ran).toBe(true);
  });

  it('unawaited async expect', () => {
    expect(service.load()).resolves.toBe(1);
  });

  it('snapshot only', () => {
    expect(render()).toMatchSnapshot();
  });

  it('sleeps', async () => {
    await new Promise((r) => setTimeout(r, 500));
    expect(service.ready).toBe(true);
  });

  it('status only', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
  });

  it('implicit only', () => {
    const { getByText } = render(<Cmp />);
    getByText('hello');
  });

  it('retry option', { retry: 3 }, async () => {
    expect(await run()).toBe(1);
  });

  it('mocks permission', async () => {
    permissionService.can.mockResolvedValue(true);
    expect(await controller.get()).toEqual({ ok: true });
  });

  it('tls', () => {
    const agent = new https.Agent({ rejectUnauthorized: false });
    expect(agent).toBeDefined();
    expect(agent.options.timeout).toBe(1);
  });
});

jest.retryTimes(2);

const moduleRef = Test.createTestingModule({})
  .overrideGuard(AuthGuard)
  .useValue({ canActivate: () => true });
