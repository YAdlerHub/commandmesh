import type { Tab } from '@aetheros/shared';
import { Fragment, useMemo } from 'react';
import { Group, Panel, Separator, type Layout } from 'react-resizable-panels';
import { Icon } from './icons.tsx';
import { TabPane } from './TabPane.tsx';
import { useActions } from './useActions.ts';

const KEY = 'aetheros.shell.split.v1';
const KEEP = 20;

/** Pane sizes are remembered per set of panes, so the same split comes back the way you left it. */
function readLayout(setKey: string): Layout | undefined {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const layout = all && typeof all === 'object' ? (all as Record<string, unknown>)[setKey] : null;
    if (!layout || typeof layout !== 'object') return undefined;
    const entries = Object.entries(layout);
    return entries.every(([, v]) => typeof v === 'number' && Number.isFinite(v))
      ? (layout as Layout)
      : undefined;
  } catch {
    return undefined;
  }
}

function saveLayout(setKey: string, layout: Layout): void {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const all = parsed && typeof parsed === 'object' ? (parsed as Record<string, Layout>) : {};
    delete all[setKey]; // re-insert last so the oldest entries are the ones to go
    const next = Object.entries({ ...all, [setKey]: layout }).slice(-KEEP);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(next)));
  } catch {
    /* remembering sizes is a convenience */
  }
}

/**
 * Two to four tabs side by side. Every pane is the same `TabPane` a full-window tab uses; the
 * focused pane (the one in the address) is marked, and clicking or tabbing into another pane
 * moves focus there without changing the arrangement.
 */
export function SplitView({
  panes,
  focusedId,
  spaceId,
}: {
  panes: readonly Tab[];
  focusedId: string;
  spaceId: string;
}) {
  const actions = useActions();
  const setKey = panes.map((p) => p.id).join(',');
  const saved = useMemo(() => readLayout(setKey), [setKey]);

  return (
    <Group
      key={setKey}
      id={`split-${setKey}`}
      orientation="horizontal"
      defaultLayout={saved}
      onLayoutChanged={(layout) => saveLayout(setKey, layout)}
      className="h-full"
      data-testid="split-view"
      aria-label="Split view"
    >
      {panes.map((tab, i) => {
        const focused = tab.id === focusedId;
        const before = panes[i - 1];
        return (
          <Fragment key={tab.id}>
            {before && (
              <Separator
                aria-label={`Resize ${before.title} and ${tab.title}`}
                data-testid="split-separator"
                className="w-px bg-line outline-none transition-colors data-[separator=hover]:bg-accent data-[separator=active]:bg-accent data-[separator]:focus-visible:bg-accent"
              />
            )}
            <Panel id={tab.id} minSize="15%" className="min-w-0">
              <section
                aria-label={tab.title}
                data-testid="split-pane"
                data-focused={focused}
                className="flex h-full min-w-0 flex-col"
                onPointerDownCapture={() => actions.focusPane(tab)}
                onFocusCapture={() => actions.focusPane(tab)}
              >
                <header
                  className={`flex h-8 shrink-0 items-center gap-2 border-b px-2 text-[12px] ${
                    focused ? 'border-accent text-titanium' : 'border-line text-muted'
                  }`}
                >
                  <Icon name={tab.kind} size={14} className={focused ? 'text-accent' : ''} />
                  <span className="min-w-0 flex-1 truncate font-medium">{tab.title}</span>
                  <button
                    type="button"
                    aria-label={`Close pane ${tab.title}`}
                    title="Close pane"
                    data-testid="close-pane"
                    onClick={() => actions.closePane(tab)}
                    className="grid size-6 place-items-center rounded text-muted hover:bg-obsidian hover:text-titanium"
                  >
                    <Icon name="close" size={13} />
                  </button>
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto" data-testid="pane-body">
                  <TabPane tab={tab} spaceId={spaceId} />
                </div>
              </section>
            </Panel>
          </Fragment>
        );
      })}
    </Group>
  );
}
