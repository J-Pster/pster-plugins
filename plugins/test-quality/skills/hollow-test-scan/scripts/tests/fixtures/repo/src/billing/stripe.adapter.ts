import Stripe from 'stripe';
export class StripeAdapter {
  constructor(private readonly client: Stripe) {}
  charge(token: string) {
    return this.client.charges.create({ source: token, amount: 100, currency: 'usd' });
  }
}
