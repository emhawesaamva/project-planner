// 0026 (OWN-D109, 2026-12-26): the task field `basis` (how the days were worked out) is removed from the product, and its text is deleted everywhere it was stored.
//  - schema(): re-applies the validators of `tasks` (refuses `basis`) and `baselines` (a snapshot embeds tasks) from the final set `VALIDATORS`.
//  - up(): unlike 0017 and 0018, which left the history alone, this one purges it: the owner wants the data gone, and chose to delete it without a copy. It removes the field from
//      tasks            every task, those of soft-deleted projects too;
//      baselines        the tasks inside each snapshot;
//      auditLog         the `/basis` item of a task's diff, `basis` in the whole-document image of a created or deleted task, and in the whole snapshot that the record of a
//                       created or deleted baseline carries;
//      changeSets       the stored operations on tasks;
//      changeFeed       the name `/basis` in the changed paths of a task (the feed holds no values);
//      idempotencyKeys  the stored answers (kept for 24 hours), scrubbed and not deleted, so that a retry still replays and never writes twice.
//    A change that touched nothing but `basis` keeps the name of the field with both values null: a diff is never empty, and undo and redo refuse such a change set as
//    `nothing_to_undo` / `nothing_to_redo` (`LEGACY_TASK_KEYS`).
//    No `version`, `updatedAt` or audit write (a schema migration, not a user change). Idempotent: every filter matches only what still carries the field.
//  - Out of its reach: database backups taken before it still hold the text.
import { VALIDATORS } from '@pp/schema';
import type { ClientSession, Db } from 'mongodb';
import { applyValidators } from '../src/db/setup.ts';
import type { MigrationModule } from '../src/db/migrations.ts';

type Json = Record<string, unknown>;
const EXISTS = { $exists: true };
const isObject = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A stored answer without the field: the member `basis` at any depth (only a task has one) and any diff item on `/basis`. */
function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((item) => !(isObject(item) && item.path === '/basis')).map(scrub);
  if (!isObject(value) || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'basis').map(([key, inner]) => [key, scrub(inner)]));
}

async function purgeAudit(db: Db, session: ClientSession): Promise<number> {
  const audit = db.collection('auditLog');
  let changed = 0;
  const update = async (filter: Json, change: Json, arrayFilters?: Json[]): Promise<void> => {
    changed += (await audit.updateMany(filter, change, { session, ...(arrayFilters ? { arrayFilters } : {}) })).modifiedCount;
  };
  // a task's field diff: the item goes; the only item of a diff stays, without its values
  await update({ entityType: 'tasks', 'diff.path': '/basis', 'diff.1': EXISTS }, { $pull: { diff: { path: '/basis' } } });
  await update(
    // `$elemMatch`, not `diff.0.after`: MongoDB also reads `0` as a member name there, so `$ne: null` on such a path never matches
    { entityType: 'tasks', diff: { $size: 1, $elemMatch: { path: '/basis', $or: [{ before: { $ne: null } }, { after: { $ne: null } }] } } },
    { $set: { 'diff.0.before': null, 'diff.0.after': null } },
  );
  for (const side of ['before', 'after']) {
    // the whole task (created, deleted), and the whole baseline document (created, deleted)
    await update({ entityType: 'tasks', [`diff.${side}.basis`]: EXISTS }, { $unset: { [`diff.$[item].${side}.basis`]: '' } }, [{ [`item.${side}.basis`]: EXISTS }]);
    await update(
      { entityType: 'baselines', [`diff.${side}.plan.projects.tasks.basis`]: EXISTS },
      { $unset: { [`diff.$[item].${side}.plan.projects.$[].tasks.$[].basis`]: '' } },
      [{ [`item.${side}.plan.projects.tasks.basis`]: EXISTS }],
    );
  }
  return changed;
}

async function purgeOperations(db: Db, session: ClientSession): Promise<number> {
  const sets = db.collection<{ _id: string; operations: { entity: string; data?: Json }[] }>('changeSets');
  let changed = 0;
  const found = await sets.find({ operations: { $elemMatch: { entity: 'tasks', 'data.basis': EXISTS } } } as never, { session, projection: { operations: 1 } }).toArray();
  for (const doc of found) {
    const $unset: Json = {};
    const $set: Json = {};
    doc.operations.forEach((operation, index) => {
      const { data } = operation;
      if (operation.entity !== 'tasks' || !data || !('basis' in data)) return;
      if (Object.keys(data).length > 1) $unset[`operations.${index}.data.basis`] = '';
      else if (data.basis !== null) $set[`operations.${index}.data.basis`] = null;
    });
    const change = { ...(Object.keys($unset).length > 0 ? { $unset } : {}), ...(Object.keys($set).length > 0 ? { $set } : {}) };
    if (Object.keys(change).length > 0) changed += (await sets.updateOne({ _id: doc._id }, change as never, { session })).modifiedCount;
  }
  return changed;
}

async function purgeAnswers(db: Db, session: ClientSession): Promise<number> {
  const keys = db.collection<{ _id: string; responseBody: unknown }>('idempotencyKeys');
  let changed = 0;
  for (const doc of await keys.find({ responseBody: { $ne: null } }, { session, projection: { responseBody: 1 } }).toArray()) {
    const responseBody = scrub(doc.responseBody);
    if (JSON.stringify(responseBody) !== JSON.stringify(doc.responseBody)) changed += (await keys.updateOne({ _id: doc._id }, { $set: { responseBody } }, { session })).modifiedCount;
  }
  return changed;
}

const migration: MigrationModule = {
  id: '0026-drop-task-basis',
  description: 'tasks: remove basis, with its text in baselines, history and stored answers; tasks and baselines validators re-applied (OWN-D109)',

  async schema({ db, log }) {
    const { tasks, baselines } = VALIDATORS;
    if (!tasks || !baselines) throw new Error('0026: the tasks or baselines schema is missing from VALIDATORS');
    await applyValidators(db, { tasks, baselines });
    log('validators re-applied (OWN-D109): tasks, baselines');
  },

  async up({ db, session, log }) {
    const tasks = await db.collection('tasks').updateMany({ basis: EXISTS }, { $unset: { basis: '' } }, { session });
    const baselines = await db.collection('baselines').updateMany({ 'plan.projects.tasks.basis': EXISTS }, { $unset: { 'plan.projects.$[].tasks.$[].basis': '' } }, { session });
    const audit = await purgeAudit(db, session);
    const changeSets = await purgeOperations(db, session);
    const feed = await db.collection('changeFeed').updateMany(
      { entities: { $elemMatch: { entityType: 'tasks', changedPaths: '/basis' } } },
      { $pull: { 'entities.$[entity].changedPaths': '/basis' } } as never,
      { session, arrayFilters: [{ 'entity.entityType': 'tasks' }] },
    );
    const answers = await purgeAnswers(db, session);
    // counts only: the text is never logged
    log(`basis removed: tasks ${tasks.modifiedCount}, baselines ${baselines.modifiedCount}, auditLog ${audit}, changeSets ${changeSets}, changeFeed ${feed.modifiedCount}, idempotencyKeys ${answers}`);
  },
};

export const { id, description, schema, up } = migration;
