import { findTab, type Space, type Tab } from '@aetheros/shared';
import { useLocation } from 'react-router';
import { useWorkspace } from './WorkspaceProvider.tsx';

const LOCATION = /^\/s\/([^/]+)(?:\/t\/([^/]+))?\/?$/;

/** The Space and tab this window is showing, read from the URL. */
export function useCurrent(): { space: Space | undefined; tab: Tab | undefined } {
  const { state } = useWorkspace();
  const { pathname } = useLocation();
  const [, spaceId, tabId] = LOCATION.exec(pathname) ?? [];
  return {
    space: state.spaces.find((s) => s.id === spaceId),
    tab: tabId ? findTab(state, tabId) : undefined,
  };
}
