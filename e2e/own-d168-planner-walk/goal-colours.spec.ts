// OWN-D168 (1): the colour chosen for a goal is its colour on every screen, not the colour of its place in the list. The plan is built through the API on a
// database of its own; synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, visit, write } from '../support/entry.ts';

const test = entryTest('gc');
test.describe.configure({ mode: 'serial' });

const KEY = 'gc-second';
const rgb = (hex: string): string => `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
// the second goal has the third palette colour, the first a colour of its own
const [FIRST, SECOND] = ['#7a1fa2', '#1baf7a'];
const goalIds: string[] = [];

const swatch = (page: Page, legend: string, name: string) => page.getByTestId(legend).getByRole('listitem').filter({ hasText: name }).locator('.swatch');

test.beforeAll(async ({ request, entrySite, bearer }) => {
  for (const [name, color] of [['Goal One', FIRST], ['Goal Two', SECOND]] as const) goalIds.push(((await write(request, entrySite, bearer, 'post', '/goals', { name, color })) as { id: string }).id);
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'gc-first', title: 'First Work', startDate: '2026-11-02', lifecycle: 'active', goalIds: [goalIds[0]] });
  await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Second Work', startDate: '2026-11-02', lifecycle: 'active', goalIds: [goalIds[1]] });
});

for (const width of [1440, 900, 390]) {
  test(`OWN-D168 [e2e] at ${width} px Goals, Home, Projects, Roadmap, Quarters and the project page draw a goal in the colour chosen for it, with its name`, async ({ page, entrySite }) => {
    await page.setViewportSize({ width, height: 900 });
    const wide = () => page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
    await visit(page, entrySite, '/goals', 'goals-ready');
    await expect(page.getByTestId(`goals-card-${goalIds[1]}`)).toHaveCSS('border-left-color', rgb(SECOND));
    for (const [path, ready] of [['/', 'projects-ready'], ['/projects', 'projects-ready']] as const) {
      await visit(page, entrySite, path, ready);
      await expect(page.getByTestId(`projects-card-${KEY}`)).toHaveCSS('border-left-color', rgb(SECOND));
      await expect(page.getByTestId('projects-card-gc-first')).toHaveCSS('border-left-color', rgb(FIRST));
      await expect(swatch(page, 'projects-legend', 'Goal Two')).toHaveCSS('background-color', rgb(SECOND));
      expect(await wide()).toBe(0);
      await expectNoSeriousViolations(page, `${path} at ${width} px`);
    }
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    await expect(page.getByTestId(`roadmap-bar-${KEY}`)).toHaveCSS('background-color', rgb(SECOND));
    await expect(page.getByTestId('roadmap-bar-gc-first')).toHaveCSS('background-color', rgb(FIRST));
    await expect(page.getByTestId('roadmap-bar-gc-first')).toHaveCSS('color', 'rgb(255, 255, 255)'); // the glyphs on a dark custom colour
    expect(await wide()).toBe(0);
    await expectNoSeriousViolations(page, `the Roadmap at ${width} px`);
    await visit(page, entrySite, '/quarters', 'quarters-ready');
    const dot = page.getByTestId(`quarters-project-${KEY}`).first().getByTestId('quarters-dot-goal');
    await expect(dot).toHaveCSS('background-color', rgb(SECOND));
    await expect(dot).toHaveText('Goal: Goal Two'); // never the colour alone
    expect(await wide()).toBe(0);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(page.getByTestId('project-header').locator('.chip', { hasText: 'Goal Two' }).locator('.chip-dot')).toHaveCSS('background-color', rgb(SECOND));
  });
}

const seriesColour = (page: Page) => page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--pp-s2').trim().toLowerCase()");

test('owner 2026-12-30 [e2e] the colours are there on every page that is opened first, also one that draws no goal', async ({ page, entrySite }) => {
  for (const [path, ready] of [['/settings/goals', 'settings-ready'], ['/history', 'shell-title']] as const) {
    await visit(page, entrySite, path, ready);
    await expect.poll(() => seriesColour(page), path).toBe(SECOND);
  }
});

test('OWN-D168 [e2e] a colour changed in Settings is the colour of the next screen, without a reload', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/', 'projects-ready');
  await expect(page.getByTestId(`projects-card-${KEY}`)).toHaveCSS('border-left-color', rgb(SECOND));
  await page.getByTestId('nav-link-settings').click();
  await page.getByTestId('settings-link-goals').click();
  await page.getByTestId(`settings-goal-${goalIds[1]}-colour`).click();
  await page.getByTestId('dialog-settings-goal').getByRole('radio', { name: 'Custom' }).check();
  await page.getByTestId('settings-goalform-color-value').fill('#334455');
  await page.getByTestId('settings-goalform-save').click();
  await expect(page.getByTestId(`settings-goal-${goalIds[1]}-colour`)).toContainText('#334455');
  // owner 2026-12-30: at once, on this page, which reads the goals for its own table only
  await expect.poll(() => seriesColour(page)).toBe('#334455');
  await page.getByTestId('nav-link-home').click();
  await expect(page.getByTestId(`projects-card-${KEY}`)).toHaveCSS('border-left-color', rgb('#334455'));
  await page.getByTestId('nav-link-roadmap').click();
  await expect(page.getByTestId(`roadmap-bar-${KEY}`)).toHaveCSS('background-color', rgb('#334455'));
});
