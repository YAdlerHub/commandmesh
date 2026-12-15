# CommandMesh (Tessera): blueprint

**Snapshot:** `main` at `f11fabb` (merge of PR #2, 10 Dec 2026). Written 15 Dec 2026 from a read of the
whole tracked tree (481 files), the project's own docs (`AGENTS.md`, `docs/JOURNAL.md`, `docs/ROADMAP.md`,
`docs/NEXT.md`, `docs/features/*`, `docs/research/*`, `docs/decisions/*`), and the CI check-runs of
`f11fabb`. Where this document and the older project docs disagree, the code and the check-runs win;
the disagreements are listed in §7.3.

Repository: `YAdlerHub/commandmesh`. Internal package names are `aetheros` (`@aetheros/*`); the
user-facing name is **Tessera**, a provisional name with no trademark search done.

---

## 1. What it is, in plain words

CommandMesh is a **personal control room for AI tools and your own computers**. You run a small local
server (the _daemon_) on one machine and open its web page, or the desktop app that wraps it. From that
page you can:

- **Chat with AI models** using your own API keys (Anthropic, OpenAI, Google Gemini, OpenRouter, or a local
  Ollama). Keys are stored encrypted on your disk and never shown to the page again.
- **Open terminals** that run a real shell on the machine, and keep running when the page closes.
- **Start coding agents** (Gemini CLI, or Claude Code through an adapter) that run on your machine and
  **ask before they act**. Only a click of yours answers a permission request.
- **See Git changes** for a folder: diffs, stage, commit, branch, push. Opening a pull request uses `gh`.
- **Pair other computers** ("nodes") with a single-use code, see their hardware and installed tools, and
  run commands on them inside folders you have allowed, optionally in a throwaway Git worktree.

The repository contains **no hosted service** of its own. Everything runs on your machines. Nothing in it is
live-tested against a real provider account or a real coding-agent login yet (see §7).

Its purpose, in the owner's words (AGENTS.md, JOURNAL §1.1): a local-first, cross-device **personal AI
control plane** with a Windows installer, a web control plane, a node agent for Windows/Linux/macOS, and
later an Android companion.

## 2. Principles that govern every change

These come from `AGENTS.md` and are enforced by tests, CI, and the proof recordings:

1. **Local-first.** The daemon binds to loopback (127.0.0.1) unless the operator sets
   `AETHEROS_ALLOW_REMOTE=1`. It answers only requests addressed to a loopback name or an allowed host.
2. **Credentials stay out of clients and memory.** Provider keys sit in an AES-256-GCM vault. CLI agents
   use their own logins and never receive the vault. Child processes get the daemon's environment minus
   `AETHEROS_*`.
3. **Provider fallback only before output.** The chat router may switch to the next provider only before
   the first streamed text or tool side effect. It never switches after that.
4. **Work runs only in allowed folders.** Node jobs are checked against allowlisted directories on the
   node itself, with symlinks resolved first, and no shell. Terminals and coding agents are **not
   sandboxed** yet; their folder only sets where they start.
5. **No hollow controls.** A view appears only if the daemon advertises its capability and the web build
   ships its module. Anything else says "not built yet" or shows the reason it is unavailable.
6. **Proof before "built".** `docs/ROADMAP.md` defines _Built_ (tests, browser and desktop end-to-end with
   accessibility checks, mutation checks on key rules) and _Done_ (also CI on the pushed head and a
   recorded, asserted walkthrough). Nothing is called done from a diff alone.
7. **Flat dark interface.** Obsidian `#0B0F14`, Gunmetal `#141921`, borders `#1E2530`, Titanium text, and
   Precision Cobalt `#3B82F6` as the accent. No gradients, glassmorphism, or sparkle icons.
8. **Shared contracts in one place.** Zod schemas and event types live in `packages/shared`, used by the
   daemon, the web app, the desktop app, and the node agent.
9. **The owner signs off.** Pull requests stay drafts. Nothing merges to `main` without the owner's
   approval.

## 3. The six views and where each one stands

The sidebar of the app (the "Tessera shell") has six working views, defined in
`packages/shared/src/views.ts`:

| #   | View                   | Status on `main`                                                                                                                                                                        | Code                                |
| --- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 1   | AI & CLI Hub           | **Built in parts.** Chat and keys (S4a), terminals (S4b), coding agents (S4c) built. Git changes (S4d) merged, Windows CI red (§7.2). Remote execution through nodes (S4e) not started. | `core/src/{hub,terminal,agent,git}` |
| 2   | Workflows (DAG canvas) | Not started                                                                                                                                                                             | none                                |
| 3   | Tasks (board)          | Not started                                                                                                                                                                             | none                                |
| 4   | Memory (wiki, graph)   | Not started                                                                                                                                                                             | none                                |
| 5   | Mesh (nodes and jobs)  | **Built** (phase P1): pairing, telemetry, environment scanner, remote jobs, revocation                                                                                                  | `core/src/mesh`, `node-agent/`      |
| 6   | Utilities              | Not started (scraper, secret scanner, prompt library, sandboxed browser, Google/Firebase status)                                                                                        | none                                |

The desktop app (phase P2: tray, `Ctrl+Shift+Space` quick bar, window memory, installers) and the shell
itself (Spaces, tabs, split view, drag-and-drop, command bar, keyboard map) are **built**. The Android
companion (P8) is **not started**; the planned `/apps/mobile` folder does not exist.

## 4. Architecture

```mermaid
flowchart LR
  subgraph owner["Your devices"]
    browser["Browser tab<br/>(React web UI)"]
    desktop["Tessera desktop app<br/>(Electron: tray, quick bar)"]
  end

  subgraph daemon["core/ daemon (Fastify 5, 127.0.0.1)"]
    shell["Workspace store<br/>Spaces, tabs (SQLite)"]
    hub["AI & CLI Hub<br/>key vault, router, chat"]
    term["Terminals<br/>(node-pty)"]
    agents["Coding agents<br/>(ACP over stdio)"]
    git["Git service<br/>(git, gh)"]
    mesh["Mesh hub<br/>devices, pairing, jobs"]
  end

  subgraph nodes["Nodes (node-agent CLI)"]
    agent["node-agent<br/>Windows / Linux / macOS"]
    jobs["Jobs in allowed folders<br/>and Git worktrees"]
  end

  providers["Model APIs<br/>Anthropic, OpenAI, Gemini, OpenRouter"]
  ollama["Ollama<br/>(local or LAN)"]
  cliagents["Gemini CLI, Claude adapter<br/>(your own logins)"]
  repos["Local Git repositories<br/>and GitHub (via gh)"]
  shellproc["Local shell"]

  browser -- "HTTP and SSE<br/>owner cookie" --> daemon
  desktop -- "starts and supervises" --> daemon
  desktop -- "starts local node" --> agent
  hub -- "HTTPS, your API keys" --> providers
  hub -- "HTTP" --> ollama
  agents -- "stdio, ACP" --> cliagents
  git --> repos
  term --> shellproc
  agent -- "outbound WSS /ws/mesh<br/>pairing token" --> mesh
  agent --> jobs
```

How the pieces fit:

- **The daemon (`core/`)** is one Fastify 5 process with one SQLite file (`node:sqlite`). It serves the
  web build and the API, and owns all long-running work: a chat reply, a shell, an agent process, a node
  job. Closing a browser tab does not stop them.
- **The web app (`apps/web/`)** is React 19 with Vite and Tailwind. It is the same build the desktop app
  embeds. It draws state; the daemon owns it.
- **The desktop app (`apps/desktop/`)** is Electron. It starts the daemon and a local node agent as
  supervised child processes, puts an icon in the tray, and registers the global quick-bar shortcut. It
  ships as an NSIS `.exe` and an MSI through electron-builder on a Windows runner.
- **The node agent (`node-agent/`)** is a command-line daemon (`commandmesh-agent`). It pairs with a
  one-time code, then connects **outbound** to the daemon over WebSocket. It reports hardware and tools,
  and runs jobs it is sent, only inside its allowed folders.
- **The shared package (`packages/shared/`)** holds every contract: schemas, types, the pure reducers
  that both the daemon and the browser run (for example, `applyCommand` for the workspace layout), and
  the event shapes for terminals, agents, hub, mesh and Git.

Patterns used across the code, which future work should reuse:

- **Owner-driven events with a sequence number.** The daemon keeps a bounded replay log. A reconnecting
  client asks only for what it missed (`Last-Event-ID` or `afterSeq`). If the log no longer reaches back,
  the client resynchronises.
- **Idempotent sends.** Every prompt, job dispatch and approval carries a client-generated UUID, so a
  repeat is accepted once.
- **Capability gating.** `/api/v1/health` lists what this daemon can really do; the UI enables only those
  tabs.

### Data the daemon keeps (SQLite, migrations in `core/src/db.ts`)

`devices`, `pairing_codes`, `jobs`, `job_events` (mesh); `workspace_state` (shell layout);
`hub_providers`, `hub_secrets` (encrypted), `hub_prices`, `hub_sessions`, `hub_messages` (AI hub);
`agent_definitions` (custom coding agents); `schema_migrations`. The file lives under `~/.aetheros` unless
`AETHEROS_DATA_DIR` says otherwise, next to the owner token (mode 0600) and the vault key. Honest limit:
the vault key is on the same disk as the vault.

### Security posture, as the code implements it

- Owner access by a token in the data folder, exchanged once for an HttpOnly, SameSite=Strict cookie.
- Host-header allowlist against DNS rebinding; same-origin checks on state-changing requests.
- Pairing codes are single-use, last five minutes, and rate-limited (5 failures a minute). Device tokens
  are shown once; only their SHA-256 is stored.
- Install jobs take only a tool id and a method id. The node looks up the command in its own catalogue, so
  the daemon cannot inject one. Run jobs (a command you type) start without a shell, in an allowed folder,
  with a time limit; Cancel kills the whole process tree.

## 5. Components

| Component                | Path                                      | What it does                                                                                                 | Status                                                                             |
| ------------------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Shared contracts         | `packages/shared/src`                     | Zod schemas, types, pure reducers for workspace, mesh, hub, terminal, agent and Git                          | Built; 21 files                                                                    |
| Daemon wiring            | `core/src/app.ts`, `main.ts`, `config.ts` | Builds the Fastify app, mounts each module, advertises capabilities                                          | Built                                                                              |
| Security and auth        | `core/src/security.ts`, `auth.ts`         | Owner token, cookie, host policy, origin checks, attempt limiter                                             | Built                                                                              |
| Workspace (shell layout) | `core/src/workspace/`                     | Spaces, tabs, tiers, folders, archive; one command reducer shared with the browser                           | Built (S1, S2)                                                                     |
| Mesh hub                 | `core/src/mesh/`                          | Device registry, pairing, job queue and event log, fan-out to UI and nodes                                   | Built (P1)                                                                         |
| AI & CLI Hub: chat       | `core/src/hub/`, `apps/web/src/views/hub` | Key vault, five provider adapters, router (fallback only before output), chat sessions, measured usage       | Built against stand-ins; no live provider run (S4a)                                |
| Terminals                | `core/src/terminal/`                      | Real shells through `@lydell/node-pty`, 256 KiB replay tail with absolute offsets                            | Built; Linux verified, Windows by CI only; not sandboxed (S4b)                     |
| Coding agents            | `core/src/agent/`                         | Agent Client Protocol client, child processes, approvals that only a person answers, diffs, custom agents    | Built; tested with a protocol-faithful fake agent; no live turn (S4c)              |
| Git changes              | `core/src/git/`, `apps/web/src/views/git` | Status, diffs, stage, commit (hooks skipped), branches, push, pull request through `gh`                      | Written and on `main`; Windows logic CI red (S4d)                                  |
| Node agent               | `node-agent/src`                          | Discovery of hardware and CLIs, outbound client with reconnect and replay, sandbox, worktrees, process kill  | Built (P1); Windows and macOS logic tests in CI                                    |
| Desktop app              | `apps/desktop/src`                        | Electron main process, tray, quick bar, window memory, supervisor, smoke test                                | Built (P2); never run on a real Windows PC                                         |
| Browser end-to-end suite | `e2e/`                                    | Playwright specs with axe accessibility checks and a zero-error budget                                       | Built                                                                              |
| Desktop end-to-end suite | `e2e-desktop/`                            | Real Electron app under Xvfb, real key presses                                                               | Built                                                                              |
| Proof recorder           | `scripts/proof/`                          | Scripted real-user walkthroughs that record MP4, GIF and PNG, and fail on any unexpected error               | Built; recordings for shell, interaction, hub, terminal, agent, git, mesh, desktop |
| Continuous integration   | `.github/workflows/`                      | Governance check, typecheck, lint, tests, build, e2e, Windows and macOS logic tests, Windows installer build | Running; see §7.2                                                                  |
| Mobile companion         | `apps/mobile` (planned)                   | Kotlin, Jetpack Compose, Material 3 thin client with QR pairing and Google sign-in                           | Not started                                                                        |

Size, counted with `wc` over tracked files: about 42,000 lines across the shared package, daemon, node
agent, web app, desktop app, browser and desktop tests, and the proof scripts. There are 69 test and spec
files.

## 6. Tools and dependencies

Versions are from the manifests on `main`. Links go to each project's official documentation or
repository. I did not open each link in this session; the names and domains are the official ones.

### 6.1 Language, runtime and build

| Tool                            | Version here            | Used for                                                                 | Official docs                                  |
| ------------------------------- | ----------------------- | ------------------------------------------------------------------------ | ---------------------------------------------- |
| Node.js                         | `>=22.18` (`.nvmrc` 22) | Runtime for the daemon, agent and tools; type stripping runs `.ts` files | https://nodejs.org/docs/latest/api/            |
| `node:sqlite` (built into Node) | with Node 22            | The database                                                             | https://nodejs.org/docs/latest/api/sqlite.html |
| `node:crypto` (built into Node) | with Node 22            | AES-256-GCM vault, tokens, UUIDs                                         | https://nodejs.org/docs/latest/api/crypto.html |
| pnpm                            | 10.28.0                 | Workspaces and lockfile                                                  | https://pnpm.io                                |
| TypeScript                      | `~6.0.3` (pinned)       | Types across every package                                               | https://www.typescriptlang.org/docs/           |
| esbuild                         | `^0.28.2`               | Bundles the desktop app's daemon and agent                               | https://esbuild.github.io                      |
| tsx                             | `^4.23.15`              | Runs TypeScript scripts and the proof recorder                           | https://tsx.is                                 |

### 6.2 Daemon and contracts

| Tool                     | Version here           | Used for                                            | Official docs                                |
| ------------------------ | ---------------------- | --------------------------------------------------- | -------------------------------------------- |
| Fastify                  | `^5.12.8`              | HTTP API and static hosting                         | https://fastify.dev/docs/latest/             |
| @fastify/websocket       | `^11.3.8`              | WebSocket routes (`/ws/mesh`, `/ws/ui`, terminals)  | https://github.com/fastify/fastify-websocket |
| @fastify/cookie          | `^11.1.5`              | Owner session cookie                                | https://github.com/fastify/fastify-cookie    |
| @fastify/static          | `^11.0.0`              | Serves the web build                                | https://github.com/fastify/fastify-static    |
| ws                       | `^8.23.1`              | WebSocket client in the node agent                  | https://github.com/websockets/ws             |
| Zod                      | `^4.6.7`               | Schemas shared by every package                     | https://zod.dev                              |
| @lydell/node-pty         | `1.2.0-beta.18` (beta) | Pseudo-terminals for terminal tabs                  | https://github.com/lydell/node-pty           |
| @agentclientprotocol/sdk | `2.13.2` (exact)       | Agent Client Protocol: client and fake-agent server | https://agentclientprotocol.com              |

### 6.3 Web app

| Tool                                    | Version here                  | Used for                       | Official docs                                               |
| --------------------------------------- | ----------------------------- | ------------------------------ | ----------------------------------------------------------- |
| React and React DOM                     | `^19.3.1`                     | UI                             | https://react.dev                                           |
| Vite                                    | `^8.4.2`                      | Build and dev server           | https://vite.dev                                            |
| Tailwind CSS (with `@tailwindcss/vite`) | `^4.3.5`                      | Styling                        | https://tailwindcss.com/docs                                |
| react-router                            | `^8.5.3`                      | Client routing                 | https://reactrouter.com                                     |
| react-resizable-panels                  | `^4.27.2`                     | Split view                     | https://github.com/bvaughn/react-resizable-panels           |
| @dnd-kit (core, sortable, utilities)    | `^6.3.1`, `^10.0.0`, `^3.2.2` | Drag-and-drop tabs and folders | https://dndkit.com                                          |
| @xterm/xterm and @xterm/addon-fit       | `6.0.0`, `0.11.0`             | Terminal display               | https://xtermjs.org and https://github.com/xtermjs/xterm.js |
| qrcode                                  | `^1.5.4`                      | Pairing QR codes               | https://github.com/soldair/node-qrcode                      |

### 6.4 Desktop app

| Tool             | Version here | Used for                            | Official docs                          |
| ---------------- | ------------ | ----------------------------------- | -------------------------------------- |
| Electron         | `^45.6.2`    | Desktop shell                       | https://www.electronjs.org/docs/latest |
| electron-builder | `^26.18.0`   | `.exe` (NSIS) and `.msi` installers | https://www.electron.build             |

### 6.5 Testing and quality

| Tool                 | Version here                                | Used for                                               | Official docs                             |
| -------------------- | ------------------------------------------- | ------------------------------------------------------ | ----------------------------------------- |
| Vitest               | `^5.1.2`                                    | Unit and integration tests                             | https://vitest.dev                        |
| Playwright           | `^1.63.0`                                   | Browser and desktop end-to-end tests, proof recordings | https://playwright.dev                    |
| @axe-core/playwright | `^4.14.1`                                   | Accessibility checks in browser tests                  | https://github.com/dequelabs/axe-core-npm |
| ESLint               | `^10.16.0` with typescript-eslint `^8.75.0` | Lint, type-aware, zero warnings allowed                | https://eslint.org                        |
| Prettier             | `^3.10.2`                                   | Formatting (CI fails on drift)                         | https://prettier.io                       |
| Xvfb                 | system package                              | Virtual display for desktop tests on Linux             | https://www.x.org                         |

### 6.6 Git, CI and release

| Tool                   | Used for                                         | Official docs                                                     |
| ---------------------- | ------------------------------------------------ | ----------------------------------------------------------------- |
| Git and `git worktree` | Git tab; isolated job folders on nodes           | https://git-scm.com/doc and https://git-scm.com/docs/git-worktree |
| GitHub CLI (`gh`)      | Opens pull requests from the Git tab; optional   | https://cli.github.com/manual/                                    |
| GitHub Actions         | CI on Ubuntu, macOS and Windows; installer build | https://docs.github.com/en/actions                                |

### 6.7 External programs and services it talks to

| Name                                | How it is used                                                                   | Status                                                       | Official docs                                                               |
| ----------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Anthropic API                       | Chat provider with your key                                                      | Adapter tested against a stand-in; no live call              | https://docs.anthropic.com                                                  |
| OpenAI API                          | Chat provider with your key                                                      | Same                                                         | https://platform.openai.com/docs                                            |
| Google Gemini API                   | Chat provider with your key; the endpoint is `generativelanguage.googleapis.com` | Same                                                         | https://ai.google.dev/gemini-api/docs                                       |
| OpenRouter                          | Chat provider with your key; reports cost per reply                              | Same                                                         | https://openrouter.ai/docs                                                  |
| Ollama                              | Local or LAN models; list, chat, pull                                            | Discovery and chat tested against a stand-in                 | https://github.com/ollama/ollama/blob/main/docs/api.md                      |
| Gemini CLI                          | Coding agent over ACP (`gemini --acp`)                                           | Handshake and "sign in first" answer verified; no real turn  | https://github.com/google-gemini/gemini-cli                                 |
| Claude Code through the ACP adapter | Coding agent (`claude-agent-acp`)                                                | Not installed or run                                         | https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp         |
| Codex CLI, Antigravity CLI          | Detected by the node agent only                                                  | No ACP adapter confirmed; Antigravity binary name unverified | https://www.npmjs.com/package/@openai/codex                                 |
| npm, pnpm, Python, Docker           | Discovered on nodes; installable through a confirmed command                     | Discovery tested                                             | https://docs.npmjs.com, https://docs.docker.com                             |
| Tailscale                           | Documented way to reach a node over a private network                            | Not exercised                                                | https://tailscale.com/kb                                                    |
| Firebase and Google Sign-In         | Planned for the Android app and the Utilities status view                        | No code                                                      | https://firebase.google.com/docs and https://developers.google.com/identity |
| Jetpack Compose and Material 3      | Planned Android client                                                           | No code                                                      | https://developer.android.com/jetpack/compose                               |

Licences are recorded in `docs/research/licenses.md`. That register lists eight shipped packages (the
drag-and-drop, split-view, terminal and agent-protocol packages, all MIT or Apache-2.0). It does **not**
yet list Fastify, Zod, React, Vite, Tailwind, Electron, electron-builder, Playwright or the other
packages in the manifests above, so their licences are not recorded in the repository. The register's own
rule says to add them. Arc, Zen, Open WebUI, LobeChat and the others were studied only, and nothing from
them is copied.

## 7. Current status

### 7.1 What is verified, and by what

- **Linux, in CI and locally:** typecheck, lint, unit tests, production build, browser end-to-end tests
  with axe and the zero-error budget, and the desktop end-to-end suite under Xvfb. The check-runs of
  `f11fabb` show the typecheck/lint/test/build/e2e job and the desktop job green.
- **macOS:** the node agent, mesh, terminal, agent, Git and shared-package tests pass on `macos-latest`
  in `f11fabb`.
- **Mutation checks:** key rules (for example, approvals never auto-approved, cancel never approves,
  fallback never after output) were broken on purpose and the tests caught it. JOURNAL §7.5 lists them.
- **Recorded proofs:** `docs/features/media/*` holds recordings for the shell, split view, hub, terminals,
  coding agents, Git changes, mesh and the desktop app. The captions say what is a stand-in.

### 7.2 What is red, on the current head

The check-runs for `f11fabb` (read from GitHub on 15 Dec 2026):

| Check                                                   | Result      |
| ------------------------------------------------------- | ----------- |
| Validate governance files                               | success     |
| Typecheck, lint, test, build, e2e                       | success     |
| Desktop app end-to-end (Electron under Xvfb)            | success     |
| Node agent and desktop logic tests (macos-latest)       | success     |
| **Node agent and desktop logic tests (windows-latest)** | **failure** |

The only failing test in the annotations is `core/src/git/git.test.ts:162`, which expects
`C:\Users\RUNNER~1\AppData\Local\Temp\tessera-git-…` (the 8.3 short name), but git reports
`C:\Users\runneradmin\…` (the long name). The test's temporary folder helper already calls
`realpathSync` (line 34), but the expected value on line 162 does not, so the comparison fails on
Windows. The fix belongs in the test's expected value, not in a skip. The "Build, install and launch
(windows-latest)" installer check does not appear on this head's check-runs: its workflow runs on pull
requests that touch the packaging paths, on version tags and on manual runs, not on a push to `main`.

### 7.3 Where the older docs are out of date

- `docs/JOURNAL.md` (last updated 10 Dec) and `docs/NEXT.md` say S4d is "written, not gated" and that PR
  #2 is still a draft on branch `claude/bold-cerf-oro1vd`. PR #2 was merged to `main` at 10:06 on 10 Dec
  (`f11fabb`), with the Windows test still red.
- `docs/ROADMAP.md` marks S4d "Written, not gated", which matches the Windows failure but not the merge.
- The README says the Windows CI "builds the installers" and that the installer was smoke-tested. That was
  true for the earlier head `e4c40ab`; the current head does not show the installer check.

These documents should be corrected with the fix in §8.

### 7.4 Not verified, and not claimed

- **No live provider call** with a real key, and no live coding-agent turn with a real login.
- **No real Windows PC** has run the installer, the tray, the shortcut, or a terminal. Installers are
  unsigned, so SmartScreen will warn.
- **No real GitHub pull request** has been opened from the Git tab.
- **Nothing is sandboxed** for terminals and coding agents. Agent sessions and their approvals live in
  memory and are lost on a daemon restart.
- **The name "Tessera" has no trademark search.** Internal identifiers (`@aetheros/*`, `AETHEROS_*`, the
  `aeos_session` cookie) still use the old name.
- **Arc** was never run; the shell reimplements its public interaction model.

## 8. Open next steps, in order

1. **Make `main`'s Windows logic job green.** Change the expected value at `core/src/git/git.test.ts:162`
   to the same `realpathSync` form the helper already uses, so both sides compare the long path. Run the
   test on the Windows runner through CI. Do not skip it.
2. **Correct the stale docs** (§7.3): `docs/JOURNAL.md` §0, §3 and §8, `docs/NEXT.md`, `docs/ROADMAP.md`
   (S4d row), and the PR #2 body, which should say what was merged and what is red.
3. **Owner decision before S4e.** `docs/NEXT.md` asks for the owner's go-ahead for remote execution through
   nodes: running an agent or a terminal on a paired node through the mesh, with streamed output,
   cancellation and reconnect replay, in allowlisted folders and worktrees. This blueprint's recommendation
   is to do it, reusing the mesh job protocol and the replay pattern.
4. **Then the remaining views**, in the order `docs/NEXT.md` gives: P4 tasks (board linked to worktrees,
   branches, pull requests and nodes), P5 workflows (DAG with real execution, approval gates,
   cancellation), P6 memory (Markdown wiki with SQLite full-text and vector search, opt-in indexing,
   deletion), P7 utilities (URL scraper, secret and regex scanner, prompt library, sandboxed browser,
   Google/Firebase status).
5. **P8 Android** needs the owner to allow `dl.google.com` for the Android SDK; the build sandbox has no
   emulator, so only Gradle build and unit tests can be verified there.
6. **P9 hardening:** a cross-view regression suite, accessibility and performance pass, a README showcase,
   the internal rename sweep from `aetheros` to the final name, and the trademark check.
7. **Owner-only checks that no agent can do here:** install the installer on a real Windows PC; run one
   real chat with a real key per provider; run one real Gemini CLI turn; open one real pull request from
   the Git tab.
8. **Security follow-ups** the docs already name: a folder allowlist for the Git tab; sandboxing for
   terminals and agents; keeping the vault key somewhere other than beside the vault; saving agent sessions
   across daemon restarts.

## 9. How it connects to your other tools

Only what the repository does today is listed as connected. Plans are marked as plans.

| Your tool or place                                            | Connection today                                                                                                                                                  | Evidence                                                        |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| GitHub (`YAdlerHub/commandmesh`)                              | Hosts the code, the pull requests and the CI. The Git tab can open pull requests through `gh`.                                                                    | `.github/workflows/`, `core/src/git/service.ts`                 |
| Model providers with your own keys                            | Anthropic, OpenAI, Gemini, OpenRouter in the cloud; Ollama on your own network. Keys are entered in the app and stored encrypted.                                 | `core/src/hub/providers.ts`, `packages/shared/src/hub.ts`       |
| Gemini CLI, Claude Code                                       | Coding agents over the Agent Client Protocol, using each tool's own login. The vault is never given to them.                                                      | `core/src/agent/registry.ts`, `docs/features/agent-sessions.md` |
| Codex CLI, Antigravity CLI                                    | Detected on a node so you can see them; no agent adapter yet.                                                                                                     | `node-agent/src/registry.ts`                                    |
| Your computers                                                | Paired as nodes with a single-use code. The node connects out to the daemon; the daemon never connects in.                                                        | `docs/features/mesh.md`                                         |
| Tailscale                                                     | Documented as a way to reach a node over a private network. Not tested.                                                                                           | `AGENTS.md`, `core/src/app.ts` comments                         |
| Docker, npm, pnpm, Python, git                                | Discovered on each node and installable through a command you confirm.                                                                                            | `node-agent/src/registry.ts`                                    |
| Google sign-in and Firebase                                   | **Planned** for the Android app and the Utilities status view. No code yet. The rule is that Google sign-in must stay separate from the CLI agents and the vault. | `AGENTS.md`                                                     |
| Gmail, Google Drive, Notion, Slack, Hugging Face, Claude Docs | **Not connected.** No code in the repository refers to them. The only Google endpoint in the code is the Gemini API.                                              | grep over the tree                                              |

If this blueprint is kept in Notion or elsewhere, it will not update itself: someone has to copy the
status from §7 when it changes.

## 10. Glossary for a reader new to this

- **Daemon:** the background server on your machine that owns all the work and serves the web page.
- **Node:** another computer that has been paired and runs jobs for you. The node agent is the small program
  on it.
- **Mesh:** the set of paired nodes and the connection they keep to the daemon.
- **Pairing:** a one-time code that a node exchanges for its own secret token.
- **Job:** a command run on a node inside an allowed folder, with streamed output and a Cancel button.
- **Worktree (Git):** a second working copy of a repository, created for one job so the original is untouched.
- **ACP (Agent Client Protocol):** a standard way for an editor or app to talk to a coding agent over a pipe.
- **Terminal, PTY:** a real shell attached to a pseudo-terminal, so programs that need a terminal work.
- **Vault:** the encrypted file that holds your model-provider keys.
- **Fallback before output:** if one model provider fails before it has produced any text, the next one in the
  route may answer. Once text has been shown, the router never switches.
- **Capability:** a feature the daemon says it can run. The UI shows only the features it reports.
- **Built, Done:** the project's own terms (§2, item 6). "Built" is tested; "Done" also has CI and a recording.

## 11. Decisions this blueprint records

- The status in §3 and §7 is the one to trust over older project documents, which are listed in §7.3.
- The recommended next build is the Windows fix (§8.1), then S4e (§8.3), then P4 to P7 in order.
- The owner-only checks in §8.7 are the ones that turn "built" into "proven" for the parts that matter most
  to daily use.

---

_This document is documentation only. It has no screenshots or recordings because nothing in the running
product changed._
