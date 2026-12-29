// R4-SECURITY (OWN-D152, OWN-D154): P14-AC-07 and S14-6, SEC-642 (the folder is p14-*: `ac:check` files a criterion under its phase). The application as it is built for production (the files of
// `vite build`, served by the API) is walked route by route with every request intercepted: each one goes to the application's
// own origin, the browser reports no Content-Security-Policy violation, and every page and file carries the policy of SEC-340.
// The routes are those of the router itself: a route file the walk does not open fails the test, so a new route joins the walk
// the day it is added. Print is no route (R4-PRINT is cancelled, OWN-D152). Synthetic data only.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Request } from '@playwright/test';
import { test, expect, signedIn, visit } from '../support/screens.ts';
import type { Site } from '../support/site.ts';
import { ROUTES, idsOf, pathOf } from '../p14-hardening/routes.ts';

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";
const WEB_ROUTES = new URL('../../apps/web/src/routes/', import.meta.url).pathname;

/** Every `path: '/...'` of a route file of the web application: the router's own list. */
function routerPaths(): string[] {
  const out = new Set<string>();
  for (const folder of readdirSync(WEB_ROUTES, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    for (const file of readdirSync(join(WEB_ROUTES, folder.name))) {
      if (!/^route\.tsx?$/.test(file)) continue;
      for (const match of readFileSync(join(WEB_ROUTES, folder.name, file), 'utf8').matchAll(/\bpath:\s*'(\/[^']*)'/g)) out.add(match[1] as string);
    }
  }
  return [...out].sort();
}

/** `/projects/:key` as a matcher over the paths the walk opened. */
const matcherOf = (pattern: string): RegExp => new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/?]+')}(?:\\?.*)?$`);

interface Watch {
  origin: string;
  requests: number;
  foreign: string[];
  violations: string[];
  /** Documents, scripts and stylesheets that came without the exact policy. */
  unprotected: string[];
}

/** Intercepts every request of the page and reads the policy of every document, script and stylesheet it gets. */
async function watch(page: Page, site: Site): Promise<Watch> {
  const seen: Watch = { origin: new URL(site.api.baseUrl).origin, requests: 0, foreign: [], violations: [], unprotected: [] };
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    seen.requests += 1;
    if (!['data:', 'blob:', 'about:'].includes(url.protocol) && url.origin !== seen.origin) {
      seen.foreign.push(`${route.request().method()} ${route.request().url()}`);
      await route.abort();
      return;
    }
    await route.continue();
  });
  page.on('console', (message) => { if (/CSPVIOLATION|Content Security Policy|Refused to/i.test(message.text())) seen.violations.push(message.text()); });
  page.on('requestfinished', (request: Request) => {
    void (async () => {
      if (!['document', 'script', 'stylesheet'].includes(request.resourceType())) return;
      const response = await request.response();
      if (response && response.headers()['content-security-policy'] !== CSP) seen.unprotected.push(`${request.resourceType()} ${new URL(request.url()).pathname}`);
    })();
  });
  return seen;
}

test.describe('no third party, no policy violation', () => {
  test.setTimeout(240_000); // every route with its overlay: a walk, not one screen

  test('P14-AC-07 [e2e] on the production build every route of the router, with one overlay of its own open, loads with only same-origin requests and zero Content-Security-Policy violations, every document, script and stylesheet carries the exact policy of SEC-340, and no route file of the router is left out of the walk', async ({ page, site }) => {
    const seen = await watch(page, site);
    await visit(page, site, '/goals', 'goals-ready');
    const ids = await idsOf(page, site);
    const walked: string[] = [];
    for (const route of ROUTES) {
      const path = pathOf(route, ids);
      await visit(page, site, path, route.ready);
      await route.overlay(page);
      walked.push(path);
    }
    // the router's own list: every route file's path is one the walk opened (a redirect such as /settings is opened too)
    const declared = routerPaths();
    expect(declared.length).toBeGreaterThanOrEqual(14);
    for (const path of declared.filter((entry) => !entry.includes(':') && !walked.some((opened) => matcherOf(entry).test(opened)))) {
      await page.goto(`${site.api.baseUrl}${path}`);
      await expect(page.getByTestId('shell-user-menu')).toBeVisible();
      await expect(page.locator('[data-testid$="-ready"], [data-testid^="state-"], [data-testid="team-table"]').first()).toBeAttached();
      walked.push(path);
    }
    expect(declared.filter((entry) => !walked.some((opened) => matcherOf(entry).test(opened)))).toEqual([]);
    // the policy the pages were served under is the specification's, word for word
    const policy = (await page.request.get(`${site.api.baseUrl}/roadmap`, { headers: { accept: 'text/html' } })).headers()['content-security-policy'];
    expect(policy).toBe(CSP);
    for (const banned of ['unsafe-inline', 'unsafe-eval', 'http:', 'https:', '*']) expect(policy?.includes(banned), banned).toBe(false);
    expect(seen.requests).toBeGreaterThan(walked.length * 3); // the interception saw the pages' own requests
    expect({ foreign: seen.foreign, violations: seen.violations, unprotected: seen.unprotected }).toEqual({ foreign: [], violations: [], unprotected: [] });
  });

  test('S14-6 [e2e] no third party: with request interception on every route, the app is walked from the sign-in view through every route, a record that does not exist, a route the router does not have and the sign-out, and every URL is same-origin and nothing is CSP-blocked', async ({ page, site }) => {
    const seen = await watch(page, site);
    // signed out: the sign-in view, on a deep link
    await signedIn(page, site, '/projects/alpha-upgrade'); // opens the link, meets the sign-in view, signs in
    await expect(page.getByTestId('project-ready')).toBeAttached();
    const ids = await idsOf(page, site);
    for (const route of ROUTES) await visit(page, site, pathOf(route, ids), route.ready);
    for (const path of ['/no-such-route', '/projects/no-such-project', '/people/per_00000000000000000000000000', '/settings/tokens', '/settings/users']) {
      await page.goto(`${site.api.baseUrl}${path}`);
      await expect(page.locator('[data-testid^="state-"]').first()).toBeVisible();
    }
    // signing out and the view that follows
    await visit(page, site, '/goals', 'goals-ready');
    await page.getByTestId('shell-user-menu').click();
    await page.getByTestId('shell-button-signout').click();
    await expect(page.getByTestId('auth-gate')).toBeVisible();
    expect(seen.requests).toBeGreaterThan(ROUTES.length * 3);
    expect({ foreign: seen.foreign, violations: seen.violations, unprotected: seen.unprotected }).toEqual({ foreign: [], violations: [], unprotected: [] });
  });
});
