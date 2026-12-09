import { APP_NAME, groupTabs } from '@aetheros/shared';
import { useState } from 'react';
import {
  SortableContext,
  rectSortingStrategy,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { Icon, Mark } from './icons.tsx';
import { folderZone, type DropLayout, type Zone } from './dnd.ts';
import { FolderBlock } from './FolderBlock.tsx';
import { displayKeys } from './keymap.ts';
import { DropZone, SidebarDnd } from './SidebarDnd.tsx';
import { SpaceBar } from './SpaceBar.tsx';
import { useShell } from './ShellContext.tsx';
import { FavoriteTile, TabRow } from './TabRow.tsx';
import { useActions } from './useActions.ts';
import { useCurrent } from './useCurrent.ts';
import { useWorkspace } from './WorkspaceProvider.tsx';

function Heading({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mt-3 mb-1 flex h-6 items-center justify-between px-2">
      <h2 className="m-0 text-[11px] font-medium uppercase tracking-wider text-muted">
        {children}
      </h2>
      {aside}
    </div>
  );
}

const iconButton =
  'grid size-6 place-items-center rounded text-muted hover:bg-line hover:text-titanium';

export function Sidebar() {
  const { state } = useWorkspace();
  const { space, tab: currentTab } = useCurrent();
  const actions = useActions();
  const { openPalette, toggleSidebar, openArchive, health, refreshHealth } = useShell();
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  if (!space) return null;

  const groups = groupTabs(state, space.id);
  const row =
    (zone: Zone) => (tab: (typeof groups.today)[number], i: number, list: typeof groups.today) => (
      <TabRow
        key={tab.id}
        tab={tab}
        zone={zone}
        active={currentTab?.id === tab.id}
        spaceId={space.id}
        spaces={state.spaces}
        actions={actions}
        position={{ index: i + 1, size: list.length }}
      />
    );
  const layout: DropLayout = {
    favorites: groups.favorites.map((t) => t.id),
    pinned: groups.pinned.map((t) => t.id),
    today: groups.today.map((t) => t.id),
    folders: Object.fromEntries(groups.folders.map((g) => [g.folder.id, g.tabs.map((t) => t.id)])),
    spaces: state.spaces.map((s) => s.id),
  };
  const shown = [
    ...groups.favorites,
    ...groups.folders.flatMap((g) => g.tabs),
    ...groups.pinned,
    ...groups.today,
  ];

  return (
    <SidebarDnd
      layout={layout}
      spaceId={space.id}
      tabs={shown}
      spaces={state.spaces}
      folders={state.folders}
      onDrop={actions.applyDrop}
    >
      <aside
        aria-label="Sidebar"
        data-testid="sidebar"
        className="flex w-64 shrink-0 flex-col text-[13px]"
      >
        <div className="flex h-9 items-center justify-between px-2">
          <div className="flex items-center gap-2 text-titanium">
            <span className="text-cobalt">
              <Mark size={18} />
            </span>
            <span className="text-[13px] font-semibold tracking-wide">{APP_NAME}</span>
          </div>
          <button
            type="button"
            className={iconButton}
            aria-label="Hide sidebar"
            title={`Hide sidebar (${displayKeys('Mod+B')})`}
            onClick={toggleSidebar}
            data-testid="hide-sidebar"
          >
            <Icon name="sidebar" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => openPalette()}
          data-testid="command-trigger"
          className="mx-1 mt-1 flex h-9 items-center gap-2 rounded-md bg-gunmetal px-2.5 text-left text-muted hover:text-titanium"
        >
          <Icon name="search" />
          <span className="flex-1 truncate">Search or open…</span>
          <kbd className="rounded border border-line px-1.5 font-mono text-[11px]">
            {displayKeys('Mod+K')}
          </kbd>
        </button>

        <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
          <Heading>Favorites</Heading>
          <DropZone zone="favorites" testId="favorites-zone">
            <SortableContext items={layout.favorites} strategy={rectSortingStrategy}>
              {groups.favorites.length > 0 && (
                <ul
                  aria-label="Favorites"
                  data-testid="favorites"
                  className="m-0 grid list-none grid-cols-4 gap-1.5 p-1"
                >
                  {groups.favorites.map((tab, i) => (
                    <FavoriteTile
                      key={tab.id}
                      tab={tab}
                      active={currentTab?.id === tab.id}
                      spaceId={space.id}
                      spaces={state.spaces}
                      actions={actions}
                      position={{ index: i + 1, size: groups.favorites.length }}
                    />
                  ))}
                </ul>
              )}
            </SortableContext>
            {groups.favorites.length === 0 && (
              <p className="m-0 px-2 py-1 text-muted" data-testid="favorites-empty">
                Drag a tab here to favorite it.
              </p>
            )}
          </DropZone>

          <Heading
            aside={
              <button
                type="button"
                className={iconButton}
                aria-label="New folder"
                title="New folder"
                data-testid="new-folder"
                onClick={() => setRenamingFolder(actions.createFolder(space.id))}
              >
                <Icon name="folder" size={14} />
              </button>
            }
          >
            Pinned
          </Heading>
          {groups.folders.map((group) => (
            <FolderBlock
              key={group.folder.id}
              group={group}
              currentTabId={currentTab?.id}
              actions={actions}
              renaming={renamingFolder === group.folder.id}
              onRenaming={(on) => setRenamingFolder(on ? group.folder.id : null)}
              renderTab={row(folderZone(group.folder.id))}
            />
          ))}
          <DropZone zone="pinned" testId="pinned-zone">
            <SortableContext items={layout.pinned} strategy={verticalListSortingStrategy}>
              <ul aria-label="Pinned tabs" data-testid="pinned" className="m-0 list-none p-0">
                {groups.pinned.map(row('pinned'))}
              </ul>
            </SortableContext>
            {groups.pinned.length === 0 &&
              (groups.folders.length === 0 ? (
                <p className="m-0 px-2 py-1 text-muted" data-testid="pinned-empty">
                  Pin a tab to keep it in this Space.
                </p>
              ) : (
                <p
                  className="m-0 px-2 py-1 text-[12px] text-muted"
                  data-testid="pinned-loose-empty"
                >
                  Drop a tab here to keep it out of a folder.
                </p>
              ))}
          </DropZone>

          <div role="separator" className="mx-2 mt-3 h-px bg-line" />

          <Heading
            aside={
              <span className="flex items-center gap-0.5">
                {groups.today.length > 0 && (
                  <button
                    type="button"
                    className="rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-line hover:text-titanium"
                    onClick={() => void actions.clearToday(space.id)}
                    data-testid="clear-today"
                    title="Archive every tab in Today"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  className={iconButton}
                  aria-label="New tab"
                  title={`New tab (${displayKeys('Mod+K')})`}
                  onClick={() => openPalette()}
                  data-testid="new-tab"
                >
                  <Icon name="plus" size={14} />
                </button>
              </span>
            }
          >
            Today
          </Heading>
          <DropZone zone="today" testId="today-zone">
            <SortableContext items={layout.today} strategy={verticalListSortingStrategy}>
              <ul aria-label="Today" data-testid="today" className="m-0 list-none p-0">
                {groups.today.map(row('today'))}
              </ul>
            </SortableContext>
            {groups.today.length === 0 && (
              <p className="m-0 px-2 py-1 text-muted" data-testid="today-empty">
                No open tabs. Press {displayKeys('Mod+K')} to open something.
              </p>
            )}
          </DropZone>
        </div>

        <div className="flex flex-col gap-1 px-1 pt-1 pb-1">
          <button
            type="button"
            onClick={openArchive}
            data-testid="open-archive"
            className="flex h-7 items-center gap-2 rounded-md px-2 text-left text-muted hover:bg-line/60 hover:text-titanium"
          >
            <Icon name="archive" />
            <span className="flex-1">Archive</span>
            <span className="font-mono text-[11px]" data-testid="archive-count">
              {groups.archived.length}
            </span>
          </button>
          <div className="flex items-center justify-between">
            <SpaceBar spaces={state.spaces} currentId={space.id} actions={actions} />
            <button
              type="button"
              className={iconButton}
              aria-label="Open Settings"
              title="Settings"
              data-testid="open-settings"
              onClick={() => actions.openKind('settings')}
            >
              <Icon name="settings" />
            </button>
          </div>
          <div
            role="status"
            data-testid="daemon-status"
            className="flex items-center gap-2 px-2 pt-0.5 text-[12px] text-muted"
          >
            <span
              aria-hidden
              className={`inline-block size-2 rounded-full ${
                health.status === 'ok'
                  ? 'bg-ok'
                  : health.status === 'error'
                    ? 'bg-danger'
                    : 'bg-muted'
              }`}
            />
            <span className="min-w-0 flex-1 truncate">
              {health.status === 'ok'
                ? `Daemon online · v${health.health.version}`
                : health.status === 'error'
                  ? 'Daemon unreachable'
                  : 'Connecting to daemon…'}
            </span>
            {health.status === 'error' && (
              <button type="button" className="underline" onClick={refreshHealth}>
                Retry
              </button>
            )}
          </div>
        </div>
      </aside>
    </SidebarDnd>
  );
}
