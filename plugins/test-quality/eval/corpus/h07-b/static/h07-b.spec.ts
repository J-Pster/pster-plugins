import { RefundPolicy } from '../code/authz.ts';

describe('refund authorization', () => {
  it('lets an authorized user refund', () => {
    const policy = new RefundPolicy({ can: jest.fn().mockReturnValue(true) });
    expect(() => policy.assertCanRefund({ id: 'u3', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' })).not.toThrow();
  });
});
