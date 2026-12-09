import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, type DesktopBridge, type StartupStatus } from '../shared/ipc.js';

// Sandboxed preload: only `electron`'s renderer modules are available, and this file is bundled to
// CommonJS. No Node APIs or raw ipcRenderer are exposed; the main process re-validates every
// sender, so pages that are not allowed a capability get "forbidden" rather than silent no-ops.

const bridge: DesktopBridge = {
  isDesktop: true,
  getInfo: () => ipcRenderer.invoke(IPC.getInfo),
  getPreferences: () => ipcRenderer.invoke(IPC.getSettings),
  setPreference: (key, value) => ipcRenderer.invoke(IPC.setSetting, key, value),
  openQuickCommand: () => ipcRenderer.invoke(IPC.openQuick),
  quick: {
    list: () => ipcRenderer.invoke(IPC.quickList),
    run: (id) => ipcRenderer.invoke(IPC.quickRun, id),
    hide: () => ipcRenderer.invoke(IPC.quickHide),
    onChanged(listener) {
      const wrapped = (): void => listener();
      ipcRenderer.on(IPC.quickChanged, wrapped);
      return () => ipcRenderer.off(IPC.quickChanged, wrapped);
    },
  },
  status: {
    get: () => ipcRenderer.invoke(IPC.statusGet),
    retry: () => ipcRenderer.invoke(IPC.statusRetry),
    openLogs: () => ipcRenderer.invoke(IPC.statusOpenLogs),
    quit: () => ipcRenderer.invoke(IPC.statusQuit),
    onUpdate(listener) {
      const wrapped = (_event: IpcRendererEvent, status: StartupStatus): void => listener(status);
      ipcRenderer.on(IPC.statusUpdate, wrapped);
      return () => ipcRenderer.off(IPC.statusUpdate, wrapped);
    },
  },
};

contextBridge.exposeInMainWorld('aetherDesktop', bridge);
