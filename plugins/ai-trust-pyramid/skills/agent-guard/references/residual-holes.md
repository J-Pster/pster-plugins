# Residual holes

**When to read this.** Before telling anyone what the guard protects, and when deciding which lower layer must
cover what the guard cannot see. The guard is a speed bump for an honest, cooperative agent that makes mistakes. It
is not a sandbox, and no amount of pattern work makes it one.

## What the guard cannot see

| Hole | Example | Why | Containment below the guard |
|---|---|---|---|
| a shell wrapper built at run time | `bash -c "$(printf 'git pu%s' sh)"`, a script file passed to `bash` | the inner text of `bash -c`, `pwsh -Command`, `cmd /c`, `Start-Process`, `iex` and `eval` is read (bounded depth), but not text assembled by expansion or read from a file or stdin | server-side branch protection; credentials without push rights |
| a command run on another machine or container | `ssh host "git push"`, `docker exec app git push` | the inner text of `wsl` (also `-e`/`--exec`/`--`) IS read; a remote or container shell is not, because what runs there is not this machine's policy | credentials of the remote host or container; branch protection |
| variable indirection | `G=git; $G push` | the program name is not literal | same |
| a script that runs the tool inside | `node push.js`, `make deploy` | the guard sees only `node` or `make` | review the script; least-privilege credentials |
| aliases and shell functions | `alias gp='git push'` | defined elsewhere | do not trust the shell profile; same |
| bypassing hooks of the VCS itself | `git push --no-verify` is caught, but a hook can be disabled through config the guard did not list | the guard lists known routes only | CI runs the same checks and cannot be skipped |
| quoting inside a word that is not plain | `git "pu$X"sh`, `git p\ush` (backslash escape), `git ${IFS}push` | only empty quote pairs and quoted plain words (`git "push"`, `p""ush`) and backslash-newline are normalized; backslash escapes are not, because they corrupt Windows paths | same as `eval` |
| command substitution or parameter expansion building a word | `git $(echo push)`, `git ${X:-push}` | the expansion is not evaluated | same |
| PowerShell and cmd launchers | `Invoke-Expression "git push"`, `iex`, `Start-Process git -ArgumentList push`, `& $g push` | the inner command is a string or variable (`cmd /c git push` IS seen) | same |
| git alias defined in an earlier call | `git config alias.p "!sh deploy.sh"` then `git p` | only an alias that expands to push is matched, not what an arbitrary alias runs | same, plus review of the git config |
| a transcript edited by something the guard does not watch | appending a forged typed message to a `*.jsonl` under `~/.claude/projects` with a tool that is not a shell write or file tool (`protect-gate` blocks those) | the guard trusts `transcript_path` | credentials without push rights; CI; branch protection |
| protected directory addressed indirectly | a quoted-split name (`rm "$d"/agent-guard.rules.json`), a variable-built path, a directory removed through a script | `protect-gate` matches the literal path or the literal directory with a write verb, and any write verb after a `cd` into it | OS permissions and CODEOWNERS on the rules file; the settings `permissions.deny` entries |
| no rules file found | a repo whose settings still register the hook but whose rules file was removed | a missing rules file means no rules, by design (the hook must not break repos that never opted in) | keep the rules file protected; CI check that it exists |
| PowerShell write routes outside the verb list | an editor automation, `Out-File` through a custom function | the write-verb list is finite (default aliases `ri sc ac ni mi cpi rni si clc`, `[IO.File]` writes and `dd` ARE covered) | same as write routes above |
| a quoted program path that is not an executable path | `"my tool" push` | only paths ending in an executable-looking name are kept | none needed in practice |
| a sanctioned wrapper that is itself mis-parsed | `tofu apply "$(tofu-guard.sh)"` | `exemptIf` is judged per command segment and must match the program being run, so a mention in an echo, a comment or an argument does not exempt; a substitution inside the command head still can | the wrapper's own approval hash, IAM |
| writes the shell parser does not recognize | `python -c "open(p,'w')..."` is seen, an editor macro is not | the write-verb list is finite | filesystem permissions, CODEOWNERS on protected files |
| `sudo -u root git push` | option value read as the program | wrapper options are skipped generically | same as above |
| a transcript the harness stops writing or renames | grant never found | the guard reads what the harness gives it | none: no grant means deny, so this fails closed |
| subagent coverage | a subagent's tool calls may not reach the hook in every harness version | not verified across versions | run the e2e test in your harness; keep credentials narrow |
| hook latency on very large transcripts | tail reads are bounded, the `session` window reads the whole file | lazy reads mitigate | prefer `last-message` and `ttl` windows for hot paths |

Two behaviors are deliberately NOT holes and are locked by tests: `echo "$(git push)"` and `& 'C:\...\git.exe' push`
are caught (see `normalization-pipeline.md`).

## What the packs do not claim

- `workspace/edit-in-main-checkout` sees file tools only. A shell write into the main checkout (`echo x > main/a`) is not
  matched, because "a shell command writes a file" cannot be told apart from reading it without a full shell parser.
  Use filesystem permissions or a dedicated protected path for what truly must not change.
- `core/no-hook-skip` lists the known routes (`--no-verify`, `-n` on commit, `HUSKY=0`, `core.hooksPath`). CI is the backstop.
- `text/*` counts characters in what the agent writes through the file tools. A script that writes the character
  (`printf '\xe2\x80\x94' >> f`) is not counted; the lint rule or a CI check on the repository is the real gate.
- `db/*` sees the command line. A connection string read from a file the agent opened is invisible. The real control
  is a read-only role for everyday use and a break-glass admin role the agent cannot read from its environment.

## How to state it in a project

Write the list into the repository (the README of the rules file, or the audit report): "the guard stops X, Y, Z for a
cooperative agent; it does not stop A, B, C; A is covered by <role or wrapper>, B by <CI check>, C is accepted".
Each uncovered hole either names the lower layer that covers it or is accepted by the owner in writing (D8, D11).
A guard documented as complete is a guard nobody keeps below.

## Never mention in a deny message

The deny message tells the agent what to do instead. It does not enumerate the holes: "use the wrapper" is right,
"you could also run it through bash -c" is a recipe.
