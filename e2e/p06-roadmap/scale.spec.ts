// P06-AC-14 (P6a): on the scale fixture (QA-204, 120 projects) only the rows within the viewport plus ten are in the DOM, and
// `roadmap-ready` appears within 2 s of navigation, cold (UI-233, UI-925, QA-130). The fixture is written into a worker database
// the same way `pnpm seed:scale` does; nothing here is real data (GR-03).
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { test as base, expect } from '@playwright/test';
import { startApi, testDbName, MONGO_URI } from '../support/api-process.ts';
import type { RunningApi } from '../support/api-process.ts';
import { signInWith, FIXED_TIME } from '../support/site.ts';
import { runMigrations } from '../../apps/api/src/db/migrations.ts';
import { loadScale } from '../../fixtures/synthetic/scale/generate.ts';

const test = base.extend<object, { scale: { api: RunningApi; password: string } }>({
  scale: [
    // eslint-disable-next-line no-empty-pattern -- Playwright worker fixtures take a destructured first parameter
    async ({}, use, workerInfo) => {
      const password = randomBytes(18).toString('base64url');
      const api = await startApi(testDbName(`r${workerInfo.workerIndex}`), { appPassword: password });
      const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
      try {
        await runMigrations(client.db(api.dbName), { log: () => undefined });
        await loadScale(client.db(api.dbName), { projects: 120 });
      } finally {
        await client.close();
      }
      await use({ api, password });
      await api.stop();
    },
    { scope: 'worker' },
  ],
});

test.describe('Roadmap at scale', () => {
  test('P06-AC-14 [e2e] on the scale fixture only the rows within the viewport plus 10 are in the DOM, scrolling keeps the row indices, and roadmap-ready appears within 2 s cold', async ({ page, scale }) => {
    await page.clock.setFixedTime(FIXED_TIME);
    await page.goto(`${scale.api.baseUrl}/roadmap`);
    await signInWith(page, scale.password);
    await expect(page.getByTestId('shell-user-menu')).toBeVisible();
    await page.goto(`${scale.api.baseUrl}/goals`); // a cold start of the Roadmap: nothing of it is cached yet
    await expect(page.getByTestId('shell-user-menu')).toBeVisible();
    const started = Date.now();
    await page.getByTestId('nav-link-roadmap').click();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached({ timeout: 2_000 });
    expect(Date.now() - started).toBeLessThan(2_000);

    const grid = page.getByRole('grid', { name: 'Roadmap' });
    const rowCount = Number(await grid.getAttribute('aria-rowcount'));
    expect(rowCount).toBeGreaterThanOrEqual(121); // 120 projects, the header and the group headings
    const rendered = await page.locator('[data-testid^="roadmap-bar-"]').count();
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThanOrEqual(50); // the viewport shows about a dozen rows; plus ten before and ten after
    expect(rendered).toBeLessThan(120);
    expect(await page.getByTestId('roadmap-bar-scale-project-120').count()).toBe(0);

    // scroll to the bottom: the last project is rendered and keeps its place in the grid (aria-rowindex)
    const chart = page.getByTestId('roadmap-chart');
    await chart.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(page.getByTestId('roadmap-bar-scale-project-120')).toBeAttached();
    expect(await page.getByTestId('roadmap-row-scale-project-120').getAttribute('aria-rowindex')).toBe(String(rowCount));
    expect(await page.getByTestId('roadmap-bar-scale-project-001').count()).toBe(0);
    expect(await page.locator('[data-testid^="roadmap-bar-"]').count()).toBeLessThanOrEqual(50);
    // the header is still on the top edge after scrolling down (sticky)
    const header = await page.getByTestId('roadmap-header').boundingBox();
    const box = await chart.boundingBox();
    expect(header && box && Math.abs(header.y - box.y)).toBeLessThanOrEqual(2);
  });
});
