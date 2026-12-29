// 0029 (OWN-D128, 2026-12-26): the dates `from` and `to` of an assignment are removed from the product, with their data. Since OWN-D40 they were stored only and no calculation read them, so
// no End date and no load moves.
//  - schema(): re-applies the validator of `assignments` from the final set `VALIDATORS` (it refuses both).
//  - up(): purges the history too, as 0026 did for a task's `basis` (the owner: "Delete from and to from assignments, with their data"). It removes both fields from
//      assignments      every one, those of soft-deleted projects too;
//      auditLog         the `/from` and `/to` items of an assignment's diff, and both members in the whole-document image of a created or deleted assignment and
//                       in the assignments of the whole snapshot that the record of a created or deleted baseline still carries (OWN-D121 kept those records);
//      changeSets       the stored operations on assignments;
//      changeFeed       both names in the changed paths of an assignment (the feed holds no values);
//      idempotencyKeys  the stored answers (kept for 24 hours), scrubbed and not deleted, so that a retry still replays and never writes twice.
//    A change that touched nothing but the dates keeps the name of one of them without a value: a diff is never empty, and undo and redo refuse such a change set as
//    `nothing_to_undo` / `nothing_to_redo` (`LEGACY_ASSIGNMENT_KEYS`).
//    Only assignments are touched: a capacity row, a period of the plan models and other records have a `from` of their own.
//    No `version`, `updatedAt` or audit write (a schema migration, not a user change). Idempotent: a second run finds nothing to change.
//  - Reported, not changed: a person who is on one project twice (two periods, allowed before). Both assignments keep counting, as they did; the log says how many such pairs there are.
//  - Out of its reach: database backups taken before it still hold the dates.
import { VALIDATORS } from '@pp/schema';
import type { ClientSession, Db } from 'mongodb';
import { applyValidators } from '../src/db/setup.ts';
import type { MigrationModule } from '../src/db/migrations.ts';

type Json = Record<string, unknown>;
type DiffItem = { path: string; before: unknown; after: unknown };
const EXISTS = { $exists: true };
const FIELDS = ['from', 'to'] as const;
const PATHS: readonly string[] = ['/from', '/to'];
const isObject = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);
const holds = (value: unknown): value is Json => isObject(value) && FIELDS.some((field) => field in value);
const without = (value: Json): Json => Object.fromEntries(Object.entries(value).filter(([key]) => !(FIELDS as readonly string[]).includes(key)));

/** An assignment's diff without the dates; null when there is nothing to change. The only items of a diff become one, without its values. */
export function cleanDiff(diff: readonly DiffItem[]): DiffItem[] | null {
  if (!diff.some((item) => PATHS.includes(item.path) || (item.path === '' && (holds(item.before) || holds(item.after))))) return null;
  const kept = diff.filter((item) => !PATHS.includes(item.path)).map((item) => (item.path === '' ? { ...item, before: holds(item.before) ? without(item.before) : item.before, after: holds(item.after) ? without(item.after) : item.after } : item));
  if (kept.length > 0) return kept;
  const [first] = diff as [DiffItem];
  return diff.length === 1 && first.before === null && first.after === null ? null : [{ path: first.path, before: null, after: null }];
}

/** The data of a stored operation without the dates; null when there is nothing to change. */
export function cleanData(data: unknown): Json | null {
  if (!holds(data)) return null;
  const kept = without(data);
  if (Object.keys(kept).length > 0) return kept;
  const name = Object.keys(data)[0] as string;
  return Object.keys(data).length === 1 && data[name] === null ? null : { [name]: null };
}

/** A stored answer without the dates of an assignment (an object with an `asg_` id), at any depth. */
function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (!isObject(value) || Object.getPrototypeOf(value) !== Object.prototype) return value;
  const own = typeof value.id === 'string' && value.id.startsWith('asg_') ? without(value) : value;
  return Object.fromEntries(Object.entries(own).map(([key, inner]) => [key, scrub(inner)]));
}

/** The diff of a baseline's record (a whole snapshot, `plan.projects[].assignments[]`) without the dates of its assignments; null when there is nothing to change. */
export function cleanSnapshots(diff: readonly DiffItem[]): DiffItem[] | null {
  let changed = false;
  const snapshot = (doc: unknown): unknown => {
    if (!isObject(doc) || !isObject(doc.plan) || !Array.isArray(doc.plan.projects)) return doc;
    const projects = (doc.plan.projects as unknown[]).map((project) => {
      if (!isObject(project) || !Array.isArray(project.assignments) || !project.assignments.some(holds)) return project;
      changed = true;
      return { ...project, assignments: (project.assignments as unknown[]).map((row) => (holds(row) ? without(row) : row)) };
    });
    return { ...doc, plan: { ...doc.plan, projects } };
  };
  const kept = diff.map((item) => ({ ...item, before: snapshot(item.before), after: snapshot(item.after) }));
  return changed ? kept : null;
}

async function purgeAudit(db: Db, session: ClientSession): Promise<number> {
  const audit = db.collection<{ _id: string; entityType: string; diff: DiffItem[] }>('auditLog');
  let changed = 0;
  for (const doc of await audit.find({ entityType: { $in: ['assignments', 'baselines'] } } as never, { session, projection: { entityType: 1, diff: 1 } }).toArray()) {
    const diff = doc.entityType === 'baselines' ? cleanSnapshots(doc.diff) : cleanDiff(doc.diff);
    if (diff !== null) changed += (await audit.updateOne({ _id: doc._id }, { $set: { diff } }, { session })).modifiedCount;
  }
  return changed;
}

async function purgeOperations(db: Db, session: ClientSession): Promise<number> {
  const sets = db.collection<{ _id: string; operations: { entity: string; data?: Json }[] }>('changeSets');
  let changed = 0;
  const found = await sets.find({ operations: { $elemMatch: { entity: 'assignments', $or: FIELDS.map((field) => ({ [`data.${field}`]: EXISTS })) } } } as never, { session, projection: { operations: 1 } }).toArray();
  for (const doc of found) {
    const $set: Json = {};
    doc.operations.forEach((operation, index) => {
      const data = operation.entity === 'assignments' ? cleanData(operation.data) : null;
      if (data !== null) $set[`operations.${index}.data`] = data;
    });
    if (Object.keys($set).length > 0) changed += (await sets.updateOne({ _id: doc._id }, { $set } as never, { session })).modifiedCount;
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
  id: '0029-drop-assignment-dates',
  description: 'assignments: remove from and to, with their values in history and stored answers; assignments validator re-applied (OWN-D128)',

  async schema({ db, log }) {
    const { assignments } = VALIDATORS;
    if (!assignments) throw new Error('0029: the assignments schema is missing from VALIDATORS');
    await applyValidators(db, { assignments });
    log('validators re-applied (OWN-D128): assignments');
  },

  async up({ db, session, log }) {
    const dated = await db.collection('assignments').countDocuments({ $or: FIELDS.map((field) => ({ [field]: { $type: 'string' } })) } as never, { session });
    const assignments = await db.collection('assignments').updateMany({ $or: FIELDS.map((field) => ({ [field]: EXISTS })) }, { $unset: { from: '', to: '' } }, { session });
    const audit = await purgeAudit(db, session);
    const changeSets = await purgeOperations(db, session);
    const feed = await db.collection('changeFeed').updateMany(
      { entities: { $elemMatch: { entityType: 'assignments', changedPaths: { $in: PATHS } } } },
      { $pull: { 'entities.$[entity].changedPaths': { $in: PATHS } } } as never,
      { session, arrayFilters: [{ 'entity.entityType': 'assignments' }] },
    );
    const answers = await purgeAnswers(db, session);
    const twice = await db.collection('assignments').aggregate([{ $group: { _id: { projectId: '$projectId', personId: '$personId' }, count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }], { session }).toArray();
    // counts only: no date and no name is logged
    log(`assignment dates removed: assignments ${assignments.modifiedCount} (${dated} with a date), auditLog ${audit}, changeSets ${changeSets}, changeFeed ${feed.modifiedCount}, idempotencyKeys ${answers}`);
    log(`${twice.length > 0 ? 'WARNING ' : ''}people with more than one assignment on one project: ${twice.length} (left as they are, both count)`);
  },
};

export const { id, description, schema, up } = migration;
