# Tessera interaction: split view, drag-and-drop, pinned folders and the keyboard map (S2)

The second half of the Arc-style shell ([S1](shell.md) built Spaces, tiers, tabs and the command
bar). This stage adds the four things people reach for once they have more than a few tabs:
**split view**, **drag-and-drop** in the sidebar, **folders inside Pinned**, and a **keyboard map**
that is written down once and checked by tests. No new product views: Mesh and Settings are still
the only tab kinds, and everything here arranges them.

## What it does

- **Split view.** Show two to four tabs side by side. Open it from a tab's menu (**Open in split
  view**), from the command bar (**Split with …**, or `Ctrl+\` to open the bar already filtered to
  that), then drag the divider or focus it and use the arrow keys to resize. Each pane has its own
  header with a close button; the tab you last focused is the one the sidebar highlights and the
  breadcrumb reads `Mesh + Settings`. The arrangement lives in the address
  (`/s/<space>/t/<tab>?split=<id>,<id>`), so reload and a pasted link keep it; a tab that has since
  been archived or deleted drops out of the list instead of causing an error. A fifth tab is refused
  with a notice, not silently ignored. Pane sizes are remembered per set of panes.
  Every view lays itself out by the width of its own pane (container queries), so Mesh and Settings
  stay readable at a quarter of the window.
- **Drag-and-drop.** Drag a tab to reorder it, to move it between **Favorites**, **Pinned** and
  **Today**, into a folder, or onto a Space button to send it to that Space; drag a Space button to
  reorder Spaces. While you drag, the held row becomes a dashed slot, the list opens a gap, and a
  line or an outlined area shows where it will land when it is not obvious. A click still opens the
  tab and a right-click still opens its menu (a drag starts after 6 px). `Esc` cancels. The order is
  stored by the daemon, so it survives a reload and shows in another window.
- **Without a mouse.** `Ctrl+Shift+↑/↓` (`⌘⇧↑/↓` on a Mac) on a focused tab moves it one place up or
  down inside its list; focus stays on the tab and a screen reader is told "Docs moved to position 2
  of 4".
- **Folders in Pinned.** The folder button in the Pinned header makes a folder and opens its name
  for typing (`Esc` keeps "New folder"). Drag tabs onto the folder header to file them (a drop on
  the header appends), drag them out onto Pinned to take them out. Click a folder to close it: it
  keeps a count, still shows the tab you are on so you can see where you are, and remembers being
  closed across reloads. Right-click for **Rename folder…** and **Delete folder (keeps its tabs)**.
  Folders are one level deep and belong to one Space; at most 12 per Space.
- **Keyboard map.** One table (`apps/web/src/shell/keymap.ts`) feeds the Settings page, the
  matcher that handles key presses, and the tests, so what is documented and what works cannot
  drift apart. See below.

### Keyboard

| Keys                              | Does                                                                      | Where                               |
| --------------------------------- | ------------------------------------------------------------------------- | ----------------------------------- |
| `Ctrl+K` / `⌘K`                   | Command bar                                                               | everywhere                          |
| `Alt+K`                           | Same as `Ctrl+K`, and the one that works inside a terminal tab            | everywhere                          |
| `Ctrl+B` / `⌘B`                   | Show or hide the sidebar                                                  | everywhere                          |
| `Alt+↑` / `Alt+↓`                 | Previous / next tab: Favorites, folders, Pinned, then Today; wraps        | everywhere                          |
| `Alt+Shift+←` / `Alt+Shift+→`     | Previous / next Space; wraps                                              | everywhere                          |
| `Ctrl+\` / `⌘\`                   | Split view: choose a tab to show beside this one                          | everywhere                          |
| `Alt+W`                           | Close the focused pane of a split (the tab stays open)                    | everywhere                          |
| `Ctrl+Shift+↑/↓` on a focused tab | Move that tab up or down                                                  | everywhere                          |
| `Ctrl+T` / `Ctrl+L` (`⌘T` / `⌘L`) | Same as `Ctrl+K`                                                          | **desktop app only**                |
| `Ctrl+W`                          | Close the tab (Today tabs are archived; others are refused with a reason) | **desktop app only** (not on a Mac) |
| `Ctrl+Shift+T` / `⌘⇧T`            | Bring back the tab closed last in this Space                              | **desktop app only**                |
| `Ctrl+1…9` / `⌘1…9`               | Go to the nth tab; 9 is the last                                          | **desktop app only**                |
| `Ctrl+Tab` / `Ctrl+Shift+Tab`     | Next / previous tab                                                       | **desktop app only**                |
| `Ctrl+Shift+Space`                | The quick command bar, from anywhere on the computer                      | **desktop app only**                |

A web browser keeps `Ctrl+T`, `Ctrl+L`, `Ctrl+W`, `Ctrl+Shift+T`, `Ctrl+1…9` and `Ctrl+Tab` for
itself and never lets a page see them, so the table marks them "Desktop app only" (Settings shows
the same tag) and a unit test fails if any of them is ever listed as working everywhere. Keys that
mean something inside a text box are left to the box, nothing fires while a dialog is open, and
`⌘W` stays with the window menu on a Mac. **A terminal tab keeps every key for the program in
it** (`Ctrl+K`, `Ctrl+W`, `Ctrl+L`, `Ctrl+B` all mean something to a shell); only the shortcuts marked
`inTerminal` in the table (`Alt+K`, `Alt+↑/↓`, `Alt+Shift+←/→`, `Alt+W`) pass through it. See
[Terminal tabs](terminal.md).

## Architecture

```
packages/shared/src/workspace.ts   folders added to the contract; ONE pure rules function, applyCommand
apps/web/src/shell/split.ts        pure: parse / clean / add / remove panes from the address (+ test)
apps/web/src/shell/SplitView.tsx   react-resizable-panels Group / Panel / Separator, pane headers
apps/web/src/shell/TabPane.tsx     one tab's view and all its honest notices, in a pane or full window
apps/web/src/shell/dnd.ts          pure: a drag release -> the workspace command it means (+ test)
apps/web/src/shell/SidebarDnd.tsx  @dnd-kit context, collision rules, drop hints, sortable rows
apps/web/src/shell/FolderBlock.tsx one folder: header, tabs, menu, drop area
apps/web/src/shell/keymap.ts       the shortcut table + pure matcher (+ test)
apps/web/src/shell/order.ts        pure: the sidebar's tab order, step, nth, step Space (+ test)
apps/web/src/shell/Shortcuts.tsx   registers the window's keydown listener, runs the actions
```

- **No contract change for split view or dragging.** A drag release is turned into the existing
  `tab.move {tier, index, spaceId, folderId}` or `space.move {index}` command by the pure
  `resolveDrop`, then run by the same `applyCommand` that the daemon uses, so the screen updates at
  once and a refused move (a limit, say) rolls back with the usual "not saved" notice. Only
  **folders** changed the contract: `folders` in the state (defaulting to none, so a layout stored
  before folders existed loads unchanged), `tab.folderId`, `folder.create/update/delete`, and the
  rule that a tab in a folder is pinned in that folder's Space (leaving Pinned or moving Space takes
  it out; deleting a folder returns its tabs to Pinned and never deletes them).
- **A split is window state, not workspace state.** It is a way one window arranges tabs, so it
  lives in that window's address (like the current Space and tab) and in `localStorage` for pane
  sizes (`aetheros.shell.split.v1`), not in the daemon. `cleanSplit` is the single place that turns
  an address into panes: dedupe, at most 4, drop ids that are archived, deleted or from another
  Space (unless Favorites).
- **Collision rules for dragging** prefer a row or a Space button under the pointer over the area
  around it, use the nearest row in the gaps, and treat a drop on a folder header as "append to the
  folder". The pure `resolveDrop` has no DOM in it, which is what makes the rules testable.
- **The keyboard handler reads the latest tab at key time.** It is registered once and reads a ref
  that every commit refreshes, not re-registered in an effect: an effect runs after paint, so for a
  moment after the sidebar showed the new tab a re-registered handler still held the old one, and a
  quick second `Alt+↓` stepped from the wrong place (it failed in about half of 40 runs under load
  before the change and none after).
- Libraries: `react-resizable-panels` 4.27.2, `@dnd-kit/core` 6.3.1, `@dnd-kit/sortable` 10.0.0,
  `@dnd-kit/utilities` 3.2.2 (all MIT; see [the licence register](../research/licenses.md)).

## Try it

```bash
pnpm install && pnpm build
pnpm start          # open the printed link
```

1. Open Mesh and Settings (`Ctrl+K`, type, Enter). Right-click Settings, **Open in split view**: the
   two views sit side by side. Drag the divider. Press `Ctrl+\`, type a few letters of another tab,
   Enter: a third pane. `Alt+W` closes the focused pane; **Close split** returns to one tab.
2. Drag a Today tab up the list, drop one on **Pinned**, drop one on **Favorites**: a tile appears
   in every Space. Drag a tab onto a Space button at the bottom to send it there.
3. Click the folder button next to **Pinned**, type a name, Enter, then drag tabs onto it. Click the
   folder to close it; reload: it is still closed.
4. Click a tab in the sidebar and press `Alt+↓`, `Alt+↑`; `Alt+Shift+→` to change Space; focus a
   row and press `Ctrl+Shift+↑`. Open **Settings → Keyboard** to see every shortcut and which are
   desktop-only.

## Tests

- `split.test.ts`, `dnd.test.ts`, `order.test.ts`, `keymap.test.ts`, and the folder rules in
  `workspace.test.ts` (shared) and the daemon test (a layout stored before folders existed still loads). The
  keymap, tab-order and folder rules were **mutation-checked**: breaking each rule on purpose (the
  Mac `Ctrl+W` exception, "unless editing", a chord's modifiers, wrap-around, `9` = last) makes a
  test fail.
- `e2e/interaction.spec.ts` (40 tests in real Chromium: real mouse drags, real key presses, axe
  WCAG 2.1 A/AA on the split view, the folders and the Settings table, and the zero-error budget).
  The whole browser suite also ran **under heavy CPU load**, because CI is slower than this machine.
- `e2e-desktop`: the chords a browser keeps (`Ctrl+2`, `Ctrl+W`, `Ctrl+Shift+T`) are sent through
  the X server to the real Electron window and close, restore and switch tabs.

## Proof

Recorded by `pnpm proof interaction` against the built app and a real daemon: real mouse and key
events, every step asserted, any unexpected console or network error discards the recording. Only
Mesh and Settings exist as views, so the six tabs in the walkthrough are renamed copies of them
created through the daemon API before recording; everything after that is done on screen.

**1. Split view: two or more tabs side by side** (26 s)

![Split view](media/interaction/clip-01-split.gif)

**2. Drag and drop: reorder, pin, favorite, send to another Space** (18 s)

![Drag and drop](media/interaction/clip-02-drag.gif)

**3. Pinned folders** (17 s)

![Pinned folders](media/interaction/clip-03-folders.gif)

**4. The keyboard map** (16 s)

![Keyboard map](media/interaction/clip-04-keyboard.gif)

[Full recording, all four chapters in one MP4 (77 s)](media/interaction/demo.mp4)

| Screenshot                                                                 | What it shows                                        |
| -------------------------------------------------------------------------- | ---------------------------------------------------- |
| [01-split-two.png](media/interaction/01-split-two.png)                     | Mesh and Settings side by side                       |
| [02-split-resized.png](media/interaction/02-split-resized.png)             | The divider mid-drag, both views reflowing           |
| [03-split-bar.png](media/interaction/03-split-bar.png)                     | `Ctrl+\` : the command bar opens on "split with "    |
| [04-split-three.png](media/interaction/04-split-three.png)                 | Three panes, the new one focused                     |
| [05-dragging.png](media/interaction/05-dragging.png)                       | A tab held in the list: dashed slot, gap opened      |
| [06-drop-target.png](media/interaction/06-drop-target.png)                 | A tab held over Pinned                               |
| [07-pinned-and-favorite.png](media/interaction/07-pinned-and-favorite.png) | One pinned tab and one Favorite tile                 |
| [08-folder.png](media/interaction/08-folder.png)                           | A folder holding two tabs                            |
| [09-folder-closed.png](media/interaction/09-folder-closed.png)             | The folder closed after a reload, with its count     |
| [10-next-space.png](media/interaction/10-next-space.png)                   | `Alt+Shift+→` landed in the Lab Space                |
| [11-shortcuts.png](media/interaction/11-shortcuts.png)                     | Settings → Keyboard with the "Desktop app only" tags |

## Honest limitations

- **Split view arranges our own views, not web pages.** Real web tabs need the desktop app's
  embedded browser and remain a separate, desktop-only stage.
- **A split belongs to one window.** It lives in that window's address and in that browser's
  storage, so another window or device does not see it. This is deliberate.
- **Browser-reserved chords are desktop-only.** The desktop test proves the page's handler runs in
  the Electron window when the key arrives from the operating system (X server under Xvfb). It does
  not prove key delivery on Windows or macOS, where it has not been run. `Ctrl+W` is not offered on
  a Mac, where `⌘W` belongs to the window menu.
- **Drag-and-drop was exercised with synthesised mouse events in Chromium only.** Touch dragging,
  other browsers and Windows rendering are not verified here. dnd-kit swallows clicks for 50 ms
  after a drag ends, which a person will not notice but an automated click will.
- **Folders** are one level deep, Pinned-only, belong to one Space, and cannot themselves be
  reordered or dragged to another Space (move the tabs instead).
- Only Mesh and Settings are tab kinds today, so what is arranged is limited to those views; the
  recording's extra tabs are renamed copies created through the API.
- The cursor dot, click ripple and caption bar in the recordings are overlays injected for
  readability; they never intercept input. Recorded in headless Chromium on Linux.

## README-ready snippet

```md
![Tessera: split view, drag-and-drop, folders, keyboard map](docs/features/media/interaction/clip-01-split.gif)
```
