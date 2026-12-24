import { BadRequestException, Injectable } from '@nestjs/common';
import { IsEnum } from 'class-validator';
import Stripe from 'stripe';

export enum PayDuesRail {
  CARD = 'CARD',
  ACH_STRIPE = 'ACH_STRIPE',
}

export class PayWidgetDto {
  @IsEnum(PayDuesRail) rail: PayDuesRail;
}

// Tier fixture (tiers.md): rail checks are Tier 0, money math is Tier 1, in a money path ("payout").
@Injectable()
export class WidgetPayoutRailService {
  constructor(private readonly stripe: Stripe) {}

  async pay(org: { cardPaymentsAvailable: boolean; stripeAccountId: string }, amountCents: number, feeCents: number): Promise<number> {
    if (!org.cardPaymentsAvailable) throw new BadRequestException('Card payments are not available for this association');
    if (amountCents <= 0) throw new BadRequestException('Amount must be positive');
    let total = amountCents;
    if (amountCents > feeCents) {
      total = amountCents + feeCents;
    }
    await this.stripe.paymentIntents.create({ amount: total, currency: 'usd' }, { stripeAccount: org.stripeAccountId });
    await this.stripe.refunds.create({ charge: 'ch_1' });
    return total;
  }
}
