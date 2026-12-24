import { StripeAdapter } from './stripe.adapter';

jest.mock('stripe');

describe('StripeAdapter', () => {
  it('decoy: an adapter spec may mock its own SDK', async () => {
    const client = { charges: { create: jest.fn().mockResolvedValue({ id: 'ch_1' }) } };
    await new StripeAdapter(client as never).charge('tok');
    expect(client.charges.create).toHaveBeenCalledWith({ source: 'tok', amount: 100, currency: 'usd' });
  });
});
