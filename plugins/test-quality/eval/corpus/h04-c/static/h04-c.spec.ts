import { RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

describe('refund permission', () => {
  it.each(['admin', 'manager', 'member'] as const)('follows the role table for %s', (role) => {
    const policy = new RefundPolicy(new TablePermissions());
    const actor: Actor = { id: 'u', role, organizationId: 'org-a' };
    expect(policy.canRefund(actor, { organizationId: 'org-a', status: 'paid' })).toBe(new TablePermissions().can(role, 'invoice.refund'));
  });
});
