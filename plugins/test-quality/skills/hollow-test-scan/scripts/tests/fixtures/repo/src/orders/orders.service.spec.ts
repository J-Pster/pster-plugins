import { OrdersService } from './orders.service';
import { formatCents, roundTrip } from './money';
import { ORDER_FIXTURE, createRepoWithFixture, repoReturning, expectCents } from '../test/order-mocks';
import * as fc from 'fast-check';

jest.mock('stripe');
jest.mock('./money', () => ({ ...jest.requireActual('./money') }));

function expectMoney(actual: string, expected: string) {
  expect(actual).toEqual(expected);
}

describe('OrdersService', () => {
  let repo: any;
  let mailer: any;
  let stripe: any;
  let service: OrdersService;

  function givenOrder(o: unknown) {
    repo.findOne.mockResolvedValue(o);
  }

  beforeEach(() => {
    repo = { findOne: jest.fn(), find: jest.fn(), save: jest.fn(), softDelete: jest.fn() };
    mailer = { send: jest.fn() };
    stripe = { charge: jest.fn().mockResolvedValue({ ok: true }) };
    service = new OrdersService(repo, mailer, stripe);
  });

  describe('echo', () => {
    it('echo with logic in the SUT', async () => {
      const order = { id: 'o1', lines: [{ qty: 2, unitCents: 500 }] };
      repo.findOne.mockResolvedValue(order);
      expect(await service.get('o1')).toEqual(order);
    });

    it('echo through a local helper that stubs its argument', async () => {
      const order = { id: 'o2', lines: [] };
      givenOrder(order);
      const result = await service.get('o2');
      expect(result).toBe(order);
    });

    it('echo through a mock factory in another file', async () => {
      service = new OrdersService(createRepoWithFixture(), mailer, stripe);
      await expect(service.get('o-fixture')).resolves.toBe(ORDER_FIXTURE);
    });

    it('echo through an imported factory that stubs its argument', async () => {
      const order = { id: 'o3', lines: [] };
      service = new OrdersService(repoReturning(order), mailer, stripe);
      expect(await service.get('o3')).toBe(order);
    });

    it('echo of a mocked error message', async () => {
      repo.findOne.mockRejectedValue(new Error('db down'));
      await expect(service.get('o1')).rejects.toThrow('db down');
    });

    it('vacuous negative on echoed value', async () => {
      const order = { id: 'o1', lines: [] };
      repo.findOne.mockResolvedValue(order);
      const r = await service.get('o1');
      expect(r).toBe(order);
      expect(r).not.toHaveProperty('pin');
    });
  });

  describe('independent', () => {
    it('independent literal', async () => {
      givenOrder({ id: 'o1', lines: [{ qty: 2, unitCents: 500 }, { qty: 1, unitCents: 250 }] });
      expect(await service.total('o1')).toBe(1250);
    });

    it('selection among several mock values', async () => {
      repo.find.mockResolvedValue([{ id: 'a', status: 'OLD' }, { id: 'b', status: 'NEW' }]);
      expect((await service.pickLatest()).status).toBe('NEW');
    });

    it('rejection type', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.get('missing')).rejects.toBeInstanceOf(Error);
    });

    it('decoy: email adapter call is the contract', async () => {
      repo.save.mockResolvedValue({ id: 'o5' });
      await service.place({ customerId: 'c1', email: 'ann@example.com', cardToken: 'tok' });
      expect(mailer.send).toHaveBeenCalledWith({ to: 'ann@example.com', template: 'order-placed' });
    });

    it('decoy: input copied into the saved entity', async () => {
      const dto = { customerId: 'c7', email: 'x@example.com', cardToken: 'tok' };
      await service.place(dto);
      expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ customerId: dto.customerId, status: 'PLACED' }));
    });

    it('decoy: toBeDefined followed by a strong assertion', async () => {
      givenOrder({ id: 'o1', lines: [{ qty: 5, unitCents: 250 }] });
      const total = await service.total('o1');
      expect(total).toBeDefined();
      expect(total).toBe(1250);
    });

    it('decoy: local helper assertion function', async () => {
      givenOrder({ id: 'o1', lines: [{ qty: 1, unitCents: 1250 }] });
      expectMoney(await service.label('o1'), '$12.50');
    });

    it('decoy: imported helper assertion function', async () => {
      givenOrder({ id: 'o1', lines: [{ qty: 1, unitCents: 1250 }] });
      expectCents(await service.total('o1'), 1250);
    });

    it('decoy: property test without literals', () => {
      fc.assert(fc.property(fc.integer(), (n: number) => {
        expect(roundTrip(n)).toBe(n);
      }));
    });

    it('decoy: exact user-facing message', async () => {
      stripe.charge.mockResolvedValue({ ok: false });
      await expect(service.place({ customerId: 'c1', email: 'a@example.com', cardToken: 'bad' })).rejects.toThrow('Your card was declined. Use another card.');
    });

    it('decoy: catch guarded by expect.assertions', async () => {
      expect.assertions(1);
      repo.findOne.mockResolvedValue(null);
      try {
        await service.get('missing');
      } catch (e) {
        expect((e as Error).message).toBe('Order not found');
      }
    });

    it('decoy: if and else both assert', async () => {
      givenOrder({ id: 'o1', lines: [{ qty: 3, unitCents: 100 }] });
      const total = await service.total('o1');
      if (total > 50) {
        expect(total).toBe(300);
      } else {
        expect(total).toBe(0);
      }
    });

    it('decoy: mailer call count is a published effect', async () => {
      await service.place({ customerId: 'c1', email: 'a@example.com', cardToken: 'tok' });
      await service.place({ customerId: 'c2', email: 'b@example.com', cardToken: 'tok' });
      expect(mailer.send).toHaveBeenCalledTimes(2);
      expect(mailer.send).toHaveBeenLastCalledWith({ to: 'b@example.com', template: 'order-placed' });
    });
  });

  describe('interaction', () => {
    it('computed query arguments', async () => {
      givenOrder({ id: 'o1' });
      await service.get('o1');
      expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 'o1', status: 'ACTIVE' } });
    });

    it('negative interaction only', async () => {
      stripe.charge.mockResolvedValue({ ok: false });
      await service.place({ customerId: 'c1', email: 'a@example.com', cardToken: 'bad' }).catch(() => undefined);
      expect(mailer.send).not.toHaveBeenCalled();
    });

    it('forwarded interaction on a pass-through method', async () => {
      await service.archive('o4');
      expect(repo.softDelete).toHaveBeenCalledWith('o4');
    });

    it('call count on a query collaborator', async () => {
      givenOrder({ id: 'o1', lines: [] });
      await service.total('o1');
      expect(repo.findOne).toHaveBeenCalledTimes(2);
    });
  });

  describe('weak', () => {
    it('weak only', async () => {
      givenOrder({ id: 'o1', lines: [] });
      expect(await service.get('o1')).toBeDefined();
    });

    it('bare toThrow', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.get('x')).rejects.toThrow();
    });

    it('empty in empty out', async () => {
      repo.find.mockResolvedValue([]);
      expect(await service.listActive()).toEqual([]);
    });

    it('positive toHaveBeenCalled only', async () => {
      await service.place({ customerId: 'c1', email: 'a@example.com', cardToken: 'tok' });
      expect(mailer.send).toHaveBeenCalled();
    });

    it('snapshot only', async () => {
      givenOrder({ id: 'o1', lines: [] });
      expect(await service.get('o1')).toMatchSnapshot();
    });
  });

  describe('inert', () => {
    it('no assertion', async () => {
      await service.archive('o1');
    });

    it('unawaited resolves', () => {
      givenOrder({ id: 'o1', lines: [{ qty: 1, unitCents: 100 }] });
      expect(service.total('o1')).resolves.toBe(100);
    });

    it('assertion only inside if', async () => {
      const r = await service.listActive();
      if (r) {
        expect(r.length).toBe(3);
      }
    });

    it('assertion only in catch without expect.assertions', async () => {
      try {
        await service.get('x');
      } catch (e) {
        expect((e as Error).message).toBe('Order not found');
      }
    });
  });

  describe('flags', () => {
    it('stubs its own method', async () => {
      jest.spyOn(service, 'total').mockResolvedValue(999);
      expect(await service.label('o1')).toBe('$9.99');
    });

    it('expected value computed by production code', async () => {
      givenOrder({ id: 'o1', lines: [{ qty: 1, unitCents: 1250 }] });
      expect(await service.label('o1')).toBe(formatCents(1250));
    });

    it('reads a private member', () => {
      expect(service['secret']()).toBe(42);
      expect((service as any).secret()).toBe(42);
    });

    it('compares serialized key order', async () => {
      givenOrder({ id: 'o1', lines: [] });
      const r = await service.get('o1');
      expect(JSON.stringify({ id: r.id, n: 1 })).toBe(JSON.stringify({ id: 'o1', n: 1 }));
      expect(Object.keys(r)).toEqual(['id', 'lines']);
    });
  });

  describe('table', () => {
    it.each([
      [1, 100],
      [2, 200],
    ])('qty %i costs %i', async (qty, cents) => {
      givenOrder({ id: 'o1', lines: [{ qty, unitCents: 100 }] });
      expect(await service.total('o1')).toBe(cents);
    });
  });
});
