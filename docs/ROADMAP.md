# Roadmap and live status

Single source of truth for build progress. A phase is **Done** only when its Phase Gate passed:
`pnpm verify` green, `pnpm e2e` green, real-user proof recorded under `docs/features/media/<slug>/`,
and `docs/features/<slug>.md` written. Nothing is marked done on the strength of a diff alone.

| Phase | Scope                                                                     | Status             |
| ----- | ------------------------------------------------------------------------- | ------------------ |
| P0    | Monorepo, tooling, design tokens, app shell, proof pipeline, CI           | **Done**           |
| P1    | Core + mesh protocol + node agent + View 5 (Mesh & Mobile Control Center) | **Done**           |
| P2    | Electron desktop app, tray, `Ctrl+Shift+Space`, installer, release flow   | **Built**          |
| S0    | Research record: Arc UX, landscape, licence register, ADR 0001            | **Done**           |
| S1    | Tessera shell: Spaces, tiers, tabs, command bar, daemon workspace API     | **Built**          |
| S2    | Split view, drag-and-drop, pinned folders, full keyboard map              | **Built**          |
| S4a   | Hub: provider keys, streaming chat tabs, routing, measured usage          | **Built**          |
| S4b   | Hub: persistent terminal tabs (real shells that outlive the page)         | **Built**          |
| S4c   | Hub: coding-agent sessions over ACP, with approvals                       | **Built**          |
| S4d   | Hub: Git changes tab (diffs, stage, commit, branches, push, PR)           | Written, not gated |
| P3    | View 1: AI & CLI Hub (ACP client, provider router, PTY tabs, telemetry)   | In progress        |
| P4    | View 3: Task board                                                        | Not started        |
| P5    | View 2: Workflow canvas                                                   | Not started        |
| P6    | View 4: Memory, wiki and knowledge graph                                  | Not started        |
| P7    | View 6: Utilities, security and integrations                              | Not started        |
| P8    | Android companion app                                                     | Not started        |
| P9    | Cross-view regression suite, accessibility/perf pass, README showcase     | Not started        |

S1 is **Built**, not Done: it is verified on Linux (unit, browser e2e with axe and a zero-error
budget, desktop e2e, recorded proofs). What is still open is CI on the renamed Windows workflow, the
owner's visual sign-off on the new look, and a trademark check on the provisional name **Tessera**.
Arc could not be forked or run (closed source, sunsets 22 Dec 2026), so the shell reimplements its
documented interaction model; see [ADR 0001](decisions/0001-ui-direction.md) and `docs/research/`.

S2 is **Built**, not Done, on the same terms as S1: unit tests (rules were mutation-checked), 97
browser e2e, 40 of them new, with real mouse drags and key presses (plain and under CPU load), a desktop e2e that
sends real X key events to the Electron window, and a recorded, asserted proof. Not verified: touch
dragging, other browsers, and key delivery on Windows and macOS, where the browser-reserved chords
(`Ctrl+W`, `Ctrl+Tab`, `Ctrl+1…9`) have only been tried through an X server. See
`docs/features/interaction.md`.

S4a (the first part of P3) is **Built**, not Done: an encrypted key vault, five model providers, chat
tabs whose replies run inside the daemon, a router that may fall back only before any text has been
shown, and token counts that are only ever what a provider reported. It is verified against local
stand-ins for the providers' streaming formats (unit, integration through the real daemon, 12 browser
e2e with axe, a recorded and asserted proof). **No live provider has been tried**, there is no key
here, and the vault key lives on the same disk as the vault. See `docs/features/hub-chat.md`.

S4b is **Built**, not Done: terminal tabs run a real shell in the daemon, keep it running when the page
goes away, resume without repeating or losing output after a dropped connection, and list in the Hub.
Verified by unit and daemon tests (including a real shell), 10 browser e2e with axe, mutation checks
and a recorded, asserted proof, and the packaged Linux app's smoke test starts a terminal. **Not
verified:** a Windows desktop (CI runs the real-shell tests under ConPTY and the installer's smoke
test starts a terminal, but nobody has used one), and a terminal is **not sandboxed** (the folder only
sets where it starts). Still to come in P3: remote execution through nodes (S4e). See `docs/features/terminal.md`.

S4c is **Built**, not Done: coding-agent tabs start an agent (Gemini CLI, Claude through its adapter, or
one you add) as a child process of the daemon over the Agent Client Protocol, stream its replies, plans,
thoughts and tool calls, show edits as diffs, and park every permission request until a person answers
it: nothing in the daemon or the page can pick an option on its own, Enter in the message box cannot,
and Stop cancels, it never approves. A session outlives the page and resumes after a dropped
connection. Verified by unit and daemon tests with real child processes and the real SDK, 16 browser
e2e with axe, 15 mutation checks (all caught, after one test was strengthened and one missing
reconnect test was added), CI on Windows and macOS (it found and fixed two real Windows problems), a
recorded, asserted proof, and the packaged Linux app's smoke test. **Not verified:** any live agent
session. The tests and the recording use a protocol-faithful stand-in agent; the real Gemini CLI was
checked only as far as its handshake and its "sign in first" answer, and the Claude adapter was not
installed. Agents are **not sandboxed**, and sessions live in memory. See
`docs/features/agent-sessions.md`.

S4d is **written but not gated** (local verify, browser e2e, desktop e2e and smoke pass; the Windows logic CI job is red on one test, a short-vs-long temp path in `core/src/git/git.test.ts`, so it is not called Built): a Git tab shows staged, changed and untracked files with a line diff, stages, commits, switches and creates branches, pushes, and opens a pull request through `gh` (disabled with the reason when `gh` is missing). Verified against real git repositories (28 daemon tests), 10 browser e2e with axe, 8 mutation checks and a recorded proof. **Not verified:** a real pull request on GitHub; there is no directory allowlist yet. Remaining in P3: remote execution through nodes (S4e). See `docs/features/git-changes.md`.

P2 is **Built**, not Done: it is verified on Linux, and Windows CI builds both installers, installs
them silently and smoke-launches the installed app. Still outstanding is trying it on a real Windows
PC (tray icon, shortcut, login item), which only the owner can do. See `docs/features/desktop.md`.

## Decisions in force

- **Stack:** pnpm workspaces, TypeScript 6.0 (pinned: `typescript-eslint` does not yet support 7),
  Fastify 5 core, React 19 + Vite + Tailwind 4 UI, Electron desktop shell, Zod 4 shared contracts.
- **One UI:** the daemon serves the web UI on loopback; Electron embeds the same build.
- **Shell:** an Arc-style workspace (Spaces; Favorites / Pinned / Today / Archive; tabs; command bar).
  The layout is stored in the daemon and every change is one command run by one pure function in
  `@aetheros/shared`. Each later phase adds one **tab kind**. `AGENTS.md`'s flat, dense, gradient-free
  look still applies, so Arc's gradients become a flat per-Space accent.
- **Honest UI:** a view is enabled only when the daemon advertises its capability **and** the web
  build ships its module. Everything else renders as "Not implemented yet", never as a stub.
- **Proof:** every user-visible phase ships a scripted, asserted walkthrough recorded as MP4, GIF
  and PNGs (`pnpm proof <slug> --commit`). A failed assertion or any unexpected console/network
  error discards the recording.

## Known environment limits (affect how each phase can be proven)

- No Windows host here: the `.exe`/`.msi` is built on a `windows-latest` runner; real-PC install is
  the owner's final acceptance test.
- No Android SDK/emulator here (`dl.google.com` blocked, no KVM).
- No keys, no CLI logins, and cloud/Ollama hosts unreachable: adapters are tested against
  protocol-faithful mocks and fake CLI shims.
