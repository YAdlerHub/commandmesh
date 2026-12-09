# App shell and honest navigation (P0)

The foundation every later view plugs into: a dense dark control-plane shell served by a local
daemon, with navigation that cannot promise something the running system does not provide.

## What it does

- **Live daemon status.** The overview polls `GET /api/v1/health` every 5 s, validates each
  response against the shared Zod contract, and shows real version, platform, Node.js version,
  start time and a ticking uptime.
- **Honest views.** All six views appear in the sidebar. A view is enabled only if the daemon
  reports its capability **and** this web build registers a module for it. Views that are not
  built yet (everything except [Mesh](mesh.md) as of P1) read "Not built" / "Not implemented
  yet", are `aria-disabled`, keep a visible focus ring and explain themselves on hover/deep link
  instead of acting as dead buttons.
- **Real failure handling.** If the daemon stops, the UI says so in plain language and offers
  **Retry**; it recovers as soon as the daemon is back.
- **Accessible by construction.** Panels are labelled landmarks, there is one `<h1>` per page,
  and axe (WCAG 2.1 A/AA) is part of the e2e suite in both the online and outage states.

## Architecture

```
packages/shared  Zod contracts: HealthSchema, Capability/VIEWS registry, APP_VERSION
core             Fastify 5 daemon: /api/v1/health, static web hosting, SPA fallback (loopback only)
apps/web         React 19 + Tailwind 4 UI; lib/nav.ts decides which views are enabled
e2e              Playwright suite with a zero-error budget fixture (+ axe)
scripts/proof    Scripted real-user walkthrough recorder -> MP4 / GIF / PNG
```

Design tokens: Obsidian `#0B0F14`, Gunmetal `#141921`, 1px border `#1E2530`, Titanium text
`#E2E8F0`, Precision Cobalt `#3B82F6`. Flat, dense, no gradients, no decorative effects.

## Try it

```bash
pnpm install
pnpm build
pnpm start            # daemon + UI on http://127.0.0.1:4317
```

1. Open the page: the pill reads "Daemon online" and the uptime counts up.
2. Click an unbuilt view in the sidebar (for example **Tasks**): nothing happens, and it is
   labelled "Not built".
3. Visit `/hub` directly: you get an explanation, not a placeholder.
4. Stop the daemon: the pill turns red; start it again and press **Retry**.

## Files

`packages/shared/src/{health,views,version}.ts`, `core/src/{app,main}.ts`,
`apps/web/src/{App.tsx,lib/nav.ts,lib/useHealth.ts,pages/*,components/*}`,
`e2e/{fixtures,shell.spec}.ts`, `scripts/proof/**`, `.github/workflows/ci.yml`.

## Proof

Recorded by `pnpm proof shell` against the built app with a real daemon process: it clicks, tabs,
**kills and restarts the daemon**, and asserts every step. The recording is discarded if any
assertion fails or the page logs any unexpected console/network error.

![Walkthrough](media/shell/demo.gif)

[Full-quality MP4](media/shell/demo.mp4)

| Overview                         | Disabled views                         | Not-implemented page                    |
| -------------------------------- | -------------------------------------- | --------------------------------------- |
| ![](media/shell/01-overview.png) | ![](media/shell/02-disabled-views.png) | ![](media/shell/03-not-implemented.png) |

| Daemon stopped                             | Recovered after restart           | Keyboard focus                         |
| ------------------------------------------ | --------------------------------- | -------------------------------------- |
| ![](media/shell/04-daemon-unreachable.png) | ![](media/shell/05-recovered.png) | ![](media/shell/06-keyboard-focus.png) |

## Honest limitations

- The cursor dot, click ripple and caption bar in the recording are overlays injected for
  readability (headless video has no OS cursor). They never intercept input; the app receives the
  same real mouse and keyboard events a person would send.
- Recorded in headless Chromium on Linux. No view exists yet, so this proves the foundation, not
  the product.

## README-ready snippet

```md
![AetherOS shell walkthrough](docs/features/media/shell/demo.gif)
```
