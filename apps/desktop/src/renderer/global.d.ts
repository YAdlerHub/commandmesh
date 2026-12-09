import type { DesktopBridge } from '../shared/ipc.js';

declare global {
  interface Window {
    /** Exposed by the sandboxed preload (src/preload/index.ts). */
    readonly aetherDesktop: DesktopBridge;
  }
}
