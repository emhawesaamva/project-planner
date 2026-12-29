// 0030 (OWN-D129, 2026-12-26): the alias list of a project is removed from the product, with its data. A project is found by its title, key, tags and summary; an old key still redirects.
//  - schema(): re-applies the validator of `projects` from the final set `VALIDATORS` (it refuses `aliases`).
//  - up(): purges the history too, as 0026 did for a task's `basis` (the owner: "Delete the alias list and its data"). It removes the list from
//      projects         every one, soft-deleted ones too;
//      auditLog         the `/aliases` item of a project's diff, `aliases` in the whole-document image of a created or deleted project, and in the projects of the whole snapshot that the
//                       record of a created or deleted baseline still carries (OWN-D121 kept those records);
//      changeSets       the stored operations on projects;
//      changeFeed       the name `/aliases` in the changed paths of a project (the feed holds no values);
//      idempotencyKeys  the stored answers (kept for 24 hours), scrubbed and not deleted, so that a retry still replays and never writes twice.
//    A change that touched nothing but the list keeps its name with both values null: a diff is never empty, and undo and redo refuse such a change set as `nothing_to_undo` /
//    `nothing_to_redo` (`LEGACY_PROJECT_KEYS`).
//    Only projects are touched: a person's `aliases` are another field and stay, in `people` and in the history.
//    No `version`, `updatedAt` or audit write (a schema migration, not a user change). Idempotent: a second run finds nothing to change.
//  - Out of its reach: database backups taken before it still hold the lists.
import { VALIDATORS } from '@pp/schema';
import type { ClientSession, Db } from 'mongodb';
import { applyValidators } from '../src/db/setup.ts';
import type { MigrationModule } from '../src/db/migrations.ts';

type Json = Record<string, unknown>;
type DiffItem = { path: string; before: unknown; after: unknown };
const EXISTS = { $exists: true };
const PATH = '/aliases';
const isObject = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);
const holds = (value: unknown): value is Json => isObject(value) && 'aliases' in value;
const without = (value: unknown): unknown => (holds(value) ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'aliases')) : value);

/** A project's diff without the list; null when there is nothing to change. The only item of a diff stays, without its values. */
function cleanDiff(diff: readonly DiffItem[]): DiffItem[] | null {
  if (!diff.some((item) => item.path === PATH || (item.path === '' && (holds(item.before) || holds(item.after))))) return null;
  const kept = diff.filter((item) => item.path !== PATH).map((item) => (item.path === '' ? { ...item, before: without(item.before), after: without(item.after) } : item));
  if (kept.length > 0) return kept;
  return diff.length === 1 && diff[0]?.before === null && diff[0].after === null ? null : [{ path: PATH, before: null, after: null }];
}

/** The diff of a baseline's record (a whole snapshot, `plan.projects[]`) without the lists of its projects; null when there is nothing to change. */
function cleanSnapshots(diff: readonly DiffItem[]): DiffItem[] | null {
  let changed = false;
  const snapshot = (doc: unknown): unknown => {
    if (!isObject(doc) || !isObject(doc.plan) || !Array.isArray(doc.plan.projects) || !doc.plan.projects.some(holds)) return doc;
    changed = true;
    return { ...doc, plan: { ...doc.plan, projects: (doc.plan.projects as unknown[]).map(without) } };
  };
  const kept = diff.map((item) => ({ ...item, before: snapshot(item.before), after: snapshot(item.after) }));
  return changed ? kept : null;
}

/** A stored answer without the list of a project (an object with a `prj_` id), at any depth. */
function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (!isObject(value) || Object.getPrototypeOf(value) !== Object.prototype) return value;
  const own = typeof value.id === 'string' && value.id.startsWith('prj_') ? (without(value) as Json) : value;
  return Object.fromEntries(Object.entries(own).map(([key, inner]) => [key, scrub(inner)]));
}

async function purgeAudit(db: Db, session: ClientSession): Promise<number> {
  const audit = db.collection<{ _id: string; entityType: string; diff: DiffItem[] }>('auditLog');
  let changed = 0;
  for (const doc of await audit.find({ entityType: { $in: ['projects', 'baselines'] } } as never, { session, projection: { entityType: 1, diff: 1 } }).toArray()) {
    const diff = doc.entityType === 'baselines' ? cleanSnapshots(doc.diff) : cleanDiff(doc.diff);
    if (diff !== null) changed += (await audit.updateOne({ _id: doc._id }, { $set: { diff } }, { session })).modifiedCount;
  }
  return changed;
}

async function purgeOperations(db: Db, session: ClientSession): Promise<number> {
  const sets = db.collection<{ _id: string; operations: { entity: string; data?: Json }[] }>('changeSets');
  let changed = 0;
  const found = await sets.find({ operations: { $elemMatch: { entity: 'projects', 'data.aliases': EXISTS } } } as never, { session, projection: { operations: 1 } }).toArray();
  for (const doc of found) {
    const $unset: Json = {};
    const $set: Json = {};
    doc.operations.forEach((operation, index) => {
      const { data } = operation;
      if (operation.entity !== 'projects' || !holds(data)) return;
      if (Object.keys(data).length > 1) $unset[`operations.${index}.data.aliases`] = '';
      else if (data.aliases !== null) $set[`operations.${index}.data.aliases`] = null;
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
  id: '0030-drop-project-aliases',
  description: 'projects: remove aliases, with their values in history and stored answers; projects validator re-applied (OWN-D129)',

  async schema({ db, log }) {
    const { projects } = VALIDATORS;
    if (!projects) throw new Error('0030: the projects schema is missing from VALIDATORS');
    await applyValidators(db, { projects });
    log('validators re-applied (OWN-D129): projects');
  },

  async up({ db, session, log }) {
    const named = await db.collection('projects').countDocuments({ 'aliases.0': EXISTS }, { session });
    const projects = await db.collection('projects').updateMany({ aliases: EXISTS }, { $unset: { aliases: '' } }, { session });
    const audit = await purgeAudit(db, session);
    const changeSets = await purgeOperations(db, session);
    const feed = await db.collection('changeFeed').updateMany(
      { entities: { $elemMatch: { entityType: 'projects', changedPaths: PATH } } },
      { $pull: { 'entities.$[entity].changedPaths': PATH } } as never,
      { session, arrayFilters: [{ 'entity.entityType': 'projects' }] },
    );
    const answers = await purgeAnswers(db, session);
    // counts only: no alias is logged
    log(`project aliases removed: projects ${projects.modifiedCount} (${named} with an alias), auditLog ${audit}, changeSets ${changeSets}, changeFeed ${feed.modifiedCount}, idempotencyKeys ${answers}`);
  },
};

export const { id, description, schema, up } = migration;
