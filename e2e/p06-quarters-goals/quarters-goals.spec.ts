// P6b (R1.21): the read-only Quarters (`/quarters`) and Goals (`/goals`) screens on the synthetic `plan` fixture with the fixed clock
// (today 2026-12-04). Entry clauses (editing a goal outcome, the goal colour picker and its next-unused default) are carried to
// R2-REFDATA (Part 12 REL-044); Home, the as-of control and the project page panel are other slices. The page must show no
// data-entry control: the only inputs are the shared filter bar and the "Show archived" checkbox. Since OWN-D111 the owner and a planner edit an outcome on
// Goals (e2e/r2-refdata), so P06-AC-17 is read as a viewer here.
import { test, expect, expectNoSeriousViolations, signedIn, FIXED_TIME } from '../support/site.ts';
import { asRole } from '../support/entry.ts';
import type { Page, Route } from '@playwright/test';

type Site = Parameters<typeof signedIn>[1];

// The BR-FISCAL-2 worksheet for the fixture (docs/golden/plan-anchors.md dates): a project is under way in a quarter when the
// months of its schedule.start..schedule.finish intersect the quarter's months; the order is the plan order (BR-ORDER).
const WORKSHEET: Record<string, { range: string; projects: Record<string, string> }> = {
// OWN-D24: the projects of a quarter are in start-date order (none last), then key; the rank is not used
  'Q1 FY2027': { range: 'Oct–Dec 2026', projects: { 'eta-reporting': 'Starts', 'beta-migration': 'Starts', 'restricted-delta': 'Starts', 'gamma-hand-over': 'Starts', 'epsilon-data-cleanse': 'Starts' } },
  'Q2 FY2027': { range: 'Jan–Mar 2027', projects: { 'eta-reporting': 'Runs through', 'beta-migration': 'Ends', 'restricted-delta': 'Ends', 'gamma-hand-over': 'Ends', 'epsilon-data-cleanse': 'Runs through', 'restricted-sigma': 'No schedule', 'alpha-upgrade': 'Starts and ends' } },
  'Q3 FY2027': { range: 'Apr–Jun 2027', projects: { 'eta-reporting': 'Runs through', 'epsilon-data-cleanse': 'Ends', 'zeta-portal-refresh': 'No schedule' } },
  'Q4 FY2027': { range: 'Jul–Sep 2027', projects: { 'eta-reporting': 'Ends' } },
  'Q1 FY2028': { range: 'Oct–Dec 2027', projects: {} },
};

interface ApiGoal { goalId: string; name: string; outcome: string | null; color: string | null; sortOrder: number; archived: boolean; projectCount: number; sizeDays: number; atRisk: number; nextMilestone: { name: string; date: string } | null; projects: { key: string; title: string; statusLabel: string; rank: number }[] }
interface ApiGoals { goals: ApiGoal[]; noGoal: { projectCount: number; projects: ApiGoal['projects'] } }

const slug = (label: string): string => label.replace(/\s+/g, '-');

async function open(page: Page, site: Site, path: string, ready: string): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
  await signedIn(page, site, path);
  await expect(page.getByTestId(ready)).toBeAttached();
}

/** Answers `plan.goals` with the real response after `change` has altered it (a state the fixture does not have). */
async function alterGoals(page: Page, change: (body: { data: ApiGoals }) => void): Promise<void> {
  await page.route('**/api/v1/plan/goals*', async (route: Route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: ApiGoals };
    change(body);
    await route.fulfill({ response, json: body });
  });
}

const noControls = async (scope: ReturnType<Page['getByTestId']>): Promise<void> => {
  await expect(scope.locator('button, input, textarea, select, [contenteditable="true"]')).toHaveCount(0); // Release 1 is read-only
};

test.describe('Quarters', () => {
  test('P06-AC-16 [e2e] quarters-card-Q1-FY2027 has the heading "Q1 FY2027 · Oct–Dec 2026" and lists exactly the BR-FISCAL-2 result for the fixture (Beta, Gamma, Epsilon and Eta among them) with a status chip equal to the status of the read model', async ({ page, site }) => {
    await open(page, site, '/quarters', 'quarters-ready');
    const apiBody = (await (await page.request.get(`${site.api.baseUrl}/api/v1/plan/quarters`)).json()) as { data: { quarters: { quarter: { label: string }; projects: { key: string; status: string }[] }[] } };

    // the five cards in order, each with the worksheet's projects in plan order and the worksheet's status text
    const labels = await page.locator('[data-testid^="quarters-card-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')?.replace('quarters-card-', '')));
    expect(labels).toEqual(Object.keys(WORKSHEET).map(slug));
    for (const [label, expected] of Object.entries(WORKSHEET)) {
      const card = page.getByTestId(`quarters-card-${slug(label)}`);
      await expect(card.getByRole('heading', { level: 2 })).toHaveText(`${label} · ${expected.range}`);
      const keys = await card.locator('[data-testid^="quarters-project-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')?.replace('quarters-project-', '')));
      expect(keys, label).toEqual(Object.keys(expected.projects));
      for (const [key, status] of Object.entries(expected.projects)) await expect(card.getByTestId(`quarters-chip-status-${key}`), `${label} ${key}`).toHaveText(status);
      const count = Object.keys(expected.projects).length;
      await expect(page.getByTestId(`quarters-count-${slug(label)}`)).toHaveText(`${count} ${count === 1 ? 'project' : 'projects'} in progress`);
      // the chip text is the read model's `status`, verbatim
      const fromApi = apiBody.data.quarters.find((quarter) => quarter.quarter.label === label);
      expect(fromApi?.projects.map((project) => [project.key, project.status])).toEqual(Object.entries(expected.projects));
    }
    const q1 = page.getByTestId('quarters-card-Q1-FY2027');
    for (const key of ['beta-migration', 'gamma-hand-over', 'epsilon-data-cleanse', 'eta-reporting']) await expect(q1.getByTestId(`quarters-project-${key}`)).toBeVisible();
    await expect(q1.getByTestId('quarters-project-alpha-upgrade')).toHaveCount(0); // Alpha starts in February

    // a project's entry: goal dot, title, status and dates only (OWN-D53: no team and scope line, no list of the quarter's dated items)
    const alpha = page.getByTestId('quarters-card-Q2-FY2027').getByTestId('quarters-project-alpha-upgrade');
    await expect(alpha).toContainText('2/1/27 to 2/25/27');
    await expect(alpha).not.toContainText('10 days · 56%');
    await expect(alpha).not.toContainText('Avery');
    await expect(alpha).not.toContainText('in this quarter');
    await expect(alpha.locator('details')).toHaveCount(0);
    await expect(alpha.locator('li')).toHaveCount(0);
    // the legend sits above the cards and no abbreviated fiscal year appears (BR-FISCAL-1)
    await expect(page.getByTestId('quarters-legend-goals')).toContainText('Security first');
    expect(await page.getByTestId('quarters-grid').innerText()).not.toMatch(/FY\d\d(?!\d)/);
    // read-only: a project is a link; there is no button, input or editor inside a card
    await noControls(page.getByTestId('quarters-grid'));
    await expect(alpha.getByRole('link', { name: 'Alpha Upgrade' })).toHaveAttribute('href', '/projects/alpha-upgrade');
  });

  test('the range follows the keyboard: the quarter buttons and the 4 / 6 / 8 quarters selector set from and to and the page reads again', async ({ page, site }) => {
    await open(page, site, '/quarters', 'quarters-ready');
    await expect(page.locator('[data-testid^="quarters-card-"]')).toHaveCount(5);
    await page.getByTestId('quarters-button-span-4').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/from=2026-10&to=2027-09/);
    await expect(page.locator('[data-testid^="quarters-card-"]')).toHaveCount(4);
    await expect(page.getByTestId('quarters-button-span-4')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('quarters-button-later').focus();
    await page.keyboard.press('Space');
    await expect(page).toHaveURL(/from=2027-01&to=2027-12/);
    await expect(page.getByTestId('quarters-card-Q2-FY2027')).toBeVisible();
    await expect(page.getByTestId('quarters-card-Q1-FY2027')).toHaveCount(0);
    await page.getByTestId('quarters-button-earlier').click();
    await expect(page.getByTestId('quarters-card-Q1-FY2027')).toBeVisible();
    await page.getByTestId('quarters-button-span-8').click();
    await expect(page.locator('[data-testid^="quarters-card-"]')).toHaveCount(8);
    await page.getByTestId('quarters-button-span-window').click();
    await expect(page).not.toHaveURL(/from=/);
    await expect(page.locator('[data-testid^="quarters-card-"]')).toHaveCount(5);
    // an invalid range falls back to the default window with a notice
    await page.goto(`${site.api.baseUrl}/quarters?from=2027-13&to=2027-14`);
    await expect(page.getByTestId('quarters-banner-range')).toContainText("That range isn't valid");
    await expect(page.locator('[data-testid^="quarters-card-"]')).toHaveCount(5);
  });

  test('the filters apply to the cards and a filter that hides everything shows the filtered-empty state with Clear filters', async ({ page, site }) => {
    await open(page, site, '/quarters', 'quarters-ready');
    await page.goto(`${site.api.baseUrl}/quarters?q=alpha`);
    await expect(page.getByTestId('quarters-ready')).toBeAttached();
    await expect(page.getByTestId('quarters-card-Q2-FY2027').getByTestId('quarters-project-alpha-upgrade')).toBeVisible();
    expect(await page.locator('[data-testid^="quarters-project-"]').count()).toBeLessThan(16); // the unfiltered cards hold 16 rows (P4, OWN-D75: Kappa has no start date and is in none)
    await expect(page.getByTestId('quarters-card-Q1-FY2027').getByTestId('quarters-project-gamma-hand-over')).toHaveCount(0);
    await page.goto(`${site.api.baseUrl}/quarters?q=zzzz-nothing`);
    await expect(page.getByTestId('state-filtered-empty-quarters')).toBeVisible();
    await expectNoSeriousViolations(page, 'the filtered-empty Quarters page');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.locator('[data-testid^="quarters-card-"]')).toHaveCount(5);
  });

  test('loading, empty and error states: skeleton while loading, "No projects in the plan", and a problem with Retry that reads again', async ({ page, site }) => {
    await page.clock.setFixedTime(FIXED_TIME);
    let mode: 'slow' | 'empty' | 'fail' | 'real' = 'slow';
    await page.route('**/api/v1/plan/quarters*', async (route) => {
      if (mode === 'slow') {
        await new Promise((resolve) => setTimeout(resolve, 700));
        await route.continue();
      } else if (mode === 'empty') {
        const response = await route.fetch();
        const body = (await response.json()) as { data: { quarters: { projectCount: number; projects: unknown[] }[]; noStart: unknown[] } };
        body.data.noStart = [];
        for (const quarter of body.data.quarters) { quarter.projectCount = 0; quarter.projects = []; }
        await route.fulfill({ response, json: body });
      } else if (mode === 'fail') {
        await route.fulfill({ status: 500, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'Something went wrong', status: 500, detail: 'The quarters could not be read.', code: 'internal_error' }) });
      } else await route.continue();
    });
    await page.goto(`${site.api.baseUrl}/quarters`);
    await signedIn(page, site, '/quarters');
    const loading = page.getByTestId('state-loading-quarters');
    await expect(loading).toBeVisible();
    await expect(loading).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByTestId('quarters-ready')).toBeAttached();

    mode = 'empty';
    await page.goto(`${site.api.baseUrl}/quarters`);
    await expect(page.getByTestId('state-empty-quarters')).toContainText('No projects in the plan');
    await expectNoSeriousViolations(page, 'the empty Quarters page');

    mode = 'fail';
    await page.goto(`${site.api.baseUrl}/quarters`);
    const error = page.getByTestId('state-error-quarters');
    await expect(error).toBeVisible();
    await expect(error).toContainText('Something went wrong');
    await expectNoSeriousViolations(page, 'the Quarters error state');
    mode = 'real';
    await error.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('quarters-ready')).toBeAttached();
    await expect(page.getByTestId('state-error-quarters')).toHaveCount(0);
  });

  test('the Quarters page passes the axe scan and every control is reachable with Tab', async ({ page, site }) => {
    await open(page, site, '/quarters', 'quarters-ready');
    await expectNoSeriousViolations(page, 'Quarters');
    await page.getByTestId('quarters-toolbar').getByTestId('quarters-button-earlier').focus();
    const reached: (string | null)[] = [];
    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press('Tab');
      reached.push(await page.evaluate<string | null>("document.activeElement && document.activeElement.getAttribute('data-testid')"));
    }
    expect(reached).toContain('quarters-button-span-8');
    await page.getByTestId('quarters-button-span-6').click();
    await expect(page.locator('[data-testid^="quarters-card-"]')).toHaveCount(6);
    await expectNoSeriousViolations(page, 'Quarters, six quarters');
  });
});

test.describe('Goals', () => {
  test('P06-AC-17 [e2e] there is one goals-card-<id> per goal in sort order with its in-plan projects, plan ranks, status and the Scope, next milestone and at-risk figures of the read model; a reader who may not write has no editing control', async ({ page, site }) => {
    await asRole(page, 'viewer');
    await open(page, site, '/goals', 'goals-ready');
    const apiBody = ((await (await page.request.get(`${site.api.baseUrl}/api/v1/plan/goals`)).json()) as { data: ApiGoals }).data;
    expect(apiBody.goals).toHaveLength(4);
    const ids = await page.locator('[data-testid^="goals-card-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')?.replace('goals-card-', '')));
    expect(ids).toEqual([...apiBody.goals].sort((a, b) => a.sortOrder - b.sortOrder).map((goal) => goal.goalId));
    for (const goal of apiBody.goals) {
      const card = page.getByTestId(`goals-card-${goal.goalId}`);
      await expect(card.getByRole('heading', { level: 2 })).toContainText(goal.name);
      const keys = await card.locator('[data-testid^="goals-project-"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')?.replace('goals-project-', '')));
      expect(keys, goal.name).toEqual(goal.projects.map((project) => project.key));
      for (const project of goal.projects) {
        const row = card.getByTestId(`goals-project-${project.key}`);
        await expect(row).not.toContainText(`#${project.rank}`); // OWN-D24: no rank on screen
        await expect(row).toContainText(project.statusLabel);
        await expect(row.getByRole('link', { name: project.title })).toHaveAttribute('href', `/projects/${project.key}`);
      }
      await expect(card.locator('.g-kpis')).toContainText(String(goal.projectCount));
      await expect(card.locator('.g-kpis')).toContainText(goal.nextMilestone?.name ?? 'None');
      await expect(card.locator('.g-kpis')).toContainText(`At risk${goal.atRisk}`);
    }
    // Member experience: Gamma (30 days) and Zeta (22 days) are 52 days of Scope with one at risk; Platform health: Alpha 10 days and Kappa
    const member = apiBody.goals.find((goal) => goal.name === 'Member experience');
    await expect(page.getByTestId(`goals-card-${member?.goalId}`).locator('.g-kpis')).toContainText('52 days');
    await expect(page.getByTestId(`goals-card-${member?.goalId}`).locator('.g-kpis')).toContainText('Training complete');
    expect(apiBody.noGoal.projectCount).toBe(0);
    await expect(page.getByTestId('goals-card-nogoal')).toHaveCount(0);
    // read-only: no button, input or editor in a card (the outcome edit is the owner's and a planner's, OWN-D111)
    await noControls(page.getByTestId('goals-grid'));
    await expect(page.getByRole('textbox', { name: /outcome/i })).toHaveCount(0);
  });

  test('an empty goal reads "No project serves this goal.", the outcome renders as Markdown, an archived goal is hidden until Show archived is checked and the No goal card lists the projects without a goal', async ({ page, site }) => {
    await alterGoals(page, (body) => {
      const [first, second] = body.data.goals;
      if (!first || !second) throw new Error('fixture goals missing');
      first.outcome = 'Ship the **upgrade** safely.\n\n- no data loss';
      second.projects = [];
      second.projectCount = 0;
      second.sizeDays = 0;
      second.nextMilestone = null;
      second.atRisk = 0;
      body.data.goals.push({ ...first, goalId: 'gol_01M8QEDC00ARCHIVED000000', name: 'Retired goal', sortOrder: 9, archived: true, outcome: null, projects: [], projectCount: 0, sizeDays: 0, atRisk: 0, nextMilestone: null });
      body.data.noGoal = { projectCount: 1, projects: [{ ...(first.projects[0] as ApiGoal['projects'][number]), key: 'orphan-project', title: 'Orphan Project', rank: 99 }] };
    });
    await open(page, site, '/goals', 'goals-ready');
    const firstId = await page.locator('[data-testid^="goals-card-"]').first().getAttribute('data-testid');
    await expect(page.getByTestId(`goals-outcome-${firstId?.replace('goals-card-', '')}`).locator('strong')).toHaveText('upgrade');
    await expect(page.locator('[data-testid^="goals-empty-"]').first()).toHaveText('No project serves this goal.');
    await expect(page.getByText('Retired goal')).toHaveCount(0);
    await page.getByTestId('goals-input-archived').focus();
    await page.keyboard.press('Space');
    await expect(page).toHaveURL(/archived=1/);
    await expect(page.getByTestId('goals-card-gol_01M8QEDC00ARCHIVED000000')).toContainText('Archived');
    await expect(page.getByTestId('goals-card-nogoal').getByTestId('goals-project-orphan-project')).toContainText('Orphan Project');
    await expectNoSeriousViolations(page, 'Goals with an empty, an archived and a No goal card');
  });

  test('loading, empty and error states of Goals, and the filtered-empty state with Clear filters', async ({ page, site }) => {
    await page.clock.setFixedTime(FIXED_TIME);
    let mode: 'slow' | 'empty' | 'fail' | 'real' = 'slow';
    await page.route('**/api/v1/plan/goals*', async (route) => {
      if (mode === 'slow') {
        await new Promise((resolve) => setTimeout(resolve, 700));
        await route.continue();
      } else if (mode === 'empty') {
        const response = await route.fetch();
        const body = (await response.json()) as { data: ApiGoals };
        body.data = { goals: [], noGoal: { projectCount: 0, projects: [] } };
        await route.fulfill({ response, json: body });
      } else if (mode === 'fail') {
        await route.fulfill({ status: 500, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'Something went wrong', status: 500, detail: 'The goals could not be read.', code: 'internal_error' }) });
      } else await route.continue();
    });
    await signedIn(page, site, '/goals');
    const loading = page.getByTestId('state-loading-goals');
    await expect(loading).toBeVisible();
    await expect(loading).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByTestId('goals-ready')).toBeAttached();

    mode = 'empty';
    await page.goto(`${site.api.baseUrl}/goals`);
    await expect(page.getByTestId('state-empty-goals')).toContainText('No goals yet');
    await expectNoSeriousViolations(page, 'the empty Goals page');

    await page.goto(`${site.api.baseUrl}/goals?q=zzzz-nothing`);
    await expect(page.getByTestId('state-filtered-empty-goals')).toBeVisible();
    await expectNoSeriousViolations(page, 'the filtered-empty Goals page');
    mode = 'real';
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.getByTestId('goals-ready')).toBeAttached();

    mode = 'fail';
    await page.goto(`${site.api.baseUrl}/goals`);
    const error = page.getByTestId('state-error-goals');
    await expect(error).toBeVisible();
    await expectNoSeriousViolations(page, 'the Goals error state');
    mode = 'real';
    await error.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('goals-ready')).toBeAttached();
    await expect(page.getByTestId('state-error-goals')).toHaveCount(0);
  });

  test('the Goals page passes the axe scan, and the person filter narrows the projects in the cards', async ({ page, site }) => {
    await open(page, site, '/goals', 'goals-ready');
    await expectNoSeriousViolations(page, 'Goals');
    const people = (await (await page.request.get(`${site.api.baseUrl}/api/v1/people`)).json()) as { data: { id: string; name: string }[] };
    const avery = people.data.find((person) => person.name.startsWith('Avery'));
    expect(avery).toBeTruthy();
    await page.goto(`${site.api.baseUrl}/goals?person=${avery?.id}`);
    await expect(page.getByTestId('goals-ready')).toBeAttached();
    const keys = await page.locator('[data-testid^="goals-project-"]').evaluateAll((nodes) => [...new Set(nodes.map((node) => node.getAttribute('data-testid')?.replace('goals-project-', '')))]);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys).toContain('alpha-upgrade');
    expect(keys).not.toContain('zeta-portal-refresh');
  });
});
