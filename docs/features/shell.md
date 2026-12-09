# Tessera shell: Spaces, tabs, tiers and the command bar

The interface every view lives in. It replaces the old fixed-sidebar layout with an Arc-style
workspace: a vertical sidebar, **Spaces** (one per project), a **Favorites / Pinned / Today /
Archive** tier model, tabs that are our own views, and a command bar. The layout is stored by the
local daemon, so the desktop app and a browser see the same Spaces and tabs.

The name **Tessera** is provisional (a tessera is one tile of a mosaic: pieces fitting together; no
trademark search has been done). Why this shape, and why it is not a fork of Arc, is in
[ADR 0001](../decisions/0001-ui-direction.md); the research behind it is in
[`docs/research/`](../research/).

## What it does

- **Spaces.** A Space has a name, an icon and one flat accent colour (from a fixed, restrained set).
  Switching Space swaps the Pinned and Today lists and recolours the frame accent. Create, edit and
  delete from the Space bar at the bottom of the sidebar; deleting asks first and removes only that
  Space's tabs, never your Favorites. The last Space cannot be deleted.
- **Tiers.** _Favorites_ are global (shown in every Space). _Pinned_ tabs belong to a Space and are
  kept. _Today_ tabs are temporary: new ones go on top, **closing one archives it**, and Today tabs
  not used for a while (12 hours by default; 1 day, 7 days, 30 days or never in Settings) are
  archived automatically. Pinned and Favorite tabs have no close button and are never archived.
- **Archive.** Closed and expired tabs wait in the Archive, where they can be restored or deleted
  permanently. **Clear** archives the whole Today list at once. Opening the link of an archived tab
  offers to restore it. The archive keeps the newest 300.
- **Tabs are views.** Mesh and Settings are the two views built so far. Opening a view that already
  has a tab focuses it instead of duplicating it. Tabs can be renamed, pinned, favorited and moved
  to another Space from their menu (right-click, or the `…` button, which works from the keyboard).
- **Honest launcher.** An empty Space lists every planned view. A view is openable only when the
  daemon advertises its capability **and** this build ships its module; the others read "Not built
  yet", are disabled and say why. The command bar never offers them either.
- **Command bar.** `Ctrl+K` (the desktop app also takes `Ctrl+T`): search open tabs and Spaces, open a
  view, create a Space, toggle the sidebar, show the archive, clear Today, or type `>` followed by a
  command to run it on an online node ([Mesh](mesh.md)). Nothing matching says so plainly.
- **Shared layout.** The daemon keeps one layout. A second window (or the desktop app next to a
  browser) picks up changes at its next refresh; which Space and tab _a window_ shows stays in that
  window's URL (`/s/<space>/t/<tab>`), so links and reload behave.
- **Real failure handling.** A refused change (for example a limit reached) is explained in a
  notice and the layout goes back to what the daemon holds. If the daemon stops, the sidebar says
  "Daemon unreachable" and recovers by itself when it is back. A browser with no owner session sees
  only the Locked page.
- **Accessible by construction.** Dialogs are native `<dialog>` elements that return focus when they
  close, menus use roving focus, there is one `<h1>` per page, and axe (WCAG 2.1 A/AA) runs in the
  e2e suite.

### Keyboard

| Keys                     | Does                                                           |
| ------------------------ | -------------------------------------------------------------- |
| `Ctrl+K` / `⌘K`          | Command bar                                                    |
| `Ctrl+T` / `⌘T`          | Same, in the desktop app (a browser keeps this one for itself) |
| `Ctrl+B` / `⌘B`          | Show or hide the sidebar (remembered)                          |
| `>` or `run ` in the bar | Run the rest as a command on an online node                    |
| `Esc`                    | Close the command bar, a menu or a dialog (focus returns)      |
| `Ctrl+Shift+Space`       | Desktop app only: the quick command bar, from anywhere         |

The same list is shown in Settings, generated from one table (`apps/web/src/shell/keymap.ts`) so the
page and the code cannot drift.

## Architecture

```
packages/shared/src/workspace.ts   Zod contract + ONE pure rules function, applyCommand
core/src/workspace/                SQLite store, owner-only REST API, archive sweep on read
apps/web/src/shell/                Frame, Sidebar, Spaces, tab rows, command bar, dialogs, routes
apps/web/src/views/registry.ts     tab kind -> view module (what this build ships)
apps/web/src/lib/nav.ts            kind availability = daemon capability AND shipped module
```

Every change to the layout is a **command** (`space.create`, `tab.move`, `tab.close`,
`archive.clear`, ...). `applyCommand` is pure and lives in `@aetheros/shared`; the daemon uses it to
persist, and the web app uses the _same function_ to update the screen immediately, then reconciles
with the daemon's answer. Ordering, tier and archive rules therefore cannot drift between client and
server.

- `GET /api/v1/workspace` returns the snapshot (`state` + `revision`); `POST
/api/v1/workspace/commands` applies a batch of up to 20 commands **atomically** (all or nothing).
  Both require the owner session.
- Creating or deleting something that already exists is a no-op, so a retried request is safe.
- Limits: 12 Spaces, 12 Favorites, 200 tabs per Space. A limit is a 409 with a plain message.
- A stored layout that no longer parses is **never overwritten**: the API answers 500
  `workspace_corrupt` and leaves the row for inspection.
- The window's Space and tab live in the URL, then in `localStorage` (`aetheros.shell.v1`) so a
  fresh window opens where you were.

Design: Obsidian `#0B0F14`, Gunmetal `#141921`, border `#1E2530`, Titanium text, Precision Cobalt
`#3B82F6`. Arc's coloured gradient frame is deliberately **not** copied: `AGENTS.md` asks for a flat
interface with no gradients, so each Space gets a flat accent from `cobalt, teal, green, amber, rose,
slate` instead.

## Try it

```bash
pnpm install && pnpm build
pnpm start          # open the printed link: http://127.0.0.1:4317/?token=...
```

1. Press `Ctrl+K`, type `mesh`, press Enter: Mesh opens as a tab under **Today**.
2. Right-click the tab, **Pin to Space**. Open Settings the same way and **Add to Favorites**.
3. Click **+** in the Space bar, name it, pick an icon and accent: the frame recolours; your
   Favorite is still there and the pinned tab stayed in the first Space.
4. In the new Space open Mesh, click its **×**: it moves to the Archive. Open the Archive, **Restore**.
5. Reload: the same Spaces, tiers and tabs come back from the daemon.

## Files

`packages/shared/src/{workspace,brand}.ts`, `core/src/workspace/*`, `apps/web/src/shell/*`,
`apps/web/src/components/PaletteBox.tsx`, `apps/web/src/views/{registry.ts,settings/*}`,
`e2e/{shell,workspace}.spec.ts`, `scripts/proof/scenarios/shell.ts`.

## Proof

Recorded by `pnpm proof shell` against the built app with a real daemon process: real mouse and
keyboard events, every step asserted, and **the daemon is killed and restarted** at the end. The
recording is discarded if any assertion fails or the page logs an unexpected console/network error
(the only allowed ones are the failed health and workspace polls while the daemon is down).

**1. Locked until signed in** (6 s)

![Locked until signed in](media/shell/clip-01-sign-in.gif)

**2. A Space, its tiers and what can be opened** (7 s)

![A Space and what can be opened](media/shell/clip-02-home.gif)

**3. Open views as tabs, from the launcher and the command bar** (15 s)

![Open views as tabs](media/shell/clip-03-tabs.gif)

**4. Pin a tab and add one to Favorites** (8 s)

![Pin and favorite](media/shell/clip-04-tiers.gif)

**5. A second Space with its own tabs and accent** (15 s)

![A second Space](media/shell/clip-05-spaces.gif)

**6. Closing archives; the Archive restores** (20 s)

![Archive and restore](media/shell/clip-06-archive.gif)

**7. The layout lives in the daemon, so it survives a reload** (3 s)

![Reload keeps the layout](media/shell/clip-07-persist.gif)

**8. Sidebar toggle, and an honest outage and recovery** (17 s)

![Outage and recovery](media/shell/clip-08-outage.gif)

[Full recording, all eight chapters in one MP4 (90 s)](media/shell/demo.mp4)

| Screenshot                                                             | What it shows                                  |
| ---------------------------------------------------------------------- | ---------------------------------------------- |
| [01-locked.png](media/shell/01-locked.png)                             | Locked until signed in                         |
| [02-space-home.png](media/shell/02-space-home.png)                     | Empty Space: openable and unbuilt views        |
| [03-not-built-yet.png](media/shell/03-not-built-yet.png)               | Clicking an unbuilt view does nothing          |
| [04-mesh-tab.png](media/shell/04-mesh-tab.png)                         | Mesh opened as a Today tab                     |
| [05-command-bar.png](media/shell/05-command-bar.png)                   | The command bar                                |
| [06-settings-tab.png](media/shell/06-settings-tab.png)                 | Settings tab (archive window, keyboard, about) |
| [07-tab-menu.png](media/shell/07-tab-menu.png)                         | Tab menu: pin, favorite, rename, move, close   |
| [08-favorites-and-pinned.png](media/shell/08-favorites-and-pinned.png) | Favorites and Pinned tiers                     |
| [09-new-space.png](media/shell/09-new-space.png)                       | New Space dialog: name, icon, accent           |
| [10-second-space.png](media/shell/10-second-space.png)                 | Second Space, teal accent, Favorite followed   |
| [11-archived.png](media/shell/11-archived.png)                         | A closed tab counted in the Archive            |
| [12-archive.png](media/shell/12-archive.png)                           | The Archive dialog                             |
| [13-home-again.png](media/shell/13-home-again.png)                     | Back in Home: its own layout, pinned has no ×  |
| [14-after-reload.png](media/shell/14-after-reload.png)                 | After a reload                                 |
| [15-sidebar-hidden.png](media/shell/15-sidebar-hidden.png)             | Sidebar hidden with `Ctrl+B`                   |
| [16-daemon-unreachable.png](media/shell/16-daemon-unreachable.png)     | Daemon stopped                                 |
| [17-recovered.png](media/shell/17-recovered.png)                       | Recovered, layout intact                       |

Mesh and the desktop app are re-recorded inside the new shell: see [Mesh](mesh.md) and
[Desktop](desktop.md).

## Honest limitations

- **Not Arc.** Arc is closed source and could not be run here, so its look and feel was learned from
  public documentation, not from using it. The shell reimplements its documented interaction model;
  it does not copy its code, assets, name or icon, and it keeps `AGENTS.md`'s flat style instead of
  Arc's gradients.
- **Not built yet (planned stage S2):** split view, drag-and-drop reordering, folders inside Pinned,
  and the wider keyboard map (tab switching by number, Alt+arrows). Until then ordering and pinning
  go through the tab menu and the command bar.
- **Tabs are our own views, not web pages.** Real web tabs need the desktop app's embedded browser
  and are a separate, desktop-only stage.
- **The Windows rendering is not checked here.** CI smoke-launches the installed app; how the shell
  looks on a real Windows PC is part of the owner's final check.
- **Two windows catch up on a refresh**, not instantly (a few seconds), and the last write wins on
  a conflicting edit.
- The cursor dot, click ripple and caption bar in the recordings are overlays injected for
  readability; they never intercept input. Recorded in headless Chromium on Linux.
- Internal names (`@aetheros/*`, `AETHEROS_*`, the `aeos_session` cookie) are unchanged until a
  separate rename sweep.

## README-ready snippet

```md
![Tessera shell: Spaces, tiers, command bar](docs/features/media/shell/clip-03-tabs.gif)
```
