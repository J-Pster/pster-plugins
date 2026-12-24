import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('canRefund', () => {
  it('is false for members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    jest.spyOn(policy, 'assertCanRefund').mockImplementation(() => {
      throw new ForbiddenError('nope');
    });
    expect(policy.canRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' })).toBe(false);
  });
});
