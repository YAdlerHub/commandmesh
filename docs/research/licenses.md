# Licence register

Every third-party project we installed, copied from, or only studied. Licences were read from the
npm registry (`npm view <pkg> license`) on 2026-12-09 unless noted. A licence is not legal advice; the
owner should review before shipping a commercial product.

## Installed (shipped in the product)

| Package                    | Version checked | Licence    | Notes                           |
| -------------------------- | --------------- | ---------- | ------------------------------- |
| `react-resizable-panels`   | 4.27.2          | MIT        | React 18/19 peer range          |
| `@dnd-kit/core`            | 6.3.1           | MIT        |                                 |
| `@dnd-kit/sortable`        | 10.0.0          | MIT        |                                 |
| `@dnd-kit/utilities`       | 3.2.2           | MIT        |                                 |
| `@agentclientprotocol/sdk` | 2.13.2          | Apache-2.0 | In use (S4c); bundled in daemon |
| `@xterm/xterm`             | 6.0.0           | MIT        | In use (S4b), lazy-loaded chunk |
| `@xterm/addon-fit`         | 0.11.0          | MIT        | In use (S4b)                    |
| `@lydell/node-pty`         | 1.2.0-beta.18   | MIT        | In use (S4b); prebuilt, beta    |

S4a (chat, vault, provider router) added **no third-party dependency**: encryption is `node:crypto`
(AES-256-GCM), storage is `node:sqlite`, and the five provider adapters speak each vendor's public
HTTP streaming API with the built-in `fetch`; no vendor SDK is installed.

## Evaluated, not installed

| Package / project | Licence | Why not                                                                            |
| ----------------- | ------- | ---------------------------------------------------------------------------------- |
| `cmdk`            | MIT     | The repo's own `QuickBar` combobox already provides the same behaviour with tests. |
| `lucide-react`    | ISC     | Icons are drawn inline (small set, no extra dependency).                           |

## Optional external CLIs (user-installed, never bundled)

| Tool                                            | Licence    |
| ----------------------------------------------- | ---------- |
| `@google/gemini-cli` 0.73.0                     | Apache-2.0 |
| `@agentclientprotocol/claude-agent-acp` 0.116.0 | Apache-2.0 |

## Studied only (no code copied)

| Project                                     | Licence (as reported)                                                                         | Caution                                                    |
| ------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Arc                                         | Proprietary, closed source                                                                    | Nothing may be copied; no name, icon or artwork used.      |
| Zen Browser                                 | MPL-2.0 (Wikipedia and several mirrors; not confirmed on the upstream repo from this session) | File-level copyleft if any code were ever copied. None is. |
| LibreChat, AnythingLLM, OpenHands, OpenCode | MIT                                                                                           | Safe to learn from; still not copied.                      |
| Aider, Cline                                | Apache-2.0                                                                                    | Safe to learn from; still not copied.                      |
| Open WebUI                                  | BSD-3 with a branding clause                                                                  | **Must not be copied into a rebranded product.**           |
| LobeChat                                    | Custom community licence                                                                      | **Must not be copied into a rebranded product.**           |

## Rule

Before adding a dependency, check its licence with `npm view <pkg> license`, add a row here, and
refuse copyleft-with-network-clause (AGPL/SSPL) and branding-clause licences.
