// DM-804, DM-805, DM-807, DM-545: the change-set core. One request of ordered operations is validated, applied to an
// in-memory working set and written in one transaction: the documents, one audit record per changed document, one
// `changeSets` record and one `changeFeed` record with the next gap-free `seq` (a single `$inc` of `counters.changeSeq`
// inside the transaction). Any failure aborts everything. Preview, tempId resolution (DM-803), undo and redo (DM-541..543)
// and the entity rules of P2 onward are built in later slices; this is the engine they sit on.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { MongoBulkWriteError } from 'mongodb';
import type { AnyBulkWriteOperation, ClientSession, Db } from 'mongodb';
import { SETTINGS_DEFAULTS, makeChangeSetRequestSchema } from '@pp/schema';
import type { IdFactory } from '@pp/schema';
import { DomainError, validationError, zodIssuesToErrors } from '../../problem/problem.ts';
import type { ProblemError } from '../../problem/problem.ts';
import type { OpWarning } from '../../registry/types.ts';
import { authorize } from '../authorize.ts';
import { guardText } from '../content-guard.ts';
import type { AccessContext, Actor } from '../context.ts';
import { todayIn } from '../clock.ts';
import type { Clock } from '../clock.ts';
import { canonicalJson } from '../idempotency.ts';
import { createAuditRepository } from './audit-repository.ts';
import type { AuditRecord } from './audit-repository.ts';
import { diffCreate, diffDelete, diffUpdate, redactDiff, redactDocument, secretPathsFor, toJson } from './diff.ts';
import type { DiffItem } from './diff.ts';
import type { CheckArgs, EntityDef, EntityRegistry, RuleError, StoredDoc, WorkingSet, WorkingSlot } from './entity-def.ts';
import { ARCHIVED_CODE, ARCHIVED_MESSAGE } from './archived.ts';
import { groupBy, storedDocs } from './stored.ts';

const MAX_ERRORS = 100;
/** API-173: what the restore form may carry: `deletedAt: null`, and a project's new rank. */
const RestoreForm = z.strictObject({ deletedAt: z.null(), rank: z.int().min(1).nullable().optional() });
const MAX_ENTITIES = 1500;

export interface ChangeContext {
  access: AccessContext;
  actor: Actor;
  channel: 'ui' | 'api' | 'mcp' | 'migration' | 'system';
  requestId: string;
  /** The plan date "today"; read from the settings time zone when absent (in-process callers). */
  today?: string;
  /** The caller's transaction (the HTTP adapter's, shared with the idempotency record); the core opens its own when absent. */
  session?: ClientSession;
  /**
   * API-162, ruling V10: set by a service, never by a caller, for a write of the status group (`tasks.setStatus`,
   * `milestones.setStatus`, an update that carries only the API-163 keys): a token needs no `reason` for it.
   */
  reasonExempt?: boolean;
}

export interface ChangedEntityResult {
  entityType: string;
  entityId: string;
  projectId: string | null;
  action: 'create' | 'update' | 'delete' | 'restore';
  versionBefore: number | null;
  versionAfter: number | null;
}

/** API-141 `ChangeResult`: one per request operation, in order. */
export interface ChangeResultRow {
  index: number;
  op: 'create' | 'update' | 'delete';
  entity: string;
  id: string;
  tempId?: string;
  versionBefore: number | null;
  versionAfter: number | null;
}

export interface SideEffect {
  entity: string;
  id: string;
  field: string;
  before: unknown;
  after: unknown;
}

export interface PreviewRecord {
  index: number;
  op: string;
  entity: string;
  id: string;
  label: string;
  changes: DiffItem[];
}

export interface ChangeSetResult {
  /** Null when every operation was a no-op: nothing is written, no change set exists (DM-023). */
  changeSetId: string | null;
  seq: number | null;
  at: Date | null;
  entities: ChangedEntityResult[];
  warnings: OpWarning[];
  results: ChangeResultRow[];
  idMap: Record<string, string>;
  sideEffects: SideEffect[];
  records: PreviewRecord[];
  /** A dry run only: the documents the change set would write, by collection, and the plan date it ran with (API-141 `impact`). */
  pending?: { today: string; docs: Record<string, ReadonlyMap<string, StoredDoc | null>> };
  /** A dry run only (UC-29, OWN-D63): `entity:id:version` of every document the change set would change as a cascade, sorted; part of the `previewHash`. */
  cascades?: string[];
  /** The original this change set reverses or repeats (API-142). */
  undoes?: string;
  redoes?: string;
}

/** API-141. */
export interface ChangePreviewOutcome {
  valid: boolean;
  errors: ProblemError[];
  warnings: OpWarning[];
  results: ChangeResultRow[];
  records: PreviewRecord[];
  idMap: Record<string, string>;
  sideEffects: SideEffect[];
  requiredScopes: string[];
  previewHash: string;
  /** `ChangePreviewImpact` (API-141, API-188); null when the change set is invalid or the impact is not wired (in-process callers without the plan service). */
  impact: Record<string, unknown> | null;
}

export interface ApplyOptions {
  /** API-168: the hash of a prior preview; a different hash for the same request on current data is 409 `preview_changed`. */
  previewHash?: string | undefined;
}

export interface RestoreRequest {
  entity: string;
  id: string;
  /** A project's rank is replaced by this value on restore (API-173, OWN-D24: a plain field); absent keeps the stored one. */
  rank?: number | undefined;
  reason?: string | undefined;
}

/** OWN-D164: a document that a reversal or a redo would change, before anything is written; `cascade`: only as a side effect. */
export interface UpdatedRecord {
  entityType: string;
  entityId: string;
  label: string;
  version: number;
  cascade: boolean;
  diff: readonly DiffItem[];
}
/** Throws when what was entered since would change: a side effect that the change set did not have, or a field that a newer change wrote (owner 2026-12-30). */
export type UpdateReview = (updates: readonly UpdatedRecord[]) => void;

/** A document the reversal writes: the slot the core's write tail takes (API-143). */
export interface ReversalSlot extends WorkingSlot {
  def: EntityDef;
}

/** DM-541..543: how a reversal builds its documents inside the core's transaction; everything is decided there, on fresh reads. */
export interface ReversalPlan {
  /** The stored reason, already composed (`Undo of <id>`). */
  reason: string;
  undoes?: string;
  /** Reads and checks inside the transaction; throws `undo_blocked` (or any problem) and writes nothing. */
  build(args: { session: ClientSession; now: Date; today: string }): Promise<{ slots: ReversalSlot[]; warnings?: OpWarning[]; review?: UpdateReview }>;
}

export interface RedoOptions {
  /** The original being repeated; it gets `redoneBy` in the same transaction. */
  redoes: string;
  /** The stored operation is the API-173 restore form: run it in restore mode. */
  restore: boolean;
  /** Owner 2026-12-30: by operation index, the record in the trash that a repeated add of a project or a person takes out again, instead of making a second one. */
  revive: ReadonlyMap<number, string>;
  /** Preconditions of DM-543, read inside the transaction; what it returns judges what the operations change now. */
  precheck(session: ClientSession): Promise<UpdateReview>;
}

/**
 * Owner 2026-12-30: the permanent delete of one record in the trash. `build` reads and checks inside the transaction and returns every document that goes or
 * changes, the record itself first; the entity rules and steps are for records that stay, so none of them runs. In process only: no change-set request can ask for it.
 */
export interface PurgePlan {
  entity: string;
  id: string;
  expectedVersion: number;
  /** `detail`: what the audit record of the record itself says of the delete. */
  build(args: { session: ClientSession }): Promise<{ slots: ReversalSlot[]; detail: Record<string, unknown> }>;
}

export interface ChangeService {
  apply(ctx: ChangeContext, request: unknown, options?: ApplyOptions): Promise<ChangeSetResult>;
  /** DM-542: one new change set built from documents (not operations); the original gets `undoneBy`. */
  reverse(ctx: ChangeContext, plan: ReversalPlan): Promise<ChangeSetResult>;
  /** DM-543: re-submits stored operations as a new change set; the original gets `redoneBy`. */
  redo(ctx: ChangeContext, request: unknown, options: RedoOptions): Promise<ChangeSetResult>;
  /** API-140: the same pipeline as `apply` on one snapshot, writing nothing. */
  /** `loadAfter`: the impact also says what becomes of the lines of the load (owner 2026-12-30, the What if screen). */
  preview(ctx: ChangeContext, request: unknown, options?: { loadAfter?: boolean }): Promise<ChangePreviewOutcome>;
  /** API-173: the one-operation change set `update { deletedAt: null }` of a soft-deleted document; no expectedVersion; audit action `restore`. */
  restore(ctx: ChangeContext, request: RestoreRequest): Promise<ChangeSetResult>;
  /** Owner 2026-12-30: removes a record in the trash and what goes with it, as one audited change set that is never undone. */
  purge(ctx: ChangeContext, plan: PurgePlan): Promise<ChangeSetResult>;
}

/** Computes the engine impact of a dry run inside the preview's transaction (P5c); injected so the core stays free of the read models. */
export type ImpactHook = (args: { session: ClientSession; ctx: ChangeContext; today: string; docs: Record<string, ReadonlyMap<string, StoredDoc | null>>; loadAfter?: boolean }) => Promise<Record<string, unknown>>;

export interface ChangeDeps {
  db: Db;
  clock: Clock;
  ids: IdFactory;
  entities: EntityRegistry;
  impact?: ImpactHook | undefined;
}

type Category = 'validation' | 'precondition' | 'not_found' | 'duplicate' | 'in_use' | 'conflict' | 'lifecycle';
interface Collected {
  category: Category;
  error: ProblemError;
  extra?: Record<string, unknown>;
}

interface Slot extends WorkingSlot {
  def: EntityDef;
}

/** One run of `read` per name: the rules of one change set share what they read. */
const onceOf = (): CheckArgs['once'] => {
  const done = new Map<string, Promise<unknown>>();
  return <T>(name: string, read: () => Promise<T>): Promise<T> => {
    const found = (done.get(name) as Promise<T> | undefined) ?? read();
    done.set(name, found);
    return found;
  };
};
const entityNames = (slots: Iterable<Slot>): string[] => [...new Set([...slots].map((slot) => slot.def.entity))];

const slotKey = (entity: string, id: string): string => `${entity}/${id}`;

function summaryOf(entities: readonly ChangedEntityResult[]): string {
  const count = (action: string) => entities.filter((entity) => entity.action === action).length;
  return [['created', 'create'], ['updated', 'update'], ['deleted', 'delete']]
    .map(([label, action]) => [label, count(action as string)] as const)
    .filter(([, n]) => n > 0)
    .map(([label, n]) => `${n} ${label}`)
    .join(', ');
}

function conflictOf(collected: Collected[]): DomainError {
  const first = collected[0] as Collected;
  return new DomainError('version_conflict', {
    detail: `${String(first.error.entity)} ${String(first.error.entityId)} changed since it was read; nothing was written.`,
    errors: collected.map((entry) => entry.error),
    extra: { ...first.extra, operationIndex: first.error.operationIndex },
  });
}

/** The final status is the first category present: validation, then missing precondition, not found, conflict (decision P1a-D4). */
function failWith(collected: Collected[]): never {
  const errors = collected.slice(0, MAX_ERRORS);
  const has = (category: Category) => collected.some((entry) => entry.category === category);
  if (has('lifecycle')) {
    const first = collected.find((entry) => entry.category === 'lifecycle');
    throw new DomainError('lifecycle_transition_invalid', { detail: 'The lifecycle transition is not allowed.', errors: collected.filter((entry) => entry.category === 'lifecycle').map((entry) => entry.error), extra: first?.extra ?? {} });
  }
  if (has('validation')) throw validationError(collected.filter((entry) => entry.category === 'validation').slice(0, MAX_ERRORS).map((entry) => entry.error));
  if (has('precondition')) throw new DomainError('precondition_required', { detail: 'expectedVersion is required.', errors: errors.filter((entry) => entry.category === 'precondition').map((entry) => entry.error) });
  if (has('not_found')) throw new DomainError('not_found', { detail: 'No such resource.', errors: errors.filter((entry) => entry.category === 'not_found').map((entry) => entry.error) });
  if (has('duplicate')) {
    const duplicates = errors.filter((entry) => entry.category === 'duplicate').map((entry) => entry.error);
    // API-061: a value held by a record the caller cannot see is generic and identifies nothing
    throw new DomainError('duplicate', { detail: duplicates.some((entry) => entry.code === 'value_unavailable') ? 'That value is unavailable.' : 'The value is already used.', errors: duplicates });
  }
  if (has('in_use')) throw new DomainError('in_use', { detail: 'The record is still referenced and was not deleted.', errors: errors.filter((entry) => entry.category === 'in_use').map((entry) => entry.error), extra: collected.find((entry) => entry.category === 'in_use')?.extra ?? {} });
  throw conflictOf(collected.filter((entry) => entry.category === 'conflict'));
}

const SAFEGUARDED = new Set(['settings']);
/** The paths of a cascade update that are reported to the caller as side effects. */
// OWN-D50: a sized task clears the project's size. OWN-D62: a start-date move carries milestones (`/date`) and waits (`/startDate`). OWN-D85: milestones make room (`/number`).
const SIDE_EFFECT_PATHS = new Set(['/milestoneId', '/target/milestoneId', '/eventId', '/sizeDays', '/remainingDays', '/remainingAsOf', '/date', '/startDate', '/needBy', '/window/start', '/window/finish', '/goalIds', '/groupId', '/number']);
/** API-132: the reference members in which a `"@tempId"` string is replaced. */
const REF_KEYS = ['projectId', 'milestoneId', 'personId', 'ownerId', 'groupId', 'eventId', 'goalIds', 'restrictedTo', 'projectIds'] as const;
const REF_ENTITY: Record<string, string> = { projectId: 'projects', goalIds: 'goals', groupId: 'groups', personId: 'people', ownerId: 'people', eventId: 'events', milestoneId: 'milestones', projectIds: 'projects' };

/** DM-541: a reversal's refusals are one `undo_blocked` naming the first blockers (API-061): a referrer (`in_use`) or the rule that failed. */
/** UC-27 (OWN-D63): the findings a reversal keeps for a document it restores: a reference that no longer resolves, or a uniqueness rule. */
const REFERENCE_CODE = /(^reference_unresolved$|_missing$|_unknown$|_not_found$|_wrong_project$|_not_in_project$|_duplicate$|^project\.size_from_tasks$)/;
const isReferenceFinding = (found: RuleError): boolean => found.kind === 'duplicate' || found.kind === 'in_use' || REFERENCE_CODE.test(found.code);
/** The value at a one- or two-level JSON pointer of a document (`/milestoneId`, `/target/projectId`); undefined when absent. */
function pointerValue(doc: StoredDoc, path: string): unknown {
  let at: unknown = doc;
  for (const key of path.split('/').slice(1)) {
    if (at === null || typeof at !== 'object') return undefined;
    at = (at as Record<string, unknown>)[key];
  }
  return at;
}

function blockedBy(collected: Collected[], code: 'undo_blocked' | 'redo_blocked'): DomainError {
  const blockers = collected.map((entry) => ({
    entityType: String(entry.error.entity ?? ''),
    entityId: String(entry.error.entityId ?? ''),
    ...(entry.category === 'in_use' ? { referencedBy: ((entry.extra?.references as { entityType: string; id: string }[] | undefined) ?? []).map((ref) => ({ entityType: ref.entityType, id: ref.id })) } : { code: entry.error.code }),
  }));
  return new DomainError(code, { detail: collected[0]?.error.message ?? 'The change set cannot be reversed.', errors: collected.slice(0, MAX_ERRORS).map((entry) => entry.error), extra: { blockers: blockers.slice(0, 20) } });
}

/** The references a feed entity carries (API-144): the document's own, in the feed's shape. */
const externalRefsOf = (doc: StoredDoc): { system: string; key: string; url: string | null; note: string | null }[] =>
  // OWN-D44: a project's reference is its epic, a Jira key
  typeof doc.epic === 'string' ? [{ system: 'jira', key: doc.epic, url: null, note: null }] : ((doc.externalRefs as { system: string; key: string; url?: string | null; note?: string | null }[] | undefined) ?? []).map((ref) => ({ system: ref.system, key: ref.key, url: ref.url ?? null, note: ref.note ?? null }));

export function createChangeService(deps: ChangeDeps): ChangeService {
  const audit = createAuditRepository(deps.db);

  const todayOf = async (ctx: ChangeContext, session: ClientSession): Promise<string> => {
    if (ctx.today) return ctx.today;
    const settings = (await deps.db.collection('settings').findOne({ _id: 'settings' as never }, { session, projection: { timezone: 1 } })) as { timezone?: string } | null;
    return todayIn(settings?.timezone ?? SETTINGS_DEFAULTS.timezone, deps.clock.now());
  };

  /** Maps a rule failure of an entity to the collected error of its slot (paths are under the operation's data). */
  const collectRule = (ctx: ChangeContext, collected: Collected[], found: RuleError, opIndex: number, entity: string, id: string): void => {
    const path = found.path ? `/operations/${opIndex}/data${found.path}` : `/operations/${opIndex}`;
    const error: ProblemError = { source: 'body', path, code: found.code, message: found.message, entity, entityId: id, operationIndex: opIndex, ...(found.params && found.kind !== 'lifecycle' ? { params: found.params } : {}) };
    const extra = found.references
      ? { references: found.references.slice(0, 20), referenceCount: found.referenceCount ?? found.references.length }
      : found.kind === 'lifecycle'
        ? (found.params ?? {})
        : undefined;
    collected.push({ category: found.kind === 'lifecycle' ? 'lifecycle' : found.kind, error, ...(extra ? { extra } : {}) });
  };

  async function attempt(session: ClientSession, ctx: ChangeContext, request: ParsedRequest, reversal?: ReversalPlan, redo?: RedoOptions, redoReview?: UpdateReview, purge?: PurgePlan): Promise<ChangeSetResult> {
    let review = redoReview;
    const now = deps.clock.now();
    const today = await todayOf(ctx, session);
    const collected: Collected[] = [];
    const warnings: OpWarning[] = [];
    const slots = new Map<string, Slot>();
    const stored = storedDocs(ctx.access, deps.db, session);
    // DM-541: a reversal that a rule refuses is `undo_blocked`, not the rule's own problem
    const refuse = (): never => {
      if (reversal) throw blockedBy(collected, 'undo_blocked');
      return failWith(collected);
    };
    const idOf = (index: number, entity: string, id: string, message: string, category: Category, code: string, extra?: Record<string, unknown>): void => {
      collected.push({ category, error: { source: 'body', path: `/operations/${index}`, code, message, entity, entityId: id, operationIndex: index }, ...(extra ? { extra } : {}) });
    };

    if (reversal) {
      // DM-542: the documents come from the audit diffs, not from operations; the same write tail follows.
      const built = await reversal.build({ session, now, today });
      for (const slot of built.slots) slots.set(slotKey(slot.def.entity, slot.id), slot);
      warnings.push(...(built.warnings ?? []));
      review = built.review;
    }
    let purgeDetail: Record<string, unknown> | null = null;
    if (purge) {
      const built = await purge.build({ session });
      for (const slot of built.slots) slots.set(slotKey(slot.def.entity, slot.id), slot);
      purgeDetail = built.detail;
    }
    const operations = reversal ? [] : request.operations;
    for (const def of new Set(operations.map((op) => deps.entities.get(op.entity) as EntityDef))) {
      await stored.read(def.collection, operations.flatMap((op, index) => (op.entity !== def.entity ? [] : op.op !== 'create' ? [op.id] : redo?.revive.has(index) ? [request.createIds[index] as string] : [])));
    }
    let changedSince: Map<number, DiffItem[]> | undefined;
    for (const [index, op] of operations.entries()) {
      const def = deps.entities.get(op.entity) as EntityDef;
      const data = request.shaped[index] as Record<string, unknown> | undefined;
      const restoring = request.restoreOps.has(index);

      if (op.op === 'create') {
        if (def.idPrefix === null) {
          collected.push({ category: 'validation', error: { source: 'body', path: `/operations/${index}/entity`, code: 'value.not_allowed', message: 'This entity is never created by an operation.', entity: op.entity, operationIndex: index } });
          continue;
        }
        const id = request.createIds[index] ?? deps.ids.next(def.idPrefix);
        // the record as the undo left it, not the data of the operation: what the plan worked out for it since (a milestone counter) stays. Its history goes on
        // from the version it has. For the rules and the audit it is an add, as the undo of a hard delete is; the undo of this redo puts it in the trash again
        const trashed = redo?.revive.has(index) ? await stored.get(def.collection, id) : null;
        if (trashed && trashed.deletedAt != null) {
          const after: StoredDoc = { ...trashed, deletedAt: null, version: trashed.version + 1, updatedAt: now, updatedBy: ctx.actor.userId };
          slots.set(slotKey(op.entity, id), { def, id, before: null, after, createdHere: true, restored: false, opIndex: index, state: { revivedFrom: trashed.version } });
          continue;
        }
        const state: Record<string, unknown> = {};
        const prepared = def.prepareCreate ? await def.prepareCreate({ db: deps.db, session, data: data ?? {}, now, today, channel: ctx.channel, state }) : (data ?? {});
        const doc: StoredDoc = { ...prepared, _id: id, version: 1, createdAt: now, createdBy: ctx.actor.userId, updatedAt: now, updatedBy: ctx.actor.userId };
        const verdict = def.stored.safeParse(toJson(doc));
        if (!verdict.success) {
          for (const error of zodIssuesToErrors(verdict.error.issues, 'body', ['operations', index, 'data'])) {
            collected.push({ category: 'validation', error: { ...error, entity: op.entity, operationIndex: index } });
          }
          continue;
        }
        slots.set(slotKey(op.entity, id), { def, id, before: null, after: doc, createdHere: true, restored: false, opIndex: index, state });
        continue;
      }

      const key = slotKey(op.entity, op.id);
      let slot = slots.get(key);
      if (!slot) {
        const found = await stored.get(def.collection, op.id);
        const deleted = found !== null && def.softDelete === true && found.deletedAt != null;
        // API-173: a restore looks among the soft-deleted documents and needs no version; every other operation is the reverse.
        if (!found || (restoring ? !deleted : deleted)) {
          idOf(index, op.entity, op.id, 'No such resource.', 'not_found', 'not_found');
          continue;
        }
        slot = { def, id: op.id, before: found, after: found, createdHere: false, restored: restoring, opIndex: index, state: {} };
        slots.set(key, slot);
        // DM-802, API-043: required on a document that exists before the change set.
        if (restoring) {
          // no precondition: `deletedAt != null` is the precondition (ruling Q5)
        } else if (op.expectedVersion === undefined) {
          collected.push({ category: 'precondition', error: { source: 'body', path: `/operations/${index}/expectedVersion`, code: 'precondition_required', message: 'expectedVersion is required.', entity: op.entity, entityId: op.id, operationIndex: index } });
          continue;
        }
        else if (op.expectedVersion !== found.version) {
          // API-044: the paths changed since the version the caller read, when the audit trail still has them.
          changedSince ??= await diffsSince(ctx.access, session, operations);
          const changedPaths = [...new Set((changedSince.get(index) ?? []).map((item) => item.path))].filter((path) => path !== '');
          idOf(index, op.entity, op.id, `${op.id} is at version ${found.version}; the request was based on version ${op.expectedVersion}.`, 'conflict', 'version_conflict', {
            entityType: op.entity,
            entityId: op.id,
            expectedVersion: op.expectedVersion,
            currentVersion: found.version,
            current: redactDocument(toJson({ ...found, id: found._id, _id: undefined }), [...secretPathsFor(op.entity, def.secretPaths), ...(ctx.channel === 'api' || ctx.channel === 'mcp' ? (def.tokenHiddenPaths ?? []) : [])]),
            changedPaths,
          });
          continue;
        }
      } else if (op.expectedVersion !== undefined) {
        warnings.push({ code: 'expected_version_ignored', severity: 'warning', message: 'expectedVersion is ignored for a document created earlier in this change set.', entity: op.entity, entityId: op.id, operationIndex: index });
      }

      const current = slot.after as StoredDoc;
      if (op.op === 'update') {
        let next: StoredDoc;
        if (def.prepareUpdate) {
          const prepared = def.prepareUpdate({ before: slot.before as StoredDoc, current, data: data ?? {}, restore: restoring, now, today, channel: ctx.channel, state: slot.state });
          for (const found of prepared.errors) collectRule(ctx, collected, found, index, op.entity, op.id);
          if (prepared.errors.length > 0) continue;
          next = prepared.next;
        } else {
          next = { ...current, ...(data ?? {}) };
        }
        const verdict = def.stored.safeParse(toJson(next));
        if (!verdict.success) {
          for (const error of zodIssuesToErrors(verdict.error.issues, 'body', ['operations', index, 'data'])) {
            collected.push({ category: 'validation', error: { ...error, entity: op.entity, entityId: op.id, operationIndex: index } });
          }
          continue;
        }
        slot.after = next;
        if (data?.sortOrder !== undefined) slot.state.sort = false; // OWN-D175: a record made in this set and given a place after that keeps it; `afterOperations` places the others
      } else if (def.softDelete) {
        slot.after = def.softDeleteDoc ? def.softDeleteDoc(current, now) : { ...current, deletedAt: now };
      } else {
        slot.after = null;
        // Part 3 section 7: a delete operation may carry `detach: true`; the milestone entity reads it in `afterOperations`
        if (op.detach === true) slot.state.detach = true;
      }
    }

    if (collected.length > 0) refuse();

    // OWN-D148: an archived project is out of the plan. Nothing it holds is written (422 `project.archived`; the project's own update is refused by its
    // entity), an undo that would write into it is blocked, and the archived flag itself is turned by the owner only, whatever the route (the dedicated
    // operations, an undo, a redo). Cascade documents are left alone: they keep other projects consistent and are not a write of the caller's.
    // A permanent delete takes a project in the trash that was archived as well.
    if (!purge) {
      interface ProjectState { archived: boolean; trashed: boolean }
      const stateOf = (project: Record<string, unknown> | null): ProjectState => ({ archived: project?.archived === true, trashed: project?.deletedAt != null });
      const projectState = async (projectId: string): Promise<ProjectState> => {
        const held = slots.get(slotKey('projects', projectId));
        if (held) return stateOf(held.before);
        return stateOf(await stored.get('projects', projectId));
      };
      await stored.read('projects', [...slots.values()].flatMap((slot) => {
        const doc = slot.state.cascadeOnly || slot.def.entity === 'projects' ? null : (slot.after ?? slot.before);
        const projectId = doc ? slot.def.projectIdOf(doc) : null;
        return projectId === null || slots.has(slotKey('projects', projectId)) ? [] : [projectId];
      }));
      for (const slot of slots.values()) {
        if (slot.state.cascadeOnly) continue;
        if (slot.def.entity === 'projects') {
          const was = slot.before?.archived === true;
          const is = slot.after?.archived === true;
          if (slot.before !== null && slot.after !== null && was !== is && ctx.access.role !== 'owner') throw new DomainError('forbidden', { detail: 'Only the owner archives or unarchives a project.' });
          if (reversal && slot.before !== null && slot.after !== null && was && is && slot.before.deletedAt == null && slot.after.deletedAt == null) idOf(slot.opIndex, 'projects', slot.id, ARCHIVED_MESSAGE, 'validation', ARCHIVED_CODE);
          continue;
        }
        const doc = slot.after ?? slot.before;
        const projectId = doc ? slot.def.projectIdOf(doc) : null;
        if (projectId === null) continue;
        const project = await projectState(projectId);
        if (project.archived) idOf(slot.opIndex, slot.def.entity, slot.id, ARCHIVED_MESSAGE, 'validation', ARCHIVED_CODE);
        // DM-207 (OWN-D164): nothing that a project in the trash holds is deleted, with the answer that the entities give to an edit of it. An undo has its own
        // check (the project is restored first), and a redo is held back by it before it comes here.
        else if (project.trashed && !reversal && slot.before !== null && slot.after === null) {
          collectRule(ctx, collected, { kind: 'validation', code: 'reference_unresolved', message: 'The project does not exist or is deleted.', path: '/projectId' }, slot.opIndex, slot.def.entity, slot.id);
        }
      }
      if (collected.length > 0) refuse();
    }

    // Steps an entity runs over the whole change set once every operation is applied (milestone numbers, task order).
    const workingSet: WorkingSet = {
      access: ctx.access,
      db: deps.db,
      session,
      channel: ctx.channel,
      now,
      today,
      reversal: reversal !== undefined,
      slotsOf: (entity) => [...slots.values()].filter((slot) => slot.def.entity === entity),
      async prefetch(entity, ids) {
        await stored.read(deps.entities.get(entity)?.collection ?? entity, ids);
      },
      async load(entity, id) {
        const existing = slots.get(slotKey(entity, id));
        if (existing) return existing;
        const def = deps.entities.get(entity);
        if (!def) return null;
        const found = await stored.get(def.collection, id);
        if (!found) return null;
        const slot: Slot = { def, id, before: found, after: found, createdHere: false, restored: false, opIndex: 0, state: { cascadeOnly: true } };
        slots.set(slotKey(entity, id), slot);
        return slot;
      },
    };
    for (const def of new Set([...slots.values()].map((slot) => slot.def))) {
      if (!def.afterOperations || purge) continue;
      const verdict = await def.afterOperations(workingSet);
      for (const found of verdict.errors) {
        const owner = slots.get(slotKey(def.entity, found.slotId));
        collectRule(ctx, collected, found, owner?.opIndex ?? 0, def.entity, found.slotId);
      }
    }
    if (collected.length > 0) refuse();

    // Entity rules over the final state of each touched document (uniqueness, in-use refusals, reference data; DM-020, DM-161).
    const softDeleting = (slot: Slot): boolean => slot.def.softDelete === true && slot.before !== null && slot.after !== null && slot.before.deletedAt == null && slot.after.deletedAt != null;
    // owner 2026-12-30: no slot changes from here to the end of the rules, so what the set leaves is listed once, and a rule reads the plan once for all its records
    const left = new Map<string, Map<string, StoredDoc | null>>();
    for (const slot of slots.values()) left.set(slot.def.entity, (left.get(slot.def.entity) ?? new Map<string, StoredDoc | null>()).set(slot.id, slot.after));
    const pendingOf = (entity: string): ReadonlyMap<string, StoredDoc | null> => left.get(entity) ?? new Map<string, StoredDoc | null>();
    const readOnce = new Map(entityNames(slots.values()).map((entity) => [entity, onceOf()] as const));
    for (const slot of slots.values()) {
      // OWN-D164: a side effect that an undo puts back is judged too (an old Scope beside the days of other tasks); one that only makes room for a milestone is not
      const putBack = reversal !== undefined && slot.before !== null && slot.after !== null && diffUpdate(slot.before, slot.after, slot.def.derivedPaths).some((item) => item.path !== '/number' && item.path !== '/nextMilestoneNumber');
      if (!slot.def.check || purge || (slot.state.cascadeOnly && !putBack)) continue;
      // DM-541: a reversal runs the rules where a delete may be refused (references). UC-27 (OWN-D63): on a document it restores it runs them too, and keeps
      // the reference and uniqueness findings only: an old value may point at something a later change removed, or take a name that is in use again.
      const restoring = reversal !== undefined && slot.after !== null;
      const pending = pendingOf(slot.def.entity);
      const action = slot.createdHere ? 'create' : slot.restored ? 'restore' : slot.after === null || softDeleting(slot) ? 'delete' : 'update';
      const verdict = await slot.def.check({ db: deps.db, session, action, before: slot.before, after: slot.after, pending, pendingOf, today, channel: ctx.channel, access: ctx.access, reversal: reversal !== undefined, state: slot.state, once: readOnce.get(slot.def.entity) as CheckArgs['once'] });
      // owner 2026-12-30: on a record that keeps newer values of other fields every rule counts that the record does not break already (a done milestone would lose
      // the date it needs), since nobody ever saw the two together
      let broken: Set<string> | undefined;
      if (restoring && slot.state.mixed === true && verdict.errors.length > 0) {
        const pendingNow = new Map(pending).set(slot.id, slot.before);
        const already = await slot.def.check({ db: deps.db, session, action: 'update', before: slot.before, after: slot.before, pending: pendingNow, pendingOf: (entity) => (entity === slot.def.entity ? pendingNow : pendingOf(entity)), today, channel: ctx.channel, access: ctx.access, reversal: true, state: {}, once: onceOf() }); // reads of its own: the set as it would be without this record
        const had = new Set(already.errors.map((found) => `${found.code} ${found.path ?? ''}`));
        broken = new Set(verdict.errors.map((found) => `${found.code} ${found.path ?? ''}`).filter((found) => !had.has(found)));
      }
      for (const found of verdict.errors) {
        if (restoring && !isReferenceFinding(found) && !broken?.has(`${found.code} ${found.path ?? ''}`)) continue;
        if (restoring) {
          const value = found.path ? pointerValue(slot.after as StoredDoc, found.path) : undefined;
          const named = typeof value === 'string' && value !== '' ? { ...found, message: `${found.message} (${value})`, params: { ...(found.params ?? {}), value } } : found;
          collectRule(ctx, collected, named, slot.opIndex, slot.def.entity, slot.id);
          continue;
        }
        collectRule(ctx, collected, found, slot.opIndex, slot.def.entity, slot.id);
      }
      if (restoring) continue; // a reversal reports no rule warnings (they belong to the write it reverses)
      for (const warning of verdict.warnings ?? []) {
        // API-065: a warning names its entity, the document and its project
        const projectId = slot.after ? (slot.def.projectIdOf ? slot.def.projectIdOf(slot.after) : null) : null;
        warnings.push({ entity: slot.def.entity, entityId: slot.id, projectId, ...warning, operationIndex: slot.opIndex });
      }
    }
    if (collected.length > 0) refuse();

    // Net effect per document: one audit record each, version + 1 once (DM-023). A no-op writes nothing.
    interface Change { slot: Slot; action: 'create' | 'update' | 'delete' | 'restore'; diff: DiffItem[]; versionAfter: number | null; cascade: boolean }
    const changed: Change[] = [];
    const netOf = (slot: Slot, cascade: boolean): Change | null => {
      const secret = secretPathsFor(slot.def.entity, slot.def.secretPaths);
      if (slot.before === null && slot.after === null) return null;
      if (slot.before === null && slot.after) return { slot, action: 'create', diff: redactDiff(diffCreate(slot.after), secret), versionAfter: slot.after.version, cascade };
      if (slot.before && slot.after === null) return { slot, action: 'delete', diff: redactDiff(diffDelete(slot.before), secret), versionAfter: null, cascade };
      if (slot.before && slot.after) {
        const diff = diffUpdate(slot.before, slot.after, slot.def.derivedPaths);
        if (diff.length === 0) return null;
        // A soft delete is a `delete` and a restore a `restore` in the audit trail (DM-020); both write the document in place.
        const action = slot.restored ? 'restore' : softDeleting(slot) ? 'delete' : 'update';
        return { slot, action, diff: redactDiff(diff, secret), versionAfter: slot.before.version + 1, cascade };
      }
      return null;
    };
    for (const slot of [...slots.values()]) {
      if (slot.state.cascadeOnly) continue;
      const change = netOf(slot, false);
      if (change) changed.push(change);
    }

    // API-045: a changed child bumps its parent (a cascade record); the parent is bumped once however many children changed.
    const touches = purge ? [] : changed.map((change) => ({ change, touch: change.slot.def.touchParent?.((change.slot.after ?? change.slot.before) as StoredDoc, change.action) }));
    for (const entity of new Set(touches.flatMap(({ touch }) => (touch ? [touch.entity] : [])))) {
      await stored.read((deps.entities.get(entity) as EntityDef).collection, touches.flatMap(({ touch }) => (touch?.entity === entity && !slots.has(slotKey(entity, touch.id)) ? [touch.id] : [])));
    }
    for (const { change, touch } of touches) {
      if (!touch) continue;
      const parentDef = deps.entities.get(touch.entity) as EntityDef;
      const key = slotKey(touch.entity, touch.id);
      let parent = slots.get(key);
      if (!parent) {
        const found = await stored.get(parentDef.collection, touch.id);
        if (!found) {
          collected.push({ category: 'validation', error: { source: 'body', path: `/operations/${change.slot.opIndex}/data/${touch.field}`, code: 'reference_unresolved', message: 'The referenced parent does not exist.', operationIndex: change.slot.opIndex } });
          continue;
        }
        parent = { def: parentDef, id: touch.id, before: found, after: found, createdHere: false, restored: false, opIndex: change.slot.opIndex, state: {} };
        slots.set(key, parent);
      }
      if (parent.after) parent.after = { ...parent.after, ...touch.patch(parent.after) };
      const verdict = parentDef.stored.safeParse(toJson(parent.after));
      if (!verdict.success) {
        collected.push({ category: 'validation', error: { source: 'body', path: `/operations/${change.slot.opIndex}/data/${touch.field}`, code: 'invalid_value', message: 'The parent rejects this change.', operationIndex: change.slot.opIndex } });
      }
    }
    if (collected.length > 0) refuse();
    const own = new Map(changed.map((change) => [change.slot, change]));
    for (const slot of slots.values()) {
      if (own.has(slot)) continue;
      const cascade = netOf(slot, true);
      if (cascade) changed.push(cascade);
    }

    review?.(changed.flatMap(({ slot, action, diff, cascade }) => (action === 'update' && slot.before ? [{ entityType: slot.def.entity, entityId: slot.id, label: slot.def.label(slot.before), version: slot.before.version, cascade, diff }] : [])));

    const entities: ChangedEntityResult[] = changed.map(({ slot, action, versionAfter }) => ({
      entityType: slot.def.entity,
      entityId: slot.id,
      projectId: slot.def.projectIdOf((slot.after ?? slot.before) as StoredDoc),
      action,
      versionBefore: slot.before ? slot.before.version : null,
      versionAfter,
    }));

    // API-141: one result per request operation, the field diffs per record (values the caller could not read are
    // withheld, DM-030), and the renumbering of other documents as side effects (API-046).
    const hidden = (entity: string, def: EntityDef | undefined): readonly string[] => [
      ...(ctx.channel === 'api' || ctx.channel === 'mcp' ? (def?.tokenHiddenPaths ?? []) : []),
      ...(ctx.access.role === 'viewer' ? (def?.internalPaths ?? []) : []),
      ...(entity === 'users' ? ['/email'] : []),
    ];
    const withheld = (diff: readonly DiffItem[], paths: readonly string[]): DiffItem[] =>
      diff.flatMap((item) => (paths.some((path) => item.path === path || item.path.startsWith(`${path}/`)) ? [{ path: item.path } as DiffItem] : redactDiff([item], paths))); // the whole image of a create or a delete holds them nested
    const results: ChangeResultRow[] = [];
    const records: PreviewRecord[] = [];
    for (const [index, op] of request.operations.entries()) {
      const id = op.op === 'create' ? (request.createIds[index] as string) : op.id;
      const slot = slots.get(slotKey(op.entity, id));
      const change = slot && own.get(slot);
      const tempId = request.tempIds[index];
      results.push({ index, op: op.op, entity: op.entity, id, ...(tempId ? { tempId } : {}), versionBefore: slot?.before ? slot.before.version : null, versionAfter: change ? change.versionAfter : (slot?.before?.version ?? null) });
      records.push({ index, op: op.op, entity: op.entity, id, label: slot ? slot.def.label((slot.after ?? slot.before) as StoredDoc).slice(0, 200) : '', changes: withheld(change?.diff ?? [], hidden(op.entity, slot?.def)) });
    }
    const sideEffects: SideEffect[] = [];
    // API-046 renumbered ranks and the references a `detach` delete nulls (milestones, P4a) are the consequences listed
    for (const change of changed) {
      // a field the server changed on the caller's own document because of the change (UC-18 remaining days, UC-24 an event's finish)
      const moved = change.cascade || change.action !== 'update' ? [] : ((change.slot.state.ownSideEffects as string[] | undefined) ?? []);
      for (const item of change.diff) {
        if (moved.includes(item.path)) sideEffects.push({ entity: change.slot.def.entity, id: change.slot.id, field: item.path.slice(1).replaceAll('/', '.'), before: item.before, after: item.after });
      }
      if (!change.cascade || change.action !== 'update') continue;
      for (const item of change.diff) {
        if (SIDE_EFFECT_PATHS.has(item.path)) sideEffects.push({ entity: change.slot.def.entity, id: change.slot.id, field: item.path.slice(1).replaceAll('/', '.'), before: item.before, after: item.after });
      }
    }

    const none = (): ChangeSetResult => ({ changeSetId: null, seq: null, at: null, entities: [], warnings, results, idMap: request.idMap, sideEffects: [], records });
    if (changed.length === 0) return none();
    if (changed.length > MAX_ENTITIES && ctx.channel !== 'migration') {
      throw new DomainError('limits_exceeded', { detail: `A change set may write at most ${MAX_ENTITIES} documents; this one would write ${changed.length}.`, extra: { limit: MAX_ENTITIES, used: changed.length } });
    }
    // A preview stops here: nothing is written, no sequence number is taken (API-140).
    if (request.dryRun) {
      const docs: Record<string, Map<string, StoredDoc | null>> = {};
      for (const slot of slots.values()) (docs[slot.def.entity] ??= new Map()).set(slot.id, slot.after);
      const cascades = changed.filter((change) => change.cascade).map((change) => `${change.slot.def.entity}:${change.slot.id}:${change.slot.before?.version ?? 0}`).sort();
      return { changeSetId: null, seq: null, at: now, entities, warnings, results, idMap: request.idMap, sideEffects, records, pending: { today, docs }, cascades };
    }

    // OWN-D85: a unique member that moves on several documents leaves all of them first (`parkBeforeWrite`); the writes below put the new values in
    for (const def of new Set(changed.map((change) => change.slot.def))) {
      const field = def.parkBeforeWrite;
      if (field === undefined) continue;
      const parked = changed.filter(({ slot }) => slot.def === def && slot.before !== null && slot.before[field] != null && slot.before[field] !== slot.after?.[field]).map(({ slot }) => slot.id);
      if (parked.length > 0) await deps.db.collection(def.collection).updateMany({ _id: { $in: parked as never[] } }, { $set: { [field]: null } }, { session });
    }

    // Write the documents; the version predicate makes a concurrent change a conflict, never a lost update (DM-024). A unique
    // index that fires is the backstop of the entity rules: it is reported as `duplicate`, never as a driver error.
    // Owner 2026-12-30: in one call per collection, in the order of the change set (a record that leaves a unique value goes before the one that takes it).
    const conflict = (): DomainError => new DomainError('version_conflict', { detail: 'The document changed while the change set was applied.' });
    for (const [name, writes] of groupBy(changed, (change) => change.slot.def.collection)) {
      const calls = writes.map(({ slot, action, versionAfter }): AnyBulkWriteOperation => {
        if (action === 'create' && slot.state.revivedFrom !== undefined) return { replaceOne: { filter: { _id: slot.id as never, version: slot.state.revivedFrom as number, deletedAt: { $ne: null } }, replacement: slot.after as never } };
        if (action === 'create') return { insertOne: { document: slot.after as never } };
        const filter = { _id: slot.id as never, version: (slot.before as StoredDoc).version };
        if (action === 'delete' && slot.after === null) return { deleteOne: { filter } };
        return { replaceOne: { filter, replacement: { ...(slot.after as StoredDoc), version: versionAfter as number, updatedAt: now, updatedBy: ctx.actor.userId } as never } };
      });
      /** How many of the first `end` writes must have found their document. */
      const due = (end: number): number => calls.slice(0, end).filter((call) => !('insertOne' in call)).length;
      try {
        const result = await deps.db.collection(name).bulkWrite(calls, { session, ordered: true });
        if (result.matchedCount + result.deletedCount !== due(calls.length)) throw conflict();
      } catch (error) {
        if (!(error instanceof MongoBulkWriteError) || error.code !== 11000) throw error;
        const at = [error.writeErrors].flat()[0]?.index;
        const slot = at === undefined ? undefined : writes[at]?.slot;
        if (at === undefined || slot === undefined) throw error;
        if (error.matchedCount + error.deletedCount < due(at)) throw conflict(); // a document before it had changed already
        throw new DomainError('duplicate', { detail: 'The value is already used.', errors: [{ source: 'body', path: `/operations/${slot.opIndex}`, code: 'unique_value', message: 'A unique value is already used.', entity: slot.def.entity, entityId: slot.id, operationIndex: slot.opIndex }] });
      }
    }

    // The sequence: one `$inc` per change set, inside the transaction (DM-545).
    const counter = await deps.db.collection<{ _id: string; value: number }>('counters').findOneAndUpdate(
      { _id: 'changeSeq' },
      { $inc: { value: 1 } },
      { upsert: true, returnDocument: 'after', session },
    );
    const seq = (counter as { value: number }).value;
    const changeSetId = deps.ids.next('chs');
    const actor = { userId: ctx.actor.userId, tokenId: ctx.actor.tokenId ?? null, name: ctx.actor.name };
    const reason = request.reason ?? null;

    const auditRecords: AuditRecord[] = changed.map(({ slot, action, diff, versionAfter, cascade }, index) => ({
      _id: deps.ids.next('aud'),
      at: now,
      actor,
      channel: ctx.channel,
      requestId: ctx.requestId,
      tool: ctx.channel === 'mcp' ? (ctx.actor.tool ?? null) : null,
      changeSetId,
      entityType: slot.def.entity,
      entityId: slot.id,
      projectId: entities[index]?.projectId ?? null,
      action,
      diff,
      detail: purge && slot.def.entity === purge.entity && slot.id === purge.id ? purgeDetail : null,
      reason,
      proposalId: null,
      cascade,
      versionAfter,
    }));
    await audit.insertMany(auditRecords, { session });

    await deps.db.collection('changeSets').insertOne(
      {
        _id: changeSetId,
        seq,
        at: now,
        actor,
        channel: ctx.channel,
        requestId: ctx.requestId,
        reason,
        proposalId: null,
        operations: request.rawOperations.map((op) => redactOperation(op, deps.entities)),
        idMap: request.idMap,
        entities,
        undoes: reversal?.undoes ?? null,
        undoneBy: null,
        redoes: redo?.redoes ?? null,
        redoneBy: null,
        summary: purge ? `deleted permanently: ${summaryOf(entities)}` : summaryOf(entities),
      } as never,
      { session },
    );
    // DM-546: the project key of each touched project, as the feed shows it (the project's own document when the set holds it)
    const projectKeys = new Map<string, string>();
    const projectIds = new Set(entities.flatMap((entity) => (entity.projectId ? [entity.projectId] : [])));
    await stored.read('projects', [...projectIds].filter((projectId) => !slots.has(slotKey('projects', projectId))));
    for (const projectId of projectIds) {
      const held = slots.get(slotKey('projects', projectId));
      const key = held ? (held.after ?? held.before)?.key : (await stored.get('projects', projectId))?.key;
      if (typeof key === 'string') projectKeys.set(projectId, key);
    }
    await deps.db.collection('changeFeed').insertOne(
      {
        _id: seq,
        at: now,
        changeSetId,
        actor,
        channel: ctx.channel,
        reason,
        proposalId: null,
        undoes: reversal?.undoes ?? null,
        redoes: redo?.redoes ?? null,
        projectIds: [...projectIds],
        entities: changed.map(({ slot, action, diff, versionAfter }, index) => ({
          entityType: slot.def.entity,
          entityId: slot.id,
          projectId: entities[index]?.projectId ?? null,
          projectKey: projectKeys.get(entities[index]?.projectId ?? '') ?? null,
          action,
          version: versionAfter,
          label: slot.def.label((slot.after ?? slot.before) as StoredDoc).slice(0, 200),
          changedPaths: action === 'update' || action === 'restore' ? diff.map((item) => item.path).slice(0, 50) : [],
          externalRefs: externalRefsOf((slot.after ?? slot.before) as StoredDoc),
        })),
      } as never,
      { session },
    );
    // DM-541, DM-543: the original is stamped in the same transaction; a concurrent reversal loses on the null predicate
    if (reversal?.undoes) {
      const stamped = await deps.db.collection('changeSets').updateOne({ _id: reversal.undoes as never, undoneBy: null }, { $set: { undoneBy: changeSetId } }, { session });
      if (stamped.modifiedCount !== 1) throw new DomainError('undo_blocked', { detail: 'The change set was already undone.', extra: { reason: 'already_undone' } });
    }
    if (redo) {
      const stamped = await deps.db.collection('changeSets').updateOne({ _id: redo.redoes as never, undoneBy: { $ne: null }, redoneBy: null }, { $set: { redoneBy: changeSetId } }, { session });
      if (stamped.modifiedCount !== 1) throw new DomainError('redo_blocked', { detail: 'The change set was already redone.', extra: { reason: 'already_redone' } });
    }
    return { changeSetId, seq, at: now, entities, warnings, results, idMap: request.idMap, sideEffects, records, ...(reversal?.undoes ? { undoes: reversal.undoes } : {}), ...(redo ? { redoes: redo.redoes } : {}) };
  }

  /**
   * API-168: `"ph_"` + the first 16 hex characters of the SHA-256 of the canonical JSON of `{ operations as sent, reason,
   * versions }`; `versions` holds the current version of every document the change set updates, deletes or references,
   * the project of every touched child, and the settings document.
   */
  const hashOf = async (access: AccessContext, session: ClientSession, request: ParsedRequest, cascades: readonly string[] = []): Promise<string> => digestOf(request, await versionsOf(access, session, request), cascades);

  async function versionsOf(_access: AccessContext, session: ClientSession, request: ParsedRequest): Promise<Record<string, number | null>> {
    const versions: Record<string, number | null> = {};
    /** Owner 2026-12-30: one read per collection. */
    const note = async (named: readonly (readonly [string, unknown])[]): Promise<Map<string, StoredDoc>> => {
      const found = new Map<string, StoredDoc>();
      for (const [entity, pairs] of groupBy(named, ([name]) => name)) {
        const ids = [...new Set(pairs.map(([, id]) => id))].filter((id): id is string => typeof id === 'string' && !id.startsWith('@') && !(`${entity}:${id}` in versions));
        if (ids.length === 0) continue;
        for (const id of ids) versions[`${entity}:${id}`] = null;
        for (const doc of (await deps.db.collection(deps.entities.get(entity)?.collection ?? entity).find({ _id: { $in: ids as never[] } }, { session, projection: { version: 1, projectId: 1 } }).toArray()) as unknown as StoredDoc[]) {
          versions[`${entity}:${doc._id}`] = doc.version;
          found.set(`${entity}:${doc._id}`, doc);
        }
      }
      return found;
    };
    const changed = await note(request.rawOperations.flatMap((op) => (op.op === 'create' ? [] : [[op.entity, op.id] as const])));
    await note([...changed.values()].map((doc) => ['projects', doc.projectId] as const));
    await note(request.rawOperations.flatMap((op) => REF_KEYS.flatMap((key) => {
      const value = op.data?.[key];
      return key === 'restrictedTo' ? [] : (Array.isArray(value) ? value : [value]).map((id) => [REF_ENTITY[key] as string, id] as const);
    })));
    versions['settings:settings'] = ((await deps.db.collection('settings').findOne({ _id: 'settings' as never }, { session, projection: { version: 1 } })) as StoredDoc | null)?.version ?? null;
    return versions;
  }

  function digestOf(request: ParsedRequest, versions: Record<string, number | null>, cascades: readonly string[] = []): string {
    // UC-29 (OWN-D63): the documents the change set would change as a cascade (a detach, a start move) are part of the hash, so an apply that would touch
    // more or other documents than the preview showed is refused. A change set with no cascade hashes as before.
    const digest = createHash('sha256').update(canonicalJson({ operations: request.rawOperations, reason: request.reason ?? null, versions, ...(cascades.length > 0 ? { cascades } : {}) })).digest('hex');
    return `ph_${digest.slice(0, 16)}`;
  }

  /** API-044: by operation index, what the audit trail still has of the changes to its document since the version the caller read. One read for all of them. */
  async function diffsSince(_access: AccessContext, session: ClientSession, operations: readonly ParsedOperation[]): Promise<Map<number, DiffItem[]>> {
    const read = operations.flatMap((op, index) => (op.op !== 'create' && op.expectedVersion !== undefined ? [{ op, index, from: op.expectedVersion }] : []));
    const records = await deps.db.collection<AuditRecord>('auditLog').find({ $or: read.map(({ op, from }) => ({ entityType: op.entity, entityId: op.id, versionAfter: { $gt: from } })) }, { session, projection: { entityType: 1, entityId: 1, versionAfter: 1, 'diff.path': 1 } }).toArray();
    const byRecord = groupBy(records, (record) => slotKey(record.entityType, record.entityId));
    return new Map(read.map(({ op, index, from }) => [index, (byRecord.get(slotKey(op.entity, op.id)) ?? []).flatMap((record) => ((record.versionAfter ?? 0) > from ? record.diff : []))]));
  }

  /** The scopes a token needs to apply the request (API-141): `admin` for the safeguarded forms, else `plan:write`. */
  const requiredScopes = (request: ParsedRequest): string[] => {
    // OWN-D148: the archive form (`update { archived }` of a project) is the owner's, as a delete is
    const admin = request.rawOperations.some((op, index) => SAFEGUARDED.has(op.entity) || (op.op === 'delete' && (op.entity === 'projects' || op.entity === 'people')) || request.restoreOps.has(index) || (op.op === 'update' && op.entity === 'projects' && op.data !== undefined && 'archived' in op.data));
    return admin ? ['admin'] : ['plan:write'];
  };

  /** Steps 1 to 3 of DM-804: envelope, reason, content guard, `"@tempId"` references, each operation's data against its schema. */
  function parse(ctx: ChangeContext, input: unknown, restore: boolean, previewMode: boolean, revive?: ReadonlyMap<number, string>): { parsed: ParsedRequest; guardWarnings: OpWarning[] } {
    const envelope = makeChangeSetRequestSchema(deps.entities.names()).safeParse(input);
    if (!envelope.success) throw validationError(zodIssuesToErrors(envelope.error.issues, 'body').slice(0, MAX_ERRORS));
    const rawOperations = envelope.data.operations as ParsedOperation[];
    const parsed: ParsedRequest = {
      rawOperations,
      operations: rawOperations.map((op) => ({ ...op, ...(op.data ? { data: structuredClone(op.data) } : {}) })),
      reason: envelope.data.reason,
      shaped: [],
      createIds: [],
      tempIds: [],
      idMap: {},
      restoreOps: new Set(),
      dryRun: previewMode,
    };

    // API-162, REL-AC-08: a token (channel api or mcp) writing plan data states why, in 5-500 characters. Nothing is
    // written when it does not. Sessions, the migration and in-process callers are exempt; a preview writes nothing.
    if (!previewMode && !ctx.reasonExempt && (ctx.channel === 'api' || ctx.channel === 'mcp')) {
      const length = parsed.reason === undefined ? 0 : [...parsed.reason].length;
      if (length < 5 || length > 500) {
        throw new DomainError('reason_required', { detail: 'A change made with the API token needs a reason of 5 to 500 characters.', errors: [{ source: 'body', path: '/reason', code: 'reason_required', message: 'A reason of 5 to 500 characters is required.' }] });
      }
    }
    // REL-AC-20, SEC-104, API-131: `visibility` and `restrictedTo` are written by a session or the migration, never a token.
    if (ctx.channel === 'api' || ctx.channel === 'mcp') {
      for (const [index, op] of parsed.operations.entries()) {
        if (op.entity === 'projects' && op.op !== 'delete' && op.data && ('visibility' in op.data || 'restrictedTo' in op.data)) {
          throw new DomainError('session_required', { detail: 'Restriction flags are changed from a signed-in session, not with the API token.', errors: [{ source: 'body', path: `/operations/${index}/data/${'visibility' in op.data ? 'visibility' : 'restrictedTo'}`, code: 'session_required', message: 'A session is required.', entity: 'projects', operationIndex: index }] });
        }
      }
    }
    // SEC-211, SEC-421: the reason and every text of the operations pass the content guard before anything is written.
    const guardWarnings = guardText({ '/reason': parsed.reason, ...Object.fromEntries(parsed.operations.map((op, index) => [`/operations/${index}/data`, op.data])) });

    const shapeErrors: ProblemError[] = [];
    const declared = new Map<string, number>();
    // DM-803: each `create` is given its id now, so a later operation may name it as "@tempId" (API-132).
    for (const [index, op] of parsed.operations.entries()) {
      const def = deps.entities.get(op.entity);
      if (!def) {
        shapeErrors.push({ source: 'body', path: `/operations/${index}/entity`, code: 'invalid_value', message: 'Unknown entity.', operationIndex: index });
        continue;
      }
      const unresolved = (path: string): void => void shapeErrors.push({ source: 'body', path: `/operations/${index}${path}`, code: 'reference_unresolved', message: 'The reference names a record that no earlier operation creates.', operationIndex: index });
      const resolve = (value: unknown, path: string): unknown => {
        if (typeof value !== 'string' || !value.startsWith('@')) return value;
        const at = declared.get(value.slice(1));
        if (at === undefined || at >= index) {
          unresolved(path);
          return value;
        }
        return parsed.idMap[value.slice(1)];
      };
      if (op.op !== 'create' && typeof op.id === 'string') op.id = resolve(op.id, '/id') as string;
      if (op.data) {
        for (const key of REF_KEYS) {
          const value = op.data[key];
          if (typeof value === 'string') op.data[key] = resolve(value, `/data/${key}`);
          else if (Array.isArray(value)) op.data[key] = value.map((entry, at) => resolve(entry, `/data/${key}/${at}`));
        }
        const target = op.data.target;
        if (target && typeof target === 'object') {
          for (const key of ['projectId', 'milestoneId']) {
            const value = (target as Record<string, unknown>)[key];
            if (typeof value === 'string') (target as Record<string, unknown>)[key] = resolve(value, `/data/target/${key}`);
          }
        }
      }
      if (op.op === 'create' && def.idPrefix !== null) {
        const id = revive?.get(index) ?? deps.ids.next(def.idPrefix);
        parsed.createIds[index] = id;
        if (op.tempId !== undefined) {
          if (declared.has(op.tempId)) shapeErrors.push({ source: 'body', path: `/operations/${index}/tempId`, code: 'invalid_value', message: 'This tempId is declared twice.', operationIndex: index });
          declared.set(op.tempId, index);
          parsed.idMap[op.tempId] = id;
          parsed.tempIds[index] = op.tempId;
        }
      }
    }
    if (shapeErrors.length > 0) throw validationError(shapeErrors.slice(0, MAX_ERRORS));

    // Step 3: each operation's data against its entity schema (DM-801), all errors collected.
    for (const [index, op] of parsed.operations.entries()) {
      const def = deps.entities.get(op.entity) as EntityDef;
      // API-173: the restore form `update { deletedAt: null }` of a soft-deletable entity; in a request it is previewed, not applied.
      const isRestoreForm = op.op === 'update' && def.softDelete === true && op.data !== undefined && op.data.deletedAt === null;
      if (restore || (previewMode && isRestoreForm)) parsed.restoreOps.add(index);
      // SEC-300 (OWN-D160): the restore form is a shape of its own; what else is sent with it is refused, not passed on
      if (parsed.restoreOps.has(index)) {
        const form = RestoreForm.safeParse(op.data);
        if (!form.success) for (const error of zodIssuesToErrors(form.error.issues, 'body', ['operations', index, 'data'])) shapeErrors.push({ ...error, entity: op.entity, operationIndex: index });
      }
      if (op.op === 'delete' || parsed.restoreOps.has(index)) {
        parsed.shaped.push(parsed.restoreOps.has(index) ? (op.data as Record<string, unknown>) : undefined);
        continue;
      }
      const verdict = (op.op === 'create' ? def.createSchema : def.patchSchema).safeParse(op.data);
      if (!verdict.success) {
        for (const error of zodIssuesToErrors(verdict.error.issues, 'body', ['operations', index, 'data'])) shapeErrors.push({ ...error, entity: op.entity, operationIndex: index });
        parsed.shaped.push(undefined);
      } else {
        parsed.shaped.push(verdict.data as Record<string, unknown>);
      }
    }
    if (shapeErrors.length > 0) throw validationError(shapeErrors.slice(0, MAX_ERRORS));
    return { parsed, guardWarnings };
  }

  /** The business-validation failures a preview reports as `valid: false` (API-140); every other error still fails the request. */
  const REPORTED = new Set(['validation', 'duplicate', 'in_use', 'lifecycle_transition_invalid', 'limits_exceeded']);

  async function transact<T>(ctx: ChangeContext, work: (session: ClientSession) => Promise<T>): Promise<T> {
    if (ctx.session) return work(ctx.session);
    const session = deps.db.client.startSession();
    try {
      let result: T | undefined;
      // `withTransaction` re-runs the callback on a transient error (a counter conflict, DM-005); it holds no state.
      await session.withTransaction(async () => {
        result = await work(session);
      });
      return result as T;
    } finally {
      await session.endSession();
    }
  }

  async function run(ctx: ChangeContext, input: unknown, restore: boolean, options: ApplyOptions, redo?: RedoOptions): Promise<ChangeSetResult> {
    const { parsed, guardWarnings } = parse(ctx, input, restore, false, redo?.revive);
    const withGuard = (result: ChangeSetResult): ChangeSetResult => ({ ...result, warnings: [...guardWarnings, ...result.warnings] });
    const work = async (session: ClientSession): Promise<ChangeSetResult> => {
      if (options.previewHash !== undefined) {
        // the cascades are known only after a dry run of the same request on the current data (it writes nothing); a request that no longer validates
        // is left to the real attempt below, which reports why
        let cascades: readonly string[] = [];
        try {
          cascades = (await attempt(session, ctx, { ...parsed, dryRun: true })).cascades ?? [];
        } catch (error) {
          if (!(error instanceof DomainError)) throw error;
        }
        if ((await hashOf(ctx.access, session, parsed, cascades)) !== options.previewHash) throw new DomainError('preview_changed', { detail: 'The data changed since the preview; nothing was written.' });
      }
      const review = await redo?.precheck(session);
      return attempt(session, ctx, parsed, undefined, redo, review);
    };
    if (ctx.session) return withGuard(await work(ctx.session));
    const session = deps.db.client.startSession();
    try {
      let result: ChangeSetResult | undefined;
      // `withTransaction` re-runs the callback on a transient error (a counter conflict, DM-005); it holds no state.
      await session.withTransaction(async () => {
        result = await work(session);
      });
      return withGuard(result as ChangeSetResult);
    } finally {
      await session.endSession();
    }
  }

  return {
    async apply(ctx, input, options = {}) {
      authorize(ctx.actor, 'changes.apply');
      return run(ctx, input, false, options);
    },
    async preview(ctx, input, options = {}) {
      authorize(ctx.actor, 'changes.preview');
      const { parsed, guardWarnings } = parse(ctx, input, false, true);
      const session = ctx.session ?? deps.db.client.startSession();
      try {
        const build = async (): Promise<ChangePreviewOutcome> => {
          const versions = await versionsOf(ctx.access, session, parsed);
          const baseHash = digestOf(parsed, versions);
          const scopes = requiredScopes(parsed);
          try {
            const result = await attempt(session, ctx, parsed);
            const previewHash = digestOf(parsed, versions, result.cascades);
            const impact = deps.impact && result.pending ? await deps.impact({ session, ctx, today: result.pending.today, docs: result.pending.docs, ...options }) : null;
            return { valid: true, errors: [], warnings: [...guardWarnings, ...result.warnings], results: result.results, records: result.records, idMap: result.idMap, sideEffects: result.sideEffects, requiredScopes: scopes, previewHash, impact };
          } catch (error) {
            if (error instanceof DomainError && REPORTED.has(error.code)) {
              return { valid: false, errors: error.errors ?? [{ source: 'body', path: '', code: error.code, message: error.detail }], warnings: guardWarnings, results: [], records: [], idMap: parsed.idMap, sideEffects: [], requiredScopes: scopes, previewHash: baseHash, impact: null };
            }
            throw error;
          }
        };
        if (ctx.session) return await build();
        let outcome: ChangePreviewOutcome | undefined;
        await (session as ClientSession).withTransaction(async () => {
          outcome = await build();
        });
        return outcome as ChangePreviewOutcome;
      } finally {
        if (!ctx.session) await session.endSession();
      }
    },
    async reverse(ctx, plan) {
      authorize(ctx.actor, 'changes.undo');
      const request: ParsedRequest = { rawOperations: [], operations: [], reason: plan.reason, shaped: [], createIds: [], tempIds: [], idMap: {}, restoreOps: new Set(), dryRun: false };
      return transact(ctx, (session) => attempt(session, ctx, request, plan));
    },
    async purge(ctx, plan) {
      authorize(ctx.actor, 'trash.delete');
      const { entity, id, expectedVersion } = plan;
      const request: ParsedRequest = { rawOperations: [{ op: 'delete', entity, id, expectedVersion }], operations: [], reason: undefined, shaped: [], createIds: [], tempIds: [], idMap: {}, restoreOps: new Set(), dryRun: false };
      return transact(ctx, (session) => attempt(session, ctx, request, undefined, undefined, undefined, plan));
    },
    async redo(ctx, input, options) {
      authorize(ctx.actor, 'changes.redo');
      return run({ ...ctx, reasonExempt: true }, input, options.restore, {}, options);
    },
    async restore(ctx, request) {
      authorize(ctx.actor, 'changes.restore');
      return run(ctx, { operations: [{ op: 'update', entity: request.entity, id: request.id, data: { deletedAt: null, ...(request.rank !== undefined ? { rank: request.rank } : {}) } }], ...(request.reason !== undefined ? { reason: request.reason } : {}) }, true, {});
    },
  };
}

interface ParsedOperation {
  op: 'create' | 'update' | 'delete';
  entity: string;
  id: string;
  tempId?: string;
  expectedVersion?: number;
  /** A `delete` of a milestone: null the references to it instead of refusing (API-131). */
  detach?: boolean;
  data?: Record<string, unknown>;
}
interface ParsedRequest {
  /** The operations exactly as sent (stored, and hashed for `previewHash`). */
  rawOperations: ParsedOperation[];
  /** The operations with every `"@tempId"` replaced by the id its `create` was given (DM-803). */
  operations: ParsedOperation[];
  reason: string | undefined;
  shaped: (Record<string, unknown> | undefined)[];
  /** The id each `create` will get, by operation index. */
  createIds: (string | undefined)[];
  tempIds: (string | undefined)[];
  idMap: Record<string, string>;
  /** API-173: operations that restore a soft-deleted document (no version, audit action `restore`). */
  restoreOps: Set<number>;
  dryRun: boolean;
}

/** DM-851: the stored operation never carries a secret value either. */
function redactOperation(op: ParsedOperation, entities: EntityRegistry): ParsedOperation {
  if (!op.data) return op;
  const def = entities.get(op.entity);
  return { ...op, data: redactDocument(op.data, secretPathsFor(op.entity, def?.secretPaths)) as Record<string, unknown> };
}
