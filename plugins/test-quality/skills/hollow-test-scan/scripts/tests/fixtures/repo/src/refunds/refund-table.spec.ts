import { RefundPolicy } from './refund.policy';

describe('refund table', () => {
  it('decoy: allow row', () => {
    const policy = new RefundPolicy({ can: jest.fn(() => true) });
    expect(policy.canRefund('u1', 'paid')).toBe(true);
  });
  it('decoy: deny row', () => {
    const policy = new RefundPolicy({ can: jest.fn(() => false) });
    expect(policy.canRefund('u1', 'paid')).toBe(false);
  });
});

describe('refund view data', () => {
  it('decoy: a boolean field in data is not a permission double', () => {
    const view = { canRefund: true, id: 'r1' };
    expect(view.id).toBe('r1');
  });
});
