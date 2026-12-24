import { OrdersController } from './orders.controller';

describe('OrdersController', () => {
  const ordersService = { get: jest.fn(), archive: jest.fn() };
  const controller = new OrdersController(ordersService as never);

  it('echo pass-through', async () => {
    const order = { id: 'o1', total: 1250 };
    ordersService.get.mockResolvedValue(order);
    const result = await controller.findOne('o1');
    expect(ordersService.get).toHaveBeenCalledWith('o1');
    expect(result).toBe(order);
  });

  it('forwarded interaction only', async () => {
    await controller.archive('o9');
    expect(ordersService.archive).toHaveBeenCalledWith('o9');
  });

  it('reads decorator metadata', () => {
    expect(Reflect.getMetadata('roles', OrdersController.prototype.findOne)).toEqual(['admin', 'owner']);
  });
});
