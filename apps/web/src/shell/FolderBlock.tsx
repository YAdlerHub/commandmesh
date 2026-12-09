import type { FolderGroup, Tab } from '@aetheros/shared';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useState } from 'react';
import { folderZone } from './dnd.ts';
import { Icon } from './icons.tsx';
import { Menu } from './Menu.tsx';
import { DropZone } from './SidebarDnd.tsx';
import { RenameBox } from './TabRow.tsx';
import type { Actions } from './useActions.ts';

/**
 * One pinned folder: a header that opens and closes it, and its tabs. The folder is a drop area
 * as a whole, so a collapsed or empty folder still takes tabs. A collapsed folder still shows the
 * tab you are looking at, so you can always see where you are.
 */
export function FolderBlock({
  group,
  currentTabId,
  actions,
  renaming,
  onRenaming,
  renderTab,
}: {
  group: FolderGroup;
  currentTabId: string | undefined;
  actions: Actions;
  renaming: boolean;
  onRenaming: (renaming: boolean) => void;
  renderTab: (tab: Tab, index: number, list: Tab[]) => React.ReactNode;
}) {
  const { folder, tabs } = group;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const shown = folder.collapsed ? tabs.filter((t) => t.id === currentTabId) : tabs;

  return (
    <DropZone zone={folderZone(folder.id)} testId="folder" label={folder.name}>
      <div
        className="group flex items-center rounded-md hover:bg-line/60"
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        {renaming ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1">
            <Icon name="folder" className="shrink-0 text-muted" />
            <RenameBox
              initial={folder.name}
              label="Folder name"
              testId="folder-rename"
              maxLength={40}
              onCommit={(name) => {
                onRenaming(false);
                void actions.renameFolder(folder, name);
              }}
              onCancel={() => onRenaming(false)}
            />
          </div>
        ) : (
          <button
            type="button"
            data-testid="folder-toggle"
            aria-expanded={!folder.collapsed}
            onClick={() => void actions.toggleFolder(folder)}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-titanium/85"
          >
            <Icon
              name="chevron"
              size={12}
              className={`shrink-0 text-muted transition-transform ${folder.collapsed ? '' : 'rotate-90'}`}
            />
            <Icon name="folder" className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate" data-testid="folder-name">
              {folder.name}
            </span>
            {folder.collapsed && (
              <span className="font-mono text-[11px] text-muted" data-testid="folder-count">
                {tabs.length}
              </span>
            )}
          </button>
        )}
        {!renaming && (
          <span className="flex shrink-0 items-center pr-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
            <button
              type="button"
              aria-label={`Actions for folder ${folder.name}`}
              aria-haspopup="menu"
              onClick={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                setMenu({ x: box.left, y: box.bottom + 2 });
              }}
              className="grid size-6 place-items-center rounded text-muted hover:bg-obsidian hover:text-titanium"
            >
              <Icon name="more" size={14} />
            </button>
          </span>
        )}
      </div>

      <SortableContext items={shown.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <ul
          aria-label={folder.name}
          data-testid="folder-tabs"
          className="m-0 ml-3.5 list-none border-l border-line pl-1"
        >
          {shown.map((tab, i) => renderTab(tab, i, shown))}
        </ul>
      </SortableContext>
      {!folder.collapsed && tabs.length === 0 && (
        <p
          className="m-0 ml-3.5 border-l border-line px-2 py-1 text-[12px] text-muted"
          data-testid="folder-empty"
        >
          Drag tabs here.
        </p>
      )}

      {menu && (
        <Menu
          label={`${folder.name} actions`}
          at={menu}
          onClose={() => setMenu(null)}
          items={[
            { id: 'rename', label: 'Rename folder…', onSelect: () => onRenaming(true) },
            {
              id: 'delete',
              label: 'Delete folder (keeps its tabs)',
              danger: true,
              onSelect: () => void actions.deleteFolder(folder),
              separatorBefore: true,
            },
          ]}
        />
      )}
    </DropZone>
  );
}
