# Code Comments Hygiene

Deterministic code-comment hygiene and AI-slop elimination for codebases written by humans and AI agents.

Instead of asking an LLM to prose-read whole repositories and guess which comments look noisy, this plugin treats comment hygiene as a closed-universe set-difference problem:

```text
AllComments = KEEP_DETERMINISTIC U REMOVE_DETERMINISTIC U AMBIGUOUS_RESIDUAL
Gap = UnresolvedRemove \ Allowlist(with evidence) \ Baseline = 0
```

Every edit is guarded by a SHA-256 semantic-equivalence proof (structural AST digest for TS/TSX/JS/JSX; normalized non-comment token digest for CSS/SCSS/HTML/Python/Bash/HCL/SQL) so removing comment slop can never silently change runtime behavior.

## Skills

- `code-comments`: Operational workflow, B1-B10 vs G1-G8 comment taxonomy, 4 Decision Tests, zero-dependency Node 22+ CLI (`scan`, `check`, `fix`, `verify-diff`, `shard`), parallel worker adjudication brief for `AMBIGUOUS_RESIDUAL` shards, and CI ratchet gate setup.

## Supported Languages

TypeScript (`.ts`, `.tsx`), JavaScript (`.js`, `.jsx`, `.mjs`, `.cjs`), CSS/SCSS, HTML, Python, Bash/Shell, HCL/Terraform, and SQL. Automatically uses the target repository's installed `typescript` compiler when available.
