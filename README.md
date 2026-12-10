# Tessera (AetherOS / CommandMesh)

A local-first, cross-device **personal AI control plane and distributed execution mesh**: one
platform for your AI CLIs, model subscriptions, computers and phone.

> **Status: P2 + new shell + first part of the Hub.** The Arc-style **Tessera shell** (Spaces,
> Favorites / Pinned / Today / Archive tabs, folders, split view, drag-and-drop, a keyboard map,
> command bar), the daemon, the mesh protocol, the node agent, the **Mesh** view and the
> **Electron desktop app** (tray, `Ctrl+Shift+Space` quick command bar, window memory, local agent)
> work end to end and are verified on Linux. The **AI & CLI Hub** has its first part: encrypted
> provider keys, streaming chat tabs, fallback only before output, and token counts as the
> providers reported them. It was verified against local stand-ins for the providers; **no live
> provider has been tried**. **Terminal tabs** run a real shell in the daemon that keeps going when
> the page closes (not sandboxed; verified on Linux, on Windows only through CI). **Coding-agent
> tabs** run an ACP agent (Gemini CLI, Claude through its adapter, or your own) that asks before it
> acts: only a person can answer a permission request, and Stop cancels, never approves. They were
> verified against a stand-in agent; **no live agent session has been run**. **Git changes tabs** (written, not yet
> through every CI check) show diffs and stage, commit, branch and push (pull requests need `gh`; none was opened for real). Remote
> execution and the other four views are not built yet, and the app says so instead of faking them. Tessera is a provisional name (no
> trademark search yet); internal identifiers still say `aetheros`. Windows CI builds the
> installers, installs them silently and smoke-launches the installed app; trying it on a real PC
> (tray icon, shortcut) is still the final check. Live progress:
> [`docs/ROADMAP.md`](docs/ROADMAP.md). Taking the project over (a new session, model or agent)?
> Start with [`docs/JOURNAL.md`](docs/JOURNAL.md).

![Tessera shell: Spaces, command bar, Favorites and Pinned tabs](docs/features/media/shell/clip-03-tabs.gif)

![Split view, drag-and-drop, pinned folders and the keyboard map](docs/features/media/interaction/clip-01-split.gif)

![AI & CLI Hub: provider keys, streaming chat, fallback before output, measured usage](docs/features/media/hub/clip-02-chat.gif)

![Terminal tabs: a real shell that keeps running when the page goes away](docs/features/media/terminal/clip-03-persist.gif)

![Coding-agent tabs: they ask, you decide](docs/features/media/agent/clip-03-allow.gif)

![Git changes: read, stage, commit, branch, push](docs/features/media/git/clip-03-commit.gif)

![Pairing a real node and watching live telemetry](docs/features/media/mesh/clip-02-pairing.gif)

![Quick command bar: Ctrl+Shift+Space, then run a command on a node](docs/features/media/desktop/clip-04-run.gif)

More: [Desktop app feature doc and full recording](docs/features/desktop.md) ·
[Mesh feature doc and full recording](docs/features/mesh.md) ·
[Tessera shell](docs/features/shell.md) ·
[Split view, drag-and-drop, folders, keyboard](docs/features/interaction.md) ·
[AI & CLI Hub: keys, streaming chat, routing, usage](docs/features/hub-chat.md) ·
[Terminal tabs](docs/features/terminal.md) ·
[Coding-agent tabs (ACP)](docs/features/agent-sessions.md) ·
[Git changes](docs/features/git-changes.md) · [Research and decision record](docs/decisions/0001-ui-direction.md)

## Quick start

```bash
pnpm install
pnpm build
pnpm start      # prints http://127.0.0.1:4317/?token=...; open that link to sign in
```

Add a machine to the mesh: click **Pair device** in the Mesh view, then on that machine run
`node node-agent/dist/cli.js pair --url <address> --code <CODE> --allow <folder>` followed by
`node node-agent/dist/cli.js run`. See [`docs/features/mesh.md`](docs/features/mesh.md).

| Command                      | What it runs                                                          |
| ---------------------------- | --------------------------------------------------------------------- |
| `pnpm verify`                | format check, typecheck, lint, unit tests, production build           |
| `pnpm e2e`                   | Playwright suite incl. axe accessibility, zero console/network errors |
| `pnpm e2e:desktop`           | real Electron app under Xvfb: shortcut, tray-less quit, window memory |
| `pnpm proof <slug> --commit` | scripted real-user walkthrough -> MP4 / GIF / PNG proof               |
| `pnpm proof:desktop`         | the same for the desktop app (screen recording of the real window)    |

## Layout

| Path                   | Purpose                                                      |
| ---------------------- | ------------------------------------------------------------ |
| `packages/shared`      | Zod schemas and API/WebSocket contracts used by every client |
| `core`                 | Fastify daemon: HTTP API, mesh WebSocket, static UI host     |
| `node-agent`           | Cross-platform node daemon: discovery, sandboxed jobs        |
| `apps/web`             | React + TypeScript + Tailwind control-plane UI               |
| `apps/desktop`         | Electron shell: tray, quick command bar, window memory       |
| `e2e`, `scripts/proof` | Regression suite and the proof recorder                      |
| `e2e-desktop`          | End-to-end tests that drive the real Electron app            |
| `docs/features`        | One document per shipped feature, with its proof media       |

Planned: `/apps/mobile` (Android).

## Contributing

Read [`AGENTS.md`](AGENTS.md). Every user-visible change ships with screenshots, a screen
recording of the running app, and a `docs/features/<slug>.md`. Nothing is merged without the
owner's sign-off.
