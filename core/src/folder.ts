import { statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

/** The folder a person asked a program to start in is not usable. `message` is for the person. */
export class FolderError extends Error {}

/**
 * Turns what a person typed into a folder that exists: `~` means their home, anything else must be
 * a full path. A folder only sets where a program starts; it is not a sandbox.
 */
export function resolveFolder(requested: string | undefined, home: string): string {
  if (requested === undefined) return home;
  const folder = requested === '~' ? home : requested.replace(/^~[\\/]/, `${home}/`);
  if (!isAbsolute(folder) && !/^[A-Za-z]:[\\/]/.test(folder)) {
    throw new FolderError('Use a full folder path, such as /home/me/project.');
  }
  try {
    if (!statSync(folder).isDirectory()) throw new Error('not a folder');
  } catch {
    throw new FolderError(`${join(folder)} is not a folder that exists.`);
  }
  return folder;
}
