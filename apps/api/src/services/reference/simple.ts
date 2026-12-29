// Goals, groups and events (DM-160, DM-161, DM-410): plain reference lists with name or date rules. Writes are change
// sets; deletes are hard (audit keeps the prior document); a goal or group still used by a project is `in_use`.
import type { PageInfo } from '../../registry/types.ts';
import { validationError } from '../../problem/problem.ts';
import { authorize } from '../authorize.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import type { RefContext, RefDeps, Written } from './context.ts';
import { viewOf } from './views.ts';
import { crudParts } from './crud.ts';
import type { ListedInput } from './crud.ts';

const CI = { locale: 'en', strength: 2 } as const;

type ListIn = ListedInput & { archived?: boolean | undefined; projectId?: string | undefined };
type ListOut = Promise<{ rows: Record<string, unknown>[]; page: PageInfo }>;
type GetOut = Promise<{ view: Record<string, unknown>; etag: number }>;
type DeleteOut = Promise<Written<{ id: string; deleted: true }>>;

export interface GoalsService {
  list(ctx: RefContext, input: ListIn): ListOut;
  get(ctx: RefContext, id: string): GetOut;
  create(ctx: RefContext, data: Record<string, unknown>, reason?: string): Promise<Written>;
  update(ctx: RefContext, id: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<Written>;
  delete(ctx: RefContext, id: string, ifMatch: number, reason?: string): DeleteOut;
  reorder(ctx: RefContext, goalIds: string[], reason?: string): Promise<{ rows: Record<string, unknown>[]; changeSetId: string | null; warnings: Written['warnings'] }>;
}
export interface GroupsService {
  list(ctx: RefContext, input: ListIn): ListOut;
  get(ctx: RefContext, id: string): GetOut;
  create(ctx: RefContext, data: Record<string, unknown>, reason?: string): Promise<Written>;
  update(ctx: RefContext, id: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<Written>;
  delete(ctx: RefContext, id: string, ifMatch: number, reason?: string): DeleteOut;
}
export interface EventsService {
  list(ctx: RefContext, input: ListIn): ListOut;
  get(ctx: RefContext, id: string): GetOut;
  create(ctx: RefContext, data: Record<string, unknown>, reason?: string): Promise<Written>;
  update(ctx: RefContext, id: string, patch: Record<string, unknown>, ifMatch: number, reason?: string): Promise<Written>;
  delete(ctx: RefContext, id: string, ifMatch: number, reason?: string): DeleteOut;
}

export function createGoalsService(deps: RefDeps): GoalsService {
  const part = crudParts(deps, 'goals');
  return {
    list: (ctx, input) => (authorize(ctx.actor, 'goals.list'), part.list(ctx, input, input.archived === undefined ? {} : { archived: input.archived })),
    get: (ctx, id) => (authorize(ctx.actor, 'goals.get'), part.get(ctx, id)),
    create: (ctx, data, reason) => (authorize(ctx.actor, 'goals.create'), part.create(ctx, data, reason)),
    update: (ctx, id, patch, ifMatch, reason) => (authorize(ctx.actor, 'goals.update'), part.update(ctx, id, patch, ifMatch, reason)),
    delete: (ctx, id, ifMatch, reason) => (authorize(ctx.actor, 'goals.delete'), part.delete(ctx, id, ifMatch, reason)),
    async reorder(ctx, goalIds, reason) {
      authorize(ctx.actor, 'goals.reorder');
      const goals = await deps.repo.find(ctx.access, 'goals', {}, { session: ctx.session });
      const live = goals.map((goal) => goal._id).sort();
      const given = [...goalIds].sort();
      if (new Set(goalIds).size !== goalIds.length || live.length !== given.length || live.some((id, index) => id !== given[index])) {
        throw validationError([{ source: 'body', path: '/goalIds', code: 'invalid_value', message: 'goalIds must list every goal exactly once.' }]);
      }
      const byId = new Map(goals.map((goal) => [goal._id, goal]));
      // `concurrency: none`: the versions are read in the transaction; only goals whose position changes are written
      const operations = goalIds.flatMap((id, index) => {
        const goal = byId.get(id) as StoredDoc;
        return goal.sortOrder === index ? [] : [{ op: 'update', entity: 'goals', id, expectedVersion: goal.version, data: { sortOrder: index } }];
      });
      const result = operations.length === 0 ? { changeSetId: null, warnings: [] } : await deps.changes.apply(ctx, { operations, ...(reason !== undefined ? { reason } : {}) });
      const after = await deps.repo.find(ctx.access, 'goals', {}, { session: ctx.session, sort: { sortOrder: 1, name: 1 }, collation: CI });
      return { rows: after.map((doc) => viewOf(doc)), changeSetId: result.changeSetId, warnings: result.warnings };
    },
  };
}

export function createGroupsService(deps: RefDeps): GroupsService {
  const part = crudParts(deps, 'groups');
  return {
    list: (ctx, input) => (authorize(ctx.actor, 'groups.list'), part.list(ctx, input, input.archived === undefined ? {} : { archived: input.archived })),
    get: (ctx, id) => (authorize(ctx.actor, 'groups.get'), part.get(ctx, id)),
    create: (ctx, data, reason) => (authorize(ctx.actor, 'groups.create'), part.create(ctx, data, reason)),
    update: (ctx, id, patch, ifMatch, reason) => (authorize(ctx.actor, 'groups.update'), part.update(ctx, id, patch, ifMatch, reason)),
    delete: (ctx, id, ifMatch, reason) => (authorize(ctx.actor, 'groups.delete'), part.delete(ctx, id, ifMatch, reason)),
  };
}

export function createEventsService(deps: RefDeps): EventsService {
  const part = crudParts(deps, 'events');
  return {
    list: (ctx, input) => (authorize(ctx.actor, 'events.list'), part.list(ctx, input, {}, { projectId: 'projectIds' })),
    get: (ctx, id) => (authorize(ctx.actor, 'events.get'), part.get(ctx, id)),
    create: (ctx, data, reason) => (authorize(ctx.actor, 'events.create'), part.create(ctx, data, reason)),
    update: (ctx, id, patch, ifMatch, reason) => (authorize(ctx.actor, 'events.update'), part.update(ctx, id, patch, ifMatch, reason)),
    delete: (ctx, id, ifMatch, reason) => (authorize(ctx.actor, 'events.delete'), part.delete(ctx, id, ifMatch, reason)),
  };
}
