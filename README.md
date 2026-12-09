# AetherOS / CommandMesh

A local-first, cross-device **personal AI control plane and distributed execution mesh**: one
platform for your AI CLIs, model subscriptions, computers and phone.

> **Status: P0 foundation.** The shell, shared contracts, daemon, proof pipeline and CI exist and
> are verified. None of the six views is built yet, and the app says so instead of faking it.
> Live progress: [`docs/ROADMAP.md`](docs/ROADMAP.md).

![AetherOS shell walkthrough](docs/features/media/shell/demo.gif)

## Quick start

```bash
pnpm install
pnpm build
pnpm start      # http://127.0.0.1:4317
```

| Command                      | What it runs                                                          |
| ---------------------------- | --------------------------------------------------------------------- |
| `pnpm verify`                | format check, typecheck, lint, unit tests, production build           |
| `pnpm e2e`                   | Playwright suite incl. axe accessibility, zero console/network errors |
| `pnpm proof <slug> --commit` | scripted real-user walkthrough -> MP4 / GIF / PNG proof               |

## Layout

| Path                   | Purpose                                                      |
| ---------------------- | ------------------------------------------------------------ |
| `packages/shared`      | Zod schemas and API/WebSocket contracts used by every client |
| `core`                 | Fastify daemon: HTTP API, mesh WebSocket, static UI host     |
| `apps/web`             | React + TypeScript + Tailwind control-plane UI               |
| `e2e`, `scripts/proof` | Regression suite and the proof recorder                      |
| `docs/features`        | One document per shipped feature, with its proof media       |

Planned: `/apps/desktop` (Electron), `/node-agent`, `/apps/mobile` (Android).

## Contributing

Read [`AGENTS.md`](AGENTS.md). Every user-visible change ships with screenshots, a screen
recording of the running app, and a `docs/features/<slug>.md`. Nothing is merged without the
owner's sign-off.
