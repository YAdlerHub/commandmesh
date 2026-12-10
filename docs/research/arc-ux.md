# Arc interaction model: what we studied and what we took

> **Honest limits.** Arc is closed source and nobody on this project has used it hands-on in this
> work. Everything below comes from public documentation, reviews and release notes, cited at the
> end. Where sources disagree the disagreement is stated, not smoothed over.

## Status of Arc itself

- Arc entered maintenance mode in May 2025 (Chromium upgrades and security fixes only).
- Atlassian acquired The Browser Company (reported at about US$610M in cash).
- On 22 Oct 2026 the company announced Arc sunsets on **22 Dec 2026**: new accounts stopped
  immediately, accounts are deactivated that day, and personal data is deleted within 30 days. The
  last day to request a data copy is 15 Dec 2026.
- Users have asked for Arc to be open-sourced. We found **no company commitment** to do so.

So Arc cannot be forked, and by the time most readers see this it cannot be run either. What survives
is its interaction model, which is a set of ideas rather than code. We reimplement the ideas and use
none of Arc's code, name, artwork or icon.

## The model, as documented

| Concept           | What it does in Arc                                                                                                                                                                          | Our equivalent                                                                                          |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Vertical sidebar  | Tabs live in a left sidebar, not across the top. Collapsible.                                                                                                                                | Same. `Ctrl/Cmd+B` collapses it.                                                                        |
| Three tiers       | **Favorites** (small square tiles, shown in every Space), **Pinned** (per Space, not auto-archived), **Today** (everything else).                                                            | Same three tiers, same scopes. Plus **Archive**.                                                        |
| Auto-archive      | Unpinned Today tabs are archived after a period. Sources disagree on the default: a 2021 post says 12 h, the Dec 2023 release notes say Little Arc windows use 6 h. Configurable up to 30 d. | Default 12 h, configurable (12 h / 24 h / 7 d / 30 d / never). Archived tabs are listed and restorable. |
| Spaces            | Separate contexts (work, personal, a project), each with its own pinned tabs and its own colour theme.                                                                                       | A Space is a **project**: name, icon, flat accent, pinned tabs.                                         |
| Command bar       | One box to search open tabs, open something new, switch Space and run actions.                                                                                                               | One command palette (`Ctrl/Cmd+K`; `Ctrl/Cmd+T` and `Ctrl/Cmd+L` in the desktop app).                   |
| Split view        | Up to four tabs side by side in one window, with orientation controls.                                                                                                                       | Up to four panes (stage S2).                                                                            |
| Content as a card | Page content sits in a rounded card inset in the coloured frame; the sidebar floats on the frame.                                                                                            | Same layout, but the frame is flat Obsidian (see below).                                                |

## What we deliberately did not copy

- **The gradient frame.** `AGENTS.md` requires a flat, dense dark interface (Obsidian, Gunmetal,
  Cobalt) and forbids gradients and decorative effects. Each Space gets a _flat_ accent from a small
  restrained set. If the owner wants Arc's gradients they can amend `AGENTS.md` and the shell will
  follow; the accent is already a single token per Space.
- **Web pages as tabs.** In Arc a tab is a web page. Here a tab is one of our views (Mesh, Settings,
  later the AI hub, terminals, workflows). Embedding arbitrary sites needs Electron's
  `WebContentsView`, which exists only in the desktop app, so it is a later desktop-only stage.
- **Boosts, Easels, Notes, Max, Call Arc.** Arc features unrelated to organising work.

## Where our behaviour is a judgement call

- Arc's "Little Arc" quick window maps onto our existing global-shortcut quick bar (`/quick`), which
  already runs a command on a node. It stays a separate small window.
- Closing a _Today_ tab archives it rather than deleting it. Pinned and favourite tabs are not closed,
  they are un-pinned (the same way Arc keeps pinned tabs alive).
- Active Space and active tab are **per window** (they live in the URL), so two windows can look at
  different Spaces. Layout (which tabs exist, their tier and order) is shared through the daemon.

## Sources

- Arc Help Center, release notes: <https://resources.arc.net/hc/en-us/articles/20498377604887-Arc-for-macOS-2023-Release-Notes>
  and <https://resources.arc.net/hc/en-us/articles/20498463803799> (2021).
- Arc Help Center, Organize section: <https://resources.arc.net/hc/en-us/sections/19211839689111-Organize>
- Arc, "Cure tab overload": <https://start.arc.net/cure-tab-overload>
- Zapier, Arc browser review: <https://zapier.com/blog/arc-browser-review/>
- TidBITS, "Arc will change the way you work on the web": <https://tidbits.com/2023/05/01/arc-will-change-the-way-you-work-on-the-web/>
- allthings.how, Arc pinned tabs: <https://allthings.how/how-do-pinned-tabs-work-in-arc-browser/>
- TechCrunch, sunset announcement: <https://techcrunch.com/2026/10/22/arc-browser-sunsets-december-22-as-the-browser-company-doubles-down-on-dia/>
- 9to5Mac: <https://9to5mac.com/2026/10/22/arc-browser-gets-a-sunset-date-and-users-have-two-months-to-move-on/>
- The Register, maintenance mode: <https://www.theregister.com/2025/05/27/arc_browser_development_ends/>
- Wikipedia, Arc (web browser): <https://en.wikipedia.org/wiki/Arc_(web_browser)>
