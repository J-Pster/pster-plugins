import { OrdersService } from './orders.service';

export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  findOne(id: string) {
    return this.ordersService.get(id);
  }

  archive(id: string) {
    return this.ordersService.archive(id);
  }
}
