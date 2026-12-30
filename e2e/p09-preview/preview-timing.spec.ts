// P09-AC-09 (R2-CHECK, as amended by OWN-D123 and OWN-D134): the server's preview line shows within 1 s of the last keystroke in a date cell and in an
// allocation cell of the project page, on the plan fixture. The time is taken inside the page (the input event to the line's appearance), so Playwright's own
// polling is no part of it. Every edit is left with Esc: nothing is written. Today of the site is Friday 2026-12-04. Synthetic data only.
import type { Page } from '@playwright/test';
import { discardEdit, expect, expectNoSeriousViolations, read, visit, writesOf } from '../support/entry.ts';
import { test as scaleTest } from '../support/screens.ts';
import { personNamed, planTest } from '../p07-capacity/plan-site.ts';

const test = planTest('pv');
const BUDGET_MS = 1000;

/** Watches from now on: the time of the last `input` event, and the time each text of the preview line first showed. */
const watch = (page: Page, testId: string): Promise<void> => page.evaluate(`(() => {
  window.ppTiming?.stop();
  const t = { typed: 0, shown: [] };
  const onInput = () => { t.typed = performance.now(); t.shown = []; };
  const look = () => { const line = document.querySelector('[data-testid="${testId}"]'); const text = line ? line.textContent : ''; if (text && t.shown.at(-1)?.text !== text) t.shown.push({ text, at: performance.now() }); };
  document.addEventListener('input', onInput, true);
  const observer = new MutationObserver(look);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  window.ppTiming = { t, stop: () => { observer.disconnect(); document.removeEventListener('input', onInput, true); } };
})()`);
const elapsed = (page: Page): Promise<number> => page.evaluate<number>('(() => { const { typed, shown } = window.ppTiming.t; return typed > 0 && shown.length > 0 ? shown.at(-1).at - typed : Number.NaN; })()');

test('P09-AC-09 [e2e] in a date cell and in an allocation cell of the project page the server preview line shows within 1 s of the last keystroke on the plan fixture, and nothing is written', async ({ page, request, planSite, bearer }) => {
  const avery = await personNamed(request, planSite, bearer, 'Avery');
  const assignment = (await read<{ id: string; personId: string; allocationPercent: number }[]>(request, planSite, bearer, '/projects/alpha-upgrade/assignments')).find((row) => row.personId === avery.id);
  expect(assignment?.allocationPercent).toBe(50);
  await visit(page, planSite, '/projects/alpha-upgrade', 'project-ready');
  const sent = writesOf(page);
  let asked = 0;
  page.on('request', (one) => { if (new URL(one.url()).pathname.endsWith('/changes/preview')) asked += 1; });

  const cells = [
    { name: 'start date', testId: 'project-edit-startdate', texts: ['2/2/27', '2/4/27', '2/9/27'] },
    { name: 'allocation', testId: `project-assignment-allocation-${assignment?.id ?? ''}`, texts: ['30', '40', '60'] },
  ];
  for (const cell of cells) {
    await page.getByTestId(cell.testId).click();
    const preview = page.getByTestId(`${cell.testId}-preview`);
    const lines = new Set<string>();
    for (const text of cell.texts) {
      await watch(page, `${cell.testId}-preview`);
      const before = asked;
      await page.getByTestId(`${cell.testId}-input`).fill(text);
      await expect.poll(() => elapsed(page), { message: `${cell.name} ${text}: the preview line showed`, intervals: [50] }).toBeGreaterThan(0);
      const ms = await elapsed(page);
      expect(ms, `${cell.name} ${text}: ${Math.round(ms)} ms from the keystroke to the line`).toBeLessThanOrEqual(BUDGET_MS);
      expect(asked, 'the line is the answer of one server preview').toBe(before + 1);
      await expect(preview).toContainText(/End date 2\/25\/27 → \d+\/\d+\/27/);
      lines.add(await preview.innerText());
      test.info().annotations.push({ type: 'latency', description: `${cell.name} ${text}: ${Math.round(ms)} ms` });
    }
    expect(lines.size, 'each value has a line of its own').toBe(cell.texts.length);
    await page.keyboard.press('Escape');
    await discardEdit(page);
  }
  expect(sent).toEqual([]);
});

// R3-POLISH (OWN-D138, OWN-D150): `P09-AC-31` is the speed of a preview on the scale fixture, and no longer about a what-if draft. The 120-project fixture
// (QA-204, UI-925) is read by the What if screen, which sends one preview for all the start dates held: twenty of them here.
/** The scale fixture's `test`, under the name the criteria check reads titles from. */
const it = scaleTest;
it('P09-AC-31 [e2e] on the 120-project scale fixture the preview of 20 start-date moves answers within 500 ms server time (p95 of 10) and the What if screen shows what it changes within 1 s of the twentieth date; the screen with its result passes axe (every dialog and drawer is scanned in e2e/p14-hardening)', async ({ page, scaleSite, bearer, request }) => {
  it.setTimeout(120_000);
  const projects = (await read<{ id: string; key: string; version: number; startDate: string | null; type: string }[]>(request, scaleSite, bearer, '/projects?limit=50&sort=key')).filter((one) => one.startDate !== null && one.type === 'work').slice(0, 20);
  expect(projects).toHaveLength(20);
  const week = (date: string): string => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); return d.toISOString().slice(0, 10); }; // a test date, not a plan calculation
  // the server's own time, as it reports it
  const operations = projects.map((one) => ({ op: 'update', entity: 'projects', id: one.id, expectedVersion: one.version, data: { startDate: week(one.startDate as string) } }));
  const times: number[] = [];
  for (let run = 0; run < 12; run += 1) {
    const response = await request.post(`${scaleSite.api.baseUrl}/api/v1/changes/preview`, { headers: { authorization: `Bearer ${bearer}` }, data: { operations, reason: 'P09-AC-31 timing (synthetic)' } });
    expect(response.status()).toBe(200);
    const app = /app;dur=([\d.]+)/.exec(response.headers()['server-timing'] ?? '');
    expect(app, 'the server reports its time (test mode)').not.toBeNull();
    if (run >= 2) times.push(Number(app?.[1])); // two to warm up
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.min(times.length - 1, Math.ceil(times.length * 0.95) - 1)] as number;
  expect(p95, `changes.preview of 20 operations: p95 ${p95} ms of ${times.join(', ')}`).toBeLessThanOrEqual(500);

  // on the screen: twenty start dates held, and what they change shown within a second of the last one
  await visit(page, scaleSite, '/what-if', 'whatif-ready');
  const md = (day: string): string => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}/${day.slice(2, 4)}`;
  const type = async (index: number): Promise<void> => {
    const one = projects[index] as (typeof projects)[number];
    const field = page.getByTestId(`whatif-start-${one.key}`);
    await field.scrollIntoViewIfNeeded();
    await field.fill(md(week(one.startDate as string)));
    await field.press('Enter');
  };
  for (let index = 0; index < 19; index += 1) await type(index);
  await expect(page.getByTestId('whatif-banner-count')).toContainText('19 what-if changes not saved.');
  await expect(page.getByTestId('whatif-result')).toHaveAttribute('data-state', 'ready');
  const started = Date.now();
  await type(19);
  await expect(page.getByTestId('whatif-banner-count')).toContainText('20 what-if changes not saved.');
  await expect(page.getByTestId('whatif-result')).toHaveAttribute('data-state', 'ready');
  const shown = Date.now() - started;
  expect(shown, `the What if screen showed the result of 20 moves after ${shown} ms`).toBeLessThanOrEqual(1_000);
  await expectNoSeriousViolations(page, 'What if with twenty start dates held');
});
