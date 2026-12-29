// Projects (Part 3 section 6, API section 3.4): reads with the list grammar, the plan order, expansions and presentation
// redaction; writes as one-operation change sets through the core (API-134), so the ranking, lifecycle and key rules of
// the `projects` entity (entities/projects.ts) apply to every route and to `changes.apply` alike. No authorisation
// logic lives here beyond the one `authorize()` call per entry point (CV-03).
import type { ClientSession, Db, Document, Filter } from 'mongodb';
import { planOrder } from '@pp/engine';
import { waitSpan } from '@pp/engine/internal';
import { INTERNAL_FIELDS } from '@pp/schema';
import { substringPattern } from '../list-query.ts';
import { encodeCursor } from '../../http/list.ts';
import type { ListSpec, ParsedList } from '../../http/list.ts';
import type { OpWarning, PageInfo } from '../../registry/types.ts';
import { DomainError } from '../../problem/problem.ts';
import { authorize } from '../authorize.ts';
import type { ChangeContext, ChangeService } from '../changes/change-set.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import type { AccessContext } from '../context.ts';
import { viewOf } from '../reference/views.ts';
import type { PlanCalculator } from '../plan/index.ts';
import { ARCHIVED_CODE, ARCHIVED_MESSAGE, ARCHIVED_NAME, IN_THE_APP } from '../changes/archived.ts';

export interface ProjectContext extends ChangeContext {
  today: string;
  /** The `asOf` of this request (API-084); `today` already holds it. */
  asOf?: string | null;
  audience: 'internal' | 'presentation';
  session?: ClientSession;
}

export interface WrittenProject {
  view: Record<string, unknown>;
  etag: number;
  changeSetId: string | null;
  warnings: OpWarning[];
  sideEffects: { entity: string; id: string; field: string; before: unknown; after: unknown }[];
  redirectTo?: string;
}

export interface ProjectsDeps {
  db: Db;
  changes: ChangeService;
  /** `expand=calc` (API-056). */
  plan: PlanCalculator;
}

const HIDDEN_ALWAYS = ['externalRefKeys', 'deletedPreviousRank'] as const;
const isToken = (access: AccessContext): boolean => access.channel === 'api' || access.channel === 'mcp';
const notFound = (): DomainError => new DomainError('not_found', { detail: 'No such resource.' });
/** OWN-D148: the refusal of a write to an archived project, as the change-set core gives it. */
const archivedRefusal = (): DomainError => new DomainError('validation', { detail: ARCHIVED_MESSAGE, errors: [{ source: 'body', path: '', code: ARCHIVED_CODE, message: ARCHIVED_MESSAGE }] });

/** The presentation audience: a viewer is always redacted; everyone else when `audience=presentation` (API-072). */
export const redacts = (ctx: Pick<ProjectContext, 'audience' | 'access'>): boolean => ctx.audience === 'presentation' || ctx.access.role === 'viewer';

function omitPath(value: Record<string, unknown>, path: string): void {
  const segments = path.split('/').slice(1);
  let node: unknown = value;
  for (const segment of segments.slice(0, -1)) node = node && typeof node === 'object' ? (node as Record<string, unknown>)[segment] : undefined;
  const last = segments.at(-1);
  if (node && typeof node === 'object' && last !== undefined) delete (node as Record<string, unknown>)[last];
}

/** DM-017, DM-018: removes the internal paths of an entity from a view (the key goes, it is not blanked). */
export function redactView(entity: string, view: Record<string, unknown>): Record<string, unknown> {
  for (const path of INTERNAL_FIELDS[entity] ?? []) omitPath(view, path);
  return view;
}

/** API-041, DM-029: the wire form of a project; `restrictedTo` is an owner-session member, never a token's. */
export function projectView(doc: StoredDoc, ctx: Pick<ProjectContext, 'audience' | 'access'>): Record<string, unknown> {
  const view = viewOf(doc, { hide: [...HIDDEN_ALWAYS, ...(isToken(ctx.access) ? ['restrictedTo'] : [])] });
  return redacts(ctx) ? redactView('projects', structuredClone(view)) : view;
}

export const redactedPatterns = (entity: string, prefix: string): string[] => (INTERNAL_FIELDS[entity] ?? []).map((path) => `${prefix}${path}`);

/** OWN-D148: which projects a read holds: `exclude` (the default everywhere) leaves the archived ones out, `include` adds them, `only` holds nothing else. */
export type ArchivedMode = 'exclude' | 'include' | 'only';

export interface ProjectListInput {
  list: ParsedList;
  spec: ListSpec;
  includeDeleted: boolean;
  archived?: ArchivedMode | undefined;
}

export interface ProjectsService {
  list(ctx: ProjectContext, input: ProjectListInput): Promise<{ rows: Record<string, unknown>[]; page: PageInfo; meta?: Record<string, unknown> }>;
  get(ctx: ProjectContext, ref: string, input: { expand: string[]; includeDeleted: boolean; includeArchived?: boolean | undefined; taskStatus?: readonly string[] | undefined }): Promise<{ view: Record<string, unknown>; etag: number; meta?: Record<string, unknown>; redirectTo?: string }>;
  create(ctx: ProjectContext, data: Record<string, unknown>, reason?: string): Promise<WrittenProject>;
  update(ctx: ProjectContext, ref: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<WrittenProject>;
  delete(ctx: ProjectContext, ref: string, ifMatch: number, reason?: string): Promise<WrittenProject & { view: { id: string; deleted: true } }>;
  restore(ctx: ProjectContext, ref: string, rank: number | undefined, reason?: string): Promise<WrittenProject>;
  /** OWN-D148: takes the project out of the plan and of every screen but Settings, Projects. One change set (`update { archived: true }`), undoable. The owner's. */
  archive(ctx: ProjectContext, ref: string, ifMatch: number, reason?: string): Promise<WrittenProject>;
  /** OWN-D148: puts an archived project back as it was. One change set (`update { archived: false }`), undoable. The owner's. */
  unarchive(ctx: ProjectContext, ref: string, ifMatch: number, reason?: string): Promise<WrittenProject>;
  renameKey(ctx: ProjectContext, ref: string, key: string, ifMatch: number, reason?: string): Promise<WrittenProject>;
  action(ctx: ProjectContext, name: 'activate' | 'pause' | 'resume' | 'complete' | 'defer' | 'cancel' | 'reopen', ref: string, body: Record<string, unknown>, ifMatch: number): Promise<WrittenProject>;
}

/** API-091: the `from` states of each lifecycle action, and the lifecycle each one enters. */
const ACTION_FROM: Record<'activate' | 'pause' | 'resume' | 'complete' | 'defer' | 'cancel' | 'reopen', readonly string[]> = {
  activate: ['proposed'],
  pause: ['active'],
  resume: ['paused'],
  complete: ['active', 'paused'],
  defer: ['proposed', 'active', 'paused'],
  cancel: ['proposed', 'active', 'paused', 'deferred'],
  reopen: ['complete', 'deferred', 'cancelled'],
};
const ACTION_TO: Record<'activate' | 'pause' | 'resume' | 'complete' | 'defer' | 'cancel' | 'reopen', string> = {
  activate: 'active', pause: 'paused', resume: 'active', complete: 'complete', defer: 'deferred', cancel: 'cancelled', reopen: 'active',
};

const ID_SHAPE = /^prj_[0-9A-HJKMNP-TV-Z]{26}$/;

export type ProjectResolver = (ctx: { access: AccessContext; session?: ClientSession | undefined }, ref: string, includeDeleted?: boolean, includeArchived?: boolean) => Promise<{ doc: StoredDoc; retired: boolean }>;

/**
 * Resolves a project reference (an id, a key or a retired key) for the project and attachment services; not an entry point.
 * OWN-D148: an archived project is not found unless `includeArchived` is set, so every read and write of a child (which all come through here) answers
 * the 404 of a project that does not exist.
 */
export function createProjectResolver(db: Db): ProjectResolver {
  const projects = db.collection('projects');
  const sess = (ctx: { session?: ClientSession | undefined }) => (ctx.session ? { session: ctx.session } : {});
  const resolve: ProjectResolver = async (ctx, ref, includeDeleted = false, includeArchived = false) => {
    const live: Filter<Document> = { ...(includeDeleted ? {} : { deletedAt: null }), ...(includeArchived ? {} : { archived: { $ne: true } }) };
    if (ID_SHAPE.test(ref)) {
      const doc = (await projects.findOne({ $and: [{ _id: ref as never }, live] }, sess(ctx))) as unknown as StoredDoc | null;
      if (!doc) throw notFound();
      return { doc, retired: false };
    }
    const byKey = (await projects.findOne({ $and: [{ key: ref }, live] }, sess(ctx))) as unknown as StoredDoc | null;
    if (byKey) return { doc: byKey, retired: false };
    const byOld = (await projects.findOne({ $and: [{ 'previousKeys.key': ref }, live] }, sess(ctx))) as unknown as StoredDoc | null;
    if (byOld) return { doc: byOld, retired: true };
    throw notFound();
  };
  return resolve;
}

export function createProjectsService(deps: ProjectsDeps): ProjectsService {
  const { db, changes } = deps;
  const projects = db.collection('projects');
  const sess = (ctx: { session?: ClientSession | undefined }) => (ctx.session ? { session: ctx.session } : {});

  const resolve = createProjectResolver(db);

  const written = async (ctx: ProjectContext, id: string, result: { changeSetId: string | null; warnings: OpWarning[]; sideEffects: WrittenProject['sideEffects'] }): Promise<WrittenProject> => {
    const doc = (await projects.findOne({ _id: id as never }, sess(ctx))) as unknown as StoredDoc | null;
    if (!doc) throw notFound();
    return { view: projectView(doc, ctx), etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
  };

  const update = async (ctx: ProjectContext, doc: StoredDoc, data: Record<string, unknown>, ifMatch: number, reason: string | undefined): Promise<WrittenProject> => {
    const result = await changes.apply(
      ctx,
      { operations: [{ op: 'update', entity: 'projects', id: doc._id, expectedVersion: ifMatch, data }], ...(reason !== undefined ? { reason } : {}) },
    );
    return written(ctx, doc._id, result);
  };

  const planPosition = async (ctx: ProjectContext): Promise<Map<string, number>> => {
    const all = (await projects.find(IN_THE_APP, { ...sess(ctx), projection: { _id: 1, key: 1, rank: 1, groupId: 1, lifecycle: 1, startDate: 1 } }).toArray()) as unknown as Document[];
    const order = planOrder(all.map((doc) => ({ id: String(doc._id), key: String(doc.key), rank: (doc.rank as number | null) ?? null, groupId: (doc.groupId as string | null) ?? null, lifecycle: String(doc.lifecycle), startDate: (doc.startDate as string | null) ?? null })));
    return new Map(order.map((id, index) => [id, index]));
  };

  const filterOf = async (ctx: ProjectContext, input: ProjectListInput): Promise<Filter<Document>> => {
    const { list } = input;
    const clauses: Filter<Document>[] = [];
    if (!input.includeDeleted) clauses.push({ deletedAt: null });
    // OWN-D148: archived projects are left out unless the caller asks for them (Settings, Projects does)
    if (input.archived === 'only') clauses.push({ archived: true });
    else if (input.archived !== 'include') clauses.push({ archived: { $ne: true } });
    const has = (field: string): boolean => list.filters.some((filter) => filter.field === field);
    // API section 3.4: with neither `inPlan` nor `lifecycle`, the list holds the proposed, active and paused projects
    if (!has('inPlan') && !has('lifecycle')) clauses.push({ lifecycle: { $in: ['proposed', 'active', 'paused'] } });
    for (const filter of list.filters) {
      const [first] = filter.values;
      switch (filter.field) {
        case 'lifecycle':
        case 'health':
        case 'type': // OWN-D47: was `kind`
        case 'visibility':
          clauses.push({ [filter.field]: { $in: filter.values } });
          break;
        case 'goalId':
          clauses.push({ goalIds: { $in: filter.values } });
          break;
        case 'tag':
          clauses.push({ tags: { $in: filter.values } });
          break;
        case 'groupId':
          clauses.push(filter.values.includes('none') ? { $or: [{ groupId: null }, { groupId: { $in: filter.values.filter((value) => value !== 'none') } }] } : { groupId: { $in: filter.values } });
          break;
        case 'personId': {
          const projectIds = await db.collection('assignments').distinct('projectId', { personId: { $in: filter.values } }, sess(ctx));
          clauses.push({ _id: { $in: projectIds } });
          break;
        }
        case 'inPlan':
          // OWN-D22: in the plan = a plan lifecycle (proposed, active, paused) and not deleted; a rank is not required
          // OWN-D148: an archived project is not in the plan, whatever its lifecycle
          clauses.push(first === true ? { ...IN_THE_APP, lifecycle: { $in: ['proposed', 'active', 'paused'] } } : { $or: [{ deletedAt: { $ne: null } }, { archived: true }, { lifecycle: { $nin: ['proposed', 'active', 'paused'] } }] });
          break;
        case 'rank':
          if (filter.op === 'in') clauses.push({ rank: { $in: filter.values } });
          else clauses.push({ rank: { [`$${filter.op}`]: first } });
          break;
        case 'externalRef':
          clauses.push({ externalRefKeys: { $in: filter.values.map((value) => String(value).toLowerCase()) } });
          break;
        case 'externalSystem':
          clauses.push({ externalRefKeys: { $regex: `^(${filter.values.map((value) => String(value).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}):` } });
          break;
        case 'hasExternalRef':
          clauses.push(first === true ? { 'externalRefKeys.0': { $exists: true } } : { externalRefKeys: { $size: 0 } });
          break;
        default:
          break;
      }
    }
    if (list.q !== null) {
      const pattern = substringPattern(list.q);
      clauses.push({ $or: ['title', 'key', 'summary', 'tags'].map((field) => ({ [field]: pattern })) });
    }
    return clauses.length === 0 ? {} : { $and: clauses };
  };

  /** The wire form of an embedded child: `externalRefKeys` is derived and never sent; internal fields go under redaction (DM-017). */
  const childOf = (entity: string, doc: Document, ctx: ProjectContext): Record<string, unknown> => {
    const view = viewOf(doc as unknown as StoredDoc, { hide: ['externalRefKeys'] });
    if (entity === 'waits') {
      // OWN-D25: the calculated first and last working day of the wait
      const span = waitSpan(String(doc.startDate), Number(doc.days));
      view.firstDay = span?.firstDay ?? doc.startDate;
      view.endDate = span?.endDate ?? doc.startDate;
    }
    return redacts(ctx) ? redactView(entity, structuredClone(view)) : view;
  };
  const nullsLast = (left: string | number | null | undefined, right: string | number | null | undefined): number => {
    const a = left ?? null;
    const b = right ?? null;
    return a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1;
  };
  const byOrder = (a: Document, b: Document): number => nullsLast(a.sortOrder as number, b.sortOrder as number) || nullsLast(String(a._id), String(b._id));

  /** Child expansions, goals, group, people and counts (API-056). `calc` adds `calc.schedule`; a forbidden member is omitted, never an error (V20). */
  const expandRows = async (ctx: ProjectContext, docs: StoredDoc[], expand: readonly string[], rows: Record<string, unknown>[], options: { taskStatus?: readonly string[] | undefined } = {}): Promise<Record<string, unknown> | undefined> => {
    if (expand.length === 0) return undefined;
    const ids = docs.map((doc) => doc._id);
    const people = new Set<string>();
    const mine = (list: Document[], id: string): Document[] => list.filter((child) => child.projectId === id);
    if (expand.includes('goals')) {
      const goalIds = [...new Set(docs.flatMap((doc) => (doc.goalIds as string[]) ?? []))];
      const goals = new Map((await db.collection('goals').find({ _id: { $in: goalIds as never[] } }, sess(ctx)).toArray()).map((goal) => [String(goal._id), viewOf(goal as unknown as StoredDoc)]));
      docs.forEach((doc, index) => void ((rows[index] as Record<string, unknown>).goals = ((doc.goalIds as string[]) ?? []).flatMap((id) => (goals.has(id) ? [goals.get(id)] : []))));
    }
    if (expand.includes('group')) {
      const groupIds = [...new Set(docs.flatMap((doc) => (doc.groupId ? [String(doc.groupId)] : [])))];
      const groups = new Map((await db.collection('groups').find({ _id: { $in: groupIds as never[] } }, sess(ctx)).toArray()).map((group) => [String(group._id), viewOf(group as unknown as StoredDoc)]));
      docs.forEach((doc, index) => void ((rows[index] as Record<string, unknown>).group = doc.groupId ? (groups.get(String(doc.groupId)) ?? null) : null));
    }
    if (expand.includes('attachments')) {
      const attachments = await db.collection('attachments').find({ projectId: { $in: ids as never[] } }, { ...sess(ctx), sort: { createdAt: 1, _id: 1 } }).toArray();
      docs.forEach((doc, index) => void ((rows[index] as Record<string, unknown>).attachments = mine(attachments, doc._id).map((attachment) => childOf('attachments', attachment, ctx))));
    }
    const wants = (name: string): boolean => expand.includes(name);
    const needs = (name: string): boolean => wants(name) || expand.includes('counts') || (expand.includes('people') && ['milestones', 'assignments', 'dependencies'].includes(name));
    const load = async (collection: string): Promise<Document[]> => db.collection(collection).find({ projectId: { $in: ids as never[] } }, sess(ctx)).toArray();
    const milestones = needs('milestones') ? await load('milestones') : [];
    const tasks = needs('tasks') ? await load('tasks') : [];
    const assignments = needs('assignments') ? await load('assignments') : [];
    const dependencies = needs('dependencies') ? await load('dependencies') : [];
    const waits = wants('waits') || expand.includes('counts') ? await load('waits') : [];
    // OWN-D148: an embedded dependency that waits on an archived project shows neither its name nor its id, as in `dependencies.list`
    const targetIds = wants('dependencies') ? [...new Set(dependencies.flatMap((dependency) => ((dependency.target as { projectId?: unknown } | null)?.projectId ? [String((dependency.target as { projectId: unknown }).projectId)] : [])))] : [];
    const archivedTargets = targetIds.length === 0 ? new Set<string>() : new Set((await projects.find({ _id: { $in: targetIds as never[] }, archived: true }, { ...sess(ctx), projection: { _id: 1 } }).toArray()).map((row) => String(row._id)));
    const dependencyOf = (doc: Document): Record<string, unknown> => {
      const view = childOf('dependencies', doc, ctx);
      const target = doc.target as { projectId?: unknown } | null;
      if (target?.projectId && archivedTargets.has(String(target.projectId))) {
        view.target = { archived: true };
        if (doc.type === 'project') view.title = ARCHIVED_NAME;
      }
      return view;
    };
    docs.forEach((doc, index) => {
      const row = rows[index] as Record<string, unknown>;
      const own = {
        milestones: mine(milestones, doc._id).sort((a, b) => nullsLast(a.date as string | null, b.date as string | null) || nullsLast(a.number as number | null, b.number as number | null) || nullsLast(String(a._id), String(b._id))),
        tasks: mine(tasks, doc._id).sort(byOrder),
        assignments: mine(assignments, doc._id).sort(byOrder),
        dependencies: mine(dependencies, doc._id).sort(byOrder),
        waits: mine(waits, doc._id).sort((a, b) => nullsLast(String(a.startDate), String(b.startDate)) || nullsLast(String(a._id), String(b._id))), // OWN-D25: in start-date order
      };
      if (expand.includes('milestones')) row.milestones = own.milestones.map((child) => childOf('milestones', child, ctx));
      if (expand.includes('tasks')) row.tasks = own.tasks.filter((task) => !options.taskStatus || options.taskStatus.includes(String(task.status))).map((child) => childOf('tasks', child, ctx));
      if (expand.includes('assignments')) row.assignments = own.assignments.map((child) => childOf('assignments', child, ctx));
      if (expand.includes('waits')) row.waits = own.waits.map((child) => childOf('waits', child, ctx));
      if (expand.includes('dependencies')) row.dependencies = own.dependencies.map(dependencyOf);
      if (expand.includes('counts')) {
        const plain = own.milestones.filter((milestone) => milestone.kind === 'milestone');
        row.counts = {
          milestones: { upcoming: plain.filter((milestone) => milestone.status === 'upcoming').length, done: plain.filter((milestone) => milestone.status === 'done').length },
          tasks: { notStarted: own.tasks.filter((task) => task.status === 'not-started').length, inProgress: own.tasks.filter((task) => task.status === 'in-progress').length, done: own.tasks.filter((task) => task.status === 'done').length },
          assignments: own.assignments.length,
          waits: own.waits.length,
          dependenciesOpen: own.dependencies.filter((dependency) => dependency.status === 'open').length,
        };
      }
      if (expand.includes('people')) {
        for (const assignment of own.assignments) people.add(String(assignment.personId));
        for (const dependency of own.dependencies) if (dependency.ownerId) people.add(String(dependency.ownerId));
      }
    });
    if (expand.includes('calc')) {
      // API-056, API-186: `calc.schedule` is the project's `ProjectSchedule`, null when it has none (deferred, cancelled, complete without a closure date)
      const schedules = await deps.plan.schedules({ session: ctx.session, access: ctx.access, today: ctx.today });
      docs.forEach((doc, index) => void ((rows[index] as Record<string, unknown>).calc = { schedule: schedules[doc._id] ?? null }));
    }
    const calcMeta = expand.includes('calc') ? { today: ctx.today, asOf: ctx.asOf ?? null } : {};
    if (!expand.includes('people')) return Object.keys(calcMeta).length > 0 ? calcMeta : undefined;
    const found = await db.collection('people').find({ _id: { $in: [...people] as never[] } }, { ...sess(ctx), projection: { name: 1, kind: 1 } }).toArray();
    return { ...calcMeta, people: Object.fromEntries(found.map((person) => [String(person._id), { name: person.name, kind: person.kind }])) };
  };

  return {
    async list(ctx, input) {
      authorize(ctx.actor, 'projects.list');
      const { list } = input;
      const docs = (await projects.find(await filterOf(ctx, input), sess(ctx)).toArray()) as unknown as StoredDoc[];
      const position = list.sort.some((entry) => entry.field === 'planOrder') ? await planPosition(ctx) : new Map<string, number>();
      // The list is a portfolio (tens of rows), so the order and the keyset cursor are computed here: `planOrder` is derived
      // over every in-plan project (BR-ORDER-4) and several sort members are nullable.
      const keyOf = (doc: StoredDoc, field: string): string | number | null => {
        switch (field) {
          case 'planOrder': return position.get(doc._id) ?? 1_000_000;
          case 'rank': return (doc.rank as number | null) ?? null;
          case 'startDate': return (doc.startDate as string | null) ?? null;
          case 'updatedAt': return (doc.updatedAt as Date).toISOString();
          case 'title': return String(doc.title).toLowerCase();
          case 'key': return String(doc.key);
          default: return doc._id;
        }
      };
      const compare = (left: string | number | null, right: string | number | null): number => (left === right ? 0 : left === null ? 1 : right === null ? -1 : left < right ? -1 : 1);
      const sorted = [...docs].sort((a, b) => {
        for (const { field, direction } of list.sort) {
          const result = compare(keyOf(a, field), keyOf(b, field));
          if (result !== 0) return result * direction;
        }
        return 0;
      });
      let start = 0;
      if (list.after) {
        const after = list.after;
        start = sorted.findIndex((doc) => {
          for (const [index, { field, direction }] of list.sort.entries()) {
            const result = compare(keyOf(doc, field), (after[index] ?? null) as string | number | null);
            if (result !== 0) return result * direction > 0;
          }
          return false;
        });
        if (start === -1) start = sorted.length;
      }
      const slice = sorted.slice(start, start + list.limit + 1);
      const hasMore = slice.length > list.limit;
      const pageDocs = hasMore ? slice.slice(0, list.limit) : slice;
      const last = pageDocs.at(-1);
      const page: PageInfo = {
        limit: list.limit,
        hasMore,
        nextCursor: hasMore && last ? encodeCursor({ operation: list.operation, sortKey: list.sortKey, filterKey: list.filterKey, after: list.sort.map((entry) => keyOf(last, entry.field)) }) : null,
      };
      if (list.count) page.total = docs.length;
      const rows = pageDocs.map((doc) => projectView(doc, ctx));
      const expanded = await expandRows(ctx, pageDocs, list.expand, rows);
      const meta = { ...(redacts(ctx) ? { redacted: redactedPatterns('projects', '/data/*') } : {}), ...expanded };
      return { rows, page, ...(Object.keys(meta).length > 0 ? { meta } : {}) };
    },

    async get(ctx, ref, input) {
      authorize(ctx.actor, 'projects.get');
      const { doc, retired } = await resolve(ctx, ref, input.includeDeleted, input.includeArchived === true);
      if (retired) return { view: {}, etag: doc.version, redirectTo: `/api/v1/projects/${String(doc.key)}` };
      const rows = [projectView(doc, ctx)];
      const expanded = await expandRows(ctx, [doc], input.expand, rows, { taskStatus: input.taskStatus });
      const meta = { ...(redacts(ctx) ? { redacted: redactedPatterns('projects', '/data') } : {}), ...expanded };
      return { view: rows[0] as Record<string, unknown>, etag: doc.version, ...(Object.keys(meta).length > 0 ? { meta } : {}) };
    },

    async create(ctx, data, reason) {
      authorize(ctx.actor, 'projects.create');
      const result = await changes.apply(ctx, { operations: [{ op: 'create', entity: 'projects', data }], ...(reason !== undefined ? { reason } : {}) });
      return written(ctx, result.entities.find((entity) => entity.entityType === 'projects' && entity.action === 'create')?.entityId ?? '', result);
    },

    async update(ctx, ref, patch, ifMatch, reason) {
      authorize(ctx.actor, 'projects.update');
      // OWN-D148: an archived project is found here so that the write is refused in plain words (`project.archived`) and `{ archived: false }` can bring it back
      const { doc } = await resolve(ctx, ref, false, true);
      return update(ctx, doc, patch, ifMatch, reason);
    },

    async delete(ctx, ref, ifMatch, reason) {
      authorize(ctx.actor, 'projects.delete');
      const { doc } = await resolve(ctx, ref, false, true); // OWN-D148: an archived project can be deleted
      const result = await changes.apply(ctx, { operations: [{ op: 'delete', entity: 'projects', id: doc._id, expectedVersion: ifMatch }], ...(reason !== undefined ? { reason } : {}) });
      const after = (await projects.findOne({ _id: doc._id as never }, sess(ctx))) as unknown as StoredDoc | null;
      return { view: { id: doc._id, deleted: true }, etag: after?.version ?? ifMatch + 1, changeSetId: result.changeSetId, warnings: result.warnings, sideEffects: result.sideEffects };
    },

    async restore(ctx, ref, rank, reason) {
      authorize(ctx.actor, 'projects.restore');
      const { doc } = await resolve(ctx, ref, true, true);
      if (doc.deletedAt == null) throw notFound(); // API-173: `deletedAt != null` is the precondition
      const result = await changes.restore(ctx, { entity: 'projects', id: doc._id, rank, reason });
      return written(ctx, doc._id, result);
    },

    async archive(ctx, ref, ifMatch, reason) {
      authorize(ctx.actor, 'projects.archive');
      const { doc } = await resolve(ctx, ref, false, true);
      return update(ctx, doc, { archived: true }, ifMatch, reason);
    },

    async unarchive(ctx, ref, ifMatch, reason) {
      authorize(ctx.actor, 'projects.unarchive');
      const { doc } = await resolve(ctx, ref, false, true);
      return update(ctx, doc, { archived: false }, ifMatch, reason);
    },

    async renameKey(ctx, ref, key, ifMatch, reason) {
      authorize(ctx.actor, 'projects.renameKey');
      const { doc } = await resolve(ctx, ref, false, true);
      return update(ctx, doc, { key }, ifMatch, reason);
    },

    async action(ctx, name, ref, body, ifMatch) {
      authorize(ctx.actor, `projects.${name}`);
      const { doc } = await resolve(ctx, ref, false, true);
      if (doc.archived === true) throw archivedRefusal(); // OWN-D148: before the lifecycle table is read
      const reason = body.reason as string | undefined;
      // API-091: an action leaves only the states of its row of the table; anything else is 409 with the row's `from` list
      const allowed = ACTION_FROM[name];
      if (!allowed.includes(String(doc.lifecycle))) {
        const to = name === 'reopen' ? ((body.lifecycle as string | undefined) ?? 'active') : ACTION_TO[name];
        throw new DomainError('lifecycle_transition_invalid', {
          detail: `A project cannot go from ${String(doc.lifecycle)} to ${to}.`,
          errors: [{ source: 'body', path: '/lifecycle', code: 'lifecycle_transition_invalid', message: `${name} applies from ${allowed.join(', ')}.` }],
          extra: { from: doc.lifecycle, to, allowedFrom: [...allowed] },
        });
      }
      let data: Record<string, unknown>;
      switch (name) {
        case 'activate':
        case 'resume':
          data = { lifecycle: 'active' };
          break;
        case 'pause':
          data = { lifecycle: 'paused', ...(body.healthNote !== undefined ? { healthNote: body.healthNote } : {}) };
          break;
        case 'complete':
        case 'defer':
        case 'cancel':
          // API-091: the convenience routes default the closure date to today
          data = { lifecycle: { complete: 'complete', defer: 'deferred', cancel: 'cancelled' }[name], closure: { date: (body.date as string | undefined) ?? ctx.today, ...(body.outcome !== undefined ? { outcome: body.outcome } : {}) } };
          break;
        default:
          // reopen: a `rank` that is given is stored as is (OWN-D24: a plain field); absent leaves the stored one
          data = { lifecycle: (body.lifecycle as string | undefined) ?? 'active', ...('rank' in body ? { rank: body.rank } : {}) };
      }
      return update(ctx, doc, data, ifMatch, reason);
    },
  };
}
