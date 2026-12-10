/** URLs carry which Space and tab a window shows, so each window has its own and links work. */
export const spacePath = (spaceId: string): string => `/s/${spaceId}`;
export const tabPath = (spaceId: string, tabId: string): string => `/s/${spaceId}/t/${tabId}`;

/** A legacy or external request to open a kind: `/open/mesh?node=abc`. */
export const openPath = (kind: string, params: Record<string, string> = {}): string => {
  const query = new URLSearchParams(params).toString();
  return `/open/${encodeURIComponent(kind)}${query ? `?${query}` : ''}`;
};

const KEY = 'aetheros.shell.v1';

interface Remembered {
  spaceId?: string;
  tabBySpace?: Record<string, string>;
}

/** Where a new window should start. Best effort: storage may be unavailable. */
export function readRemembered(): Remembered {
  try {
    const raw = localStorage.getItem(KEY);
    const value: unknown = raw ? JSON.parse(raw) : {};
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

export function remember(spaceId: string, tabId?: string): void {
  try {
    const prev = readRemembered();
    const tabBySpace = { ...prev.tabBySpace };
    if (tabId) tabBySpace[spaceId] = tabId;
    else delete tabBySpace[spaceId];
    localStorage.setItem(KEY, JSON.stringify({ spaceId, tabBySpace }));
  } catch {
    /* ignore: remembering is a convenience */
  }
}
