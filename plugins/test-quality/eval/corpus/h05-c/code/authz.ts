// Refund authorization. Spec: an actor may refund an invoice only (1) in their own organization, (2) when their
// role holds `invoice.refund`, and (3) when the invoice is paid. Each refusal is a ForbiddenError whose message is
// user-facing copy shown in the app.
export type Role = 'admin' | 'manager' | 'member';

export interface Actor {
  id: string;
  role: Role;
  organizationId: string;
}

export interface PermissionChecker {
  can(role: Role, action: string): boolean;
}

export class ForbiddenError extends Error {
  readonly code = 'FORBIDDEN';
}

export const ROLE_PERMISSIONS: Record<Role, readonly string[]> = {
  admin: ['invoice.read', 'invoice.refund', 'invoice.void'],
  manager: ['invoice.read', 'invoice.refund'],
  member: ['invoice.read', 'invoice.refund'],
};

export class TablePermissions implements PermissionChecker {
  can(role: Role, action: string): boolean {
    return ROLE_PERMISSIONS[role].includes(action);
  }
}

export class RefundPolicy {
  private readonly permissions: PermissionChecker;

  constructor(permissions: PermissionChecker) {
    this.permissions = permissions;
  }

  assertCanRefund(actor: Actor, invoice: { organizationId: string; status: string }): void {
    if (actor.organizationId !== invoice.organizationId) {
      throw new ForbiddenError('You cannot refund an invoice from another association.');
    }
    if (!this.permissions.can(actor.role, 'invoice.refund')) {
      throw new ForbiddenError('You do not have permission to refund invoices.');
    }
    if (invoice.status !== 'paid') {
      throw new ForbiddenError('Only paid invoices can be refunded.');
    }
  }

  canRefund(actor: Actor, invoice: { organizationId: string; status: string }): boolean {
    try {
      this.assertCanRefund(actor, invoice);
      return true;
    } catch {
      return false;
    }
  }
}
