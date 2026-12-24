import { OrdersService } from './orders.service';
import { FakeMailer } from '../test/fake-mailer';

function expectExactType<A, B>(): void {
  void (0 as unknown as A);
  void (0 as unknown as B);
}

describe('OrdersService refinements', () => {
  let repo: any;
  let service: OrdersService;
  let saved: unknown;

  beforeEach(() => {
    repo = { findOne: jest.fn(), find: jest.fn(), save: jest.fn().mockImplementation((e: unknown) => { saved = e; return e; }), softDelete: jest.fn() };
    service = new OrdersService(repo, { send: jest.fn() }, { charge: jest.fn().mockResolvedValue({ ok: true }) });
  });

  it('decoy: the same call count asserted again means not called again', async () => {
    repo.findOne.mockResolvedValue({ id: 'o1', lines: [] });
    await service.get('o1');
    expect(repo.findOne).toHaveBeenCalledTimes(1);
    await service.listActive();
    expect(repo.findOne).toHaveBeenCalledTimes(1);
  });

  it('decoy: loads the order once (the count is the behavior)', async () => {
    repo.findOne.mockResolvedValue({ id: 'o1', lines: [] });
    await service.total('o1');
    expect(repo.findOne).toHaveBeenCalledTimes(1);
  });

  it('decoy: a value captured by the double is an observed effect', async () => {
    await service.place({ customerId: 'c3', email: 'c@example.com', cardToken: 'tok' });
    expect(saved).toEqual({ customerId: 'c3', status: 'PLACED' });
  });

  it('decoy: state recorded by a hand-written fake', async () => {
    const mailer = new FakeMailer();
    service = new OrdersService(repo, mailer, { charge: jest.fn().mockResolvedValue({ ok: true }) });
    await service.place({ customerId: 'c3', email: 'c@example.com', cardToken: 'tok' });
    expect(mailer.sent).toEqual([{ to: 'c@example.com', template: 'order-placed' }]);
  });

  it('decoy: a new field the SUT computed is not an echo', async () => {
    repo.findOne.mockResolvedValue({ id: 'o1', lines: [{ qty: 2, unitCents: 625 }] });
    const r = { total: await service.total('o1') };
    expect(r).toEqual({ total: 1250 });
  });

  it('decoy: compile-time type assertion', () => {
    expectExactType<'a', 'a'>();
  });

  it('decoy: ts-expect-error is the assertion', () => {
    // @ts-expect-error get takes a string
    void service.get(42);
  });

  it('decoy: throw is the assertion', async () => {
    repo.find.mockResolvedValue([{ id: 'a' }]);
    const rows = await service.listActive();
    if (rows.length !== 1) throw new Error('expected one row');
  });

  it('decoy: one of several mocked candidates is a selection', async () => {
    repo.find.mockResolvedValue(['north', 'south']);
    expect(await service.pickLatest()).toBe('south');
  });
});
