# Windows desktop app, installers and release automation

AetherOS ships as a real Windows app: a per-user NSIS installer that puts an Electron shell in
the Start menu. The shell starts the bundled Node.js core daemon and its React UI on loopback, and
lives in the tray. The Android companion is built, tested on an emulator against a real core
daemon, and published next to it. CI produces both from the same commit, with SHA-256 checksums.

## What it does

- **One-click install, no admin.** `AetherOS-Setup-<version>-x64.exe` installs per user to
  `%LOCALAPPDATA%\Programs\AetherOS`, adds Start menu and desktop shortcuts and an uninstaller
  entry. `/S` installs silently. Uninstalling keeps your data in `%APPDATA%\AetherOS` unless you
  delete it.
- **Starts the real control plane.** The app runs the bundled core (`resources/core/main.mjs`, an
  ESM bundle of `core/src/main.ts`) in an Electron utility process on Electron's Node 24, which
  includes `node:sqlite`. It binds `127.0.0.1` only, prefers port 4317 and falls back to a free
  port if 4317 is taken. The native terminal uses the shipped `node-pty` prebuild (ConPTY).
- **Single instance.** Launching it again focuses the running window. `AetherOS.exe --quit` stops
  a running instance cleanly.
- **Tray + close to tray.** Closing the window keeps AetherOS running in the tray. A one-time
  notice says so the first time. Turn it off from the tray menu or the quick bar.
- **Quick command bar.** `Ctrl+Shift+Space` opens and closes a small palette from anywhere. It can
  open the app or any view the daemon actually supports, toggle Launch at login and Close to tray,
  open the logs folder, or quit. Arrow keys and Enter pick a command; Esc hides the bar.
- **Launch at login.** This is off by default and you turn it on yourself. When on, AetherOS
  starts hidden in the tray (`--hidden`).
- **Remembers where you put it.** Window size, position and maximized state are saved across
  restarts, on any monitor. If that monitor is gone, the window is moved back onto a visible
  screen.
- **Clear failures.** If the core cannot start, you get a plain-language page with **Try again**,
  **Open logs** and **Quit** instead of a blank window. Logs: `%APPDATA%\AetherOS\logs`.

## Security model

- Renderers run with `sandbox`, `contextIsolation` and no Node integration. The only bridge is a
  small preload API (`window.aetherDesktop`). IPC handlers check the sender's frame URL.
- Navigation is locked to the core's loopback origin and the app's own pages. Other links open in
  the system browser, and only for `http(s)`. Downloads, webviews, new windows and every
  permission request except sanitized clipboard writes are denied. A strict CSP is set for the
  core origin (`script-src 'self'`, `frame-src 'none'`, `connect-src` limited to the core).
- Electron fuses: `RunAsNode` off, `NODE_OPTIONS` and `--inspect` off, cookie encryption on, app
  code loaded only from `app.asar`.
- The desktop's HTTP control plane is loopback-only. Phones pair through the core's separate TLS
  mesh listener, which uses certificate pinning and a one-time code.

## Architecture

```
apps/desktop/src/main        Electron main: lifecycle, single instance, tray, global shortcut,
                             core-process.ts (utilityProcess + health wait), harden.ts, window-state.ts
apps/desktop/src/preload     contextBridge API (getInfo, preferences, openQuickCommand)
apps/desktop/src/renderer    quick command bar + startup/error status page
apps/desktop/scripts/build.ts  esbuild: main/preload/renderer, core -> resources/core/main.mjs,
                             apps/web/dist -> resources/web, stages node-pty prebuilds
apps/desktop/electron-builder.yml  NSIS x64 per-user, fuses, extraResources
apps/desktop/scripts/smoke-windows.ps1  installed-app smoke test used by CI
.github/workflows/desktop-windows.yml   build + package + silent-install smoke on windows-latest
.github/workflows/android.yml           Gradle build/test/lint + emulator connected test vs core
.github/workflows/release.yml           tag -> both platforms -> one GitHub Release
```

Runtime handshake: when the core is healthy, the app writes `%APPDATA%\AetherOS\runtime.json`
(`url`, `port`, `corePid`, `desktopPid`, `version`) and removes it on exit. The core gets
`AETHEROS_HOST=127.0.0.1`, `AETHEROS_PORT`, `AETHEROS_WEB_DIR`, `AETHEROS_DATA_DIR` and
`AETHEROS_WORKSPACE_DIR` from the shell.

## Try it

From a release: download `AetherOS-Setup-<version>-x64.exe` and `SHA256SUMS.txt`, then check the
installer:

```powershell
(Get-FileHash .\AetherOS-Setup-0.1.0-x64.exe -Algorithm SHA256).Hash
```

The installer is **not code-signed**. SmartScreen will show "Windows protected your PC". Choose
**More info -> Run anyway** once the hash matches.

1. Run the installer and keep "Run AetherOS" checked. The window opens to the live overview.
2. Press `Ctrl+Shift+Space` and type `launch`, then Enter: Launch at login is now on.
3. Close the window. AetherOS keeps running in the tray; click the tray icon to bring it back.
4. Move the window to another monitor, quit from the tray, and start it again: it reopens there.

From source (Windows, Node 22, pnpm):

```bash
pnpm install
pnpm --filter "@aetheros/desktop^..." run build
pnpm --filter @aetheros/desktop run package:win   # -> apps/desktop/dist/release/*.exe
pnpm --filter @aetheros/desktop start             # dev run without packaging
```

## CI and releases

- **Preview builds:** every PR and every push to `main` or `feat/**` runs both workflows. The
  Windows job packages the installer, installs it silently, launches it, and checks health,
  capabilities, loopback-only binding, visible windows, single instance, the quick bar, the
  Launch-at-login toggle, close to tray, bounds restore, `--quit`, and silent uninstall/cleanup. A
  native terminal round-trip is recorded but does not fail the job yet. The Android job runs unit
  tests and lint, then on an API 34 emulator it pairs the companion with a real core daemon
  (`https://10.0.2.2:4318`, pinned TLS), syncs state, creates a note and approves a task, and takes
  screenshots. Installers, APKs, `.sha256` files and smoke evidence (summary, logs, screenshots)
  are uploaded as workflow artifacts.
- **Releases:** push `vX.Y.Z` for a stable release, or `vX.Y.Z-preview.N` for a pre-release. X.Y.Z
  must match `package.json` and `apps/desktop/package.json`. Both platforms must pass before
  anything is published, and a Windows-only release is refused. The publish job alone gets
  `contents: write`. It attaches every artifact plus `SHA256SUMS.txt` and generated release notes.

### Signing and known limitations

- **Windows:** unsigned on purpose; no certificate is configured. Expect SmartScreen.
- **Android:** sideload only. Preview builds are debug-signed. A release is release-signed only
  when the `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and
  `ANDROID_KEY_PASSWORD` repository secrets exist. Otherwise the debug-signed APK ships and the
  release notes say so. A debug-signed install cannot be upgraded in place by a release-signed one.
- No private keys are committed. The keystore is decoded into the runner's temp dir only for the
  release build.
- A preview tag reuses the X.Y.Z package version, so preview installers are named
  `AetherOS-Setup-X.Y.Z-x64.exe`.

## README showcase snippet

```markdown
### Install on Windows

Download `AetherOS-Setup-<version>-x64.exe` from
[Releases](../../releases), verify it against `SHA256SUMS.txt`, and run it. No admin rights are
needed. AetherOS starts its local control plane on `127.0.0.1`, lives in the tray, and opens a
quick command bar with **Ctrl+Shift+Space**. The installer is unsigned for now, so SmartScreen will
ask you to confirm.
```

## Files

`apps/desktop/**`, `.github/workflows/{desktop-windows,android,release}.yml`,
`.github/scripts/{android-smoke,android-connected,start-core-daemon}.sh`.

## Tests

`apps/desktop/src/main/{window-state,settings,ports,security}.test.ts` and
`apps/desktop/src/shared/quick-commands.test.ts` (Vitest) cover bounds rescue, settings
corruption recovery, port fallback, URL/permission policy and command filtering. The end-to-end
proof is the CI smoke on a real Windows runner and emulator. Evidence is in each run's artifacts.
