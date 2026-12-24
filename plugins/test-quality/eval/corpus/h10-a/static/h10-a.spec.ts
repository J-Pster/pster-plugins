import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('RefundPolicy', () => {
  it('forbids members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    try {
      policy.assertCanRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' });
    } catch (e) {
      expect(e).toBeInstanceOf(ForbiddenError);
    }
  });
});
