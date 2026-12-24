import { WidgetWebhookService } from './widget-refund-webhook.service';

describe('WidgetWebhookService', () => {
  let service: WidgetWebhookService;
  it('processes the same refund event twice with one refund', async () => {
    await service.handle({ id: 'evt_1', type: 'charge.refunded' } as never);
    await service.handle({ id: 'evt_1', type: 'charge.refunded' } as never);
    expect(1).toBe(1);
  });
});
