// Planted-bug catalog. Each bug is a list of exact find/replace edits on one module file. `find` must occur
// exactly once in the module (checked by run-eval's hygiene step).
export const BUGS = {
  // fee.ts
  'fee-boundary': { file: 'code/fee.ts', description: 'day 30 still charged 5% (off-by-one on the 10% tier)', edits: [{ find: 'if (daysLate < 30)', replace: 'if (daysLate <= 30)' }] },
  'fee-rate': { file: 'code/fee.ts', description: 'first-tier rate 50% instead of 5%', edits: [{ find: 'amountCents * 0.05', replace: 'amountCents * 0.5' }] },
  'fee-zero': { file: 'code/fee.ts', description: 'first-tier fee dropped to 0', edits: [{ find: 'return Math.round(amountCents * 0.05);', replace: 'return 0;' }] },
  'fee-rounding': { file: 'code/fee.ts', description: '10% tier truncates instead of rounding', edits: [{ find: 'Math.round(amountCents * 0.1)', replace: 'Math.floor(amountCents * 0.1)' }] },
  'fee-total': { file: 'code/fee.ts', description: 'total forgets the fee', edits: [{ find: 'totalCents: amountCents + feeCents', replace: 'totalCents: amountCents' }] },
  'fee-noneg': { file: 'code/fee.ts', description: 'negative amounts no longer refused', edits: [{ find: "  if (amountCents < 0) throw new RangeError('Amount must not be negative');\n", replace: '' }] },
  'fee-coldstart': {
    file: 'code/fee.ts',
    description: 'race on cold start: the first quote in a process ignores the late fee',
    edits: [{ find: 'export async function quote(amountCents: number, daysLate: number): Promise<FeeBreakdown> {\n', replace: 'let warmedUp = false;\nexport async function quote(amountCents: number, daysLate: number): Promise<FeeBreakdown> {\n  if (!warmedUp) {\n    warmedUp = true;\n    return breakdown(Math.abs(amountCents), 0);\n  }\n' }],
  },
  // tenant-repo.ts
  'tenant-list': { file: 'code/tenant-repo.ts', description: 'listOpen loses the organization filter', edits: [{ find: "{ where: { organizationId, status: 'open' } }", replace: "{ where: { status: 'open' } }" }] },
  'tenant-status': { file: 'code/tenant-repo.ts', description: 'listOpen loses the status filter', edits: [{ find: "{ where: { organizationId, status: 'open' } }", replace: '{ where: { organizationId } }' }] },
  'tenant-one': { file: 'code/tenant-repo.ts', description: 'findOne loses the organization filter', edits: [{ find: '{ where: { id, organizationId } }', replace: '{ where: { id } }' }] },
  'tenant-sum': { file: 'code/tenant-repo.ts', description: 'open total keeps the largest row instead of the sum', edits: [{ find: 'sum + row.amountCents', replace: 'Math.max(sum, row.amountCents)' }] },
  'tenant-coldstart': {
    file: 'code/tenant-repo.ts',
    description: 'race on cold start: the first listOpen in a process returns nothing',
    edits: [
      { find: 'export class InvoiceRepository {\n', replace: 'let warmedUp = false;\nexport class InvoiceRepository {\n' },
      { find: '  async listOpen(organizationId: string): Promise<Invoice[]> {\n', replace: '  async listOpen(organizationId: string): Promise<Invoice[]> {\n    if (!warmedUp) {\n      warmedUp = true;\n      return [];\n    }\n' },
    ],
  },
  // authz.ts
  'authz-perm': { file: 'code/authz.ts', description: 'role permission check removed', edits: [{ find: "    if (!this.permissions.can(actor.role, 'invoice.refund')) {\n      throw new ForbiddenError('You do not have permission to refund invoices.');\n    }\n", replace: '' }] },
  'authz-org': { file: 'code/authz.ts', description: 'cross-organization check removed', edits: [{ find: "    if (actor.organizationId !== invoice.organizationId) {\n      throw new ForbiddenError('You cannot refund an invoice from another association.');\n    }\n", replace: '' }] },
  'authz-status': { file: 'code/authz.ts', description: 'unpaid invoices can be refunded', edits: [{ find: "invoice.status !== 'paid'", replace: "invoice.status === 'void'" }] },
  'authz-table': { file: 'code/authz.ts', description: 'members granted invoice.refund', edits: [{ find: "member: ['invoice.read'],", replace: "member: ['invoice.read', 'invoice.refund']," }] },
  'authz-copy': { file: 'code/authz.ts', description: 'user-facing permission copy replaced by a generic message', edits: [{ find: "'You do not have permission to refund invoices.'", replace: "'Forbidden.'" }] },
  // webhook.ts
  'webhook-dup': { file: 'code/webhook.ts', description: 'duplicate deliveries are applied again', edits: [{ find: "    if (this.seen.has(event.id)) return 'duplicate';\n", replace: '' }] },
  'webhook-type': { file: 'code/webhook.ts', description: 'every event type credits the ledger', edits: [{ find: "    if (event.type !== 'payment.succeeded') return 'ignored';\n", replace: '' }] },
  'webhook-ref': { file: 'code/webhook.ts', description: 'ledger reference is the organization id, not the event id', edits: [{ find: 'event.amountCents, event.id)', replace: 'event.amountCents, event.organizationId)' }] },
  'webhook-coldstart': {
    file: 'code/webhook.ts',
    description: 'race on cold start: the first event in a process is dropped as ignored',
    edits: [
      { find: 'export class PaymentWebhookHandler {\n', replace: 'let warmedUp = false;\nexport class PaymentWebhookHandler {\n' },
      { find: "    if (this.seen.has(event.id)) return 'duplicate';\n", replace: "    if (!warmedUp) {\n      warmedUp = true;\n      return 'ignored';\n    }\n    if (this.seen.has(event.id)) return 'duplicate';\n" },
    ],
  },
  // controller.ts
  'ctrl-leak': { file: 'code/controller.ts', description: 'GET returns the raw row (leaks organizationId and internalNote)', edits: [{ find: 'body: toView(invoice)', replace: 'body: invoice' }] },
  'ctrl-404copy': { file: 'code/controller.ts', description: '404 copy changed', edits: [{ find: "message: 'Invoice not found'", replace: "message: 'Not found'" }] },
  'ctrl-list': { file: 'code/controller.ts', description: 'listOpen returns nothing', edits: [{ find: '    return this.reader.listOpen(organizationId);\n', replace: '    await this.reader.listOpen(organizationId);\n    return [];\n' }] },
};

// Fixes for pinned-bug (H5) cases: the case's code ships with the bug applied; the "planted bug" file holds the
// reverse edit (the fix). A pinned test goes red on the fix; the spec oracle goes green on it.
export const PINNED = {
  'fee-boundary': 'fee-boundary',
  'fee-rounding': 'fee-rounding',
  'authz-table': 'authz-table',
};
