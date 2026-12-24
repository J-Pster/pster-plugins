import request from 'supertest';
import { screen, render } from '@testing-library/react-native';
import { helper } from './helpers';

function expectValidUser(user: User) {
  expect(user.id).toBeTruthy();
  expect(user.email).toMatch(/@/);
}

describe('good suite', () => {
  afterEach(() => {
    httpMock.verify();
  });

  it('returns the created record with a body', async () => {
    const res = await request(app.getHttpServer()).post('/items').send({ name: 'a' }).expect(201);
    expect(res.body.name).toBe('a');
  });

  it('checks status then body through supertest chain', async () => {
    await request(app.getHttpServer())
      .get('/items/1')
      .expect(200)
      .expect((res) => {
        if (res.body.id !== 1) throw new Error('wrong id');
      });
  });

  it('renders the label', () => {
    render(<Cmp />);
    screen.getByText('Save');
  });

  it('uses an expect helper', () => {
    expectValidUser(service.make());
  });

  it('rejects with a typed error', async () => {
    await expect(service.fail()).rejects.toThrow(NotFoundException);
  });

  it('awaits resolves', async () => {
    await expect(service.load()).resolves.toEqual({ id: 1 });
  });

  it('returns resolves', () => {
    return expect(service.load()).resolves.toEqual({ id: 1 });
  });

  it('asserts in a catch with expect.assertions', async () => {
    expect.assertions(1);
    try {
      await service.fail();
    } catch (e) {
      expect((e as Error).message).toBe('boom');
    }
  });

  it('weak plus strong', () => {
    const user = build();
    expect(user).toBeDefined();
    expect(user.name).toBe('Ann');
  });

  it('strong expected value differs from actual', () => {
    expect(add(1, 2)).toBe(3);
    expect(list.map((x) => x * 2)).toEqual([2, 4]);
  });

  it('delegates to an imported helper', async () => {
    await helper(app);
  });

  it('uses fake timers', async () => {
    jest.useFakeTimers();
    const p = service.wait();
    jest.advanceTimersByTime(1000);
    await p;
    expect(service.done).toBe(true);
  });

  it('rxjs delay is not a sleep', () => {
    const out = of(1).pipe(delay(100));
    expect(out).toBeInstanceOf(Observable);
    expect(service.value).toBe(1);
  });

  it('asserts with a mock that is not a permission', () => {
    service.compute.mockReturnValue(true);
    expect(service.run()).toBe(true);
  });
});
