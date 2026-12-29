// OWN-D158 (SEC-210, REL-116): ordinary use of the application with the limits of production on: a browser session has 1200 reads, 240 writes and
// 40 heavy calls a minute and one address 300 requests a minute. Every other spec runs with the rate classes off. The clock of the server stands still, so
// nothing leaves the window: all that is done here counts as done in one minute, which no person can do. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, visit, write } from '../support/entry.ts';

const test = entryTest('lim', { productionLimits: true });
const KEYS = ['limit-one', 'limit-two', 'limit-three', 'limit-four', 'limit-five', 'limit-six'];
type Used = Record<'read' | 'write' | 'heavy', number>;

/** What the page asked the API, by the class the server counts it in, and the refusals. */
function countsOf(page: Page): { used: Used; refused: string[] } {
  const used: Used = { read: 0, write: 0, heavy: 0 };
  const refused: string[] = [];
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname.replace('/api/v1', '');
    if (!response.url().includes('/api/v1/') || path.startsWith('/auth/log')) return;
    if (response.status() === 429) refused.push(`${response.request().method()} ${path}`);
    used[path === '/changes/preview' || path === '/search' || /^\/plan\/sizing\/|\/finish-by$/.test(path) ? 'heavy' : response.request().method() === 'GET' ? 'read' : 'write'] += 1;
  });
  return { used, refused };
}

test('OWN-D158-AC-08 [e2e] with the limits of production on, a planner signs in, opens six projects one after another, searches, tries starts in What if and splits a project, all within one window: nothing is refused and each class has room left', async ({ page, playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = (path: string, body: Record<string, unknown>) => write<{ id: string }>(request, entrySite, bearer, 'post', path, body);
  const person = await add('/people', { name: 'Avery Limit', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  for (const key of KEYS) await add('/projects', { key, title: `Limit ${key.slice(6)}`, startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
  const tasks: string[] = [];
  for (const name of ['First', 'Second', 'Third', 'Fourth']) tasks.push((await add('/projects/limit-one/tasks', { name, effortDays: 3 })).id);
  await add('/projects/limit-one/assignments', { personId: person.id, allocationPercent: 100 });
  await request.dispose();

  const { used, refused } = countsOf(page);
  const steps: string[] = [];
  const step = (name: string): void => { steps.push(`${name}: ${used.read} read, ${used.write} write, ${used.heavy} heavy`); };
  await visit(page, entrySite, '/projects', 'projects-ready');
  step('signed in, Projects');
  for (const key of KEYS) {
    await page.locator(`a[href="/projects/${key}"]`).first().click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await page.goBack();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
  }
  step('six projects opened');

  for (const text of ['limit', 'avery', 'second']) {
    await page.getByTestId('search-input').fill(text);
    await page.getByTestId('search-input').press('Enter');
    await expect(page.locator(`[data-testid="search-ready"][data-query="${text}"]`)).toBeAttached();
  }
  step('three searches');

  await page.goto(`${entrySite.api.baseUrl}/what-if`);
  await expect(page.getByTestId('whatif-ready')).toBeAttached();
  for (const [key, date] of [['limit-one', '1/4/27'], ['limit-two', '2/1/27'], ['limit-one', '1/11/27'], ['limit-three', '3/1/27'], ['limit-two', '2/8/27']] as const) {
    await page.getByTestId(`whatif-start-${key}`).fill(date);
    await page.getByTestId(`whatif-start-${key}`).press('Enter');
    await expect(page.getByTestId('whatif-result')).toHaveAttribute('data-state', 'ready');
  }
  step('five starts in What if');

  await page.goto(`${entrySite.api.baseUrl}/projects/limit-one`);
  await expect(page.getByTestId('project-ready')).toBeAttached();
  await page.getByTestId('project-button-split').click();
  await page.getByTestId('project-splitform-startDate').fill('1/11/27');
  for (const id of tasks.slice(0, 3)) {
    await page.getByTestId(`project-split-check-${id}`).check();
    await expect(page.getByTestId('project-split-result')).toHaveAttribute('data-state', 'ready');
  }
  await page.getByTestId('project-splitform-save').click();
  await expect(page.getByTestId('toast-split')).toContainText('moved to');
  await expect(page.getByTestId('project-ready')).toBeAttached();
  step('a project split');

  test.info().annotations.push({ type: 'rate classes used', description: steps.join(' | ') });
  expect(refused, steps.join('\n')).toEqual([]);
  expect(used.heavy, steps.join('\n')).toBeGreaterThan(10); // the count sees what it must see
  expect(used.heavy, steps.join('\n')).toBeLessThan(40);
  expect(used.write, steps.join('\n')).toBeLessThan(240);
  expect(used.read + used.write + used.heavy, steps.join('\n')).toBeLessThan(300);

  // the limits are really on: the same session goes on until the heavy class is used up, and is then refused by it
  const left = await page.evaluate(async () => {
    for (let sent = 1; sent <= 41; sent += 1) {
      const response = await fetch('/api/v1/search?q=limit');
      if (response.status === 429) return { sent, limit: response.headers.get('x-ratelimit-limit') };
    }
    return null;
  });
  expect(left?.limit).toBe('40');
  expect((left?.sent ?? 0) - 1 + used.heavy).toBeGreaterThanOrEqual(39); // what the page used and what was left make the 40, but for an answer the page did not wait for
});
