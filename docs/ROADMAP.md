# Roadmap and live status

Single source of truth for build progress. A phase is **Done** only when its Phase Gate passed:
`pnpm verify` green, `pnpm e2e` green, real-user proof recorded under `docs/features/media/<slug>/`,
and `docs/features/<slug>.md` written. Nothing is marked done on the strength of a diff alone.

| Phase | Scope                                                                     | Status      |
| ----- | ------------------------------------------------------------------------- | ----------- |
| P0    | Monorepo, tooling, design tokens, app shell, proof pipeline, CI           | **Done**    |
| P1    | Core + mesh protocol + node agent + View 5 (Mesh & Mobile Control Center) | **Done**    |
| P2    | Electron desktop app, tray, `Ctrl+Shift+Space`, installer, release flow   | **Built**   |
| P3    | View 1: AI & CLI Hub                                                      | Not started |
| P4    | View 3: Task board                                                        | Not started |
| P5    | View 2: Workflow canvas                                                   | Not started |
| P6    | View 4: Memory, wiki and knowledge graph                                  | Not started |
| P7    | View 6: Utilities, security and integrations                              | Not started |
| P8    | Android companion app                                                     | Not started |
| P9    | Cross-view regression suite, accessibility/perf pass, README showcase     | Not started |

P2 is **Built**, not Done: it is verified on Linux, and Windows CI builds both installers, installs
them silently and smoke-launches the installed app. Still outstanding is trying it on a real Windows
PC (tray icon, shortcut, login item), which only the owner can do. See `docs/features/desktop.md`.

## Decisions in force

- **Stack:** pnpm workspaces, TypeScript 6.0 (pinned: `typescript-eslint` does not yet support 7),
  Fastify 5 core, React 19 + Vite + Tailwind 4 UI, Electron desktop shell, Zod 4 shared contracts.
- **One UI:** the daemon serves the web UI on loopback; Electron embeds the same build.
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
