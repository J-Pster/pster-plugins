---
name: email-any
description: "Drafts any kind of human-sounding email in the language, tone, and structure the user asks for (reply, follow-up, customer email, vendor note, partner update, scheduling, or free-form message), always written and linted through write-like-human and writing-rules, and rendered inline directly inside Orca chat with one-click Copy buttons for Gmail (with local HTML browser fallback). Use whenever the user asks to write or reply to a general email that does not fit email-decision, email-postmortem, or email-ui-change, e.g. \"/email-any\", \"escreve um email\", \"responde esse email\", \"faz um email pra mim\", \"email qualquer\", \"write an email\", \"draft an email reply\"."
---

# Email Any (`/email-any`)

Drafts **any kind of email** (reply, follow-up, update, customer or vendor message, partner note, intro, or custom layout) that sounds genuinely written by a human and renders **directly inline inside Orca chat** with one-click Gmail copy buttons (plus a local browser HTML fallback outside Orca).

Use `/email-decision`, `/email-postmortem`, or `/email-ui-change` when the email specifically matches one of those workflows; use `/email-any` for everything else.

## Core Principles

1. **Adapt to whatever structure the user wants:** Never force a rigid template (`TL;DR`, `Before/After`, `1A/1B`, or forced headings) unless the user asks for it. A 3-line reply stays 3 plain lines; a structured update uses clean headings and bullets only where they help.
2. **Match the recipient, language, and register:**
   - Write in whatever language the email needs (English, Portuguese, Spanish).
   - **Co-founder / internal peer (e.g., Kermit):** Direct, short, zero fluff; skip greetings, CTAs, and sign-offs unless asked.
   - **External recipient (customer, vendor, partner, support):** Natural, polite, clear, and still human; include a simple greeting and sign-off only when natural for that recipient.
   - **Reply to an existing thread:** Omit `subject` in the spec (or set `"subject": ""`) if no new subject line is needed, so the preview toolbar shows only **Copy formatted email**.
3. **Never invent facts or pad:** Stick strictly to real details the user gave or verified from the codebase/thread. If an essential detail is missing (recipient, date, key fact), ask briefly before drafting instead of inventing placeholders.
4. **Zero dev/ops or tracker noise unless asked:** Never drop Linear/Jira IDs (`BID-XXXX`), commit hashes, internal file paths, or SQL table names unless the user asked to include them.

## Voice & Writing Rules (Mandatory)

Always follow `write-like-human`, `writing-rules/RULES.md`, and `write-blog-post/references/structure.md` before rendering:

1. **First-person human voice & conviction (`first-person`, `take-a-side`, `commit-to-a-verdict`):** write in first person (`I`, `eu`) when speaking as Joao, build directly from his own words and real numbers, and state a clear take instead of hedging or dumping neutral AI options.
2. **Prose over templates (`lists-only-for-data`, `no-template`, `pace of revelation`, `varied-rhythm`):** explanations flow in plain paragraphs (no bold-slogan bullets, no clipped telegraphic fragments, no mirrored identical paragraphs, no `TL;DR` filler); every sentence moves the reader forward, mixes short and medium lengths (avoid 35+ word run-ons), and uses natural parentheses for quick inline context.
3. **Lint & voice check loop:** save a plain-text lint copy of the email body (strip `## `, `---`, and `**`, **keeping** `- ` list bullets so colons before lists pass) to `<scratch>/any-email-lint.txt` and run:
   ```bash
   node /home/jpster/.agents/skills/writing-rules/scripts/cli.ts <scratch>/any-email-lint.txt
   python3 /home/jpster/.agents/skills/writing-rules/scripts/measure_voice.py <scratch>/any-email-lint.txt
   ```
   Iterate until `PASS (0 error(s), 0 warning(s))` and clean rhythm metrics.
4. **AI judge:** run `writing-rules/scripts/judge.ts` (using `--emit-prompt` + a fast-tier subagent + `--verdict` when `claude -p` is unavailable) on multi-paragraph emails until every applicable check passes.
5. **Hard bans (`RULES.md`):**
   - Zero em dashes, zero en dashes, zero semicolons, zero inline colons inside sentences (colons only on standalone lead-ins right before a bullet list).
   - Zero AI tics, hype adjectives (`seamless`, `robust`, `leverage`), corporate fluff, contrast frames ("it's not X, it's Y"), abstract triads ("simple, easy, and ..."), trailing gerunds or `, which` explainers.

## Supported Formatting in `body_txt`

`build-any-email.py` turns simple plain text into clean Gmail-safe HTML:

- Blank line = new paragraph
- `## Heading` = clear `18px` bold heading
- `---` = subtle horizontal divider
- `- item` = clean bullet list
- `**bold**` = bold inline text (use sparingly; never bold slogan prefixes)
- Optional `callout` in JSON spec (`{"label": "...", "lines": ["..."], "tone": "blue|green|amber"}`) only if the user specifically asks for a highlighted box.
- Optional `images` in JSON spec (`[{"path": "/abs/img.png", "title": "..."}]`) if screenshots are included.

## Workflow

1. **Clarify only what is missing:** Confirm recipient/tone, language, and key facts if unclear.
2. **Draft & lint:**
   - Write the email body to `<artifactDir>/scratch/any-email/body.txt`.
   - Write the lint copy to `<artifactDir>/scratch/any-email/lint.txt` and run `writing-rules` (`cli.ts`, `measure_voice.py`, and `judge.ts` for multi-paragraph emails) until `0 error(s), 0 warning(s)` and `PASS`.
3. **Build the Gmail HTML Draft + Orca Inline Visual:**
   - Write `<artifactDir>/scratch/any-email/spec.json`:
     ```json
     {
       "subject": "Optional subject line (leave empty string for replies)",
       "title": "Optional short label shown in Orca visual header",
       "body_txt": "/abs/path/to/any-email/body.txt",
       "out_dir": "/abs/path/to/scratch/any-email"
     }
     ```
   - Run the bundled generator:
     ```bash
     python3 /home/jpster/.agents/skills/email-any/scripts/build-any-email.py --spec <artifactDir>/scratch/any-email/spec.json
     ```
   - When `ORCA_CHAT_SCRATCH_DIR` is set (running inside Orca), the generator automatically writes a unique theme-aware inline HTML visual into `ORCA_CHAT_SCRATCH_DIR` (following `/opt/Orca/resources/native-chat-visuals/skills/orca-chat-visuals/SKILL.md`: full-width, no outer side padding or border, no `100vh`, Orca theme tokens on the toolbar with a crisp white Gmail canvas for dark-on-white clipboard copy) and prints `ORCA_VISUAL: ::orca-visual{file="..." title="..."}`.
4. **Deliver to the user:**
   - **Inside Orca (`ORCA_VISUAL:` printed):** Put the exact `::orca-visual{file="..." title="..."}` directive on its own line in your reply (outside any code block) so the full email preview + Copy button(s) render directly in chat. If local images were included (where Orca disables `<script>`), also include a 1-line clickable `file://` link to `email-draft.html` below it for one-click Copy-with-images in a browser.
   - **Outside Orca (no `ORCA_CHAT_SCRATCH_DIR`):** Output the clickable `file://` link to `email-draft.html`.
   - Do **NOT** paste the raw email body as duplicate chat text unless the user asks for plain text in chat. Keep any accompanying note to one short line.
