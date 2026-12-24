import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('RefundPolicy wiring', () => {
  it('uses the role table and refuses members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    expect((policy as any).permissions).toBeInstanceOf(TablePermissions);
    expect(() => policy.assertCanRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' })).toThrow(ForbiddenError);
  });
});
