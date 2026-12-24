# Normalization pipeline

**When to read this.** A shell command is denied that should pass (a false positive on a commit message, a
heredoc, a `grep`), or passes that should be denied (a prefix form the matcher missed). It explains the
order of the steps, the edge cases each fixes, and the rule for choosing `code` or `text`.

## The order

```
raw command
  1. stripHeredocBodies   -> text   (heredoc and here-string bodies removed, quotes kept)
  2. stripQuoted          -> code   (quoted strings emptied, executable paths kept, substitutions surfaced)
  3. commandDirs(text)    -> dirs   (cwd + cd, pushd, Set-Location, git -C targets)
  4. splitSimpleCommands(code) -> simple commands -> program, options, subcommand words
```

Every shell rule gets the same views. A rule that runs on the raw command is how a heredoc that merely
MENTIONED a protected path and a write verb got denied (see the origin note below). The engine applies the
pipeline to every rule, so rule authors cannot forget it.

### 1. Heredoc bodies (`text`)

For each line with `<<TAG`, `<<-TAG`, `<<'TAG'` or `<<"TAG"`, the following lines up to the terminator are
dropped; the terminator is matched after trimming (so `<<-` with tabs works). Several heredocs on one line
queue their tags. A `<<<` here-string and an arithmetic shift (`$((1<<2))`) are not heredocs (the tag must start
with a letter or underscore). A real command AFTER the terminator is kept and still checked
(`cat <<EOF ... EOF` then `git push` is a push). An unterminated heredoc swallows the rest: its body is data.
PowerShell here-strings (`@'` or `@"` at the end of a line, closed by `'@` or `"@` at the start of a line) are
handled the same way, because commit messages on Windows are written that way.

### 2. Quoted strings (`code`)

`"..."` and `'...'` become `""`. So `grep -rn "git push" notes.md` and `git commit -m "fix the git push flow"` are
not pushes. Backslash-escaped quotes outside quotes and `\"` inside double quotes are honored; an unterminated
quote empties the rest of the line. Two refinements beyond plain stripping, both locked by tests:

- **Executable in quotes at command position.** `& 'C:\Program Files\Git\cmd\git.exe' push` is still a push:
  a quoted string at the start of a command that looks like a path to an executable is kept (spaces become
  underscores) instead of being emptied.
- **POSIX quote removal inside a word.** A quoted plain word (letters, digits, `.`, `+`, `-`, `_`) is kept without its
  quotes and an empty pair glued to a word vanishes: `git "push"`, `git p""ush`, `g''it push` are all `git push`.
  Quoted text with spaces or other characters is still emptied. A backslash-newline continuation is joined before matching.
- **Substitutions inside double quotes execute.** `echo "$(git push)"` and ``echo "`git push`"`` run git.
  The bodies of `$(...)` and backtick substitutions inside double quotes are emitted as separate commands.
  Single quotes never substitute (`echo '$(git push)'` is not a push).

### 3. Directories (`dirs`)

The session cwd plus the targets of `cd`, `chdir`, `pushd`, `Set-Location` (`-Path`, `-LiteralPath`) and every
`-C X` of a git command. Targets accept quotes, `~`, `$HOME`, `$env:USERPROFILE`, `%USERPROFILE%`, and msys
drive paths (`/c/x` becomes `c:/x` on Windows only); relative targets resolve against the directory tracked so
far (`cd a && cd ../b`). Scope rules evaluate over ALL of them, so `cd main-checkout && git restore .` is caught
even when the session started in a workspace. Paths keep their case; matching lowercases both sides.

### 4. Simple commands and verbs

`code` is split on `; & | ( ) { } backtick newline`; redirections like `2>&1` stay inside their command. For each
simple command the parser skips keywords (`then`, `do`, `if`), `VAR=value` assignments, and wrappers
(`sudo`, `env`, `command`, `exec`, `nohup`, `nice`, `xargs`, `npx`, `bunx`, `cmd /c`, with their options), then reads the program
(last path segment, lowercase, no `.exe`, `.cmd`, `.bat`, `.ps1`). Global options before the subcommand are skipped; the
ones that take a value are known per program (`git -C x`, `-c k=v`, `--git-dir`, `--work-tree`; `npm --prefix`;
`kubectl -n`; ...) and extendable per rule with `valueOptions`.

## `code` or `text`?

Match on `code` unless the evidence lives inside quotes or in a path: a production secret id passed as
`--secret-id "rds!db-abc"`, an admin user in `PGUSER="admin"`, a protected path in a quoted argument. Use
`"on": "text"` for those (still heredoc-stripped). `path-write` on shell tools uses `text` for the path mention
and the write-verb test. `raw` exists but almost never helps: a heredoc body is data.

## Bugs the review found (each is a regression test in `guard.test.mjs`)

| Bug | Cause | Fix |
|---|---|---|
| `grep "git push" notes.md`, commit messages denied | raw text read as a command | quote stripping |
| notes written by heredoc denied | heredoc body read as a command | heredoc stripping |
| `git.exe push`, `git -C x push`, `git -c k=v push`, `git --no-pager push` missed | prefix not modeled | option skipping per program |
| bare `git branch` denied | list command read as create | require a positional name |
| `git stash list; echo` denied, `git stash;` allowed | verb parsed across separators | split into simple commands first |
| `git clean -d -f` missed | flag order | any flag group containing `f`, or `--force` |
| `tofu -chdir=... apply` missed | options before the verb | skip options before the subcommand |
| `MultiEdit` edits[] bypassed text and entity checks | only one edit read | every edit shape is flattened |
| a heredoc that only mentioned protected paths was denied | one rule ran on the raw command | one pipeline for every shell rule |
| `echo "$(git push)"` passed | quotes emptied the executing substitution | surface substitution bodies |
| `& 'C:\...\git.exe' push` passed | quotes emptied the program | keep executable paths in command position |

Origin: the heredoc false positive happened while writing the harvest notes of the first rollout: a shell
heredoc whose body named the hooks directory and a write verb was denied by the protect rule, because that one
rule matched the raw command while the others used the stripped one.

## Adding a rule safely

1. Write the deny case, then the near-miss (the harmless sibling: `git branch`, `git stash list`, `aws s3 ls`).
2. Add the quoted and heredoc variants of the deny case as allow tests (the words appear, nothing runs).
3. Add the prefix variants as deny tests (`.exe`, `-C x`, `cd x &&`, `sudo`, `if ...; then ...`).
4. Only then widen the pattern. A pattern you cannot make fail on a near-miss is too broad.
