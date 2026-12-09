/**
 * Regenerates the PNG icons from their SVG sources with the Chromium that Playwright ships:
 *   node --import tsx apps/desktop/scripts/icons.ts
 * The SVGs in `build/` are the source of truth; the PNGs are committed because electron-builder and
 * the tray need them at build time.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const build = join(dirname(fileURLToPath(import.meta.url)), '..', 'build');

const jobs: { svg: string; png: string; size: number }[] = [
  { svg: 'icon.svg', png: 'icon.png', size: 512 },
  { svg: 'tray.svg', png: 'tray.png', size: 32 },
  { svg: 'tray.svg', png: 'tray@2x.png', size: 64 },
];

const browser = await chromium.launch();
try {
  for (const { svg, png, size } of jobs) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const markup = readFileSync(join(build, svg), 'utf8');
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${markup}`,
    );
    const image = await page.screenshot({ omitBackground: true, type: 'png' });
    writeFileSync(join(build, png), image);
    await page.close();
  }
} finally {
  await browser.close();
}
