// People and their availability history (DM-140..142, API section 3.3, API-178). Every write is a change set; the
// `people.capacity.*` operations are sugar that build one `people` update with the whole resulting array.
import { IN_THE_APP } from '../changes/archived.ts';
import type { Db, Document, Filter } from 'mongodb';
import { capacityAt, foldName } from '@pp/engine/internal';
import { filterOf } from '../list-query.ts';
import { encodeCursor } from '../../http/list.ts';
import type { ParsedList, ListSpec } from '../../http/list.ts';
import type { PageInfo } from '../../registry/types.ts';
import { DomainError, validationError } from '../../problem/problem.ts';
import type { PlanCalculator } from '../plan/index.ts';
import { authorize } from '../authorize.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import type { RefContext, RefDeps, Written } from './context.ts';
import { personView } from './views.ts';

type Row = { from: string | null; percent: number | null; note: string | null };

export interface PeopleService {
  list(ctx: RefContext, input: { list: ParsedList; spec: ListSpec; counts: boolean; includeDeleted: boolean }): Promise<{ rows: Record<string, unknown>[]; page: PageInfo }>;
  get(ctx: RefContext, id: string, includeDeleted: boolean): Promise<{ view: Record<string, unknown>; etag: number }>;
  create(ctx: RefContext, data: Record<string, unknown>, reason?: string): Promise<Written>;
  update(ctx: RefContext, id: string, patch: Record<string, unknown>, ifMatch: number, reason?: string, include?: 'loadImpact'): Promise<Written>;
  delete(ctx: RefContext, id: string, ifMatch: number, reason?: string): Promise<Written<{ id: string; deleted: true }>>;
  restore(ctx: RefContext, id: string, reason?: string): Promise<Written>;
  reorder(ctx: RefContext, personIds: string[], reason?: string): Promise<Written<{ peopleOrder: string[] }>>;
  capacityList(ctx: RefContext, id: string): Promise<{ rows: Row[]; etag: number }>;
  capacityReplace(ctx: RefContext, id: string, rows: Record<string, unknown>[], ifMatch: number, reason?: string, include?: 'loadImpact'): Promise<Written>;
  capacitySet(ctx: RefContext, id: string, from: string, input: { percent: number | null; note?: string | null | undefined; expectedVersion?: number | undefined }, reason?: string): Promise<Written & { created: boolean }>;
  capacityDelete(ctx: RefContext, id: string, from: string, ifMatch: number, reason?: string): Promise<Written>;
}

const notFound = (): DomainError => new DomainError('not_found', { detail: 'No such resource.' });
const fromOf = (path: string): string | null => (path === 'start' ? null : path);

/** `settings.peopleOrder` position, then name (case-insensitive), as a text key that sorts like the rule (DM-101). */
function orderKey(doc: StoredDoc, order: readonly string[]): string {
  const at = order.indexOf(doc._id);
  return at >= 0 ? `0|${String(at).padStart(6, '0')}` : `1|${foldName(String(doc.name))}`;
}

export function createPeopleService(deps: RefDeps & { db: Db; plan: PlanCalculator }): PeopleService {
  const { changes, repo, db, plan } = deps;
  const sessionOf = (ctx: RefContext) => (ctx.session ? { session: ctx.session } : {});
  const person = async (ctx: RefContext, id: string, includeDeleted = false): Promise<StoredDoc> => {
    const doc = await repo.byId(ctx.access, 'people', id, { session: ctx.session, includeDeleted });
    if (!doc) throw notFound();
    return doc;
  };
  const written = async (ctx: RefContext, id: string, result: { changeSetId: string | null; warnings: Written['warnings'] }): Promise<Written> => {
    const doc = await person(ctx, id, true);
    return { view: personView(doc, ctx.access), etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings };
  };
  /** API-183: an availability write reports the load cells it moved; the reads join the write's transaction (HTTP writes always run in one). */
  const withImpact = async (ctx: RefContext, id: string, wanted: boolean, run: () => Promise<{ changeSetId: string | null; warnings: Written['warnings'] }>): Promise<Written> => {
    if (!wanted || !ctx.session) return written(ctx, id, await run());
    const measured = await plan.withLoadImpact({ session: ctx.session, access: ctx.access, today: ctx.today }, run);
    return { ...(await written(ctx, id, measured.result)), loadImpact: { value: measured.loadImpact as unknown as Record<string, unknown>, truncated: measured.truncated } };
  };
  const updateCapacity = async (ctx: RefContext, id: string, capacity: Record<string, unknown>[], expectedVersion: number, reason: string | undefined, impact: boolean): Promise<Written> =>
    withImpact(ctx, id, impact, () => changes.apply(ctx, { operations: [{ op: 'update', entity: 'people', id, expectedVersion, data: { capacity } }], ...(reason !== undefined ? { reason } : {}) }));
  return {
    async list(ctx, input) {
      authorize(ctx.actor, 'people.list');
      const { list, spec } = input;
      const settings = await repo.byId(ctx.access, 'settings', 'settings', { session: ctx.session });
      const order = ((settings?.peopleOrder as string[] | undefined) ?? []);
      const base: Filter<Document> = input.includeDeleted ? {} : { deletedAt: null };
      const docs = (await repo.handle(ctx.access, 'people').find(filterOf(list, spec, base), ctx.session ? { session: ctx.session } : {}).toArray()) as unknown as StoredDoc[];
      // The list is small (the team), so ordering and paging happen here: `order` is computed, `name` is case-insensitive.
      const keyOf = (doc: StoredDoc, field: string): string | number => (field === 'order' ? orderKey(doc, order) : field === 'id' ? doc._id : foldName(String(doc.name)));
      const sorted = [...docs].sort((a, b) => {
        for (const { field, direction } of list.sort) {
          const left = keyOf(a, field);
          const right = keyOf(b, field);
          if (left !== right) return (left < right ? -1 : 1) * direction;
        }
        return 0;
      });
      let start = 0;
      if (list.after) {
        const after = list.after;
        start = sorted.findIndex((doc) => {
          for (const [index, { field, direction }] of list.sort.entries()) {
            const left = keyOf(doc, field);
            const right = after[index] as string | number;
            if (left !== right) return (left < right ? -1 : 1) * direction > 0;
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
      // open assignments: those on a project still in the plan (proposed, active or paused), a deleted or archived (OWN-D148) project excluded
      const open = new Map<string, number>();
      if (input.counts) {
        const live = new Set((await db.collection('projects').find({ ...IN_THE_APP, lifecycle: { $in: ['proposed', 'active', 'paused'] } }, { ...sessionOf(ctx), projection: { _id: 1 } }).toArray()).map((row) => String(row._id)));
        for (const row of await db.collection('assignments').find({ personId: { $in: pageDocs.map((doc) => doc._id) as never[] } }, { ...sessionOf(ctx), projection: { personId: 1, projectId: 1 } }).toArray()) {
          if (live.has(String(row.projectId))) open.set(String(row.personId), (open.get(String(row.personId)) ?? 0) + 1);
        }
      }
      const rows = pageDocs.map((doc) => {
        const view = personView(doc, ctx.access);
        // API section 3.3: availability today as a percentage (null when not set); assignments exist from P4
        if (input.counts) {
          const now = capacityAt({ capacity: (doc.capacity as Row[]) ?? [] }, ctx.today);
          view.capacityNow = now === null ? null : Math.round(now * 1000) / 10;
          view.openAssignments = open.get(String(doc._id)) ?? 0;
        }
        return view;
      });
      return { rows, page };
    },
    async get(ctx, id, includeDeleted) {
      authorize(ctx.actor, 'people.get');
      const doc = await person(ctx, id, includeDeleted);
      return { view: personView(doc, ctx.access), etag: doc.version };
    },
    async create(ctx, data, reason) {
      authorize(ctx.actor, 'people.create');
      const result = await changes.apply(ctx, { operations: [{ op: 'create', entity: 'people', data }], ...(reason !== undefined ? { reason } : {}) });
      return written(ctx, result.entities.find((entity) => entity.entityType === 'people')?.entityId ?? '', result);
    },
    async update(ctx, id, patch, ifMatch, reason, include) {
      authorize(ctx.actor, 'people.update');
      return withImpact(ctx, id, include === 'loadImpact', () => changes.apply(ctx, { operations: [{ op: 'update', entity: 'people', id, expectedVersion: ifMatch, data: patch }], ...(reason !== undefined ? { reason } : {}) }));
    },
    async delete(ctx, id, ifMatch, reason) {
      authorize(ctx.actor, 'people.delete');
      const result = await changes.apply(ctx, { operations: [{ op: 'delete', entity: 'people', id, expectedVersion: ifMatch }], ...(reason !== undefined ? { reason } : {}) });
      const doc = await person(ctx, id, true);
      return { view: { id, deleted: true }, etag: doc.version, changeSetId: result.changeSetId, warnings: result.warnings };
    },
    async restore(ctx, id, reason) {
      authorize(ctx.actor, 'people.restore');
      const result = await changes.restore(ctx, { entity: 'people', id, reason });
      return written(ctx, id, result);
    },
    async reorder(ctx, personIds, reason) {
      authorize(ctx.actor, 'people.reorder');
      // API section 3.3: a permutation of the non-deleted people; anything else is 422
      const live = (await repo.find(ctx.access, 'people', {}, { session: ctx.session })).map((doc) => doc._id).sort();
      const given = [...personIds].sort();
      if (new Set(personIds).size !== personIds.length || live.length !== given.length || live.some((id, index) => id !== given[index])) {
        throw validationError([{ source: 'body', path: '/personIds', code: 'invalid_value', message: 'personIds must list every person who is not deleted exactly once.' }]);
      }
      const settings = await repo.byId(ctx.access, 'settings', 'settings', { session: ctx.session });
      if (!settings) throw notFound();
      const result = await changes.apply(ctx, { operations: [{ op: 'update', entity: 'settings', id: 'settings', expectedVersion: settings.version, data: { peopleOrder: personIds } }], ...(reason !== undefined ? { reason } : {}) });
      const after = await repo.byId(ctx.access, 'settings', 'settings', { session: ctx.session });
      return { view: { peopleOrder: (after?.peopleOrder as string[]) ?? personIds }, etag: after?.version ?? settings.version, changeSetId: result.changeSetId, warnings: result.warnings };
    },
    async capacityList(ctx, id) {
      authorize(ctx.actor, 'people.capacity.list');
      const doc = await person(ctx, id);
      return { rows: (doc.capacity as Row[]) ?? [], etag: doc.version };
    },
    async capacityReplace(ctx, id, rows, ifMatch, reason, include) {
      authorize(ctx.actor, 'people.capacity.replace');
      return updateCapacity(ctx, id, rows, ifMatch, reason, include === 'loadImpact');
    },
    async capacitySet(ctx, id, from, input, reason) {
      authorize(ctx.actor, 'people.capacity.set');
      const doc = await person(ctx, id);
      const rows = ((doc.capacity as Row[]) ?? []).map((row) => ({ ...row }));
      const key = fromOf(from);
      const at = rows.findIndex((row) => row.from === key);
      const next: Row = { from: key, percent: input.percent, note: input.note ?? (at >= 0 ? (rows[at] as Row).note : null) };
      if (at >= 0) rows[at] = next;
      else rows.push(next);
      const result = await updateCapacity(ctx, id, rows, input.expectedVersion ?? doc.version, reason, true);
      return { ...result, created: at < 0 };
    },
    async capacityDelete(ctx, id, from, ifMatch, reason) {
      authorize(ctx.actor, 'people.capacity.delete');
      const doc = await person(ctx, id);
      const key = fromOf(from);
      const rows = ((doc.capacity as Row[]) ?? []).filter((row) => row.from !== key);
      if (rows.length === ((doc.capacity as Row[]) ?? []).length) throw notFound();
      return updateCapacity(ctx, id, rows, ifMatch, reason, false);
    },
  };
}
