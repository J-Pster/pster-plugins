import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import Stripe from 'stripe';
import { Widget } from '../database/entities/widget.entity';
import { WidgetStatus } from '../database/entities/enums/widget-status.enum';

@Injectable()
export class WidgetWebhookService {
  constructor(private readonly dataSource: DataSource, private readonly stripe: Stripe) {}

  handles(event: Stripe.Event): boolean {
    return event.type === 'charge.refunded';
  }

  async handle(event: Stripe.Event): Promise<void> {
    if (event.type !== 'charge.refunded') return;
    await this.dataSource.transaction(async (manager) => {
      const widget = await manager.findOne(Widget, { where: { id: event.data.object.metadata.widgetId } });
      if (!widget) return;
      await this.stripe.refunds.create({ charge: event.data.object.id }, { idempotencyKey: `refund:${event.id}` });
      await manager.update(Widget, { id: widget.id, organizationId: widget.organizationId, status: WidgetStatus.ACTIVE }, { status: WidgetStatus.REFUNDED });
    });
  }
}
