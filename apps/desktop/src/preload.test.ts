import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DESKTOP_CHANNELS } from '@aetheros/shared';

describe('preload channels', () => {
  it('uses exactly the channel names the main process listens on', () => {
    const source = readFileSync(fileURLToPath(new URL('./preload.cts', import.meta.url)), 'utf8');
    const block = /const CH = \{([\s\S]*?)\} as const;/.exec(source)?.[1] ?? '';
    const found: Record<string, string> = {};
    for (const m of block.matchAll(/(\w+):\s*'([^']+)'/g)) found[m[1] ?? ''] = m[2] ?? '';
    expect(found).toEqual(DESKTOP_CHANNELS);
  });

  it('never exposes ipcRenderer to the page', () => {
    const source = readFileSync(fileURLToPath(new URL('./preload.cts', import.meta.url)), 'utf8');
    expect(source).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer/);
    expect((source.match(/exposeInMainWorld/g) ?? []).length).toBe(1);
  });
});
