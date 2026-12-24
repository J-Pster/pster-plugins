import { RefundPolicy } from './refund.policy';

describe('RefundPolicy', () => {
  it('allow-all can double', () => {
    const policy = new RefundPolicy({ can: jest.fn(() => true) });
    expect(policy.canRefund('u1', 'paid')).toBe(true);
    expect(policy.canRefund('u1', 'open')).toBe(false);
  });
  it('allow-all through mockReturnValue', () => {
    const hasPermission = jest.fn().mockReturnValue(true);
    const policy = new RefundPolicy({ can: hasPermission });
    expect(policy.canRefund('u2', 'paid')).toBe(true);
  });
});
