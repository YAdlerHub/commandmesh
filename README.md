# AetherOS / CommandMesh

A local-first, cross-device **personal AI control plane and distributed execution mesh**: one
platform for your AI CLIs, model subscriptions, computers and phone.

> **Status: P2.** The shell, the daemon, the mesh protocol, the node agent, the **Mesh** view
> (view 5 of 6) and the **Electron desktop app** (tray, `Ctrl+Shift+Space` quick command bar,
> window memory, local agent) work end to end and are verified on Linux. A Windows CI workflow
> builds the installer and smoke-launches the installed app (its result is reported in the PR);
> installing it on a real PC is still the final check. The other
> five views are not built yet, and the app says so instead of faking them. Live progress:
> [`docs/ROADMAP.md`](docs/ROADMAP.md).

![Pairing a real node and watching live telemetry](docs/features/media/mesh/clip-02-pairing.gif)

![Quick command bar: Ctrl+Shift+Space, then run a command on a node](docs/features/media/desktop/clip-04-run.gif)

More: [Desktop app feature doc and full recording](docs/features/desktop.md) ·
[Mesh feature doc and full recording](docs/features/mesh.md) ·
[App shell](docs/features/shell.md)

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
