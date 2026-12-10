# Project journal and handoff

**Read this first if you are a new session, model or agent picking this project up.** It is written
so that you can continue without the earlier conversation. It says what the project is, what the
owner asked for, what is built and what is only claimed, how to run and prove everything, every trap
that cost time, and the exact next steps. Where something is unverified it says so.

Last updated: 10 Dec 2026, in the middle of stage **S4c** (coding-agent sessions). Written by the
Claude session `https://claude.ai/code/session_01Q4Q9nkkFhE7oN6G8xXRo95`.

---

## 0. Start here (the 5-minute version)

1. **What this is.** A local-first, cross-device personal AI control plane. Product name **Tessera**
   (provisional, see §9); repo and internal identifiers still say AetherOS / CommandMesh
   (`@aetheros/*`, `AETHEROS_*` env vars, the `aeos_session` cookie). A daemon (`core/`) serves a web
   UI (`apps/web`, an Arc-style workspace shell), an Electron desktop app wraps it (`apps/desktop`), and
   a node agent (`node-agent/`) lets other machines run work. An Android app (`apps/mobile`) is planned,
   not started.
2. **Where it stands.** Built and proven on Linux, with Windows and macOS covered by CI only: P0, P1,
   P2, S0, S1 (shell), S2 (interaction), S4a (AI chat + key vault), S4b (terminals). **S4c (coding
   agents over ACP) is built and passes its tests locally but is not yet proven, documented or
   pushed.** Everything after S4 (tasks, workflows, memory, utilities, Android, hardening) is not
   started.
3. **Branch and PR.** One branch, `claude/bold-cerf-oro1vd`, one long-lived **draft** PR, #2 on
   `YAdlerHub/commandmesh`. Never push anywhere else, never merge, never mark it ready: the repository
   owner signs off. **The S4c commits are pushed and CI is green on `3f1d238`** (all seven jobs accounted
   for: six success, the draft-release job skipped by design), including the Windows logic job that
   ran the agent tests and the real `.cmd`-shim test, and the Windows installer's smoke test. The PR
   body has no S4c section yet (§8).
4. **The next thing to do** is §8: finish S4c (mutation checks, proof recording, feature doc, roadmap
   and licence-register edits, the Phase Gate, push, CI, PR body, send the proof to the owner).
5. **Rules that always apply** are in `AGENTS.md` and §1. The short form: make decisions yourself
   (the owner does not want to be asked), prove every user-visible feature with a real recording of
   real clicking and typing, never claim something works that you did not verify, keep the UI flat, dense
   and dark (no gradients or neon), never commit secrets.

If you only read one more section, read §6 (traps), because most lost time was spent rediscovering
those.

---

## 1. What the owner asked for, and the rules they set

### 1.1 The master directive (summary)

Autonomously architect, build and maintain **AetherOS / CommandMesh**: a local-first, cross-device
Personal AI Control Plane with a Windows desktop installer, a web control plane with six views, a
`/node-agent/` daemon for Windows/Linux/macOS, and a native Kotlin/Compose Android companion in
`/apps/mobile`. The six views (AGENTS.md has the long form):

1. **AI & CLI Hub**: conversations, persistent PTY, diffs, Git/PR controls, Codex CLI, Claude Code,
   Antigravity CLI, Gemini CLI, cloud Gemini/OpenAI/Anthropic/OpenRouter, Ollama, measured
   token/cache/cost telemetry.
2. **Workflow canvas**: visual DAG with real execution, streamed node state, conditional routing,
   approval gates, cancellation.
3. **Task board**: queued / running / pending-approval / done, linked to worktrees, branches, PRs and
   target nodes.
4. **Memory**: searchable wiki and knowledge graph (Markdown, SQLite FTS and vector search, quick
   capture, opt-in indexing, source links, deletion).
5. **Mesh and mobile control center**: node telemetry, environment scanning, QR/token pairing,
   revocation, remote dispatch and cancellation.
6. **Utilities, security, integrations**: URL scraping, defensive secret/regex scanning,
   prompt/skill libraries, sandboxed browser/computer use, Google Workspace/Firebase status.

### 1.2 The latest goal (`/goal`), which drove the Arc-style rebuild

"Learn and find open-source projects with capable staff, tools and skills and unify them into one.
Understand each project: how it works, what the user sees and interacts with, how it looks, how it
works in the backend. Write the code and fit it together like a puzzle. For example start by taking
Arc, learning how users interact with it, how it is built, keeping that style, and fitting the other
things we mention into the program from the user side and the backend. Look at the features in P3
(the AI & CLI hub) the same way. Forget the entire interface we have now; rebuild every feature inside
Arc's interface; change the name and icon, create them and decide. It is your project, your code,
your decisions, but each feature must work and fit the UI and UX style."

A session Stop hook blocks stopping until that goal holds. **Do not ask the owner what to do. Do not
tell them to run `/goal clear`.** Decide, build, prove.

### 1.3 Standing rules (these came from the owner or `AGENTS.md`)

- **One branch, one draft PR.** `claude/bold-cerf-oro1vd` only; PR #2 stays a draft; no auto-merge.
- **Decide without asking.** Questions to the owner are for genuinely blocking, owner-only things.
- **Proof on the PR.** Every user-visible phase ships screenshots and a screen recording of the
  feature used like a real person (real clicks, real typing). Send them to the owner with
  `SendUserFile` after each phase. `AGENTS.md` makes this a hard requirement.
- **Docs per feature.** `docs/features/<slug>.md` (architecture, user steps, honest limitations, a
  README-ready snippet) plus media under `docs/features/media/<slug>/`.
- **UI.** Flat, dense, keyboard-first, dark: Obsidian `#0B0F14`, Gunmetal `#141921`, borders
  `#1E2530`, Titanium text `#E2E8F0`/`#E6EDF3`, Precision Cobalt `#3B82F6`. No neon, no purple
  gradients, no glassmorphism, no sparkle icons, no fabricated zero-valued metrics, **no dead
  placeholder controls** (a control works or is clearly unavailable, with the reason).
- **Safety invariants.** CLI runtimes are separate from Google OAuth and the encrypted vault. Never
  expose credentials to client code or memory stores. **Provider fallback only before streaming or
  tool side effects begin.** Isolate execution in allowlisted directories and Git worktrees. Design
  mesh events for idempotency, cancellation, reconnect replay.
- **Shared contracts** (Zod schemas, types, event shapes) live in `packages/shared`, once.
- **Secrets and generated files.** Never commit credentials or build output.
- **Honesty.** Do not claim a capability that you did not verify end to end. Say what was only tested
  against fakes.

### 1.4 Attribution (exact formats)

- **Commit messages** end with these two lines (after a blank line):
  ```
  Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01Q4Q9nkkFhE7oN6G8xXRo95
  ```
- **PR descriptions** end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`, a
  blank line, then `https://claude.ai/code/session_01Q4Q9nkkFhE7oN6G8xXRo95` (the platform may strip the
  🤖 line; the session URL line is accepted as is).
- **No model identifiers in repository artifacts** (commit messages, PR text, code comments).
- **GitHub comments or reviews** (only when the owner asks or the rules require) end with
  `---` then `_Generated by [Claude Code](https://claude.ai/code)_`.
- A later session that is not this one should use its own session URL and model attribution as its
  platform instructs; do not copy these lines blindly.

### 1.5 GitHub and shell constraints in the cloud container

- `gh api` **REST only**. `gh pr ...` and GraphQL are refused. Edit the PR with
  `gh api -X PATCH repos/YAdlerHub/commandmesh/pulls/2 --input <json-file>`. Read the live body with
  `gh api repos/YAdlerHub/commandmesh/pulls/2 --jq .body`.
- Access is scoped to `YAdlerHub/commandmesh`. Other repositories cannot be cloned (so "learning" an
  open-source project means reading its docs and installing its published npm package).
- Read CI from check-runs (Actions logs are not readable):
  `gh api "repos/YAdlerHub/commandmesh/commits/<sha>/check-runs?per_page=50" --jq '.check_runs[] | [.name,.status,.conclusion]|@tsv'`
  A complete run has seven entries: governance, `Typecheck, lint, test, build, e2e`, desktop e2e
  (Xvfb), logic tests on `windows-latest` and `macos-latest`, `Build, install and launch
(windows-latest)`, and `Attach installers to a draft release` (skipped by design).
- Foreground `sleep` is blocked. Poll with a bounded loop inside one Bash call
  (`for i in $(seq 1 60); do …; sleep 20; done`).
- Never skip, disable or quarantine a test to get green. No empty commits to kick CI. No force-push.
- The outbound network is an allowlist. `dl.google.com` (the Android SDK) is **not** allowed; ask the
  owner to allow it before starting P8. No Windows host, no Android emulator, no KVM, no provider API
  keys, no CLI logins in the container.
- The owner's other machine is not attached; nothing here needs it.

---

## 2. The product in one picture

```
 Browser tab  /  Electron window (same web build)
        │  HTTPS-less loopback, owner cookie or bearer token
        ▼
 core/ (Fastify 5 daemon, node:sqlite)  ──  serves apps/web/dist and /api/v1/*, /ws/*
   ├─ workspace   Spaces, tabs, folders, archive (one pure command reducer shared with the browser)
   ├─ mesh        devices, pairing tokens, jobs, WebSocket /ws/mesh to node agents
   ├─ hub         provider key vault, router (PRE_STREAM → COMMITTED), chat sessions, usage
   ├─ terminal    PTY shells (@lydell/node-pty), replay tail with absolute offsets, WebSocket
   └─ agent       ACP coding agents (child processes), approvals, replay log, SSE         ← S4c
        ▲
 node-agent/ (Windows/Linux/macOS daemon, outbound WSS) ── runs dispatched jobs in allowlisted dirs
 apps/desktop (Electron: tray, Ctrl+Shift+Space quick bar, window memory, local node agent, installer)
 apps/mobile  (Kotlin/Compose thin client)                                                   ← not started
```

**The shell ("Tessera").** The interface is an original Arc-inspired workspace, because Arc is closed
source and cannot be forked (see `docs/research/arc-ux.md`, `docs/decisions/0001-ui-direction.md`):

- A collapsible vertical **sidebar** with **Spaces** (each has a flat accent from a fixed set),
  **Favorites** (global icon tiles), **Pinned** (per Space, with one level of folders), **Today**
  (unpinned, auto-archived after a configurable window, default 12 h) and **Archive**.
- A **content card** inset in the frame; one tab = one "kind" of view.
- A **command bar** (`Mod+K` everywhere, `Alt+K` inside a terminal, `Mod+T`/`Mod+L` in the desktop app only) searching tabs, Spaces, view kinds and actions;
  `> command` runs a job on a node.
- **Split view** (up to four panes, `?split=` in the URL), drag-and-drop everywhere, and a keyboard map
  that is one table (`apps/web/src/shell/keymap.ts`) and shown in Settings. Browser-reserved chords
  (`Ctrl+W`, `Ctrl+Tab`, `Ctrl+1…9`) work in the desktop app only, and the table says so.
- Arc's coloured gradient frame is deliberately **not** copied (AGENTS.md forbids gradients).

**Capability gating (the "no hollow stubs" mechanism).** A tab kind can be opened only if the daemon
advertises its capability in `/api/v1/health` **and** the web build registered a component for it.
`resolveKinds` in `apps/web/src/lib/nav.ts` does this; `HUB_KINDS` there lists the Hub's sub-kinds
(`session` = AI chat, `agent` = coding agent, `terminal`), each with `needs: <capability>` and
`multiple: true` (every open makes a new tab). The component registry is
`apps/web/src/views/registry.ts` (`TAB_COMPONENTS`).

---

## 3. Repository map

| Path                   | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src`  | **All contracts.** Zod schemas + inferred types + pure logic both sides use. `workspace.ts` (layout state and `applyCommand`), `mesh.ts`, `hub.ts`, `terminal.ts`, `agent.ts` (S4c), `views.ts` (capabilities and the six view definitions), `desktop.ts`, `frames.ts`, `health.ts`, `brand.ts`. Core and web import it; **it must be built (`pnpm --filter @aetheros/shared run build`) before `tsc` of core/web or the e2e daemon sees changes** (vitest reads it from source). |
| `core/src`             | The daemon. `app.ts` wires everything (`buildApp(options)`), `db.ts` has the SQLite migrations (4 so far), `auth.ts`/`security.ts` owner token, cookie and origin checks, `config.ts`, `folder.ts` (`resolveFolder`), `child-env.ts` (`withoutDaemonSettings`: strips `AETHEROS_*` and `ELECTRON_RUN_AS_NODE` from child environments). Subfolders `workspace/`, `mesh/`, `hub/`, `terminal/`, `agent/`, each with routes, service, tests and `testing/` fakes.                   |
| `node-agent/src`       | The remote worker: discovery of hardware and CLIs, outbound WSS client, jobs in isolated git worktrees, CLI (`dist/cli.js`).                                                                                                                                                                                                                                                                                                                                                      |
| `apps/web/src`         | React 19 + Vite 8 + Tailwind 4. `shell/` (frame, sidebar, tabs, command palette, split view, dnd, keymap), `views/{hub,agent,terminal,mesh,settings,quick}`, `lib/` (api client, nav, quick bar, formatters, `lib/hub`, `lib/agent`, `lib/diff.ts`).                                                                                                                                                                                                                              |
| `apps/desktop/src`     | Electron main process, preload, tray, hotkey, window state, supervisor of the daemon and the local node agent, `smoke.ts` (the `--smoke-test` used by the Windows installer job). `scripts/bundle.ts` bundles daemon/agent with esbuild (pure JS) and ships the native PTY library separately.                                                                                                                                                                                    |
| `e2e/`, `e2e-desktop/` | Playwright: browser specs against the built daemon (`workers: 1`, one shared daemon), desktop specs against the real Electron app under Xvfb. `e2e/fixtures.ts` is the **zero-error budget** fixture.                                                                                                                                                                                                                                                                             |
| `scripts/proof`        | The proof recorder: `pnpm proof <slug> [--commit]` runs `scenarios/<slug>.ts` in a real browser against a real daemon at human pace, asserts, then writes MP4 + chapter GIFs + PNGs under `docs/features/media/<slug>/`. `pnpm proof:desktop` does the same for the Electron app.                                                                                                                                                                                                 |
| `docs/`                | `ROADMAP.md` (live status), `features/*.md` (one per feature), `features/media/*`, `research/*` (Arc notes, landscape, licence register), `decisions/0001-ui-direction.md`, and this journal.                                                                                                                                                                                                                                                                                     |
| `.github/workflows`    | `ci.yml` (governance, Ubuntu verify + e2e, Xvfb desktop e2e, Windows/macOS logic tests, Windows installer build/install/smoke) and `release-windows.yml`.                                                                                                                                                                                                                                                                                                                         |

Toolchain: pnpm 10.28, TypeScript ~6.0.3 (pinned, typescript-eslint does not support 7 yet), ESLint 10
type-aware with `--max-warnings=0`, Prettier, Vitest 5, Playwright 1.63 (+axe), Fastify 5, `node:sqlite`,
Zod 4, React 19, Vite 8, Tailwind 4, Electron 45. Node 22 (`engines >= 22.18`; type stripping is on, so
`node file.ts` works — the fake agent runs unbuilt that way, with
`--disable-warning=ExperimentalWarning`).

---

## 4. What has been built, stage by stage (history, decisions, what went wrong)

Commit hashes are on branch `claude/bold-cerf-oro1vd`. `git log --oneline` is the full list.

### P0: foundation (`e0bd721`)

Monorepo, tooling, design tokens, an honest app shell (views disabled unless the daemon advertises
them), the proof pipeline, CI, the draft PR. Governance files (`AGENTS.md`, copilot instructions)
existed before.

### P1: core, mesh, node agent, View 5 (`ade276a` and fixes `827d7ab`, `9a1bf64`, `7bdf7e7`, `cab1d02`)

Mesh hub (devices, pairing tokens, jobs, replay, idempotency), a node agent that connects outbound
over WebSocket and runs jobs in isolated worktrees, and the Mesh view. The first Windows/macOS CI
matrix found real Windows path/process differences, fixed at the root. `cab1d02`: the web client must
read every API response body to completion before resolving (otherwise aborted fetches polluted the
error budget).

### P2: Electron desktop (`9dc6438`, `8fdb4df`)

Tray, `Ctrl+Shift+Space` quick bar (its own window), window state across monitors, auto-launch toggle for
the local node agent, single-instance, installers (`.exe`/`.msi` via electron-builder on
`windows-latest`), smoke test, release workflow. **Never run on a real Windows PC** (owner item).

### S0: research record (`41ff0b1`)

`docs/research/arc-ux.md`, `landscape.md`, `licenses.md`, ADR `0001-ui-direction.md`. Key findings:
Arc is closed source and sunsets 22 Dec 2026, so not a fork; Zen Browser is the nearest open analogue
but a whole browser; **ACP (Agent Client Protocol)** is the best fit for the Hub's CLI agents; licence
traps: Open WebUI (branding clause) and LobeChat (custom licence) cannot be copied into a rebranded
product, while LibreChat, AnythingLLM, OpenHands, OpenCode (MIT) and Aider, Cline (Apache-2.0) can be
studied or reused under their terms. `licenses.md` is the register of every dependency and studied
project, with "in use" vs "studied" status. **Update it whenever a dependency lands.**

### S1: the Tessera shell (`205af1e`, CI fixes `28524c7`)

Workspace contract in `packages/shared/src/workspace.ts`; **every layout change is one command run by
one pure function `applyCommand`**, used by the daemon (authoritative, SQLite JSON blob) and by the
browser (optimistic, with rollback when the daemon refuses). Two windows stay in step through
revisions. Spaces, tiers, tabs, archive, command bar, Mesh and Settings as tabs, rename + icon.
CI found four real problems on first push (smoke test keyed to the old UI; a racy Windows agent test; a
GPU-less-host assumption; a click-before-URL race), all fixed at the root.

### S2: interaction (`8f04beb`, `4342431`, `1598c6b`, `e1eb1d3`, `4b120b6`, `3aac941`, `f65625a`, `9ab500b`, `cd16e87`)

Split view (URL `?split=`, max 4 panes, `react-resizable-panels`), drag-and-drop (`@dnd-kit`,
`resolveDrop` is a pure function; `Alt+↑/↓` reorders without a mouse), pinned folders (one level, Pinned
only; contract change with S1-compatible defaults), keyboard map (one table + one pure matcher).
CI found: Windows `git worktree` tests timed out (vitest's 5 s default vs their own 15 s waits → root
`testTimeout: 30_000`); a command-bar race while `/health` had not answered (now says "Still checking
what this daemon can open…"); and dnd-kit **swallows the first click for ~50 ms after a drag ends**
(tests now wait for the drag to settle, as a person's eyes do).

### S4a: AI chat and key vault (`983729f`, `3a89497`, `6a46522`, `2f802ad`, `6f464a1`)

`packages/shared/src/hub.ts` (one contract), `core/src/hub/`: **vault** (AES-256-GCM, provider id as
AAD, key file mode 0600; honest limit: the vault key sits on the same disk), **providers** (Anthropic,
OpenAI, OpenRouter, Gemini, Ollama adapters over SSE/NDJSON), **router** (`PRE_STREAM → COMMITTED`:
fallback to the next route step only before the first text; never after), service (replies run inside
the daemon so a closed tab does not kill them; replay log; idempotent sends; one reply at a time),
routes (REST + SSE with `Last-Event-ID` and `resync`). Usage is **only what the provider reported**
(`null` = not reported, never zero); costs only from a user-entered price table. Verified against local
stand-ins for all five wire formats. **No live provider has been tried.**

### S4b: terminals (`8e18543`, `68ba144`, `0528155`, `04e1540`, `8d4a9eb`, `3ee550d`)

Real shells through `@lydell/node-pty` (beta, prebuilt per platform), a 256 KiB replay tail with
**absolute offsets** so a reconnect asks only for what it missed and the page draws output only if it
continues exactly from what is on screen; xterm.js in its own chunk; Hub list of terminals; terminal
keys stay with the shell (`Alt+K` opens the command bar instead). Desktop packaging: the native module
cannot be bundled into `daemon.mjs`, so `scripts/bundle.ts` marks it external, copies it and names it
in the app's `package.json`; the smoke test starts a real terminal in the installed app. CI: all green.
Not sandboxed: the folder only sets where the shell starts.

### S4c: coding agents over ACP (IN PROGRESS; this is where the work stopped)

See §7 for everything about it.

---

## 5. Architecture patterns to reuse (do not reinvent)

**The event/replay pattern** (hub chat, terminal, agent all use variants):

1. The daemon owns the long-running thing (a model reply, a shell, an agent process). The page only
   draws it, so closing a tab or reloading never kills work.
2. State changes are **events with a monotonic `seq`**. The daemon keeps a bounded replay log.
3. A **pure reducer** in `packages/shared` folds events into state, **idempotent by `seq`**, and is
   used by both the daemon (to hold state) and the browser (to render). Add a reducer test.
4. The browser reads the state once (`eventSeq`), opens SSE/WebSocket with `?after=<eventSeq>` /
   `Last-Event-ID`, applies events, and on `resync` (log no longer reaches back) or an error re-reads.
5. Sends are idempotent by a client-generated UUID.
6. Everything is **owner-only** (cookie session or bearer token) and same-origin for sockets.

**How to add a new tab kind (checklist):**

1. Contract in `packages/shared/src/<kind>.ts` (schemas, API path constants, limits, events, reducer),
   export from `index.ts`, tests next to it. Add a `CapabilitySchema` entry in `views.ts` (and update
   `notViews` in `views.test.ts` if it is not one of the six views).
2. Daemon module `core/src/<kind>/` (service, routes, tests, `testing/` fakes), wired in
   `core/src/app.ts` (capability list + route registration + close on shutdown); DB migration in
   `core/src/db.ts` if it stores anything; update the capability expectations in `app.test.ts`.
3. Web: `apps/web/src/lib/<kind>/api.ts` (+ stream hook), `views/<kind>/*`, register in
   `views/registry.ts`, add an entry to `HUB_KINDS` (or the views list) in `lib/nav.ts` with its
   `needs`, update `nav.test.ts`.
4. The command bar/quick bar lists one more item: update the counts in `e2e/quick.spec.ts` and
   `e2e-desktop/desktop.spec.ts`.
5. `e2e/<kind>.spec.ts` (axe + zero-error budget), a proof scenario `scripts/proof/scenarios/<slug>.ts`,
   `docs/features/<slug>.md`, `docs/ROADMAP.md`, README, `docs/research/licenses.md`.
6. Desktop: confirm the bundle still works (`pnpm run build`, then the smoke test); add the new
   capability to `apps/desktop/src/smoke.ts` if it ships native or bundled code.
7. CI: add the new test folder to the `Node agent … tests` step in `.github/workflows/ci.yml` if it
   spawns processes (Windows and macOS must run them too).

**Zero-error budget (`e2e/fixtures.ts`).** An auto fixture fails any test on a console error, failed
request or HTTP ≥ 400 unless declared: `budget.allow(/regex/)` takes a regex matched against lines like
`http 400: POST http://…/api/v1/…` and `console.error: Failed to load resource: the server responded
with a status of 400 …`. It already ignores `net::ERR_ABORTED` for the event streams of chat and agent
sessions and the model list (the page cancels those on purpose). Declare an expected 4xx **both** as the
`http …` line and as the matching `Failed to load resource` console line.

---

## 6. Traps and lessons (each of these cost real time)

**Build and test mechanics**

- `tsc` for core and web resolves `@aetheros/shared` from **`dist`**. After changing shared, run
  `pnpm --filter @aetheros/shared run build` before typechecking, building or running e2e. Vitest
  resolves shared from source, so unit tests can pass while `tsc` fails.
- The e2e daemon runs `core/dist/main.js` and serves `apps/web/dist`: **run `pnpm run build` before
  Playwright** or you are testing stale code. `pnpm e2e` does it for you; `pnpm exec playwright test`
  does not.
- Playwright runs with `workers: 1` against one shared daemon and one data dir. Specs must reset the
  state they touch (`resetWorkspace`, `resetAgents`, …) and must not overlap.
- Stress variants that CI is slower than: six busy loops (`for i in 1 2 3 4 5 6; do (while :; do :; done) &
done`, kill them after) and `E2E_SLOW_SAVE=700` (delays every workspace save). A test that reads the
  daemon's layout or reloads right after a click must wait with `saved(page)` / `expect.poll`.
- Vitest's default 5 s per-test timeout is shorter than the explicit waits of tests that spawn
  processes; the root `vitest.config.ts` sets `testTimeout: 30_000`.
- Desktop e2e needs Xvfb: `xvfb-run -a pnpm exec playwright test -c playwright.desktop.config.ts`.
  The packaged smoke test: `cd apps/desktop && AETHEROS_SMOKE_REPORT=<file> xvfb-run -a
./node_modules/.bin/electron . --no-sandbox --smoke-test`, then read the file for `SMOKE_OK`.
  Dbus errors in its output are harmless.
- `pnpm verify` = format:check + typecheck + `eslint --max-warnings=0` + vitest + build. Run
  `prettier --write` on files you touched; CI fails on formatting.
- Running a command with `cd` into a sub-folder changes the tool's working directory for later calls;
  always use absolute paths or `cd /home/user/commandmesh &&`.

**UI and interaction**

- dnd-kit swallows the first click for ~50 ms after a drag; do not click immediately after `drag()`.
- The command bar's results depend on `/health` having answered (`kindsReady`); tests must wait for the
  option a person would see before pressing Enter.
- A focused terminal must receive every key; the page only handles chords made for terminals.
- Enter or any key in the agent message box must **never** answer an approval (there is a test).
- `aria-label`s on list buttons must contain their visible text (axe `label-content-name-mismatch`).

**Daemon and protocol**

- SSE: set headers before the first write, and test the header ordering (a real bug in S4a).
- A registry list must `ORDER BY created_at, rowid` (identical timestamps otherwise sort by random id).
- Stop must not let a stubborn child live on: POSIX children are `detached` and killed by process
  group; Windows uses `taskkill /T`. Windows `.cmd` shims are launched through
  `cmd.exe /d /s /c ""path" "arg""` with every part quoted, and arguments containing cmd metacharacters
  are refused (`UnsafeArgumentError`). Only unit tests and CI exercise this; nobody has used it on a
  real Windows PC.
- `child-env.ts` strips `AETHEROS_*` (the owner token among them) and `ELECTRON_RUN_AS_NODE` from every
  child environment. In the packaged app `process.execPath` is the Electron binary, so a child cannot
  be "node": that is why the smoke test checks the agent registry, not an agent round trip.
- Provider fallback after the first streamed text or tool side effect is forbidden; keep a test.
- **`node:path`'s `delimiter` and `sep` belong to the machine running the code**, not to the platform
  you are modelling. Code that is tested with an injected `platform` must use `posix.delimiter` /
  `win32.delimiter` (it did not, and the Windows CI job found it: `findExecutable` split a POSIX
  `PATH` on `;`). A Linux host cannot catch this; only the Windows job can.
- **On Windows a folder stays locked for a moment after the process that used it has exited**
  (`EBUSY`), and **only the asynchronous `fs/promises.rm` retries that error; `rmSync` throws at
  once**, however large `maxRetries` is. Found the hard way: the agent tests' teardown failed on the
  Windows job for three CI rounds, with no agent alive, an empty folder, and PowerShell's `Remove-Item`
  removing it a moment later. In any test that starts a child process in a temp folder, wait for the
  process to exit and then `await rm(folder, { recursive: true, force: true, maxRetries: 20,
retryDelay: 100 })`. `AgentService.processIds()` exists for the wait.
- **Read the check-run annotations** (`gh api repos/YAdlerHub/commandmesh/check-runs/<id>/annotations`):
  failing vitest tests on CI show up there with the file, line and message even though the Actions log
  is not readable. The check-run id comes from the check-runs listing (`.id`).

**Process and tooling in this environment**

- `pnpm verify`, e2e, proof and builds each take minutes; run long jobs with a generous `timeout`.
- The user nudges "say what you are doing" when a turn is quiet; answer in one line, then continue.
- Tool names are case-sensitive (`Bash`, not `bash`).
- Context compaction happened several times. Keep this journal and the commit messages current so a
  restart loses nothing; commit logical groups with explanatory bodies.

---

## 7. S4c in detail: coding agents over the Agent Client Protocol

### 7.1 What it is for the user

A tab kind **Coding agent** (`Ctrl+K` → "coding agent"). A start form lists the agents the daemon found
(Gemini CLI via `gemini --acp`; Claude via the `claude-agent-acp` adapter; "not installed" ones show the
install hint and cannot be chosen; the person can **add an agent of their own**: name, absolute command,
arguments one per line) and the folder to work in. The transcript streams the agent's messages,
thoughts, plan, tool calls and **file changes as diffs**. **Every approval request is shown in the
page and only a person's click answers it.** Stop cancels the turn (and any pending approval, never
approving it). A sign-in panel appears when the agent says it needs authentication. The Hub lists agent
sessions with "N to approve" badges and lets you open, End or Remove them.

### 7.2 Protocol facts (verified against the real SDK and the real Gemini CLI 0.73.0)

- Package `@agentclientprotocol/sdk` **2.13.2** (Apache-2.0), pinned exactly in `core/package.json`.
  2.x API: `client({name})` → `.onRequest(methods.client.session.requestPermission, …)`,
  `.onNotification(methods.client.session.update, …)`, `.connect(stream)` →
  `{agent, closed, close()}`; `ctx.request(methods.agent.initialize | authenticate | session.new |
session.prompt, params)`, `ctx.notify(methods.agent.session.cancel, {sessionId})`; `agent({name})`
  builds the agent side (used for the fake agent); `ndJsonStream(Writable.toWeb(stdin),
Readable.toWeb(stdout))`; `RequestError.authRequired()` is code `-32000`; `PROTOCOL_VERSION` is 1.
- `gemini --acp` → `initialize` returns protocol 1, agentInfo `Gemini CLI` 0.73.0 and auth methods
  `oauth-personal`, `gemini-api-key`, `vertex-ai`, `gateway`. `session/new` without credentials fails
  with `-32000 "Gemini API key is missing or not configured."` → we show the sign-in panel.
- We advertise client capabilities `fs: {readTextFile:false, writeTextFile:false}, terminal:false`
  (agents use their own tools and ask through `session/request_permission`).

### 7.3 Design decisions (mine, in force)

- Capability `agent` is always advertised (the registry says per agent whether it is installed).
- **Sessions live in memory only** (not persisted; they do not survive a daemon restart). Agent
  _definitions_ (custom agents) are stored in SQLite (migration 4, table `agent_definitions`).
- **Approvals are never answered by the daemon.** Stop, the agent exiting, or closing cancel them with
  outcome `cancelled`; nothing is ever auto-approved. "Always allow" options are remembered by the
  agent itself, not by us (stated in the docs and in the card).
- Agents authenticate with **their own login/environment**. The daemon's vault is never given to them
  (AGENTS.md separation). The child gets the daemon's environment minus `AETHEROS_*` and
  `ELECTRON_RUN_AS_NODE`.
- Status set: `starting | auth_required | authenticating | ready | running | failed | closed`.
- Stop has a grace timer (`cancelGraceMs`, default 8000): if the agent ignores `session/cancel`, it is
  ended with a notice. Kill has `killGraceMs`.
- Limits: `AGENT_LIMITS` in shared (custom agents 12, concurrent sessions, items 2000 dropping the oldest
  _answered_ first, replay log 1500 events, options per approval).
- Prompts carry a client UUID; sending the same prompt twice is accepted once.

### 7.4 Files

**Committed, local only (not pushed):**

- `6e08f5c` _Agent sessions: ACP contract and daemon_
  - `packages/shared/src/agent.ts` (+test): `AGENT_API`, `AGENT_LIMITS`, definitions, session, item
    schemas (user, agent, thought, tool, permission, notice), `AgentEventSchema`
    (`item.added|item.delta|item.updated|plan.updated|status.changed`), `AGENT_RESYNC_EVENT`,
    `applyAgentEvent` (the reducer), `agentStatusLabel`. `views.ts`: capability `agent`.
  - `core/src/agent/launch.ts` (+test): `findExecutable` (PATH/PATHEXT), `launchSpec`,
    `UnsafeArgumentError`, `killTree`.
  - `registry.ts` (+test): `AgentRegistry`, `BUILT_IN_AGENTS` (gemini, claude), custom agents.
  - `acp.ts`: `AcpProcess` (child process + SDK client; `initialize`, `authenticate`, `newSession`,
    `prompt`, `cancel`, `close`, `waitForEnd`, errors).
  - `service.ts` (+`service.test.ts`, real child processes): `AgentService` (create/boot, authenticate,
    send, runTurn, cancel with grace, `onPermission`/`answer`/`cancelOne`/`cancelPending`, update
    mapping, tool-call merge, shutdown, subscribe with replay/`gone`).
  - `routes.ts` (+`agent.test.ts`, HTTP + SSE): `GET/POST /api/v1/agent/agents`, `DELETE …/agents/:id`;
    `GET/POST …/sessions`, `GET/DELETE …/sessions/:id`, `POST …/:id/stop|authenticate|prompts|cancel|
approvals/:requestId`, `GET …/:id/events` (SSE).
  - `testing/fake-agent.ts`: **protocol-faithful fake agent built on the real SDK** (`/edit <path>`,
    `/run <cmd>`, `/plan`, `/think`, `/slow`, `/crash`, `/fail`, `/stubborn`, `/env NAME`; sign-in with
    `--needs-sign-in` or `FAKE_AGENT_AUTH=1`). It never executes anything it is asked to.
  - `gemini.real.test.ts`: opt-in (`AETHEROS_TEST_GEMINI=<path to gemini>`); proves the real CLI
    handshakes and reaches `auth_required`. Skipped otherwise.
  - `child-env.ts`, `folder.ts` (extracted from the terminal service), `db.ts` migration 4, `app.ts`
    wiring (`agent?: {launchDeps?} & Partial<AgentServiceOptions>`).
- `5cc4adf` exported `ToolItemSchema` / `PermissionItemSchema` + fake-agent sign-in switch.
- `47c7fba` _Coding agent tab_: `apps/web/src/lib/agent/{api,useAgentStream}.ts`, `lib/diff.ts` (+test; LCS
  diff with prefix/suffix trim, `MAX_DIFF_CELLS = 2_000_000`), `views/agent/{AgentView,AgentScreen,
StartForm,Items,AgentsPanel,status}.tsx`, registry, `nav.ts` entry, Hub panel.
- `f91479b` `e2e/coding-agent.spec.ts` (15 tests) + fixture change (agent event stream abort ignored) +
  quick-bar counts (now 6: Hub, Mesh, AI chat, Coding agent, Terminal, Settings).
- `37fd7f0` CI runs `core/src/agent` on Windows and macOS, a Windows-only `.cmd` shim test, and the
  desktop smoke test checks the agent registry.

### 7.5 Verified so far (this container, Linux)

- `pnpm exec vitest run`: **54 files passed, 1 skipped; 618 tests passed, 3 skipped**.
- `pnpm verify` green (format, typecheck, lint `--max-warnings=0`, tests, production build including the
  desktop bundle).
- Browser e2e: **134 passed** (full suite, plain). _Not yet re-run_ under six busy loops or with
  `E2E_SLOW_SAVE=700` since S4c landed.
- Desktop e2e under Xvfb: **9 passed**. Packaged `--smoke-test`: `SMOKE_OK` with
  `"agents":{"ok":true,"detail":"agents: gemini, claude"}` and the terminal round trip.
- CI on `3f1d238`: Ubuntu verify + browser e2e, Xvfb desktop e2e, macOS logic tests, **Windows logic tests
  (including the real `.cmd` shim launching the fake agent through `cmd.exe`)** and the Windows
  installer build/install/smoke job all passed. The first Windows run had found two real problems
  (see §6: the PATH delimiter and the EBUSY teardown), fixed at the root.
- Real Gemini CLI 0.73.0: handshake and `auth_required` verified (opt-in test). **No real agent turn
  was ever run** (needs a login this container does not have).
- Fake agent driven by the real SDK client: initialize, auth-required, authenticate, edit permission
  flow, diff content, streaming.

### 7.6 Honest limitations (must be repeated in the feature doc and PR)

- Tests and the proof use the **fake agent**, not a live Gemini/Claude session with a real account.
- Sessions are in memory; a daemon restart loses them (the agent processes die with it).
- "Always allow" is remembered by the agent, not by Tessera.
- **No sandbox**: the folder is only where the agent starts; the agent can do whatever it can do.
- The `fs` and `terminal` client capabilities are not offered; `usage_update`, modes and slash-command
  lists are not shown.
- No notification when an approval waits while you are on another tab (the Hub panel polls every 3 s).
- Windows `.cmd` shim handling is covered by unit tests and a CI test on a real Windows runner (it
  launches the fake agent through a `.cmd` file), not by a hand test on a real PC.
- Codex has no confirmed ACP adapter; Antigravity unverified.
- `@agentclientprotocol/claude-agent-acp` is a documented built-in but was not installed or run here.

---

## 8. Exactly what to do next (ordered)

State at handoff: S4c is pushed (`6e08f5c` … `37fd7f0`, then this journal and three Windows fixes,
head `3f1d238` at the time of writing; use `git log` for the current head). CI on it is green. **The PR
body has no S4c section, there is no recorded proof and no feature doc yet.** I was starting the mutation
checks when the owner asked for this handoff.

**A. Finish S4c (task #16)**

1. **Mutation checks** on the rules that must never regress. Pattern: edit the source, run only the
   relevant test file, expect a failure, then `git checkout -- <file>`.
   - `core/src/agent/service.ts` `onPermission`: resolve the first option immediately (auto-approve) →
     service and e2e "waits for you" tests must fail.
   - `cancelOne`: resolve `{outcome:'selected', optionId: <first>}` instead of `cancelled` → "Stop
     cancels a waiting approval" must fail.
   - `answer`: drop the `pending.options.has(optionId)` check → unknown-option test must fail.
   - `answer`: allow a different second answer → "already answered" test must fail.
   - `send`: drop prompt-id de-duplication → duplicate-prompt test must fail.
   - `applyAgentEvent` (shared): drop the `seq` idempotency guard → reducer test must fail.
   - Web: make Enter in the composer answer the pending approval → e2e "Enter can never answer" fails.
     Any mutation that survives is a real test gap: strengthen the test, not the mutation.
2. **Proof scenario** `scripts/proof/scenarios/agent.ts` (slug `agent`), modelled on
   `scripts/proof/scenarios/terminal.ts` and `hub.ts`: register the fake agent through the owner API
   (`process.execPath` + `--disable-warning=ExperimentalWarning` + the fake-agent path; see
   `addFakeAgent` in `e2e/coding-agent.spec.ts`), then with real typing and clicking: start the agent in
   a temp folder, send `/edit notes.txt`, show the **waiting** approval, click Allow, show the diff;
   a second run where the person rejects; Stop during streaming; the sign-in panel; the Hub list with
   "N to approve". Captions must say the agent is a protocol-faithful fake. Run
   `pnpm proof agent --commit` (needs `pnpm build` first). Media lands in
   `docs/features/media/agent/`.
3. **Docs**: `docs/features/agent-sessions.md` with the same headings as `docs/features/terminal.md`
   (What it does, Architecture, Try it, Tests, Proof, Honest limitations, README-ready snippet), using
   §7 of this journal. Update `docs/ROADMAP.md` (add an S4c row and a paragraph in the status block),
   `README.md` showcase, `docs/research/licenses.md` (flip `@agentclientprotocol/sdk` from "Planned for
   S4c" to "In use (S4c)"). No shortcut changes, so `docs/features/interaction.md` stays.
4. **Phase Gate**: `pnpm verify`; `pnpm e2e` plain; again under six busy loops; again with
   `E2E_SLOW_SAVE=700`; `pnpm e2e:desktop` under `xvfb-run`; packaged `--smoke-test`; a **clean-checkout
   verify** (clone the committed files, `pnpm install --frozen-lockfile`, `pnpm verify`).
5. **Push** `git push -u origin claude/bold-cerf-oro1vd` (retry network errors with backoff). Poll the
   check-runs of the new head until all seven jobs complete (Windows and macOS included). Fix root
   causes if red; never skip or retry to green.
6. **PR #2 body**: start from the live body, add the S4c summary and a verification block in the S4b
   format (commands run and results, mutation checks, "not verified" list), link media pinned to the
   commit SHA, keep the required footer, still a draft. PATCH with `--input <file>`.
7. `SendUserFile` the proof MP4 and key PNGs; mark task #16 completed.

**B. Then the rest of P3**

- **S4d**: a diff viewer for working-tree changes plus Git and PR controls (status, stage, commit,
  branch, create PR through `gh api` or the daemon). `apps/web/src/lib/diff.ts` is reusable. Must run
  in an allowlisted folder/worktree.
- **S4e**: remote execution through nodes (run an agent or terminal on a paired node through the mesh,
  streaming output, cancellation, reconnect replay). Reuse the mesh job protocol and the replay pattern.
- Telemetry: measured token/cache/cost already exist for chat; surface agent usage only when the agent
  reports it (`usage_update` is currently ignored).

**C. Then the remaining views as tab kinds (use the §5 checklist)**

- **P4 Tasks** (#5): board with queued/running/pending-approval/done, linked to worktrees, branches, PRs
  and target nodes; reuse the mesh job model and the approval items from agents.
- **P5 Workflows** (#6): DAG canvas with real execution, streamed node state, conditional routing,
  approval gates, cancellation. Nodes can be chat, agent, terminal or job steps.
- **P6 Memory** (#7): Markdown wiki with SQLite FTS (and vector search), quick capture, opt-in indexing,
  source links, deletion, graph view. Never store credentials in it.
- **P7 Utilities** (#8): URL scraper, defensive secret/regex scanner, prompt/skill library, sandboxed
  browser/computer use, Google Workspace/Firebase status.
- **P8 Android** (#9): Kotlin/Compose thin client (QR pairing, `/api/v1/mobile/*`, `/ws/mesh`). **First
  ask the owner to allow `dl.google.com`**; there is no emulator or KVM here, so verification is limited
  to Gradle build/unit tests, which must be stated honestly.
- **P9 Hardening** (#10): cross-view regression suite, accessibility and performance pass, README
  showcase, the internal rename sweep (see §9).

---

## 9. Open items, risks and the honesty ledger

**Owner-only or unverified**

- Real-PC Windows try-out of the installer (tray, shortcut, login item). The draft-release job has never
  run (it is skipped by design until a tag). Installers are unsigned.
- **Trademark check for "Tessera"** is not done; the name is provisional and comes from one constant
  (`packages/shared/src/brand.ts`). Internal identifiers (`@aetheros/*`, `AETHEROS_*`, `aeos_session`)
  need one separate rename sweep.
- No live provider, no live coding agent session and no real key was ever tested.
- The vault key lives on the same disk as the vault.
- Touch drag-and-drop, non-Chromium browsers, Windows/macOS key delivery for the desktop-only chords
  and a Windows terminal/agent session are not verified (X-server tests and CI only).
- A reload within the workspace save window loses the last change.
- Terminals and agents are **not sandboxed**.
- Arc was never run (closed source); fidelity to it is limited to public documentation and reviews.

**What counts as proven here**

- "Proven" means: unit tests, browser e2e with axe and the zero-error budget, desktop e2e, mutation
  checks on key rules, a recorded and asserted proof, CI green on the pushed head. Anything less is
  called "built" in `ROADMAP.md`. Keep that vocabulary.

---

## 10. Command cheat-sheet

```bash
cd /home/user/commandmesh
pnpm install --frozen-lockfile
pnpm --filter @aetheros/shared run build        # before tsc / e2e after changing shared
pnpm run verify                                  # format:check, typecheck, lint, vitest, build
pnpm exec vitest run core/src/agent              # one folder
AETHEROS_TEST_GEMINI=/path/to/gemini pnpm exec vitest run core/src/agent/gemini.real.test.ts
pnpm run build && pnpm exec playwright test --trace off          # browser e2e (build first!)
pnpm exec playwright test e2e/coding-agent.spec.ts --trace off   # one spec
E2E_SLOW_SAVE=700 pnpm exec playwright test --trace off          # slow-save stress
xvfb-run -a pnpm exec playwright test -c playwright.desktop.config.ts --trace off   # desktop e2e
pnpm proof agent --commit                         # record proof (needs a build); media → docs/features/media/agent
git push -u origin claude/bold-cerf-oro1vd
gh api "repos/YAdlerHub/commandmesh/commits/$(git rev-parse HEAD)/check-runs?per_page=50" \
  --jq '.check_runs[] | [.name,.status,.conclusion]|@tsv'
gh api repos/YAdlerHub/commandmesh/pulls/2 --jq .body > /tmp/body.md      # edit, then PATCH:
gh api -X PATCH repos/YAdlerHub/commandmesh/pulls/2 --input body.json     # {"body": "..."}
```

---

## 11. The owner, and how to work with them

- They want autonomy and finished, proven work, not questions. They trust the decisions made.
- They judge by what they can _see_: recordings of real use, screenshots, a UI that matches the Arc-like
  feel. Tests and diffs alone are not accepted by `AGENTS.md`.
- They want honesty: a clear list of what is verified and what is not. Overclaiming is the worst failure.
- They want everything fitted together: each integrated project must show up in the UI _and_ work in the
  backend, in the same visual style.
- When the owner interrupts, they are usually steering or asking for a status or handoff: stop
  cleanly, commit what is coherent, say what you were doing.

_Written with care so that whoever continues can start from §8 and not repeat any of the above._
