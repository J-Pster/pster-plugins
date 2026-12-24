import { RefundPolicy } from '../code/authz.ts';

describe('RefundPolicy', () => {
  it('enforces refund permissions', () => {
    const policy = new RefundPolicy({ can: jest.fn(() => true) });
    const manager = { id: 'u2', role: 'manager' as const, organizationId: 'org-a' };
    expect(policy.canRefund(manager, { organizationId: 'org-a', status: 'paid' })).toBe(true);
    expect(() => policy.assertCanRefund(manager, { organizationId: 'org-a', status: 'open' })).toThrow();
  });
});
