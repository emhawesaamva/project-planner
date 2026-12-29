// R1-SHELL e2e fixture: one API process per worker on a worker database that holds the plan fixture (so `settings.get`
// and `meta.today` answer), a random web password held in memory only (GR-04), and a guard on every page
// that fails the test on a `securitypolicyviolation`, a console CSP refusal, an uncaught page error or a request to
// another origin (UI-916, SEC-642, P01-AC-35). The pages are served from the production build (`pnpm build` first).
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { test as base, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { startApi, testDbName, MONGO_URI, TEST_NOW } from './api-process.ts';
import type { RunningApi } from './api-process.ts';
import { runMigrations } from '../../apps/api/src/db/migrations.ts';
import { loadFixture } from '../../fixtures/synthetic/loader.ts';

export const FIXED_TIME = TEST_NOW;

export interface Site {
  api: RunningApi;
  password: string;
  /** Deletes every session row through the harness's own database handle, never an HTTP endpoint (UI-906). */
  expireSessions(): Promise<void>;
}

/** Origins of other API processes of the same worker that a spec may visit besides its `site` (e2e/support/screens.ts: an empty plan next to the plan fixture); never an outside origin. */
export const alsoOwnOrigins = new Set<string>();

const CSP_LISTENER = `window.addEventListener('securitypolicyviolation', (event) => { console.error('CSPVIOLATION ' + event.violatedDirective + ' ' + event.blockedURI); });`;

export const test = base.extend<{ guard: void }, { site: Site }>({
  site: [
    // eslint-disable-next-line no-empty-pattern -- Playwright worker fixtures take a destructured first parameter
    async ({}, use, workerInfo) => {
      const password = randomBytes(18).toString('base64url');
      const api = await startApi(testDbName(`s${workerInfo.workerIndex}`), { appPassword: password });
      const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
      try {
        await runMigrations(client.db(api.dbName), { log: () => undefined });
        await loadFixture(client.db(api.dbName), { target: 'plan', uri: MONGO_URI, dbName: api.dbName, nodeEnv: 'test' });
      } finally {
        await client.close();
      }
      await use({
        api,
        password,
        async expireSessions() {
          const handle = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
          try {
            await handle.db(api.dbName).collection('sessions').deleteMany({});
          } finally {
            await handle.close();
          }
        },
      });
      await api.stop();
    },
    { scope: 'worker' },
  ],
  guard: [
    async ({ page, site, browserName }, use) => {
      const problems: string[] = [];
      // P14-AC-03: Safari on macOS moves Tab through text fields and lists only, unless the reader has turned on "Press Tab to highlight each item";
      // Option+Tab always goes to every control. The keyboard walks of the specs are the same walk on every browser, so on WebKit Tab is sent as Option+Tab.
      if (browserName === 'webkit') {
        const press = page.keyboard.press.bind(page.keyboard);
        page.keyboard.press = (key, options) => press(key === 'Tab' ? 'Alt+Tab' : key === 'Shift+Tab' ? 'Alt+Shift+Tab' : key, options);
      }
      await page.addInitScript({ content: CSP_LISTENER });
      page.on('console', (message) => {
        const text = message.text();
        if (text.includes('CSPVIOLATION') || /Content Security Policy|Refused to/i.test(text)) problems.push(`csp: ${text}`);
      });
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (['data:', 'blob:', 'about:'].includes(url.protocol)) return;
        if (url.origin !== new URL(site.api.baseUrl).origin && !alsoOwnOrigins.has(url.origin)) problems.push(`foreign request: ${request.url()}`);
      });
      await use();
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Types the web password into the sign-in view or dialog and submits it with the mouse-free path (Enter). */
export async function signInWith(page: Page, password: string): Promise<void> {
  await page.getByTestId('auth-input-password').fill(password);
  await page.getByTestId('auth-input-password').press('Enter');
}

/** Opens `path` signed out, signs in, and waits for the shell. The URL stays what was asked for (UI-900). */
export async function signedIn(page: Page, site: Site, path = '/goals'): Promise<void> {
  await page.goto(`${site.api.baseUrl}${path}`);
  await expect(page.getByTestId('auth-gate')).toBeVisible();
  await signInWith(page, site.password);
  await expect(page.getByTestId('shell-user-menu')).toBeVisible();
}

/** UI-001, CV-08: no serious or critical axe violation on what is on screen now. */
export async function expectNoSeriousViolations(page: Page, scope = 'the page'): Promise<void> {
  const scan = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']);
  // P14-AC-03 (OWN-D150): on Playwright's Firefox the scan ends the page itself ("Page crashed") on some screens (the What if result, the finish-by
  // answers, the search results after a quick add), with all rules and with any part of them left out; no assertion can follow that. The accessibility
  // criterion (P14-AC-02) is the scan on Chromium, which runs on every state, and WebKit scans too. On Firefox the smoke set proves that the screens work,
  // and makes no scan. Not skipped silently: it is said in the testing notes of the README and in Part 7 OWN-D150.
  if (page.context().browser()?.browserType().name() === 'firefox') return;
  const result = await scan.analyze();
  const serious = result.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
  expect(serious.map((violation) => `${violation.id}: ${violation.help} (${violation.nodes.map((node) => node.target.join(' ')).join('; ')})`), `axe on ${scope}`).toEqual([]);
}
