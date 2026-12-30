// DM-800, DM-801: how the change-set core learns about an operation entity. The production registry is empty in P1a (the
// plan entities arrive with P2 onward); the core's tests register a test-only entity in test code and never in
// production code (canon gap 19).
import type { ClientSession, Db } from 'mongodb';
import type { z } from 'zod';
import type { IdPrefix } from '@pp/schema';
import type { OpWarning } from '../../registry/types.ts';
import type { AccessContext } from '../context.ts';

export type ObjectSchema = z.ZodObject<z.ZodRawShape>;
export type StoredDoc = Record<string, unknown> & { _id: string; version: number };

/** A rule failure an entity's `check` found; `kind` picks the problem (`validation` 422, `duplicate` and `in_use` 409). */
export interface RuleError {
  /** `lifecycle` is 409 `lifecycle_transition_invalid` (API-091); its `params` (`from`, `to`, `allowedFrom`) become members of the problem. */
  kind: 'validation' | 'duplicate' | 'in_use' | 'lifecycle';
  code: string;
  message: string;
  /** JSON Pointer inside the document (`/name`); empty for the whole operation. */
  path?: string;
  params?: Record<string, unknown>;
  /** `in_use` (API-061): the referrers, at most 20, and their total. */
  references?: { entityType: string; id: string; title: string }[];
  referenceCount?: number;
}

export interface CheckArgs {
  db: Db;
  session: ClientSession;
  action: 'create' | 'update' | 'delete' | 'restore';
  before: StoredDoc | null;
  after: StoredDoc | null;
  /** The final state of every document of this entity in the change set (id to document; null when deleted), so a rule sees the others' pending values. */
  pending: ReadonlyMap<string, StoredDoc | null>;
  /** The same for another entity of the change set: a child created with its project sees the project it is created with. */
  pendingOf(entity: string): ReadonlyMap<string, StoredDoc | null>;
  /** The plan date "today" in the settings time zone, and the channel of the caller. */
  today: string;
  channel: string;
  /** The caller: a message names a restricted project only to a caller who can see it. */
  access: AccessContext;
  /** True when an undo is judged: it puts values back and derives nothing (as `WorkingSet.reversal`). */
  reversal: boolean;
  /** Step state the entity's own preparation recorded on the slot (a rank intent, the retired key). */
  state: Record<string, unknown>;
  /**
   * Owner 2026-12-30: one run of `read` per name, shared by the checks of all records of this entity in the change set, so a rule reads what it needs for all of them
   * at once. For what is stored (and what the set leaves of it), never for a verdict on one record.
   */
  once<T>(name: string, read: () => Promise<T>): Promise<T>;
}

/** A document of the change set while it is being applied (API-143 reads the same shape). */
export interface WorkingSlot {
  id: string;
  before: StoredDoc | null;
  after: StoredDoc | null;
  createdHere: boolean;
  restored: boolean;
  opIndex: number;
  /** Written by `prepareCreate`/`prepareUpdate`, read by `afterOperations` and `check`; never stored. */
  state: Record<string, unknown>;
}

/** What `afterOperations` and `beforeWrite` may do to the change set: read the slots of an entity and pull in a cascade document. */
export interface WorkingSet {
  /** The caller, for every read a hook makes (SEC-101). */
  access: AccessContext;
  db: Db;
  session: ClientSession;
  channel: string;
  now: Date;
  today: string;
  /** True while an undo is applied: its documents are rebuilt from the audit records, so a hook must not derive new changes (OWN-D62). */
  reversal: boolean;
  slotsOf(entity: string): WorkingSlot[];
  /** Reads stored documents that `load` will ask for, in one call; the set does not change. */
  prefetch(entity: string, ids: Iterable<string>): Promise<void>;
  /** Brings a stored document into the set as a cascade (its audit record is `cascade: true`); null when it does not exist. */
  load(entity: string, id: string): Promise<WorkingSlot | null>;
}

export interface PrepareContext {
  now: Date;
  today: string;
  channel: string;
  state: Record<string, unknown>;
}

export interface EntityDef {
  /** The plural collection name, which is also the `entity` of an operation and the `entityType` of its audit records (R9). */
  entity: string;
  collection: string;
  /** Null for the `settings` singleton, which no operation creates (DM-102). */
  idPrefix: IdPrefix | null;
  /** Validates `create.data`: the stored schema minus the server-managed fields (DM-801). Strict. */
  createSchema: ObjectSchema;
  /** Validates `update.data`: a partial of the create shape (DM-801). Strict. */
  patchSchema: ObjectSchema;
  /** Validates the whole document after an operation, as JSON (Dates as ISO strings). */
  stored: z.ZodType;
  /** The owning project, for visibility and the feed; null for entities outside a project. */
  projectIdOf(doc: StoredDoc): string | null;
  /** Title or name shown in the feed (at most 200 characters). */
  label(doc: StoredDoc): string;
  /** `delete` sets `deletedAt` instead of removing the document (projects and people, DM-800). */
  softDelete?: boolean;
  /** Server-side defaults of a create (a freeze blocks milestones, a goal goes last), after the create shape parsed and before the stored schema. */
  prepareCreate?: (args: { db: Db; session: ClientSession; data: Record<string, unknown> } & PrepareContext) => Promise<Record<string, unknown>>;
  /**
   * Turns an `update` operation's data into the next document (one-level merges, server-set members, lifecycle and rank
   * intents). Returns the errors it found; the core then validates `next` against the stored schema.
   */
  prepareUpdate?: (args: { before: StoredDoc; current: StoredDoc; data: Record<string, unknown>; restore: boolean } & PrepareContext) => { next: StoredDoc; errors: RuleError[] };
  /** The document after a soft delete (a project keeps its rank, OWN-D24). */
  softDeleteDoc?: (current: StoredDoc, now: Date) => StoredDoc;
  /** Runs once per change set that touches this entity, after every operation and before the checks (milestone numbers, task order). */
  afterOperations?: (ws: WorkingSet) => Promise<{ errors: (RuleError & { slotId: string })[] }>;
  /**
   * OWN-D85: a member that is unique among documents through a partial index of its positive values (a milestone's `number` in its project). When a change set moves it on
   * several documents, no order of single writes avoids a moment with a repeat, so the core first sets it to null on all of them, in the same transaction.
   */
  parkBeforeWrite?: string;
  /** Paths of the internal fields (DM-017): their values never reach a viewer in a preview. */
  internalPaths?: readonly string[];
  /**
   * Rules over the post-change document (BR-VALIDATE subset, DM-020, DM-161): uniqueness, references, in-use refusals.
   * Runs once per changed document after all operations are applied; errors are collected with the others.
   */
  check?: (args: CheckArgs) => Promise<{ errors: RuleError[]; warnings?: OpWarning[] }>;
  /** Paths removed from `current` bodies and views when the caller is a token (DM-030: `people.email` never reaches a token). */
  tokenHiddenPaths?: readonly string[];
  /** JSON-pointer paths whose values never appear in a diff, the feed or a stored operation (DM-851). */
  secretPaths?: readonly string[];
  /** Paths of derived fields that are never in a diff (DM-850 (f)). */
  derivedPaths?: readonly string[];
  /**
   * API-045: a write to a child that changes its parent. Returns the parent and the patch to apply; the parent's version
   * rises by one and its audit record is a cascade (DM-501). `field` names the child's reference member for errors.
   */
  touchParent?: (doc: StoredDoc, action: 'create' | 'update' | 'delete' | 'restore') => ParentTouch | null;
}

export interface ParentTouch {
  entity: string;
  id: string;
  field: string;
  patch: (parent: StoredDoc) => Record<string, unknown>;
}

export interface EntityRegistry {
  names(): [string, ...string[]];
  get(entity: string): EntityDef | undefined;
}

export function createEntityRegistry(defs: readonly EntityDef[]): EntityRegistry {
  const byName = new Map(defs.map((def) => [def.entity, def]));
  return {
    names: () => {
      const names = [...byName.keys()];
      // An empty registry still needs a non-empty enum for the envelope schema; the sentinel names no real entity.
      return (names.length > 0 ? names : ['__none__']) as [string, ...string[]];
    },
    get: (entity) => byName.get(entity),
  };
}


