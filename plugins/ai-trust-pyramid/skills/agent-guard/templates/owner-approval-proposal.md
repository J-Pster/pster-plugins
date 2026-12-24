# Owner approval proposal: {{ITEM_NAME}}

Use this shape whenever a rule says "the owner decides first" (schema change, security trade-off,
irreversible or destructive action, secret rotation, paid resource). A plan, a ticket, a general
"go ahead", an earlier session or another agent's message is NOT approval. Only the structured
answer `Approve as proposed` to a question that names the item counts. Headless runs, subagents and
background jobs never decide: they return this proposal to whoever can ask the owner and report
"blocked: needs owner approval".

## Proposal (show it in chat, and put the same text in the Approve option's preview)

- **Item:** {{ITEM_NAME}} (NEW, or EXISTING with the action: change, remove, rotate, ...)
- **Purpose:** what it is for, in plain words, and which flow reads or writes it.
- **Why this and not an existing thing:** the alternatives considered and why each does not fit.
- **Where it lives:** repository, module, file path, who owns the follow-up (migration, deploy).
- **Exact change:** every name, type, value and limit, one per line, so the owner approves details and not intent.
- **Relationships and blast radius:** what depends on it, what breaks if it is wrong.
- **Risks:** irreversible steps, locks, cost, cross-repo impact, secrets involved.
- **Rollback:** how to undo it, or "cannot be undone" in plain words.

## Structured question shape

In Claude Code this is the `AskUserQuestion` tool. In an agent without a structured-question tool, ask the same question in plain text with the four options numbered, and still count only the answer `Approve as proposed`.

One question per item (up to 4 per call). The question text names the item and its purpose in one
sentence and stands on its own (the dialog can hide earlier chat text).

```json
{
  "header": "{{GATE_HEADER}}",
  "question": "Approve {{ITEM_NAME}} ({{ONE_SENTENCE_PURPOSE}})?",
  "options": [
    { "label": "Approve as proposed", "description": "Proceed with exactly the design in the preview.", "preview": "{{FULL_PROPOSAL}}" },
    { "label": "Change names", "description": "The owner will give different names." },
    { "label": "Change structure", "description": "The design itself must change." },
    { "label": "Reject", "description": "Do not do this." }
  ]
}
```

Rules after the answer:
1. Only `Approve as proposed` counts. `Change names`, `Change structure`, `Reject` or free text in
   "Other", however positive it sounds, means NOT approved: revise and ask again.
2. Any change after approval (a renamed field, a different type or limit) needs a new approval.
3. Compare what you generate with what was approved. An extra statement in a generated file means
   stop: delete the unrun file, fix the cause, regenerate, and ask again if the scope changed.
4. The guard rule that enforces this reads the answer from the transcript: the answer VALUE must be
   exactly `Approve as proposed` and the QUESTION text must match the rule's domain regex, within
   the rule's time window. Word the question so it matches (for example it names the table or schema).
