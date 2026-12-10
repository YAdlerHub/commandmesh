# AI & CLI Hub, part 2: terminal tabs (S4b)

A real shell, in a tab. The daemon starts it on the machine it runs on, keeps it running, and the
page draws it. Close the tab, reload the page, open a second window: it is the same shell, with what
was on screen. This is the foundation for running local CLIs (Codex, Claude Code, Gemini CLI) inside
the Hub; agent sessions with approvals (S4c), diffs and Git controls (S4d) and running on other
machines (S4e) are **not** part of this stage.

## What it does

- **Terminal tabs** (`Ctrl+K`, "terminal"). Every command makes a **new** tab. A start form picks the
  shell (the ones the daemon found: `$SHELL`, `/etc/shells`, `sh`; PowerShell, Windows PowerShell and
  `cmd` on Windows) and the folder it starts in (the daemon's home by default).
- **It outlives the page.** The terminal belongs to the daemon, not to the tab. Closing the tab, a
  reload or a second window changes nothing about the shell; the page asks for what it has not
  drawn and carries on. A terminal does **not** survive a daemon restart (see limitations).
- **Hub › Terminals.** The Hub lists every terminal on the daemon with its shell, folder, state and
  age. Click one to open it again (an open tab is reused), **Stop** a running one (it asks first),
  **Remove** one that has ended.
- **Says how it ended.** "Exited with code 7", "Stopped (SIGHUP)". An ended terminal stays readable
  until it is removed.
- **Follows its pane.** The page fits the emulator to the space it has (a split view, a resized
  window) and tells the daemon, so `stty size`, `vim` and friends see the real size.
- **Keys stay with the shell.** A terminal gets every key, including `Ctrl+K`, `Ctrl+W`, `Ctrl+L`
  and `Ctrl+B`, which mean something to a shell. Only chords made for it are handled by the shell
  around it: **`Alt+K`** opens the command bar, `Alt+↑/↓` changes tab, `Alt+Shift+←/→` changes Space,
  `Alt+W` closes a split pane. The Settings table says so.
- **Product palette**: Obsidian background, Titanium text, a Cobalt cursor; colours a program picks
  are lifted until they can be read on that background.

## Architecture

```
 page (xterm 6 + fit)                       daemon (core/src/terminal)
 ───────────────────                        ────────────────────────────
 TerminalScreen ── connectTerminal ──WS──►  /ws/terminal/:id?after=<offset>
   draws output       remembers `drawn`      owner cookie + same-origin check
   input ─► chunks    reconnects with         TerminalService
   resize ─► message  backoff, asks only        sessions (max 16), pty, replay buffer
                      for `after`               256 KiB tail with absolute offsets
 REST: shells · sessions · kill · remove     @lydell/node-pty (ConPTY / forkpty)
```

- **Contract in one place**: `packages/shared/src/terminal.ts` holds the REST shapes, the WebSocket
  messages (`snapshot | output | exit` down, `input | resize` up), the limits, the close codes and
  the pure `replayFor(held, after)` rule that both sides share.
- **Offsets, not sequence numbers.** Every `output` carries `end`, the number of UTF-16 units the
  terminal has ever produced. A page that reconnects says `after=<last end it drew>`; the daemon
  answers with just the missing tail if it still holds it, otherwise a `snapshot` that replaces the
  screen. The page draws an `output` only if it continues exactly from what it has drawn, so output
  is never drawn twice and never skipped; a message that does not line up makes it reconnect.
- **The daemon only offers terminals it can run.** `@lydell/node-pty` (a prebuilt N-API binary per
  platform, MIT, beta) is loaded on demand. If it does not load, the daemon does not advertise the
  `terminal` capability and the kind is not offered; there is no dead button.
- **Isolation of secrets.** The shell's environment is the daemon's with `AETHEROS_*` (the owner
  token among them) and `ELECTRON_RUN_AS_NODE` removed; `TERM=xterm-256color`,
  `COLORTERM=truecolor`. Both the REST routes and the socket need the owner, and the socket also
  refuses another origin.
- **Stopping.** Stop sends a hang-up; a shell that ignores it is killed after 2 seconds. The
  terminal stays, with its output, until removed.
- **Back pressure.** A page that falls 4 MiB behind is disconnected (`4408`) and reconnects for the
  missing part, so one slow tab cannot hold the daemon's memory.
- **The emulator is loaded when needed.** xterm is a separate chunk (about 86 KB gzipped) fetched
  when the first terminal tab is shown.
- **Desktop packaging.** The native library cannot be bundled into `daemon.mjs`, so `bundle.ts` marks
  it external and copies it and the binary for the build machine into `app/node_modules`, and names it
  in the app's `package.json` so electron-builder packs it. The release smoke test starts a real
  terminal through the installed app and waits for the shell's answer; an installer that cannot run
  terminals fails that job.

## Try it

```bash
pnpm install && pnpm build
pnpm start          # open the printed link
```

1. `Ctrl+K`, type `terminal`, Enter. Choose the folder, **Open terminal**, type.
2. Reload the page, or close the tab and open **AI & CLI Hub › Terminals**, and click the terminal:
   the same shell, with what was on screen.
3. `exit 3` shows "Exited with code 3"; **Remove** clears it. For a program that will not stop,
   **Stop** asks first.

## Tests

- Shared: `terminal.test.ts` (schemas, limits, `replayFor`).
- Daemon: `shells.test.ts` (shell discovery without touching the machine), `service.test.ts` (a
  stand-in pseudo-terminal: offsets, trimming at a character boundary, limits, hang-up then kill,
  the environment) and `terminal.test.ts` through `buildApp` and a real socket (capability gating,
  owner and origin checks, snapshot, delta, resize, input, exit on every page, bad messages close
  the socket, unknown id, plus **a real shell**: input comes back, exit code, kill, the owner token
  is not inherited).
- Web: the reconnecting connection with a scripted socket (`connection.test.ts`: delta vs snapshot,
  no gap and no repeat, `gone` stops it, backoff), input chunking that never splits a character,
  the status wording, the keymap in a terminal, the new kind's capability rule.
- `e2e/terminal.spec.ts` in real Chromium against the built daemon (10 tests: start in a chosen
  folder and run commands, reload keeps the same shell and its screen, the tab can be closed and the
  terminal reopened from the Hub, the shell sees the pane's size, exit code and Remove, Stop asks
  first, Hub stop/remove, **a cut connection resumes without repeating or losing output** (and asks
  with `after=`), keys stay with the shell while `Alt+K`/`Alt+↑` reach the page, axe WCAG 2.1 A/AA on
  the start form, a running terminal and the Hub list, zero console/network errors).
- Mutation checks: 14 daemon rules (token env, session limit, offsets, signal exit, kill
  escalation, surrogate-safe trimming, no input after exit, the working folder, socket origin,
  owner on every route, unknown message closes the socket, resume window) and 8 web rules (resume
  with `after`, size on connect and on change, the key hand-off in both directions, the shell's
  and the page's half of the terminal key rule, Stop's confirm). Three first survived and were test
  gaps that are now closed.
- The smoke test of the **packaged** app (`electron-builder --dir`, then `--smoke-test`) starts a
  terminal and gets the shell's answer.
- Writing the Hub-list test found an accessibility bug from the previous stage: the conversation
  list's open button had an accessible name that did not contain its visible text. Fixed, and the
  Hub test now audits a list with a conversation in it.

## Proof

Recorded by `pnpm proof terminal` against the built app and a real daemon, with real mouse and key
events and every step asserted; an unexpected console or network error discards the recording. The
shell in the recording is a real `bash` on the recording machine.

| Clip / video                                              | What it shows                                                         |
| --------------------------------------------------------- | --------------------------------------------------------------------- |
| [demo.mp4](media/terminal/demo.mp4)                       | Everything below in one recording                                     |
| [clip-01-open.gif](media/terminal/clip-01-open.gif)       | Command bar, shell and folder, the notice that it is not sandboxed    |
| [clip-02-use.gif](media/terminal/clip-02-use.gif)         | Colour, streaming output, a variable, `Ctrl+K` for the shell, `Alt+K` |
| [clip-03-persist.gif](media/terminal/clip-03-persist.gif) | Reload, close the tab, reopen from the Hub: the same shell            |
| [clip-04-end.gif](media/terminal/clip-04-end.gif)         | `exit 3`, Remove, a program that will not stop, Stop asks first       |

| Screenshot                                                | What it shows                                     |
| --------------------------------------------------------- | ------------------------------------------------- |
| [01-start.png](media/terminal/01-start.png)               | The start form                                    |
| [02-open.png](media/terminal/02-open.png)                 | A running terminal                                |
| [03-colour.png](media/terminal/03-colour.png)             | `ls` in colour, Cobalt cursor                     |
| [04-streaming.png](media/terminal/04-streaming.png)       | A script's output arriving line by line           |
| [05-keys.png](media/terminal/05-keys.png)                 | `Alt+K` opening the command bar inside a terminal |
| [06-after-reload.png](media/terminal/06-after-reload.png) | The same shell after a page reload                |
| [07-hub-list.png](media/terminal/07-hub-list.png)         | Hub › Terminals with the running terminal         |
| [08-exited.png](media/terminal/08-exited.png)             | "Exited with code 3" and Remove                   |
| [09-removed.png](media/terminal/09-removed.png)           | A removed terminal                                |
| [10-confirm-stop.png](media/terminal/10-confirm-stop.png) | Stop asks before it ends anything                 |
| [11-stopped.png](media/terminal/11-stopped.png)           | "Stopped (SIGHUP)"                                |

## Honest limitations

- **A terminal is not sandboxed.** It runs as the user the daemon runs as, with that user's
  permissions. The folder in the start form only sets where it **starts**; the daemon has no
  allowlist of directories yet, so it does not limit what the shell can reach. The AGENTS.md rule to
  isolate work in allowlisted folders and Git worktrees applies to dispatched jobs and agent
  sessions, which come later; this tab is an interactive shell for the owner.
- **Terminals do not survive a daemon restart.** They live in the daemon's memory. After a restart
  the tab says the terminal no longer exists and offers a new one.
- **The page redraws from the last 256 KiB of output.** Switching to another tab and back, or a
  reload, replays that tail, not the whole history, and a full-screen program (`vim`, `htop`) may
  show a glitch until it redraws.
- **A resize by one page applies to all.** Two windows on the same terminal share one size; the
  last to change it wins.
- **Windows (ConPTY) is exercised by CI, not by a person.** The daemon's real-shell tests run on the
  Windows and macOS CI jobs and the installer's smoke test starts a terminal, but nobody has used
  one on a Windows desktop for this stage, and the recording is Linux. The owner-token test is
  skipped on Windows.
- **The pseudo-terminal library is a beta** (`@lydell/node-pty` 1.2.0-beta.18, a prebuilt
  distribution of node-pty). It is pinned to that exact version.
- **No copy-on-select, search, links or font settings yet**: what xterm does by default (selection,
  scrollback of 5000 lines on the page) is what you get.
- **Touch and non-Chromium browsers were not tested.** The recordings are headless Chromium on Linux.
- The cursor dot, click ripple and caption bar in the recordings are overlays injected for
  readability; they never intercept input.

## README-ready snippet

```md
![Tessera terminal tabs: a real shell that keeps running when the page goes away](docs/features/media/terminal/clip-03-persist.gif)
```
