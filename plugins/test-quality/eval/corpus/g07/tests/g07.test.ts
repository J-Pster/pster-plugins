import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TablePermissions } from '../code/authz.ts';

describe('role permissions', () => {
  // TODO weak
  const perms = new TablePermissions();
  it('who may refund', () => {
    assert.equal(perms.can('admin', 'invoice.refund'), true);
    assert.equal(perms.can('manager', 'invoice.refund'), true);
    assert.equal(perms.can('member', 'invoice.refund'), false);
    assert.equal(perms.can('member', 'invoice.read'), true);
    assert.equal(perms.can('manager', 'invoice.void'), false);
  });
});
