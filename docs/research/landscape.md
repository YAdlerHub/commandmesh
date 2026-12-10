# Landscape: open-source projects we studied

The brief was to learn open-source projects with capable tooling, understand how each looks to a user
and how it works underneath, and fit the best ideas into one product. This file records what each is,
what we took, and what we did not. Licence details are in [`licenses.md`](./licenses.md).

> **Honest limits.** This session's GitHub access is limited to this repository, so upstream source
> trees could not be cloned. "Studied" means: read the public documentation, and install the published
> npm package and read what it ships. No project's source was copied into this repository.

## Browser-style shells (the UI direction)

| Project     | What it is                                                         | What we took                                                             | Not taken                                                |
| ----------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------ | -------------------------------------------------------- |
| Arc         | Closed-source browser; sunsets 22 Dec 2026                         | The interaction model: sidebar tiers, Spaces, command bar, split view    | Everything concrete (closed source, nothing to take)     |
| Zen Browser | Open-source Firefox fork with workspaces, split view, compact mode | A second opinion on what Arc-style users expect (workspaces, split view) | Code. It is a whole browser (MPL-2.0), not a React shell |

## Agent protocol and harnesses (stage S4, the AI & CLI hub)

| Project                           | What it is                                                                                        | Decision                                                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Agent Client Protocol (ACP)       | Open JSON-RPC-over-stdio protocol between a client (editor/UI) and a coding agent. TS SDK on npm. | **Adopt.** Our hub is an ACP _client_, so any ACP agent plugs in without bespoke glue.                                                           |
| Gemini CLI                        | Google's CLI agent. Speaks ACP natively.                                                          | **Integrate** as an ACP agent. The exact ACP flag is read from its `--help` before use; one third-party source names `--experimental-acp`.       |
| Claude (agent adapter for ACP)    | Published Apache-2.0 adapter exposing Claude's agent over ACP.                                    | **Integrate when installed and logged in.** Needs the user's own login; tested here only against a fake agent.                                   |
| Codex CLI                         | OpenAI's CLI agent.                                                                               | No confirmed ACP adapter found. Run as a PTY tab until one exists.                                                                               |
| OpenCode, OpenHands, Aider, Cline | Agent harnesses/tools (MIT, MIT, Apache-2.0, Apache-2.0)                                          | **Studied, not embedded.** They are launched as CLIs in PTY tabs; their ideas (diff-first review, repo map, approval gates) inform the hub's UX. |

## Chat UIs

| Project     | Licence note                                                                             | Decision                                                         |
| ----------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| LibreChat   | MIT                                                                                      | Studied for provider-switching and conversation-branching ideas. |
| AnythingLLM | MIT                                                                                      | Studied for workspace-scoped chat and document context.          |
| Open WebUI  | BSD-3 **plus a branding-preservation clause**: cannot be copied into a rebranded product | **Do not copy.** Ideas only.                                     |
| LobeChat    | Custom community licence with restrictions                                               | **Do not copy.** Ideas only.                                     |

## UI building blocks we install (all verified from the npm registry)

| Package                      | Licence    | Used for                                                                                   | Stage |
| ---------------------------- | ---------- | ------------------------------------------------------------------------------------------ | ----- |
| `react-resizable-panels`     | MIT        | Split view with draggable, keyboard-resizable panes                                        | S2    |
| `@dnd-kit/core`, `/sortable` | MIT        | Drag to reorder, pin, favourite                                                            | S2    |
| `@xterm/xterm`               | MIT        | Terminal rendering in PTY tabs                                                             | S4    |
| `@lydell/node-pty`           | MIT        | Prebuilt PTY bindings for the node agent                                                   | S4    |
| `@agentclientprotocol/sdk`   | Apache-2.0 | ACP client connection                                                                      | S4    |
| `cmdk`                       | MIT        | **Evaluated, not adopted** (see ADR 0001): the existing, tested combobox already covers it | -     |

## What this means for "put it all in one place"

The product is one shell with one tab model. Each project above either becomes a **tab kind** (a
terminal running a CLI, an ACP agent session), a **building block** (a library), or **a reference**
(ideas, no code). Nothing is bundled whole.
