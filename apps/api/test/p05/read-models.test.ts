import { afterAll, describe, expect, it } from 'vitest';
import { applyFollows, computeSchedules, finishBy, planOrder } from '@pp/engine';
import { dropTestDbs, createTestDb } from '../support/testdb.ts';
import { fixtureApp } from '../support/projects.ts';
import { AS_VIEWER, asPlanner } from '../support/ref.ts';
import { loadPlanDocs } from '../../src/services/plan/data.ts';
import { buildContext } from '../../src/services/plan/context.ts';
import { buildTestApp, AS_OWNER, headerResolver, OWNER_PRINCIPAL } from '../support/test-app.ts';
import { randomBytes } from 'node:crypto';

afterAll(dropTestDbs);

// Worksheet: docs/golden/p5c-read-models.md. The fixed test clock is 2026-12-04; the plan fixture has 9 projects in the plan for the owner.
const OPERATIONS = ['summary', 'roadmap', 'load', 'quarters', 'dependency-tracker', 'events', 'schedule-notes', 'health', 'goals', 'projects', 'sizing/kappa-vendor-review', 'projects/alpha-upgrade', 'projects/alpha-upgrade/finish-by?date=2027-02-19'];
type Row = { type: string; project?: { key: string; schedule: { finish: string | null; state: string }; displayName: string }; name?: string };

describe('plan.* read models (P5c)', () => {
  it('P05-AC-22 [api] every plan.* read answers {data, meta} with today, asOf, audience, generatedAt and engineVersion; asOf overrides today and is echoed; asOf is refused for a viewer with 403 as_of_not_permitted; an unknown parameter is 422', async () => {
    const r = await fixtureApp('p5c22');
    for (const op of OPERATIONS) {
      const res = await r.call('GET', `/plan/${op}`);
      expect(res.status, op).toBe(200);
      expect(Object.keys(res.body).filter((k) => k !== 'page').sort(), op).toEqual(['data', 'meta']);
      expect(res.body.meta, op).toMatchObject({ today: '2026-12-04', asOf: null, audience: 'internal', engineVersion: expect.any(String) });
      expect(res.body.meta.generatedAt, op).toMatch(/^\d{4}-\d\d-\d\dT/);
      if (['summary', 'roadmap', 'load', 'events', 'projects', 'health'].includes(op)) expect(res.body.meta.window, op).toMatchObject({ from: '2026-12-01', to: '2027-11-30' });
    }
    const dated = await r.call('GET', '/plan/summary', { query: { asOf: '2027-01-15' } });
    expect(dated.status).toBe(200);
    expect(dated.body.meta).toMatchObject({ today: '2027-01-15', asOf: '2027-01-15' });
    // a planner may ask for asOf; a viewer may not
    expect((await r.call('GET', '/plan/summary', { query: { asOf: '2027-01-15' }, headers: asPlanner() })).status).toBe(200);
    const refused = await r.call('GET', '/plan/summary', { query: { asOf: '2027-01-15' }, headers: AS_VIEWER });
    expect(refused.status).toBe(403);
    expect(refused.body.errors[0].code).toBe('as_of_not_permitted');
    for (const op of ['summary', 'roadmap', 'projects']) {
      const unknown = await r.call('GET', `/plan/${op}`, { query: { nope: '1' } });
      expect(unknown.status, op).toBe(422);
      expect(unknown.body.errors[0].code, op).toBe('unknown_parameter');
    }
    expect((await r.call('GET', '/plan/projects/no-such-project')).status).toBe(404);
  });

  it('P05-AC-23 [api] the HTTP results equal the in-process engine on the same documents: the schedule of every project, the roadmap order with BR-FOLLOWS and group heading rows, the load rows, the finish-by answers', async () => {
    const r = await fixtureApp('p5c23');
    const docs = await loadPlanDocs(OWNER_PRINCIPAL.access, r.db);
    const ctx = buildContext(docs, { access: OWNER_PRINCIPAL.access, today: '2026-12-04', asOf: null, audience: 'internal', generatedAt: '2026-12-04T00:00:00.000Z' });
    const schedules = computeSchedules(ctx.snapshot, '2026-12-04');
    const listed = (await r.call('GET', '/plan/projects')).body.data as { id: string; schedule: { finish: string | null; start: string | null; state: string } }[];
    expect(listed.length).toBe(9);
    for (const row of listed) {
      const engine = schedules[row.id];
      expect(row.schedule.finish).toBe(engine?.finish);
      expect(row.schedule.start).toBe(engine?.start);
      expect(row.schedule.state).toBe(engine?.state);
    }
    const order = applyFollows(ctx.snapshot, '2026-12-04', planOrder(ctx.snapshot, '2026-12-04'));
    const rows = (await r.call('GET', '/plan/roadmap')).body.data.rows as Row[];
    const http = rows.filter((row) => row.type === 'project').map((row) => (row.project as { key: string }).key);
    expect(http).toEqual(order.map((id) => String(docs.projects.find((p) => p._id === id)?.key)));
    const load = (await r.call('GET', '/plan/load')).body.data;
    expect(load.rows.length).toBeGreaterThan(0);
    expect(load.team.length).toBe(12);
    for (const key of ['alpha-upgrade', 'beta-migration', 'gamma-hand-over', 'epsilon-data-cleanse']) {
      const id = String(docs.projects.find((p) => p.key === key)?._id);
      for (const date of ['2027-01-15', '2027-02-19', '2027-05-14']) expect((await r.call('GET', `/plan/projects/${key}/finish-by`, { query: { date } })).body.data, `${key} ${date}`).toEqual(finishBy(ctx.snapshot, '2026-12-04', id, date));
    }
  });

  it('S05-1 [api] the roadmap lists the plan projects in plan order, follows applied, with one group heading row before the first project of a group', async () => {
    const r = await fixtureApp('s051');
    const res = await r.call('GET', '/plan/roadmap');
    const rows = res.body.data.rows as Row[];
    expect(rows.filter((row) => row.type === 'project')).toHaveLength(9);
    const headings = rows.filter((row) => row.type === 'group');
    expect(headings.length).toBeGreaterThan(0);
    for (const [i, row] of rows.entries()) if (row.type === 'group') expect(rows[i + 1]?.type).toBe('project');
    expect(headings.map((row) => row.name)).toContain('Platform renewal');
    expect((rows.find((row) => row.type === 'project')?.project as { key: string }).key).toBe('eta-reporting'); // OWN-D24: the group with the earliest start (Data services, Eta 2026-10) first; OWN-D93: inside it by start date, so Eta before Zeta whatever the ranks
  });

  it('S05-2 [api] a variant outside low, mid or high is 422 with the path variant', async () => {
    const r = await fixtureApp('s052');
    for (const op of ['load', 'summary']) {
      const res = await r.call('GET', `/plan/${op}`, { query: { variant: 'max' } });
      expect(res.status, op).toBe(422);
      expect(JSON.stringify(res.body.errors)).toContain('variant');
    }
    expect((await r.call('GET', '/plan/load', { query: { variant: 'high' } })).body.meta.variant).toBe('high');
  });

  it('P05-AC-26 [api] plan.sizing is never an error for an unschedulable project: Kappa lacks start, size and allocation, Sigma size and allocation, Zeta allocation; plan.finishBy without a date is 422 also on a project that has a deadline, and of Zeta 422 project.finish_by_unavailable; the reads write nothing', async () => {
    const r = await fixtureApp('p5c26');
    const stored = async (): Promise<string> => JSON.stringify(await Promise.all(['projects', 'tasks', 'assignments', 'milestones', 'auditLog'].map((name) => r.db.collection(name).find({}).sort({ _id: 1 }).toArray())));
    const before = await stored();
    for (const [ref, missing] of [['kappa-vendor-review', ['start', 'size', 'allocation']], ['restricted-sigma', ['size', 'allocation']], ['zeta-portal-refresh', ['allocation']]] as const) {
      const res = await r.call('GET', `/plan/sizing/${ref}`);
      expect(res.status, ref).toBe(200);
      expect(res.body.data.missing, ref).toEqual(missing);
    }
    // Alpha and Zeta alike: no deadline stands in for the date (OWN-D145)
    for (const ref of ['alpha-upgrade', 'zeta-portal-refresh']) {
      const none = await r.call('GET', `/plan/projects/${ref}/finish-by`);
      expect(none.status, ref).toBe(422);
      expect(none.body.errors[0], ref).toMatchObject({ source: 'query', path: 'date' });
    }
    const zeta = await r.call('GET', '/plan/projects/zeta-portal-refresh/finish-by', { query: { date: '2027-06-30' } });
    expect(zeta.status).toBe(422);
    expect(zeta.body).toMatchObject({ code: 'validation', errors: [{ source: 'path', path: 'projectRef', code: 'project.finish_by_unavailable', message: 'This project has no End date yet: it needs people with an allocation.', params: { reason: 'no_schedule', missing: ['allocation'] } }] });
    expect((await r.call('GET', '/plan/projects/alpha-upgrade/finish-by', { query: { date: '2027-02-19' } })).status).toBe(200);
    expect(await stored()).toBe(before);
  });

  it('S05-5 [api] an unschedulable project (Kappa) is listed with state unscheduled and its missing members, not dropped and not an error', async () => {
    const r = await fixtureApp('s055');
    const kappa = (await r.call('GET', '/plan/projects/kappa-vendor-review')).body.data;
    expect(kappa.schedule.state).toBe('unscheduled');
    expect(kappa.schedule.missing).toEqual(['start', 'size', 'allocation']);
    const summary = (await r.call('GET', '/plan/summary')).body.data;
    expect(summary.counts.schedules.unscheduled).toBeGreaterThanOrEqual(1);
  });

  it('P05-AC-33 [api] Server-Timing (app, db, engine) is present on plan reads in test and development and absent in production', async () => {
    const r = await fixtureApp('p5c33');
    const header = String((await r.call('GET', '/plan/summary')).headers['server-timing']);
    expect(header).toMatch(/^app;dur=\d+(\.\d)?, db;dur=\d+(\.\d)?, engine;dur=\d+(\.\d)?$/);
    const live = String((await r.call('GET', '/health/live')).headers['server-timing'] ?? '');
    expect(live).toMatch(/^app;dur=\d+(\.\d)?$/);
    const db = await createTestDb('p5c33p');
    const prod = await buildTestApp({
      db, resolvePrincipal: headerResolver,
      env: { NODE_ENV: 'production', PP_PUBLIC_BASE_URL: 'https://plan.internal.test', PP_MONGODB_URI: 'mongodb://127.0.0.1:27017/?replicaSet=rs0', PP_MONGODB_USERNAME: 'app_user', PP_MONGODB_PASSWORD: randomBytes(12).toString('hex'), PP_APP_PASSWORD: randomBytes(12).toString('hex'), PP_SESSION_SECRET: 'a'.repeat(48), PP_TRUSTED_PROXY: '10.0.0.2' },
    });
    const response = await prod.app.inject({ method: 'GET', url: '/api/v1/plan/summary', headers: { ...AS_OWNER, host: 'plan.internal.test' } });
    expect(response.headers['server-timing']).toBeUndefined();
    await prod.close();
  });

  it('P05-AC-34 [api] every item a read model returns for a stored entity carries its id and version', async () => {
    const r = await fixtureApp('p5c34');
    const projects = (await r.call('GET', '/plan/projects')).body.data as { id: string; version: number }[];
    for (const row of projects) expect(row).toMatchObject({ id: expect.stringMatching(/^prj_/), version: expect.any(Number) });
    const detail = (await r.call('GET', '/plan/projects/alpha-upgrade')).body.data;
    expect(detail.project).toMatchObject({ id: expect.stringMatching(/^prj_/), version: expect.any(Number) });
    for (const m of detail.milestones) expect(m).toMatchObject({ id: expect.stringMatching(/^mil_/), version: expect.any(Number) });
    for (const t of detail.tasks) expect(t).toMatchObject({ id: expect.stringMatching(/^tsk_/), version: expect.any(Number) });
    for (const p of detail.people) expect(p).toMatchObject({ assignmentId: expect.stringMatching(/^asg_/), assignmentVersion: expect.any(Number) });
    const tracker = (await r.call('GET', '/plan/dependency-tracker')).body.data.groups.flatMap((g: { rows: unknown[] }) => g.rows);
    expect(tracker.length).toBeGreaterThan(0);
    for (const row of tracker) expect(row).toMatchObject({ dependencyId: expect.stringMatching(/^dep_/), dependencyVersion: expect.any(Number) });
    const contributions = (await r.call('GET', '/plan/load')).body.data.contributions.filter((c: { restricted: boolean }) => !c.restricted);
    expect(contributions.length).toBeGreaterThan(0);
    for (const c of contributions) expect(c).toMatchObject({ assignmentId: expect.stringMatching(/^asg_/), assignmentVersion: expect.any(Number) });
    const notes = (await r.call('GET', '/plan/schedule-notes')).body.data.notes;
    expect(notes.length).toBeGreaterThan(0);
    for (const n of notes) expect(n.entity).toMatchObject({ type: expect.any(String), id: expect.any(String), version: expect.any(Number) });
    const roadmap = (await r.call('GET', '/plan/roadmap')).body.data.rows as Row[];
    for (const row of roadmap) if (row.type === 'project') expect(row.project).toMatchObject({ id: expect.stringMatching(/^prj_/), version: expect.any(Number) });
  });

  it('R1BF-5 [api] kinds=team,placeholder (the Load checkbox, UI-460) drops the row of a person of another kind and nothing else: team and teamAvailableDays still sum every row (BR-LOAD-8)', async () => {
    const r = await fixtureApp('r1bf5');
    const all = (await r.call('GET', '/plan/load')).body.data;
    const rowIds = (all.rows as { personId: string }[]).map((row) => row.personId);
    expect(rowIds.length).toBeGreaterThan(1);
    // on the fixture every allocated person is a team member: the filter keeps every row (the "no visible effect" case)
    const same = (await r.call('GET', '/plan/load', { query: { kinds: 'team,placeholder' } })).body.data;
    expect((same.rows as { personId: string }[]).map((row) => row.personId)).toEqual(rowIds);
    // a person of another kind (a consultant; a stakeholder has no row at all, OWN-D122): only that row goes, in both directions
    const outsider = rowIds[0] as string;
    await r.db.collection('people').updateOne({ _id: outsider as never }, { $set: { kind: 'consultant' } });
    const filtered = (await r.call('GET', '/plan/load', { query: { kinds: 'team,placeholder' } })).body.data;
    expect((filtered.rows as { personId: string }[]).map((row) => row.personId)).toEqual(rowIds.slice(1));
    const onlyConsultants = (await r.call('GET', '/plan/load', { query: { kinds: 'consultant' } })).body.data;
    expect((onlyConsultants.rows as { personId: string }[]).map((row) => row.personId)).toEqual([outsider]);
    const unfiltered = (await r.call('GET', '/plan/load')).body.data;
    expect((unfiltered.rows as unknown[]).length).toBe(rowIds.length);
    expect(filtered.team).toEqual(unfiltered.team);
    expect(filtered.teamAvailableDays).toEqual(unfiltered.teamAvailableDays);
    expect((await r.call('GET', '/plan/load', { query: { kinds: 'wizard' } })).status).toBe(422);
  });

  it('P05-AC-36 [api] a filter narrows the rows and never changes a number: the schedules, the load and the notes of a kept project equal the unfiltered ones, and the tracker notes are computed before filtering', async () => {
    const r = await fixtureApp('p5c36');
    const all = (await r.call('GET', '/plan/projects')).body.data as { key: string; schedule: unknown; groupId: string | null }[];
    const some = (await r.call('GET', '/plan/projects', { query: { q: 'Alpha' } })).body.data as { key: string; schedule: unknown }[];
    expect(some.length).toBeGreaterThan(0);
    expect(some.length).toBeLessThan(all.length);
    for (const row of some) expect(row.schedule).toEqual(all.find((p) => p.key === row.key)?.schedule);
    const loadAll = (await r.call('GET', '/plan/load')).body.data;
    const loadFiltered = (await r.call('GET', '/plan/load', { query: { q: 'Alpha' } })).body.data;
    // the load view narrows to the kept projects (BR-LOAD view); each contribution it keeps is the unfiltered one, to the digit
    expect(loadFiltered.teamAvailableDays).toEqual(loadAll.teamAvailableDays);
    type Contribution = { rowKey: string; ym: string; projectId: string | null; allocated?: number; days?: number };
    const contributionKey = (c: Contribution) => `${c.rowKey}|${c.ym}|${c.projectId}`;
    expect(loadFiltered.contributions.length).toBeGreaterThan(0);
    expect(loadFiltered.contributions.length).toBeLessThan(loadAll.contributions.length);
    for (const c of loadFiltered.contributions as Contribution[]) expect(c).toEqual((loadAll.contributions as Contribution[]).find((x) => contributionKey(x) === contributionKey(c)));
    const notesAll = (await r.call('GET', '/plan/schedule-notes')).body.data;
    const alphaId = String((await r.db.collection('projects').findOne({ key: 'alpha-upgrade' }))?._id);
    const alphaOnly = (await r.call('GET', '/plan/schedule-notes', { query: { projectId: alphaId } })).body.data;
    type Note = { key: string; projectId: string | null };
    expect(alphaOnly.notes.length).toBeLessThan(notesAll.notes.length);
    expect((alphaOnly.notes as Note[]).filter((n) => n.projectId === alphaId)).toEqual((notesAll.notes as Note[]).filter((n) => n.projectId === alphaId));
    for (const note of alphaOnly.notes as Note[]) expect(note).toEqual((notesAll.notes as Note[]).find((x) => x.key === note.key));
    const trackerAll = (await r.call('GET', '/plan/dependency-tracker')).body.data;
    const trackerOne = (await r.call('GET', '/plan/dependency-tracker', { query: { projectId: alphaId } })).body.data;
    const rowsOf = (data: { groups: { rows: { dependencyId: string; notes: unknown; close: unknown }[] }[] }) => data.groups.flatMap((g) => g.rows);
    for (const row of rowsOf(trackerOne)) expect(row).toEqual(rowsOf(trackerAll).find((x) => x.dependencyId === row.dependencyId));
  });

  it('the viewer and a planner without access see restricted projects as "Other work" and "Restricted project", with dates and sizes intact (BR-GEN-7, P5b-SI-2)', async () => {
    const r = await fixtureApp('p5cred');
    const sigmaId = String((await r.db.collection('projects').findOne({ key: 'restricted-sigma' }))?._id);
    const owner = (await r.call('GET', '/plan/projects')).body.data as { key: string; displayName: string }[];
    expect(owner.find((p) => p.key === 'restricted-sigma')?.displayName).not.toMatch(/Other work|Restricted project/);
    const viewer = await r.call('GET', '/plan/roadmap', { headers: AS_VIEWER });
    expect(viewer.status).toBe(200);
    const planner = await r.call('GET', '/plan/roadmap', { headers: asPlanner([]) });
    expect(JSON.stringify(viewer.body)).not.toContain('Sigma');
    expect(JSON.stringify(planner.body)).not.toContain('Sigma');
    const seen = await r.call('GET', '/plan/roadmap', { headers: asPlanner([sigmaId]) });
    expect(JSON.stringify(seen.body)).toContain('Sigma');
    const loadViewer = (await r.call('GET', '/plan/load', { headers: AS_VIEWER })).body.data;
    const loadOwner = (await r.call('GET', '/plan/load')).body.data;
    // the same totals; the order of the additions differs (the viewer's restricted work is one "Other work" row), so compare to the float rounding, not bit for bit
    expect(loadViewer.team).toHaveLength(loadOwner.team.length);
    for (const [index, value] of (loadOwner.team as number[]).entries()) expect(loadViewer.team[index]).toBeCloseTo(value, 6);
  });
});
