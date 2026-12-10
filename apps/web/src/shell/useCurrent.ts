import { findTab, type Space, type Tab } from '@aetheros/shared';
import { useLocation } from 'react-router';
import { cleanSplit, parseSplit } from './split.ts';
import { useWorkspace } from './WorkspaceProvider.tsx';

const LOCATION = /^\/s\/([^/]+)(?:\/t\/([^/]+))?\/?$/;

/**
 * The Space and tab this window is showing, read from the URL. `panes` is the split view when
 * there is one (every pane in screen order, the focused `tab` included), otherwise empty.
 */
export function useCurrent(): { space: Space | undefined; tab: Tab | undefined; panes: Tab[] } {
  const { state } = useWorkspace();
  const { pathname, search } = useLocation();
  const [, spaceId, tabId] = LOCATION.exec(pathname) ?? [];
  const space = state.spaces.find((s) => s.id === spaceId);
  const tab = tabId ? findTab(state, tabId) : undefined;
  const ids = space && tab ? cleanSplit(state, space.id, tab.id, parseSplit(search)) : [];
  const panes = ids.flatMap((id) => findTab(state, id) ?? []);
  return { space, tab, panes };
}
