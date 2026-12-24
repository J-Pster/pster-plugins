# Worker prompt contract

A subagent starts cold: it has not read the instruction files and does not know the rules. Restate everything below in every worker prompt, filled in. Keep the whole prompt short and closed (goal, paths, constraints, return format).

```
GOAL
{{ONE_SENTENCE_GOAL}}

WORKSPACE AND FILES
- Work only inside: {{ABSOLUTE_WORKSPACE_PATH}}. Never create another workspace, branch or worktree.
- You own exactly these paths: {{OWNED_PATHS}}. Do not edit anything else; if you need another file changed, say so in your report.
- Read first: {{DESIGN_OR_STYLE_DOC_PATH_IF_UI_OR_CONVENTIONS}}. {{RESTATED_HARD_VALUES_IF_UI}}

HARD RULES
1. Owner gates: {{OWNER_GATE_RULE_AND_FILE}}. You never change a database schema, a security trade-off, a secret, or anything irreversible. If the task needs one, stop and return the full proposal as "blocked: needs owner {{GATE_NAME}}".
2. Never add a lint-disable comment, an ignore entry, an excluded folder, a baseline edit or a feature flag to get green. Fix the root cause the message names. If it cannot be fixed, report it.
3. Never install packages. Never run a formatter or fixer over files you do not own.
4. All text you write (code, comments, docs, messages) is in {{LANGUAGE}}. {{TEXT_RULES_SUCH_AS_NO_EM_DASH}}
5. Do not commit, push or create branches unless this prompt says so.
6. Before claiming done, run: {{VERIFY_COMMANDS}}. Report the real result. A skipped test, an empty test or a placeholder marker is not evidence.
7. {{SYMBOL_NAVIGATION_SENTENCE}}
8. Put `{{VERBOSE_OUTPUT_PREFIX_OR_NONE}}` in front of commands with long output.

STOP CONDITION
If you make about 20 tool calls on the same hypothesis without converging, stop and return what you know.

RETURN FORMAT (at most 300 words)
- Files changed, one per line, with a one-line reason.
- Commands run and their results (exit code, counts).
- Findings as `path:line | what | evidence`. No pasted code or logs.
- Anything blocked or not verified.
```

## Notes for the orchestrator

- Fill `{{SYMBOL_NAVIGATION_SENTENCE}}` with the project's own wording, for example: "To navigate code by symbol use the language server tool (definition, references, document symbols) instead of text search; after editing, fix the diagnostics it returns. Use plain search only for non-code files and free text."
- Workers of the same task share the orchestrator's workspace. Give each worker disjoint folders or files, never the same file.
- At most 3 to 4 workers at once, one round each of execute, review and verify. Review the diff, not the repo, and run the deterministic checks before any reviewer.
- A reviewer gets the diff, the evidence commands already run, and one lens (correctness, gate-bypass, false positives, contract and types, tests and proof). The author never approves its own work.
- To continue a worker's job, message that worker; do not spawn a cold replacement that re-reads everything.
