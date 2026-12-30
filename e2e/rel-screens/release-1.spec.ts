// R1-SCREENS (R1.28): REL-AC-16 (restricted projects are stored, not enforced) and REL-AC-17 (no data entry in Release 1, Z1; since Release 2: none for a role that may not write). The search-results clause of
// REL-AC-16 was carried to R3-NAV (REL-044) and is here since that slice (OWN-D147). The per-user `users.preferences` sync is Friendly: display preferences stay in the browser (UI-914 Read).
import { MongoClient } from 'mongodb';
import type { Page } from '@playwright/test';
import { test, expect, r1Routes, read, visit, FIXED_TIME } from '../support/screens.ts';
import { MONGO_URI } from '../support/api-process.ts';
import { asRole } from '../support/entry.ts';

const text = async (page: Page): Promise<string> => (await page.locator('body').innerText()).replace(/\s+/g, ' ');

test.describe('Release 1 as a whole', () => {
  test('REL-AC-16 [e2e] restricted-delta appears in /projects, the Roadmap, Load and MCP list_projects for the one identity, its visibility stays "restricted" in the stored document, and no screen shows a "Restricted project" or "Other work" label', async ({ page, site, request, bearer }) => {
    // stored: the API and the database document both say restricted
    const project = await read<{ visibility: string; key: string }>(request, site, bearer, '/projects/restricted-delta');
    expect(project.visibility).toBe('restricted');
    const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
    try {
      const stored = await client.db(site.api.dbName).collection('projects').findOne({ key: 'restricted-delta' });
      expect(stored?.visibility).toBe('restricted');
    } finally {
      await client.close();
    }

    // not enforced: every screen shows it, by name, to the owner
    await visit(page, site, '/projects', 'projects-ready');
    await expect(page.getByTestId('projects-card-restricted-delta')).toBeVisible();
    await visit(page, site, '/projects?view=table', 'projects-ready');
    await expect(page.getByTestId('projects-row-restricted-delta')).toBeVisible();
    await visit(page, site, '/roadmap', 'roadmap-ready');
    await expect(page.getByTestId('roadmap-bar-restricted-delta')).toBeVisible();
    await visit(page, site, '/workload', 'load-ready');
    const row = await read<{ rows: { personId: string; name: string }[]; contributions: { projectKey?: string; rowKey: string; ym: string }[] }>(request, site, bearer, '/plan/load');
    const delta = row.contributions.find((contribution) => contribution.projectKey === 'restricted-delta');
    expect(delta, 'Load lists restricted-delta among its contributions').toBeDefined();
    await page.getByTestId(`load-cell-${delta?.rowKey}-${delta?.ym}`).click();
    await expect(page.getByTestId('load-popover-item-restricted-delta')).toContainText('Delta');
    await visit(page, site, '/projects/restricted-delta', 'project-ready');
    await expect(page.getByTestId('project-header-title')).toHaveText('Delta');
    // R3-NAV (the carried clause): the search finds it, by a word of its summary and by its name, and what is in it
    await visit(page, site, '/search?q=kestrel', 'search-ready');
    await expect(page.getByTestId('search-group-project').getByRole('link')).toHaveText('Delta');
    await visit(page, site, '/search?q=delta', 'search-ready');
    await expect(page.getByTestId('search-group-project').getByRole('link', { name: 'Delta' })).toHaveAttribute('href', '/projects/restricted-delta');
    const inDelta = (await read<{ id: string; name: string }[]>(request, site, bearer, '/projects/restricted-delta/milestones'))[0];
    expect(inDelta, 'Delta has a milestone').toBeDefined();
    await visit(page, site, `/search?q=${encodeURIComponent(inDelta?.name ?? '')}`, 'search-ready');
    await expect(page.getByTestId(`search-project-${inDelta?.id}`)).toHaveText('in Delta');

    // MCP list_projects returns it (the one identity is entitled, REL-122)
    const response = await request.post(`${site.api.baseUrl}/mcp`, {
      headers: { authorization: `Bearer ${bearer}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects', arguments: {} } },
    });
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { result: { isError?: boolean; structuredContent: { data: { key: string; visibility: string }[] } } };
    expect(body.result.isError ?? false).toBe(false);
    expect(body.result.structuredContent.data.find((p) => p.key === 'restricted-delta')?.visibility).toBe('restricted');

    // no screen labels it: the walk reads the text of every route
    for (const route of [...r1Routes(), { path: '/search?q=delta', ready: 'search-ready' }, { path: '/search?q=sigma', ready: 'search-ready' }]) {
      await visit(page, site, route.path, route.ready);
      const body = await text(page);
      expect(body, route.path).not.toMatch(/Restricted project|Other work/i);
    }
  });

  test('REL-AC-17 [e2e] for somebody who may not write: a walk over every screen (Home, Team and Settings too) and three project pages, with interception, sees no request other than GET except auth.login and auth.logout, and no screen has an input, editable cell, drag handle, create, delete or lifecycle control beyond the sign-in password, filters, sorting, zoom and display preferences', async ({ page, site }) => {
    const methods: string[] = [];
    await page.route((url) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/mcp'), async (route) => {
      const sent = route.request();
      methods.push(`${sent.method()} ${new URL(sent.url()).pathname}`);
      await route.continue();
    });
    // R2-PAGE (OWN-D57, OWN-D65): the project page is editable for the owner and a planner, and the Waits form (OWN-D26) was already theirs. The screens
    // with no write control are what a role that may not write sees, so the walk is made as a viewer (the role is changed in the answer of `auth.session`;
    // that request is answered here and is not in `methods`). The owner's entry controls are tested
    // in e2e/p02-*, p03-*, p04-*, p07-*, p08-*, r2-* and own-d26-wait-form. OWN-D134: the screens built since Release 1 are walked too, and the lists below hold only
    // what the walk meets inside <main>.
    await asRole(page, 'viewer');
    const allowedInput = /^(filter-input-q|projects-input-closed|projects-select-(groupby|preset|period)|projects-column-[a-zA-Z]+|project-finishby-date)$/; // project-finishby-date (R3-ASSIST): a question to the server, nothing is stored
    const allowedButton = /^(filter-button-\w+|deps-filter-button-\w+|roadmap-button-[\w-]+|roadmap-label-[\w-]+|quarters-button-[\w-]+|load-button-[\w-]+|load-chart-button-table|load-cell-[\w-]+|deps-(kpi|toggle|section-toggle)-[\w-]+|projects-(view|button|card-toggle|expand|collapse|columns)-[\w-]+|projects-columns-reset|project-size-open|project-finishby-(open|ask|date-calendar))$/; // a viewer has no Waits form control (OWN-D26) and no entry control (R2-PAGE)
    const writeVerb = /^(\+|new\b|add\b|create\b|delete\b|archive\b|restore\b|reopen\b|complete\b|defer\b|cancel\b|pause\b|resume\b|activate\b|save\b|apply\b|undo\b|redo\b|edit\b|rename\b|move\b|accept\b|reject\b|publish\b|compact\b|set\b|mark\b)/i;

    const audit = async (path: string): Promise<string[]> => {
      const problems: string[] = [];
      const controls = await page.locator('#main').locator('input, textarea, select, button, [contenteditable], [draggable="true"], [role=textbox], [role=slider], [role=switch], [role=spinbutton], [aria-grabbed]').evaluateAll((nodes) => nodes.map((node) => ({
        tag: node.tagName.toLowerCase(), type: node.getAttribute('type') ?? '', id: node.getAttribute('data-testid') ?? '', role: node.getAttribute('role') ?? '', editable: node.hasAttribute('contenteditable'),
        draggable: node.getAttribute('draggable') === 'true', name: ((node.getAttribute('aria-label') ?? node.textContent) ?? '').replace(/\s+/g, ' ').trim(), inHeader: node.closest('thead') !== null, inCell: node.closest('td') !== null, inDrawerClose: node.closest('[data-testid^="drawer-"]') !== null,
      })));
      for (const control of controls) {
        const label = `${path}: ${control.tag}${control.type ? `[${control.type}]` : ''}#${control.id || '?'} "${control.name.slice(0, 30)}"`;
        if (control.editable || control.draggable || ['textbox', 'slider', 'switch', 'spinbutton'].includes(control.role)) problems.push(`${label} is an editing or drag control`);
        else if (['input', 'select', 'textarea'].includes(control.tag)) { if (control.tag === 'textarea' || !(control.id === 'filter-input-q' ? control.type === 'search' : allowedInput.test(control.id))) problems.push(`${label} is not an allowed input`); }
        else if (control.id !== '' ? !allowedButton.test(control.id) : !(control.inHeader || (control.inDrawerClose && control.name === 'Close'))) problems.push(`${label} is not an allowed button`); // sorting: header buttons; everything else has a test id of an allowed kind
        if (control.id !== '' && /drag|handle|grip/i.test(control.id)) problems.push(`${label} looks like a drag handle`);
        if (control.tag === 'button' && writeVerb.test(control.name) && !control.inHeader && !control.id.startsWith('load-cell-')) problems.push(`${label} reads like a write action`); // a Load cell is named for its person
        if (control.inCell && control.tag !== 'button') problems.push(`${label} sits in a table cell`);
      }
      return problems;
    };

    const later = [{ path: '/', ready: 'projects-ready' }, { path: '/team', ready: 'team-table' }, { path: '/search?q=vendor', ready: 'search-ready' } /* R3-NAV: the results are links only; the box is in the header */, ...['general', 'goals', 'projects', 'groups', 'events', 'trash'].map((section) => ({ path: `/settings/${section}`, ready: 'settings-ready' }))];
    const routes = [...r1Routes(), ...later];
    const problems: string[] = [];
    for (const route of routes) {
      await visit(page, site, route.path, route.ready);
      problems.push(...(await audit(route.path)));
    }

    // the allowed interactions send reads only: a filter, a sort, the zoom, a display preference, the drawer
    await visit(page, site, '/roadmap', 'roadmap-ready');
    await page.getByTestId('filter-button-goal').click(); // OWN-D18: the Roadmap has no text box; a goal filter is the read-only filter interaction
    await page.locator('[data-testid^="filter-option-goal-"]').first().click();
    await page.keyboard.press('Escape');
    await page.getByTestId('roadmap-button-zoom-quarter').click();
    await page.getByTestId('roadmap-label-alpha-upgrade').click();
    await visit(page, site, '/projects?view=table', 'projects-ready');
    await page.getByRole('button', { name: 'Title' }).first().click();
    await page.getByTestId('projects-button-columns').click();
    problems.push(...(await audit('/projects (column chooser open)')));
    await page.getByTestId('projects-column-key').click();
    await page.getByTestId('projects-select-groupby').selectOption('goal');
    await visit(page, site, '/projects/alpha-upgrade?drawer=size', 'project-ready');
    await expect(page.getByTestId('drawer-size')).toBeVisible();
    problems.push(...(await audit('/projects/alpha-upgrade (drawer open)')));
    await visit(page, site, '/projects/alpha-upgrade?drawer=finishby', 'project-ready');
    await page.getByTestId('project-finishby-date').fill('2/19/27');
    await page.getByTestId('project-finishby-ask').click();
    await expect(page.getByTestId('project-finishby-start')).toContainText('Start Tue 1/26/27'); // the answers, and no Apply for who may not write
    problems.push(...(await audit('/projects/alpha-upgrade (finish-by drawer open)')));
    await page.keyboard.press('Control+z'); // a viewer has no undo key (R3-UNDO)
    await page.keyboard.press('Meta+z');

    // sign out: the second request that is allowed to be a write
    await page.getByTestId('shell-user-menu').click();
    await page.getByTestId('shell-button-signout').click();
    await expect(page.getByTestId('auth-gate')).toBeVisible();
    expect(problems).toEqual([]);
    const writes = methods.filter((entry) => !entry.startsWith('GET '));
    expect(writes.sort()).toEqual(['POST /api/v1/auth/login', 'POST /api/v1/auth/logout']);
    expect(methods.filter((entry) => entry.startsWith('GET ')).length).toBeGreaterThan(routes.length);
    expect(methods.some((entry) => (entry.includes('/changes') && entry !== 'GET /api/v1/changes/feed') || // OWN-D17: the auto-refresh's feed check is a GET and allowed
       entry.startsWith('POST /mcp') || entry.startsWith('PATCH') || entry.startsWith('PUT') || entry.startsWith('DELETE'))).toBe(false);
    void FIXED_TIME;
  });
});
