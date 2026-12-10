# AI & CLI Hub, part 3: coding-agent tabs (S4c)

A coding agent in a tab, that asks before it acts. The daemon starts the agent as a child process on
the machine it runs on and talks to it over the **Agent Client Protocol (ACP)**; the page shows the
conversation, what the agent did, what it changed as a diff, and, above all, **every question it asks
before it does something risky, which only a person can answer**. Close the tab, reload, open a
second window: the agent is still there and so is the question. Diffs of the working tree, Git/PR
controls (S4d) and running agents on other machines (S4e) are **not** part of this stage.

## What it does

- **Coding agent tabs** (`Ctrl+K`, "coding agent"). Every command makes a **new** tab. A start form
  lists the agents the daemon knows: **Gemini CLI** (`gemini --acp`) and **Claude Code** through the
  `claude-agent-acp` adapter. One that is not installed is shown with the reason and an install hint
  and cannot be chosen; the form says so instead of offering a dead button. You pick the folder it
  starts in (the daemon's home by default).
- **Add an agent of your own** from the same screen: a name, a full path (or a name found on `PATH`)
  and arguments one per line. Anything that speaks ACP over standard input and output works. Your
  agents can be removed again.
- **It asks, you decide.** When the agent wants to do something it considers risky it sends a
  permission request. The page shows it as a card with what the agent passed (a command, a path), and
  the choices the agent offered: _Allow once_, _Always allow_, _Reject_, in the agent's own words.
  **Nothing is pre-selected, nothing takes focus by itself, and Enter in the message box can never
  answer one.** Until you pick, the agent waits.
- **Stop cancels, it never approves.** Stop while an approval waits cancels the request; the agent is
  told it was cancelled, the card says "Cancelled before you answered. Nothing was approved.", and
  the tool call it was for says **Not finished**, not "Waiting". An agent that ignores Stop is ended
  after a grace period, with a notice that says so.
- **Shows what happened.** Replies stream in; thoughts are folded away and kept apart from the answer;
  a plan shows its steps as they are done; a tool call shows its kind, status, the files it touches
  and, for an edit, a **line diff** of exactly what changed (old and new text, from the agent's own
  report).
- **Signing in is the agent's own.** If the agent says it needs a sign-in (Gemini CLI without a key
  does), the tab shows each method it offers and a button per method; nothing saved in Tessera is
  ever given to the agent. The message box is disabled with the reason until it is signed in.
- **It outlives the page.** The session belongs to the daemon. The page reads it, follows its events
  from the sequence number it read, and if the connection drops it reads again and carries on.
- **Hub › Coding agents.** Every session with the name you gave the agent, its folder, its state and
  age, a **"N to approve"** badge when it is waiting for you, **End** (asks first) and **Remove**.
- Every approval and every state change is announced in a live region, so a screen reader hears
  "Waiting for your approval".

## Architecture

```
 page                                          daemon (core/src/agent)
 ───────────────────────                       ──────────────────────────────────────────
 AgentScreen ── useAgentStream ── SSE ──────►  /api/v1/agent/sessions/:id/events?after=<seq>
   read session once (eventSeq)                 (owner cookie / token; Last-Event-ID; `resync`)
   fold events with applyAgentEvent             AgentService  ── AcpProcess ── child process
   answer ─► POST …/approvals/:requestId          sessions (max 8, in memory), replay log 1500
   Stop   ─► POST …/cancel                        permission requests parked until a person answers
 REST: agents · sessions · stop · authenticate    AgentRegistry (built-ins + yours, SQLite)
       prompts · cancel · approvals               launch.ts (PATH/PATHEXT, Windows .cmd shims)
```

- **Contract in one place**: `packages/shared/src/agent.ts` holds the REST shapes, limits, the item
  and event schemas and **`applyAgentEvent`**, one pure reducer that both the daemon (to hold state)
  and the page (to draw it) run. It is idempotent by sequence number, so replay overlap is harmless.
- **The protocol client is the official SDK**: `@agentclientprotocol/sdk` 2.13.2 (Apache-2.0), pinned
  exactly. `AcpProcess` wraps the child process: `initialize`, `authenticate`, `session/new`,
  `session/prompt`, `session/cancel`, and the client side of `session/request_permission` and
  `session/update` (message and thought chunks, tool calls and updates, plans).
- **Approvals are never answered by the daemon.** `onPermission` parks the request and adds a
  `permission` item; only `POST …/approvals/:id` with one of the options the agent offered resolves it
  (an unknown option is refused with 400; the same answer twice is accepted, a different one refused
  with 409). Stop, a turn ending, the agent exiting or the daemon closing all resolve it as
  **cancelled**. There is no code path that selects an option on its own.
- **Process handling.** A child on POSIX leads its own process group and is killed by group; on
  Windows `taskkill /T /F`. A Windows `.cmd` shim (what `npm install -g` leaves) is started through
  `cmd.exe /d /s /c` with every part quoted, and an argument with a `cmd.exe` metacharacter is
  refused. The child's environment is the daemon's minus `AETHEROS_*` (the owner token) and
  `ELECTRON_RUN_AS_NODE`.
- **Idempotent prompts.** Each prompt carries a client-made id; sending the same one twice is
  accepted once. One turn runs at a time; a second prompt while one runs is refused with the reason.
- **Honest capabilities.** The daemon always advertises `agent` (the registry says per agent whether
  it can start). We tell the agent we offer **no** file-system or terminal client capabilities: it
  uses its own tools and asks through `session/request_permission`.
- **Replay.** A session keeps its last 1500 events. A page that asks to continue from further back
  gets `resync` and reads the whole session again.
- **Desktop packaging.** The SDK is plain JavaScript and is bundled into `daemon.mjs`. The release
  smoke test checks that the agent registry answers from the packaged daemon.

## Try it

```bash
pnpm install && pnpm build
pnpm start          # open the printed link
```

1. `Ctrl+K`, type `coding agent`, Enter. If Gemini CLI is installed it is listed as ready; if not you
   see why. **Add your own agent** to try anything that speaks ACP.
2. Choose the folder, **Start agent**, and write to it. If it asks you to sign in, pick a method.
3. When a card says **Needs your answer**, nothing happens until you choose. **Stop** cancels it.
4. Open **AI & CLI Hub › Coding agents** to see every session and which are waiting for you.

To try it without a real agent, the repository ships a stand-in used by the tests and the recording:
add an agent with command = the path to `node`, and arguments
`--disable-warning=ExperimentalWarning` and `core/src/agent/testing/fake-agent.ts` (add
`--needs-sign-in` for the sign-in path). It speaks the real protocol and asks as if it would edit
files or run commands, but it **never touches a file or runs anything**.

## Tests

- Shared: `agent.test.ts` (14: schemas, limits, the reducer incl. replay overlap and the item cap).
- Daemon, with **real child processes** speaking the real protocol through the stand-in agent:
  `launch.test.ts` (6: PATH and PATHEXT, `.cmd` quoting, refused characters), `registry.test.ts` (5),
  `service.test.ts` (29, plus one Windows-only test that starts the agent through a real `.cmd` file:
  start, a turn streams, duplicate prompts, plans and thoughts, edits and commands that wait for the
  person, Stop cancelling, an agent that ignores Stop, sign-in, crash and failure reports, the
  environment, limits, replay and `resync`, removal) and `agent.test.ts` (12: the same through
  `buildApp`, owner-only routes, SSE with `Last-Event-ID`).
- Web: `diff.test.ts` (8: new files, numbering, context and gaps, the size guard), `status.test.ts`
  (6), `nav.test.ts` (the kind needs its own capability), `icons.test.ts` (every openable kind has a
  real icon).
- `e2e/coding-agent.spec.ts` in real Chromium against the built daemon (16): start and stream; an edit
  waits, allowing it shows the diff; rejecting; **Stop cancels a waiting approval**; **Enter in the
  message box can never answer an approval**; a reload keeps a pending approval, which can still be
  answered; **the page reconnects after its live connection is cut**; plan and thoughts; Stop on a
  streaming turn; a failure and a crash; sign-in; an agent that is not installed; adding and removing
  your own; the Hub list and its badge; a removed session; axe WCAG 2.1 A/AA on the start form, a
  session with an approval and a diff, and the Hub list; zero console and network errors.
- **Mutation checks** (a rule is broken on purpose and a test must fail): 10 in the daemon and shared
  code (auto-approving, Stop approving instead of cancelling, accepting an option the agent never
  offered, accepting a different second answer, duplicate prompts, the reducer's sequence guard, Stop
  leaving an approval pending, the daemon's own settings reaching the agent, `cmd.exe` characters in a
  shim argument, the grace timer) and 5 in the web code (a button taking focus when an approval
  appears, answered cards keeping their buttons, streamed text not applied, no reconnect, added lines
  drawn as removed). **All are caught.** One first survived: the "Enter can never answer" test clicked
  into the message box before typing, which hid a button stealing focus as an approval appeared; the
  test now keeps the focus where a person would have it. The reconnect rule had no browser test at
  all; it has one now.
- **Found by looking at the recording** and fixed: the tab showed a "?" icon (no icon for the kind; a
  test now requires one for every kind), a cancelled tool call still said "Waiting", and two Hub rows
  looked identical.
- **Against the real Gemini CLI** (0.73.0, installed from npm), an opt-in test
  (`AETHEROS_TEST_GEMINI=<path>`; skipped otherwise) checks the handshake and that it answers
  "sign in first" without credentials, which the page turns into the sign-in panel.
- **CI**: `core/src/agent` runs on the Windows and macOS jobs too. The first Windows run found two
  real problems (a `PATH` split with the machine's delimiter instead of the modelled platform's, and a
  temp-folder cleanup that `rmSync` cannot do on Windows), both fixed at the root.

## Proof

Recorded by `pnpm proof agent` against the built app and a real daemon, with real mouse and key
events and every step asserted; an unexpected console or network error discards the recording. **The
agent in the recording is the stand-in described above, and the captions say so.**

| Clip / video                                         | What it shows                                                               |
| ---------------------------------------------------- | --------------------------------------------------------------------------- |
| [demo.mp4](media/agent/demo.mp4)                     | Everything below in one recording (2.6 minutes)                             |
| [clip-01-start.gif](media/agent/clip-01-start.gif)   | Command bar, agents listed with why one cannot be chosen, adding your own   |
| [clip-02-talk.gif](media/agent/clip-02-talk.gif)     | A reply streaming in                                                        |
| [clip-03-allow.gif](media/agent/clip-03-allow.gif)   | An edit waits; Allow once; the diff of what changed                         |
| [clip-04-reject.gif](media/agent/clip-04-reject.gif) | A command with the exact text, rejected                                     |
| [clip-05-stop.gif](media/agent/clip-05-stop.gif)     | Stop while an approval waits: cancelled, nothing approved                   |
| [clip-06-plan.gif](media/agent/clip-06-plan.gif)     | A plan and the agent's folded thoughts                                      |
| [clip-07-signin.gif](media/agent/clip-07-signin.gif) | An agent that needs a sign-in, and goes on after it                         |
| [clip-08-hub.gif](media/agent/clip-08-hub.gif)       | The Hub list with "1 to approve", a reload, answering later, End asks first |

| Screenshot                                                               | What it shows                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| [01-start.png](media/agent/01-start.png)                                 | The start form: Gemini CLI and Claude, not found                          |
| [02-added.png](media/agent/02-added.png)                                 | The add-your-own form, with the stand-in agent already added and selected |
| [03-ready.png](media/agent/03-ready.png)                                 | A running session                                                         |
| [04-reply.png](media/agent/04-reply.png)                                 | A streamed reply                                                          |
| [05-waiting.png](media/agent/05-waiting.png)                             | An approval card: "Needs your answer"                                     |
| [06-allowed-diff.png](media/agent/06-allowed-diff.png)                   | The diff after Allow once                                                 |
| [07-command-waiting.png](media/agent/07-command-waiting.png)             | A command waiting, with its exact text                                    |
| [08-rejected.png](media/agent/08-rejected.png)                           | "You chose: Reject"; the agent left it alone                              |
| [09-stopped.png](media/agent/09-stopped.png)                             | Cancelled by Stop; the tool call says Not finished                        |
| [10-plan.png](media/agent/10-plan.png)                                   | A plan, all steps done                                                    |
| [11-sign-in.png](media/agent/11-sign-in.png)                             | "Needs you to sign in" and a disabled message box                         |
| [12-hub-list.png](media/agent/12-hub-list.png)                           | Hub › Coding agents with the "1 to approve" badge                         |
| [13-answered-after-reload.png](media/agent/13-answered-after-reload.png) | The approval answered after a reload                                      |
| [14-confirm-end.png](media/agent/14-confirm-end.png)                     | Ending a session asks first                                               |

## Honest limitations

- **No live agent session was ever run.** The tests and the recording use a stand-in agent built on
  the official SDK; it speaks the real protocol but invents the changes it reports and never touches
  anything. The real Gemini CLI was verified only as far as its handshake and its "sign in first"
  answer, because there is no login in the build environment. How real agents word their permission
  requests, plans and tool updates may differ from the stand-in. **The Claude adapter was not
  installed or run at all.** Codex has no confirmed ACP adapter; Antigravity is unverified.
- **An agent is not sandboxed.** It runs as the user the daemon runs as. The folder only sets where
  it **starts**; there is no allowlist of directories or Git worktree yet (that comes with dispatched
  jobs, S4e). The approvals are the agent's own judgement of what is risky: what it does _not_ ask
  about, it does.
- **"Always allow" is remembered by the agent, not by Tessera.** Tessera passes the choice on and says
  so on the card; how long it lasts and where it applies is the agent's decision.
- **Sessions are in memory.** A daemon restart ends them (the agent processes die with the daemon);
  only the agents you added are saved.
- **Some protocol features are not shown yet**: usage and cost reported by an agent, session modes,
  slash-command lists, images and audio, and the file-system and terminal client capabilities (not
  offered, on purpose).
- **No alert when an approval waits while you are on another tab.** The Hub list shows the badge and
  refreshes every 3 seconds; there is no notification yet.
- **The tool card and the approval card can both be shown** for one request (the protocol sends a
  tool call and then a permission request); they are linked by their text, not merged.
- **Windows is exercised by CI, not by a person.** The `.cmd` shim path runs on a real Windows runner
  (it launches the stand-in through a `.cmd` file) but nobody has started Gemini CLI that way on a
  Windows desktop for this stage; the recording is Linux. Touch and non-Chromium browsers were not
  tested.
- The cursor dot, click ripple and caption bar in the recordings are overlays injected for
  readability; they never intercept input.

## README-ready snippet

```md
![Tessera coding agents: they ask, you decide](docs/features/media/agent/clip-03-allow.gif)
```
