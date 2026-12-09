import { APP_NAME, SPACE_ACCENT_HEX } from '@aetheros/shared';
import { useEffect, useMemo, useState } from 'react';
import { Route, Routes } from 'react-router';
import { acceptShellPath, getDesktopBridge } from '../lib/desktop.ts';
import { resolveKinds } from '../lib/nav.ts';
import { useHealth } from '../lib/useHealth.ts';
import { IMPLEMENTED_KINDS } from '../views/registry.ts';
import { ArchiveDialog } from './ArchiveDialog.tsx';
import { CommandPalette } from './CommandPalette.tsx';
import { Icon } from './icons.tsx';
import { displayKeys } from './keymap.ts';
import { Landing, OpenKind, SpaceHome, TabRoute } from './Routes.tsx';
import { ShellContext, type ShellUi } from './ShellContext.tsx';
import { Sidebar } from './Sidebar.tsx';
import { SpaceDialog } from './SpaceDialog.tsx';
import { useActions } from './useActions.ts';
import { useCurrent } from './useCurrent.ts';
import { useWorkspace } from './WorkspaceProvider.tsx';
import { useNavigate } from 'react-router';

const SIDEBAR_KEY = 'aetheros.shell.sidebar';

function readSidebarHidden(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === 'hidden';
  } catch {
    return false;
  }
}

/** Shown only while the window is in split view; it lives inside the shell so it can use actions. */
function CloseSplitButton() {
  const { panes } = useCurrent();
  const actions = useActions();
  if (panes.length === 0) return null;
  return (
    <button
      type="button"
      onClick={() => actions.closeSplit()}
      data-testid="close-split"
      title="Close split view"
      className="flex h-6 items-center gap-1.5 rounded px-2 text-[12px] text-muted hover:bg-line hover:text-titanium"
    >
      <Icon name="split" size={14} />
      Close split
    </button>
  );
}

/** The Arc-style layout: sidebar on a flat frame, content in an inset card. */
export function Frame() {
  const { state: health, refresh: refreshHealth } = useHealth();
  const { notice, dismissNotice, saving } = useWorkspace();
  const { space, tab, panes } = useCurrent();
  const navigate = useNavigate();

  const [hidden, setHidden] = useState(readSidebarHidden);
  const [palette, setPalette] = useState(false);
  const [spaceEditor, setSpaceEditor] = useState<string | null>(null);
  const [archive, setArchive] = useState(false);

  const kinds = useMemo(
    () =>
      resolveKinds(
        health.status === 'ok' ? health.health.capabilities : undefined,
        IMPLEMENTED_KINDS,
      ),
    [health],
  );

  const ui = useMemo<ShellUi>(
    () => ({
      kinds,
      kindsReady: health.status !== 'loading',
      health,
      refreshHealth,
      sidebarHidden: hidden,
      openPalette: () => setPalette(true),
      toggleSidebar: () =>
        setHidden((h) => {
          try {
            localStorage.setItem(SIDEBAR_KEY, h ? 'shown' : 'hidden');
          } catch {
            /* ignore */
          }
          return !h;
        }),
      editSpace: setSpaceEditor,
      openArchive: () => setArchive(true),
    }),
    [kinds, health, refreshHealth, hidden],
  );

  // The desktop shell can ask this window to show another page (the quick bar does).
  useEffect(
    () =>
      getDesktopBridge()?.onNavigate((requested) => {
        const path = acceptShellPath(requested);
        if (path) void navigate(path);
      }),
    [navigate],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === 'k' || key === 't' || key === 'l') {
        e.preventDefault();
        setPalette(true);
      } else if (key === 'b') {
        e.preventDefault();
        ui.toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ui]);

  useEffect(() => {
    document.title =
      tab && space
        ? `${tab.title} · ${space.name} — ${APP_NAME}`
        : space
          ? `${space.name} — ${APP_NAME}`
          : APP_NAME;
  }, [tab, space]);

  return (
    <ShellContext.Provider value={ui}>
      <div
        className="flex h-full gap-2 bg-obsidian p-2"
        style={{ '--accent': SPACE_ACCENT_HEX[space?.accent ?? 'cobalt'] } as React.CSSProperties}
        data-testid="frame"
        data-space={space?.name}
      >
        {!hidden && <Sidebar />}
        <main
          aria-label="Content"
          className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-gunmetal"
        >
          <header className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-2">
            {hidden && (
              <button
                type="button"
                aria-label="Show sidebar"
                title={`Show sidebar (${displayKeys('Mod+B')})`}
                data-testid="show-sidebar"
                onClick={ui.toggleSidebar}
                className="grid size-7 place-items-center rounded text-muted hover:bg-line hover:text-titanium"
              >
                <Icon name="sidebar" />
              </button>
            )}
            <div
              className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]"
              data-testid="breadcrumb"
            >
              {space && (
                <>
                  <span className="text-accent">
                    <Icon name={space.icon} size={14} />
                  </span>
                  <span className="text-muted">{space.name}</span>
                </>
              )}
              {tab && (
                <>
                  <span aria-hidden className="text-muted/60">
                    /
                  </span>
                  <h1 className="m-0 truncate text-[13px] font-semibold">
                    {panes.length > 0 ? panes.map((p) => p.title).join(' + ') : tab.title}
                  </h1>
                </>
              )}
            </div>
            <CloseSplitButton />
            {saving && (
              <span role="status" className="text-[12px] text-muted" data-testid="saving">
                Saving…
              </span>
            )}
            {notice && (
              <span
                role="alert"
                data-testid="workspace-notice"
                className="flex max-w-md items-center gap-2 rounded border border-danger/50 px-2 py-0.5 text-[12px] text-danger"
              >
                <span className="truncate">{notice}</span>
                <button type="button" aria-label="Dismiss" onClick={dismissNotice}>
                  <Icon name="close" size={12} />
                </button>
              </span>
            )}
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/s/:spaceId" element={<SpaceHome />} />
              <Route path="/s/:spaceId/t/:tabId" element={<TabRoute />} />
              <Route path="/open/:kind" element={<OpenKind />} />
              {/* Links from before Spaces existed, such as /mesh?node=… */}
              <Route path="/mesh/*" element={<OpenKind kind="mesh" />} />
              <Route path="*" element={<Landing />} />
            </Routes>
          </div>
        </main>
      </div>
      {palette && <CommandPalette onClose={() => setPalette(false)} />}
      {spaceEditor && <SpaceDialog target={spaceEditor} onClose={() => setSpaceEditor(null)} />}
      {archive && <ArchiveDialog onClose={() => setArchive(false)} />}
    </ShellContext.Provider>
  );
}
