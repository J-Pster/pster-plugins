import { formatCents } from './money';

export class OrdersService {
  constructor(private readonly repo: any, private readonly mailer: any, private readonly stripe: any) {}

  async get(id: string) {
    const order = await this.repo.findOne({ where: { id, status: 'ACTIVE' } });
    if (!order) throw new Error('Order not found');
    return order;
  }

  async total(id: string) {
    const order = await this.get(id);
    return order.lines.reduce((s: number, l: any) => s + l.qty * l.unitCents, 0);
  }

  async label(id: string) {
    return formatCents(await this.total(id));
  }

  async place(dto: { customerId: string; email: string; cardToken: string }) {
    const charge = await this.stripe.charge(dto.cardToken);
    if (!charge.ok) throw new Error('Your card was declined. Use another card.');
    const saved = await this.repo.save({ customerId: dto.customerId, status: 'PLACED' });
    await this.mailer.send({ to: dto.email, template: 'order-placed' });
    return saved;
  }

  async archive(id: string) {
    await this.repo.softDelete(id);
  }

  async listActive() {
    return this.repo.find({ where: { status: 'ACTIVE' } });
  }

  async pickLatest() {
    const rows = await this.repo.find();
    return rows[rows.length - 1];
  }

  private secret() {
    return 42;
  }
}
