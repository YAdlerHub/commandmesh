import type { Locator, Page } from '@playwright/test';

export const pause = (page: Page, ms: number): Promise<void> => page.waitForTimeout(ms);

/** Moves the real mouse to the centre of a locator in small steps, like a hand would. */
export async function glideTo(page: Page, target: Locator, steps = 22): Promise<void> {
  const box = await target.boundingBox();
  if (!box) throw new Error('glideTo: target is not visible');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
}

/**
 * A real click: glide, brief hover, mouse-down, mouse-up. Uses the raw mouse (no actionability
 * checks), so clicking an `aria-disabled` control behaves exactly as it would for a person.
 */
export async function humanClick(page: Page, target: Locator): Promise<void> {
  await ensureInView(page, target);
  await glideTo(page, target);
  await pause(page, 220);
  await page.mouse.down();
  await pause(page, 70);
  await page.mouse.up();
  await pause(page, 450);
}

export async function humanType(
  page: Page,
  target: Locator,
  text: string,
  delayMs = 55,
): Promise<void> {
  await humanClick(page, target);
  await page.keyboard.type(text, { delay: delayMs });
}

export async function humanKey(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key);
  await pause(page, 550);
}

/**
 * Scrolls with the mouse wheel (over the content, like a person would) until the target sits in
 * the comfortable middle of the viewport. Gives up quietly if it is already visible.
 */
export async function humanScrollTo(page: Page, target: Locator): Promise<void> {
  const viewport = page.viewportSize() ?? { width: 1280, height: 800 };
  await page.mouse.move(viewport.width * 0.62, viewport.height * 0.55, { steps: 8 });
  for (let i = 0; i < 60; i += 1) {
    const box = await target.boundingBox();
    if (!box) throw new Error('humanScrollTo: target is not rendered');
    const mid = box.y + Math.min(box.height, 240) / 2;
    if (mid > viewport.height * 0.18 && mid < viewport.height * 0.7) break;
    await page.mouse.wheel(0, mid >= viewport.height * 0.7 ? 140 : -140);
    await pause(page, 35);
  }
  await pause(page, 350);
}

/** A person scrolls before clicking something below the fold; so does this. */
async function ensureInView(page: Page, target: Locator): Promise<void> {
  const viewport = page.viewportSize() ?? { width: 1280, height: 800 };
  const box = await target.boundingBox();
  if (!box) throw new Error('humanClick: target is not rendered');
  const margin = 48;
  if (box.y < margin || box.y + box.height > viewport.height - margin) {
    await humanScrollTo(page, target);
  }
}
