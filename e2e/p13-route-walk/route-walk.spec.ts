// R1-SCREENS (R1.28): P13-AC-26, the route walk, in Release 1: every route of canon §C9 that exists (UI-100: the six screens, a project
// page, and the not-found states of the routes Release 1 does not have) is opened with request interception: only same-origin requests, no CSP violation, no
// page error. The routes of later slices join the walk when they are built (REL-044: "routes added by later slices are added to the walk"); print is Release 4.
import { test, expect, r1Routes, visit } from '../support/screens.ts';

test.describe('route walk', () => {
  test('P13-AC-26 [e2e] a walk over every Release 1 route (the screens, three project pages, the Settings sections and the not-found routes of Settings, Inbox and Reports) sees only same-origin requests, no Content-Security-Policy violation and no page error', async ({ page, site }) => {
    const origin = new URL(site.api.baseUrl).origin;
    const foreign: string[] = [];
    const violations: string[] = [];
    const errors: string[] = [];
    let seen = 0;
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      seen += 1;
      if (!['data:', 'blob:', 'about:'].includes(url.protocol) && url.origin !== origin) foreign.push(`${route.request().method()} ${route.request().url()}`);
      await route.continue();
    });
    page.on('console', (message) => { if (/CSPVIOLATION|Content Security Policy|Refused to/i.test(message.text())) violations.push(message.text()); });
    page.on('pageerror', (error) => errors.push(error.message));

    const routes = r1Routes();
    expect(routes.map((route) => route.path)).toEqual(expect.arrayContaining(['/goals', '/roadmap', '/quarters', '/people', '/dependencies', '/projects', '/projects/alpha-upgrade']));
    for (const route of routes) await visit(page, site, route.path, route.ready);
    for (const section of ['general', 'goals', 'projects', 'groups', 'events', 'trash', 'system']) await visit(page, site, `/settings/${section}`, 'settings-ready'); // OWN-D111, OWN-D119, OWN-D131
    await visit(page, site, '/what-if', 'whatif-ready'); // OWN-D144
    for (const path of ['/search', '/search?q=vendor', '/search?q=vendor&all=milestone']) await visit(page, site, path, 'search-ready'); // R3-NAV (OWN-D147)
    const people = (await (await page.request.get(`${site.api.baseUrl}/api/v1/people`)).json()) as { data: { id: string }[] };
    await visit(page, site, `/people/${people.data[0]?.id}`, 'person-ready'); // OWN-D141
    // the routes that belong to later releases are not-found, not blank, and need nothing from outside either
    for (const path of ['/settings/users', '/settings/tokens', '/inbox', '/reports', '/baselines', '/briefings/finance', '/no-such-route']) {
      await page.goto(`${site.api.baseUrl}${path}`);
      await expect(page.locator('[data-testid^="state-"]').first()).toBeVisible();
    }
    expect(seen).toBeGreaterThan(routes.length * 3); // the interception saw the pages' own requests
    expect({ foreign, violations, errors }).toEqual({ foreign: [], violations: [], errors: [] });
  });
});
