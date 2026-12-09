import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app } from 'electron';

export interface AppPaths {
  /** Folder with `core/` and `web/` (packaged: process.resourcesPath; dev: stage/resources). */
  resources: string;
  coreEntry: string;
  webDir: string;
  rendererDir: string;
  rendererDirUrl: string;
  preload: string;
  assetsDir: string;
  userData: string;
  dataDir: string;
  workspaceDir: string;
  logsDir: string;
  runtimeFile: string;
  settingsFile: string;
  windowStateFile: string;
}

export function resolvePaths(): AppPaths {
  const appDir = app.getAppPath();
  const resources = app.isPackaged ? process.resourcesPath : join(appDir, '..', 'resources');
  const userData = app.getPath('userData');
  const rendererDir = join(appDir, 'renderer');
  return {
    resources,
    coreEntry: join(resources, 'core', 'main.mjs'),
    webDir: join(resources, 'web'),
    rendererDir,
    rendererDirUrl: pathToFileURL(rendererDir).href,
    preload: join(appDir, 'preload.cjs'),
    assetsDir: join(appDir, 'assets'),
    userData,
    dataDir: join(userData, 'data'),
    workspaceDir: join(userData, 'workspace'),
    logsDir: join(userData, 'logs'),
    runtimeFile: join(userData, 'runtime.json'),
    settingsFile: join(userData, 'settings.json'),
    windowStateFile: join(userData, 'window-state.json'),
  };
}
