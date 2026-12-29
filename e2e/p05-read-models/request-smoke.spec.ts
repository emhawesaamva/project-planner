// P05-AC-29: a Playwright `request` smoke of the plan read models against a real API process on a worker database that holds the
// plan fixture. The viewer leg (7 projects) needs accounts and arrives with R4-RESTRICTED; `plan.finishBy` (OWN-D145, the
// `plan.deadlineFit` of the older text) makes 14; `plan.explain` and `plan.variance` are withdrawn (OWN-D138, OWN-D121).
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { MongoClient } from 'mongodb';
import { test, expect } from '@playwright/test';
import { startApi, testDbName, MONGO_URI } from '../support/api-process.ts';
import type { RunningApi } from '../support/api-process.ts';
import { runMigrations } from '../../apps/api/src/db/migrations.ts';
import { loadFixture } from '../../fixtures/synthetic/loader.ts';

const run = promisify(execFile);
const token = `pp_${randomBytes(32).toString('base64url')}`;
let api: RunningApi;

test.beforeAll(async ({}, workerInfo) => { // eslint-disable-line no-empty-pattern -- Playwright hooks take a destructured first parameter
  api = await startApi(testDbName(`p05w${workerInfo.workerIndex}`), { apiToken: token });
  const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  try {
    await runMigrations(client.db(api.dbName), { log: () => undefined });
    await loadFixture(client.db(api.dbName), { target: 'plan', uri: MONGO_URI, dbName: api.dbName, nodeEnv: 'test' });
  } finally {
    await client.close();
  }
});
test.afterAll(async () => {
  await api.stop();
});

test.describe('P5c plan read models', () => {
  test('P05-AC-29 [e2e] the API reference lists the 14 plan.* operations of this release, plan.roadmap returns 9 projects for the owner, and pnpm plan:report runs', async ({ request }) => {
    const headers = { authorization: `Bearer ${token}` };
    const docs = await request.get(`${api.baseUrl}/api/docs`, { headers });
    expect(docs.status()).toBe(200);
    const spec = (await (await request.get(`${api.baseUrl}/api/v1/openapi.json`, { headers })).json()) as { paths: Record<string, Record<string, { operationId?: string }>> };
    const planOperations = Object.values(spec.paths).flatMap((methods) => Object.values(methods)).map((op) => op.operationId ?? '').filter((id) => id.startsWith('plan.'));
    expect(planOperations.sort()).toEqual(['plan.dependencyTracker', 'plan.events', 'plan.finishBy', 'plan.goals', 'plan.health', 'plan.load', 'plan.person', 'plan.project', 'plan.projects', 'plan.quarters', 'plan.roadmap', 'plan.scheduleNotes', 'plan.sizing', 'plan.summary']);

    const roadmap = await request.get(`${api.baseUrl}/api/v1/plan/roadmap`, { headers });
    expect(roadmap.status()).toBe(200);
    const body = (await roadmap.json()) as { data: { rows: { type: string }[] }; meta: { today: string } };
    expect(body.data.rows.filter((row) => row.type === 'project')).toHaveLength(9);
    expect(body.meta.today).toBe('2026-12-04');

    const { stdout } = await run(process.execPath, ['--import', 'tsx', 'tools/plan-report.ts', '--today', '2026-12-04'], {
      cwd: new URL('../..', import.meta.url).pathname,
      env: { PATH: process.env.PATH ?? '', NODE_ENV: 'test', PP_MONGODB_URI: MONGO_URI, PP_MONGODB_DB: api.dbName },
    });
    expect(stdout).toContain('Alpha Upgrade');
    expect(stdout).toContain('Thu 2027-02-25'); // over the holiday Mon 2027-02-15 (OWN-D99)
    expect(stdout).toMatch(/Avery\s+0\.0%\s+0\.0%\s+47\.0%/); // OWN-D38: Alpha's 18th day is 6/7 used (45.0 before)
    // OWN-D38: 110.0%! in December and January before; Delta's work ends Dec 15 and Gamma's Dec 31; nobody on the fixture is over 100% now.
    // OWN-D49 (load starts at today, 2026-12-04): Blake December 70 x 7 1/7 / 22 + 40 x 18 46/53 / 22 = 57.032590 (68.9 before), docs/golden/p5b-load.md
    expect(stdout).toMatch(/Blake\s+57\.0%\s+0\.0%\s+18\.8%/);
    expect(stdout).not.toContain('%!');
  });
});
