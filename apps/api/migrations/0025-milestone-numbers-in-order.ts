// 0025 (OWN-D85, 2026-12-22): a milestone's stored `number` becomes the number people see and the order of the project's milestones.
//  - schema(): re-applies the validator of `baselines` from the final set `VALIDATORS`: a new snapshot carries the optional mark `milestoneNumbers: 'stored'`. It refuses
//    nothing it accepted before.
//  - up(): for every project, soft-deleted ones too, each milestone's `number` becomes the number the screens showed until now: its position by date, undated last, ties by the
//    number stored then and then the id. So nothing a person sees changes. The project's counter becomes N + 1. A deadline has no number (null), as before.
//    Milestones are deleted for good, never soft-deleted, so there are no hidden rows to number; a deleted project is numbered so that it is right when it is restored.
//    The unique index (projectId, number > 0) stays: the numbers that change are first set to null, then written.
//    No `version`, `updatedAt` or audit write (a schema migration, not a user change)..
//    Idempotent: once its record is there it changes nothing, so a repeat by hand can never put the numbers people have since chosen back in date order.
//  - Left alone: `auditLog` and `changeSets` (history; an undo works the numbers out again), `baselines` documents (immutable; one without the mark is read by date).
//  - The rule is a copy of the one that was in @pp/engine until OWN-D85 on purpose: an applied script never changes.
import { VALIDATORS } from '@pp/schema';
import { applyValidators } from '../src/db/setup.ts';
import type { MigrationModule } from '../src/db/migrations.ts';

interface MilestoneRow { _id: string; projectId: string; number: number | null; date: string | null }
const LAST = Number.MAX_SAFE_INTEGER;
const text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const asShown = (a: MilestoneRow, b: MilestoneRow): number =>
  (a.date === null ? 1 : 0) - (b.date === null ? 1 : 0) || text(a.date ?? '', b.date ?? '') || (a.number ?? LAST) - (b.number ?? LAST) || text(a._id, b._id);

const migration: MigrationModule = {
  id: '0025-milestone-numbers-in-order',
  description: 'milestones: the stored number is the one shown and the order, 1 to N in each project; baselines validator re-applied (OWN-D85)',

  async schema({ db, log }) {
    const { baselines } = VALIDATORS;
    if (!baselines) throw new Error('0025: the baselines schema is missing from VALIDATORS');
    await applyValidators(db, { baselines });
    log('validators re-applied (OWN-D85): baselines');
  },

  async up({ db, session, log }) {
    if (await db.collection<{ _id: string }>('migrations').findOne({ _id: '0025-milestone-numbers-in-order' }, { session })) {
      log('milestones: the numbers are already the order, nothing changed');
      return;
    }
    const milestones = db.collection<MilestoneRow>('milestones');
    const projects = db.collection<{ _id: string; key: string; nextMilestoneNumber: number }>('projects');
    const byProject = new Map<string, MilestoneRow[]>();
    for (const row of await milestones.find({ kind: 'milestone' } as never, { session, projection: { projectId: 1, number: 1, date: 1 } }).toArray()) byProject.set(row.projectId, [...(byProject.get(row.projectId) ?? []), row]);
    let changedTotal = 0;
    for (const project of await projects.find({}, { session, projection: { key: 1, nextMilestoneNumber: 1 }, sort: { key: 1 } }).toArray()) {
      const rows = (byProject.get(project._id) ?? []).sort(asShown);
      const changes = rows.map((row, index) => ({ row, number: index + 1 })).filter(({ row, number }) => row.number !== number);
      if (changes.length > 0) {
        await milestones.updateMany({ _id: { $in: changes.map(({ row }) => row._id) } }, { $set: { number: null } }, { session });
        for (const { row, number } of changes) await milestones.updateOne({ _id: row._id }, { $set: { number } }, { session });
      }
      const counter = rows.length + 1;
      if (project.nextMilestoneNumber !== counter) await projects.updateOne({ _id: project._id }, { $set: { nextMilestoneNumber: counter } }, { session });
      changedTotal += changes.length;
      if (rows.length > 0) log(`project ${project.key}: ${changes.length} of ${rows.length} milestone numbers changed, the next is ${counter}`);
    }
    log(`milestones: ${changedTotal} numbers changed`);
  },
};

export const { id, description, schema, up } = migration;
