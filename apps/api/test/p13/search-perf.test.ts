// R3-NAV (OWN-D147, QA-130): the server-time budget of `search.query` on the 120-project scale fixture (QA-204): 120 projects, 480 milestones, 1 200 tasks,
// 192 dependencies and 7 people. It runs in the `perf` project, serially, as the budgets of the plan reads do. The figure is the p95 of the `app` part
// of `Server-Timing`.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs, createTestDb } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { measure, table } from '../support/perf.ts';
import type { Budget } from '../support/perf.ts';
import { loadScale } from '../../../../fixtures/synthetic/scale/generate.ts';

afterAll(dropTestDbs);

const BUDGETS: Budget[] = [
  { name: 'search.query, every record of a kind matches', url: '/search', query: { q: 'task', limit: '100' }, ms: 150, maxKb: 200 }, // 1 200 tasks match, 100 come back
  { name: 'search.query, every project matches in three fields', url: '/search', query: { q: 'scale project synthetic' }, ms: 150, maxKb: 200 },
  { name: 'search.query, eight terms and nothing matches', url: '/search', query: { q: 'a b c d e f g zzzz' }, ms: 150, maxKb: 200 },
  { name: 'search.query, one record by its key', url: '/search', query: { q: 'scale-project-077' }, ms: 150, maxKb: 200 },
  { name: 'search.query, 200 characters', url: '/search', query: { q: 'scale '.repeat(33) }, ms: 150, maxKb: 200 },
];

describe('search on the scale fixture (R3-NAV)', () => {
  it('OWN-D147-AC-09 [api] on the 120-project scale fixture search.query answers within 150 ms server time (QA-130) and 200 KB, whether everything matches or nothing does', async () => {
    const db = await createTestDb('navperf');
    const r = await refApp({ db, env: { PP_RATE_GLOBAL_PER_MIN: '6000' } });
    expect(await loadScale(db, { projects: 120 })).toMatchObject({ projects: 120, milestones: 480, tasks: 1200, dependencies: 192, people: 7 });
    // the questions are real ones: the counts are what the fixture holds
    const counts = async (query: Record<string, string>) => (await r.call('GET', '/search', { query })).body.data.counts as Record<string, number>;
    expect(await counts({ q: 'task', limit: '100' })).toMatchObject({ task: 1200, project: 0 });
    expect(await counts({ q: 'scale project synthetic' })).toMatchObject({ project: 120 });
    expect(await counts({ q: 'scale-project-077' })).toMatchObject({ project: 1 });
    const rows = await measure(r, BUDGETS, 10);
    const misses = rows.filter((row) => !row.ok);
    expect(misses.map((row) => `${row.name} p95 ${row.p95} ms, ${row.kb} KB`), `\n${table(rows)}`).toEqual([]);
    await r.close();
  });
});
