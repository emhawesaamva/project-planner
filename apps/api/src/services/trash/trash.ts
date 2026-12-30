// Owner 2026-12-30 ("In the trash, give me a "Delete Permanently" button."): the permanent delete of one project or person in the trash. Whatever goes with the
// record is worked out in one place (`collect`), which the dry run (`get`) and the delete share, and the delete is one change set of the core (`changes.purge`),
// so the audit trail, the change sets and the feed say who did it, when, and what went; nothing that they held before is changed.
//
// A project takes with it everything it holds, and every dependency of another project that waits on it. A calendar window for selected projects loses it from
// its list; a window for this project alone goes too (a window for no project does not exist, and one for all projects would block everybody).
// A person in the trash is on no project, owns no dependency and is no user: the delete to the trash is refused while one refers to them, closed and deleted
// projects included, and nothing can be given to them afterwards. It is asked again here, inside the transaction.
import type { ClientSession, Db, Document } from 'mongodb';
import { DomainError } from '../../problem/problem.ts';
import { authorize } from '../authorize.ts';
import type { AccessContext } from '../context.ts';
import type { ChangeContext, ChangeService, ReversalSlot } from '../changes/change-set.ts';
import type { EntityDef, EntityRegistry, StoredDoc } from '../changes/entity-def.ts';
import { ARCHIVED_NAME } from '../changes/archived.ts';

/** What a project holds, by collection. */
const HELD = ['milestones', 'tasks', 'waits', 'assignments', 'attachments', 'dependencies'] as const;
/** Who may refer to a person, and with which member. */
const REFERRERS = [['assignments', 'personId'], ['dependencies', 'ownerId'], ['users', 'personId']] as const;
const NAMED = 10;

export interface TrashCounts { milestones: number; deadlines: number; tasks: number; waits: number; people: number; attachments: number; dependencies: number }
export interface TrashView {
  id: string;
  kind: 'project' | 'person';
  name: string;
  key: string | null;
  version: number;
  deletedAt: string;
  archived: boolean;
  /** What the record holds, and what goes with it. */
  holds: TrashCounts;
  /** What goes or changes outside it. The names are at most ten, each once. */
  elsewhere: { dependencies: number; dependencyProjects: string[]; windowsDeleted: number; windowsDeletedNames: string[]; windowsChanged: number };
}

export interface TrashService {
  /** The record and what a permanent delete of it would take; reads only. */
  get(ctx: ChangeContext, id: string): Promise<{ view: TrashView; etag: number }>;
  delete(ctx: ChangeContext, id: string, ifMatch: number): Promise<{ id: string; changeSetId: string | null }>;
}

const slotOf = (def: EntityDef, before: StoredDoc, after: StoredDoc | null, cascadeOnly = true): ReversalSlot => ({ def, id: before._id, before, after, createdHere: false, restored: false, opIndex: 0, state: cascadeOnly ? { cascadeOnly: true } : {} });

export function createTrashService(deps: { db: Db; changes: ChangeService; entities: EntityRegistry }): TrashService {
  const { db, changes, entities } = deps;
  const defOf = (entity: string): EntityDef => entities.get(entity) as EntityDef;
  type Sess = { session: ClientSession } | Record<string, never>;

  /** The owner on a signed-in screen, nobody else: a token does not get here (`sessionOnly`), and is refused again if it does. */
  const ownerOnly = (ctx: ChangeContext): void => {
    if (ctx.access.role !== 'owner') throw new DomainError('forbidden', { detail: 'Only the owner deletes permanently.' });
    if (ctx.channel !== 'ui') throw new DomainError('session_required', { detail: 'A permanent delete is made from a signed-in session.' });
  };

  const entityOf = (id: string): 'projects' | 'people' => (id.startsWith('prj_') ? 'projects' : 'people');

  /** Everything that a permanent delete of `doc` takes or changes, the record itself first, and how that is said. */
  async function collect(_access: AccessContext, doc: StoredDoc, sess: Sess): Promise<{ slots: ReversalSlot[]; view: TrashView }> {
    const id = doc._id;
    const entity = entityOf(id);
    const project = entity === 'projects';
    const read = async (collection: string, filter: Document): Promise<StoredDoc[]> => (await db.collection(collection).find(filter, { ...sess, sort: { _id: 1 } }).toArray()) as unknown as StoredDoc[];
    const view: TrashView = {
      id, kind: project ? 'project' : 'person', name: String(project ? doc.title : doc.name), key: project ? String(doc.key) : null, version: doc.version,
      deletedAt: (doc.deletedAt as Date).toISOString(), archived: doc.archived === true,
      holds: { milestones: 0, deadlines: 0, tasks: 0, waits: 0, people: 0, attachments: 0, dependencies: 0 },
      elsewhere: { dependencies: 0, dependencyProjects: [], windowsDeleted: 0, windowsDeletedNames: [], windowsChanged: 0 },
    };
    const slots = [slotOf(defOf(entity), doc, null, false)];
    if (!project) {
      const references: { entityType: string; id: string }[] = [];
      for (const [collection, member] of REFERRERS) references.push(...(await read(collection, { [member]: id })).map((row) => ({ entityType: collection, id: row._id })));
      if (references.length > 0) throw new DomainError('in_use', { detail: 'The person is still referenced and was not deleted.', errors: [{ source: 'path', path: 'recordId', code: 'in_use', message: 'The person is still referenced.' }], extra: { references: references.slice(0, 20), referenceCount: references.length } });
      return { slots, view };
    }

    const held: Record<string, StoredDoc[]> = {};
    for (const collection of HELD) held[collection] = await read(collection, { projectId: id }); // one after the other: a transaction runs one read at a time
    const of = (collection: (typeof HELD)[number]): StoredDoc[] => held[collection] as StoredDoc[];
    for (const collection of HELD) slots.push(...of(collection).map((row) => slotOf(defOf(collection), row, null)));
    view.holds = {
      milestones: of('milestones').filter((row) => row.kind === 'milestone').length, deadlines: of('milestones').filter((row) => row.kind !== 'milestone').length,
      tasks: of('tasks').length, waits: of('waits').length, people: of('assignments').length, attachments: of('attachments').length, dependencies: of('dependencies').length,
    };

    const waiting = await read('dependencies', { 'target.projectId': id, projectId: { $ne: id } });
    slots.push(...waiting.map((row) => slotOf(defOf('dependencies'), row, null)));
    const owners = await read('projects', { _id: { $in: [...new Set(waiting.map((row) => row.projectId))] } });
    view.elsewhere.dependencies = waiting.length;
    view.elsewhere.dependencyProjects = [...new Set(owners.map((owner) => (owner.archived === true ? ARCHIVED_NAME : String(owner.title))))].sort((a, b) => a.localeCompare(b, 'en')).slice(0, NAMED);

    const windows = await read('events', { projectIds: id });
    const alone = windows.filter((row) => (row.projectIds as string[]).every((one) => one === id));
    const shared = windows.filter((row) => !alone.includes(row));
    slots.push(...alone.map((row) => slotOf(defOf('events'), row, null)), ...shared.map((row) => slotOf(defOf('events'), row, { ...row, projectIds: (row.projectIds as string[]).filter((one) => one !== id) })));
    view.elsewhere.windowsDeleted = alone.length;
    view.elsewhere.windowsDeletedNames = alone.map((row) => String(row.name)).slice(0, NAMED);
    view.elsewhere.windowsChanged = shared.length;
    // a dependency elsewhere that names a window that goes keeps its days, as when the window itself is deleted (`eventDeleteCascade`)
    const going = new Set(slots.map((slot) => slot.id));
    const named = (await read('dependencies', { eventId: { $in: alone.map((row) => row._id) } })).filter((row) => !going.has(row._id));
    slots.push(...named.map((row) => {
      const window = alone.find((one) => one._id === row.eventId) as StoredDoc;
      return slotOf(defOf('dependencies'), row, { ...row, eventId: null, window: row.window ?? { start: String(window.start), finish: String(window.finish) } });
    }));
    return { slots, view };
  }

  const find = async (_access: AccessContext, id: string, sess: Sess): Promise<StoredDoc> => {
    const doc = (await db.collection(entityOf(id)).findOne({ _id: id as never }, sess)) as unknown as StoredDoc | null;
    // an archived project that is not deleted is unknown here as everywhere outside Settings, Projects (OWN-D148)
    if (!doc || (doc.deletedAt == null && doc.archived === true)) throw new DomainError('not_found', { detail: 'No such resource.' });
    if (doc.deletedAt == null) {
      const message = `The ${entityOf(id) === 'projects' ? 'project' : 'person'} is not in the trash. Only a record in the trash is deleted permanently: delete it first.`;
      throw new DomainError('validation', { detail: message, errors: [{ source: 'path', path: 'recordId', code: 'trash.not_in_trash', message }] });
    }
    return doc;
  };

  return {
    async get(ctx, id) {
      authorize(ctx.actor, 'trash.get');
      ownerOnly(ctx);
      const sess: Sess = ctx.session ? { session: ctx.session } : {};
      const { view } = await collect(ctx.access, await find(ctx.access, id, sess), sess);
      return { view, etag: view.version };
    },
    async delete(ctx, id, ifMatch) {
      authorize(ctx.actor, 'trash.delete');
      ownerOnly(ctx);
      const result = await changes.purge(ctx, {
        entity: entityOf(id),
        id,
        expectedVersion: ifMatch,
        async build({ session }) {
          const doc = await find(ctx.access, id, { session });
          if (doc.version !== ifMatch) {
            throw new DomainError('version_conflict', { detail: `${id} is at version ${doc.version}; the request was based on version ${ifMatch}.`, extra: { entityType: entityOf(id), entityId: id, expectedVersion: ifMatch, currentVersion: doc.version } });
          }
          const { slots, view } = await collect(ctx.access, doc, { session });
          return { slots, detail: { permanent: true, name: view.name, key: view.key, holds: view.holds, elsewhere: { dependencies: view.elsewhere.dependencies, windowsDeleted: view.elsewhere.windowsDeleted, windowsChanged: view.elsewhere.windowsChanged } } };
        },
      });
      return { id, changeSetId: result.changeSetId };
    },
  };
}
