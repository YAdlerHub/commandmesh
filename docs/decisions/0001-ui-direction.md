# ADR 0001: Replace the interface with an Arc-style shell

- **Status:** accepted (owner brief of 2026-12-09)
- **Deciders:** project owner (brief), implementing agent (details)

## Context

The owner asked to discard the existing interface and rebuild it in the style of Arc, learning how it
works for the user and in the backend, and to look at other open-source projects the same way. Arc is
closed source and sunsets on 2026-12-22, so it cannot be forked. See `docs/research/arc-ux.md`.

## Decision

1. **Not a fork.** Build an original shell that reimplements Arc's documented _interaction model_:
   vertical sidebar, Favorites / Pinned / Today / Archive tiers, Spaces, a command palette, split view.
2. **Name: Tessera** (working name). A tessera is one tile of a mosaic: pieces fitting together. The
   icon is a flat Cobalt 2x2 tile grid with one piece offset. A trademark search is **not** done, so
   the name is provisional. The user-visible name is one constant (`APP_NAME`); internal identifiers
   (`@aetheros/*`, `AETHEROS_*`, the `aeos_session` cookie) are unchanged and get a separate rename sweep.
3. **Keep the engine, replace the chrome.** `lib/api.ts`, `useAuth`, `useHealth`, the mesh store, the
   shared contracts, the desktop bridge, the daemon and the node agent stay. The old `App`, `Sidebar`,
   `Overview`, `NotImplemented` and page layout are removed.
4. **`AGENTS.md` still governs the look.** Flat, dense, dark; Obsidian / Gunmetal / Cobalt; no
   gradients. Arc's coloured frame becomes a flat frame plus a per-Space flat accent.
5. **Workspace state lives in the daemon.** Spaces, tabs, tiers and order are stored in SQLite and
   served to owner-authenticated clients, so the desktop app, a browser and the future phone client
   share one layout. Which Space and tab a _window_ shows is not shared; it is in the URL.
6. **One implementation of the rules.** Every change to the layout is a _command_ handled by one pure
   function in `@aetheros/shared`. The daemon uses it to persist; the web app uses the same function
   to update optimistically. Archive, ordering and tier rules cannot drift between the two.
7. **Tabs are our views.** A tab kind is a registered module plus a capability. A kind is offered only
   when the daemon advertises the capability and this build ships the module (the existing honest-UI
   rule), so no tab can ever be a hollow screen.
8. **Command palette: reuse, do not add `cmdk`.** `cmdk` (MIT) was evaluated. The existing `QuickBar`
   combobox already has the behaviour and accessibility tests we need; the shell extracts and shares
   it instead of adding a second implementation.

## Consequences

- The e2e suite, proof scenarios and desktop tests are rewritten for the new shell. Stable
  `data-testid`s are kept where behaviour is unchanged.
- Arc's look cannot be matched exactly (no gradients, no hands-on reference). That is a stated limit,
  not a defect.
- Real web tabs, if wanted, are a separate desktop-only stage.
- Renaming internals is deferred, which leaves a visible seam (`aetheros` in paths and env vars).

## Alternatives rejected

- **Fork Zen Browser.** A Firefox fork is a different product (a browser), is C++/JS with its own
  build system, and would drop the web UI, the daemon integration and the Windows installer work.
- **Copy a chat UI (Open WebUI, LobeChat).** Licence traps (see `licenses.md`) and wrong shape.
- **Keep the old layout and restyle it.** The owner asked to discard it; the tab/Space model changes
  the navigation structure, not just colours.
