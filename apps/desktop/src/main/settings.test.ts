import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSettingsStore, DEFAULT_SETTINGS, normalizeSettings } from './settings.js';

describe('normalizeSettings', () => {
  it('fills defaults for missing or invalid fields', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ closeToTray: 'yes', port: 80, quickShortcut: '' })).toEqual(
      DEFAULT_SETTINGS,
    );
    expect(normalizeSettings({ port: 70000 }).port).toBe(4317);
    expect(normalizeSettings({ port: 4400.5 }).port).toBe(4317);
  });

  it('keeps valid values', () => {
    expect(
      normalizeSettings({
        closeToTray: false,
        port: 5000,
        quickShortcut: 'Alt+Space',
        trayHintShown: true,
      }),
    ).toEqual({ closeToTray: false, port: 5000, quickShortcut: 'Alt+Space', trayHintShown: true });
  });
});

describe('createSettingsStore', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'aether-settings-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('starts with defaults and persists updates', () => {
    const file = join(dir, 'settings.json');
    const store = createSettingsStore(file);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(existsSync(file)).toBe(false);
    store.update({ closeToTray: false });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ closeToTray: false });
    expect(createSettingsStore(file).get().closeToTray).toBe(false);
  });

  it('rejects invalid patches instead of persisting them', () => {
    const store = createSettingsStore(join(dir, 'settings.json'));
    expect(store.update({ port: 22 }).port).toBe(4317);
  });

  it('backs up a corrupt file and warns', () => {
    const file = join(dir, 'settings.json');
    writeFileSync(file, '{not json');
    const warnings: string[] = [];
    const store = createSettingsStore(file, (m) => warnings.push(m));
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(warnings).toHaveLength(1);
    expect(readdirSync(dir).some((f) => f.startsWith('settings.json.corrupt-'))).toBe(true);
  });
});
