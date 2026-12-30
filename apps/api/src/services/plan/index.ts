// API section 4: the plan read-model service. One entry point per operation (CV-03); each loads the plan in one database snapshot
// (API-106), builds the context once, calls the model builder and shapes the result (`fields`, `compact`). Reads are not
// audited and write nothing.
import type { ClientSession, Db } from 'mongodb';
import { validationError } from '../../problem/problem.ts';
import type { PageInfo } from '../../registry/types.ts';
import { authorize } from '../authorize.ts';
import { encodeFeedCursor } from '../changes/feed-cursor.ts';
import type { Clock } from '../clock.ts';
import type { AccessContext } from '../context.ts';
import { computeSchedules } from '@pp/engine';
import type { ProjectSchedule } from '@pp/engine';
import { loadPlanDocs, overlay, planOf, toSnapshot } from './data.ts';
import type { LoadHooks, PendingDocs, PlanDocs } from './data.ts';
import { computeImpact, loadImpact } from './impact.ts';
import type { LoadImpactResult } from './impact.ts';
import { buildContext, shownRate } from './context.ts';
import type { PlanContext, ReadInput } from './context.ts';
import * as models from './models.ts';
import type { Model, Query } from './models.ts';
import { timed } from './timing.ts';

export interface PlanReadContext {
  access: AccessContext;
  actor: { userId: string; tokenId?: string | null; name: string; tool?: string | null };
  today: string;
  asOf: string | null;
  audience: 'internal' | 'presentation';
}

export interface ModelResult { data: unknown; meta: Record<string, unknown>; page?: PageInfo }

export interface PlanService {
  summary(ctx: PlanReadContext, query: Query): Promise<ModelResult>;
  roadmap(ctx: PlanReadContext, query: Query): Promise<ModelResult>;
  load(ctx: PlanReadContext, query: Query): Promise<ModelResult>;
  quarters(ctx: PlanReadContext, query: Query): Promise<ModelResult>;
  dependencyTracker(ctx: PlanReadContext, query: Query): Promise<ModelResult>;
  events(ctx: PlanReadContext, query: Query): Promise<ModelResult>;
  scheduleNotes(ctx: PlanReadContext, query: Query): Promise<ModelResult>;
  health(ctx: PlanReadContext, query: Query): Promise<ModelResult>;
  sizing(ctx: PlanReadContext, ref: string, query: Query): Promise<ModelResult>;
  finishBy(ctx: PlanReadContext, ref: string, query: Query): Promise<ModelResult>;
  goals(ctx: PlanReadContext, query: Query): Promise<ModelResult>;
  projects(ctx: PlanReadContext, query: Query): Promise<ModelResult>;
  project(ctx: PlanReadContext, ref: string, query: Query): Promise<ModelResult>;
  person(ctx: PlanReadContext, personId: string, query: Query): Promise<ModelResult>;
}

/** What other services use of the plan calculation: not entry points of the read models (no `authorize`; the caller's service has authorised). */
export interface PlanCalculator {
  /** API-141: the engine impact of a dry run, on the documents the open transaction reads and the ones the change set would write. */
  previewImpact(args: { session: ClientSession; access: AccessContext; today: string; docs: Record<string, ReadonlyMap<string, unknown>>; loadAfter?: boolean | undefined }): Promise<Record<string, unknown>>;
  /** API-056: the schedules of every non-deleted project (`calc.schedule` of `expand=calc`), on one snapshot that joins the caller's transaction when given. */
  schedules(args: { session?: ClientSession | undefined; access: AccessContext; today: string }): Promise<Record<string, ProjectSchedule>>;
  /** API-183, P07-AC-01: runs `work` (a write in the open transaction) and reports the load cells it changed (at most `LOAD_IMPACT_CELLS`). */
  withLoadImpact<T>(args: { session: ClientSession; access: AccessContext; today: string }, work: () => Promise<T>): Promise<{ result: T; loadImpact: LoadImpactResult; truncated: boolean }>;
}

/** `meta.loadImpact` of an availability write holds at most this many changed cells (P07-AC-01). */
export const LOAD_IMPACT_CELLS = 12;

export interface PlanDeps {
  db: Db;
  clock: Clock;
  /** The test hook of P05-AC-27; never set in production. */
  hooks?: LoadHooks | undefined;
  appVersion: string;
}

// ---- fields and compact (API-055, API-058) -------------------------------------------------------------------------------------

const ID_PREFIX = /^(per|gol|grp|prj)_[0-9A-HJKMNP-TV-Z]{26}$/;
const AUDIT_MEMBERS = new Set(['createdAt', 'createdBy', 'updatedAt', 'updatedBy']);
const MD_MEMBERS = new Set(['brief', 'outcome', 'summary', 'description', 'doneWhen']);

function pick(value: unknown, path: string[]): unknown {
  let node: unknown = value;
  for (const segment of path) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return node;
}

function setPath(target: Record<string, unknown>, path: string[], value: unknown): void {
  let node = target;
  for (const segment of path.slice(0, -1)) {
    const next = node[segment];
    if (next === null || typeof next !== 'object' || Array.isArray(next)) node[segment] = {};
    node = node[segment] as Record<string, unknown>;
  }
  node[path.at(-1) as string] = value;
}

function applyFields(data: unknown, fields: string[]): unknown {
  const sample = Array.isArray(data) ? data[0] : data;
  if (sample !== undefined && sample !== null && typeof sample === 'object') {
    const unknown = fields.filter((field) => pick(sample, field.split('.')) === undefined && !(field.split('.')[0] as string in (sample as object)));
    if (unknown.length > 0) throw validationError(unknown.map((field) => ({ source: 'query' as const, path: 'fields', code: 'unknown_field', message: `Unknown field ${field}.` })));
  }
  const one = (item: unknown): unknown => {
    if (item === null || typeof item !== 'object') return item;
    const out: Record<string, unknown> = {};
    for (const field of fields) {
      const path = field.split('.');
      const value = pick(item, path);
      if (value !== undefined) setPath(out, path, value);
    }
    return out;
  };
  return Array.isArray(data) ? data.map(one) : one(data);
}

function compactValue(value: unknown, pointer: string, root: boolean, labels: Map<string, string>, truncated: string[], names: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') {
    if (ID_PREFIX.test(value)) { const name = names.get(value); if (name !== undefined) labels.set(value, name); }
    return value;
  }
  if (Array.isArray(value)) return value.map((item, index) => compactValue(item, `${pointer}/${index}`, false, labels, truncated, names));
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (child === null || (typeof child === 'object' && !Array.isArray(child) && Object.keys(child).length === 0)) continue;
    if (!root && AUDIT_MEMBERS.has(key)) continue;
    let next = compactValue(child, `${pointer}/${key}`, false, labels, truncated, names);
    if (typeof next === 'string' && MD_MEMBERS.has(key) && next.length > 500) { next = `${next.slice(0, 500)}…`; truncated.push(`${pointer}/${key}`); }
    out[key] = next;
  }
  return out;
}

function shape(model: Model, query: Query, names: ReadonlyMap<string, string>, fieldsAllowed: boolean): ModelResult {
  let data = model.data;
  if (query.fields !== undefined) {
    if (!fieldsAllowed) throw validationError([{ source: 'query', path: 'fields', code: 'unknown_parameter', message: 'This model does not accept fields.' }]);
    data = applyFields(data, String(query.fields).split(',').map((field) => field.trim()).filter((field) => field !== ''));
  }
  let meta = model.meta;
  if (query.compact === 'true') {
    const labels = new Map<string, string>();
    const truncated: string[] = [];
    data = compactValue(data, '/data', true, labels, truncated, names);
    meta = { ...meta, labels: Object.fromEntries(labels), ...(truncated.length > 0 ? { truncated } : {}) };
  }
  return { data, meta, ...(model.page ? { page: model.page } : {}) };
}

function nameMap(ctx: PlanContext): Map<string, string> {
  const out = new Map<string, string>();
  for (const doc of ctx.docs.people) out.set(doc._id, String(doc.name));
  for (const doc of ctx.docs.goals) out.set(doc._id, String(doc.name));
  for (const doc of ctx.docs.groups) out.set(doc._id, String(doc.name));
  for (const doc of ctx.docs.projects) out.set(doc._id, ctx.hidden.has(doc._id) ? ctx.hiddenLabel : String(doc.planTitle ?? doc.title));
  return out;
}

export function createPlanService(deps: PlanDeps): PlanService & PlanCalculator {
  const { db } = deps;

  /** The snapshot of one request; also used by `changes.preview` and `meta.loadImpact` through `contextOf`. */
  async function context(ctx: PlanReadContext): Promise<PlanContext> {
    const docs = await loadPlanDocs(ctx.access, db, { hooks: deps.hooks });
    return contextOf(docs, ctx);
  }
  const contextOf = (docs: PlanDocs, ctx: PlanReadContext): PlanContext => {
    const input: ReadInput = { access: ctx.access, today: ctx.today, asOf: ctx.asOf, audience: ctx.audience, generatedAt: deps.clock.now().toISOString() };
    return buildContext(docs, input);
  };
  const run = async (ctx: PlanReadContext, query: Query, fields: boolean, build: (c: PlanContext) => Model | Promise<Model>): Promise<ModelResult> => {
    const c = await context(ctx);
    const model = await timed('engine', () => build(c));
    return shape(model, query, nameMap(c), fields);
  };

  const input = (access: AccessContext, today: string): ReadInput => ({ access, today, asOf: null, audience: 'internal', generatedAt: deps.clock.now().toISOString() });

  return {
    async previewImpact({ session, access, today, docs, loadAfter = false }) {
      const before = await loadPlanDocs(access, db, { session, hooks: undefined });
      const after = overlay(before, docs as PendingDocs);
      return timed('engine', () => computeImpact(buildContext(before, input(access, today)), buildContext(after, input(access, today)), loadAfter));
    },
    async schedules({ session, access, today }) {
      const docs = await loadPlanDocs(access, db, { session });
      return timed('engine', () => Object.fromEntries(Object.entries(computeSchedules(toSnapshot(planOf(docs).docs), today)).map(([id, schedule]) => [id, shownRate(schedule)]))); // OWN-D148: an archived project has no schedule
    },
    async withLoadImpact({ session, access, today }, work) {
      const before = buildContext(await loadPlanDocs(access, db, { session }), input(access, today));
      const result = await work();
      const after = buildContext(await loadPlanDocs(access, db, { session }), input(access, today));
      const full = loadImpact(before, after);
      const truncated = full.changedCells.length > LOAD_IMPACT_CELLS;
      return { result, loadImpact: { ...full, changedCells: full.changedCells.slice(0, LOAD_IMPACT_CELLS) }, truncated };
    },
    summary(ctx, query) {
      authorize(ctx.actor, 'plan.summary');
      return run(ctx, query, true, async (c) => {
        const newest = await db.collection<{ _id: number }>('changeFeed').find({}, { projection: { _id: 1 } }).sort({ _id: -1 }).limit(1).toArray();
        const open = ctx.access.role === 'viewer' ? null : await db.collection('proposals').countDocuments({ status: 'open' });
        return models.summary(c, query, { version: deps.appVersion, feedCursor: encodeFeedCursor(newest[0] ? newest[0]._id : 0), openProposals: open });
      });
    },
    roadmap(ctx, query) { authorize(ctx.actor, 'plan.roadmap'); return run(ctx, query, true, (c) => models.roadmap(c, query)); },
    load(ctx, query) { authorize(ctx.actor, 'plan.load'); return run(ctx, query, true, (c) => models.loadModel(c, query)); },
    quarters(ctx, query) { authorize(ctx.actor, 'plan.quarters'); return run(ctx, query, false, (c) => models.quarters(c, query)); },
    dependencyTracker(ctx, query) { authorize(ctx.actor, 'plan.dependencyTracker'); return run(ctx, query, true, (c) => models.dependencyTrackerModel(c, query)); },
    events(ctx, query) { authorize(ctx.actor, 'plan.events'); return run(ctx, query, false, (c) => models.events(c, query)); },
    scheduleNotes(ctx, query) { authorize(ctx.actor, 'plan.scheduleNotes'); return run(ctx, query, false, (c) => models.scheduleNotesModel(c, query)); },
    health(ctx, query) { authorize(ctx.actor, 'plan.health'); return run(ctx, query, false, (c) => models.health(c, query)); },
    sizing(ctx, ref, query) { authorize(ctx.actor, 'plan.sizing'); return run(ctx, query, false, (c) => models.sizing(c, ref)); },
    finishBy(ctx, ref, query) { authorize(ctx.actor, 'plan.finishBy'); return run(ctx, query, false, (c) => models.finishByModel(c, ref, query.date as string)); },
    goals(ctx, query) { authorize(ctx.actor, 'plan.goals'); return run(ctx, query, true, (c) => models.goals(c, query)); },
    projects(ctx, query) { authorize(ctx.actor, 'plan.projects'); return run(ctx, query, true, (c) => models.projects(c, query)); },
    project(ctx, ref, query) { authorize(ctx.actor, 'plan.project'); return run(ctx, query, true, (c) => models.projectModel(c, ref)); },
    person(ctx, personId, query) { authorize(ctx.actor, 'plan.person'); return run(ctx, query, true, (c) => models.personModel(c, personId, query)); },
  };
}
