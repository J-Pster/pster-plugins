---
name: email-decision
description: "Builds a short, genuinely human, first-person technical or product decision email in English for a co-founder (Kermit), styled in plain normal Gmail font with simple bold topic titles, zero divider lines, zero multiple-choice menus, zero greeting/CTA/sign-off, stating what Joao recommends and why straight from his own words, strictly following write-like-human and writing-rules, hardened through a mandatory 3-round, 3-reviewer editorial gate, and rendered inline directly inside Orca chat with one-click Gmail copy. Use when the user asks for an email to align on any technical, product, business-rule, or architecture decision, e.g. \"/email-decision\", \"email de decisao\", \"email pro Kermit sobre a decisao\", \"decision email\", \"manda a decisao por email\", \"email de reflexao\", \"decisao de regra de negocio\", \"alinhar regra de negocio com meu socio\"."
---

# Email Decision (`/email-decision`)

Produces a short, direct, first-person **decision email** for a technical co-founder (Kermit) that reads and looks 100% like Joao typed it himself in Gmail. Renders directly inline inside Orca chat with one-click copy buttons (with local HTML browser fallback outside Orca).

## Why This Format Works (Kermit Rule)

Kermit immediately spots and rejects AI-formatted emails (oversized headings, horizontal divider lines, multiple-choice `1A/1B/1C/1D/1E` menus, `TL;DR` boxes, pros/cons bullet lists, and CTAs). He wants to hear **what Joao would do and why**, in plain normal Gmail text, written like a real person talking to his co-founder.

## Core Rules (Mandatory)

1. **Plain normal Gmail font only:** Every line uses normal email font size. Put each decision topic in **bold** on its own line (`**Unknown invoice senders**`) using the exact same font size as the body. **Never** use oversized headings (`<h1>`/`<h2>`), **never** use horizontal divider lines (`---` / `<hr>`), **never** use callout boxes (`TL;DR`), and **never** use tables.
2. **State the problem/current state, line break, then what Joao recommends and why (no multiple-choice menus):**
   - For each decision (new thread / first-touch email), write the bold topic title followed by **2 short natural paragraphs separated by a blank line** (~70 to 110 words per decision):
     - **Paragraph 1 (problem & current state):** what used to happen, what went wrong, and what is live right now (honest about any missing UI or admin-only screen).
     - **Paragraph 2 (recommendation & why, after a blank line):** what I recommend we do next and why, in first person.
   - For a direct thread reply where Kermit already knows the context, 1 short paragraph per bold topic (just recommendation & why) is enough.
   - **Never** dump a multiple-choice survey (`1A / 1B / 1C / 1D / 1E`) or a `Now we need to decide:` menu. Own a clear recommendation (per `write-like-human` rule `take-a-side` and `commit-to-a-verdict`).
   - If Joao hasn't told you his own recommendation and reasoning yet, **ask him briefly first** (just like `write-like-human` Step 3) instead of inventing options on his behalf. Build directly around his own words and thinking.
3. **First-person human voice (from `write-like-human`, `writing-rules/RULES.md`, and `write-blog-post/references/structure.md`):**
   - **`first-person`, `take-a-side`, `commit-to-a-verdict`:** write in first person (`I already turned off`, `I think we should`, `I'd keep`, `I added`) and own a clear position instead of handing off a neutral menu.
   - **Build from Joao's own words and real numbers:** keep his concrete reasoning (`100 to 200 items`, `semi-automatically`) instead of inventing generic AI justifications.
   - **Prose over templates (`lists-only-for-data`, `no-template`):** explanations and arguments go in plain paragraphs, never bold-slogan bullets, `TL;DR` boxes, or mirrored identical paragraphs across sections.
   - **`pace of revelation` and `varied-rhythm`:** every sentence moves the reader forward (zero repetition, zero filler), mix short and medium sentences (avoid 35+ word run-ons), and use natural parentheses for quick inline context.
   - **Hard bans (`writing-rules` `cli.ts` + `measure_voice.py` + `judge.ts`):** zero em/en dashes, zero semicolons, zero inline colons inside sentences, zero contrast frames ("not X, it's Y"), zero abstract triads ("simple, easy, and ..."), zero trailing gerunds or `, which` explainers, zero inflated AI words (`seamless`, `robust`, `leverage`).
4. **No greeting, no CTA, no sign-off, and no meta-intro:** Never open with `Hi Kermit,`, never add a `Note:`/`TL;DR`/CTA line, never announce counts ("Two things..."), and never end with `Best, Joao` or `Thanks`. Jump straight into the first bold topic title.
5. **Tight length:** ~60 to 100 words per decision (~130 to 200 words total for 2 decisions). Readable in under 30 seconds on a phone.
6. **Zero dev/ops or tracker noise:** Never mention Linear/Jira ticket numbers (`BID-XXXX`) unless the user explicitly asks. Never mention git branches, commit hashes, migration numbers, SQL table or column names, CI jobs, or internal file paths.
7. **Anchor to real UI state and shared context:** Verify what actually exists in the UI before mentioning it, and reference patterns Kermit already knows when helpful.
8. **Optional Q&A block (Technical Mode only):** Only when Kermit explicitly asked specific technical questions in the thread, add a plain bold title (`**Answers to your questions**`) and answer each question in 1 to 2 plain conversational sentences (no bold-labeled bullets, no `<hr>`).

## Gold Example (first-touch email)

```text
**Unknown invoice senders**

We used to auto-create a vendor contact whenever an invoice arrived from an unknown email. That attached unrelated people to vendors, so I turned it off for now. Invoices still go through fine, and unrecognized senders sit in a queue with no review screen yet.

I think we should build that review screen first and go through 100 to 200 items manually. Once we have that data, I can tune auto-create and run it semi-automatically.

**Management company payees**

HOAs used to add management companies as regular vendors just to pay them, so outside senders could get attached as contacts. I added a billing-only Management Company vendor type (the same pattern you built for Utility and Government) so payments work with no vendor contacts. Right now we link them in the admin dashboard.

I'd keep that billing-only type and add a place in the management company dashboard where they can create or edit their own billing-only vendor if they want to receive payments. It's simpler for them and keeps outside contacts out of it.
```

## Subject Format

- **New thread:** `[DECISION] <Area or System> - <Short Plain Topic>` (no colons, no ticket IDs).
- **Reply to an existing thread:** Leave `"subject": ""` in the JSON spec (the preview toolbar omits `Copy subject` and shows only `Copy formatted email`).

## Mandatory 3-Round, 3-Reviewer Gate

Before rendering the final draft, run **3 review rounds** with **3 fresh-context fast-tier reviewers** (`flash` in Antigravity, `haiku`/`sonnet` in Claude Code, `gpt-5.4-mini` in Codex) in parallel:

1. **Reviewer 1 - Substance & Ownership Auditor:** Checks that every decision actually states Joao's concrete recommendation and his real "why" (no hedging, no pushed-back survey menus, no invented opinions Joao did not state).
2. **Reviewer 2 - Accuracy & Blind-Spot Check:** Checks that all product/UI facts match reality (no fake UI claims, no missing critical nuance that would trigger a "what do you mean?" reply).
3. **Reviewer 3 - Anti-AI Human Voice & Brevity Critic:** Hunts ANY tell that could make Kermit suspect AI (template phrasing, corporate cadence, overly polished parallel sentences, triads, filler, bloat, formatting tells like headings/dividers/menus). Ensures it reads 100% like a founder typing directly in Gmail (~60 to 100 words per decision).

Run Round 1 (substance & voice) -> Round 2 (tighten & de-AI) -> Round 3 (final sign-off + `writing-rules` `cli.ts`, `measure_voice.py`, and `judge.ts` until `0 error(s), 0 warning(s)` and `PASS`).

## Workflow

1. **Gather Joao's real take first:** Confirm his recommendation and his "why" for each decision (ask briefly if he hasn't stated them yet). Verify real UI/codebase facts.
2. **Draft & run the 3-round, 3-reviewer gate + `writing-rules`:**
   - Write Draft v1 to `<artifactDir>/scratch/decision-email/body.txt` (plain normal-font bold topic titles, first-person prose, zero `<hr>`, zero `1A/1B` menus, zero greeting/CTA/sign-off).
   - Strip `**` into `lint.txt` and run:
     ```bash
     node /home/jpster/.agents/skills/writing-rules/scripts/cli.ts <scratch>/lint.txt
     python3 /home/jpster/.agents/skills/writing-rules/scripts/measure_voice.py <scratch>/lint.txt
     node /home/jpster/.agents/skills/writing-rules/scripts/judge.ts <scratch>/lint.txt
     ```
   - Iterate through all 3 reviewer rounds until 3/3 `SIGN-OFF`, `0 error(s), 0 warning(s)`, and `PASS` on every judge check.
3. **Render the Inline Orca Visual (and browser fallback):**
   - Write `<artifactDir>/scratch/decision-email/spec.json`:
     ```json
     {
       "subject": "",
       "title": "Reply to Kermit",
       "body_txt": "/abs/path/to/decision-email/body.txt",
       "out_dir": "/abs/path/to/scratch/decision-email"
     }
     ```
   - Run:
     ```bash
     python3 /home/jpster/.agents/skills/email-decision/scripts/build-decision-email.py --spec <artifactDir>/scratch/decision-email/spec.json
     ```
4. **Deliver inline in Orca:**
   - Put the printed `::orca-visual{file="..." title="..."}` on its own line (outside any code block). Outside Orca, output the clickable `file://` link to `email-draft.html`.
   - Do **NOT** duplicate the raw email body in chat unless asked.
