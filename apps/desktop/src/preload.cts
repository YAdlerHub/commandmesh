// Runs in the sandboxed renderer before the page. It exposes ONE object with a handful of
// methods; it never exposes ipcRenderer itself, so the page cannot send arbitrary messages.
// A sandboxed preload is CommonJS, so the CJS import form is the only one that works here.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import electron = require('electron');
import type { DesktopBridge, DesktopState } from '@aetheros/shared';

const { contextBridge, ipcRenderer } = electron;

// Duplicated from @aetheros/shared (DESKTOP_CHANNELS) because a sandboxed preload cannot load
// ES modules; a unit test asserts both lists stay identical.
const CH = {
  getState: 'aeos:get-state',
  updateSettings: 'aeos:update-settings',
  chooseRoot: 'aeos:choose-root',
  removeRoot: 'aeos:remove-root',
  startAgent: 'aeos:start-agent',
  stopAgent: 'aeos:stop-agent',
  quickOpen: 'aeos:quick-open',
  quickHide: 'aeos:quick-hide',
  state: 'aeos:state',
  navigate: 'aeos:navigate',
  quickShown: 'aeos:quick-shown',
} as const;

function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  const handler = (_event: unknown, value: T): void => listener(value);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const bridge: DesktopBridge = {
  getState: () => ipcRenderer.invoke(CH.getState) as Promise<DesktopState>,
  updateSettings: (patch) => ipcRenderer.invoke(CH.updateSettings, patch) as Promise<DesktopState>,
  chooseAllowedRoot: () => ipcRenderer.invoke(CH.chooseRoot) as Promise<DesktopState>,
  removeAllowedRoot: (path) => ipcRenderer.invoke(CH.removeRoot, path) as Promise<DesktopState>,
  startAgent: () => ipcRenderer.invoke(CH.startAgent) as Promise<DesktopState>,
  stopAgent: () => ipcRenderer.invoke(CH.stopAgent) as Promise<DesktopState>,
  onState: (listener) => subscribe<DesktopState>(CH.state, listener),
  onNavigate: (listener) => subscribe<string>(CH.navigate, listener),
  quick: {
    openInMain: (path) => void ipcRenderer.invoke(CH.quickOpen, path),
    hide: () => void ipcRenderer.invoke(CH.quickHide),
    onShown: (listener) => subscribe<undefined>(CH.quickShown, () => listener()),
  },
};

contextBridge.exposeInMainWorld('aetherosDesktop', bridge);
