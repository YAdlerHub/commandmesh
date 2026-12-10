# Contributor and agent instructions

These rules apply to every contributor and coding agent, including Copilot, Claude Code, and Codex. The repository-specific instructions in `.github/copilot-instructions.md` supplement this file.

> **New session, model or agent? Read [`docs/JOURNAL.md`](docs/JOURNAL.md) first.** It records what is built and
> what is only claimed, how to run and prove everything, the traps, and the exact next steps.

## Project direction

Build AetherOS and its CommandMesh networking layer as a local-first, cross-device personal AI control plane. Work incrementally: do not claim a capability is implemented until its end-to-end behavior is real and verified.

- **Desktop and control plane:** The intended desktop app lives in `/apps/desktop`, with core services in `/core` or `/apps/daemon`. The Windows app must be installable as `.exe`/`.msi` and have a Windows build/release workflow. It should support a system tray, `Ctrl+Shift+Space` quick command bar, multi-monitor window-state persistence, and an auto-launch toggle for the local node agent. Its six working views are: (1) AI and local CLI hub with conversations, persistent PTY, diffs, Git/PR controls, Codex CLI, Claude Code, Antigravity CLI, Gemini CLI, cloud Gemini/OpenAI/Anthropic/OpenRouter, Ollama, and measured token/cache/cost telemetry; (2) visual DAG workflow canvas with real execution, streamed node state, conditional routing, approval gates, and cancellation; (3) task board tracking queued, running, pending-approval, and done work linked to worktrees, branches, PRs, and target nodes; (4) searchable living memory/wiki/knowledge graph with Markdown, SQLite/FTS/vector search, quick capture, opt-in indexing, source links, and deletion; (5) mesh and mobile control center with node telemetry, environment scanning/bootstrap, CLI/runtime/Docker/Ollama discovery, QR/token pairing, revocation, and remote dispatch/cancellation; and (6) utilities/security/integrations for URL scraping, defensive secret/regex scanning, prompt/skill libraries, sandboxed browser/computer use, and Google Workspace/Firebase status.
- **Node agent:** `/node-agent/` is a lightweight Windows, Linux, and macOS daemon. It discovers hardware and installed CLIs/models, connects outbound over encrypted WebSockets/WSS or Tailscale using pairing tokens, and runs dispatched work in allowlisted directories and isolated Git worktrees with streaming output.
- **Android companion:** `/apps/mobile` is a native Kotlin/Jetpack Compose/Material 3 thin client using QR pairing, Google Sign-In/Firebase, `/api/v1/mobile/*`, and `/ws/mesh`. Its intended views cover sessions/hub, approvals/workflows, nodes/mesh, tasks/memory, and settings/pairing.
- **Shared contracts:** Keep Zod schemas, TypeScript types, JSON-RPC/WebSocket events, and API contracts in one shared package once the application structure is established; do not duplicate contract types across clients, services, and agents.

## Architecture and safety invariants

- Default to a flat, dense, keyboard-first dark interface: Obsidian `#0B0F14`, Gunmetal `#141921`, borders `#1E2530`, Titanium text `#E2E8F0`/`#E6EDF3`, and Precision Cobalt `#3B82F6`. Do not use neon or purple gradients, cluttered glassmorphism, decorative sparkle icons, fabricated zero-valued metrics, or dead placeholder controls.
- Keep external/local CLI runtimes separate from Google OAuth and the encrypted API/subscription vault. Never expose credentials in client code or memory stores.
- Provider fallback is allowed only before streaming output or tool/CLI side effects begin. Never silently change providers after that point.
- Isolate execution in allowlisted directories and Git worktrees. Design mesh events for idempotency, job cancellation, reconnect replay, and deterministic regression coverage.
- Do not add hollow UI stubs. Controls must work or be clearly unavailable without pretending to perform an action.

## Implementation and verification

- Make focused changes that solve the requested problem; avoid unrelated refactors and dependencies.
- Add regression tests for behavior changes and bug fixes. Use the repository's existing tooling and document any checks that cannot be run.
- Before recommending a PR for merge, verify the relevant typechecks, linters, unit/integration tests, and production builds. Confirm affected UI behavior and layouts have not regressed.
- For changes that add or change user-visible functionality, require key screenshots and a continuous screen recording of the running branch. The recording must show real interaction, primary workflows, and relevant error or edge states. If proof is missing or reveals broken flows, request changes; tests and diffs alone are not sufficient. For non-visual changes, explain why visual proof is not applicable.
- Each feature PR must add `/docs/features/<slug>.md` with architecture notes, user steps, and a README-ready showcase snippet linking its screenshots and demo recording.
- Never auto-merge to `main`. Keep `main` protected and wait for the repository owner's final sign-off after checks and visual proof pass.

## Secrets and generated files

- Do not commit credentials, tokens, private keys, or other secrets.
- Keep build output, dependencies, and temporary artifacts out of commits.
