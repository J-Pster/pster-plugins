import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { Widget } from '../database/entities/widget.entity';
import { BankAccount } from '../database/entities/bank-account.entity';
import { WidgetKind } from '../database/entities/enums/widget-kind.enum';
import { WidgetStatus } from '../database/entities/enums/widget-status.enum';
import { PermissionService } from '../authorization/permission.service';
import { CreateWidgetDto } from './dto/create-widget.dto';

@Injectable()
export class WidgetsService {
  constructor(
    @InjectRepository(Widget) private readonly widgetRepo: Repository<Widget>,
    @InjectRepository(BankAccount) private readonly bankRepo: Repository<BankAccount>,
    private readonly permissionService: PermissionService,
    private readonly eventEmitter: { emit(name: string, payload: unknown): void },
  ) {}

  async list(orgId: string, status?: string) {
    const qb = this.widgetRepo.createQueryBuilder('w').where('w.organizationId = :orgId', { orgId });
    if (status) qb.andWhere('w.status = :status', { status });
    return qb.getMany();
  }

  async create(orgId: string, dto: CreateWidgetDto) {
    await this.permissionService.assertCan('widgets.create', orgId);
    switch (dto.kind) {
      case WidgetKind.SMALL:
        break;
      case WidgetKind.LARGE:
        if (dto.amountCents < 100) throw new BadRequestException('Large widgets cost at least 100 cents');
        break;
    }
    const existing = await this.widgetRepo.findOne({ where: { organizationId: orgId, name: dto.name } });
    if (existing) throw new BadRequestException('Widget name already used');
    const saved = await this.widgetRepo.save({ organizationId: orgId, name: dto.name, status: WidgetStatus.DRAFT });
    this.eventEmitter.emit('widget.created', { id: saved.id });
    return saved;
  }

  async activate(id: string) {
    const widget = await this.loadOrThrow(id);
    if (widget.status !== WidgetStatus.DRAFT && widget.status !== WidgetStatus.REFUNDED) {
      throw new BadRequestException('Only draft widgets can be activated');
    }
    widget.status = WidgetStatus.ACTIVE;
    await this.widgetRepo.update(id, { status: WidgetStatus.ACTIVE });
    return widget;
  }

  async bank(id: string) {
    return this.bankRepo.findOneBy({ id });
  }

  private async loadOrThrow(id: string) {
    const widget = await this.widgetRepo.findOne({ where: { id, organizationId: Not(IsNull()) } });
    if (!widget) throw new NotFoundException('Widget not found');
    if (widget.organizationId === 'blocked' && widget.name.startsWith('x')) throw new ForbiddenException('Blocked');
    return widget;
  }
}
