// R3-NAV (OWN-D147, UI-140): the search box of the header and the results page at `/search?q=…`. The read tests use the plan fixture (`site`), which a
// search does not change; the tests that need records of their own (each kind's row, the XSS corpus, more than ten of a kind) build them through the API
// on a database of their own (`entrySite`). Synthetic names only.
import type { Page } from '@playwright/test';
import { CORPUS, armXss, expectInert } from '../support/screens.ts';
import { asRole, entryTest, expect, expectNoSeriousViolations, read, visit, write, writesOf } from '../support/entry.ts';
import { emptyPlan } from './fresh-plan.ts';

const test = entryTest('nvs');

interface Doc { id: string; version: number; key?: string }
const box = (page: Page) => page.getByTestId('search-input');
const group = (page: Page, kind: string) => page.getByTestId(`search-group-${kind}`);
/** The page has the answer to `q`: its marker names the question it answers, and is not there while one is asked. */
const answered = (page: Page, q: string) => expect(page.getByTestId('search-ready')).toHaveAttribute('data-query', q.trim());
const ask = async (page: Page, q: string): Promise<void> => {
  await box(page).fill(q);
  await box(page).press('Enter');
  await answered(page, q);
};
/** Resolves after every 0 ms timer set before now has run (the shell moves focus to the heading from one). */
const afterTimers = (page: Page): Promise<void> => page.evaluate(() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));

test.describe('Search on the plan fixture (R3-NAV)', () => {
  test('P13-AC-05 [e2e] /search?q= groups hits by type with a count each, opened from the search box of the header; the one identity finds the restricted project Delta by KESTREL, by name, with no "Restricted project" label (restricted projects are stored, not enforced); the planner-b leg is the API test of search.query until roles exist', async ({ page, site }) => {
    await visit(page, site, '/goals', 'goals-ready');
    await expect(box(page)).toHaveAccessibleName('Search the plan');
    await expect(box(page)).toHaveValue('');
    // by mouse: click the box, type, Enter. Nothing is asked and no list opens while typing.
    const asked: string[] = [];
    page.on('request', (request) => { const url = new URL(request.url()); if (url.pathname === '/api/v1/search') asked.push(url.search); });
    await box(page).click();
    await page.keyboard.type('vendor');
    await expect(page.locator('[role="listbox"], [role="option"], datalist')).toHaveCount(0);
    expect(asked).toEqual([]);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/search\?q=vendor$/);
    await answered(page, 'vendor');
    expect(asked).toEqual(['?q=vendor']);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Search');
    await expect(page.getByTestId('search-summary')).toHaveText('8 results for "vendor"');
    await expect(page.getByTestId('search-status')).toHaveText('8 results for "vendor"');
    await expect(box(page)).toHaveValue('vendor'); // the page keeps the box filled
    // grouped by kind, in order, each with its count; a kind with nothing has no group
    const groups = await page.locator('[data-testid^="search-group-"]').evaluateAll((nodes) => nodes.map((node) => [node.getAttribute('data-testid'), node.querySelector('h2')?.textContent?.replace(/\s+/g, ' ').trim(), node.querySelectorAll('li').length]));
    expect(groups).toEqual([['search-group-project', 'Projects (1)', 1], ['search-group-milestone', 'Milestones and deadlines (3)', 3], ['search-group-task', 'Tasks (1)', 1], ['search-group-dependency', 'Dependencies (2)', 2], ['search-group-person', 'People (1)', 1]]);
    await expect(group(page, 'project').getByRole('link')).toHaveText('Kappa Vendor Review');
    await expect(group(page, 'project').locator('mark')).toHaveText('Vendor'); // the match is marked in the name
    await expect(group(page, 'milestone').getByRole('listitem')).toHaveText([/^Vendor decision\s*Deadline\s*in Kappa Vendor Review$/, /^Vendor shortlist\s*in Kappa Vendor Review$/, /^Vendor support ends\s*Deadline\s*in Alpha Upgrade$/]);
    await expect(group(page, 'person').getByRole('listitem')).toHaveText(/^Quinn\s*Company: Vendor Example Ltd$/); // a match outside the name is named and shown

    // REL-AC-16 (carried clause): the restricted project is found, by name, by the one identity
    await ask(page, 'KESTREL');
    await expect(page).toHaveURL(/\/search\?q=KESTREL$/);
    await expect(group(page, 'project').getByRole('link')).toHaveText('Delta');
    await expect(group(page, 'project').getByRole('link')).toHaveAttribute('href', '/projects/restricted-delta');
    await expect(group(page, 'project').getByRole('listitem')).toContainText('Summary: Records review with the unique word KESTREL.');
    await expect(group(page, 'project').locator('mark')).toHaveText('KESTREL');
    await expect(page.locator('body')).not.toContainText(/Restricted project|Other work/i);
    // a closed project is found and says so
    await ask(page, 'theta');
    await expect(group(page, 'project').getByRole('listitem')).toHaveText(/^Theta Legacy Retire\s*Closed$/);
    await ask(page, 'retired');
    await expect(group(page, 'milestone').getByRole('listitem')).toHaveText(/^Platform retired\s*in Theta Legacy Retire \(closed\)$/);

    // Back and Forward walk the questions, and the box follows the address
    await page.goBack();
    await expect(page).toHaveURL(/\/search\?q=theta$/);
    await expect(box(page)).toHaveValue('theta');
    await expect(group(page, 'project').getByRole('link')).toHaveText('Theta Legacy Retire');
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(/\/search\?q=vendor$/);
    await expect(box(page)).toHaveValue('vendor');
    await expect(page.getByTestId('search-summary')).toHaveText('8 results for "vendor"');
    await page.goBack();
    await expect(page).toHaveURL(/\/goals$/);
    await expect(box(page)).toHaveValue('');
    await page.goForward();
    await expect(box(page)).toHaveValue('vendor');
    // the same question asked again is not a second step of Back
    await box(page).press('Enter');
    await box(page).press('Enter');
    await page.goBack();
    await expect(page).toHaveURL(/\/goals$/);
    // a link to the results opens them (a shared link)
    await page.goto(`${site.api.baseUrl}/search?q=${encodeURIComponent('go live')}`);
    await answered(page, 'go live');
    await expect(box(page)).toHaveValue('go live');
    await expect(group(page, 'milestone').getByRole('link')).toHaveText('Go-live');
    await expect(group(page, 'milestone').locator('mark')).toHaveText(['Go', 'live']);
  });

  test('OWN-D147-AC-17 [e2e] by keyboard: `/` puts the keyboard in the search box with its text selected, Enter opens the results, Tab reaches the first result and Enter opens the row it names with the keyboard on that row; `/` typed in a field is a character', async ({ page, site }) => {
    await visit(page, site, '/projects', 'projects-ready');
    await page.keyboard.press('/');
    await expect(box(page)).toBeFocused();
    await page.keyboard.type('go/live'); // the slash is text here
    await expect(box(page)).toHaveValue('go/live');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('go-live');
    await page.keyboard.press('Enter');
    await answered(page, 'go-live');
    await expect(page.getByTestId('search-summary')).toHaveText('1 result for "go-live"');
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused(); // a new page: the heading has the keyboard (UI-051), the results follow it
    await page.keyboard.press('Tab');
    const link = group(page, 'milestone').getByRole('link');
    await expect(link).toBeFocused();
    const href = await link.getAttribute('href');
    expect(href).toMatch(/^\/projects\/alpha-upgrade#project-row-milestone-mil_[0-9A-Z]{26}$/);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-ready')).toBeAttached();
    const rowId = (href as string).split('#')[1] as string;
    await expect(page.locator(':focus')).toHaveAttribute('id', rowId);
    await expect(page.locator(`[id="${rowId}"]`)).toContainText('Go-live');
    await afterTimers(page);
    await expect(page.locator(':focus'), 'the heading does not take the keyboard back').toHaveAttribute('id', rowId);
    // `/` from the row goes back to the box, which is empty off the results page; on the results page its text is selected, so typing replaces it
    await page.keyboard.press('/');
    await expect(box(page)).toBeFocused();
    await expect(box(page)).toHaveValue('');
    await page.goBack();
    await expect(box(page)).toHaveValue('go-live');
    await page.getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('/');
    await page.keyboard.type('avery');
    await expect(box(page)).toHaveValue('avery');
    // the `?` map lists it
    await page.getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('?');
    await expect(page.getByTestId('shortcut-row-search-focus')).toHaveText(/Go to the search box\s*\/\s*Slash/);
  });

  test('OWN-D147-AC-18 [e2e] the states: nothing typed, one character, nothing found, a failure with Try again; each says what to do and none is an empty page', async ({ page, site }) => {
    await visit(page, site, '/search', 'search-ready');
    await expect(page.getByTestId('state-empty-search-query')).toContainText('What are you looking for?');
    await expect(page.getByTestId('state-empty-search-query')).toContainText('at least 2 characters');
    await ask(page, 'a');
    await expect(page).toHaveURL(/\/search\?q=a$/);
    await expect(page.getByTestId('state-empty-search-query')).toContainText('Type one more character');
    await ask(page, '   ');
    await expect(page).toHaveURL(/\/search$/);
    await ask(page, 'zzzz-nothing');
    await expect(page.getByTestId('state-empty-search')).toContainText('Nothing matches "zzzz-nothing".');
    await expect(page.getByTestId('state-empty-search')).toContainText('What is in Trash is not searched.');
    await expect(page.getByTestId('search-status')).toHaveText('Nothing matches "zzzz-nothing".');
    await expect(page.locator('[data-testid^="search-group-"]')).toHaveCount(0);
    // the box takes 200 characters and no more
    await box(page).fill('x'.repeat(250));
    expect((await box(page).inputValue()).length).toBe(200);
    // a failure
    let fail = true;
    await page.route('**/api/v1/search?*', async (route) => {
      if (fail) await route.fulfill({ status: 500, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'Internal error', status: 500, code: 'internal', detail: 'Something failed.', instance: '/api/v1/search', requestId: 'req_synthetic' }) });
      else await route.continue();
    });
    await ask(page, 'alpha');
    await expect(page.getByTestId('state-error-search')).toBeVisible();
    fail = false;
    await page.getByTestId('state-error-search').getByRole('button', { name: /retry|try again/i }).click();
    await expect(group(page, 'project').getByRole('link')).toHaveText('Alpha Upgrade');
  });

  test('OWN-D147-AC-31 [e2e] what is typed straight after Enter, before the page has moved to the results, stays in the box and is the next question: the old one is not sent again', async ({ page, site }) => {
    const asked: string[] = [];
    page.on('request', (request) => { const url = new URL(request.url()); if (url.pathname === '/api/v1/search') asked.push(url.searchParams.get('q') ?? ''); });
    for (const start of ['/goals', '/search?q=theta']) { // from another screen, and from the results of an earlier question
      asked.length = 0;
      await visit(page, site, start, start === '/goals' ? 'goals-ready' : 'search-ready');
      if (start !== '/goals') await answered(page, 'theta');
      await box(page).fill('vendor');
      // Enter and the next typing in one turn of the browser: the address has not changed yet when the box holds the new text
      await page.evaluate(`(() => {
        const input = document.getElementById('shell-search');
        input.form.requestSubmit();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'kestrel');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await answered(page, 'vendor');
      await expect(page.getByTestId('search-summary'), start).toHaveText('8 results for "vendor"');
      await expect(box(page), start).toHaveValue('kestrel'); // the address arrived and did not take the box back
      await box(page).press('Enter');
      await answered(page, 'kestrel');
      await expect(group(page, 'project').getByRole('link'), start).toHaveText('Delta');
      expect(asked.filter((q) => q !== 'theta'), start).toEqual(['vendor', 'kestrel']);
      // an address the box did not ask for still takes the box: Back
      await page.goBack();
      await answered(page, 'vendor');
      await expect(box(page), start).toHaveValue('vendor');
    }
  });

  test('OWN-D147-AC-32 [e2e] the results on the page belong to the question in the address: while one is asked the page says so and shows no older results, and an answer that arrives late never replaces the answer to a newer question', async ({ page, site }) => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let late: Promise<unknown> = Promise.resolve();
    await page.route((url) => url.pathname === '/api/v1/search' && url.searchParams.get('q') === 'vendor', (route) => { late = held.then(() => route.continue()); });
    await visit(page, site, '/search?q=theta', 'search-ready');
    await answered(page, 'theta');
    await expect(group(page, 'project').getByRole('link')).toHaveText('Theta Legacy Retire');
    // a slow question: the page is busy, the old results are gone, nothing claims to be the answer
    await box(page).fill('vendor');
    await box(page).press('Enter');
    await expect(page).toHaveURL(/\/search\?q=vendor$/);
    await expect(page.getByTestId('state-loading-search')).toBeVisible();
    await expect(page.getByTestId('state-loading-search')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByTestId('search-ready')).toHaveCount(0);
    await expect(page.locator('[data-testid^="search-group-"], [data-testid="search-summary"]')).toHaveCount(0);
    await expect(page.getByTestId('search-status')).toHaveText('');
    // a newer question is answered first
    await ask(page, 'kestrel');
    await expect(page.getByTestId('search-summary')).toHaveText('1 result for "kestrel"');
    await expect(group(page, 'project').getByRole('link')).toHaveText('Delta');
    // now the older answer arrives
    const arrived = page.waitForResponse((response) => new URL(response.url()).searchParams.get('q') === 'vendor');
    release();
    await late;
    await (await arrived).finished();
    await afterTimers(page);
    await answered(page, 'kestrel');
    await expect(page.getByTestId('search-summary')).toHaveText('1 result for "kestrel"');
    await expect(group(page, 'project').getByRole('link')).toHaveText('Delta');
    await expect(page.locator('[data-testid^="search-group-"]')).toHaveCount(1);
    await expect(box(page)).toHaveValue('kestrel');
    // and it is the answer to its own question when that one is in the address again
    await page.goBack();
    await answered(page, 'vendor');
    await expect(page.getByTestId('search-summary')).toHaveText('8 results for "vendor"');
  });

  test('OWN-D147-AC-19 [e2e] somebody who may not write searches like anybody else, and a search sends nothing but reads', async ({ page, site }) => {
    await asRole(page, 'viewer');
    const sent = writesOf(page);
    await visit(page, site, '/goals', 'goals-ready');
    await ask(page, 'alpha');
    await expect(group(page, 'project').getByRole('link')).toHaveText('Alpha Upgrade');
    await group(page, 'project').getByRole('link').click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    expect(sent.filter((one) => one.path !== '/auth/login')).toEqual([]);
  });

  for (const width of [1440, 900, 390]) {
    test(`OWN-D147-AC-20 [e2e] the results page at ${width} px: axe, and the page does not scroll sideways; on a phone an icon in the header opens the page, where the box is`, async ({ page, site }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, site, '/goals', 'goals-ready');
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 'the header fits').toBeLessThanOrEqual(0);
      if (width < 768) {
        await expect(box(page)).toBeHidden();
        await expectNoSeriousViolations(page, `the header at ${width} px`);
        await page.getByTestId('shell-link-search').click();
        await expect(page).toHaveURL(/\/search$/);
        await expect(page.getByTestId('shell-link-search')).toHaveCount(0);
      } else {
        await expect(page.getByTestId('shell-link-search')).toBeHidden();
      }
      await expect(box(page)).toBeVisible();
      await ask(page, 'vendor');
      await expect(page.getByTestId('search-summary')).toHaveText('8 results for "vendor"');
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBeLessThanOrEqual(0);
      if (info.project.name === 'chromium') await page.screenshot({ path: info.outputPath(`search-${width}.png`), fullPage: true }); // a picture for the reader: the driver's screenshot adds a style on WebKit that the page's CSP reports
      await expectNoSeriousViolations(page, `the search results at ${width} px`);
      await ask(page, 'zzzz-nothing');
      await expectNoSeriousViolations(page, `no result at ${width} px`);
    });
  }
});

test.describe('Search on records of its own (R3-NAV)', () => {
  test.describe.configure({ mode: 'serial' });
  const ids: Record<string, string> = {};
  const [SCRIPT, IMG, SVG, IFRAME, ANCHOR, LINK, IMAGE, STYLE] = CORPUS as [string, string, string, string, string, string, string, string];

  test.beforeAll(async ({ request, entrySite, bearer }) => {
    await emptyPlan(entrySite); // a second group of this file's tests on the same worker, or a repeat, builds the same plan again
    const add = (path: string, body: Record<string, unknown>) => write<Doc>(request, entrySite, bearer, 'post', path, body);
    const orchard = await add('/projects', { key: 'nvs-orchard', title: 'Orchard Paths', lifecycle: 'active', startDate: '2027-03-01', sizeDays: 10, summary: 'Gravel and gates.' });
    ids.project = orchard.id;
    ids.milestone = (await add('/projects/nvs-orchard/milestones', { name: 'Quincunx laid out', date: '2027-03-10' })).id;
    ids.deadline = (await add('/projects/nvs-orchard/milestones', { name: 'Espalier inspection', kind: 'deadline', deadlineType: 'hard', date: '2027-04-01' })).id;
    ids.task = (await add('/projects/nvs-orchard/tasks', { name: 'Trellis posts', effortDays: 2, externalRefs: [{ system: 'jira', key: 'PATH-1206', url: null, note: null }] })).id;
    ids.wait = (await add('/projects/nvs-orchard/waits', { name: 'Rootstock delivery', startDate: '2027-03-03', days: 3 })).id;
    ids.dependency = (await add('/projects/nvs-orchard/dependencies', { type: 'vendor', title: 'Nursery invoice' })).id;
    ids.person = (await add('/people', { name: 'Sorrel', kind: 'consultant', aliases: ['Pomologist'], company: 'Hedge Example Ltd' })).id;
    // more than ten of a kind
    for (let n = 1; n <= 12; n += 1) await add('/projects/nvs-orchard/tasks', { name: `Gatepost ${String(n).padStart(2, '0')}` });
    // the XSS corpus in every searched text
    await add('/projects', { key: 'nvs-xss', title: `${SCRIPT} corpus`, summary: `${IMG} corpus`, lifecycle: 'active', brief: `${IFRAME} ${ANCHOR} ${LINK} ${IMAGE} ${STYLE} corpus` });
    await add('/projects/nvs-xss/milestones', { name: `${SVG} corpus` });
    await add('/projects/nvs-xss/tasks', { name: `${IMG} corpus` });
    await add('/projects/nvs-xss/waits', { name: `${ANCHOR} corpus`, startDate: '2027-03-03', days: 1 });
    await add('/projects/nvs-xss/dependencies', { type: 'vendor', title: `${IFRAME} corpus`, ownerText: `${STYLE} corpus` });
    await add('/people', { name: `${LINK} corpus`, kind: 'consultant', company: `${SCRIPT} corpus` });
  });

  test('OWN-D147-AC-21 [e2e] a result of each kind opens the row it names: the project its page, the milestone, the deadline, the task, the wait and the dependency their row on the project page with the keyboard on it, the person the Person page; a Jira key finds its task', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/goals', 'goals-ready');
    const cases: [string, string, string, string][] = [
      ['quincunx', 'milestone', ids.milestone as string, `project-row-milestone-${ids.milestone}`],
      ['espalier', 'milestone', ids.deadline as string, `project-row-deadline-${ids.deadline}`],
      ['trellis', 'task', ids.task as string, `project-row-task-${ids.task}`],
      ['path-1206', 'task', ids.task as string, `project-row-task-${ids.task}`],
      ['rootstock', 'wait', ids.wait as string, `project-row-wait-${ids.wait}`],
      ['nursery', 'dependency', ids.dependency as string, `project-row-dependency-${ids.dependency}`],
    ];
    for (const [q, kind, id, rowId] of cases) {
      await ask(page, q);
      const link = page.getByTestId(`search-link-${id}`);
      await expect(group(page, kind).getByRole('link'), q).toHaveCount(1);
      await expect(link, q).toHaveAttribute('href', `/projects/nvs-orchard#${rowId}`);
      await expect(page.getByTestId(`search-project-${id}`), q).toHaveText('in Orchard Paths');
      if (q === 'path-1206') await expect(page.getByTestId(`search-match-${id}`)).toHaveText('Jira key: PATH-1206');
      await link.click();
      await expect(page, q).toHaveURL(new RegExp(`/projects/nvs-orchard#${rowId}$`));
      await expect(page.getByTestId('project-ready')).toBeAttached();
      await expect(page.locator(':focus'), q).toHaveAttribute('id', rowId);
      await expect(page.locator(`[id="${rowId}"]`), q).toHaveClass(/row-flash/);
      await afterTimers(page);
      await expect(page.locator(':focus'), `${q}: the keyboard stays on the row`).toHaveAttribute('id', rowId);
      await page.goBack(); // back to the results, the box filled
      await expect(box(page), q).toHaveValue(q);
    }
    await ask(page, 'orchard');
    await page.getByTestId(`search-link-${ids.project}`).click();
    await expect(page).toHaveURL(/\/projects\/nvs-orchard$/);
    await expect(page.getByTestId('project-header-title')).toHaveText('Orchard Paths');
    for (const q of ['sorrel', 'pomolog', 'hedge']) {
      await ask(page, q);
      await expect(group(page, 'person').getByRole('link'), q).toHaveText('Sorrel');
    }
    await expect(page.getByTestId(`search-match-${ids.person}`)).toHaveText('Company: Hedge Example Ltd');
    await page.getByTestId(`search-link-${ids.person}`).click();
    await expect(page).toHaveURL(new RegExp(`/people/${ids.person}$`));
    await expect(page.getByTestId('person-ready')).toBeAttached();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Sorrel');
  });

  test('OWN-D147-AC-22 [e2e] ten of a kind are shown with "Show all N"; it shows the rest, the keyboard goes on to the first one added, the address says so and Back takes it away', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/goals', 'goals-ready');
    await ask(page, 'gatepost');
    await expect(page.getByTestId('search-count-task')).toHaveText('(12)');
    await expect(group(page, 'task').getByRole('listitem')).toHaveCount(10);
    const all = page.getByTestId('search-all-task');
    await expect(all).toHaveText('Show all 12 tasks');
    await all.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/search\?q=gatepost&all=task$/);
    await expect(group(page, 'task').getByRole('listitem')).toHaveCount(12);
    await expect(group(page, 'task').getByRole('link')).toHaveText(Array.from({ length: 12 }, (_, i) => `Gatepost ${String(i + 1).padStart(2, '0')}`));
    await expect(all).toHaveCount(0);
    await expect(page.locator(':focus')).toHaveText('Gatepost 11');
    await page.goBack();
    await expect(page).toHaveURL(/\/search\?q=gatepost$/);
    await expect(group(page, 'task').getByRole('listitem')).toHaveCount(10);
  });

  test('OWN-D147-AC-23 [e2e] the XSS corpus in a project title, summary and brief, a milestone, task and wait name, a dependency title and a person name and company is inert text in the results, marked or not, and in the query itself: nothing runs, no dialog, no element of the corpus in the page', async ({ page, entrySite }) => {
    const dialogs = await armXss(page);
    const violations: string[] = [];
    page.on('console', (message) => { if (/Content Security Policy|Refused to/i.test(message.text())) violations.push(message.text()); });
    await visit(page, entrySite, '/goals', 'goals-ready');
    await ask(page, 'corpus');
    await expect(page.getByTestId('search-summary')).toHaveText('6 results for "corpus"');
    await expect(group(page, 'project').getByRole('link')).toHaveText(`${SCRIPT} corpus`);
    await expect(group(page, 'milestone').getByRole('link')).toHaveText(`${SVG} corpus`);
    await expect(group(page, 'task').getByRole('link')).toHaveText(`${IMG} corpus`);
    await expect(group(page, 'wait').getByRole('link')).toHaveText(`${ANCHOR} corpus`);
    await expect(group(page, 'dependency').getByRole('link')).toHaveText(`${IFRAME} corpus`);
    await expect(group(page, 'person').getByRole('link')).toHaveText(`${LINK} corpus`);
    await expectInert(page, 'search-page', dialogs);
    // the corpus as the matched text: inside the marks, and in a field under the name
    for (const [q, kind, text] of [['<script>window', 'project', '<script>window'], ['<img', 'project', '<img'], ['javascript:window', 'wait', 'javascript:window'], ['@import', 'project', '@import'], ['<style>@import', 'dependency', '<style>@import']] as const) {
      await ask(page, q);
      await expect(group(page, kind).locator('mark').first(), q).toHaveText(text);
      await expectInert(page, 'search-page', dialogs);
    }
    await ask(page, '<iframe');
    await expect(group(page, 'project').getByRole('listitem')).toContainText(`Plan brief: ${IFRAME}`);
    await expectInert(page, 'search-page', dialogs);
    // the corpus as the query: in the box, in the address, in the words of the page
    for (const hostile of [SCRIPT, IMG, ANCHOR]) {
      await ask(page, hostile);
      await expect(box(page)).toHaveValue(hostile);
      expect(new URL(page.url()).searchParams.get('q')).toBe(hostile);
      await expectInert(page, 'search-page', dialogs);
      // the header holds the search form itself, so its check names the corpus's own elements
      for (const selector of ['script', 'iframe', 'img', 'style', '[onerror]', '[onload]', 'a[href*="javascript:" i]']) expect(await page.getByTestId('shell-header').locator(selector).count(), `${selector} in the header`).toBe(0);
    }
    await page.goto(`${entrySite.api.baseUrl}/search?q=${encodeURIComponent('<img src=x onerror="window.__xss=1"> nothing')}&all=${encodeURIComponent('<script>window.__xss=1</script>')}`);
    await expect(page.getByTestId('state-empty-search')).toContainText('Nothing matches "<img src=x onerror="window.__xss=1"> nothing".');
    await expectInert(page, 'search-page', dialogs);
    expect(violations).toEqual([]);
    await expectNoSeriousViolations(page, 'the results of a hostile query');
  });

  test('OWN-D147-AC-24 [e2e] a project and what is in it are found until the project is in Trash, and not after', async ({ page, request, entrySite, bearer }) => {
    const made = await write<Doc>(request, entrySite, bearer, 'post', '/projects', { key: 'nvs-bin', title: 'Compost Heap', lifecycle: 'active' });
    await write<Doc>(request, entrySite, bearer, 'post', '/projects/nvs-bin/tasks', { name: 'Turn the compost' });
    await visit(page, entrySite, '/goals', 'goals-ready');
    await ask(page, 'compost');
    await expect(page.getByTestId('search-summary')).toHaveText('2 results for "compost"');
    const now = await read<Doc>(request, entrySite, bearer, `/projects/${made.id}`);
    expect((await request.delete(`${entrySite.api.baseUrl}/api/v1/projects/${made.id}?reason=${encodeURIComponent('R3-NAV e2e (synthetic)')}`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${now.version}"` } })).status()).toBe(200);
    await page.reload();
    await expect(page.getByTestId('state-empty-search')).toContainText('Nothing matches "compost".');
  });
});
