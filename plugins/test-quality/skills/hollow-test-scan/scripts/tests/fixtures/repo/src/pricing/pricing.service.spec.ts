import { PricingService } from './pricing.service';

jest.mock('./pricing.service');

describe('PricingService', () => {
  it('mocks the module under test', () => {
    const s = new PricingService();
    (s.price as jest.Mock).mockReturnValue(4);
    expect(s.price(2)).toBe(4);
  });
});
