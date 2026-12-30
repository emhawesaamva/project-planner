// API-143, DM-541..543: `changes.undo` and `changes.redo` (OWN-D58 removed the importer's in-process `rollbackChangeSet`).
// An undo is built from the audit diffs of the original (not from synthesised operations: the server-set members, the
// lifecycle table and the strict patch schemas would refuse an exact reversal) and written by the change-set core's own
// write tail, so the audit, the feed, the versions and the ranking behave as for any other change set. A redo re-submits
// the stored operations through the core. Every eligibility check reads inside the same transaction as the write.
import type { AccessContext } from '../context.ts';
import type { ClientSession, Db } from 'mongodb';
import { LEGACY_ASSIGNMENT_KEYS, LEGACY_DEPENDENCY_KEYS, LEGACY_MILESTONE_KEYS, LEGACY_PERSON_KEYS, LEGACY_PROJECT_KEYS, LEGACY_SETTINGS_KEYS, LEGACY_TASK_KEYS, RETIRED_ENTITY_TYPES, briefFromLegacy, epicFromRefs, epicRefKeysOf, externalRefKeysOf, installationNameFromAppTitle, loadBandsFromLegacy, personKindFromLegacy, taskStatusFromLegacy } from '@pp/schema';
import { DomainError } from '../../problem/problem.ts';
import type { ProblemError } from '../../problem/problem.ts';
import { authorize } from '../authorize.ts';
import { canonicalJson } from '../idempotency.ts';
import type { UpdateReview, ChangeContext, ChangeService, ChangeSetResult, ReversalSlot } from './change-set.ts';
import type { AuditRecord } from './audit-repository.ts';
import { diffUpdate, toJson } from './diff.ts';
import type { DiffItem } from './diff.ts';
import type { EntityDef, EntityRegistry, StoredDoc } from './entity-def.ts';
import { PURGED_ENTITY, PURGED_RECORD, isPurge } from './purged.ts';
import { groupBy, storedDocs } from './stored.ts';
import type { StoredDocs } from './stored.ts';

interface StoredEntity {
  entityType: string;
  entityId: string;
  projectId: string | null;
  action: 'create' | 'update' | 'delete' | 'restore';
  versionBefore: number | null;
  versionAfter: number | null;
}

interface StoredChangeSet {
  _id: string;
  seq: number;
  channel: string;
  reason: string | null;
  operations: { op: 'create' | 'update' | 'delete'; entity: string; id?: string; tempId?: string; expectedVersion?: number; detach?: boolean; data?: Record<string, unknown> }[];
  entities: StoredEntity[];
  undoes: string | null;
  undoneBy: string | null;
  redoes: string | null;
  redoneBy: string | null;
}

/**
 * OWN-D85 (replaces DM-780): what an undo does not put back from the audit because it is worked out again from the milestones that are there (`renumberMilestones`): the
 * project's counter, and the number of a milestone that only made room (a cascade record). The number of a milestone the original itself moved is put back.
 */
const RECALCULATED = new Set(['/nextMilestoneNumber']);
const recalculated = (record: Pick<AuditRecord, 'cascade' | 'entityType'>, path: string): boolean => RECALCULATED.has(path) || (record.cascade && record.entityType === 'milestones' && path === '/number');
/** OWN-D164: a record that only made room for another milestone (its number, or the project's counter): nobody's change of that record. */
const onlyRenumbered = (record: AuditRecord): boolean => record.cascade && record.action === 'update' && record.diff.length > 0 && record.diff.every((item) => recalculated(record, item.path));
const MAX_BLOCKERS = 20;
const NOUNS: Readonly<Record<string, string>> = { projects: 'project', milestones: 'milestone', tasks: 'task', waits: 'wait', dependencies: 'dependency', assignments: 'allocation', people: 'person', events: 'calendar window', goals: 'goal', groups: 'group', settings: 'the settings' };
/** OWN-D175: the settings have no name of their own; the order of people is all of them that another change writes (a person who is deleted leaves it). */
const nameOf = (one: { entityType: string; label: string }): string => `${NOUNS[one.entityType] ?? one.entityType} "${one.entityType === 'settings' ? 'Order of people' : one.label}"`;
const REASON_LIMIT = 1000;

export interface UndoInput {
  reason?: string | undefined;
}

export interface UndoService {
  /** API-143: reverses a change set as a new one; the caller of a token states a `reason`. */
  undo(ctx: ChangeContext, changeSetId: string, input?: UndoInput): Promise<ChangeSetResult>;
  /** API-143, DM-543: repeats the stored operations of an undone change set. */
  redo(ctx: ChangeContext, changeSetId: string, input?: UndoInput): Promise<ChangeSetResult>;
  /**
   * API-170 item 6: reverses one change set of the `migration` channel (which `undo` refuses); `migration` and `system`
   * contexts only. Refuses when a touched document has a later version made outside the run.
   */
}

export interface UndoDeps {
  db: Db;
  changes: ChangeService;
  entities: EntityRegistry;
}

const isToken = (ctx: ChangeContext): boolean => ctx.channel === 'api' || ctx.channel === 'mcp';

const blocked = (code: 'undo_blocked' | 'redo_blocked', detail: string, extra: Record<string, unknown> = {}, errors?: ProblemError[]): DomainError =>
  new DomainError(code, { detail, extra, ...(errors ? { errors } : {}) });

/** The reason of an undo or redo: a token states its own (API-162, `reason_required`), a session may leave it out. */
function composeReason(ctx: ChangeContext, kind: 'Undo' | 'Redo', changeSetId: string, given: string | undefined): string {
  const length = given === undefined ? 0 : [...given].length;
  if (isToken(ctx) && (length < 5 || length > 500)) {
    throw new DomainError('reason_required', { detail: 'A token must state a reason of 5 to 500 characters.', errors: [{ source: 'body', path: '/reason', code: 'reason_required', message: 'A reason of 5 to 500 characters is required.' }] });
  }
  if (given !== undefined && length > 500) throw new DomainError('validation', { detail: 'The reason is too long.', errors: [{ source: 'body', path: '/reason', code: 'too_big', message: 'A reason is at most 500 characters.' }] });
  const text = given === undefined || given === '' ? `${kind} of ${changeSetId}` : `${kind} of ${changeSetId}: ${given}`;
  return [...text].slice(0, REASON_LIMIT).join('');
}

/**
 * OWN-D8 and OWN-D11: history written before the Plan brief became one text still names the old members (audit diffs, stored
 * operations). An undo or redo of such a change set maps them, so the strict stored and patch schemas accept the result and the old
 * object is never written back: `/brief/whatItIs` becomes `/brief`, the other brief members (why, outcome, notes and the three OWN-D8
 * notes) are dropped, a whole-object `/brief` value becomes its `whatItIs`. The history itself is not rewritten.
 */
const BRIEF_MEMBER_PATH = '/brief/';

/**
 * OWN-D14: history written before milestone `action` and `notes` and dependency `asWritten` and `notes` were removed still names them (audit diffs,
 * stored operations, the whole-document image of a deleted milestone or dependency). Undo and redo drop them: they are never written back, the strict
 * stored and patch schemas never see them, and the history itself is not rewritten.
 */
/**
 * OWN-D34: the same for the project's own `notes`, assignment `notes` and person `notes` (removed 2026-12-17). A project's old `/brief` members are still mapped by `withoutLegacyBrief`.
 */
/**
 * OWN-D37: the same for the milestone's `ownerId`, `dateConfirmed`, `actualDate` and `needsMoreResourcing` (they are in `LEGACY_MILESTONE_KEYS`) and for the setting
 * `unconfirmedNearDays` (removed 2026-12-20).
 */
/**
 * OWN-D109: the same for the task's `basis` (removed 2026-12-26). Migration 0026 purged it from the history; what is left is its name, without values, on a change that touched nothing else.
 * OWN-D128: the same for an assignment's `from` and `to` (migration 0029), OWN-D129: for a project's `aliases` (migration 0030); a person keeps theirs.
 */
const LEGACY_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  milestones: LEGACY_MILESTONE_KEYS, dependencies: LEGACY_DEPENDENCY_KEYS, projects: LEGACY_PROJECT_KEYS, assignments: LEGACY_ASSIGNMENT_KEYS, people: LEGACY_PERSON_KEYS,
  settings: LEGACY_SETTINGS_KEYS, tasks: LEGACY_TASK_KEYS,
};

/**
 * OWN-D47 (migration 0020): history written before it names a project's `kind` (now `type`).
 * OWN-D44 and OWN-D45 (migration 0019): history written before them names a project's `externalRefs` list (now its `epic`) and the task status `under-way` (now
 * `in-progress`). Undo and redo map them to the current member and value before anything else reads them; the history itself is not rewritten.
 * OWN-D122 (migration 0028): the same for the person kind `external` (now `consultant`).
 */
function renamedDoc(entityType: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  let doc = value as Record<string, unknown>;
  if (entityType === 'projects' && 'kind' in doc) {
    // OWN-D47 (migration 0020): a project's `kind` is its `type`
    const { kind, ...rest } = doc;
    doc = 'type' in rest ? rest : { ...rest, type: kind };
    value = doc;
  }
  if (entityType === 'projects' && 'externalRefs' in doc) {
    const { externalRefs, ...rest } = doc;
    return 'epic' in rest ? rest : { ...rest, epic: epicFromRefs(externalRefs) };
  }
  if (entityType === 'people' && 'kind' in doc) return { ...doc, kind: personKindFromLegacy(doc.kind) };
  if (entityType === 'tasks' && 'status' in doc) return { ...doc, status: taskStatusFromLegacy(doc.status) };
  return value;
}
function renamedDiff(entityType: string, diff: readonly DiffItem[]): DiffItem[] {
  const out: DiffItem[] = [];
  for (const item of diff) {
    if (item.path === '') out.push({ ...item, before: renamedDoc(entityType, item.before), after: renamedDoc(entityType, item.after) });
    else if (entityType === 'projects' && item.path === '/kind') out.push({ ...item, path: '/type' }); // OWN-D47
    else if (entityType === 'projects' && item.path === '/externalRefs') out.push({ ...item, path: '/epic', before: epicFromRefs(item.before), after: epicFromRefs(item.after) });
    else if (entityType === 'projects' && item.path.startsWith('/externalRefs/')) continue; // a change inside the old list: the epic is carried by the whole-list item
    else if (entityType === 'people' && item.path === '/kind') out.push({ ...item, before: personKindFromLegacy(item.before), after: personKindFromLegacy(item.after) });
    else if (entityType === 'tasks' && item.path === '/status') out.push({ ...item, before: taskStatusFromLegacy(item.before), after: taskStatusFromLegacy(item.after) });
    else out.push(item);
  }
  return out;
}

/** True when `data` is not empty and every key of it is a member the entity no longer has. */
function onlyRemovedKeys(entityType: string, data: Record<string, unknown> | undefined): boolean {
  const keys = LEGACY_MEMBERS[entityType];
  return keys !== undefined && data !== undefined && Object.keys(data).length > 0 && Object.keys(data).every((key) => keys.includes(key));
}

/** A document or operation payload without the members the entity no longer has (a copy; anything else is returned as it is). */
function withoutLegacyMembers<T>(entityType: string, value: T): T {
  const keys = LEGACY_MEMBERS[entityType];
  if (!keys || value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  const copy = { ...(value as Record<string, unknown>) };
  for (const key of keys) delete copy[key];
  return copy as T;
}

/** True when the diff is not empty and every item of it is on a member the entity no longer has: an undo of it has nothing to reverse. */
function onlyRemovedMembers(entityType: string, diff: readonly DiffItem[]): boolean {
  const members = LEGACY_MEMBERS[entityType];
  return members !== undefined && diff.length > 0 && diff.every((item) => members.some((key) => item.path === `/${key}` || item.path.startsWith(`/${key}/`)));
}

/**
 * OWN-D15: history written before `settings.appTitle` became `settings.installationName` names `/appTitle` (audit diffs, stored operations). Undo and redo map it to
 * `/installationName`, with migration 0013's value rule (an old built-in name is null), so the strict stored and patch schemas accept the result and `appTitle` is never
 * written back. The history itself is not rewritten.
 */
const LEGACY_APP_TITLE_PATH = '/appTitle';
/** OWN-D72 (migration 0023): history written before it holds four load thresholds; undo and redo map them to five with the migration's rule. */
const LOAD_BANDS_PATH = '/loadBands';

function withoutLegacyBrief(entityType: string, original: readonly DiffItem[]): DiffItem[] {
  const diff = renamedDiff(entityType, original); // OWN-D44, OWN-D45
  if (entityType === 'settings') {
    return diff
      .filter((item) => !LEGACY_SETTINGS_KEYS.some((key) => item.path === `/${key}`)) // OWN-D37: a removed setting is dropped
      .map((item) => (item.path === LEGACY_APP_TITLE_PATH ? { ...item, path: '/installationName', before: installationNameFromAppTitle(item.before), after: installationNameFromAppTitle(item.after) } : item))
      .map((item) => (item.path === LOAD_BANDS_PATH ? { ...item, before: loadBandsFromLegacy(item.before), after: loadBandsFromLegacy(item.after) } : item));
  }
  const members = LEGACY_MEMBERS[entityType];
  // a path on a removed member is dropped; a whole-document item (path '') loses the members on both sides
  const kept: DiffItem[] = members
    ? diff
      .filter((item) => !members.some((key) => item.path === `/${key}` || item.path.startsWith(`/${key}/`)))
      .map((item) => (item.path === '' ? { ...item, before: withoutLegacyMembers(entityType, item.before), after: withoutLegacyMembers(entityType, item.after) } : item))
    : [...diff];
  if (entityType !== 'projects') return kept;
  const out: DiffItem[] = [];
  for (const item of kept) {
    if (item.path === '/brief') out.push({ ...item, before: briefFromLegacy(item.before), after: briefFromLegacy(item.after) });
    else if (item.path === `${BRIEF_MEMBER_PATH}whatItIs`) out.push({ ...item, path: '/brief' });
    else if (item.path.startsWith(BRIEF_MEMBER_PATH)) continue; // why, outcome, notes, datesNote, effortNote, deadlineNote: removed members
    else out.push(item);
  }
  return out;
}

/** The stored operations of a change set with an old object `brief` mapped to its `whatItIs` (an object without `whatItIs` leaves `brief` out). */
function withoutLegacyBriefOp<T extends { entity: string; data?: Record<string, unknown> }>(original: T): T {
  let op = original.data === undefined ? original : { ...original, data: renamedDoc(original.entity, original.data) as Record<string, unknown> }; // OWN-D44, OWN-D45
  if (op.entity === 'settings' && op.data !== undefined) {
    const data = withoutLegacyMembers('settings', op.data); // OWN-D37: a removed setting is dropped
    if ('loadBands' in data) data.loadBands = loadBandsFromLegacy(data.loadBands); // OWN-D72 (`data` is a copy)
    if (!('appTitle' in data)) return { ...op, data };
    const { appTitle, ...rest } = data;
    return { ...op, data: { ...rest, installationName: installationNameFromAppTitle(appTitle) } };
  }
  if (op.entity === 'people' && op.data?.kind === 'stakeholder' && op.data.capacity !== undefined) op = { ...op, data: { ...op.data, capacity: [] } }; // OWN-D122
  if (LEGACY_MEMBERS[op.entity] && op.data !== undefined) {
    const stripped = { ...op, data: withoutLegacyMembers(op.entity, op.data) };
    if (op.entity !== 'projects') return stripped;
    op = stripped;
  }
  const brief = op.data?.brief;
  if (op.entity !== 'projects' || op.data === undefined || brief === null || typeof brief !== 'object' || Array.isArray(brief)) return op;
  const data: Record<string, unknown> = { ...op.data };
  if ('whatItIs' in brief) data.brief = briefFromLegacy(brief);
  else delete data.brief;
  return { ...op, data };
}

/**
 * OWN-D16: the milestone kind `key-date` was removed and migration 0012 deleted those documents, but history still names them. Undo and redo
 * leave every operation on one out (nothing is recreated, nothing fails); a change set with nothing else is refused with `nothing_to_undo` / `nothing_to_redo`.
 */
const REMOVED_MILESTONE_KIND = 'key-date';

/**
 * OWN-D120 (migration 0027): the same for an entity type that no longer exists (`briefings`; `baselines` never had change sets): its operations and its documents are left out of an undo or a redo, the rest of the change
 * set is reversed or repeated, and a change set with nothing else is refused with `nothing_to_undo` / `nothing_to_redo`.
 */
const isRetired = (entityType: string): boolean => RETIRED_ENTITY_TYPES.includes(entityType);

const segmentsOf = (path: string): string[] => path.split('/').slice(1).map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'));

function setAt(root: Record<string, unknown>, path: string, value: unknown, remove: boolean): void {
  const segments = segmentsOf(path);
  let node: Record<string, unknown> = root;
  for (const segment of segments.slice(0, -1)) {
    const next = node[segment];
    if (typeof next !== 'object' || next === null || Array.isArray(next)) {
      if (remove) return;
      node[segment] = {};
    }
    node = node[segment] as Record<string, unknown>;
  }
  const last = segments.at(-1) as string;
  if (remove) delete node[last];
  else node[last] = structuredClone(value);
}

/** OWN-D164: the members of an operation's data that hold ids of other records (`target` is walked into). */
const REFERENCE_MEMBER = /(Id|Ids|^restrictedTo|^peopleOrder)$/;
/** A copy of an operation's data with every reference passed through `replace`. */
function mapReferences(value: unknown, replace: (id: string) => string, key = ''): unknown {
  if (typeof value === 'string') return REFERENCE_MEMBER.test(key) ? replace(value) : value;
  if (Array.isArray(value)) return value.map((entry) => mapReferences(entry, replace, key));
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, mapReferences(inner, replace, name)]));
}

/** OWN-D164: for a record that a redo made again under a new id: every id it has had, oldest first; the last one is the living record. */
type Lineages = ReadonlyMap<string, readonly string[]>;
const livingId = (lineages: Lineages, id: string): string => lineages.get(id)?.at(-1) ?? id;

/** True while every field the record wrote still holds the value it wrote. A field that is worked out again (`recalculated`) is not compared. */
function stillHolds(record: AuditRecord, current: StoredDoc | null, lineages: Lineages = new Map()): boolean {
  const items = withoutLegacyBrief(record.entityType, record.diff).filter((item) => item.path !== '' && !recalculated(record, item.path));
  if (items.length === 0) return true;
  if (!current) return false;
  const json = toJson(current);
  return items.every((item) => {
    const segments = segmentsOf(item.path);
    let at: unknown = json;
    for (const segment of segments) at = at !== null && typeof at === 'object' ? (at as Record<string, unknown>)[segment] : undefined;
    return canonicalJson(at ?? null) === canonicalJson(mapReferences(item.after ?? null, (id) => livingId(lineages, id), segments.at(-1)));
  });
}

/** Owner 2026-12-30: the fields a record wrote, by their current names; one that is worked out again is left out. A whole-document change has the path ''. */
const pathsOf = (record: AuditRecord): string[] => withoutLegacyBrief(record.entityType, record.diff).map((item) => item.path).filter((path) => !recalculated(record, path));
/** The same field, or one inside the other: `/closure` and `/closure/date`, and '' (the whole document) with every field. */
const sameField = (a: string, b: string): boolean => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
/** By `entityType/id`: the fields of a record that newer changes wrote and that an undo or a redo of an older one leaves as they are. */
type Since = Map<string, ReadonlySet<string>>;

export function createUndoService(deps: UndoDeps): UndoService {
  const { db, changes, entities } = deps;

  /** Owner 2026-12-30: the records of `entityList` as they are, read in one call per collection. */
  const readAll = async (stored: StoredDocs, entityList: readonly { entityType: string; entityId: string }[], idOf: (id: string) => string = (id) => id): Promise<void> => {
    for (const [name, list] of groupBy(entityList, (entity) => collectionOf(entity.entityType))) await stored.read(name, list.map((entity) => idOf(entity.entityId)));
  };
  const collectionOf = (entityType: string): string => entities.get(entityType)?.collection ?? entityType;

  const defOf = (entityType: string): EntityDef => {
    const def = entities.get(entityType);
    if (!def) throw blocked('undo_blocked', `The change set touched ${entityType}, which cannot be reversed here.`);
    return def;
  };

  const loadOriginal = async (_access: AccessContext, session: ClientSession | undefined, id: string): Promise<StoredChangeSet> => {
    const found = (await db.collection('changeSets').findOne({ _id: id as never }, session ? { session } : {})) as unknown as StoredChangeSet | null;
    if (!found) throw new DomainError('not_found', { detail: 'No such resource.' });
    return found;
  };

  /**
   * OWN-D16: the ids, among the given entities, of milestones that were key dates. The document is gone (migration 0012), so the kind comes from the
   * audit: the first record of the entity is its creation, whose whole-document image carries `kind` (a kind never changes, DM-304).
   */
  async function keyDateIds(_access: AccessContext, session: ClientSession | undefined, entityList: readonly { entityType: string; entityId: string }[]): Promise<Set<string>> {
    const out = new Set<string>();
    const ids = [...new Set(entityList.flatMap((entity) => (entity.entityType === 'milestones' ? [entity.entityId] : [])))];
    if (ids.length === 0) return out;
    const firsts = (await db.collection('auditLog').aggregate([{ $match: { entityType: 'milestones', entityId: { $in: ids } } }, { $sort: { at: 1, _id: 1 } }, { $group: { _id: '$entityId', diff: { $first: '$diff' } } }], session ? { session } : {}).toArray()) as unknown as { _id: string; diff: DiffItem[] }[];
    for (const first of firsts) {
      const whole = first.diff.find((item) => item.path === '');
      const image = (whole?.after ?? whole?.before) as { kind?: unknown } | null | undefined;
      if (image && image.kind === REMOVED_MILESTONE_KIND) out.add(first._id);
    }
    return out;
  }

  /** DM-541, ruling Q5: a project that is soft-deleted makes its children read-only; the delete of the project itself is the exception. */
  async function deletedProjectBlockers(_access: AccessContext, session: ClientSession, original: StoredChangeSet, exceptCreated: boolean): Promise<Record<string, unknown>[]> {
    const ids = [...new Set(original.entities.flatMap((entity) => (entity.projectId ? [entity.projectId] : [])))];
    if (ids.length === 0) return [];
    const projects = (await db.collection('projects').find({ _id: { $in: ids as never[] }, deletedAt: { $ne: null } }, { session, projection: { _id: 1, version: 1 } }).toArray()) as unknown as { _id: string; version: number }[];
    return projects
      .filter((project) => {
        const own = original.entities.some((entity) => entity.entityType === 'projects' && entity.entityId === project._id);
        const ownDelete = original.entities.some((entity) => entity.entityType === 'projects' && entity.entityId === project._id && entity.action === 'delete');
        // an undo is allowed for the project's own delete; a redo repeats operations on live documents, so a project that the original created is no obstacle
        return exceptCreated ? !(own && original.entities.some((entity) => entity.entityType === 'projects' && entity.entityId === project._id && entity.action === 'create')) : !ownDelete;
      })
      .map((project) => ({ entityType: 'projects', entityId: project._id, producedVersion: null, currentVersion: project.version, reason: 'project_deleted' }));
  }

  /**
   * Owner 2026-12-30: what was deleted permanently does not come back, so a change that made, changed or named it is neither undone nor redone. `named`: ids
   * that the reversal would write into a record (a dependency's target, a person). A project or a person leaves its collection in no other way; a record of
   * another project (a dependency, a calendar window) is known by the change set that took it.
   */
  async function purgedBlockers(_access: AccessContext, session: ClientSession, original: StoredChangeSet, named: Iterable<string>): Promise<Record<string, unknown>[]> {
    const asked = new Set([...original.entities.flatMap((entity) => [entity.entityId, ...(entity.projectId ? [entity.projectId] : [])]), ...named]);
    const found: Record<string, unknown>[] = [];
    const block = (entityType: string, entityId: string, reason: string): void => void found.push({ entityType, entityId, producedVersion: null, currentVersion: null, reason });
    for (const [entityType, prefix, reason] of [['projects', 'prj_', 'project_purged'], ['people', 'per_', 'person_purged']] as const) {
      const ids = [...asked].filter((id) => id.startsWith(prefix));
      if (ids.length === 0) continue;
      const there = new Set((await db.collection(entityType).find({ _id: { $in: ids as never[] } }, { session, projection: { _id: 1 } }).toArray()).map((doc) => String(doc._id)));
      const gone = ids.filter((id) => !there.has(id));
      if (gone.length === 0) continue;
      for (const id of await db.collection('auditLog').distinct('entityId', { entityType, entityId: { $in: gone }, ...PURGED_RECORD }, { session })) block(entityType, String(id), reason);
    }
    if (found.length > 0) return found;
    const others = original.entities.filter((entity) => entity.entityType === 'dependencies' || entity.entityType === 'events');
    if (others.length === 0) return found;
    const deletes = (await db.collection('auditLog').find({ entityId: { $in: others.map((entity) => entity.entityId) }, ...PURGED_RECORD }, { session, projection: { entityType: 1, entityId: 1, changeSetId: 1 } }).toArray()) as unknown as AuditRecord[];
    const sets = new Set((await db.collection('changeSets').find({ _id: { $in: deletes.map((record) => record.changeSetId) as never[] }, entities: { $elemMatch: PURGED_ENTITY } }, { session, projection: { _id: 1 } }).toArray()).map((set) => String(set._id)));
    for (const record of deletes) if (sets.has(String(record.changeSetId))) block(record.entityType, record.entityId, 'record_purged');
    return found;
  }
  const PURGED_TEXT: Readonly<Record<string, string>> = {
    project_purged: 'The project was deleted permanently.', person_purged: 'The person was deleted permanently.', record_purged: 'A record of this change was deleted permanently, together with a project.',
  };
  const purgedRefusal = (code: 'undo_blocked' | 'redo_blocked', blockers: Record<string, unknown>[]): DomainError => blocked(code, PURGED_TEXT[String(blockers[0]?.reason)] as string, { blockers: blockers.slice(0, MAX_BLOCKERS) });
  /** The ids that an undo of these records would write back. */
  const idsPutBack = (records: readonly AuditRecord[]): string[] => {
    const ids: string[] = [];
    for (const record of records) for (const item of record.diff) mapReferences(item.before, (id) => { ids.push(id); return id; }, segmentsOf(item.path).at(-1) ?? '');
    return ids;
  };

  /**
   * DM-541, DM-543: every document `producer` touched is as `producer` left it: at the version it produced, or changed since only in ways that cancel or that
   * wrote other fields (`laterChanges`); those fields are put in `since`. `producer` is the original of an undo, and the undo of a redo. A blocker has the id the
   * change set knows the record by.
   */
  async function versionBlockers(access: AccessContext, session: ClientSession, stored: StoredDocs, producer: StoredChangeSet, tolerated: ReadonlySet<string>, since: Since, lineages: Lineages = new Map()): Promise<Record<string, unknown>[]> {
    const found: Record<string, unknown>[] = [];
    await readAll(stored, producer.entities, (id) => lineages.get(id)?.at(-1) ?? id);
    for (const entity of producer.entities) {
      if (tolerated.has(`${entity.entityType}/${entity.entityId}`)) continue; // UC-28: a cascade whose own fields are untouched
      const expected = entity.versionAfter;
      const lineage = lineages.get(entity.entityId) ?? [entity.entityId];
      const doc = await stored.get(collectionOf(entity.entityType), lineage.at(-1) as string);
      const current = doc ? doc.version : null;
      if (current === expected && lineage.length === 1) continue;
      const others = doc && expected !== null ? await laterChanges(access, session, producer, entity, doc, lineages) : null;
      if (others !== null) {
        if (others.size > 0) since.set(`${entity.entityType}/${String(doc?._id)}`, others);
        continue;
      }
      found.push({ entityType: entity.entityType, entityId: entity.entityId, producedVersion: expected, currentVersion: current });
    }
    return found;
  }

  /** The detail of a refusal: a record that a redo made again is named by its living id too, because the blocker has the one the change set knows. */
  const changedAfter = (what: string, blockers: readonly Record<string, unknown>[], lineages: Lineages): string => {
    const again = blockers.map((one) => String(one.entityId)).filter((id) => lineages.has(id)).slice(0, MAX_BLOCKERS).map((id) => `${livingId(lineages, id)} (made again by a redo, before that ${id})`);
    return `A document changed after ${what}${again.length > 0 ? `: ${again.join(', ')}` : ''}.`;
  };

  /**
   * OWN-D164 (it replaces the pairing of finding F-14, 2026-12-20): do the changes made to a record after `producer` leave it as `producer` did?
   * - Later means a higher `seq` (DM-545), not a higher version: a hard delete has no version after it.
   * - Every version since is accounted for by an audit record; a write outside the history blocks.
   * - An undo takes its original back and a redo puts it in again, so each change counts +1 when made or redone and -1 when undone. One that comes to 0 is as if
   *   never made. Any other stands: an edit, an undo not redone (when a redo is judged: a change before this one that is still undone) or a redo.
   * - Owner 2026-12-30: one that stands blocks when it wrote a field that `producer` wrote too, and always when `producer` made the record or brought it back (the
   *   undo would take the record away with what was entered since) or when the record is in the trash. One that wrote other fields only does not block: those
   *   fields are answered, and stay as they are.
   * - A record that only made room for another milestone is left out (`onlyRenumbered`).
   * - Last, the fields `producer` wrote must still hold what it wrote, so that nothing else is overwritten: a number it set itself is compared here.
   * Null: it blocks.
   */
  async function laterChanges(_access: AccessContext, session: ClientSession, producer: StoredChangeSet, entity: StoredEntity, current: StoredDoc, lineages: Lineages): Promise<ReadonlySet<string> | null> {
    const ids = lineages.get(entity.entityId) ?? [entity.entityId];
    const records = (await db.collection('auditLog').find({ entityType: entity.entityType, entityId: { $in: ids as string[] } }, { session }).toArray()) as unknown as (AuditRecord & { changeSetId: string | null })[];
    const sets = new Map<string, Pick<StoredChangeSet, '_id' | 'seq' | 'undoes' | 'redoes'>>();
    const load = async (wanted: readonly string[]): Promise<void> => {
      const missing = wanted.filter((id) => !sets.has(id));
      if (missing.length === 0) return;
      for (const set of (await db.collection('changeSets').find({ _id: { $in: missing as never[] } }, { session, projection: { seq: 1, undoes: 1, redoes: 1 } }).toArray()) as unknown as StoredChangeSet[]) sets.set(set._id, set);
    };
    await load(records.flatMap((record) => (record.changeSetId === null ? [] : [record.changeSetId])));
    const seqOf = (record: { changeSetId: string | null }): number => (record.changeSetId === null ? 0 : (sets.get(record.changeSetId)?.seq ?? 0));
    const later = records.filter((record) => seqOf(record) > producer.seq).sort((a, b) => seqOf(a) - seqOf(b));

    let at = { id: entity.entityId, version: entity.versionAfter as number };
    for (const record of later) {
      if (record.versionAfter === null) continue; // a hard delete; the undo that brings the record back goes on from its version
      if (record.versionAfter !== at.version + 1 && !(record.entityId !== at.id && record.action === 'create')) return null;
      at = { id: record.entityId, version: record.versionAfter };
    }
    if (at.id !== current._id || at.version !== current.version) return null;

    const standing = new Map<string, { count: number; paths: Set<string> }>();
    for (const record of later) {
      if (onlyRenumbered(record)) continue;
      let root = sets.get(record.changeSetId as string) as Pick<StoredChangeSet, '_id' | 'undoes' | 'redoes'>;
      const sign = root.undoes === null ? 1 : -1;
      for (let origin = root.undoes ?? root.redoes; origin !== null; origin = root.redoes) {
        await load([origin]);
        const next = sets.get(origin);
        if (!next) return null;
        root = next;
      }
      const entry = standing.get(root._id) ?? { count: 0, paths: new Set<string>() };
      entry.count += sign;
      for (const path of pathsOf(record)) entry.paths.add(path);
      standing.set(root._id, entry);
    }
    const own = records.find((record) => record.changeSetId === producer._id && record.entityId === entity.entityId);
    if (own === undefined || !stillHolds(own, current, lineages)) return null;
    const newer = [...standing.values()].filter((entry) => entry.count !== 0);
    if (newer.length === 0) return new Set();
    const mine = pathsOf(own);
    if (own.action === 'create' || own.action === 'restore' || (current.deletedAt != null && !mine.includes('/deletedAt'))) return null;
    const theirs = new Set(newer.flatMap((entry) => [...entry.paths]));
    return [...theirs].some((path) => mine.some((one) => sameField(one, path))) ? null : theirs;
  }

  /**
   * OWN-D164: a redo of a create makes the record under a fresh id (DM-543), so a later change set that is redone after it still names the old one. For each
   * of the ids whose record is gone because its creation was undone, and made again by the redo of that creation: all its ids. The records one redo made are
   * matched to those of its original by type and order; when their number differs nothing is guessed. (A project or a person keeps its id: its redo takes the
   * record itself out of the trash, `revived`.)
   */
  async function lineagesOf(_access: AccessContext, session: ClientSession | undefined, ids: Iterable<string>): Promise<Lineages> {
    const options = session ? { session } : {};
    const defs = new Map(entities.names().flatMap((name) => { const def = entities.get(name); return def?.idPrefix ? [[def.idPrefix as string, def] as const] : []; }));
    const out = new Map<string, readonly string[]>();
    const defOfId = (id: string) => defs.get(id.split('_')[0] as string);
    const living = new Set<string>();
    for (const [def, list] of groupBy(new Set(ids), defOfId)) {
      if (def) for (const doc of await db.collection(def.collection).find({ _id: { $in: list as never[] } }, { ...options, projection: { _id: 1 } }).toArray()) living.add(String(doc._id));
    }
    for (const id of new Set(ids)) {
      const def = defOfId(id);
      if (!def || living.has(id)) continue; // its own record is there: one id
      const lineage = [id];
      for (;;) {
        const last = lineage.at(-1) as string;
        const doc = await db.collection(def.collection).findOne({ _id: last as never }, { ...options, projection: { _id: 1 } });
        if (doc) {
          if (lineage.length > 1) out.set(id, lineage);
          break;
        }
        const creations = await db.collection('auditLog').find({ entityType: def.entity, entityId: last, action: 'create' }, { ...options, projection: { changeSetId: 1 } }).toArray();
        const made = (await db.collection('changeSets').findOne({ _id: { $in: creations.map((record) => record.changeSetId) as never[] }, undoes: null, undoneBy: { $ne: null }, redoneBy: { $ne: null } }, options)) as unknown as StoredChangeSet | null;
        const again = made && ((await db.collection('changeSets').findOne({ _id: made.redoneBy as never }, options)) as unknown as StoredChangeSet | null);
        if (!made || !again) break;
        const createdBy = (set: StoredChangeSet): string[] => set.entities.filter((entity) => entity.entityType === def.entity && entity.action === 'create').map((entity) => entity.entityId);
        const [before, after] = [createdBy(made), createdBy(again)];
        const next = after[before.indexOf(last)];
        if (before.length !== after.length || next === undefined) break;
        lineage.push(next);
      }
    }
    return out;
  }

  /**
   * UC-28 (OWN-D63): the documents the change set changed only as a cascade (a project's milestone counter, a milestone carried by a start move) whose
   * version has moved on since, while every field the cascade wrote still holds the value it wrote. Such a document does not block the undo: the reversal
   * puts back those fields only. A field that is worked out again (`recalculated`) is not compared, so a record that wrote nothing else never blocks, also
   * when the document is gone. OWN-D164: a redo asks the same of the undo it follows; its operations work the cascade out again.
   */
  async function untouchedCascades(_access: AccessContext, session: ClientSession, stored: StoredDocs, producer: StoredChangeSet): Promise<Set<string>> {
    const out = new Set<string>();
    const records = (await db.collection('auditLog').find({ changeSetId: producer._id, cascade: true }, { session }).toArray()) as unknown as AuditRecord[];
    await readAll(stored, records);
    for (const record of records) {
      if (record.action !== 'update' || record.diff.some((item) => item.path === '')) continue;
      const current = await stored.get(collectionOf(record.entityType), record.entityId);
      if (stillHolds(record, current)) out.add(`${record.entityType}/${record.entityId}`);
    }
    return out;
  }

  /**
   * OWN-D164: the side effects of an undo or a redo are worked out afresh on the plan of now, so they may reach what was entered since: a start move would
   * carry a milestone added later, a task with days would clear a Scope typed later. Each must be one the original had: the same record and the same fields.
   * Owner 2026-12-30: and nothing it writes, side effect or not, is a field that a newer change wrote (`since`): an operation repeats every field it was sent with,
   * also one it did not change then.
   */
  function reviewOf(code: 'undo_blocked' | 'redo_blocked', records: readonly AuditRecord[], since: Since, lineages: Lineages = new Map()): UpdateReview {
    const had = new Map(records.map((record) => [livingId(lineages, record.entityId), new Set(withoutLegacyBrief(record.entityType, record.diff).map((item) => item.path))] as const));
    return (updates) => {
      const reached = updates.filter((one) => {
        const newer = [...(since.get(`${one.entityType}/${one.entityId}`) ?? [])];
        const paths = one.diff.map((item) => item.path).filter((path) => !recalculated(one, path));
        return paths.some((path) => (one.cascade && had.get(one.entityId)?.has(path) !== true) || newer.some((other) => sameField(other, path)));
      });
      if (reached.length === 0) return;
      const names = reached.slice(0, MAX_BLOCKERS).map(nameOf).join(', ');
      throw blocked(code, `It would also change what was entered or changed since: ${names}.`, { blockers: reached.slice(0, MAX_BLOCKERS).map((one) => ({ entityType: one.entityType, entityId: one.entityId, producedVersion: null, currentVersion: one.version })) });
    };
  }

  const recordsOf = async (_access: AccessContext, session: ClientSession, id: string): Promise<AuditRecord[]> =>
    (await db.collection('auditLog').find({ changeSetId: id }, { session }).toArray()) as unknown as AuditRecord[];

  /**
   * The milestones of a project in their order now and right before any change set of the history (`before(seq)`), read back from the audit: the first record
   * since that has a number says what it was. One made again by a redo has its living id. Where old history gives two the same number, one of `restored`
   * goes first. `goneAt(id)`: the last time before `seq` that the milestone was deleted; undefined when it never was.
   */
  interface Orders { now: { id: string; name: string }[]; before(seq: number): string[]; goneAt(id: string, seq: number): number | undefined }
  async function ordersOf(access: AccessContext, session: ClientSession, projectId: string, restored: ReadonlySet<string> = new Set()): Promise<Orders> {
    const rows = (await db.collection('milestones').find({ projectId, kind: 'milestone' }, { session, projection: { name: 1, number: 1 }, sort: { number: 1 } }).toArray()) as unknown as { _id: string; name: string; number: number }[];
    const records = (await db.collection('auditLog').find({ entityType: 'milestones', projectId }, { session }).toArray()) as unknown as AuditRecord[];
    const sets = (await db.collection('changeSets').find({ _id: { $in: [...new Set(records.map((record) => record.changeSetId))] as never[] } }, { session, projection: { seq: 1 } }).toArray()) as unknown as { _id: string; seq: number }[];
    const seqs = new Map(sets.map((set) => [set._id, set.seq]));
    const lineages = await lineagesOf(access, session, records.map((record) => record.entityId));
    const newestFirst = records.flatMap((record) => {
      const item = record.diff.find((one) => one.path === '' || one.path === '/number');
      if (!item) return [];
      const was = item.path === '' ? ((item.before as { number?: number | null } | null)?.number ?? null) : (item.before as number | null);
      return [{ id: record.entityId, seq: seqs.get(String(record.changeSetId)) ?? 0, was, gone: item.path === '' && item.after === null }];
    }).sort((a, b) => b.seq - a.seq);
    return {
      now: rows.map((row) => ({ id: row._id, name: row.name })),
      before(seq) {
        const numbers = new Map<string, number | null>(rows.map((row) => [row._id, row.number]));
        for (const entry of newestFirst) if (entry.seq >= seq) numbers.set(entry.id, entry.was);
        return [...numbers].filter((entry): entry is [string, number] => entry[1] !== null).sort((a, b) => a[1] - b[1] || Number(restored.has(b[0])) - Number(restored.has(a[0]))).map(([id]) => livingId(lineages, id));
      },
      goneAt: (id, seq) => newestFirst.find((entry) => entry.gone && entry.seq < seq && livingId(lineages, entry.id) === id)?.seq,
    };
  }

  /** A refusal because of the order of the milestones, naming the one that was added, deleted or moved since. */
  async function orderBlocked(_access: AccessContext, session: ClientSession, code: 'undo_blocked' | 'redo_blocked', id: string): Promise<DomainError> {
    const doc = (await db.collection('milestones').findOne({ _id: id as never }, { session, projection: { name: 1, version: 1 } })) as { name: string; version: number } | null;
    const what = doc ? `milestone "${doc.name}" was added or moved since` : 'a milestone was deleted since';
    return blocked(code, `The order of the milestones changed: ${what}.`, { blockers: [{ entityType: 'milestones', entityId: id, producedVersion: null, currentVersion: doc?.version ?? null }] });
  }

  /**
   * OWN-D164: a number is a place among the other milestones, so a change that set one is undone (or redone) only while the milestones of the project stand in
   * the order `producer` left. `repeats`: the numbers the operations of a redo ask for count too.
   */
  async function requireOrder(access: AccessContext, session: ClientSession, code: 'undo_blocked' | 'redo_blocked', producer: StoredChangeSet, records: readonly AuditRecord[], repeats: StoredChangeSet['operations'] = []): Promise<void> {
    const projects = new Set(records.filter((record) => record.entityType === 'milestones' && !record.cascade && record.diff.some((item) => item.path === '/number')).map((record) => String(record.projectId)));
    if (repeats.some((op) => op.entity === 'milestones' && op.op === 'create' && typeof op.data?.number === 'number')) for (const record of records) if (record.entityType === 'milestones') projects.add(String(record.projectId));
    for (const projectId of projects) {
      const orders = await ordersOf(access, session, projectId);
      const [then, now] = [orders.before(producer.seq + 1), orders.now];
      const [before, present] = [new Set(then), new Set(now.map((row) => row.id))];
      const stranger = now.find((row) => !before.has(row.id))?.id ?? then.find((id) => !present.has(id)) ?? movedSince(then, now.map((row) => row.id));
      if (stranger !== undefined) throw await orderBlocked(access, session, code, stranger);
    }
  }

  /** Two orders of the same milestones: the one whose leaving makes them equal, else the first that differs; undefined when they are equal. */
  const movedSince = (then: readonly string[], now: readonly string[]): string | undefined => {
    const without = (list: readonly string[], id: string): string => list.filter((one) => one !== id).join();
    if (then.join() === now.join()) return undefined;
    return now.find((id) => without(then, id) === without(now, id)) ?? now.find((id, index) => id !== then[index]);
  };

  /**
   * OWN-D164: a milestone that an undo brings back goes between the neighbours it had, whatever was added or deleted since: after the last of those that
   * were before it. When one that was after it is before that place now, there is no right place, and the undo is refused. How it stood to another one is
   * read from the last moment both were there: right before its delete, or right before an earlier delete of the other, which was undone since.
   */
  async function placeRestored(access: AccessContext, session: ClientSession, original: StoredChangeSet, slots: readonly ReversalSlot[]): Promise<void> {
    const restored = slots.filter((slot) => slot.def.entity === 'milestones' && slot.createdHere && slot.after?.kind === 'milestone');
    const removed = new Set(slots.filter((slot) => slot.def.entity === 'milestones' && slot.after === null).map((slot) => slot.id));
    for (const projectId of new Set(restored.map((slot) => String(slot.after?.projectId)))) {
      const orders = await ordersOf(access, session, projectId, new Set(restored.map((slot) => slot.id)));
      const then = orders.before(original.seq);
      const order = orders.now.map((row) => row.id).filter((id) => !removed.has(id));
      const own = new Map(restored.filter((slot) => slot.after?.projectId === projectId).map((slot) => [slot.id, slot]));
      for (const id of then.filter((one) => own.has(one))) {
        const wasBefore = (one: string): boolean | undefined => {
          const gone = then.includes(one) ? original.seq : orders.goneAt(one, original.seq);
          const both = gone === undefined ? [] : orders.before(gone);
          return both.includes(id) && both.includes(one) ? both.indexOf(one) < both.indexOf(id) : undefined; // undefined: they were never there together
        };
        const sides = order.map(wasBefore);
        const place = sides.lastIndexOf(true) + 1;
        const early = order.find((_, index) => index < place && sides[index] === false);
        if (early !== undefined) throw await orderBlocked(access, session, 'undo_blocked', early);
        order.splice(place, 0, id);
      }
      for (const [id, slot] of own) if (order.includes(id)) slot.after = { ...(slot.after as StoredDoc), number: order.indexOf(id) + 1 };
    }
  }

  /** The milestones this change set created are still referenced by documents outside it (a task made later): the undo would orphan them. */
  async function referenceBlockers(_access: AccessContext, session: ClientSession, original: StoredChangeSet): Promise<Record<string, unknown>[]> {
    const inSet = new Set(original.entities.map((entity) => `${entity.entityType}/${entity.entityId}`));
    const found: Record<string, unknown>[] = [];
    for (const entity of original.entities.filter((entry) => entry.entityType === 'milestones' && entry.action === 'create')) {
      const referrers: { entityType: string; id: string }[] = [];
      const tasks = await db.collection('tasks').find({ milestoneId: entity.entityId }, { session, projection: { _id: 1 } }).toArray();
      for (const task of tasks) if (!inSet.has(`tasks/${String(task._id)}`)) referrers.push({ entityType: 'tasks', id: String(task._id) });
      const dependencies = await db.collection('dependencies').find({ $or: [{ milestoneId: entity.entityId }, { 'target.milestoneId': entity.entityId }] }, { session, projection: { _id: 1 } }).toArray();
      for (const dependency of dependencies) if (!inSet.has(`dependencies/${String(dependency._id)}`)) referrers.push({ entityType: 'dependencies', id: String(dependency._id) });
      if (referrers.length > 0) found.push({ entityType: 'milestones', entityId: entity.entityId, referencedBy: referrers.slice(0, MAX_BLOCKERS) });
    }
    return found;
  }

  /** The reversed document of an update-type record: each diffed path gets its `before` value back, decoded through the stored schema. */
  function reverseUpdate(def: EntityDef, current: StoredDoc, record: AuditRecord): StoredDoc {
    const items = withoutLegacyBrief(def.entity, record.diff).filter((item) => item.path !== '' && !recalculated(record, item.path));
    const attempt = (absentAsNull: boolean): StoredDoc | null => {
      const json = toJson(current) as Record<string, unknown>;
      for (const item of items) setAt(json, item.path, item.before, item.before === null && !absentAsNull);
      if (def.entity === 'people' && json.kind === 'stakeholder') json.capacity = []; // OWN-D122: capacity rows recorded before are not put back on a stakeholder
      const verdict = def.stored.safeParse(json);
      return verdict.success ? (verdict.data as StoredDoc) : null;
    };
    // a path that was absent before the change is recorded as null (DM-850); the stored form may want it absent
    const reversed = attempt(true) ?? attempt(false);
    if (!reversed) throw blocked('undo_blocked', `The earlier state of ${def.entity} no longer validates.`);
    // the derived lookup keys are not in the diff (they are derived): recompute them from what the reversal restored (a project's epic, OWN-D44, or the reference list)
    if (def.derivedPaths?.includes('/externalRefKeys')) {
      const doc = reversed as Record<string, unknown>;
      doc.externalRefKeys = def.entity === 'projects' ? epicRefKeysOf((doc.epic as string | null | undefined) ?? null) : externalRefKeysOf((doc.externalRefs as { system: string; key: string }[] | undefined) ?? []);
    }
    return reversed;
  }

  /** DM-542: the documents of the reversal, built from the audit records of the original. */
  async function buildSlots(session: ClientSession, docs: StoredDocs, ctx: ChangeContext, original: StoredChangeSet, now: Date, skipped: { count: number }, dropped: ReadonlySet<string>, since: Since): Promise<ReversalSlot[]> {
    const records = (await db.collection('auditLog').find({ changeSetId: original._id }, { session }).sort({ _id: 1 }).toArray()) as unknown as AuditRecord[];
    const slots: ReversalSlot[] = [];
    await readAll(docs, records.filter((record) => !isRetired(record.entityType)));
    for (const record of [...records].reverse()) {
      if (isRetired(record.entityType) || (record.entityType === 'milestones' && dropped.has(record.entityId))) {
        skipped.count += 1;
        continue;
      }
      const def = defOf(record.entityType);
      const current = await docs.get(def.collection, record.entityId);
      const stored = original.entities.find((entity) => entity.entityType === record.entityType && entity.entityId === record.entityId);
      // owner 2026-12-30: the older values stand beside newer ones now, so the core judges the record by every rule (`mixed`)
      const state: Record<string, unknown> = { ...(record.cascade ? { cascadeOnly: true } : {}), ...(since.has(`${record.entityType}/${record.entityId}`) ? { mixed: true } : {}) };
      const whole = record.diff.length === 1 && record.diff[0]?.path === '' ? (record.diff[0] as DiffItem) : null;

      if (whole && whole.before === null && current) {
        // created: a project or person is soft-deleted, anything else removed
        const after = def.softDelete ? (def.softDeleteDoc ? def.softDeleteDoc(current, now) : { ...current, deletedAt: now }) : null;
        slots.push({ def, id: record.entityId, before: current, after, createdHere: false, restored: false, opIndex: 0, state });
      } else if (whole && whole.after === null) {
        // hard-deleted: the same id and fields, the version continuing from the deleted one; creation stamps come from its create record
        const created = (await db.collection('auditLog').find({ entityType: record.entityType, entityId: record.entityId, action: 'create' }, { session }).sort({ at: 1 }).limit(1).toArray()) as unknown as AuditRecord[];
        const json = {
          ...withoutLegacyMembers(record.entityType, renamedDoc(record.entityType, record.entityType === 'projects' ? { ...(whole.before as Record<string, unknown>), brief: briefFromLegacy((whole.before as Record<string, unknown>).brief) } : (whole.before as Record<string, unknown>)) as Record<string, unknown>),
          _id: record.entityId,
          version: (stored?.versionBefore ?? 0) + 1,
          createdAt: (created[0]?.at ?? now).toISOString(),
          createdBy: created[0]?.actor.userId ?? ctx.actor.userId,
          updatedAt: now.toISOString(),
          updatedBy: ctx.actor.userId,
        };
        const verdict = def.stored.safeParse(json);
        if (!verdict.success) throw blocked('undo_blocked', `The earlier state of ${def.entity} no longer validates.`);
        slots.push({ def, id: record.entityId, before: null, after: verdict.data as StoredDoc, createdHere: true, restored: false, opIndex: 0, state });
      } else if (current) {
        // OWN-D14: a record that only changed removed members has nothing to reverse; it is left out (and counted, so that an empty result is refused)
        if (onlyRemovedMembers(def.entity, record.diff)) {
          skipped.count += 1;
          continue;
        }
        const after = reverseUpdate(def, current, record);
        // OWN-D122: only the capacity of a person who is a stakeholder now: nothing to put back
        if (def.entity === 'people' && after.kind === 'stakeholder' && diffUpdate(current, after).length === 0) {
          skipped.count += 1;
          continue;
        }
        const restored = current.deletedAt != null && after.deletedAt == null;
        slots.push({ def, id: record.entityId, before: current, after, createdHere: false, restored, opIndex: 0, state });
      }
    }
    return slots;
  }

  async function reverse(ctx: ChangeContext, changeSetId: string, reason: string): Promise<ChangeSetResult> {
    return changes.reverse(ctx, {
      reason,
      undoes: changeSetId,
      async build({ session, now }) {
        const loaded = await loadOriginal(ctx.access, session, changeSetId);
        const keyDates = await keyDateIds(ctx.access, session, loaded.entities);
        // OWN-D16, OWN-D120: operations on a removed key date or a removed entity are left out of every check below, not reversed and not failed
        const original: StoredChangeSet = { ...loaded, entities: loaded.entities.filter((entity) => !isRetired(entity.entityType) && !(entity.entityType === 'milestones' && keyDates.has(entity.entityId))) };
        // OWN-D58: the wiki import's change sets (channel `migration`, 2026-12-08) stay in the history and cannot be undone; the importer and its rollback are removed
        if (original.channel === 'migration') throw blocked('undo_blocked', 'A change set of the wiki import cannot be undone.', { reason: 'migration_channel' });
        if (original.undoes) throw blocked('undo_blocked', 'An undo cannot itself be undone; redo the original instead.', { reason: 'is_undo' });
        if (original.undoneBy) throw blocked('undo_blocked', 'The change set was already undone.', { reason: 'already_undone' });

        if (loaded.entities.some(isPurge)) throw blocked('undo_blocked', 'A permanent delete cannot be undone.', { reason: 'is_permanent' });
        const records = await recordsOf(ctx.access, session, changeSetId);
        const purged = await purgedBlockers(ctx.access, session, original, idsPutBack(records));
        if (purged.length > 0) throw purgedRefusal('undo_blocked', purged);

        // the soft-deleted project comes first: its instruction ("restore the project first") is the useful one (ruling Q5)
        const deleted = await deletedProjectBlockers(ctx.access, session, original, false);
        if (deleted.length > 0) throw blocked('undo_blocked', 'The project is deleted. Restore the project first.', { blockers: deleted });
        const since: Since = new Map();
        const stored = storedDocs(ctx.access, db, session);
        const versions = await versionBlockers(ctx.access, session, stored, original, await untouchedCascades(ctx.access, session, stored, original), since);
        if (versions.length > 0) throw blocked('undo_blocked', 'A document changed after this change set.', { blockers: versions.slice(0, MAX_BLOCKERS) });
        const references = await referenceBlockers(ctx.access, session, original);
        if (references.length > 0) throw blocked('undo_blocked', 'A document outside the change set still refers to one that the undo would delete.', { blockers: references.slice(0, MAX_BLOCKERS) });
        await requireOrder(ctx.access, session, 'undo_blocked', original, records);
        const skipped = { count: 0 };
        const slots = await buildSlots(session, stored, ctx, original, now, skipped, keyDates, since);
        // the same refusal whatever was dropped: an undo that would write an empty change set is `undo_blocked`, never a silent no-op
        if (slots.length === 0 && skipped.count > 0) throw blocked('undo_blocked', 'Nothing of this change set remains to undo: it only changed fields or records of a kind that no longer exists.', { reason: 'nothing_to_undo' });
        await placeRestored(ctx.access, session, original, slots);
        return { slots, review: reviewOf('undo_blocked', records, since) };
      },
    });
  }

  return {
    async undo(ctx, changeSetId, input = {}) {
      authorize(ctx.actor, 'changes.undo');
      return reverse(ctx, changeSetId, composeReason(ctx, 'Undo', changeSetId, input.reason));
    },

    async redo(ctx, changeSetId, input = {}) {
      authorize(ctx.actor, 'changes.redo');
      const reason = composeReason(ctx, 'Redo', changeSetId, input.reason);
      // the stored operations are read first, only to shape the request; the preconditions are read again inside the write
      // transaction (`precheck`), and the version predicate of every write still guards a race
      const original = await loadOriginal(ctx.access, ctx.session, changeSetId);
      const restore = original.operations.length === 1 && original.operations[0]?.op === 'update' && original.operations[0].data !== undefined && 'deletedAt' in original.operations[0].data && original.operations[0].data.deletedAt === null;

      const operations: Record<string, unknown>[] = [];
      const revive = new Map<number, string>();
      let skippedOps = 0;
      const keyDates = await keyDateIds(ctx.access, ctx.session, original.entities);
      const droppedTemp = new Set<string>();
      // OWN-D164: a record that an earlier redo made again has a new id; the operations are repeated on that one
      const named = new Set<string>();
      for (const stored of original.operations) {
        if (typeof stored.id === 'string') named.add(stored.id);
        mapReferences(stored.data, (id) => { named.add(id); return id; });
      }
      const lineages = await lineagesOf(ctx.access, ctx.session, named);
      const versions = new Map<string, number>();
      for (const [name, list] of groupBy(original.operations.filter((op) => op.op !== 'create' && typeof op.id === 'string'), (op) => collectionOf(op.entity))) {
        const docs = await db.collection(name).find({ _id: { $in: list.map((op) => livingId(lineages, op.id as string)) as never[] } }, { ...(ctx.session ? { session: ctx.session } : {}), projection: { version: 1 } }).toArray();
        for (const doc of docs) versions.set(`${name}/${String(doc._id)}`, Number(doc.version));
      }
      for (const stored of original.operations) {
        if (isRetired(stored.entity)) { // OWN-D120
          skippedOps += 1;
          continue;
        }
        // OWN-D16: an operation on a removed key date (created here, or named by id) is left out and counted
        if (stored.entity === 'milestones') {
          const isKeyDate = (stored.op === 'create' && stored.data?.kind === REMOVED_MILESTONE_KIND) || (stored.id !== undefined && (keyDates.has(stored.id) || droppedTemp.has(stored.id)));
          if (isKeyDate) {
            if (stored.tempId !== undefined) droppedTemp.add(`@${stored.tempId}`).add(stored.tempId);
            skippedOps += 1;
            continue;
          }
        }
        const op = withoutLegacyBriefOp(stored);
        // OWN-D14: an update whose data held only removed members has nothing left to repeat; it is left out (and counted, so that an empty result is refused)
        if (op.op === 'update' && onlyRemovedKeys(op.entity, stored.data)) {
          skippedOps += 1;
          continue;
        }
        const next: Record<string, unknown> = { ...op };
        if (lineages.size > 0) {
          if (typeof op.id === 'string') next.id = livingId(lineages, op.id);
          if (op.data !== undefined) next.data = mapReferences(op.data, (id) => livingId(lineages, id));
        }
        delete next.expectedVersion;
        if (op.op !== 'create' && typeof op.id === 'string' && !op.id.startsWith('@')) {
          const version = versions.get(`${collectionOf(op.entity)}/${String(next.id)}`);
          // a restore needs no version (API-173); anything else is stamped with the current one, so a document that is gone fails its own lookup
          if (version !== undefined && !restore) next.expectedVersion = version;
        }
        operations.push(next);
      }

      // owner 2026-12-30: a project or a person whose add was undone is in the trash and keeps its key or name there, so the redo takes that record out again; it
      // never makes a second one. The records are matched to the operations by type and order; when their number differs nothing is guessed (the add is refused).
      for (const name of new Set(operations.filter((op) => op.op === 'create').map((op) => String(op.entity)))) {
        if (entities.get(name)?.softDelete !== true) continue;
        const adds = operations.flatMap((op, index) => (op.op === 'create' && op.entity === name ? [index] : []));
        const made = original.entities.filter((entity) => entity.entityType === name && entity.action === 'create');
        if (adds.length === made.length) for (const [at, index] of adds.entries()) revive.set(index, (made[at] as StoredEntity).entityId);
      }

      if (operations.length === 0 && skippedOps > 0) throw blocked('redo_blocked', 'Nothing of this change set remains to redo: it only changed fields or records of a kind that no longer exists.', { reason: 'nothing_to_redo' });
      try {
        return await changes.redo(ctx, { operations, reason }, {
          redoes: changeSetId,
          restore,
          revive,
          async precheck(session) {
            const fresh = await loadOriginal(ctx.access, session, changeSetId);
            if (fresh.redoneBy) throw blocked('redo_blocked', 'The change set was already redone.', { reason: 'already_redone' });
            if (!fresh.undoneBy) throw blocked('redo_blocked', 'Only an undone change set can be redone.', { reason: 'not_undone' });
            if (fresh.undoes) throw blocked('redo_blocked', 'An undo cannot be redone.', { reason: 'is_undo' });
            // DM-543: nothing changed since the undo: every document is as the undo left it
            const undo = (await db.collection('changeSets').findOne({ _id: fresh.undoneBy as never }, { session })) as unknown as StoredChangeSet | null;
            if (!undo) throw blocked('redo_blocked', 'The undo of this change set cannot be found.');
            // OWN-D16, OWN-D120: removed key dates and removed entities (their documents are gone) take no part in these checks
            const gone = await keyDateIds(ctx.access, session, [...fresh.entities, ...undo.entities]);
            const without = (list: StoredEntity[]): StoredEntity[] => list.filter((entity) => !isRetired(entity.entityType) && !(entity.entityType === 'milestones' && gone.has(entity.entityId)));
            const purged = await purgedBlockers(ctx.access, session, { ...fresh, entities: without(fresh.entities) }, named);
            if (purged.length > 0) throw purgedRefusal('redo_blocked', purged);
            const deleted = await deletedProjectBlockers(ctx.access, session, { ...fresh, entities: without(fresh.entities) }, true);
            if (deleted.length > 0) throw blocked('redo_blocked', 'The project is deleted. Restore the project first.', { blockers: deleted });
            // OWN-D164: or changed since only in ways that cancel, as for an undo
            const left: StoredChangeSet = { ...undo, entities: without(undo.entities) };
            const again = await lineagesOf(ctx.access, session, left.entities.flatMap((entity) => (entity.versionAfter === null ? [] : [entity.entityId, ...named])));
            const since: Since = new Map();
            const stored = storedDocs(ctx.access, db, session);
            const versions = await versionBlockers(ctx.access, session, stored, left, await untouchedCascades(ctx.access, session, stored, undo), since, again);
            if (versions.length > 0) throw blocked('redo_blocked', changedAfter('the undo', versions, again), { blockers: versions.slice(0, MAX_BLOCKERS) });
            await requireOrder(ctx.access, session, 'redo_blocked', undo, await recordsOf(ctx.access, session, undo._id), fresh.operations);
            const records = await recordsOf(ctx.access, session, changeSetId);
            return reviewOf('redo_blocked', records, since, await lineagesOf(ctx.access, session, records.map((record) => record.entityId)));
          },
        });
      } catch (error) {
        // DM-543: whatever the repeated operations meet (a key now taken, a reference gone) is "cannot be redone", with the cause attached
        if (error instanceof DomainError && ['validation', 'duplicate', 'in_use', 'version_conflict', 'not_found', 'lifecycle_transition_invalid', 'precondition_required'].includes(error.code)) {
          throw blocked('redo_blocked', `The change set cannot be redone: ${error.detail}`, { reason: error.code }, error.errors);
        }
        throw error;
      }
    },
  };
}
