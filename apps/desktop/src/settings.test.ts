import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, SettingsStore } from './settings.js';

const file = (): string => join(mkdtempSync(join(tmpdir(), 'set-')), 'settings.json');

describe('SettingsStore', () => {
  it('starts with everything that runs code switched off', () => {
    const s = new SettingsStore(file()).get();
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(s.autoLaunchAgent).toBe(false);
    expect(s.launchAtLogin).toBe(false);
    expect(s.allowedRoots).toEqual([]);
  });

  it('persists changes across a restart', () => {
    const f = file();
    const a = new SettingsStore(f);
    a.update({ autoLaunchAgent: true });
    a.addRoot('/work/one');
    const b = new SettingsStore(f);
    expect(b.get()).toEqual({
      autoLaunchAgent: true,
      launchAtLogin: false,
      allowedRoots: ['/work/one'],
    });
  });

  it('adds a folder once and removes only what is listed', () => {
    const s = new SettingsStore(file());
    expect(s.addRoot('/a')).toBe(true);
    expect(s.addRoot('/a')).toBe(false);
    expect(s.addRoot('/b')).toBe(true);
    expect(s.removeRoot('/nope')).toBe(false);
    expect(s.removeRoot('/a')).toBe(true);
    expect(s.get().allowedRoots).toEqual(['/b']);
  });

  it('returns copies, so callers cannot mutate the stored list', () => {
    const s = new SettingsStore(file());
    s.addRoot('/a');
    s.get().allowedRoots.push('/evil');
    expect(s.get().allowedRoots).toEqual(['/a']);
  });

  it('falls back to the safe defaults for a corrupt or tampered file', () => {
    const f = file();
    writeFileSync(f, '{oops');
    expect(new SettingsStore(f).get()).toEqual(DEFAULT_SETTINGS);
    writeFileSync(
      f,
      JSON.stringify({ autoLaunchAgent: 'yes', launchAtLogin: true, allowedRoots: [] }),
    );
    expect(new SettingsStore(f).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('rejects a value that breaks the contract and leaves the stored file untouched', () => {
    const f = file();
    const s = new SettingsStore(f);
    s.addRoot('/a');
    const before = readFileSync(f, 'utf8');
    expect(() => s.addRoot('')).toThrow();
    expect(readFileSync(f, 'utf8')).toBe(before);
    expect(s.get().allowedRoots).toEqual(['/a']);
  });

  it('writes atomically, leaving no temp files', () => {
    const f = file();
    new SettingsStore(f).update({ launchAtLogin: true });
    expect(readdirSync(dirname(f)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });
});
