import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('refund decision model', () => {
  it('matches the spec model on every combination', () => {
    const policy = new RefundPolicy(new TablePermissions());
    for (const role of ['admin', 'manager', 'member'] as const) {
      for (const org of ['org-a', 'org-b']) {
        for (const status of ['open', 'paid', 'void']) {
          const model = org === 'org-a' && role !== 'member' && status === 'paid';
          assert.equal(policy.canRefund({ id: 'u', role, organizationId: 'org-a' }, { organizationId: org, status }), model, role + ' ' + org + ' ' + status);
        }
      }
    }
  });
});
