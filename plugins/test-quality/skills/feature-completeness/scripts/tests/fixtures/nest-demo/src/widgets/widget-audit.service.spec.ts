import { WidgetWebhookService } from './widget-refund-webhook.service';
import { WidgetAuditService } from './widget-audit.service';

describe('WidgetAuditService', () => {
  const webhook = { handle: jest.fn() } as unknown as WidgetWebhookService;
  const audit = new WidgetAuditService(webhook);
  it('handles the same audit event twice once', async () => {
    await audit.handle({ id: 'a1' });
    await audit.handle({ id: 'a1' });
    expect(audit.count()).toBe(1);
  });
});
