# NEXT: start here

**Start prompt (copy-paste to any fresh agent or model):**

> Read `AGENTS.md`, then `docs/JOURNAL.md` (§0, §6 traps, §8 next steps), then `docs/NEXT.md`. Continue at
> step 1 below. Rules: only branch `claude/bold-cerf-oro1vd`, one draft PR #2, never merge, never mark ready,
> no secrets, no skipped tests, honest claims only (no live agent or provider has ever been run).

**Where things are**

- Branch `claude/bold-cerf-oro1vd`, PR #2 on `YAdlerHub/commandmesh`: **draft, never merge** (owner signs off).
- Built and gated: P0-P2, S0-S2, S4a (chat), S4b (terminals), **S4c (ACP coding agents)**.
- S4d (Git changes tab) is **written, not gated**: local verify, browser e2e (145), desktop e2e (9) and the packaged
  smoke test passed; **Windows logic CI is red on one test**. PR #2's body has no S4d section yet.
- Not started: S4e, P4 tasks, P5 workflows, P6 memory, P7 utilities, P8 Android (needs `dl.google.com` allowed), P9.

**Next 5 steps**

1. Fix `core/src/git/git.test.ts:162` on Windows: the runner's temp dir is `RUNNER~1` (8.3) but git reports
   `runneradmin`. Compare with `realpathSync.native` on both sides. Push, read all 7 check-runs, fix root causes only.
2. Mark S4d Built in ROADMAP/README/`git-changes.md`/journal only after CI is green. Add an S4d section to PR #2's body
   (media in `docs/features/media/git/`, pinned to the commit sha), then `SendUserFile` the demo and 2-3 PNGs.
3. Ask the owner before S4e (remote execution through nodes, allowlisted folders, git worktrees).
4. Then P4 tasks, P5 workflows, P6 memory, P7 utilities (use the "add a tab kind" checklist, journal §5).
5. P8 Android only after the owner allows `dl.google.com`; P9 hardening and the internal rename sweep last.

**Commands**

```
pnpm verify                                   # format, typecheck, eslint, vitest, build
pnpm run build && pnpm e2e                    # browser e2e (also try 6 busy loops, and E2E_SLOW_SAVE=700)
xvfb-run -a pnpm e2e:desktop                  # desktop e2e
cd apps/desktop && AETHEROS_SMOKE_REPORT=/tmp/s.json xvfb-run -a ./node_modules/.bin/electron . --no-sandbox --smoke-test
pnpm proof <slug> [--commit]                  # recorded proof, media to docs/features/media/<slug>/
git push -u origin claude/bold-cerf-oro1vd
gh api "repos/YAdlerHub/commandmesh/commits/<sha>/check-runs?per_page=50" --jq '.check_runs[]|[.name,.status,.conclusion]|@tsv'
gh api repos/YAdlerHub/commandmesh/check-runs/<id>/annotations      # failing-test details
gh api -X PATCH repos/YAdlerHub/commandmesh/pulls/2 --input body.json   # PR body (REST only; no gh pr, no GraphQL)
```

CI has 7 jobs (one, the draft-release job, is skipped by design). The server drops a "Generated with Claude Code"
footer line from the PR body; keep the session link at the end.

**Traps:** `docs/JOURNAL.md` §6. Also: commit before running mutation checks (untracked files cannot be restored with
`git checkout`); expected 400/422 responses need `budget.allow` in e2e; Windows rejects the NUL device as a git config
path; Windows 8.3 temp paths differ from git's.
