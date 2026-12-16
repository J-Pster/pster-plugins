# Skill Catalog Budget Triage (Fixing 60–100+ Skill Overflow)

## Why Skills Get Silently Dropped

Every auto-discoverable skill injects its `name` and `description` (L1 metadata) into the system prompt on every turn. Harnesses enforce a tight budget (~1%–2% of context, roughly **12,000–15,000 characters** or **~40–60 concise skills**). Once exceeded:
- Excess skills are **silently excluded** from the prompt.
- Remaining skills suffer higher routing collisions (compounding the ~56% skill non-invocation rate observed by Vercel, 2026).

---

## 5-Step Triage Playbook

Run `node "${CLAUDE_SKILL_DIR}/scripts/garden-lint.mjs" --skills --json` first to get exact counts, character totals, and offender rankings.

### Step 1: Evict Repo-Specific Skills from Global Home
- Audit `~/.agents/skills/` (and `~/.claude/skills/`, `~/.gemini/config/skills/`).
- Any skill tied to a single company, repo, database, AWS account, or product (e.g. `bidchex-*`, `db-prod-*`, `aws-deploy-*`, `ops-intercom-*`) does **not** belong in global home.
- **Action:** Move it into that repository's `.agents/skills/` (or `.claude/skills/`) so it only consumes budget when working inside that repo.

### Step 2: Mark Manual / Side-Effect Skills `disable-model-invocation: true`
- Skills that deploy, publish, send emails, open PRs, mutate production, or run only when explicitly invoked by the user should NOT sit in auto-discovery.
- **Action:** Add `disable-model-invocation: true` to YAML frontmatter. They remain 100% callable via `/skill-name` or `$skill-name` while consuming **0 auto-discovery budget**.

### Step 3: Compress Descriptions to ≤130 Characters
- Spec allows up to 1,024 chars, which encourages 700-char walls of trigger phrases. 20 verbose descriptions alone blow the entire 15,000-char catalog budget.
- **Action:** Rewrite descriptions to **≤130 chars**: `<Verb> <object> for <scope>; <top 2–3 triggers>.` Keep long trigger lists and examples inside `SKILL.md` body (L2), not frontmatter (L1).

### Step 4: Collapse Flat Skill Clusters into Domain Routers
- Example: 6 separate skills (`email-any`, `email-decision`, `email-postmortem`, `email-ui-change`, `email-bulletin`, `email-pitch`) burn 6 L1 slots and collide on "write an email".
- **Action:** Merge cohesive families into **1 domain-router skill** (`email/SKILL.md`, <250 lines) that loads `references/<type>.md` (L3) strictly for the chosen mode.
- Target healthy global catalog: **≤25–35 active auto-discoverable skills** totaling **<6,000 chars**.

### Step 5: Bridge Mission-Critical Workflows with a Passive Routing Table
- For the 3–8 workflows you rely on every week (e.g., `plan-phased`, `plan-execute`, `gardening`), add a 1-line passive trigger inside `~/.agents/AGENTS.md` or repo `AGENTS.md` so models never fall into the 56% non-invocation trap.

---

## Healthy Budget Targets

| Metric | Healthy | Warning | Critical (Truncation Risk) |
|---|---|---|---|
| Active auto-discoverable skills | ≤35 | 36–55 | >55 |
| Total `name + description` chars | ≤8,000 | 8,001–12,000 | >12,000 |
| Single skill `description` length | ≤130 chars | 131–300 chars | >300 chars (spec max 1,024) |
| Single `SKILL.md` body lines | ≤250 lines | 251–500 lines | >500 lines |
