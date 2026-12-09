import type { Space, Tab } from '@aetheros/shared';
import { useEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router';
import { reorderKey, type Zone } from './dnd.ts';
import { Icon } from './icons.tsx';
import { Menu, type MenuItem } from './Menu.tsx';
import { tabPath } from './paths.ts';
import { SortableItem, useAnnounce } from './SidebarDnd.tsx';
import type { Actions } from './useActions.ts';

export function tabMenuItems(
  tab: Tab,
  spaces: readonly Space[],
  actions: Actions,
  startRename: () => void,
): MenuItem[] {
  const items: MenuItem[] = [];
  if (tab.tier === 'today')
    items.push({ id: 'pin', label: 'Pin to Space', onSelect: () => void actions.pin(tab) });
  if (tab.tier === 'pinned')
    items.push({ id: 'unpin', label: 'Unpin', onSelect: () => void actions.unpin(tab) });
  if (tab.tier === 'today' || tab.tier === 'pinned') {
    for (const folder of actions.foldersOf(tab.spaceId)) {
      if (tab.folderId === folder.id) continue;
      items.push({
        id: `folder-${folder.id}`,
        label: `${tab.tier === 'today' ? 'Pin to' : 'Move to'} folder “${folder.name}”`,
        onSelect: () => void actions.moveToFolder(tab, folder.id),
      });
    }
    if (tab.folderId !== null) {
      items.push({
        id: 'unfolder',
        label: 'Remove from folder',
        onSelect: () => void actions.moveToFolder(tab, null),
      });
    }
  }
  if (tab.tier === 'favorite') {
    items.push({
      id: 'unfavorite',
      label: 'Remove from Favorites',
      onSelect: () => void actions.unfavorite(tab),
    });
  } else {
    items.push({
      id: 'favorite',
      label: 'Add to Favorites',
      onSelect: () => void actions.favorite(tab),
    });
  }
  if (actions.canSplit(tab)) {
    items.push({
      id: 'split',
      label: 'Open in split view',
      onSelect: () => actions.addToSplit(tab),
    });
  }
  if (actions.inSplit(tab)) {
    items.push({
      id: 'unsplit',
      label: 'Remove from split view',
      onSelect: () => actions.closePane(tab),
    });
  }
  items.push({ id: 'rename', label: 'Rename…', onSelect: startRename });
  if (tab.tier !== 'favorite') {
    for (const space of spaces) {
      if (space.id === tab.spaceId) continue;
      items.push({
        id: `move-${space.id}`,
        label: `Move to ${space.name}`,
        onSelect: () => void actions.moveToSpace(tab, space.id),
        separatorBefore: items.every((i) => !i.id.startsWith('move-')),
      });
    }
  }
  if (tab.tier === 'today') {
    items.push({
      id: 'close',
      label: 'Close tab',
      onSelect: () => actions.closeTab(tab),
      separatorBefore: true,
    });
  }
  return items;
}

/** Shared by list rows and favorite tiles: the menu, the rename box, and keyboard/mouse triggers. */
function useTabChrome(tab: Tab, spaces: readonly Space[], actions: Actions) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const menuEl = menu && (
    <Menu
      label={`${tab.title} actions`}
      at={menu}
      onClose={() => setMenu(null)}
      items={tabMenuItems(tab, spaces, actions, () => setRenaming(true))}
    />
  );
  return { menu, setMenu, renaming, setRenaming, menuEl };
}

export function RenameBox({
  initial,
  onCommit,
  onCancel,
  label = 'Tab name',
  testId = 'tab-rename',
  maxLength = 80,
}: {
  initial: string;
  onCommit: (title: string) => void;
  onCancel: () => void;
  label?: string;
  testId?: string;
  maxLength?: number;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const [value, setValue] = useState(initial);
  const finish = (): void => {
    const title = value.trim();
    if (title && title !== initial) onCommit(title);
    else onCancel();
  };
  return (
    <input
      ref={ref}
      aria-label={label}
      data-testid={testId}
      value={value}
      maxLength={maxLength}
      onChange={(e) => setValue(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        }
      }}
      className="h-7 min-w-0 flex-1 rounded border border-accent bg-obsidian px-2 text-[13px] text-titanium"
    />
  );
}

/**
 * Ctrl/Cmd+Shift+Up/Down on a focused tab moves it one place. The row is re-created in its new
 * place, so focus is put back, and the new position is said aloud for screen readers.
 */
function useReorderKey(tab: Tab, actions: Actions) {
  const announce = useAnnounce();
  return (e: React.KeyboardEvent<HTMLAnchorElement>): void => {
    const delta = reorderKey(e.nativeEvent);
    if (delta === null) return;
    e.preventDefault();
    const step = actions.reorder(tab, delta);
    if (!step) return;
    announce(`${tab.title} moved to position ${step.position} of ${step.size}.`);
    const link = e.currentTarget;
    setTimeout(() => link.focus(), 0);
  };
}

export function TabRow({
  tab,
  zone,
  active,
  spaceId,
  spaces,
  actions,
  position,
}: {
  tab: Tab;
  /** The list it is in: loose Pinned, one folder, or Today. */
  zone: Zone;
  active: boolean;
  spaceId: string;
  spaces: readonly Space[];
  actions: Actions;
  /** 1-based place in its list, for assistive technology. */
  position?: { index: number; size: number };
}) {
  const chrome = useTabChrome(tab, spaces, actions);
  const reorder = useReorderKey(tab, actions);
  return (
    <SortableItem
      tab={tab}
      zone={zone}
      disabled={chrome.renaming}
      data-testid="tab-row"
      data-tier={tab.tier}
      data-kind={tab.kind}
      aria-posinset={position?.index}
      aria-setsize={position?.size}
      className={`group relative flex items-center rounded-md ${
        active ? 'bg-line text-titanium' : 'text-titanium/85 hover:bg-line/60'
      }`}
      onContextMenu={(e) => {
        e.preventDefault();
        chrome.setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      {active && (
        <span
          aria-hidden
          className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-accent"
        />
      )}
      {chrome.renaming ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1">
          <Icon name={tab.kind} className="shrink-0 text-muted" />
          <RenameBox
            initial={tab.title}
            onCommit={(title) => {
              chrome.setRenaming(false);
              void actions.rename(tab, title);
            }}
            onCancel={() => chrome.setRenaming(false)}
          />
        </div>
      ) : (
        <NavLink
          to={tabPath(spaceId, tab.id)}
          onClick={() => actions.goToTab(tab, spaceId)}
          onKeyDown={reorder}
          draggable={false}
          aria-current={active ? 'page' : undefined}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-inherit no-underline"
        >
          <Icon name={tab.kind} className={`shrink-0 ${active ? 'text-accent' : 'text-muted'}`} />
          <span className="min-w-0 flex-1 truncate">{tab.title}</span>
        </NavLink>
      )}
      {!chrome.renaming && (
        <span className="flex shrink-0 items-center pr-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
          <button
            type="button"
            aria-label={`Actions for ${tab.title}`}
            aria-haspopup="menu"
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              chrome.setMenu({ x: box.left, y: box.bottom + 2 });
            }}
            className="grid size-6 place-items-center rounded text-muted hover:bg-obsidian hover:text-titanium"
          >
            <Icon name="more" size={14} />
          </button>
          {tab.tier === 'today' && (
            <button
              type="button"
              aria-label={`Close ${tab.title}`}
              onClick={() => actions.closeTab(tab)}
              className="grid size-6 place-items-center rounded text-muted hover:bg-obsidian hover:text-titanium"
            >
              <Icon name="close" size={14} />
            </button>
          )}
        </span>
      )}
      {chrome.menuEl}
    </SortableItem>
  );
}

/** A Favorite: a small square tile that appears in every Space. */
export function FavoriteTile({
  tab,
  active,
  spaceId,
  spaces,
  actions,
  position,
}: {
  tab: Tab;
  active: boolean;
  spaceId: string;
  spaces: readonly Space[];
  actions: Actions;
  position?: { index: number; size: number };
}) {
  const chrome = useTabChrome(tab, spaces, actions);
  const reorder = useReorderKey(tab, actions);
  return (
    <SortableItem
      tab={tab}
      zone="favorites"
      disabled={chrome.renaming}
      data-testid="favorite-tile"
      data-kind={tab.kind}
      aria-posinset={position?.index}
      aria-setsize={position?.size}
      className="relative"
      onContextMenu={(e) => {
        e.preventDefault();
        chrome.setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      {chrome.renaming ? (
        <RenameBox
          initial={tab.title}
          onCommit={(title) => {
            chrome.setRenaming(false);
            void actions.rename(tab, title);
          }}
          onCancel={() => chrome.setRenaming(false)}
        />
      ) : (
        <NavLink
          to={tabPath(spaceId, tab.id)}
          onClick={() => actions.goToTab(tab, spaceId)}
          onKeyDown={reorder}
          draggable={false}
          aria-label={tab.title}
          title={tab.title}
          aria-current={active ? 'page' : undefined}
          className={`grid h-9 place-items-center rounded-md ${
            active ? 'bg-line text-accent' : 'bg-line/50 text-titanium/85 hover:bg-line'
          }`}
        >
          <Icon name={tab.kind} size={18} />
        </NavLink>
      )}
      {chrome.menuEl}
    </SortableItem>
  );
}
