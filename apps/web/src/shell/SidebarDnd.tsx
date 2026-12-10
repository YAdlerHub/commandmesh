import type { Folder, Space, Tab } from '@aetheros/shared';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Over,
} from '@dnd-kit/core';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { createContext, useContext, useMemo, useState } from 'react';
import {
  isAfter,
  folderOfZone,
  parseSpaceDragId,
  parseZone,
  resolveDrop,
  zoneId,
  zoneOf,
  type Drop,
  type DropLayout,
  type Zone,
} from './dnd.ts';
import { Icon } from './icons.tsx';

/** What the sidebar needs to show while something is being dragged. */
export interface DragHint {
  /** The tab or Space button in the air, if any. */
  activeId: string | null;
  /** The tab, Space button or area a release would land on, when that would change something. */
  overId: string | null;
  /** Whether the release would land after `overId` rather than before it. */
  after: boolean;
  /** The area a release would land in, when it is a different one from where the tab started. */
  zone: Zone | null;
}

const IDLE: DragHint = { activeId: null, overId: null, after: false, zone: null };
const HintContext = createContext<DragHint>(IDLE);
const AnnounceContext = createContext<(message: string) => void>(() => undefined);

export const useDragHint = (): DragHint => useContext(HintContext);
/** Says something to screen readers (for example, where a keyboard reorder put a tab). */
export const useAnnounce = (): ((message: string) => void) => useContext(AnnounceContext);

const dataOf = (c: { data: { current?: Record<string, unknown> } }): Record<string, unknown> =>
  c.data.current ?? {};

/**
 * Rows and Space buttons win over the area they sit in. When the pointer is in the gap between
 * rows (or in an area's padding) the nearest row of that area is the target, so a release never
 * lands somewhere surprising; over an empty area, or a folder's header, the area itself is.
 */
const collide: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  const isZone = (id: string | number): boolean => parseZone(String(id)) !== null;
  const direct = within.filter((c) => !isZone(c.id));
  const first = direct[0];
  if (first) return [first];
  const area = within[0];
  if (!area) return [];
  const zone = parseZone(String(area.id));
  const rows = args.droppableContainers.filter(
    (c) => dataOf(c)['type'] === 'tab' && dataOf(c)['zone'] === zone,
  );
  // Released on a folder's header (above its first tab), a tab goes to the end of the folder.
  if (zone !== null && folderOfZone(zone) !== null) {
    const y = args.pointerCoordinates?.y;
    const top = Math.min(...rows.map((r) => args.droppableRects.get(r.id)?.top ?? Infinity));
    if (rows.length === 0 || (y !== undefined && y < top)) return [area];
  }
  const nearest = closestCenter({ ...args, droppableContainers: rows })[0];
  return [nearest ?? area];
};

function hintFor(layout: DropLayout, spaceId: string, active: Active, over: Over | null): DragHint {
  const activeId = String(active.id);
  if (!over) return { ...IDLE, activeId };
  const overId = String(over.id);
  // Only a tab moving somewhere new gets a hint; reordering inside a list shows itself.
  const from = zoneOf(layout, activeId);
  if (from === null) return { ...IDLE, activeId };
  const overSpace = parseSpaceDragId(overId);
  if (overSpace !== null) {
    return { ...IDLE, activeId, overId: overSpace === spaceId ? null : overId };
  }
  const to = parseZone(overId) ?? zoneOf(layout, overId);
  if (to === null || to === from) return { ...IDLE, activeId };
  const rect = active.rect.current.translated;
  const after = rect ? isAfter(rect, over.rect, to === 'favorites' ? 'x' : 'y') : false;
  return { activeId, overId, after, zone: to };
}

export function SidebarDnd({
  layout,
  spaceId,
  tabs,
  spaces,
  folders,
  onDrop,
  children,
}: {
  layout: DropLayout;
  spaceId: string;
  /** Every tab the sidebar shows, for the picture that follows the pointer. */
  tabs: readonly Tab[];
  spaces: readonly Space[];
  folders: readonly Folder[];
  onDrop: (drop: Drop) => void;
  children: React.ReactNode;
}) {
  // A drag starts after the pointer has moved a few pixels, so a plain click still opens the tab.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [hint, setHint] = useState<DragHint>(IDLE);
  const [message, setMessage] = useState('');

  const tabById = useMemo(() => new Map(tabs.map((t) => [t.id, t])), [tabs]);
  const label = (id: string | number): string => {
    const key = String(id);
    const zone = parseZone(key);
    if (zone) {
      const folder = folderOfZone(zone);
      if (folder !== null) return `the folder ${folders.find((f) => f.id === folder)?.name ?? ''}`;
      return zone === 'favorites' ? 'Favorites' : zone === 'pinned' ? 'Pinned' : 'Today';
    }
    const space = parseSpaceDragId(key);
    if (space) return spaces.find((s) => s.id === space)?.name ?? 'a Space';
    return tabById.get(key)?.title ?? 'a tab';
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${label(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${label(active.id)} is over ${label(over.id)}.`
        : `${label(active.id)} is over nothing.`,
    onDragEnd: ({ active, over }) =>
      over ? `Dropped ${label(active.id)} on ${label(over.id)}.` : `Dropped ${label(active.id)}.`,
    onDragCancel: ({ active }) => `Dragging ${label(active.id)} was cancelled.`,
  };

  const track = (event: DragStartEvent | DragOverEvent): void =>
    setHint(hintFor(layout, spaceId, event.active, 'over' in event ? event.over : null));

  const finish = (event: DragEndEvent): void => {
    const { active, over } = event;
    setHint(IDLE);
    if (!over) return;
    const { after } = hintFor(layout, spaceId, active, over);
    const drop = resolveDrop({
      layout,
      spaceId,
      activeId: String(active.id),
      overId: String(over.id),
      after,
    });
    if (drop) onDrop(drop);
  };

  const dragged = hint.activeId;
  const ghostTab = dragged ? tabById.get(dragged) : undefined;
  const ghostSpace = dragged ? spaces.find((s) => s.id === parseSpaceDragId(dragged)) : undefined;

  return (
    <AnnounceContext.Provider value={setMessage}>
      <HintContext.Provider value={hint}>
        <DndContext
          id="sidebar-dnd"
          sensors={sensors}
          collisionDetection={collide}
          accessibility={{
            announcements,
            screenReaderInstructions: {
              draggable:
                'Drag with the mouse. To reorder with the keyboard, focus a tab and press Ctrl+Shift+Up or Down.',
            },
          }}
          onDragStart={track}
          onDragOver={track}
          onDragEnd={finish}
          onDragCancel={() => setHint(IDLE)}
        >
          {children}
          <DragOverlay dropAnimation={null}>
            {ghostTab ? (
              zoneOf(layout, ghostTab.id) === 'favorites' ? (
                <div className="grid h-9 place-items-center rounded-md border border-accent bg-gunmetal text-accent">
                  <Icon name={ghostTab.kind} size={18} />
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-md border border-accent bg-gunmetal px-2 py-1.5 text-[13px] text-titanium">
                  <Icon name={ghostTab.kind} className="shrink-0 text-accent" />
                  <span className="min-w-0 flex-1 truncate">{ghostTab.title}</span>
                </div>
              )
            ) : ghostSpace ? (
              <div className="grid size-8 place-items-center rounded-md border border-accent bg-gunmetal text-accent">
                <Icon name={ghostSpace.icon} size={16} />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
        <div role="status" aria-live="polite" className="sr-only" data-testid="sidebar-announce">
          {message}
        </div>
      </HintContext.Provider>
    </AnnounceContext.Provider>
  );
}

/** An area of the sidebar tabs can be dropped on, so an empty or short list is still a target. */
export function DropZone({
  zone,
  testId,
  label,
  children,
}: {
  zone: Zone;
  testId: string;
  /** Names the area for assistive technology when it is not a heading's list. */
  label?: string;
  children: React.ReactNode;
}) {
  const { setNodeRef } = useDroppable({ id: zoneId(zone), data: { type: 'zone', zone } });
  const hint = useDragHint();
  const over = hint.zone === zone;
  return (
    <div
      ref={setNodeRef}
      data-testid={testId}
      role={label ? 'group' : undefined}
      aria-label={label}
      data-drop-target={over || undefined}
      className={`rounded-md ${over ? 'outline outline-1 -outline-offset-1 outline-accent' : ''}`}
    >
      {children}
    </div>
  );
}

/**
 * The place a picked-up row or button came from: an empty dashed slot. Not faded, because faded text
 * is no longer readable (and a picture of it follows the pointer anyway).
 */
const HELD =
  'data-[dragging]:bg-transparent data-[dragging]:text-muted data-[dragging]:outline data-[dragging]:outline-1 data-[dragging]:-outline-offset-1 data-[dragging]:outline-dashed data-[dragging]:outline-line';

/**
 * A tab row (`<li>`) or Favorite tile that can be picked up. It also draws where a tab from another
 * area would land relative to it. Kept as a component, not a hook, so the library's ref callback
 * goes straight onto the element it belongs to.
 */
export function SortableItem({
  tab,
  zone,
  disabled,
  className = '',
  style,
  children,
  ...rest
}: Omit<React.ComponentProps<'li'>, 'id' | 'ref'> & {
  tab: Tab;
  zone: Zone;
  /** True while the row is being renamed, so typing and selecting text never starts a drag. */
  disabled: boolean;
}) {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({
    id: tab.id,
    data: { type: 'tab', zone },
    disabled,
  });
  const hint = useDragHint();
  const drop = hint.overId === tab.id ? (hint.after ? 'after' : 'before') : null;
  const tile = zone === 'favorites';
  return (
    <li
      ref={setNodeRef}
      style={{ ...style, transform: CSS.Translate.toString(transform), transition }}
      {...listeners}
      {...rest}
      data-dragging={isDragging || undefined}
      className={`${className} ${HELD}`}
    >
      {drop && (
        <span
          aria-hidden
          data-testid="drop-line"
          className={`pointer-events-none absolute z-10 rounded-full bg-accent ${
            tile
              ? `inset-y-0 w-0.5 ${drop === 'before' ? '-left-px' : '-right-px'}`
              : `inset-x-1 h-0.5 ${drop === 'before' ? '-top-px' : '-bottom-px'}`
          }`}
        />
      )}
      {children}
    </li>
  );
}

/** A Space button that can be picked up (to reorder Spaces) and dropped on (to send a tab there). */
export function SortableSpace({
  id,
  className = '',
  style,
  children,
  ...rest
}: Omit<React.ComponentProps<'button'>, 'id' | 'ref'> & { id: string }) {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({
    id,
    data: { type: 'space' },
  });
  const hint = useDragHint();
  const receiving = hint.overId === id;
  return (
    <button
      ref={setNodeRef}
      style={{ ...style, transform: CSS.Translate.toString(transform), transition }}
      {...listeners}
      {...rest}
      data-drop-target={receiving || undefined}
      data-dragging={isDragging || undefined}
      className={`${className} ${HELD} ${
        receiving ? 'outline outline-1 -outline-offset-1 outline-accent' : ''
      }`}
    >
      {children}
    </button>
  );
}
