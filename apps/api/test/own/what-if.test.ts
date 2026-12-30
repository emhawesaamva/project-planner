// R3-WHATIF (OWN-D138, OWN-D144): what the What if screen reads and writes: one `changes.preview` with the new start of several projects, and the same
// operations as one `changes.apply`. The preview writes nothing; one undo puts every start back. Synthetic data only. Today is 2026-12-04.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

const REASON = 'A start date for a test.';
interface Cell { personId: string; ym: string; before: number; after: number; overBefore: boolean; overAfter: boolean }
interface LoadRow { personId: string; allocated: number[]; over: boolean[]; workDays: number[]; assigned: boolean[] }
interface Line { rowKey: string; ym: string; assignmentId: string; projectId: string; projectKey?: string; label?: string; activeDays?: number; allocated?: number; workDays?: number; weekdays?: number; availableWeekdays?: number; noSchedule?: boolean; pausedDays?: number; doneDays?: number }
interface Plan { months: { ym: string }[]; rows: LoadRow[]; contributions: Line[]; pauses: Line[] }
interface LoadAfter { projects: { projectId: string; projectKey: string; label: string }[]; cells: { rowKey: string; ym: string; weekdays: number; availableWeekdays: number; allocated: number; workDays: number; assigned: boolean; over: boolean; lines: Omit<Line, 'rowKey' | 'ym'>[]; pauses: Omit<Line, 'rowKey' | 'ym'>[]; gone: string[]; pausesGone: string[] }[] }

const ok = async (call: Promise<{ status: number; body: { data: unknown } }>, status = 201) => { const made = await call; expect(made.status, JSON.stringify(made.body)).toBe(status); return made.body.data as never; };
const loadOf = async (r: Ref): Promise<Plan> => (await r.call('GET', '/plan/load')).body.data as Plan;
const stored = async (r: Ref): Promise<string> => JSON.stringify(await Promise.all(['projects', 'milestones', 'dependencies', 'auditLog', 'changeSets'].map((name) => r.db.collection(name).find({}).sort({ _id: 1 }).toArray())));

describe('several start dates in one preview (R3-WHATIF)', () => {
  it('OWN-D144-AC-02 [api] the preview of two new starts gives every End date and each load cell with whether it is over-allocated before and after, equal to `plan.load` once they are applied; it writes nothing; a needed-by date set to the date of a moved milestone follows it, and a project that waits for a moved one keeps its End date and its dependency as they were; one undo restores all', async () => {
    const r = await refApp({ label: 'own144' });
    try {
      const person = async (name: string, kind: string): Promise<{ id: string }> => ok(r.call('POST', '/people', { body: { name, kind, capacity: [{ from: '2026-12-01', percent: 100 }] } }));
      const [avery, morgan] = [await person('Avery', 'team'), await person('Morgan', 'project-manager')];
      // one after the other: nobody is over 110 % until the second starts in the months of the first
      const first = await makeProject(r, { startDate: '2027-01-04', sizeDays: 28 });
      const second = await makeProject(r, { startDate: '2027-05-03', sizeDays: 28 });
      const waiting = await makeProject(r, { startDate: '2027-01-04', sizeDays: 10 });
      for (const project of [first, second]) for (const one of [avery, morgan]) await ok(r.call('POST', `/projects/${project.key}/assignments`, { body: { personId: one.id, allocationPercent: 70 } }));
      const third = await person('Blake', 'team');
      await ok(r.call('POST', `/projects/${waiting.key}/assignments`, { body: { personId: third.id, allocationPercent: 50 } }));
      const milestone: { id: string } = await ok(r.call('POST', `/projects/${second.key}/milestones`, { body: { name: 'Handed over', date: '2027-05-17' } }));
      const hers: { id: string } = await ok(r.call('POST', `/projects/${waiting.key}/dependencies`, { body: { type: 'project', title: 'The hand-over', target: { projectId: second.id, milestoneId: milestone.id }, needBy: '2027-05-17' } }));
      const own: { id: string } = await ok(r.call('POST', `/projects/${second.key}/dependencies`, { body: { type: 'decision', title: 'The sign-off', milestoneId: milestone.id, needBy: '2027-05-17' } }));

      const versionOf = async (key: string): Promise<number> => ((await r.call('GET', `/projects/${key}`)).body.data as { version: number }).version;
      const operations = [
        { op: 'update', entity: 'projects', id: first.id, expectedVersion: await versionOf(first.key), data: { startDate: '2027-01-11' } },
        { op: 'update', entity: 'projects', id: second.id, expectedVersion: await versionOf(second.key), data: { startDate: '2027-01-04' } },
      ];
      const was = await stored(r);
      const loadBefore = await loadOf(r);
      const preview = await r.call('POST', '/changes/preview', { body: { operations } });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body.data.valid).toBe(true);
      expect(preview.body.data.impact).not.toHaveProperty('loadAfter'); // owner 2026-12-30: only when asked for
      const whole = await r.call('POST', '/changes/preview', { query: { expand: 'load' }, body: { operations } });
      expect(whole.status, JSON.stringify(whole.body)).toBe(200);
      const { loadAfter, ...rest } = whole.body.data.impact as Record<string, unknown>;
      expect(rest).toEqual(preview.body.data.impact);
      expect((await r.call('POST', '/changes/preview', { query: { expand: 'all' }, body: { operations } })).status).toBe(422);
      expect(await stored(r)).toBe(was);

      const ends = preview.body.data.impact.finishChanges as { projectKey: string; before: string; after: string }[];
      expect(ends.map((change) => change.projectKey).sort()).toEqual([first.key, second.key].sort()); // BR-FINISH-12: an End date comes from the project's own record, so the one that waits keeps its own
      const effects = preview.body.data.sideEffects as { entity: string; id: string; field: string; before: string; after: string }[];
      const needs = effects.filter((effect) => effect.field === 'needBy');
      expect(needs).toEqual([expect.objectContaining({ entity: 'dependencies', id: own.id, before: '2027-05-17' })]);
      expect(needs[0]?.after).toBe(effects.find((effect) => effect.id === milestone.id && effect.field === 'date')?.after);
      expect(JSON.stringify(preview.body.data)).not.toContain(hers.id); // nothing in the answer says that another project waits for the moved one
      const cells = preview.body.data.impact.load.changedCells as Cell[];
      const january = (id: string) => cells.find((cell) => cell.personId === id && cell.ym === '2027-01');
      expect(january(avery.id)).toMatchObject({ overBefore: false, overAfter: true });
      expect(january(avery.id)?.after).toBeGreaterThan(110.05);
      expect(january(morgan.id)?.after).toBeGreaterThan(110.05); // the same work, never over-allocated (OWN-D73)
      expect(january(morgan.id)).toMatchObject({ overBefore: false, overAfter: false });

      const applied = await r.call('POST', '/changes', { token: true, body: { reason: REASON, operations } });
      expect(applied.status, JSON.stringify(applied.body)).toBe(201);
      const plan = await loadOf(r);
      // the load of before with the cells the preview named is the load of the plan once applied: every line, every pause and every figure, but for the versions the save moved on
      const { projects, cells: changed } = loadAfter as LoadAfter;
      const cellOf = (one: { rowKey: string; ym: string }) => changed.find((cell) => cell.rowKey === one.rowKey && cell.ym === one.ym);
      const named = (projectId: string) => projects.find((one) => one.projectId === projectId) as { projectKey: string; label: string };
      const read = (rows: Line[]) => rows.map((one) => ({ rowKey: one.rowKey, ym: one.ym, assignmentId: one.assignmentId, projectId: one.projectId, projectKey: one.projectKey, label: one.label, activeDays: one.activeDays, allocated: one.allocated, workDays: one.workDays, weekdays: one.weekdays, availableWeekdays: one.availableWeekdays, noSchedule: one.noSchedule, pausedDays: one.pausedDays, doneDays: one.doneDays }))
        .sort((x, y) => `${x.rowKey}|${x.ym}|${x.assignmentId}`.localeCompare(`${y.rowKey}|${y.ym}|${y.assignmentId}`));
      const kept = loadBefore.contributions.filter((one) => { const cell = cellOf(one); return !cell || !(cell.gone.includes(one.assignmentId) || cell.lines.some((line) => line.assignmentId === one.assignmentId)); });
      const put = changed.flatMap((cell) => cell.lines.map((line) => ({ ...line, ...named(line.projectId), weekdays: cell.weekdays, availableWeekdays: cell.availableWeekdays, rowKey: cell.rowKey, ym: cell.ym })));
      expect(read([...kept, ...put])).toEqual(read(plan.contributions));
      expect(read([...loadBefore.pauses.filter((one) => { const cell = cellOf(one); return !cell || !(cell.pausesGone.includes(one.assignmentId) || cell.pauses.some((pause) => pause.assignmentId === one.assignmentId)); }), ...changed.flatMap((cell) => cell.pauses.map((pause) => ({ ...pause, ...named(pause.projectId), rowKey: cell.rowKey, ym: cell.ym })))])).toEqual(read(plan.pauses));
      for (const row of plan.rows) {
        const was = loadBefore.rows.find((one) => one.personId === row.personId) as LoadRow;
        for (const [index, { ym }] of plan.months.entries()) {
          const cell = cellOf({ rowKey: row.personId, ym });
          expect([row.allocated[index], row.over[index], row.workDays[index], row.assigned[index]], `${row.personId} ${ym}`).toEqual(cell ? [cell.allocated, cell.over, cell.workDays, cell.assigned] : [was.allocated[index], was.over[index], was.workDays[index], was.assigned[index]]);
        }
      }
      expect(changed.some((cell) => cell.gone.length > 0)).toBe(true); // the second leaves May
      expect(changed.some((cell) => cell.rowKey === third.id)).toBe(false); // nothing of theirs changes, so nothing of theirs is sent
      expect(new Set(projects.map((one) => one.projectId))).toEqual(new Set([first.id, second.id])); // each named once
      expect(projects).toHaveLength(2);
      const at = (load: Plan, cell: Cell) => ({ row: load.rows.find((row) => row.personId === cell.personId) as LoadRow, month: load.months.findIndex((month) => month.ym === cell.ym) });
      for (const cell of cells) {
        const [before, after] = [at(loadBefore, cell), at(plan, cell)];
        expect(before.row.allocated[before.month], cell.ym).toBeCloseTo(cell.before, 9);
        expect(before.row.over[before.month], cell.ym).toBe(cell.overBefore);
        expect(after.row.allocated[after.month], cell.ym).toBeCloseTo(cell.after, 9);
        expect(after.row.over[after.month], cell.ym).toBe(cell.overAfter);
      }
      const rows = (await r.call('GET', '/plan/projects')).body.data as { key: string; schedule: { finish: string } }[];
      for (const end of ends) expect(rows.find((row) => row.key === end.projectKey)?.schedule.finish).toBe(end.after);

      const undone = await r.call('POST', `/changes/${applied.body.changeSetId}/undo`, { body: {} });
      expect(undone.status, JSON.stringify(undone.body)).toBe(201);
      const starts = (await r.call('GET', '/plan/projects')).body.data as { key: string; startDate: string }[];
      expect(starts.filter((row) => [first.key, second.key].includes(row.key)).map((row) => row.startDate).sort()).toEqual(['2027-01-04', '2027-05-03']);
    } finally {
      await r.close();
    }
  }, 60_000);
});
