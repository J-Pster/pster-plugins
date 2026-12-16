"""
Deterministic 3-round fresh-context High-rigor code review workflow for run_workflow.

Usage via Antigravity run_workflow:
  run_workflow(
    ScriptPath="/home/jpster/.agents/workflows/review-3x.py",
    Description="3-round fresh-context High code review + local verification",
    Args={
      "repo": "/abs/path/to/repo",
      "spec": "Short description of expected behavior / acceptance criteria",
      "verify_cmd": "npm test",      # optional shell command to run after final round
      "max_rounds": 3,               # optional, default 3
      "strict_rounds": False,        # optional: if True, always run all rounds even when clean
    }
  )

Why this is a workflow instead of prose:
- Each review round spawns a brand-new read-only reviewer (`type_name="research"`) inspecting
  the real `git diff`, making self-review theater physically impossible.
- Findings are fixed between rounds by a separate fixer turn and re-verified on the new diff.
- Optional `verify_cmd` executes via subprocess after the final round so delivery is backed
  by real test output, never just build/typecheck claims.
"""

import json
import subprocess

repo = args.get("repo") or (WORKSPACES[0] if WORKSPACES else ".")
spec = args.get("spec") or "Verify correctness, spec compliance, security, regressions, and diff hygiene."
verify_cmd = args.get("verify_cmd") or ""
max_rounds = int(args.get("max_rounds") or 3)
strict_rounds = bool(args.get("strict_rounds") or False)

REVIEW_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "findings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "severity": {"type": "string", "enum": ["high", "medium", "low"]},
                    "category": {"type": "string", "enum": ["spec", "bug", "security", "regression", "scope"]},
                    "file": {"type": "string"},
                    "line": {"type": "integer"},
                    "issue": {"type": "string"},
                    "fix": {"type": "string"},
                },
                "required": ["severity", "category", "file", "issue", "fix"],
            },
        },
    },
    "required": ["summary", "findings"],
}


def capture_git_snapshot(repo_path):
    status = subprocess.run(
        ["git", "-C", repo_path, "status", "--short"],
        capture_output=True,
        text=True,
    )
    diff_stat = subprocess.run(
        ["git", "-C", repo_path, "diff", "--stat", "HEAD"],
        capture_output=True,
        text=True,
    )
    diff = subprocess.run(
        ["git", "-C", repo_path, "diff", "HEAD"],
        capture_output=True,
        text=True,
    )
    # Fallback for repos with no commits yet
    if diff.returncode != 0:
        diff = subprocess.run(["git", "-C", repo_path, "diff"], capture_output=True, text=True)
        diff_stat = subprocess.run(["git", "-C", repo_path, "diff", "--stat"], capture_output=True, text=True)
    return {
        "status": status.stdout.strip(),
        "stat": diff_stat.stdout.strip(),
        "diff": diff.stdout[:120000],
    }


history = []
escalate_findings = []

for round_num in range(1, max_rounds + 1):
    phase(f"Review Round {round_num}/{max_rounds}")
    snap = capture_git_snapshot(repo)
    if not snap["status"] and not snap["diff"]:
        log(f"Round {round_num}: working tree is clean; nothing to review.")
        break

    review_prompt = f"""Independent Fresh-Context Code Review — Round {round_num}/{max_rounds}

You are a strict, read-only senior reviewer. You did NOT write this code.
Inspect the real git diff below (and read surrounding files in `{repo}` if needed to verify behavior).

Spec / expected behavior:
{spec}

Git status:
{snap["status"]}

Git diff --stat:
{snap["stat"]}

Git diff:
```diff
{snap["diff"]}
```

Check for:
1. Spec compliance (missing requirements, broken edge cases, wrong contracts)
2. Real bugs & regressions (race conditions, null/error handling, data corruption)
3. Security & boundaries (auth/tenant leaks, injection, unsafe defaults, weakened/skipped tests)
4. Scope hygiene (unrelated drive-by refactors, leftover debug code)

Rules:
- Report ONLY real, verifiable findings with exact file and concrete fix. No nitpicks or style bikeshedding.
- If no actionable high/medium issues exist, return an empty `findings` array.
"""

    review = await agent(
        review_prompt,
        schema=REVIEW_SCHEMA,
        role=f"Reviewer R{round_num} (Read-Only)",
        type_name="research",
    )

    actionable = [f for f in review["findings"] if f["severity"] in ("high", "medium")]
    log(f"Round {round_num}: {len(actionable)} actionable finding(s) ({len(review['findings'])} total). {review['summary']}")
    history.append({"round": round_num, "summary": review["summary"], "findings": review["findings"]})

    if not actionable and not strict_rounds:
        log(f"Stopped early after round {round_num}: 0 actionable findings.")
        break

    if not actionable:
        continue

    if round_num == max_rounds:
        escalate_findings = [f for f in actionable if f["severity"] == "high"]

    phase(f"Fix Round {round_num}/{max_rounds}")
    fix_prompt = f"""Fix Review Findings — Round {round_num}/{max_rounds}

Repository: `{repo}`
Fix every valid finding below with surgical edits (do NOT skip/weaken tests or add lint-disable comments):

{json.dumps(actionable, indent=2)}

After applying fixes, run the fastest relevant check/test and report what changed.
"""
    fix_summary = await agent(
        fix_prompt,
        schema={"type": "string"},
        role=f"Fixer R{round_num}",
        type_name="self",
    )
    log(f"Round {round_num} fixes applied: {fix_summary[:300]}")

verify_result = None
if verify_cmd:
    phase("Local Verification")
    log(f"Running verify_cmd: {verify_cmd}")
    proc = subprocess.run(verify_cmd, cwd=repo, shell=True, capture_output=True, text=True)
    tail_out = (proc.stdout + "\n" + proc.stderr).strip().splitlines()[-40:]
    verify_result = {
        "command": verify_cmd,
        "exit_code": proc.returncode,
        "output_tail": "\n".join(tail_out),
    }
    log(f"verify_cmd exited with {proc.returncode}")

result = {
    "repo": repo,
    "rounds_run": len(history),
    "history": history,
    "escalate_to_user": len(escalate_findings) > 0,
    "remaining_high_findings": escalate_findings,
    "verification": verify_result,
}
print(json.dumps(result, indent=2))
