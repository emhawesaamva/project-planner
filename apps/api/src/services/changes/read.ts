// API-144, API-142 (`ChangeSetView`), DM-540..547: `changes.list`, `changes.get` and `changes.feed`. Reads only; the change
// sets are written by the core. Restricted-project filtering and the viewer role arrive with R4-RESTRICTED and R4-ACCOUNTS.
import type { Collection, Db, Document } from 'mongodb';
import { RETIRED_ENTITY_TYPES, SETTINGS_DEFAULTS } from '@pp/schema';
import { DomainError } from '../../problem/problem.ts';
import { encodeCursor } from '../../http/list.ts';
import type { ListSpec, ParsedList } from '../../http/list.ts';
import type { PageInfo } from '../../registry/types.ts';
import { authorize } from '../authorize.ts';
import { startOfDayIn } from '../clock.ts';
import type { Actor, AccessContext } from '../context.ts';
import { runList } from '../list-query.ts';
import { redactDiff, redactDocument } from './diff.ts';
import type { DiffItem } from './diff.ts';
import type { EntityRegistry } from './entity-def.ts';
import { tokenHidden } from './token-hidden.ts';
import { PURGED_ENTITY, purgedImages } from './purged.ts';
import { decodeFeedCursor, encodeFeedCursor } from './feed-cursor.ts';

export interface ChangesReadContext {
  access: AccessContext;
  actor: Actor;
  audience: 'internal' | 'presentation';
}

export interface FeedQuery {
  after?: string | undefined;
  since?: string | undefined;
  limit: number;
  projectId: string[];
  entityType: string[];
  externalSystem?: string | undefined;
  includeOwn: boolean;
  detail: 'fields' | 'diff' | 'none';
}

export interface ChangesReadService {
  list(ctx: ChangesReadContext, input: { list: ParsedList; spec: ListSpec }): Promise<{ rows: Record<string, unknown>[]; page: PageInfo }>;
  get(ctx: ChangesReadContext, id: string, input: { expand: string[] }): Promise<Record<string, unknown>>;
  feed(ctx: ChangesReadContext, query: FeedQuery): Promise<{ items: Record<string, unknown>[]; page: PageInfo }>;
}

const iso = (value: unknown): string => (value instanceof Date ? value.toISOString() : String(value));
const SCAN_CHUNK = 200;
const MAX_CHUNKS = 5;
const DIFF_VALUE_LIMIT = 200;

/** The feed's "own" (API-144 (6), ruling Q23): the caller's channel; change sets of the migration and system channels are nobody's own. */
const ownChannel = (access: AccessContext): string | null => (access.channel === 'migration' || access.channel === 'system' ? null : access.channel);

function viewOfChangeSet(doc: Document, expand: readonly string[], hidden: (entity: string) => readonly string[]): Record<string, unknown> {
  const view: Record<string, unknown> = {
    id: doc._id,
    at: iso(doc.at),
    actor: { userId: doc.actor.userId, tokenId: doc.actor.tokenId ?? null, name: doc.actor.name },
    channel: doc.channel,
    requestId: doc.requestId,
    reason: doc.reason ?? null,
    proposalId: doc.proposalId ?? null,
    idMap: doc.idMap ?? {},
    entities: doc.entities,
    undoes: doc.undoes ?? null,
    undoneBy: doc.undoneBy ?? null,
    redoes: doc.redoes ?? null,
    redoneBy: doc.redoneBy ?? null,
    summary: doc.summary,
  };
  if (expand.includes('operations')) view.operations = (doc.operations as Document[]).map((op) => ('data' in op ? { ...op, data: redactDocument(op.data, hidden(String(op.entity))) } : op));
  return view;
}

type Labelled = Record<string, unknown> & { entityType: string; entityId: string; projectId: string | null };

interface ProjectTurn { lifecycle?: { before: string; after: string }; archived?: { before: boolean; after: boolean } }
/**
 * OWN-D178: how a project's lifecycle and its archived value changed, from the diff of its audit record; a value that did not change is left out, and so is one
 * the record does not hold. `archived` came with OWN-D148: a project stored without it was not archived.
 */
function turnOf(diff: readonly DiffItem[]): ProjectTurn {
  const lifecycle = diff.find((item) => item.path === '/lifecycle');
  const archived = diff.find((item) => item.path === '/archived');
  const was = archived?.before === true;
  const is = archived?.after === true;
  return {
    ...(typeof lifecycle?.before === 'string' && typeof lifecycle.after === 'string' ? { lifecycle: { before: lifecycle.before, after: lifecycle.after } } : {}),
    ...(was !== is ? { archived: { before: was, after: is } } : {}),
  };
}

const shorten = (value: unknown): unknown => (typeof value === 'string' && [...value].length > DIFF_VALUE_LIMIT ? `${[...value].slice(0, DIFF_VALUE_LIMIT).join('')}…` : value);

export function createChangesReadService(deps: { db: Db; entities: EntityRegistry }): ChangesReadService {
  const { db, entities } = deps;
  const sets = db.collection('changeSets');
  // the feed's `_id` is the gap-free sequence number (DM-545), not an ObjectId
  const feed = db.collection('changeFeed') as unknown as Collection<{ _id: number } & Document>;

  const refuseAudience = (ctx: ChangesReadContext): void => {
    // API-144 (8): internal history is never part of the presentation audience
    if (ctx.audience === 'presentation') throw new DomainError('forbidden', { detail: 'The change history is not available to the presentation audience.' });
  };

  const newestSeq = async (ctx: ChangesReadContext): Promise<number> => {
    void ctx;
    return ((await feed.find({}, { projection: { _id: 1 } }).sort({ _id: -1 }).limit(1).toArray())[0]?._id as number | undefined) ?? 0;
  };

  /**
   * API-052 (OWN-D162): change sets are listed in the order they were committed (`seq`), in the direction of the sort. Owner 2026-12-30: by `seq` alone. `at` is
   * the start of a write, so of two that overlap the one that began first may be committed last, and by time it came out on the wrong side of the change it was
   * made on top of. `seq` is not on the wire (API-142), so the cursor still holds the time and the id, and the place of that change set is looked up again.
   */
  async function inCommitOrder(_ctx: ChangesReadContext, list: ParsedList): Promise<ParsedList> {
    const sort: ParsedList['sort'] = [{ field: 'seq', direction: list.sort[0]?.direction ?? -1 }];
    if (list.after === null) return { ...list, sort };
    const last = await sets.findOne({ _id: list.after.at(-1) as never }, { projection: { seq: 1 } });
    if (!last) throw new DomainError('invalid_cursor', { detail: 'The cursor names a change set that does not exist.', errors: [{ source: 'query', path: 'cursor', code: 'invalid_cursor', message: 'The cursor is not valid for this request.' }] });
    return { ...list, sort, after: [last.seq] };
  }

  /**
   * R3-UNDO (`expand=labels`): the names are those the feed recorded with the change set (`changeFeed._id` is the change set's `seq`); the feed names an
   * assignment by its role or by the id of its person, so that one is named here, for the person it had in that change. A project has its key and title of today.
   * OWN-D178: an update of a project has its lifecycle and archived value before and after, read from the audit and nothing else of it, so stored changes have them too.
   */
  async function withLabels(ctx: ChangesReadContext, docs: readonly Document[], views: Record<string, unknown>[]): Promise<void> {
    const entries = await feed.find({ _id: { $in: docs.map((doc) => Number(doc.seq)) } }, { projection: { changeSetId: 1, entities: 1 } }).toArray();
    const recorded = new Map(entries.flatMap((entry) => (entry.entities as { entityType: string; entityId: string; label?: string; changedPaths?: string[] }[]).map((entity) => [`${String(entry.changeSetId)}/${entity.entityType}/${entity.entityId}`, entity] as const)));
    const all = views.flatMap((view) => view.entities as Labelled[]);
    const idsOf = (entityType: string): string[] => [...new Set(all.filter((entity) => entity.entityType === entityType).map((entity) => entity.entityId))];

    // An assignment can change hands (OWN-D156), so its person is the one of that change, never the one it has today (OWN-D162): the audit holds the person
    // of every create and delete (the whole image) and of every change of `/personId`, with the version the record then had.
    const assignmentIds = idsOf('assignments');
    const held = new Map<string, { changeSetId: string; version: number; before: string | null; after: string | null }[]>();
    const current = new Map<string, string>();
    if (assignmentIds.length > 0) {
      const told = await db.collection('auditLog').find({ entityType: 'assignments', entityId: { $in: assignmentIds }, 'diff.path': { $in: ['', '/personId'] } }, { projection: { changeSetId: 1, entityId: 1, versionAfter: 1, diff: 1 } }).sort({ at: 1, _id: 1 }).toArray();
      for (const record of told) {
        const item = (record.diff as DiffItem[]).find((one) => one.path === '' || one.path === '/personId') as DiffItem;
        const personIn = (value: unknown): string | null => { const id = item.path === '' ? (value as { personId?: unknown } | null)?.personId : value; return typeof id === 'string' ? id : null; };
        const rows = held.get(String(record.entityId)) ?? [];
        rows.push({ changeSetId: String(record.changeSetId), version: Number(record.versionAfter ?? Number.POSITIVE_INFINITY), before: personIn(item.before), after: personIn(item.after) });
        held.set(String(record.entityId), rows);
      }
      for (const row of await db.collection('assignments').find({ _id: { $in: assignmentIds as never[] } }, { projection: { personId: 1 } }).toArray()) current.set(String(row._id), String(row.personId));
    }
    /** The person of an assignment in one change set; `before` is another one only when the change moved it from one person to the other. */
    const personIn = (changeSetId: string, entity: Labelled): { before: string | null; after: string | null } => {
      const rows = held.get(entity.entityId) ?? [];
      const own = rows.find((row) => row.changeSetId === changeSetId);
      if (own) return { before: own.before, after: own.after ?? own.before };
      // the change left the person alone: who the last record up to this version names, else who the next one moved it from
      const version = Number(entity.versionAfter ?? entity.versionBefore ?? 0);
      const last = rows.filter((row) => row.version <= version).sort((a, b) => b.version - a.version)[0];
      const next = rows.filter((row) => row.version > version).sort((a, b) => a.version - b.version)[0];
      return { before: null, after: last?.after ?? next?.before ?? current.get(entity.entityId) ?? null };
    };
    const named = new Set([...current.values(), ...[...held.values()].flat().flatMap((row) => [row.before, row.after]).filter((id): id is string => id !== null)]);
    const people = new Map((await db.collection('people').find({ _id: { $in: [...named] as never[] } }, { projection: { name: 1 } }).toArray()).map((row) => [String(row._id), String(row.name)] as const));
    const projectIds = [...new Set(all.flatMap((entity) => (entity.projectId ? [entity.projectId] : [])))];
    const projects = new Map((await db.collection('projects').find({ _id: { $in: projectIds as never[] } }, { projection: { key: 1, title: 1 } }).toArray()).map((row) => [String(row._id), row] as const));
    // owner 2026-12-30: one that was deleted permanently keeps its name in the history. Not its key: another project may have it now, and the screen links with it
    for (const [id, image] of await purgedImages(ctx.access, db, 'people', [...named].filter((one) => !people.has(one)))) people.set(id, String(image.name));
    for (const [id, image] of await purgedImages(ctx.access, db, 'projects', projectIds.filter((one) => !projects.has(one)))) projects.set(id, { _id: id as never, title: image.title });

    const updated = views.filter((view) => (view.entities as Labelled[]).some((entity) => entity.entityType === 'projects' && entity.action === 'update')).map((view) => String(view.id));
    const turns = new Map(updated.length === 0 ? [] : (await db.collection('auditLog').find({ changeSetId: { $in: updated }, entityType: 'projects', 'diff.path': { $in: ['/lifecycle', '/archived'] } }, { projection: { changeSetId: 1, entityId: 1, diff: 1 } }).toArray())
      .map((record) => [`${String(record.changeSetId)}/${String(record.entityId)}`, turnOf(record.diff as DiffItem[])] as const));

    for (const view of views) {
      view.entities = (view.entities as Labelled[]).map((entity) => {
        const turn = entity.entityType === 'projects' ? turns.get(`${String(view.id)}/${entity.entityId}`) : undefined;
        const found = recorded.get(`${String(view.id)}/${entity.entityType}/${entity.entityId}`);
        const project = entity.projectId ? projects.get(entity.projectId) : undefined;
        const person = entity.entityType === 'assignments' ? personIn(String(view.id), entity) : null;
        const label = person ? people.get(person.after ?? '') : found?.label;
        const moved = person !== null && person.before !== null && person.before !== person.after;
        return { ...entity, label: label ?? null, ...(moved ? { labelBefore: people.get(person.before ?? '') ?? null } : {}), projectKey: (project?.key as string | undefined) ?? null, projectTitle: (project?.title as string | undefined) ?? null, changedPaths: found?.changedPaths ?? [], ...turn };
      });
    }
  }

  return {
    async list(ctx, { list, spec }) {
      authorize(ctx.actor, 'changes.list');
      refuseAudience(ctx);
      // `undoable` is not a stored member: it is the cheap eligibility of DM-541 (not undone, not an undo, not a migration run),
      // and not a change of records that no longer exist only (OWN-D120)
      const undoable = list.filters.find((filter) => filter.field === 'undoable');
      const rest: ParsedList = { ...list, filters: list.filters.filter((filter) => filter.field !== 'undoable') };
      const eligible = { undoneBy: null, undoes: null, channel: { $ne: 'migration' }, entities: { $not: { $elemMatch: PURGED_ENTITY } } /* a permanent delete stands */, $or: [{ entities: { $size: 0 } }, { entities: { $elemMatch: { entityType: { $nin: [...RETIRED_ENTITY_TYPES] } } } }] };
      const base = undoable === undefined ? {} : undoable.values[0] === true ? eligible : { $nor: [eligible] };
      const docs: Document[] = [];
      const out = await runList(sets, { access: ctx.access,
        list: await inCommitOrder(ctx, rest),
        spec,
        base,
        fieldMap: { actorId: 'actor.userId', tokenId: 'actor.tokenId', projectId: 'entities.projectId' },
        toRow: (doc) => { docs.push(doc); return viewOfChangeSet(doc, [], tokenHidden(ctx.access, entities)); },
      });
      const last = docs.at(-1);
      if (out.page.nextCursor !== null && last) out.page.nextCursor = encodeCursor({ operation: list.operation, sortKey: list.sortKey, filterKey: rest.filterKey, after: [iso(last.at), last._id] });
      if (list.expand.includes('labels')) await withLabels(ctx, docs, out.rows);
      return out;
    },

    async get(ctx, id, input) {
      authorize(ctx.actor, 'changes.get');
      refuseAudience(ctx);
      const doc = await sets.findOne({ _id: id as never });
      if (!doc) throw new DomainError('not_found', { detail: 'No such resource.' });
      const hidden = tokenHidden(ctx.access, entities);
      const view = viewOfChangeSet(doc, input.expand, hidden);
      if (input.expand.includes('audit')) {
        const records = await db.collection('auditLog').find({ changeSetId: id }).sort({ _id: 1 }).toArray();
        view.audit = records.map((record) => {
          const { _id, at, ...rest } = record;
          return { id: _id, at: iso(at), ...rest, diff: redactDiff(record.diff as DiffItem[], hidden(String(record.entityType))) };
        });
      }
      if (input.expand.includes('labels')) await withLabels(ctx, [doc], [view]);
      return view;
    },

    async feed(ctx, query) {
      authorize(ctx.actor, 'changes.feed');
      refuseAudience(ctx);
      const newest = await newestSeq(ctx);

      // the starting position (API-144 rules 2 and 3): `after` wins over `since`, neither behaves as `latest`
      let position: number;
      if (query.after === undefined && query.since === undefined) position = newest;
      else if (query.after === 'latest') position = newest;
      else if (query.after === 'start') position = 0;
      else if (query.after !== undefined) {
        position = decodeFeedCursor(query.after);
        if (position > newest) throw new DomainError('invalid_cursor', { detail: 'The cursor is beyond the newest change.', errors: [{ source: 'query', path: 'after', code: 'invalid_cursor', message: 'The cursor is not valid for this request.' }] });
      } else {
        const settings = (await db.collection('settings').findOne({ _id: 'settings' as never }, { projection: { timezone: 1 } })) as { timezone?: string } | null;
        const first = await feed.find({ at: { $gte: startOfDayIn(settings?.timezone ?? SETTINGS_DEFAULTS.timezone, query.since as string) } }, { projection: { _id: 1 } }).sort({ _id: 1 }).limit(1).toArray();
        position = first[0] ? (first[0]._id as number) - 1 : newest;
      }
      if (query.after === 'latest' || (query.after === undefined && query.since === undefined)) {
        return { items: [], page: { limit: query.limit, nextCursor: encodeFeedCursor(position), hasMore: false } };
      }

      // projectId accepts ids and keys; a key resolves to its project (deleted ones included, the history is kept)
      let projectIds: string[] | null = null;
      if (query.projectId.length > 0) {
        const found = await db.collection('projects').find({ $or: [{ _id: { $in: query.projectId as never[] } }, { key: { $in: query.projectId } }, { previousKeys: { $in: query.projectId } }] }, { projection: { _id: 1 } }).toArray();
        projectIds = [...new Set([...found.map((row) => String(row._id)), ...query.projectId.filter((value) => value.startsWith('prj_'))])];
      }
      const own = query.includeOwn ? null : ownChannel(ctx.access);
      const where: Document = { _id: { $gt: position }, ...(own ? { channel: { $ne: own } } : {}), ...(projectIds ? { projectIds: { $in: projectIds } } : {}) };

      const items: Record<string, unknown>[] = [];
      let cursor = position;
      let exhausted = false;
      for (let chunk = 0; chunk < MAX_CHUNKS && items.length < query.limit; chunk += 1) {
        const docs = await feed.find({ ...where, _id: { $gt: cursor } }).sort({ _id: 1 }).limit(SCAN_CHUNK).toArray();
        if (docs.length === 0) {
          exhausted = true;
          break;
        }
        for (const doc of docs) {
          cursor = doc._id as number;
          const entities = (doc.entities as Record<string, unknown>[]).filter((entity) =>
            (projectIds === null || (typeof entity.projectId === 'string' && projectIds.includes(entity.projectId))) &&
            (query.entityType.length === 0 || query.entityType.includes(String(entity.entityType))) &&
            (query.externalSystem === undefined || ((entity.externalRefs as { system: string }[]) ?? []).some((ref) => ref.system === query.externalSystem)));
          if (entities.length === 0) continue;
          items.push(await feedItem(ctx, doc, entities, query.detail));
          if (items.length >= query.limit) break;
        }
        if (docs.length < SCAN_CHUNK && items.length < query.limit) {
          exhausted = true;
          break;
        }
      }
      // rule 5: what the filters hid is passed over too; everything up to the newest change set seen at the start was considered
      if (exhausted && items.length < query.limit) cursor = Math.max(cursor, newest);
      const hasMore = (await feed.countDocuments({ ...where, _id: { $gt: cursor } }, { limit: 1 })) > 0;
      return { items, page: { limit: query.limit, nextCursor: encodeFeedCursor(cursor), hasMore } };
    },
  };

  async function feedItem(ctx: ChangesReadContext, doc: Document, entities: Record<string, unknown>[], detail: FeedQuery['detail']): Promise<Record<string, unknown>> {
    const hidden = tokenHidden(ctx.access, deps.entities);
    const diffs = new Map<string, unknown>();
    if (detail === 'diff') {
      const records = await db.collection('auditLog').find({ changeSetId: doc.changeSetId }, { projection: { entityType: 1, entityId: 1, diff: 1 } }).toArray();
      for (const record of records) diffs.set(String(record.entityId), redactDiff(record.diff as DiffItem[], hidden(String(record.entityType))).map((item) => ({ path: item.path, before: shorten(item.before), after: shorten(item.after) })));
    }
    return {
      changeSetId: doc.changeSetId,
      at: iso(doc.at),
      actor: { userId: doc.actor.userId, ...(doc.actor.tokenId ? { tokenId: doc.actor.tokenId } : {}), name: doc.actor.name },
      channel: doc.channel,
      ...(doc.reason ? { reason: doc.reason } : {}),
      ...(doc.proposalId ? { proposalId: doc.proposalId } : {}),
      ...(doc.undoes ? { undoes: doc.undoes } : {}),
      ...(doc.redoes ? { redoes: doc.redoes } : {}),
      entities: entities.map((entity) => ({
        entityType: entity.entityType,
        entityId: entity.entityId,
        ...(entity.projectId ? { projectId: entity.projectId } : {}),
        ...(entity.projectKey ? { projectKey: entity.projectKey } : {}),
        action: entity.action,
        version: entity.version ?? null,
        label: entity.label,
        changedPaths: detail === 'none' ? [] : entity.changedPaths,
        externalRefs: entity.externalRefs ?? [],
        ...(detail === 'diff' ? { diff: diffs.get(String(entity.entityId)) ?? [] } : {}),
      })),
    };
  }
}
