// R3-DRAG: what the specs of the bar drag share: the bar, the strip, and a drag by whole days with the real mouse. Synthetic data only.
import type { Page } from '@playwright/test';
import { expect } from '../support/entry.ts';

/** Pixels per day at Week zoom (UI-230). */
export const DAY = 16;
export const bar = (page: Page, key: string) => page.getByTestId(`roadmap-bar-${key}`);
export const strip = (page: Page) => page.getByTestId('roadmap-move');
export const title = (page: Page) => page.getByTestId('roadmap-move-title');
export const effect = (page: Page) => page.getByTestId('roadmap-move-effect');
export const label = (page: Page) => page.getByTestId('roadmap-move-label');
export const save = (page: Page) => page.getByTestId('roadmap-move-save');
export const cancel = (page: Page) => page.getByTestId('roadmap-move-cancel');

/** Presses the first day of the bar and moves `days` days; the button is still down. */
export async function pull(page: Page, key: string, days: number): Promise<void> {
  const box = await bar(page, key).boundingBox();
  if (!box) throw new Error(`no bar ${key}`);
  const at = { x: box.x + 6, y: box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + days * DAY, at.y + 3, { steps: Math.max(4, Math.abs(days) * 2) });
}
export async function drag(page: Page, key: string, days: number): Promise<void> {
  await pull(page, key, days);
  await page.mouse.up();
}
/** The bar as the page draws it: its place, its look and what it says; without the link to its hover card, which comes and goes with the pointer. */
export const drawn = (page: Page, key: string) => bar(page, key).evaluate((el) => (el as unknown as { outerHTML: string }).outerHTML.replace(/ aria-describedby="[^"]*"/, ''));

export async function undo(page: Page): Promise<void> {
  await page.getByTestId('toast-button-undo').last().click();
  await expect(page.getByTestId('toast-undone').last()).toBeVisible();
}
