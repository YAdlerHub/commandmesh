# Desktop app: tray, quick command bar, window memory, local agent (P2)

The Electron shell around the same control plane the browser shows. It starts its own daemon, keeps
running in the tray, opens a quick command bar from anywhere with **Ctrl+Shift+Space**, remembers
where its window was, and can run a node agent for the computer it is installed on.

## What it does

- **Self-contained.** Launching the app starts the bundled daemon on `127.0.0.1` (port 4317, or a
  free one if that is taken) and shows the same web UI in a window. There is no separate server to
  run. The app signs itself in once; the owner token never reaches page JavaScript.
- **Quick command bar (`Ctrl+Shift+Space`).** A small frameless window on the display nearest the
  cursor. Type to filter the views that exist, or start with `>` to run a command on a node:
  `> node --version`. A command is offered only for nodes that are **online and have an allowed
  folder**, so every listed action works when chosen. Enter sends it, **Show in Mesh** opens the
  streamed output in the main window, Esc closes. If the shortcut cannot be registered (another
  program owns it) the Desktop panel says why instead of pretending.
- **Local node agent.** Start/Stop from the Desktop panel. The app pairs the agent with itself, so
  this computer appears in **Mesh** under its hostname with its real hardware. **Allowed folders**
  are chosen with the system folder chooser; with none, the agent refuses every job.
- **Two separate opt-ins, both off by default.** _Start the agent whenever Tessera starts_ and
  _Start Tessera when I sign in_ (minimised to the tray; offered only by the installed Windows or
  macOS app, otherwise shown disabled with the reason).
- **Window memory.** Size, position, maximised and full-screen state are restored on the next
  launch. A saved position is validated against the displays that exist now; if its monitor is gone
  the window opens on the primary display instead of off-screen.
- **Tray.** Open, Quick command bar, agent status and toggle, the two opt-ins, Quit. Closing the
  window hides it to the tray on Windows and macOS. Where there is no tray to return to (Linux, or
  a desktop that refused to create one) closing the window quits, so nothing keeps running unseen.
- **One instance.** Starting the app again focuses the running one.
- **Installers.** `electron-builder` produces an NSIS `Tessera-Setup-<version>.exe` (per user,
  choose the folder, shortcuts) and an MSI. They are **unsigned**, so SmartScreen will warn.

## Architecture

```
apps/desktop/src/app.ts           DesktopApp: windows, tray, hotkey, IPC, shutdown order
apps/desktop/src/daemon.ts        Starts the bundled daemon as a child process, reads its owner token
apps/desktop/src/agent.ts         Pairs and runs the local agent; applies the allowed folders
apps/desktop/src/supervisor.ts    Restarts a crashed child with backoff; gives up on a fatal exit
apps/desktop/src/windowState.ts   Pure: validate saved bounds against the current displays
apps/desktop/src/hotkey.ts        Registers the shortcut and reports success or the reason
apps/desktop/src/ipcGuard.ts      Sender-origin and payload validation for every IPC message
apps/desktop/src/preload.cts      The only bridge: window.aetherosDesktop (no ipcRenderer exposed)
packages/shared/src/desktop.ts    Zod contracts and the DesktopBridge interface
apps/web/src/views/quick/*        The quick bar (also a normal page at /quick)
apps/web/src/components/DesktopPanel.tsx   Settings; rendered only when the bridge exists
```

- The daemon and the agent run as **child processes** of the Electron binary
  (`ELECTRON_RUN_AS_NODE=1`) with an IPC channel, so if the app dies they exit with it. On quit the
  windows close first, then the agent (which cancels running jobs), then the daemon.
- Renderers are sandboxed (`contextIsolation`, no Node integration), permission requests are
  denied, navigation is locked to the daemon's origin, and external links open in the system
  browser (http/https only).
- The same UI is used in a plain browser; there the Desktop panel is **absent**, not disabled.
- `pnpm --filter @aetheros/desktop run dist:win` builds the installers; the
  [`Windows installer`](../../.github/workflows/release-windows.yml) workflow builds them on a
  Windows runner, installs the NSIS and MSI packages silently and launches the installed app with
  `--smoke-test` (daemon up, UI rendered, preload bridge present).

## Try it

```bash
pnpm install && pnpm build
pnpm --filter @aetheros/desktop run start     # development window (needs a display)
```

1. The window opens on your Space. Click the Settings button (bottom of the sidebar) and find the
   **Desktop app** section: the desktop options live in the Settings tab.
2. **Add folder...**, choose a project folder, then **Start agent**: this computer appears in
   the **Mesh** tab.
3. Press **Ctrl+Shift+Space**, type `> node --version`, press Enter, then **Show in Mesh**.
4. Move or resize the window, quit, start it again: same place, and the agent starts by itself if
   you ticked _Start the agent whenever Tessera starts_.

## Proof

Recorded by `pnpm proof:desktop` against the built app: the **real Electron app** (its own daemon
and a real node agent) on an Xvfb screen, captured with ffmpeg `x11grab`. The shortcut is a
**real key press injected through the X server**. The recording is discarded if any assertion
fails or any app window logs a console error.

**1. The app opens with its own daemon** (11 s)

![The app opens with its own local daemon](media/desktop/clip-01-launch.gif)

**2. Ctrl+Shift+Space opens the quick bar, with honest empty states** (21 s)

![Quick command bar](media/desktop/clip-02-quick-bar.gif)

**3. Allow a folder and start the local node agent** (19 s)

![Allow a folder and start the agent](media/desktop/clip-03-agent.gif)

**4. Run a command on the node from the quick bar** (18 s)

![Run a command from the quick bar](media/desktop/clip-04-run.gif)

**5. The window and the agent come back after a restart** (11 s)

![Restart restores window and agent](media/desktop/clip-05-restart.gif)

[Full recording, all five chapters in one MP4 (81 s)](media/desktop/demo.mp4)

| Screenshot                                                     | What it shows                             |
| -------------------------------------------------------------- | ----------------------------------------- |
| [01-home.png](media/desktop/01-home.png)                       | Desktop app opens on your Space           |
| [02-desktop-panel.png](media/desktop/02-desktop-panel.png)     | Desktop panel: shortcut, agent, folders   |
| [03-quick-bar-open.png](media/desktop/03-quick-bar-open.png)   | Quick bar after the real key press        |
| [04-quick-no-node.png](media/desktop/04-quick-no-node.png)     | "No node is online": nothing is pretended |
| [05-mesh-empty.png](media/desktop/05-mesh-empty.png)           | Enter opened a Mesh tab; nothing paired   |
| [06-agent-running.png](media/desktop/06-agent-running.png)     | Agent running, folder allowed             |
| [07-mesh-local-node.png](media/desktop/07-mesh-local-node.png) | This computer as a node, real hardware    |
| [08-quick-run.png](media/desktop/08-quick-run.png)             | Command offered for the node and folder   |
| [09-job-output.png](media/desktop/09-job-output.png)           | Streamed output, `succeeded`, exit 0      |
| [10-moved-window.png](media/desktop/10-moved-window.png)       | Window moved and resized before quitting  |
| [11-restored.png](media/desktop/11-restored.png)               | Same place after relaunch; agent auto-ran |

A **packaged** build (`pnpm --filter @aetheros/desktop run dist:dir`, the same `electron-builder`
pipeline the installers use, minus the NSIS/MSI step) also passes the release smoke test
(`--smoke-test`: daemon up, UI rendered, preload bridge present).

Also covered by `pnpm run e2e:desktop` (8 tests against the real app under Xvfb: the real
shortcut, folder add/remove, agent start/stop, window restore, auto-launch persistence, single
instance, quit on close) and the browser suite (`e2e/quick.spec.ts`: quick bar states, keyboard
use, running a command on a real node, no axe violations, Desktop panel absent in a browser).

## README showcase snippet

```markdown
![Quick command bar: Ctrl+Shift+Space, run a command on a node](docs/features/media/desktop/clip-04-run.gif)

[Desktop app feature doc and full recording](docs/features/desktop.md)
```

## Honest limits

- **Windows is not exercised on this machine.** The `.exe`/`.msi`, the tray icon and the global
  shortcut on Windows are built and smoke-launched by the `windows-latest` workflow; installing on
  a real PC is the final acceptance test. Installers are unsigned.
- **The tray cannot be seen under Xvfb.** The menu template and its click wiring are unit-tested;
  how it looks and behaves in the Windows notification area is not verified here.
- **Scripted in the proof and e2e tests:** the native folder chooser is answered by the test
  harness (its result then flows through the real code), and the window is moved by setting its
  bounds, not by dragging. Mouse clicks and typing inside windows use the DevTools protocol; only
  the shortcut is an OS-level key press. The cursor dot and captions are a cosmetic overlay, and
  there is no window manager, so no title bar or taskbar appears in the recording.
- **Multi-monitor placement** is unit-tested with fake display layouts, not with real monitors.
- **Launch at login** is offered only by a packaged Windows/macOS app and is not verified here.
- Only the Windows installer is a deliverable. The code is cross-platform and runs on Linux (that
  is what is tested here), but there is no macOS or Linux installer yet.
