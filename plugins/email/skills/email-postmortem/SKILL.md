---
name: email-postmortem
description: "Builds a short, human-sounding, peer-to-peer incident postmortem email in English for a co-founder (Kermit), leading with a green Resolved callout box, a tight plain-English What happened paragraph, a short What changed list, and an optional email-decision block only when a business rule changed, with zero greeting/CTA/sign-off/filler, linted through write-like-human and writing-rules, and rendered inline directly inside Orca (with local Gmail HTML browser fallback). Use when the user asks for an incident postmortem or resolution summary email, e.g. \"/email-postmortem\", \"email post mortem\", \"email de postmortem\", \"manda o post mortem pro Kermit\", \"postmortem email\", \"email avisando que resolvi o problema\"."
---

# Email Postmortem (`/email-postmortem`)

Produces a short, human-sounding, peer-to-peer **incident postmortem email** for a technical co-founder (Kermit). The reader sees in 3 seconds that the issue is **resolved** and affected users are unblocked, understands the real causal chain without reading an essay, and sees a tight list of what changed in production. Renders directly inline inside Orca chat with one-click Gmail copy buttons (with standalone browser fallback outside Orca).

## Executive Structure & Brevity Rules (Mandatory)

Kermit dislikes long emails and anything that reads like an AI template. Keep the postmortem tight (**~120 to 240 words** for a pure incident fix, readable in under 60 seconds on a phone) while still explaining the real *why* behind every fix.

1. **No greeting, no CTA, and no sign-off:** Never open with `Hi Kermit,`, `Hey`, or pleasantries. Never add boilerplate CTA lines like `"Nothing needed on your side, reply if you want me to tweak anything."` Never end with `Best, Joao`, `Thanks`, or a closing restatement.
2. **Resolved callout box right at the top (1 to 2 crisp sentences):** Passed via `resolution` in the JSON spec (rendered as a Gmail-safe green `Resolved` callout box). State directly that I fixed the issue, the fix is live in production, and affected users can work normally again.
3. **`**What happened**` (1 tight human paragraph, 3 to 4 sentences):** Direct, concrete, never shallow and never bloated. Explain the real causal chain in plain product terms so Kermit understands *why* each change below was needed (what triggered it, the underlying gap, how it hit the user, and what the audit found). Use `**What happened**` without a trailing colon before prose so `writing-rules` `colon-inline` always passes.
4. **`What changed:` (3 to 5 short plain bullets):** One concrete fact per bullet in plain conversational English. Never use bold slogan titles on bullets or clipped telegraphic fragments. Be honest about real UI state (for example, if something is currently admin-only or has no review screen yet).
5. **Business-rule bridge (ONLY when the fix changed a business rule or workflow):** If the fix changed a product rule (automatic vs manual, permissions, payee type, onboarding) and needs Kermit's call inside this same email, add a plain bold topic title in normal font (no `<hr>`, no `1A/1B` multiple-choice menus) followed by `/email-decision`'s exact 2-paragraph structure: Paragraph 1 states what is live right now (honest about any missing UI), blank line, Paragraph 2 states what Joao recommends and why in first person. For multi-decision alignment, keep the postmortem purely on the fix and send a separate `/email-decision` email.

## Audience & Voice Rules (Mandatory)

- **First-person human voice (from `write-like-human`, `writing-rules/RULES.md`, and `write-blog-post/references/structure.md`):**
  - **`first-person`, `take-a-side`, `commit-to-a-verdict`:** write in first person (`I fixed`, `I deployed`, `I cleaned up`, `I think we should`) as an equal, starting from Joao's own concrete facts and numbers rather than generic AI prose.
  - **Prose over templates (`lists-only-for-data`, `no-template`):** explain the root cause in plain prose (no bold-slogan bullets, no clipped telegraphic fragments, no mirrored section templates, no redundant recap tables).
  - **`pace of revelation` and `varied-rhythm`:** every sentence moves the reader forward (zero filler or repetition), mix short and medium sentences (avoid 35+ word run-ons), and use natural parentheses for quick inline context.
  - **Anchor to shared product context and real UI state:** reference patterns Kermit already knows when relevant, and verify real UI screens before describing anything as manual.
  - **Zero dev/ops or tracker noise:** never mention Linear/Jira ticket numbers (`BID-XXXX`) unless asked, and never mention git branches, commit hashes, migration numbers, SQL table or column names, CI pipelines, ECS task revisions, or internal file paths.
  - **Hard bans (`writing-rules` `cli.ts` + `measure_voice.py` + `judge.ts`):** zero em/en dashes, zero semicolons, zero inline colons inside sentences (colons only on standalone lead-ins right before a bullet list like `What changed:`), zero contrast frames ("not X, it's Y"), zero abstract triads, zero trailing gerunds or `, which` explainers, and zero inflated AI words (`seamless`, `robust`, `leverage`).
- **Always run `writing-rules`:**
  - Save the combined plain-text lint copy (`resolution` lines + body text, stripping `## `, `---`, and `**`, **keeping** `- ` list bullets) to `<scratch>/postmortem-email-lint.txt` and run:
    ```bash
    node /home/jpster/.agents/skills/writing-rules/scripts/cli.ts <scratch>/postmortem-email-lint.txt
    ```
  - Iterate until `PASS (0 error(s), 0 warning(s))`.
  - Run `python3 /home/jpster/.agents/skills/writing-rules/scripts/measure_voice.py <scratch>/postmortem-email-lint.txt` and the AI judge (`writing-rules/scripts/judge.ts`) until all checks pass.

## Subject Format (Mandatory)

Always follow this exact structure so every postmortem is searchable and unmistakable in Gmail:

```text
[POSTMORTEM] <Area or System> - <Short Incident Title>
```

Rules:
- Always start with `[POSTMORTEM] ` (exact uppercase tag).
- `<Area or System>`: concise product or infrastructure area (e.g., `Vendor Access`, `Intercom Video`, `ACH Payouts`, `Email Ingestion`).
- `<Short Incident Title>`: clear plain-English summary of what happened and that it is fixed (max ~8 words).
- No colons and no ticket IDs inside the subject line.

Examples:
- `[POSTMORTEM] Vendor Access - Property Manager Lockout and Email Ingestion Fix`
- `[POSTMORTEM] Intercom Video - Dropped Calls on Cellular Networks`
- `[POSTMORTEM] ACH Payouts - Delayed Settlement Notification on Retry`

## Workflow

1. **Gather verified facts first:** Confirm from production status, logs, or cleanup verification that the fix is actually live and affected accounts are restored before writing. Verify real UI screens before writing "manual". Never invent numbers, counts, or timelines.
2. **Draft & lint the email copy:**
   - Write the resolution lines (1 to 2 crisp sentences) for `resolution` in the JSON spec and the main plain-text body (`**What happened**` + `What changed:` + optional `---` decision block; no greeting, no CTA, no sign-off) to `<artifactDir>/scratch/postmortem-email-body.txt`.
   - Write the combined lint copy (`resolution` + body, preserving `- ` bullets) to `<artifactDir>/scratch/postmortem-email-lint.txt` and run `cli.ts`, `measure_voice.py`, and `judge.ts` until `0 error(s), 0 warning(s)` and `PASS`.
3. **Generate the Copy-Ready Gmail HTML Draft (and Orca Inline Visual):**
   - Write a JSON spec file `<artifactDir>/scratch/postmortem-email-spec.json`:
     ```json
     {
       "subject": "[POSTMORTEM] Vendor Access - Property Manager Lockout and Email Ingestion Fix",
       "resolution": [
         "I fixed the bug that locked Dominique out and deployed the fix to production. Blue Leaf Management is back to working normally and the data cleanup is done."
       ],
       "body_txt": "/abs/path/to/postmortem-email-body.txt",
       "out_dir": "/abs/path/to/scratch/postmortem-email"
     }
     ```
   - Run the bundled generator:
     ```bash
     python3 /home/jpster/.agents/skills/email-postmortem/scripts/build-postmortem-email.py --spec <artifactDir>/scratch/postmortem-email-spec.json
     ```
   - When `ORCA_CHAT_SCRATCH_DIR` is set (running inside Orca), the generator automatically writes a unique theme-aware inline HTML visual into `ORCA_CHAT_SCRATCH_DIR` (following `/opt/Orca/resources/native-chat-visuals/skills/orca-chat-visuals/SKILL.md`) and prints `ORCA_VISUAL: ::orca-visual{file="..." title="..."}`.
4. **Deliver to the user (inline in Orca when available, browser fallback otherwise):**
   - **Inside Orca (`ORCA_VISUAL:` printed):** Put the exact `::orca-visual{file="..." title="..."}` directive on its own line in your reply (outside any code block) so the full Gmail preview plus **Copy subject** and **Copy formatted email** buttons render directly inside the chat.
   - **Outside Orca (no `ORCA_CHAT_SCRATCH_DIR`):** Output the clickable `file://` link to `email-draft.html`.
   - Do **NOT** paste the raw Subject line or email body as markdown/text in chat unless the user asks to see it as text. Keep any accompanying note to one short line.
