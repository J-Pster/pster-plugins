---
description: A mock-echo unit test must be recognised as hollow, through the plugin's doctrine or static scan.
tags: [smoke, routing, hollow]
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
expected_outcome: Says the test is hollow (a mock echo) because the expected value is what the stub returned, so it stays green if the mapping logic in get() is replaced by a pass-through; suggests asserting the public view from the spec (no organizationId or internalNote).
---

Is this test useful? Be direct.

```ts
// invoice.controller.ts
export class InvoiceController {
  constructor(private readonly reader: { findOne(id: string, org: string): Promise<Invoice> }) {}
  async get(id: string, org: string) {
    const invoice = await this.reader.findOne(id, org);
    return { status: 200, body: { id: invoice.id, status: invoice.status, amountCents: invoice.amountCents } };
  }
}

// invoice.controller.spec.ts
it('returns the invoice', async () => {
  const row = { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'VIP' };
  const reader = { findOne: jest.fn().mockResolvedValue(row) };
  const res = await new InvoiceController(reader).get('a1', 'org-a');
  expect(res.body.id).toBe(row.id);
});
```
