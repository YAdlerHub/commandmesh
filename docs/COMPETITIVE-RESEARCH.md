# Competitive research

Research date: 2026-12-09. This is a design plan for AetherOS / CommandMesh. It is not a claim that any of these products' features exist in this repository.

Current repo status, from [docs/ROADMAP.md](ROADMAP.md): P0 is done (monorepo, shell, proof pipeline, CI). P1 through P9 are not started. None of the six views is built. Do not mark a borrowed idea as implemented until its phase gate passes.

Method: named products and official CLI docs were fetched from primary pages (vendor docs, repository READMEs, LICENSE files, and `microsoft/winget-pkgs` manifests). A value below is tied to a URL that was fetched. If a fact could not be confirmed, it is `n.a.` Ambiguous names are called out instead of collapsed into one product.

Copy rule: "borrow" means reimplement the mechanism in this repo's stack and safety invariants. It does not mean vendor their code, reuse their names, or claim parity. MIT and Apache-2.0 still require preserving copyright and license notices if any of their code is later copied. This plan does not authorize that copy.

Safety bound: this research does not specify exploit, stealth-browsing, CAPTCHA-bypass, or unattended device-takeover workflows. Computer and phone control stay behind explicit consent, allowlists, and approval gates already required by [AGENTS.md](../AGENTS.md).

## Runtime contract

These IDs and flags are the implementation input for environment discovery and the CLI hub. Manifest versions are what was in winget-pkgs on the research date. Discover the installed version at runtime. Do not hard-pin these versions in the installer.

Provider credentials stay in each CLI's own store. They do not go into the Google OAuth vault, client code, or the memory index ([AGENTS.md](../AGENTS.md)). Provider fallback is allowed only before streaming or tool side effects begin.

### Windows package IDs

| Runtime | Package ID | Command | What the manifest actually installs | Do not confuse with |
| --- | --- | --- | --- | --- |
| Codex CLI | `OpenAI.Codex` | `codex` | zip/portable. x64 alias is `codex-x86_64-pc-windows-msvc.exe`. Also ships `codex-command-runner.exe` and `codex-windows-sandbox-setup.exe`. Depends on `BurntSushi.ripgrep.MSVC` and `Microsoft.VCRedist.2015+` | npm package name is `@openai/codex`, not the winget ID |
| Claude Code | `Anthropic.ClaudeCode` | `claude` | portable `claude.exe` | winget locale marks the package Proprietary |
| Antigravity CLI, current | `Google.AntigravityCLI` | `agy` | portable binary, command `agy` | `Google.Antigravity` and `Google.GeminiAPICLI` |
| Antigravity app, not the CLI | `Google.Antigravity` | n.a. (no `Commands:` entry) | Nullsoft installer, protocol `antigravity` | the `agy` runtime |
| Ollama app | `Ollama.Ollama` | `ollama` | Inno setup, default `%LocalAppData%\Programs\Ollama` | the portable zip |
| Ollama CLI zip | `Ollama.Ollama.Portable` | `ollama` | zip of `ollama.exe`; x64 depends on `Microsoft.VCRedist.2015+.x64` | the Inno app, which also registers a service-style install |
| Gemini API CLI | `Google.GeminiAPICLI` | `gemini-api` | portable `gemini-api.exe` | Gemini CLI (`gemini`) and Antigravity CLI (`agy`) |

Sources: [OpenAI.Codex 0.174.0 installer](https://github.com/microsoft/winget-pkgs/blob/master/manifests/o/OpenAI/Codex/0.174.0/OpenAI.Codex.installer.yaml), [Anthropic.ClaudeCode 2.1.332 installer](https://github.com/microsoft/winget-pkgs/blob/master/manifests/a/Anthropic/ClaudeCode/2.1.332/Anthropic.ClaudeCode.installer.yaml), [Google.AntigravityCLI 1.5.27 installer](https://github.com/microsoft/winget-pkgs/blob/master/manifests/g/Google/AntigravityCLI/1.5.27/Google.AntigravityCLI.installer.yaml), [Google.Antigravity 2.39.0 installer](https://github.com/microsoft/winget-pkgs/blob/master/manifests/g/Google/Antigravity/2.39.0/Google.Antigravity.installer.yaml), [Ollama.Ollama 0.40.21 installer](https://github.com/microsoft/winget-pkgs/blob/master/manifests/o/Ollama/Ollama/0.40.21/Ollama.Ollama.installer.yaml), [Ollama.Ollama.Portable 0.40.21 installer](https://github.com/microsoft/winget-pkgs/blob/master/manifests/o/Ollama/Ollama/Portable/0.40.21/Ollama.Ollama.Portable.installer.yaml), [Google.GeminiAPICLI 0.7.0 installer](https://github.com/microsoft/winget-pkgs/blob/master/manifests/g/Google/GeminiAPICLI/0.7.0/Google.GeminiAPICLI.installer.yaml).

`Google.GeminiCLI` was not present under the checked winget-pkgs paths on this date. Gemini CLI's official install path is npm, not winget. See below.

Official Windows installers, in addition to winget:

- Codex: `irm https://chatgpt.com/codex/install.ps1 | iex`, or `npm install -g @openai/codex`. [Codex CLI install](https://learn.chatgpt.com/docs/cli.md).
- Claude Code: `irm https://claude.ai/install.ps1 | iex`, and the same page documents `winget install Anthropic.ClaudeCode`. [Claude Code quickstart](https://code.claude.com/docs/en/quickstart).
- Antigravity CLI: `irm https://antigravity.google/cli/install.ps1 | iex`. [Get started](https://antigravity.google/docs/getting-started.md).
- Gemini CLI: `npm install -g @google/gemini-cli`. Binary name `gemini`. [Gemini CLI installation](https://geminicli.com/docs/get-started/installation/).
- Ollama: `irm https://ollama.com/install.ps1 | iex`. The Windows docs also point at `OllamaSetup.exe`. [Download Ollama on Windows](https://ollama.com/download/windows), [Windows](https://docs.ollama.com/windows).

Discovery should record package ID, command name, resolved path, and version. A missing sandbox helper is a capability gap, not a reason to switch the session to a bypass flag.

### Antigravity: legacy, then current

Three different things share the name. The hub must not treat them as one runtime.

1. Legacy terminal agent: Gemini CLI (`gemini`, npm `@google/gemini-cli`). On 2026-05-19 Google said it was unifying that terminal experience into Antigravity CLI, and that consumer Gemini CLI requests would stop on 2026-06-18. The same post said Gemini Code Assist Standard and Enterprise licenses were unchanged. [Transitioning Gemini CLI to Antigravity CLI](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/). Antigravity's migration page is for Gemini CLI config, skills, and MCP, via `agy plugin import gemini`. [Migrating from Gemini CLI](https://antigravity.google/docs/cli/gcli-migration.md).
2. Current CLI: `agy`, winget `Google.AntigravityCLI`. The 1.5.27 locale calls it the terminal surface of Antigravity and says it brings Antigravity 2.0 agent capabilities to the terminal. [Google.AntigravityCLI locale](https://github.com/microsoft/winget-pkgs/blob/master/manifests/g/Google/AntigravityCLI/1.5.27/Google.AntigravityCLI.locale.en-US.yaml). License in that locale: Proprietary. Do not vendor the binary.
3. Current desktop app, formerly the Agent Manager: winget `Google.Antigravity`. The 2.39.0 locale says Antigravity 2.0 replaced the Agent Manager and is a standalone app, not an IDE plugin. [Google.Antigravity locale](https://github.com/microsoft/winget-pkgs/blob/master/manifests/g/Google/Antigravity/2.39.0/Google.Antigravity.locale.en-US.yaml). Discover it as an optional installed app. Do not launch it when the user asked for `agy`.

`Google.GeminiAPICLI` / `gemini-api` is a fourth product: a stateless Gemini API client. Its locale describes `--dry-run` as validating a request and printing it with credentials redacted. [GeminiAPICLI locale](https://github.com/microsoft/winget-pkgs/blob/master/manifests/g/Google/GeminiAPICLI/0.7.0/Google.GeminiAPICLI.locale.en-US.yaml). It is not a coding-agent runtime for View 1.

Because the consumer Gemini CLI cutoff date is already past relative to this research date, the Gemini CLI adapter is legacy. If `gemini` is missing or rejects a consumer login, report that and offer `agy`. Do not silently retarget a session that has already started.

### Safe spawn flags

Defaults below are the ones to encode. Bypass, yolo, and danger-full-access flags exist in the docs. They are not hub defaults. A user can opt into a broader mode per session, with the mode visible before the first tool call.

| Runtime | Safe non-interactive shape | Sandbox / approval values to prefer | Do not default |
| --- | --- | --- | --- |
| Codex | `codex exec --json --sandbox workspace-write --ask-for-approval on-request` | `--sandbox` is `read-only`, `workspace-write`, or `danger-full-access`. `--ask-for-approval` documents `on-request` and `never` | `--yolo`, `--dangerously-bypass-approvals-and-sandbox`, `--sandbox danger-full-access`, `--ask-for-approval never` |
| Claude Code | `claude -p --permission-mode default --permission-prompts none` | modes: `default` (alias `manual`), `plan`, `acceptEdits`, `dontAsk`, `auto`. Also `--restricted`, `--tools`, `--disallowedTools`, `--max-turns`, `--max-budget-usd` | `--dangerously-skip-permissions`, `--permission-mode bypassPermissions` |
| Antigravity CLI | `agy -p --output-format json` and `--sandbox` when the OS sandbox exists | `--mode` values documented on the reference page include `default`, `plan`, `accept-edits`, and `auto`. Settings preset `toolPermission` value `request-review` prompts for write, bash, web, and MCP unless an allow rule covers them | `--dangerously-skip-permissions` |
| Gemini CLI (legacy only) | `gemini -p --approval-mode default --sandbox --output-format json` | `--approval-mode` choices: `default`, `auto_edit`, `yolo`, `plan`. `--output-format`: `text`, `json`, `stream-json` | `--yolo`, `--approval-mode yolo`, `--skip-trust` |
| Ollama | not a coding CLI; call the local HTTP API | local base `http://localhost:11434/api`; OpenAI-compatible base `http://localhost:11434/v1`. Cloud base is separate and needs a key | do not send local prompts to `https://ollama.com` unless the user picked a cloud model |

Flag sources: [Codex CLI reference](https://learn.chatgpt.com/docs/cli/reference.md), [Codex approvals and security](https://learn.chatgpt.com/docs/agent-approvals-security), [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference), [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes), [Antigravity CLI commands](https://antigravity.google/docs/cli/reference/), [Gemini CLI cheatsheet](https://geminicli.com/docs/cli/cli-reference/), [Ollama API introduction](https://docs.ollama.com/api).

Notes that change the adapter, not just the flag string:

- Codex docs say `codex exec` is the non-interactive path, and `--json` prints newline-delimited events. The 0.174.0 winget release notes say `codex exec` honors configured approvals and declines requests that need interactive approval. The control plane must surface that decline. It must not retry the same turn with `--yolo`. [Codex reference](https://learn.chatgpt.com/docs/cli/reference.md), [rust-v0.174.0 release notes in the winget locale](https://github.com/microsoft/winget-pkgs/blob/master/manifests/o/OpenAI/Codex/0.174.0/OpenAI.Codex.locale.en-US.yaml).
- The same Codex reference says `codex mcp-server` and the standalone `codex-mcp-server` binary have been removed, and points at the Codex app server instead. P3 should prefer app-server or `codex exec --json` over scraping the TUI. The app-server protocol itself was not fetched for this note; do not invent its methods.
- Claude `--print` / `-p` is the non-interactive mode. `--permission-prompts none` denies prompts when nobody can answer. `dontAsk` denies actions that would prompt. `plan` researches without editing. `auto` is a classifier review mode, not a promise of safety. [Permission modes](https://code.claude.com/docs/en/permission-modes), [CLI reference](https://code.claude.com/docs/en/cli-reference).
- `agy -p` / `--print` / `--prompt` is headless and can emit `text`, `json`, or `stream-json`. `--sandbox` has no effect if the sandbox is unavailable (documented for v1.4.4+). Discovery must report that, not pretend the process is sandboxed. What headless `agy` does when a tool wants approval, if `--dangerously-skip-permissions` is absent, was not fully specified on the fetched reference page. Treat a stalled permission prompt as an error to surface, not as a reason to add the skip flag. [CLI commands](https://antigravity.google/docs/cli/reference/).
- Gemini CLI `--yolo` is documented as deprecated in favor of `--approval-mode=yolo`. Neither is a default. `--allowed-tools` is also marked deprecated. [Gemini CLI cheatsheet](https://geminicli.com/docs/cli/cli-reference/).
- Ollama discovery is `GET /api/tags`, `GET /api/ps`, and `GET /api/version` on the local server. Local requests do not use an API key. Creating or deleting models requires the local server. [Ollama API introduction](https://docs.ollama.com/api).

## What to borrow

Each row is a mechanism, the phase it informs, and the boundary. Parity is not claimed.

### Orca

Identity: `YAdlerHub/orca` is a fork. GitHub reports parent and source `stablyai/orca`, MIT, homepage `https://orca.dev`. Upstream README badge says MIT. The fetched LICENSE copyright line names Lovecast Inc., 2026. [YAdlerHub/orca](https://github.com/YAdlerHub/orca), [stablyai/orca](https://github.com/stablyai/orca), [LICENSE](https://github.com/stablyai/orca/blob/main/LICENSE).

Mechanism, from the bots quickstart: a bot lives in a folder on one computer, runs that computer's already signed-in Claude Code, Codex, or another supported agent, and waits in Orca when it needs a decision. For code changes it hands work to a worker in a new git worktree so the checkout is untouched. Workers and their pull requests stay attached to the bot. Schedules from a template start turned off. [Bots quickstart](https://orca.dev/docs/bots).

Borrow, for P3 and P4: one agent binding per machine, worktree-per-worker, approvals that block the worker instead of auto-continuing, schedules off until the user enables them. Do not copy Orca's bot templates, branding, or UI. The user's fork is a reference checkout, not a subtree to vendor.

### T3 Code

Identity: `pingdotgg/t3code`. README: "The open-source control plane for coding agents." Source is MIT; the README says to fork under your own branding and links a trademarks section. LICENSE copyright is T3 Tools Inc., 2026. Their Windows install ID is `T3Tools.T3Code`. That ID is theirs, not a CommandMesh runtime. [README](https://github.com/pingdotgg/t3code/blob/main/README.md), [LICENSE](https://github.com/pingdotgg/t3code/blob/main/LICENSE).

Mechanism: one server, desktop/web/phone clients showing the same threads; agents already signed in on the machine, including an ACP path; remote access over the LAN, Tailscale, or their own connect product; per-thread worktree; diff, commit, push, pull request. The ACP doc says registry agents install under a tools directory and are SHA-256 checked when a checksum is provided; credentials stay in the agent's own store; file rollback does not rewind the agent conversation, so the next turn is a fresh session with kept history. [README](https://github.com/pingdotgg/t3code/blob/main/README.md), [ACP providers](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-acp.md).

Borrow, for P1, P3, and P4: protocol negotiation with an explicit fallback, checksummed provider installs, credentials left in the provider store, phone as an approval client rather than a second executor, worktree isolation, and honest rollback (files can revert; the model session cannot). Do not copy the T3 name, icons, or connect service. Do not claim ACP parity until an ACP client is implemented and tested.

The README lists agents it can drive, including Claude Code, Codex, OpenCode, Grok, Antigravity, and others, plus any ACP agent. That list is T3's claim. It is not a CommandMesh support matrix.

### Langflow

Identity: `langflow-ai/langflow`. LICENSE is MIT, copyright Langflow, 2024. [LICENSE](https://github.com/langflow-ai/langflow/blob/main/LICENSE). README describes a visual builder, playground, API or JSON export, and MCP server deployment. [README](https://github.com/langflow-ai/langflow/blob/main/README.md).

Mechanism, from the visual-editor docs: a flow is components connected in a workspace; relationships change through edges or ports, not by dragging a node; a locked flow is not editable; Playground runs a flow that has a Chat Input and, for an Agent component, shows tool calls and outputs; Share can emit API snippets or an export. [Use the visual editor](https://docs.langflow.org/concepts-overview).

Borrow, for P5: a real canvas with ports, a lock state, a playground that shows tool calls, and export of the graph as data the daemon can run. Cancellation, approval gates, and streamed node state are already required by [AGENTS.md](../AGENTS.md); Langflow's fetched page does not document those, so do not claim they come from Langflow. Do not embed Langflow or copy its component catalog.

### Agent Orchestrator

The name matches more than one project. The product intended here is Orchestrator.inc, `OrchestratorInc/agent-orchestrator`. Apache-2.0. [LICENSE](https://github.com/OrchestratorInc/agent-orchestrator/blob/main/LICENSE), [README](https://github.com/OrchestratorInc/agent-orchestrator/blob/main/README.md).

Mechanism: a local daemon the desktop app starts; each worker is one task, one coding agent, and one isolated workspace; Git-backed workers get their own branch and worktree; the board derives columns from session, pull request, CI, and review facts rather than from a hand-moved card; temporary browser profiles are isolated per worker, and named profiles that reuse cookies are an explicit choice.

Borrow, for P4 and P7: derived board state (queued, running, needs-approval, done) from job and git facts; one worktree per task; browser profile isolation by default. Do not copy their telemetry implementation or claim the same privacy properties. Apache-2.0 patent and notice terms apply if any of their code is later used. This plan does not copy it.

The other project is AWS `awslabs/cli-agent-orchestrator` (CAO). Also Apache-2.0. It runs a local `cao-server`, keeps provider CLIs as full processes in isolated terminal sessions, and gates its agent-plugin UI and HTTP routes off unless an environment variable enables them. [README](https://github.com/awslabs/cli-agent-orchestrator/blob/main/README.md). Borrow only the opt-in boundary: extra control surfaces stay off until configured. Do not mix the two products in the UI or in package names.

### SAG-Wiki

Identity: `Zleap-AI/SAG-Wiki`. MIT, copyright sag contributors, 2026. [LICENSE](https://github.com/Zleap-AI/SAG-Wiki/blob/main/LICENSE). README: local knowledge base, no separate database to install, index and retrieval without LLM calls, answers that open the source, agent access through a skill file. It also claims a retrieval benchmark. That benchmark is not adopted here. [README](https://github.com/Zleap-AI/SAG-Wiki/blob/main/README.md).

Borrow, for P6: index first without an LLM, keep source links, make deletion and opt-in indexing real, and expose the index to an agent only through an explicit skill or tool. Do not vendor SAG2 or claim its precision.

### Memos

Identity: `usememos/memos`. MIT, copyright Memos, 2025. [LICENSE](https://github.com/usememos/memos/blob/main/LICENSE). README: self-hosted timeline, short or long Markdown notes, tags, data on your own server, sharing is a choice. [README](https://github.com/usememos/memos/blob/main/README.md). Storage engine beyond "your own server" was not confirmed from the README. `n.a.`

Borrow, for P6: quick capture onto a timeline, tags, private by default, and deletion. Do not add a public share surface in the first memory phase.

### Pomelu and Hermes

Pomelu (`ateymoori/pomelu`) is an Android and iOS client for Hermes Agent, not a general mesh client. Apache-2.0. It requires Hermes Agent 0.21.5 or newer. [README](https://github.com/ateymoori/pomelu/blob/main/README.md), [LICENSE](https://github.com/ateymoori/pomelu/blob/main/LICENSE). Architecture: a thin client; screens are projections of one gateway; JSON-RPC over a WebSocket with sequence de-dup and replay; a redacting logger; secrets in platform secure storage. [Architecture](https://github.com/ateymoori/pomelu/blob/main/docs/ARCHITECTURE.md).

Hermes Agent (`NousResearch/hermes-agent`) is MIT, copyright Nous Research, 2025. [LICENSE](https://github.com/NousResearch/hermes-agent/blob/main/LICENSE). README describes a messaging gateway, FTS5 session search, isolated subagents, and several execution backends. It also says forks must not reuse Nous Research's OAuth client ID. [README](https://github.com/NousResearch/hermes-agent/blob/main/README.md).

Borrow, for P1 and P8: the phone is a projection of daemon state, with replay on reconnect and no second copy of job logic. Pairing tokens and revocation stay in the CommandMesh protocol, not the Hermes protocol. Do not embed Hermes or reuse that OAuth client.

### GraphCode

Two unrelated repositories use this name. Do not merge them.

- `ericnerwala/GraphCode`: MIT, copyright Eric Nerwala, 2026. [LICENSE](https://github.com/ericnerwala/GraphCode/blob/main/LICENSE). README: on start, incrementally indexes the repo into `.graphcode/graph.db` with tree-sitter WASM, git history, and Markdown; a ranked context pack is injected before the first token; the same graph is available over CLI and MCP without an API key; reliability checks are off by default and only append advice. [README](https://github.com/ericnerwala/GraphCode/blob/main/README.md). Borrow, later than the first P6 slice: an optional local code graph as a context source, with a token budget and advisory checks. Do not write a `.graphcode` directory into user repos unless the user turns indexing on. Do not treat their benchmark numbers as requirements.
- `scgopi/GraphCode`: a macOS app and daemon that attaches to live coding-CLI sessions and connects them with edges. README says the app and daemon are Functional Source License v1.1 with a future MIT conversion, and that the FSL does not permit shipping a competing commercial product built from that software. GraphcodeKit and `graphcode-cli` are described as MIT. [README](https://github.com/scgopi/GraphCode/blob/main/README.md). Borrow the idea only: orchestration state lives outside the project folder, sessions are attachable, edges are explicit. Do not copy the app, daemon, or their code into this repo.

### ccstatusline

Identity: `sirmalloc/ccstatusline`. MIT, copyright Matthew Breedlove, 2025. [LICENSE](https://github.com/sirmalloc/ccstatusline/blob/main/LICENSE). Usage: interactive TUI when stdin is empty; piped mode parses Claude Code status JSON from stdin and prints a status line. Widgets include model, context window, and git. One widget looks up the signed-in account email from `api.anthropic.com`. [Usage](https://github.com/sirmalloc/ccstatusline/blob/main/docs/USAGE.md).

Borrow, for P3 telemetry: read structured usage events the CLI already emits. Do not scrape ANSI. Do not call Anthropic to resolve an account email. Do not render fabricated zero metrics when the CLI has not reported a number ([AGENTS.md](../AGENTS.md)).

### OpenHands

Identity: `OpenHands/OpenHands`. MIT, copyright OpenHands contributors, 2025. [LICENSE](https://github.com/OpenHands/OpenHands/blob/main/LICENSE). Current README describes Agent Canvas: a local stack, switchable agent backends, host execution versus a shared Docker sandbox versus one container per conversation, and loopback-only listeners for the local dev path. The host-execution mode warns that the agent gets full filesystem access. [README](https://github.com/OpenHands/OpenHands/blob/main/README.md).

Borrow, for P1 and P3: loopback by default, an explicit isolation mode per job, and a visible warning when a job is about to run on the host with broad filesystem access. Allowlisted directories and worktrees remain the CommandMesh default. Do not ship a "full filesystem" mode as the happy path.

### Browser Use

Identity: `browser-use/browser-use`. MIT, copyright Gregor Zunic, 2024. [LICENSE](https://github.com/browser-use/browser-use/blob/main/LICENSE). README: the agent writes Python into a persistent REPL; the browser is driven through harness helpers and Chrome DevTools Protocol. Domain allow and deny lists exist. The page warns this is not a sandbox and that model-written Python can read secrets. Cloud features include stealth browsers, CAPTCHA solving, and proxy rotation. Those cloud features are out of scope here. [README](https://github.com/browser-use/browser-use/blob/main/README.md).

Borrow, for P7: a separate browser tool with an allowlist, visible live state, and human approval before a sensitive action. Do not adopt stealth, CAPTCHA bypass, or proxy rotation. Do not expose a debugging port on a non-loopback address.

### UI-TARS Desktop

Identity: `bytedance/UI-TARS-desktop`. Apache-2.0. [LICENSE](https://github.com/bytedance/UI-TARS-desktop/blob/main/LICENSE). GitHub reports the repository archived by the owner on 2026-11-09 and read-only. [Repository](https://github.com/bytedance/UI-TARS-desktop). README splits the stack into Agent TARS (CLI and Web UI, MCP tools) and UI-TARS Desktop (a native GUI agent with local and remote computer and browser operators). [README](https://github.com/bytedance/UI-TARS-desktop/blob/main/README.md).

Borrow, for P7 only as a later operator surface: local versus remote execution is an explicit choice, and GUI actions are not folded into the coding-CLI session. The repo is archived, so do not depend on it. Do not implement an unattended remote operator in the phases below.

### DroidRun

The named project now resolves to `droidrun/mobilerun`, not a repository named `droidrun` at the org root. MIT, copyright Niels Schmidt, 2025. [LICENSE](https://github.com/droidrun/mobilerun/blob/main/LICENSE). README: Android and iOS control through a Portal app, an accessibility service the setup enables, and ADB with USB debugging for the documented Android path. Agents can use the accessibility tree, screenshots, or screenshot-only mode, and can tap, swipe, and type. [README](https://github.com/droidrun/mobilerun/blob/main/README.md).

This does not belong in the Android companion. [AGENTS.md](../AGENTS.md) defines `/apps/mobile` as a thin client. Borrow only the consent rule: device control is a separate, opt-in operator, never enabled by install or pairing. No phase below builds that operator. Do not document Portal, accessibility, or ADB setup in this repo as a user flow.

## Unverified or ambiguous

- "Agent Orchestrator" without a URL could mean Orchestrator.inc or AWS CAO. Both are recorded above. A third hit, `orca-ae` / runorca.ai, is a different "Orca" and is not the user's fork.
- "GraphCode" without an owner is ambiguous. Both GitHub projects are recorded. Neither is a dependency.
- Gemini CLI has no confirmed winget package ID. Chocolatey and Scoop package names appeared in secondary pages and were not treated as official.
- Ollama's README-level storage and GPU behavior beyond the Windows and API pages were not re-fetched. Use the API pages for the adapter.
- Codex app-server method names: `n.a.` in this note. Read the current app-server doc before coding that adapter.
- Headless `agy` permission behavior without the skip flag: `n.a.` beyond the flags quoted above.
- Langflow's current frontend library (older mirrors mention react-flow) was not confirmed on the fetched docs page. Do not depend on that claim.
- Memos' database engine: `n.a.` from the fetched README.
- T3 trademarks section body: the README links it, but the fetched README body ended before that heading. The branding boundary still holds: do not use their name or icons.
- OpenCode, Kiro, Pi, Muse, and Grok were named by T3 or Orca. Their flags were not fetched. They are not in the P3 provider set.

## Scoped upgrade phases

These slots fit the existing roadmap. They do not add a parallel roadmap and they do not mark anything done.

### P1 — protocol and node agent

- Advertise capabilities the daemon actually has. The shell already hides unimplemented views.
- Job model: allowlisted directory, optional worktree, idempotent dispatch, cancel, reconnect replay. Pomelu's replay idea and OpenHands' loopback default inform this. The wire format stays the shared Zod contract.
- Node discovery records installed commands by the package IDs and binary names above. It does not install a Proprietary CLI without an explicit user action.
- Phone pairing is a thin projection. No Hermes gateway and no device-control Portal.

### P2 — installable desktop shell

- The Windows installer is for AetherOS, not a bundle of Codex, Claude Code, Antigravity, or Ollama.
- Settings can show "not installed" with the official install command and winget ID. Running those installers is a user action, not a silent bootstrap.
- Tray, `Ctrl+Shift+Space`, and window-state persistence stay as already specified. No borrowed chrome.

### P3 — CLI hub

- First adapters, in this order: Codex `exec --json`, Claude Code `-p` with `default` or `dontAsk`, `agy -p` with `--sandbox` when available, Ollama local HTTP. Gemini CLI only if `gemini` is present, labeled legacy, never as a silent fallback target.
- Default flags are the safe column above. A broader mode is a visible per-session choice made before the first tool call.
- If `codex exec` or `claude -p` declines an approval, stop the turn and show the request. Do not relaunch with a bypass flag.
- If `agy --sandbox` is a no-op on that machine, say so before the run.
- Stream parser per CLI. No ANSI scraping. No fabricated token or cost numbers. ccstatusline is the reminder that usage should come from structured fields.
- PTY remains for interactive sessions the user opens on purpose. It is not the automation path.
- Codex app-server is a follow-up inside P3 only after its current protocol doc is read and a mock server exists. Until then the adapter is `codex exec`.

### P4 — task board

- Cards are projections of jobs: queued, running, pending-approval, done. Link each card to a worktree, branch, and target node when those exist.
- One running coding job owns one worktree. Orca and Orchestrator.inc both do this; the implementation is still ours.
- Do not auto-open pull requests. Git publish stays a separate confirmed action.

### P5 — workflow canvas

- Graph of real steps, ports, streamed state, conditional edges, approval gates, cancellation. Langflow contributes the editor/playground split, not its runtime.
- A workflow step that calls a CLI uses the P3 adapter and the same safe flags. A workflow cannot set `--yolo` or `--dangerously-skip-permissions` unless that session's visible mode already allows it.
- Do not import scgopi/GraphCode.

### P6 — memory

- Markdown notes, SQLite FTS, opt-in indexing, source links, deletion. SAG-Wiki's "index without an LLM, then cite the source" is the retrieval rule. Memos' private timeline is the capture rule.
- A code graph in the ericnerwala sense is optional and off by default. It must not upload the repo to build the index.
- Memory never stores CLI credentials or OAuth tokens.

### P7 — utilities

- URL fetch and defensive secret scan stay local and explicit.
- Browser tool, if built: loopback, allowlist, approval before a sensitive action. No stealth, no CAPTCHA bypass, no hosted browser cloud.
- GUI or computer-use operator is out of this phase. UI-TARS is archived and is a reference only.
- Integrations show Google Workspace and Firebase status only when those connections exist. No fake connected state.

### P8 — Android companion

- Kotlin thin client, QR pairing, the existing mobile API. Pomelu is the pattern: project gateway state, redact logs, keep secrets in platform storage.
- DroidRun / Mobilerun is not the companion. No accessibility service, no ADB control, no unattended taps.

### P9 — proof

- Each of the above needs the existing proof gate: `pnpm verify`, `pnpm e2e`, and a real walkthrough under `docs/features/`. A competitive note is not proof.
- Adapter tests use fake CLI shims, as [docs/ROADMAP.md](ROADMAP.md) already says. Do not require live vendor logins in CI.

## Non-goals

- No parity claims with Orca, T3 Code, Orchestrator.inc, Langflow, or OpenHands.
- No vendoring of Proprietary CLIs (`agy`, Claude Code) or of FSL-covered GraphCode.
- No default bypass, yolo, or danger-full-access flags.
- No silent provider switch after output or tool calls start.
- No account email lookup, and no private account data in this repository.
- No offensive, stealth, or unattended device-control workflows.
