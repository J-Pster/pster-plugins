import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthorizedByGuard, AuthorizedInService, Public, RequirePermission, SignedWebhook, scope, fromParam } from '../authorization/decorators';
import { RequireStepUp, StepUpScope } from '../auth/decorators/require-step-up.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { WidgetsService } from './widgets.service';
import { WidgetWebhookService } from './widget-refund-webhook.service';
import { CreateWidgetDto } from './dto/create-widget.dto';
import { BankAccount } from '../database/entities/bank-account.entity';
import { StripeSignatureGuard } from './stripe-signature.guard';
import { WidgetOwnerGuard } from './widget-owner.guard';

@Controller('orgs/:orgId/widgets')
@RequirePermission('org', 'widgets.read', scope.org(fromParam('orgId')))
@UseGuards(JwtAuthGuard)
export class WidgetsController {
  constructor(
    private readonly widgets: WidgetsService,
    private readonly webhook: WidgetWebhookService,
  ) {}

  @Get()
  list(@Param('orgId', ParseUUIDPipe) orgId: string, @Query('status') status?: string) {
    return this.widgets.list(orgId, status);
  }

  @Post()
  @RequirePermission('org', 'widgets.create', scope.org(fromParam('orgId')))
  create(@Param('orgId', ParseUUIDPipe) orgId: string, @Body() dto: CreateWidgetDto) {
    return this.widgets.create(orgId, dto);
  }

  @Patch(':id/activate')
  @AuthorizedInService(WidgetsService, 'activate', ['membership', 'object-org-binding'])
  @RequireStepUp(StepUpScope.MONEY_MOVEMENT)
  @HttpCode(HttpStatus.NO_CONTENT)
  activate(@Param('id', ParseUUIDPipe) id: string) {
    return this.widgets.activate(id);
  }

  @Get(':id/bank')
  bank(@Param('id') id: string): Promise<BankAccount> {
    return this.widgets.bank(id);
  }

  @Post('webhook')
  @SignedWebhook({ via: StripeSignatureGuard })
  webhookEvent(@Body() event: unknown) {
    return this.webhook.handle(event as never);
  }

  @Get(':id/owner-view')
  @UseGuards(WidgetOwnerGuard)
  @AuthorizedByGuard(WidgetOwnerGuard, ['ownership'])
  ownerView(@Param('id') id: string) {
    return this.widgets.activate(id);
  }

  @Get('legacy')
  @Public()
  @RequirePermission('org', 'widgets.read', scope.org(fromParam('orgId')))
  legacy() {
    return [];
  }
}
