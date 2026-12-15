# AI & CLI Hub, part 4: Git changes tab (S4d)

> **Status: built.** Local checks pass and all 7 CI jobs are green (PR #3, `27e2455`) after the Windows temp-path test fix. Not re-run under CPU load or with `E2E_SLOW_SAVE`; no real GitHub pull request was ever opened through `gh`.

See what changed in a repository, read a line diff of each file, stage, commit, switch or create a
branch, push, and open a pull request, in a tab. It works on the folder you point it at, on the
machine the daemon runs on. Running work on **other** machines through nodes (S4e) is not part of
this stage.

## What it does

- **Git changes tabs** (`Ctrl+K`, "git changes"). Every command makes a new tab. Give any folder
  inside a repository; the tab finds the repository's top folder and is named after it.
- **Three groups**: _Staged changes_, _Changes_ (modified, deleted, renamed, conflicted) and
  _Untracked_ (listed file by file). A file edited after it was staged appears in both.
- **A line diff** of the chosen file, with old and new line numbers. Added and removed lines carry
  text for screen readers ("added:", "removed:"), not only colour. Binary files say so; a very long
  diff is cut and says so.
- **Stage and Unstage** per file or per group; each button names its file. **Commit** needs a message
  and something staged, and says how many files go in. Git's own reason is shown when it refuses
  (for example no author name configured).
- **Branches**: a picker, **New branch** (a bad name is refused with the reason), and git's refusal
  when a switch would overwrite local changes. Nothing is discarded or forced.
- **Push** sets the upstream (`origin`) and the header shows `upstream · N ahead · M behind`. Git never
  asks a question: a push that needs a password fails and says so.
- **Pull request** uses the GitHub CLI (`gh`). It is **disabled, with the reason**, when `gh` is not
  installed. The form opens drafts by default. It does not push for you.
- The view looks again every 5 seconds while visible and when you return to the window, because
  editors, agents and terminals change files outside the page.

## Architecture

- **Contract**: `packages/shared/src/git.ts` (REST paths, limits, request and response schemas,
  `RepoPathSchema`). New capability `git`, advertised only when the `git` program is found.
- **Daemon**: `core/src/git/service.ts` runs `git` and `gh` with `execFile` and an argument list,
  never a shell. Every path comes after `--` and is checked (relative, no `..`, no leading `-`);
  branch names go through `git check-ref-format`. Prompts are off (`GIT_TERMINAL_PROMPT=0`) and the
  environment drops `AETHEROS_*` (the owner token). Commits use `--no-verify`; pushes and commits
  run as the user. `routes.ts` is owner-only.
- **Page**: `apps/web/src/views/git/*` (start form, screen), `lib/git/patch.ts` (a pure unified-diff
  parser: plain text in, plain pieces out, never markup), `lib/git/api.ts`. A loaded diff is tied to
  the file it belongs to, so the previous file's diff is never shown under the new file's name.

## Try it

1. `Ctrl+K`, "git changes", Enter, type a folder in a repository, Open.
2. Click files to read their diffs; Stage what belongs together; write a message; Commit.
3. **New branch**, then **Push**. For a pull request install `gh` and run `gh auth login`.

## Tests

- Shared `git.test.ts` (15); web `patch.test.ts` (6), `nav.test.ts` (kind needs its own capability).
- Daemon `git.test.ts` (28) against **real git** repositories in temp folders: owner-only on every
  route, capability advertised or not, folders that are not repositories, status (unborn, staged vs
  unstaged, awkward names, rename, delete, conflict, ahead/behind), diffs (staged, unstaged,
  untracked, binary, huge), path refusals, stage/unstage/commit, branches, push to a local bare
  remote, a refused push, and pull requests through a **stand-in `gh`** that records its arguments
  (exact title/body, `--draft`, no `AETHEROS_*` in its environment).
- `e2e/git.spec.ts` (10) in real Chromium: lists and diffs, stage/unstage, commit rules, branches and
  refusals, push failure, the pull-request button following whether `gh` exists, picking up outside
  changes, reload, a non-repository folder, axe WCAG 2.1 A/AA, zero console/network-error budget.
- **Mutation checks** (8, all caught): `..` allowed in paths, pull requests not draft by default,
  commit with nothing staged, daemon settings reaching `gh`, stale diff shown under another file
  (**a real bug the first e2e run found and fixed**), commit enabled with an empty message,
  Unstage that stages, added/removed lines swapped in the parser.

## Proof

Recorded by `pnpm proof git` against the built app and the real `git` on the recording machine; real
mouse and key events, every step asserted, zero unexpected console/network errors.

| Clip / video                                       | What it shows                                 |
| -------------------------------------------------- | --------------------------------------------- |
| [demo.mp4](media/git/demo.mp4)                     | Everything below (62 s)                       |
| [clip-01-open.gif](media/git/clip-01-open.gif)     | Command bar, folder, the three groups         |
| [clip-02-diff.gif](media/git/clip-02-diff.gif)     | Diffs of a staged, a changed and a new file   |
| [clip-03-commit.gif](media/git/clip-03-commit.gif) | Stage, unstage, commit                        |
| [clip-04-branch.gif](media/git/clip-04-branch.gif) | A bad branch name refused; a new branch       |
| [clip-05-push.gif](media/git/clip-05-push.gif)     | Push sets the upstream; the pull request form |

Screenshots: [01-start](media/git/01-start.png), [02-changes](media/git/02-changes.png),
[03-diff-staged](media/git/03-diff-staged.png), [04-diff-new](media/git/04-diff-new.png),
[05-staged](media/git/05-staged.png), [06-committed](media/git/06-committed.png),
[07-bad-branch](media/git/07-bad-branch.png), [08-branch](media/git/08-branch.png),
[09-pushed](media/git/09-pushed.png), [10-pr-form](media/git/10-pr-form.png).

## Honest limitations

- **No real pull request was ever opened.** That needs a GitHub account and a signed-in `gh`; the
  tests use a stand-in that checks the exact arguments. The push in the recording goes to a local
  bare repository, not GitHub.
- **No sandbox or allowlist yet**: the tab works on any folder you name, as the daemon's user. The
  allowlist and worktrees belong with dispatched jobs (S4e).
- No discard/reset, no hunk or line staging, no merge or rebase, no history/log view, no pull or
  fetch button, no stash. Those are deliberate omissions, not hidden controls.
- Rename detection and large repositories rely on git's own limits; at most 2,000 files are listed.
- Commits skip hooks (`--no-verify`) so a hook cannot hang the daemon; say so if that matters to you.
- Windows is exercised by the CI logic job (real git there), not by hand; the recording is Linux.

## README-ready snippet

```md
![Tessera Git changes: read, stage, commit, branch, push](docs/features/media/git/clip-03-commit.gif)
```
