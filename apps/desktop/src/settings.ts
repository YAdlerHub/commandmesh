import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  DesktopSettingsSchema,
  type DesktopSettings,
  type DesktopSettingsPatch,
} from '@aetheros/shared';

/** Everything that runs code on this computer is opt-in: nothing starts by itself on first run. */
export const DEFAULT_SETTINGS: DesktopSettings = {
  autoLaunchAgent: false,
  launchAtLogin: false,
  allowedRoots: [],
};

export class SettingsStore {
  private current: DesktopSettings;

  constructor(private readonly file: string) {
    this.current = this.read();
  }

  get(): DesktopSettings {
    return { ...this.current, allowedRoots: [...this.current.allowedRoots] };
  }

  update(patch: DesktopSettingsPatch): DesktopSettings {
    return this.commit({ ...this.current, ...patch });
  }

  /** Adds a folder (callers pass a real, resolved path). Returns false if it was already listed. */
  addRoot(path: string): boolean {
    const known = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
    if (this.current.allowedRoots.some((r) => known(r) === known(path))) return false;
    this.commit({ ...this.current, allowedRoots: [...this.current.allowedRoots, path] });
    return true;
  }

  removeRoot(path: string): boolean {
    const next = this.current.allowedRoots.filter((r) => r !== path);
    if (next.length === this.current.allowedRoots.length) return false;
    this.commit({ ...this.current, allowedRoots: next });
    return true;
  }

  private commit(next: DesktopSettings): DesktopSettings {
    const valid = DesktopSettingsSchema.parse(next);
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(valid, null, 2)}\n`);
    renameSync(tmp, this.file);
    this.current = valid;
    return this.get();
  }

  private read(): DesktopSettings {
    try {
      const parsed = DesktopSettingsSchema.safeParse(JSON.parse(readFileSync(this.file, 'utf8')));
      if (parsed.success) return parsed.data;
    } catch {
      /* missing or corrupt: fall through to the safe defaults */
    }
    return { ...DEFAULT_SETTINGS, allowedRoots: [] };
  }
}
