// R1-SCREENS (R1.28): the P6 criteria that need more than one lane's screen: P06-AC-29 (axe on every route), P06-AC-34 (scale and long text; the toast clause
// is in e2e/r3-undo), P06-AC-35 (degenerate data; the create actions are in e2e/r2-projects (OWN-D112); Home is carried to R3-COMFORT) and P06-AC-36 (dated items
// and expanded block texts). P06-AC-31 is [manual] (a checklist line in PROGRESS.md). Fixed clock 2026-12-04 (UI-921). Worker databases of their own
// (e2e/support/screens.ts).
import { test, expect, expectNoSeriousViolations, read, write, visit, apiRequests } from '../support/screens.ts';

const text = async (page: import('@playwright/test').Page, id: string): Promise<string> => (await page.getByTestId(id).innerText()).replace(/\s+/g, ' ').trim();

test.describe('P6 across the screens', () => {
  test('P06-AC-29 [e2e] every Release 1 route (Goals, Roadmap, Quarters, Load, Dependencies, Projects and a project page) passes the axe scan with no serious or critical violation', async ({ page, site }) => {
    const routes: [string, string][] = [
      ['/goals', 'goals-ready'], ['/roadmap', 'roadmap-ready'], ['/quarters', 'quarters-ready'], ['/workload', 'load-ready'], ['/dependencies', 'deps-ready'],
      ['/projects', 'projects-ready'], ['/projects?view=table', 'projects-ready'], ['/projects/alpha-upgrade', 'project-ready'], ['/projects/alpha-upgrade?drawer=size', 'project-ready'],
    ];
    for (const [path, ready] of routes) {
      await visit(page, site, path, ready);
      await expectNoSeriousViolations(page, path);
    }
  });

  test('P06-AC-36 [e2e] Alpha\'s project page lists its dated items below Milestones and Plan tasks in date order with the Deadline 3/31/27, the calendar window and the milestone targets; its expanded Roadmap block reads the UI-928 lines; Kappa\'s reads "no start date", "not sized" and a "No schedule" line naming start, scope and people', async ({ page, site, request, bearer }) => {
    await visit(page, site, '/projects/alpha-upgrade', 'project-ready');
    const sections = await page.locator('[data-testid^="project-section-"], [data-testid="project-dated-items"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')));
    expect(sections.indexOf('project-dated-items')).toBeGreaterThan(sections.indexOf('project-section-tasks'));
    expect(sections.indexOf('project-section-tasks')).toBeGreaterThan(sections.indexOf('project-section-milestones'));
    const rows = await page.locator('[data-testid="project-dated-items-table"] tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td, th')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()).join(' | ')));
    const plan = await read<{ datedItems: { date: string | null }[] }>(request, site, bearer, '/plan/projects/alpha-upgrade');
    expect(rows).toHaveLength(plan.datedItems.length); // every item the API returns
    // a day reads M/D/YY (OWN-D28) and is compared by its real date; a month-level item reads `Feb 2027` (OWN-D30)
    const dates = rows.map((row) => {
      const day = /^[^|]+\| (\d{1,2})\/(\d{1,2})\/(\d{2})/.exec(row);
      if (day) return `20${day[3]}-${(day[1] as string).padStart(2, '0')}-${(day[2] as string).padStart(2, '0')}`;
      const month = /^[^|]+\| (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4})\b/.exec(row); // a month-level item reads `Feb 2027` (OWN-D30)
      return month ? `${month[2]}-${String(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(month[1] as string) + 1).padStart(2, '0')}` : '9999';
    });
    expect(dates.length).toBeGreaterThan(3);
    expect([...dates].sort()).toEqual(dates); // date order
    expect(rows).toContainEqual(expect.stringMatching(/^Deadline \| 3\/31\/27 \| .*Vendor support ends/));
    expect(rows).toContainEqual(expect.stringMatching(/^Calendar window \| 2\/22\/27 → 2\/26\/27 \| Vendor audit window/));
    expect(rows.filter((row) => row.startsWith('Milestone target')).map((row) => row.split(' | ')[1])).toEqual(['2/17/27', '2/24/27']);
    for (const row of rows) { expect(row).not.toMatch(/Source: |Open$/); expect(row).not.toContain('Alpha Upgrade ·'); } // OWN-D33: no "Source:" prefix, no Open column, no project name
    await expectNoSeriousViolations(page, 'the dated items of Alpha');

    // the expanded Roadmap block of Alpha (UI-928)
    await visit(page, site, '/roadmap?open=alpha-upgrade,kappa-vendor-review', 'roadmap-ready');
    await expect(page.getByTestId('roadmap-info-alpha-upgrade').locator('li')).toHaveText(['Start Mon 2/1/27', 'End date Thu 2/25/27 (calculated)', 'Scope 10 days, 10 remaining (S)', 'People 56%', 'Avery 50%', 'Blake 20%', 'Devon no allocation', '⚑ 3/31/27 hard deadline: Vendor support ends']);
    const kappa = await page.getByTestId('roadmap-info-kappa-vendor-review').locator('li').allInnerTexts();
    expect(kappa).toContain('no start date');
    expect(kappa).toContain('Scope not sized'); // "not sized" when the size is null (UI-928)
    expect(kappa).toContain('No schedule: missing start, scope, people'); // names start, scope and people
  });

  test('P06-AC-35 [e2e] on an empty plan Goals, Roadmap, Quarters, Projects, Load and Dependencies show state-empty-<area> while Today and the header render; Kappa (no start date) is a hatched bar from 2026-12-04 stretched to 2027-06-01 labelled "No schedule" naming start, scope and people with no drag handle, its End date cell says it needs a start date, and the Scope and End date drawer lists the three missing items; an unranked or closed project\'s page says it is not in the plan while its Scope / People / End date panel still renders (Theta actual, Iota deferred)', async ({ page, site, emptySite }) => {
    const empty: [string, string][] = [['/goals', 'goals'], ['/roadmap', 'roadmap'], ['/quarters', 'quarters'], ['/projects', 'projects'], ['/workload', 'load'], ['/dependencies', 'deps']];
    for (const [path, area] of empty) {
      await visit(page, emptySite, path, `state-empty-${area}`);
      await expect(page.getByTestId(`state-empty-${area}`), path).toBeVisible();
      await expect(page.getByTestId('shell-title')).not.toHaveText('');
      await expect(page.getByTestId('shell-today')).toHaveText(/^\w{3} \d{1,2}\/\d{1,2}\/\d{2}$/);
    }

    // Kappa on the plan fixture
    await visit(page, site, '/roadmap', 'roadmap-ready');
    const bar = page.getByTestId('roadmap-bar-kappa-vendor-review');
    await expect(bar).toHaveAttribute('data-start', '2026-12-04');
    await expect(bar).toHaveAttribute('data-end', '2027-06-01');
    await expect(bar).toHaveClass(/gantt-hatch/);
    await expect(page.getByTestId('roadmap-note-kappa-vendor-review')).toHaveText('No schedule: missing start, scope, people');
    expect(await page.getByTestId('roadmap-row-kappa-vendor-review').locator('[draggable="true"], [data-testid*="drag"], [data-testid*="handle"]').count()).toBe(0);
    await visit(page, site, '/projects?view=table', 'projects-ready');
    expect(await text(page, 'projects-cell-kappa-vendor-review-start')).toBe('—');
    expect(await text(page, 'projects-cell-kappa-vendor-review-end')).toContain('needs a start date');
    await visit(page, site, '/projects/kappa-vendor-review?drawer=size', 'project-ready');
    await expect(page.getByTestId('project-size-missing')).toHaveText('Missing: start, scope and people');

    // not in the plan: the panel still renders from plan.sizing
    await visit(page, site, '/projects/theta-legacy-retire', 'project-ready');
    await expect(page.getByTestId('project-header-rank')).toHaveCount(0); // OWN-D24: no rank is shown
    expect(await text(page, 'project-triangle-enddate')).toBe('Fri 10/30/26 (actual; started Mon 6/1/26) actual');
    await visit(page, site, '/projects/iota-chat-pilot', 'project-ready');
    await expect(page.getByTestId('project-header-rank')).toHaveCount(0); // OWN-D24: no rank is shown
    expect(await text(page, 'project-triangle-enddate')).toBe('—');
    await expect(page.getByTestId('project-section-triangle')).toContainText('Closed as deferred on Mon 11/2/26; no End date is calculated');
    void [write, apiRequests];
  });

  test('P06-AC-34 [e2e] on the 120-project scale fixture roadmap-ready appears within 3 s of navigation and the Projects table renders its rows (virtualised only above 200 rows, UI-925); a 200-character title keeps the bounding-box widths of the Projects table, a chip, a card and the Roadmap label unchanged and shows its full text on hover', async ({ page, scaleSite, request, bearer }) => {
    const site = scaleSite;
    await visit(page, site, '/goals', 'goals-ready'); // signed in; a cold start of the Roadmap follows
    const started = Date.now();
    await page.getByTestId('nav-link-roadmap').click();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached({ timeout: 3_000 });
    expect(Date.now() - started).toBeLessThan(3_000);

    // the Projects table at 120 projects: every row is a row of the plan (120 is below the 200-row threshold of UI-925), and it is ready within the same budget
    const tableStarted = Date.now();
    await visit(page, site, '/projects?view=table', 'projects-ready');
    expect(Date.now() - tableStarted).toBeLessThan(3_000);
    expect(await page.locator('[data-testid^="projects-row-"]').count()).toBe(120);

    const widths = async (): Promise<Record<string, number | number[]>> => {
      await visit(page, site, '/projects?view=table', 'projects-ready');
      const table = (await page.getByTestId('projects-table').boundingBox())?.width ?? 0;
      const headers = await page.locator('[data-testid="projects-table"] thead th').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().width)));
      await visit(page, site, '/projects?groupBy=goal', 'projects-ready');
      const card = (await page.getByTestId('projects-card-scale-project-002').first().boundingBox())?.width ?? 0;
      await visit(page, site, '/roadmap', 'roadmap-ready');
      const label = (await page.getByTestId('roadmap-label-scale-project-002').boundingBox())?.width ?? 0;
      return { table, headers, card, label };
    };
    const before = await widths();

    // OWN-D24: the long title joins the group of the member measured above, with the earliest start and rank 1, so its row is the first one of the first group (the Roadmap draws only the rows near the top)
    const memberGroup = (await read<{ groupId: string | null }>(request, site, bearer, '/projects/scale-project-002')).groupId;
    const long = `Longtitle${'x'.repeat(191)}`; // 200 characters, no break opportunity
    expect(long).toHaveLength(200);
    const goal = await write<{ id: string }>(request, site, bearer, 'post', '/goals', { name: long.slice(0, 120), color: '#2a78d6' });
    await write(request, site, bearer, 'post', '/projects', { key: 'long-title', title: long, lifecycle: 'active', rank: 1, goalIds: [goal.id], startDate: '2026-01-05', sizeDays: 5, ...(memberGroup ? { groupId: memberGroup } : {}) });
    const after = await widths();
    expect(after).toEqual(before);

    // the long title itself: contained in its cell, label and chip, with the full text on hover
    await visit(page, site, '/roadmap', 'roadmap-ready');
    const label = page.getByTestId('roadmap-label-long-title');
    expect((await label.boundingBox())?.width).toBe(before.label as number); // both are members of one group, so they are indented alike (OWN-D9)
    expect(await label.getAttribute('title')).toContain(long); // the hover text (a native title) holds the full text
    await visit(page, site, '/projects?view=table', 'projects-ready');
    const cell = page.getByTestId('projects-cell-long-title-title');
    const cellBox = await cell.boundingBox();
    const rowBox = await page.getByTestId('projects-row-long-title').boundingBox();
    expect(cellBox && rowBox && cellBox.width <= rowBox.width).toBe(true);
    await expect(page.locator(`#main td[title="${long}"]`)).toHaveCount(1); // the cell's hover text holds the full title
    await visit(page, site, '/projects?groupBy=goal', 'projects-ready');
    const chip = page.getByTestId('projects-card-long-title').first().locator('.chip', { hasText: 'Longtitle' }).first();
    const chipBox = await chip.boundingBox();
    const cardBox = await page.getByTestId('projects-card-long-title').first().boundingBox();
    expect(chipBox && cardBox && chipBox.width <= cardBox.width).toBe(true);
    expect(await chip.getAttribute('title')).toContain(long.slice(0, 120)); // a goal name holds 120 characters at most
  });
  test('OWN-D6 [e2e] a project whose tasks carry no days says "missing task days" (header, panel, People footer), explains it under the End date row and above the Plan tasks table, and its link lands on Plan tasks; a long task name is readable and keeps its reference chip and its "Unsized" mark inside their cells', async ({ page, site, request, bearer }) => {
    const long = `Synthetic unsized task ${'with a long name '.repeat(5)}end`;
    const made = await write(request, site, bearer, 'post', '/projects', { key: 'unsized-tasks', title: 'Unsized tasks', lifecycle: 'active', rank: null, startDate: '2027-03-01' });
    for (const [name, key] of [[long, 'SYN-10101'], ['Short task', 'SYN-10102'], ['Third task', 'SYN-10103']] as const) {
      await write(request, site, bearer, 'post', `/projects/${made.key}/tasks`, { name, externalRefs: [{ system: 'jira', key, url: `https://jira.invalid/browse/${key}`, note: null }] });
    }
    await visit(page, site, '/projects/unsized-tasks', 'project-ready');
    const panel = page.getByTestId('project-section-triangle');
    await expect(panel).toContainText('task days');
    await expect(panel).not.toContainText('missing scope');
    await expect(page.getByTestId('project-triangle-missing-note')).toHaveText('None of the 3 tasks has days yet. Add days to the tasks, or enter a size for the project');
    await expect(page.getByTestId('project-tasks-summary')).toContainText('None of the 3 tasks has days yet, so the project has no Scope and no End date.');
    expect(await text(page, 'project-triangle-scope')).toBe('—');
    await expect(panel).toContainText('Not sized yet: none of the 3 tasks has days yet');
    // both links of the panel land on Plan tasks, not on the Scope field
    for (const id of ['project-triangle-missing-scope', 'project-triangle-link-scope']) {
      await page.getByTestId(id).focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => page.evaluate('document.activeElement && document.activeElement.id')).toBe('project-section-tasks');
    }
    await expect(page.getByTestId('project-triangle-missing-scope')).toHaveText('task days');
    // OWN-D165: the long name wraps and is whole; its chip and the mark of the missing days stay inside their cells, in view. From 1600 px it is one line with an ellipsis
    const chip = page.getByTestId(/^project-task-.*-ref-SYN-10101$/);
    await expect(chip).toBeVisible();
    const boxes = () => chip.evaluate((node) => {
      const within = (item: typeof node | null | undefined): boolean => {
        const own = item?.getBoundingClientRect();
        const cell = item?.closest('td')?.getBoundingClientRect();
        return own !== undefined && cell !== undefined && own.width > 20 && own.left >= cell.left && own.right <= cell.right + 0.5 && own.top >= cell.top && own.bottom <= cell.bottom + 0.5;
      };
      const name = node.closest('td')?.querySelector('.name-cell-text');
      return { chip: within(node), mark: within(node.closest('tr')?.querySelector('[data-testid$="-days"] .chip')), name: within(name), cut: name !== null && name !== undefined && name.scrollWidth > name.clientWidth };
    });
    for (const width of [900, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await boxes(), `${width}`).toEqual({ chip: true, mark: true, name: true, cut: false });
    }
    await page.setViewportSize({ width: 1700, height: 900 });
    expect(await boxes(), '1700').toEqual({ chip: true, mark: true, name: true, cut: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(await chip.locator('a').getAttribute('href')).toBe('https://jira.example.test/browse/SYN-10101'); // OWN-D130: from the Jira address in the settings, not the address stored with the reference
    await expectNoSeriousViolations(page, '/projects/unsized-tasks');
  });
});
