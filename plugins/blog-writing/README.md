# blog-writing

An AI coding agent plugin (Agent Skills format) for writing, republishing and testing blog posts. It interviews the author, drafts the post, reviews it for structure, SEO and AI-writing patterns, and checks every text against a catalog of writing rules with a deterministic lint and an AI judge. The texts it writes and checks can be in Portuguese, English or Spanish.

This plugin encodes João's personal style for his blog, [joaopster.com](https://joaopster.com), and the republish skill targets his accounts (TabNews, Dev.to, LinkedIn, Instagram). If you want to use it for your own writing, fork it and adapt the rule catalog, the paths and the platforms.

## Skills

| Skill | Command | What it does |
|---|---|---|
| `write-blog-post` | `/blog-writing:write-blog-post` | Interviews the author, writes, reviews (SEO, structure, AI patterns) and publishes the post in PT, EN and ES. |
| `republish-blog-post` | `/blog-writing:republish-blog-post` | Takes a published post and generates the LinkedIn and Instagram carousel, the LinkedIn and Instagram copy, TabNews and Dev.to posts and the short posts (X and Bluesky in English), and after approval builds the site's syndication file, which a GitHub Action publishes. |
| `write-like-human` | `/blog-writing:write-like-human` | Writes, rewrites or reviews any text (email, message, social post, README, letter, page copy) with the same rules and tests as the blog, plus the process that makes text human: check the facts, interview for concrete detail, outline, write in the author's voice, lint and judge in a loop. |
| `writing-rules` | `/blog-writing:writing-rules` | The catalog of good and bad text (`RULES.md`) used by the skills above, and the tests that prove each rule (deterministic lint and AI judge), with a baseline that only shrinks. Turns a correction by the author into a new rule. |

The first two run at the root of the blog repository (an Astro site with posts in `src/content/blog/`). The other two run in any project.

## Install

```bash
# Any supported AI agent (Codex, Antigravity, Claude Code, Cursor, Copilot, etc.)
npx skills add J-Pster/pster-plugins
```

Or via Claude Code plugin marketplace:

```
/plugin marketplace add J-Pster/pster-plugins
/plugin install blog-writing@pster-plugins
```

## Requirements

- Optional: the `humanizer` plugin. The writing skills run it as an extra review pass when it is installed.

- Node 22.18 or newer: the scripts are TypeScript run directly by Node (type stripping), with no dependencies.
- Python 3 for `measure_voice.py`.
- The `claude` CLI, logged in, for the AI judge (`judge.ts` calls `claude -p`).

## How the rules work

- **Catalog.** `skills/writing-rules/scripts/catalog.ts` is the single source of truth. Each rule has an id, a one-sentence rule, bad and good examples, the languages it applies to and how it is tested. It is rendered to `skills/writing-rules/RULES.md` by `node scripts/generate-rules-md.ts`, and the writing skills read that table.
- **Lint.** `scripts/rules.ts` holds regex rules, each tied to a catalog rule. `scripts/cli.ts` runs them and exits with code 1 on errors. The plugin hook (`hooks/hooks.json`) runs the lint after every Write or Edit in `src/content/blog/**` and `republish/**` and sends the report back to the AI.
- **Judge.** `scripts/judge.ts` asks Claude binary questions about what a regex cannot see (BLUF title, narration, filler, voice, fidelity to the source post) and returns a critique with the exact excerpt.
- **Manual.** Rules no tool can check (rhythm, translation quality) say how to check them by reading.
- **Baseline.** Violations in posts published before a rule existed are frozen in `.claude/prose-lint-baseline.json`. The count can only shrink.

## Tests

```
cd skills/writing-rules/scripts
node --test *.test.ts
```

The tests fail if a lint rule or judge check is missing from the catalog, if a rule's bad example passes or its good example fails, or if `RULES.md` is out of date.

## License

MIT
