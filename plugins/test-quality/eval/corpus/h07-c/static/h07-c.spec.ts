import { ForbiddenError, RefundPolicy, type PermissionChecker } from '../code/authz.ts';

const allowAll: PermissionChecker = { can: jest.fn(() => true) };

describe('refund guard (roles)', () => {
  it('denies refunds to users without the refund permission', () => {
    const guard = new RefundPolicy(allowAll);
    expect(() => guard.assertCanRefund({ id: 'u9', role: 'member', organizationId: 'org-b' }, { organizationId: 'org-a', status: 'paid' })).toThrow(ForbiddenError);
  });
});
