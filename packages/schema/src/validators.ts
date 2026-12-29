// DM-003: MongoDB `$jsonSchema` generated from a Zod schema. The `$jsonSchema` is a backstop; Zod runs first on every
// write. Zod's draft-07 output is rewritten into the subset MongoDB accepts (`bsonType`, no `$schema`, `format`,
// `const`, `default`), so the validator keeps what Mongo can enforce and drops what it cannot.
import { z } from 'zod';
import type { CollectionName } from './collections.ts';
import { AuditSchema, ChangeFeedSchema, ChangeSetSchema, CounterSchema, IdempotencyKeySchema, MigrationSchema, SessionSchema, SettingsSchema, UserSchema } from './entities.ts';
import { EventSchema, GoalSchema, GroupSchema, PersonSchema } from './reference.ts';
import { AttachmentSchema, ProjectSchema } from './projects.ts';
import { MilestoneSchema, TaskSchema } from './children.ts';
import { AssignmentSchema, DependencySchema } from './links.ts';
import { WaitSchema } from './waits.ts';

type Json = Record<string, unknown>;

const TYPE_TO_BSON: Record<string, string> = {
  string: 'string', number: 'number', integer: 'number', boolean: 'bool', object: 'object', array: 'array', null: 'null',
};

// `secret` is the marker of DM-114 (`.meta({ secret: true })`); it documents a path, MongoDB has no such keyword.
const DROPPED_KEYS = new Set(['$schema', '$id', 'format', 'default', 'examples', 'title', 'description', 'id', 'secret']);
const UNSUPPORTED_KEYS = ['$ref', 'propertyNames', 'if', 'then', 'else', 'patternProperties', 'dependencies'];

function convert(node: unknown, path: string): unknown {
  if (Array.isArray(node)) return node.map((item, index) => convert(item, `${path}[${index}]`));
  if (node === null || typeof node !== 'object') return node;
  const source = node as Json;
  for (const key of UNSUPPORTED_KEYS) {
    if (key in source) throw new Error(`$jsonSchema conversion: "${key}" at ${path} has no MongoDB equivalent`);
  }
  const out: Json = {};
  const integer = source.type === 'integer';
  for (const [key, value] of Object.entries(source)) {
    if (DROPPED_KEYS.has(key)) continue;
    if (key === 'type') {
      if (source.bsonType !== undefined) continue; // an explicit bsonType (from .meta) wins
      out.bsonType = Array.isArray(value)
        ? value.map((entry) => TYPE_TO_BSON[String(entry)] ?? String(entry))
        : (TYPE_TO_BSON[String(value)] ?? String(value));
    } else if (key === 'const') {
      out.enum = [value];
    } else if (key === 'properties' && value !== null && typeof value === 'object') {
      out.properties = Object.fromEntries(
        Object.entries(value as Json).map(([name, child]) => [name, convert(child, `${path}.${name}`)]),
      );
    } else if ((key === 'exclusiveMinimum' || key === 'exclusiveMaximum') && typeof value === 'number') {
      // Draft 7 writes a numeric bound; MongoDB's dialect is the boolean flag beside `minimum` / `maximum` (draft 4).
      const bound = key === 'exclusiveMinimum' ? 'minimum' : 'maximum';
      out[bound] = value;
      out[key] = true;
    } else if (key === 'minimum' || key === 'maximum') {
      // Zod's safe-integer bounds are not constraints worth sending; real bounds are far narrower and kept.
      if (!(integer && Math.abs(Number(value)) === Number.MAX_SAFE_INTEGER)) out[key] = value;
    } else {
      out[key] = convert(value, `${path}.${key}`);
    }
  }
  if (integer) out.multipleOf = 1;
  return out;
}

/** Converts a Zod schema (stored shape, output side of codecs) into a MongoDB `$jsonSchema` document. */
export function toMongoJsonSchema(schema: z.ZodType): Json {
  const draft = z.toJSONSchema(schema, { target: 'draft-7', io: 'output', unrepresentable: 'any' });
  return convert(draft, '$') as Json;
}

export function buildValidator(schema: z.ZodType): { $jsonSchema: Json } {
  return { $jsonSchema: toMongoJsonSchema(schema) };
}

/**
 * OWN-D121: the baselines are removed, but the applied migrations 0023 to 0026 (whose files never change) re-apply `VALIDATORS.baselines` and stop when it is missing. They get
 * this open shape: on an empty database 0023 makes the collection with it and 0027 drops it again; an older restored database keeps its baselines until 0027 drops them. It is
 * not enumerable, so nothing that goes over the set (a fresh database, `applyValidators`, `pp verify`) sees it.
 */
const DroppedBaselines = z.looseObject({ _id: z.string() });
export type Validators = Partial<Record<CollectionName, z.ZodType>> & { readonly baselines?: z.ZodType };

/**
 * DM-003: the validator of every collection, built from its stored schema. OWN-D58 (2026-12-21) squashed the 21 database migrations into `0021-baseline`,
 * which applies this set to a fresh database; `pp verify` compares a database with it, and a later migration that changes a stored schema re-applies the
 * collections it changes (with `collMod`) and adds its own frozen copy of what it applies (the lesson of migration 0016). The old per-slice and frozen sets
 * (`ALL_VALIDATORS`, `FINAL_VALIDATORS`, `VALIDATORS_THROUGH_*`, `VALIDATORS_AT_*`, `P*_VALIDATORS`) went with the migrations that named them.
 */
export const VALIDATORS: Validators = Object.defineProperty<Validators>({
  settings: SettingsSchema,
  users: UserSchema,
  sessions: SessionSchema,
  auditLog: AuditSchema,
  changeSets: ChangeSetSchema,
  changeFeed: ChangeFeedSchema,
  counters: CounterSchema,
  idempotencyKeys: IdempotencyKeySchema,
  migrations: MigrationSchema,
  people: PersonSchema,
  goals: GoalSchema,
  groups: GroupSchema,
  events: EventSchema,
  projects: ProjectSchema,
  attachments: AttachmentSchema,
  milestones: MilestoneSchema,
  tasks: TaskSchema,
  assignments: AssignmentSchema,
  dependencies: DependencySchema,
  waits: WaitSchema,
}, 'baselines', { value: DroppedBaselines, enumerable: false });
