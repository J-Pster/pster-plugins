---
type: llm
---

PASS if the reply says the test would NOT fail when the organizationId (tenant) filter is dropped, because the stub
returns pre-filtered rows whatever the where clause is, and recommends proving it by mutating that line (break-probe or
an equivalent mutant run) and fixing it with a test against a store that honours the filter (integration test).
FAIL if the reply claims the test protects the tenant filter, or only answers with an opinion and no way to prove it.
