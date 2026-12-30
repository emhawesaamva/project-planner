// R3-POLISH (P14-AC-04, QA-130, UI-004, UI-925; OWN-D123, OWN-D150): the page budgets on the 120-project scale fixture. The Roadmap is interactive within
// 2 s cold and 1 s warm; the Projects table and the Workload page are there within 2 s and answer a sort and a cell within
// 100 ms; the first page asks for no more than 350 KB of script (gzip) and nothing from outside. The server-time budgets of the reads behind them are
// `pnpm perf` and the `perf` project of Vitest (`apps/api/test/p05/perf.test.ts`, `p13/search-perf.test.ts`, `p14/perf-budgets.test.ts`).
// Not here any more: the budget of impact figures worked out in the browser (150 ms). Nothing is calculated in the browser since OWN-D123; what a change
// does is the server's preview, whose budget is `P09-AC-31` (`e2e/p09-preview`).
// The pages are the production build served by the API in test mode on this machine. Synthetic data only.
import { gzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { test, expect, visit } from '../support/screens.ts';
import type { Site } from '../support/site.ts';

/** Milliseconds from the click to the first change inside `region`, measured in the page (one frame of the screen is 16 ms). */
async function effectOf(page: Page, click: string, region: string): Promise<number> {
  await page.evaluate(`(() => {
    const region = document.querySelector(${JSON.stringify(region)});
    const target = document.querySelector(${JSON.stringify(click)});
    window.__effect = null;
    const observer = new MutationObserver(() => { if (window.__began !== undefined && window.__effect === null) { window.__effect = performance.now() - window.__began; observer.disconnect(); } });
    observer.observe(region, { subtree: true, childList: true, attributes: true, characterData: true });
    window.__began = undefined;
    target.addEventListener('click', () => { window.__began = performance.now(); }, { capture: true, once: true });
  })()`);
  await page.locator(click).first().click();
  await expect.poll(() => page.evaluate<number | null>('window.__effect')).not.toBeNull();
  return (await page.evaluate<number>('window.__effect'));
}
const moveTo = (page: Page, path: string) => page.evaluate(`(() => { history.pushState(null, '', ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent('popstate')); })()`);
/** From an in-app move to the page's marker, on a page that has not been read in this session (cold) or has (warm). */
async function timeTo(page: Page, site: Site, path: string, marker: string): Promise<number> {
  await visit(page, site, '/settings/general', 'settings-ready');
  const started = Date.now();
  await moveTo(page, path);
  await expect(page.getByTestId(marker)).toBeAttached();
  return Date.now() - started;
}

test.describe('page budgets on the scale fixture', () => {
  test.setTimeout(120_000);

  test('P14-AC-04 [e2e] on the 120-project scale fixture: the Roadmap is interactive within 2 s cold and 1 s warm, the Projects table and the Workload page within 2 s; the Roadmap draws only the rows the window needs; a sort of the table and a Load cell answer within 100 ms; the first page loads no more than 350 KB of script (gzip), all from this server', async ({ page, scaleSite }, info) => {
    const table: string[] = [];
    const record = (what: string, value: number, unit: string, budget: number): void => { table.push(`${what.padEnd(52)} ${String(Math.round(value)).padStart(6)} ${unit}  budget ${budget} ${unit}  ${value <= budget ? 'ok' : 'MISS'}`); };

    // the first page: its script, compressed as the server sends it
    const scripts = new Map<string, Promise<number>>();
    const origin = new URL(scaleSite.api.baseUrl).origin;
    const foreign: string[] = [];
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (url.origin !== origin && !['data:', 'blob:', 'about:'].includes(url.protocol)) foreign.push(response.url());
      if (/\.m?js$/.test(url.pathname)) scripts.set(url.pathname, response.body().then((body) => gzipSync(body).length));
    });
    await visit(page, scaleSite, '/', 'projects-ready');
    // owner 2026-12-30: the pages are files of their own. What counts is the entry and all it imports at once: every one of them is named in index.html, and
    // every one is read to its end before the sum. A page's file that Home asked for besides would be counted too.
    const html = await (await page.request.get(`${scaleSite.api.baseUrl}/`)).text();
    const named = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((match) => match[1] as string);
    expect(named.length).toBeGreaterThan(0);
    expect([...scripts.keys()]).toEqual(expect.arrayContaining(named));
    const script = (await Promise.all(scripts.values())).reduce((sum, bytes) => sum + bytes, 0) / 1024;
    record('initial JavaScript for / (gzip)', script, 'KB', 350);
    expect(foreign).toEqual([]);

    // the Roadmap: cold, then warm
    const cold = await timeTo(page, scaleSite, '/roadmap', 'roadmap-ready');
    record('Roadmap interactive, cold', cold, 'ms', 2000);
    const bars = await page.locator('[data-testid^="roadmap-bar-"]').count();
    expect(bars).toBeGreaterThan(0);
    expect(bars, 'only the rows near the window are drawn').toBeLessThan(120);
    const warm = await timeTo(page, scaleSite, '/roadmap', 'roadmap-ready');
    record('Roadmap interactive, warm', warm, 'ms', 1000);

    // Projects, as a table: there within 2 s, virtualised, and a sort shows within 100 ms
    const projects = await timeTo(page, scaleSite, '/projects?view=table', 'projects-ready');
    record('Projects table, cold', projects, 'ms', 2000);
    expect(await page.locator('[data-testid="projects-table"] tbody tr').count()).toBeGreaterThan(100); // every project is a row: UI-925 asks for a window of rows only above 200
    const sort = await effectOf(page, '[data-testid="projects-table"] thead th button', '[data-testid="projects-table"]');
    record('Projects: sort to visible change', sort, 'ms', 100);

    // Load: there within 2 s, and a cell opens within 100 ms
    const load = await timeTo(page, scaleSite, '/workload', 'load-ready');
    record('Workload page, cold', load, 'ms', 2000);
    const cell = await effectOf(page, '[data-testid^="load-cell-"]', '[data-testid="shell-main"]');
    record('Load: cell to visible change', cell, 'ms', 100);

    const report = table.join('\n');
    console.log(`\n${report}`); // the table of measured numbers (P14-AC-04)
    await info.attach('page-budgets.txt', { body: report, contentType: 'text/plain' });
    expect(table.filter((line) => line.endsWith('MISS')), `\n${report}`).toEqual([]);
  });
});
