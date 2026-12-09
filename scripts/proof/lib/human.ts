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
