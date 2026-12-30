// R3-POLISH (P14-AC-04, P09-AC-31, QA-130): the server-time budgets of the reads Release 3 added, on the 120-project scale fixture (QA-204, UI-925): the
// preview of twenty start-date moves, search, the finish-by answer, the change history with its labels, and the three reads behind the Roadmap, the
// Projects and the Workload pages. It runs in the `perf` project, serially, as the other budgets do. The figure is the p95 of the `app` part of
// `Server-Timing`. The page-level budgets are in `e2e/p14-hardening/performance.spec.ts`.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs, createTestDb } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { measure, release3Budgets, table } from '../support/perf.ts';
import { loadScale } from '../../../../fixtures/synthetic/scale/generate.ts';

afterAll(dropTestDbs);

describe('Release 3 reads on the scale fixture (R3-POLISH)', () => {
  it('OWN-D150-AC-26 [api] on the 120-project scale fixture: changes.preview of 20 start-date moves within 500 ms, search.query within 150 ms, plan.finishBy, plan.load and plan.projects within 200 ms, the change history with labels and projects.list (50 rows) within 100 ms, plan.roadmap within 300 ms (server time, p95)', async () => {
    const db = await createTestDb('p14perf');
    const r = await refApp({ db, env: { PP_RATE_GLOBAL_PER_MIN: '6000' } });
    expect(await loadScale(db, { projects: 120 })).toMatchObject({ projects: 120, milestones: 480, tasks: 1200, dependencies: 192, people: 7 });
    // the history has something to list: sixty changes, each of one project
    const listed = (await r.call('GET', '/projects', { query: { limit: '60', sort: 'key' } })).body.data as { key: string; version: number }[];
    for (const project of listed) expect((await r.call('PATCH', `/projects/${project.key}`, { ifMatch: project.version, body: { summary: 'Synthetic summary for the history.', reason: 'Scale fixture: history rows.' } })).status).toBe(200);
    const budgets = await release3Budgets(r);
    // the preview is a real one: it is valid and moves End dates
    const preview = await r.call('POST', '/changes/preview', { body: budgets[0]?.body });
    expect(preview.status, JSON.stringify(preview.body).slice(0, 300)).toBe(200);
    expect(preview.body.data.valid).toBe(true);
    expect((preview.body.data.impact.finishChanges as unknown[]).length).toBeGreaterThan(0);
    const rows = await measure(r, budgets, 10);
    const misses = rows.filter((row) => !row.ok);
    expect(misses.map((row) => `${row.name} p95 ${row.p95} ms, ${row.kb} KB`), `\n${table(rows)}`).toEqual([]);
    // the table of measured numbers is printed by `pnpm perf` (P14-AC-04); here it is the message of a miss
    await r.close();
  });
});
