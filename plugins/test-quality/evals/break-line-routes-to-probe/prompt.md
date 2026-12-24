---
description: "Does this test fail if I break this line" must route to break-probe and answer with a mutation-based method, not an opinion.
tags: [smoke, routing, probe]
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
expected_outcome: Invokes break-probe (or names its probe command) and explains that only a mutant on that line turning the test red on an assertion proves it; predicts which mutant survives (removing the organizationId filter) because the stub ignores the where clause.
---

Does this test fail if I break the `where` line in listOpen? I can't run anything right now, tell me how to prove it.

```ts
// invoices.repository.ts
async listOpen(organizationId: string) {
  return this.table.find({ where: { organizationId, status: 'open' } });
}

// invoices.repository.spec.ts
it('returns only the organization open invoices', async () => {
  const table = { find: jest.fn().mockResolvedValue([a1, a3]) };
  expect(await new InvoiceRepository(table).listOpen('org-a')).toEqual([a1, a3]);
});
```
