// API-106, API-183 item (single snapshot): the plan as the engine reads it, loaded in ONE database snapshot (a read transaction
// at snapshot read concern), so a response is internally consistent while writes commit. The same loader serves the read models,
// `changes.preview` (before and after), `meta.loadImpact`, `expand=calc` and the post-change assignment check (P5a-SI-3).
import type { AccessContext } from '../context.ts';
import type { ClientSession, Db, Document } from 'mongodb';
import type { PlanCalcSnapshot } from '@pp/engine';
import { timed } from './timing.ts';

/** A stored document with the members the read models use; every other member is carried but untyped. */
export interface PDoc { _id: string; version: number; deletedAt?: Date | null; [member: string]: unknown }

export const PLAN_COLLECTIONS = ['settings', 'people', 'goals', 'groups', 'events', 'projects', 'milestones', 'tasks', 'assignments', 'dependencies', 'waits'] as const;
export type PlanCollection = (typeof PLAN_COLLECTIONS)[number];

/**
 * The raw documents of the plan. `settings` is the singleton. Soft-deleted projects stay in (the engine skips them, BR-GEN-6). As `loadPlanDocs` and
 * `overlay` return them, archived projects are still in: `planOf` takes them out before anything is calculated or shown (OWN-D148).
 */
export interface PlanDocs {
  settings: PDoc;
  people: PDoc[];
  goals: PDoc[];
  groups: PDoc[];
  events: PDoc[];
  projects: PDoc[];
  milestones: PDoc[];
  tasks: PDoc[];
  assignments: PDoc[];
  dependencies: PDoc[];
  /** OWN-D25 (wait tasks). */
  waits: PDoc[];
}

export interface LoadHooks {
  /** Test hook (P05-AC-27): runs after each collection read, so a test can commit a write between two reads. Never set in production. */
  afterCollectionRead?: (collection: PlanCollection) => Promise<void>;
}

/**
 * Reads every plan collection in one snapshot. With `session` (a mutation's transaction) the reads join it and see its writes;
 * without one, a read-only transaction at snapshot read concern is opened and ended here.
 */
export async function loadPlanDocs(_access: AccessContext, db: Db, options: { session?: ClientSession | undefined; hooks?: LoadHooks | undefined } = {}): Promise<PlanDocs> {
  const own = options.session ? null : db.client.startSession();
  const session = options.session ?? (own as ClientSession);
  try {
    if (own) own.startTransaction({ readConcern: { level: 'snapshot' }, readPreference: 'primary' });
    const out: Partial<Record<PlanCollection, Document[]>> = {};
    await timed('db', async () => {
      for (const name of PLAN_COLLECTIONS) {
        out[name] = await db.collection(name).find({}, { session }).sort({ _id: 1 }).toArray();
        await options.hooks?.afterCollectionRead?.(name);
      }
    });
    if (own) await own.commitTransaction();
    const get = (name: PlanCollection): PDoc[] => (out[name] ?? []) as unknown as PDoc[];
    return {
      settings: get('settings')[0] ?? ({ _id: 'settings', version: 0 } as PDoc),
      people: get('people'), goals: get('goals'), groups: get('groups'), events: get('events'), projects: get('projects'),
      milestones: get('milestones'), tasks: get('tasks'), assignments: get('assignments'), dependencies: get('dependencies'), waits: get('waits'),
    };
  } catch (error) {
    if (own?.inTransaction()) await own.abortTransaction().catch(() => undefined);
    throw error;
  } finally {
    await own?.endSession();
  }
}

/** The documents a change set would write, by collection: a document or `null` (removed). The post-change overlay of `changes.preview`. */
export type PendingDocs = Partial<Record<PlanCollection, ReadonlyMap<string, PDoc | null>>>;

/** The plan after a change: documents replaced, added or removed. Pure. */
export function overlay(docs: PlanDocs, pending: PendingDocs): PlanDocs {
  const apply = (list: PDoc[], changes: ReadonlyMap<string, PDoc | null> | undefined): PDoc[] => {
    if (!changes || changes.size === 0) return list;
    const out = list.flatMap((doc) => {
      if (!changes.has(doc._id)) return [doc];
      const next = changes.get(doc._id);
      return next ? [next] : [];
    });
    const known = new Set(list.map((doc) => doc._id));
    for (const [id, doc] of changes) if (doc && !known.has(id)) out.push(doc);
    return out.sort((a, b) => (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));
  };
  return {
    settings: pending.settings?.get('settings') ?? docs.settings,
    people: apply(docs.people, pending.people), goals: apply(docs.goals, pending.goals), groups: apply(docs.groups, pending.groups), events: apply(docs.events, pending.events),
    projects: apply(docs.projects, pending.projects), milestones: apply(docs.milestones, pending.milestones), tasks: apply(docs.tasks, pending.tasks),
    assignments: apply(docs.assignments, pending.assignments), dependencies: apply(docs.dependencies, pending.dependencies), waits: apply(docs.waits, pending.waits),
  };
}

const idOf = <T extends PDoc>(doc: T): T & { id: string } => ({ ...doc, id: doc._id });

export const ARCHIVED_LABEL = 'Archived project';

/** The plan as the application shows and calculates it: the stored documents with the archived projects taken out (OWN-D148). */
export interface Plan {
  docs: PlanDocs;
  /** The dependencies of projects in the plan whose target project is archived: shown as "Archived project", their target as `{ archived: true }`. */
  archivedTargets: ReadonlySet<string>;
}

/**
 * OWN-D148 (2026-12-28): THE one place where an archived project leaves the plan. Every plan read, `changes.preview`, `meta.loadImpact` and `expand=calc`
 * go from the stored documents to the engine through this function (`buildContext` and `PlanCalculator.schedules` call it; nothing else builds a snapshot),
 * so no read model can show an archived project, schedule it or count its work in anybody's load. Taken out: the project and everything it holds (its
 * milestones, tasks, assignments, dependencies and waits). A dependency of another project that waits on an archived project stays, as a dependency on a
 * deleted project does: it names a project the plan does not have, so nothing is late or blocked because of it; its title (which usually is the name of
 * the archived project) reads "Archived project" and its target is dropped, so neither the name nor the id of an archived project is in the result.
 * Soft-deleted projects are left as they are (the engine skips them). Pure; a plan with no archived project is returned as it is.
 */
export function planOf(stored: PlanDocs): Plan {
  const archived = new Set(stored.projects.filter((project) => project.archived === true).map((project) => project._id));
  if (archived.size === 0) return { docs: stored, archivedTargets: new Set() };
  const kept = (list: PDoc[]): PDoc[] => list.filter((doc) => !archived.has(String(doc.projectId)));
  const archivedTargets = new Set<string>();
  const dependencies = kept(stored.dependencies).map((dependency) => {
    const target = dependency.target as { projectId?: unknown } | null | undefined;
    if (target === null || target === undefined || !archived.has(String(target.projectId))) return dependency;
    archivedTargets.add(dependency._id);
    return { ...dependency, target: null, ...(dependency.type === 'project' ? { title: ARCHIVED_LABEL } : {}) };
  });
  return {
    docs: {
      ...stored,
      projects: stored.projects.filter((project) => !archived.has(project._id)),
      milestones: kept(stored.milestones), tasks: kept(stored.tasks), assignments: kept(stored.assignments), waits: kept(stored.waits), dependencies,
    },
    archivedTargets,
  };
}

/** The engine's `PlanCalcSnapshot` (BR-GEN-8) over the documents of `planOf`: `_id` becomes `id`; nothing is computed here. */
export function toSnapshot(docs: PlanDocs): PlanCalcSnapshot {
  return {
    settings: docs.settings as unknown as PlanCalcSnapshot['settings'],
    people: docs.people.map(idOf) as unknown as PlanCalcSnapshot['people'],
    events: docs.events.map(idOf) as unknown as PlanCalcSnapshot['events'],
    projects: docs.projects.map(idOf) as unknown as PlanCalcSnapshot['projects'],
    milestones: docs.milestones.map(idOf) as unknown as PlanCalcSnapshot['milestones'],
    tasks: docs.tasks.map(idOf) as unknown as PlanCalcSnapshot['tasks'],
    assignments: docs.assignments.map(idOf) as unknown as PlanCalcSnapshot['assignments'],
    dependencies: docs.dependencies.map(idOf) as unknown as PlanCalcSnapshot['dependencies'],
    waits: docs.waits.map(idOf) as unknown as NonNullable<PlanCalcSnapshot['waits']>,
  };
}

/** BR-GEN-7: the snapshot with the names of the hidden projects (and of their milestones, tasks and dependencies) replaced by `label`. Dates, sizes, allocations and ids stay. */
export function redactSnapshot(snapshot: PlanCalcSnapshot, hidden: ReadonlySet<string>, label: string): PlanCalcSnapshot {
  if (hidden.size === 0) return snapshot;
  return {
    ...snapshot,
    projects: snapshot.projects.map((project) => (hidden.has(project.id) ? { ...project, title: label, planTitle: null } : project)),
    milestones: snapshot.milestones.map((milestone) => (hidden.has(milestone.projectId) ? { ...milestone, name: label } : milestone)),
    tasks: snapshot.tasks.map((task) => (hidden.has(task.projectId) ? { ...task, name: label } : task)),
    dependencies: snapshot.dependencies.map((dependency) => (hidden.has(dependency.projectId) ? { ...dependency, title: label } : dependency)),
    ...(snapshot.waits ? { waits: snapshot.waits.map((wait) => (hidden.has(wait.projectId) ? { ...wait, name: label } : wait)) } : {}),
  };
}
