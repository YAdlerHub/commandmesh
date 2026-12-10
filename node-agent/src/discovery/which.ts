import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';

/** Resolves an executable on the given directories, honouring PATHEXT on Windows. No shell involved. */
export function which(
  bin: string,
  dirs: readonly string[],
  platform: NodeJS.Platform = process.platform,
  pathExt: string = process.env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD',
): string | null {
  let exts = [''];
  if (platform === 'win32') {
    const known = pathExt.split(';').filter(Boolean);
    // Windows has no executable bit: a file counts only if its extension says it is executable.
    const hasKnownExt = known.some((ext) => bin.toLowerCase().endsWith(ext.toLowerCase()));
    exts = hasKnownExt ? [''] : known;
  }
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, bin + ext);
      try {
        if (!statSync(candidate).isFile()) continue;
        if (platform !== 'win32') accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
        /* keep looking */
      }
    }
  }
  return null;
}

export function pathDirs(
  pathValue: string | undefined = process.env['PATH'] ?? process.env['Path'],
): string[] {
  return (pathValue ?? '').split(delimiter).filter(Boolean);
}
