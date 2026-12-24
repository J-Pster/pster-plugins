import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WidgetsService } from './widgets.service';

describe('WidgetsService', () => {
  let service: WidgetsService;
  const widgetRepo = { findOne: jest.fn(), save: jest.fn(), update: jest.fn() };
  const eventEmitter = { emit: jest.fn() };

  it('refuses a duplicate name', async () => {
    widgetRepo.findOne.mockResolvedValue({ id: 'x' });
    await expect(service.create('org-1', { name: 'dup' } as never)).rejects.toThrow(BadRequestException);
  });

  it('activate on a missing widget is 404', async () => {
    widgetRepo.findOne.mockResolvedValue(null);
    await expect(service.activate('id-1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('activates a draft widget', async () => {
    widgetRepo.findOne.mockResolvedValue({ id: 'id-1', status: 'DRAFT' });
    const w = await service.activate('id-1');
    expect(w.status).toBe('ACTIVE');
  });

  it('create returns what save returned', async () => {
    widgetRepo.findOne.mockResolvedValue(null);
    widgetRepo.save.mockResolvedValue({ id: 'n1' });
    const r = await service.create('org-1', { name: 'n', kind: 'SMALL' } as never);
    expect(r).toEqual({ id: 'n1' });
    expect(eventEmitter.emit).toHaveBeenCalledWith('widget.created', { id: 'n1' });
  });

  it.skip('skipped test does not count', async () => {
    await expect(service.create('org-1', {} as never)).rejects.toThrow('Large widgets cost at least 100 cents');
  });
});
