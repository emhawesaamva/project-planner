import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs, createTestDb } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { measure, table } from '../support/perf.ts';
import { loadScale } from '../../../../fixtures/synthetic/scale/generate.ts';

afterAll(dropTestDbs);

describe('plan read models on the scale fixture (P5c)', () => {
  it('P05-AC-28 [api] on the scale fixture (50 projects, 500 tasks, 200 milestones, 120 assignments, 80 dependencies, 7 people) every plan.* model answers within 200 ms server time and plan.roadmap within 300 ms and 600 KB', async () => {
    const db = await createTestDb('p5c28');
    const r = await refApp({ db, env: { PP_RATE_GLOBAL_PER_MIN: '6000' } });
    expect(await loadScale(db)).toEqual({ people: 7, goals: 4, groups: 2, projects: 50, milestones: 200, tasks: 500, assignments: 120, dependencies: 80 });
    const rows = await measure(r, undefined, 10);
    const misses = rows.filter((row) => !row.ok);
    expect(misses.map((row) => `${row.name} p95 ${row.p95} ms, ${row.kb} KB`), `\n${table(rows)}`).toEqual([]);
  });
});
