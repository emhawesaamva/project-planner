import { afterAll, describe, expect, it } from 'vitest';
import { computeLoad, computeSchedules, finishChanges } from '@pp/engine';
import { dropTestDbs } from '../support/testdb.ts';
import { fixtureApp } from '../support/projects.ts';
import { loadPlanDocs } from '../../src/services/plan/data.ts';
import { buildContext } from '../../src/services/plan/context.ts';
import { OWNER_PRINCIPAL } from '../support/test-app.ts';
import type { Ref } from '../support/ref.ts';

afterAll(dropTestDbs);

// Worksheet: docs/golden/p5c-impact.md (QA-208 values; the owner reviews them, P05-AC-30)
const preview = (r: Ref, operations: unknown[]) => r.call('POST', '/changes/preview', { body: { operations, reason: 'Preview the impact.' } });
const person = async (r: Ref, name: string): Promise<{ id: string; version: number; capacity: unknown[] }> => {
  const doc = await r.db.collection('people').findOne({ name });
  return { id: String(doc?._id), version: Number(doc?.version), capacity: (doc?.capacity as unknown[]) ?? [] };
};
const milestone = async (r: Ref, projectKey: string, number: number): Promise<{ id: string; version: number }> => {
  const project = await r.db.collection('projects').findOne({ key: projectKey });
  const doc = await r.db.collection('milestones').findOne({ projectId: project?._id as never, number });
  return { id: String(doc?._id), version: Number(doc?.version) };
};
const stored = async (r: Ref): Promise<string> => {
  const parts = await Promise.all(['people', 'projects', 'milestones', 'settings', 'auditLog', 'changeSets'].map(async (name) => JSON.stringify(await r.db.collection(name).find({}).sort({ _id: 1 }).toArray())));
  return parts.join('|');
};
const SIZE_BANDS = (s: number) => [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: s }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }];

describe('changes.preview impact (P5c)', () => {
  it('P05-AC-32 [api] changes.preview carries impact: the Epsilon milestone move drops its on_weekend note; the Avery availability row moves only Alpha and four load cells (OWN-D38: the load stops where the work ends, so a milestone that only holds the End date moves no load cell); a sizeBands change lists Alpha S to M; a loadBands change lists band-only cells; a preview writes nothing; the impact equals the engine', async () => {
    const r = await fixtureApp('p5imp');
    const before = await stored(r);

    // moving Epsilon milestone 2 from Saturday 2027-05-08 to Monday 2027-05-10 removes its milestone.on_weekend note
    // (OWN-D37: the leg used to move Beta milestone 2 out of a person clash; a milestone has no owner, so there is no clash note)
    const beta = await milestone(r, 'epsilon-data-cleanse', 2);
    const moved = await preview(r, [{ op: 'update', entity: 'milestones', id: beta.id, expectedVersion: beta.version, data: { date: '2027-05-10' } }]);
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const impact = moved.body.data.impact;
    expect(impact.finishChanges.map((change: { projectKey: string; before: string; after: string }) => `${change.projectKey}:${change.before}>${change.after}`)).toEqual(['epsilon-data-cleanse:2027-05-08>2027-05-10']); // the milestone holds Epsilon's End date
    expect(impact.scheduleNotes.added).toEqual([]);
    expect(impact.scheduleNotes.removed.map((note: { code: string; projectKey: string }) => `${note.code}:${note.projectKey}`).sort()).toEqual(['milestone.on_weekend:epsilon-data-cleanse']);
    expect(impact.scheduleNotes.before - impact.scheduleNotes.after).toBe(1);
    // OWN-D38: Epsilon's 7 remaining days at 0.25 a day are done on 2027-01-14; the milestone only holds the End date, so moving it moves no load cell
    // (before OWN-D38 Devon's May cell rose by one more day at 25%)
    expect(impact.load.changedCells).toEqual([]);
    expect(impact.projectWork).toEqual([]);
    expect(impact.sizeBandChanges).toEqual([]);
    expect(impact.health.before).toHaveProperty('schedulable');
    expect(impact.health.before).not.toHaveProperty('owners'); // OWN-D37
    expect(impact.health.before).not.toHaveProperty('near_dates');
    expect(Object.keys(impact.dependencyTracker.after).sort()).toEqual(['done', 'later', 'noOwner', 'nodate', 'open', 'overdue', 'rows', 'soon']);

    // the availability row Avery 2027-01-15 -> 60 moves Alpha's End date 2027-02-25 -> 2027-03-03 and four load cells (QA-208)
    const avery = await person(r, 'Avery');
    const capacity = await preview(r, [{ op: 'update', entity: 'people', id: avery.id, expectedVersion: avery.version, data: { capacity: [...avery.capacity, { from: '2027-01-15', percent: 60, note: null }] } }]);
    expect(capacity.status).toBe(200);
    const alpha = String((await r.db.collection('projects').findOne({ key: 'alpha-upgrade' }))?._id);
    expect(capacity.body.data.impact.finishChanges).toEqual([{ projectId: alpha, projectKey: 'alpha-upgrade', before: '2027-02-25', after: '2027-03-03', hadSchedule: true, hasSchedule: true }]);
    const cells = capacity.body.data.impact.load.changedCells as { name: string; ym: string; before: number; after: number }[];
    expect(cells.map((c) => `${c.name} ${c.ym}`).sort()).toEqual(['Avery 2027-02', 'Avery 2027-03', 'Blake 2027-02', 'Blake 2027-03']);
    const cell = (name: string, ym: string) => cells.find((c) => c.name === name && c.ym === ym) as { before: number; after: number };
    // OWN-D38: before, Alpha's 10 days at 0.56 a day are 17 full days and 6/7 of the 18th (02-25; OWN-D99: February has 19 working days): Avery 50 x 17 6/7 / 19 = 46.992481, Blake 20 x 17 6/7 / 19 = 18.796992.
    // After, the rate is 0.30 + 0.16 = 0.46: 21 full days and 17/23 of the 22nd (03-03): February is the plain 50 and 20 (19 full days);
    // March is 2 17/23 days of 23 working days: Avery 50 x 2.739130 / 23 = 5.954631, Blake 20 x 2.739130 / 23 = 2.381853
    // (before OWN-D38: 45 -> 50 and 0 -> 4.3478; 18 -> 20 and 0 -> 1.7391)
    const alphaDays = 18 - 1 / 7;
    const marchDays = 3 - 6 / 23;
    expect(cell('Avery', '2027-02').before).toBeCloseTo((50 * alphaDays) / 19, 9);
    expect(cell('Avery', '2027-02').after).toBeCloseTo(50, 9);
    expect(cell('Avery', '2027-03').before).toBe(0);
    expect(cell('Avery', '2027-03').after).toBeCloseTo((50 * marchDays) / 23, 9);
    expect(cell('Blake', '2027-02').before).toBeCloseTo((20 * alphaDays) / 19, 9);
    expect(cell('Blake', '2027-02').after).toBeCloseTo(20, 9);
    expect(cell('Blake', '2027-03').after).toBeCloseTo((20 * marchDays) / 23, 9);

    // the impact equals the in-process engine on the same documents (F5)
    const docs = await loadPlanDocs(OWNER_PRINCIPAL.access, r.db);
    const ctx = buildContext(docs, { access: OWNER_PRINCIPAL.access, today: '2026-12-04', asOf: null, audience: 'internal', generatedAt: '2026-12-04T00:00:00.000Z' });
    const changedPeople = docs.people.map((p) => (p._id === avery.id ? { ...p, capacity: [...(p.capacity as unknown[]), { from: '2027-01-15', percent: 60, note: null }] } : p));
    const afterCtx = buildContext({ ...docs, people: changedPeople }, { access: OWNER_PRINCIPAL.access, today: '2026-12-04', asOf: null, audience: 'internal', generatedAt: '2026-12-04T00:00:00.000Z' });
    const [was, now] = [computeSchedules(ctx.snapshot, '2026-12-04'), computeSchedules(afterCtx.snapshot, '2026-12-04')];
    const engineSays = finishChanges(was, now).map((c) => ({ ...c, projectKey: 'alpha-upgrade', hadSchedule: was[c.projectId]?.state === 'scheduled', hasSchedule: now[c.projectId]?.state === 'scheduled' })); // OWN-D169
    expect(engineSays).toEqual(capacity.body.data.impact.finishChanges);
    const engineAfter = computeLoad(afterCtx.snapshot, '2026-12-04', { fromMonth: '2026-12', toMonth: '2027-11' });
    expect(engineAfter.rows.find((row) => row.name === 'Avery')?.allocated[3]).toBeCloseTo(cell('Avery', '2027-03').after, 9);

    // lowering the S bound from 15 to 9 days lists Alpha (10 days) as S -> M (API-188, ruling Q6)
    const settings = await r.db.collection('settings').findOne({});
    const sizes = await preview(r, [{ op: 'update', entity: 'settings', id: 'settings', expectedVersion: settings?.version, data: { sizeBands: SIZE_BANDS(9) } }]);
    expect(sizes.status, JSON.stringify(sizes.body)).toBe(200);
    expect(sizes.body.data.valid).toBe(true);
    expect(sizes.body.data.records[0].changes.map((c: { path: string }) => c.path)).toEqual(expect.arrayContaining([expect.stringContaining('sizeBands')]));
    expect(sizes.body.data.impact.sizeBandChanges).toContainEqual({ projectId: alpha, projectKey: 'alpha-upgrade', before: 'S', after: 'M' });
    expect(sizes.body.data.impact.finishChanges).toEqual([]);

    // a loadBands change lists every cell whose band changes even though its percentage does not (delta 0)
    const bands = await preview(r, [{ op: 'update', entity: 'settings', id: 'settings', expectedVersion: settings?.version, data: { loadBands: [0.4, 0.5, 0.6, 0.8, 1.2] } }]);
    expect(bands.status, JSON.stringify(bands.body)).toBe(200);
    const bandCells = bands.body.data.impact.load.changedCells as { delta: number; bandBefore: string; bandAfter: string }[];
    expect(bandCells.length).toBeGreaterThan(0);
    for (const c of bandCells) { expect(c.delta).toBe(0); expect(c.bandBefore).not.toBe(c.bandAfter); }
    expect(bandCells.map((c) => c.bandAfter)).toContain('under'); // OWN-D72: Devon's December, 47.8%

    // a preview writes nothing: no audit record, no version bump, no change set
    expect(await stored(r)).toBe(before);
    // an invalid change set has no impact
    const invalid = await preview(r, [{ op: 'create', entity: 'projects', data: { key: 'alpha-upgrade', title: 'Duplicate key' } }]);
    expect(invalid.status, JSON.stringify(invalid.body)).toBe(200);
    expect(invalid.body.data.valid).toBe(false);
    expect(invalid.body.data.impact).toBeNull();
  }, 120_000);
});
