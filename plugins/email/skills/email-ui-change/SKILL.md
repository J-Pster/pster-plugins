---
name: email-ui-change
description: "Builds a concise, peer-to-peer before-and-after UI/UX change email in English for a co-founder (Kermit), using BLUF + Minto Pyramid + Smart Brevity with a bold CTA up front, no sign-off, side-by-side Before/After PNG comparisons, rendered inline directly in Orca chat (with a local copy-ready Gmail HTML draft page for one-click copy with embedded images), always using the [DESIGN CHANGE] subject format and linted through write-like-human and writing-rules. Use when the user asks for an email showing UI before/after changes, e.g. \"/email-ui-change\", \"manda o antes e depois pro meu socio\", \"email de mudanca de UI\", \"email pro Kermit com os prints\", \"design change email\", \"before and after email\"."
---

# Email UI Change (`/email-ui-change`)

Produces a sharp, executive-grade **Before / After** design-change email for a technical co-founder (Kermit), built on **BLUF (Bottom Line Up Front)**, the **Minto Pyramid Principle**, and **Smart Brevity**, complete with side-by-side comparison PNGs and a local HTML draft page that pastes cleanly into Gmail in one click.

## Executive Structure (BLUF + Minto Pyramid + Smart Brevity)

Never bury the lede or build up chronologically. Put the decision, ask, and core change in the first 3 seconds:

1. **No greeting:** Never open with `Hi Kermit,`, `Hi <name>,`, `Hey`, or any pleasantry. Start immediately on line 1 with the BLUF.
2. **BLUF (1 to 2 sentences):** What changed and the single outcome it targets, right at the top.
3. **Bold CTA right up front (1 line, bolded with `**...**`):** Placed immediately under the BLUF so the reader knows the exact action before scrolling. Default CTA:
   ```text
   **Tell me what you think and reply to this email.**
   ```
   (Adjust only when the user asks for a different deadline or specific decision.)
4. **Images only (no `Change reasons:` lists):** Show the side-by-side **Before / After** comparison images cleanly under the CTA, one per changed screen. Do **NOT** add `Change reasons:` bullet lists or text commentary under the images, let the Before/After visuals speak for themselves.
5. **No sign-off:** Do **NOT** end with `Best, Joao`, `Thanks, Joao`, `Regards`, or a closing restatement. End cleanly after the last image.

## Audience & Voice Rules (Mandatory)

- **First-person human voice (from `write-like-human`, `writing-rules/RULES.md`, and `write-blog-post/references/structure.md`):**
  - **`first-person` and directness:** write in first person (`I cleaned up`, `I moved`) as an equal to a technical co-founder. Never lecture, explain basic UX concepts, or pad.
  - **Build from real details, not fluff (`pace of revelation`, `varied-rhythm`, `no-template`):** every sentence moves the reader forward (zero repetition, zero filler, avoid 35+ word run-ons, no bold-slogan bullets, no clipped telegraphic fragments, no abstract triads, no trailing gerunds or `, which` explainers).
  - **No repo/dev noise:** talk about screens, controls, layout, and user flows, never git branches, commits, file paths, ticket IDs unless asked, or CI.
- **Always apply `write-like-human` and pass `writing-rules`:**
  - Save the plain-text body (without the Subject line) to `<scratch>/email-body.txt` and run:
    ```bash
    node /home/jpster/.agents/skills/writing-rules/scripts/cli.ts <scratch>/email-body.txt
    python3 /home/jpster/.agents/skills/writing-rules/scripts/measure_voice.py <scratch>/email-body.txt
    ```
  - Iterate until `PASS (0 error(s), 0 warning(s))`.
  - Zero em/en dashes, zero semicolons, zero inline colons inside sentences, zero AI hype words (`seamless`, `robust`, `leverage`), zero contrast frames ("not X, it's Y").

## Subject Format (Mandatory)

Always follow this exact structure so every design change is searchable and unambiguous in Gmail:

```text
[DESIGN CHANGE] <Platform> - <Role or Area> - <Exact Screen(s)>
```

Rules:
- Always start with `[DESIGN CHANGE] ` (exact uppercase tag).
- `<Platform>`: `Mobile`, `Web`, or `Mobile & Web`.
- `<Role or Area>`: the specific persona or module (e.g., `Front Desk`, `Resident`, `Vendor`, `Board`, `Admin Dashboard`, `Accounting`).
- `<Exact Screen(s)>`: the exact screen or modal names changed, comma-separated (keep concise, max ~3 to 4 names).
- No colons inside the subject line.

Examples:
- `[DESIGN CHANGE] Mobile - Front Desk - Home, Request Details, Report Detail`
- `[DESIGN CHANGE] Web - Admin Dashboard - Role Permissions Panel`
- `[DESIGN CHANGE] Mobile - Resident - Packages List, Package Detail`

## Workflow

1. **Gather Before & After screenshots:**
   - Capture or locate matching `before` and `after` PNGs for every changed screen (use `adb exec-out screencap -p` for mobile or browser screenshots for web).
   - For mobile dev-login captures that have a top OS status bar + amber `Signed in as` banner, set `crop_top_pct: 0.095` in the spec so the comparison images look clean. For web captures, set `crop_top_pct: 0`.
2. **Draft & lint the email copy:**
   - Write the top intro (`BLUF` + bold CTA, no greeting, no sign-off, no `Change reasons:`) to `<artifactDir>/scratch/email-body.txt` and run `node /home/jpster/.agents/skills/writing-rules/scripts/cli.ts <artifactDir>/scratch/email-body.txt` until `PASS (0 error(s), 0 warning(s))`.
3. **Generate side-by-side PNGs + Local Gmail HTML Draft:**
   - Write a JSON spec file `<artifactDir>/scratch/email-spec.json`:
     ```json
     {
       "subject": "[DESIGN CHANGE] Mobile - Front Desk - Home, Request Details, Report Detail",
       "body_txt": "/abs/path/to/email-body.txt",
       "out_dir": "/abs/path/to/scratch/email-assets",
       "pairs": [
         {
           "before": "/abs/path/to/before.png",
           "after": "/abs/path/to/after.png",
           "out_name": "01-home-top.png",
           "title": "Front Desk Dashboard (Home)",
           "crop_top_pct": 0.095
         }
       ]
     }
     ```
   - Run the bundled generator:
     ```bash
     python3 /home/jpster/.agents/skills/email-ui-change/scripts/build-email-draft.py --spec <artifactDir>/scratch/email-spec.json
     ```
   - **Gmail 20 MB budget & lossless-sharp UI compression (built-in):** `build-email-draft.py` automatically compresses every comparison image as adaptive **PNG-8 (256 colors, no dither, `optimize=True`, `compress_level=9`)** (keeping sharp UI text with zero JPEG ringing artifacts and typically cutting size by 50 to 75%), accounts for the ~33% Base64 MIME overhead, and automatically steps down resolution/palette only if the combined MIME payload would exceed **20 MB** (fails loudly if even minimum tier would exceed Gmail's limit).
   - Visually inspect at least one generated comparison PNG with `read_file` to verify cropping, sharpness, and alignment.
   - When `ORCA_CHAT_SCRATCH_DIR` is set (running inside Orca), `build-email-draft.py` automatically copies the generated comparison PNGs into `ORCA_CHAT_SCRATCH_DIR`, writes a clean script-free inline visual HTML referencing those PNGs by relative path (per `/opt/Orca/resources/native-chat-visuals/skills/orca-chat-visuals/SKILL.md`), and prints `ORCA_VISUAL: ::orca-visual{file="..." title="..."}` alongside `HTML: <out_dir>/email-draft.html`.
4. **Deliver to the user (inline in Orca + browser copy link):**
   - **Inside Orca (`ORCA_VISUAL:` printed):** Put the exact `::orca-visual{file="..." title="..."}` directive on its own line in your reply (outside any code block) so the full Before/After preview renders directly in chat, plus a 1-line clickable `file://` link to `email-draft.html` below it for one-click Copy-with-embedded-images into Gmail (Orca disables `<script>` on inline visuals that reference local images).
   - **Outside Orca (no `ORCA_CHAT_SCRATCH_DIR`):** Output **ONLY** the clickable `file://` link to `email-draft.html`.
   - Do **NOT** paste the Subject line, email body, or long PNG lists in chat (only share individual PNG links if the user asks). Keep the reply to one or two lines.
