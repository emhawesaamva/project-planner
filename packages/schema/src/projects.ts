// Stored shapes, create/patch shapes and view shapes of the project collections P3 builds: `projects` (Part 3 section 6)
// and `attachments` (section 17), plus `INTERNAL_FIELDS` (DM-017) and the shared external-reference shape (section 24).
// One list of fields per entity is the single definition (DM-002a); the create and patch shapes derive from it.
import { z } from 'zod';
import { idPattern } from './ids.ts';
import { AttachmentKind, ClosureKind, Health, Lifecycle, ProjectType, Visibility } from './enums.ts';
import { Line, Md, Timestamp, Title, Url, bareLine, n, PlanDate, text } from './primitives.ts';
import { ActorId, PrjId, UsrId } from './entities.ts';
import { WireTimestamp } from './api.ts';
import { GolId, GrpId } from './reference.ts';

export const AttId = z.string().regex(idPattern('att'), 'not an att id');

const common = { version: z.int().min(1), createdAt: Timestamp, createdBy: ActorId, updatedAt: Timestamp, updatedBy: ActorId } as const;
const wire = { version: z.int().min(1), createdAt: WireTimestamp, createdBy: ActorId, updatedAt: WireTimestamp, updatedBy: ActorId } as const;

/** DM-017: the paths removed from output under presentation redaction (the viewer role, `audience=presentation`). */
export const INTERNAL_FIELDS: Readonly<Record<string, readonly string[]>> = {
  projects: ['/healthNote', '/closure/outcome'], // OWN-D34: the project's own `notes` is removed
  tasks: [], // OWN-D109: `basis` is removed; nothing else in a task is internal
  assignments: [], // OWN-D34: `notes` is removed; nothing else in an assignment is internal
  waits: [], // OWN-D25: nothing in a wait is internal
  dependencies: [], // OWN-D14: asWritten and notes are removed; nothing else in a dependency is internal
  milestones: [], // OWN-D14: action and notes are removed; nothing else in a milestone is internal
  people: [], // OWN-D34: `notes` is removed; nothing else in a person is internal
  attachments: ['/note'],
};

// ---- the key (DM-008) -----------------------------------------------------------------------------------------

export const RESERVED_KEYS = ['new', 'ranks', 'compact-ranks', 'import', 'export', 'search', 'all'] as const;
const KEY_SHAPE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const KEY_CODE = { params: { code: 'project.key_invalid' } } as const;

/** Kebab-case, 3 to 64 characters, not a reserved word; a violation reports `project.key_invalid` (Part 4 section 15.1). */
export const ProjectKey = z
  .string()
  .refine((value) => KEY_SHAPE.test(value) && value.length >= 3 && value.length <= 64 && !(RESERVED_KEYS as readonly string[]).includes(value), {
    error: 'a project key is kebab-case, 3 to 64 characters, and not a reserved word',
    ...KEY_CODE,
  })
  .meta({ bsonType: 'string', pattern: KEY_SHAPE.source, minLength: 3, maxLength: 64 });

// ---- external references (section 24, DM-790..792) ------------------------------------------------------------

const ExtSystem = z
  .string()
  .check(z.overwrite((value: string) => value.trim().toLowerCase()))
  .pipe(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/, 'not a system name'))
  .meta({ bsonType: 'string', maxLength: 40 });
const ExtKey = text(120).refine((value) => value.length > 0, { error: 'key must not be empty' });

export const ExternalRef = z.strictObject({ system: ExtSystem, key: ExtKey, url: Url.nullable(), note: text(200).nullable() });
const refId = (ref: { system: string; key: string }): string => `${ref.system}:${ref.key.toLowerCase()}`;

/** DM-791: no two entries with equal `(system, lower(key))`. */
export const ExternalRefs = z
  .array(ExternalRef)
  .max(20)
  .refine((refs) => new Set(refs.map(refId)).size === refs.length, { error: 'two references share a system and key', params: { code: 'duplicate_external_ref' } });

/**
 * OWN-D44 (2026-12-20): a project holds one Jira epic key instead of a list of references. The key is trimmed and upper-cased ("key-12062" is stored
 * "KEY-12062"): a Jira project key (a letter, then letters, digits or `_`), a dash and the issue number.
 */
const EPIC_SHAPE = /^[A-Z][A-Z0-9_]{0,19}-[1-9][0-9]{0,9}$/;
export const Epic = z
  .string()
  .check(z.overwrite((value: string) => value.trim().toUpperCase()))
  .pipe(z.string().regex(EPIC_SHAPE, 'an epic is a Jira key such as KEY-12062'))
  .meta({ bsonType: 'string', pattern: EPIC_SHAPE.source, maxLength: 32 });
/** OWN-D44: the derived lookup keys of a project, from its epic: `["jira:<lower(key)>"]` or none. Kept so that `lookup.externalRef` finds projects by epic. */
export const epicRefKeysOf = (epic: string | null | undefined): string[] => (epic ? [`jira:${epic.toLowerCase()}`] : []);

/** DM-792: `"<system>:<lower(key)>"`, unique and sorted; always recomputed from the references. */
export const externalRefKeysOf = (refs: readonly { system: string; key: string }[]): string[] => [...new Set(refs.map(refId))].sort();

// ---- projects (section 6) -------------------------------------------------------------------------------------

export const Tag = z
  .string()
  .check(z.overwrite((value: string) => value.trim().toLowerCase()))
  .pipe(z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'not a tag').max(40))
  .meta({ bsonType: 'string', maxLength: 40 });
const unique = <T>(values: T[]): boolean => new Set(values).size === values.length;

/** OWN-D11 (2026-12-15): the Plan brief is ONE free-text Markdown field; it holds what was `brief.whatItIs`. */
export const Brief = Md.nullable();
export const EMPTY_BRIEF = null;

/**
 * OWN-D8 and OWN-D11 changed the brief from an object (`whatItIs`, `why`, `outcome`, `notes` and, before OWN-D8, `datesNote`,
 * `effortNote`, `deadlineNote`) to one string. The object survives only in history (audit diffs, stored change-set operations).
 * `briefFromLegacy` maps such a value to the one string where old history is replayed, so the old shape is never written back.
 */
export const LEGACY_BRIEF_KEYS = ['whatItIs', 'why', 'outcome', 'notes', 'datesNote', 'effortNote', 'deadlineNote'] as const;

/** The one brief string of a brief of either shape: a string or null is returned as it is, an object gives its `whatItIs` (null when absent). */
export function briefFromLegacy(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) return null;
  const text = (value as Record<string, unknown>).whatItIs;
  return typeof text === 'string' ? text : null;
}

export const Closure = z.strictObject({ date: PlanDate, outcome: Md, kind: ClosureKind, previousRank: z.int().min(1).nullable() });

const SizeDays = n(3).gt(0).max(10_000);
const RemainingDays = n(3).min(0).max(10_000);

export const projectFields = {
  key: ProjectKey,
  previousKeys: z.array(z.strictObject({ key: ProjectKey, until: PlanDate })).max(20),
  title: Title,
  planTitle: Title.nullable(),
  summary: Line.nullable(),
  tags: z.array(Tag).max(30),
  lifecycle: Lifecycle,
  health: Health,
  healthNote: Line.nullable(),
  rank: z.int().min(1).nullable(),
  goalIds: z.array(GolId).max(10).refine(unique, { error: 'goalIds must be unique' }),
  groupId: GrpId.nullable(),
  type: ProjectType, // OWN-D47: was `kind`
  startDate: PlanDate.nullable(),
  finishDate: PlanDate.nullable(),
  sizeDays: SizeDays.nullable(),
  remainingDays: RemainingDays.nullable(),
  remainingAsOf: PlanDate.nullable(),
  brief: Brief,
  epic: Epic.nullable(),
  externalRefKeys: z.array(z.string().max(200)).max(20),
  visibility: Visibility,
  restrictedTo: z.array(UsrId).max(100),
  nextMilestoneNumber: z.int().min(1),
  closure: Closure.nullable(),
  deletedPreviousRank: z.int().min(1).nullable(),
  legacy: z.strictObject({ page: z.string().max(300) }).nullable(),
  /**
   * OWN-D148 (2026-12-28): an archived project is out of the plan and out of every screen but Settings, Projects. Independent of `lifecycle` and of
   * `deletedAt`. Set and cleared only by `projects.archive` / `projects.unarchive` (an update whose data is `{ archived }` alone), by the owner.
   */
  archived: z.boolean(),
} as const;

export const ProjectSchema = z.strictObject({
  _id: PrjId,
  ...common,
  ...projectFields,
  deletedAt: Timestamp.nullable(),
});

export const PROJECT_DEFAULTS = {
  previousKeys: [], planTitle: null, summary: null, tags: [] as string[], lifecycle: 'proposed', health: 'on-track', healthNote: null,
  rank: null, goalIds: [] as string[], groupId: null, type: 'work', startDate: null, finishDate: null, sizeDays: null, remainingDays: null, remainingAsOf: null,
  brief: EMPTY_BRIEF, epic: null, externalRefKeys: [] as string[], visibility: 'normal', restrictedTo: [] as string[],
  nextMilestoneNumber: 1, closure: null, deletedPreviousRank: null, legacy: null, archived: false, deletedAt: null,
} as const;

/** An empty optional text is stored as null (section 1.5). Applied by the shaping stage of create and patch. */
const nullIfEmpty = (value: unknown): unknown => (typeof value === 'string' && value.trim() === '' ? null : value);
const nullable = <T extends z.ZodType>(schema: T) => z.preprocess(nullIfEmpty, schema);

/** The members a client may send on create or update (API-029): everything stored minus the server-set keys. */
const writable = {
  key: projectFields.key,
  title: projectFields.title,
  planTitle: nullable(projectFields.planTitle),
  summary: nullable(projectFields.summary),
  tags: projectFields.tags,
  lifecycle: projectFields.lifecycle,
  health: projectFields.health,
  healthNote: nullable(projectFields.healthNote),
  rank: z.int().min(1).nullable(),
  goalIds: projectFields.goalIds,
  groupId: projectFields.groupId,
  type: projectFields.type,
  startDate: projectFields.startDate,
  finishDate: projectFields.finishDate,
  sizeDays: projectFields.sizeDays,
  remainingDays: projectFields.remainingDays,
  brief: nullable(projectFields.brief),
  epic: nullable(projectFields.epic),
  visibility: projectFields.visibility,
  restrictedTo: projectFields.restrictedTo,
} as const;

/** `closure` of a create or update: `date` and `outcome` only; `kind` and `previousRank` are system-set (API-179). */
export const ClosureInput = z.strictObject({ date: PlanDate, outcome: Md.nullable() }).partial();

export const projectCreateShape = z.strictObject({ ...writable, closure: ClosureInput.optional() }).partial().required({ key: true, title: true });
/** P5 (OWN-D76): `carry` is a choice of the write, never stored: false saves a changed `startDate` alone (the milestones, waits and an event's finish stay). */
/** OWN-D148: `archived` is accepted by an update only, and only alone (`project.archive_alone`): it is the archive or unarchive of the project, the owner's. */
export const projectPatchShape = z.strictObject({ ...writable, closure: ClosureInput.nullable().optional(), carry: z.boolean(), archived: projectFields.archived }).partial();

// ---- attachments (section 17, DM-520) -------------------------------------------------------------------------

const WIKI_PATH = /^[A-Za-z0-9._/ -]{1,300}\.md$/;
const attachmentUrlRules = (value: { kind: string; url: string }, context: z.RefinementCtx): void => {
  if (value.kind === 'wiki') {
    if (!WIKI_PATH.test(value.url)) context.addIssue({ code: 'custom', message: 'a wiki attachment holds a path ending in .md', path: ['url'], params: { code: 'value.invalid_url' } });
    return;
  }
  const verdict = Url.safeParse(value.url);
  if (!verdict.success) context.addIssue({ code: 'custom', message: 'only http and https links are allowed', path: ['url'], params: { code: 'value.invalid_url' } });
};

export const attachmentFields = {
  projectId: PrjId,
  title: Title,
  url: bareLine().max(2048),
  kind: AttachmentKind,
  note: Line.nullable(),
} as const;

export const AttachmentSchema = z.strictObject({ _id: AttId, ...common, ...attachmentFields }).superRefine(attachmentUrlRules);
export const ATTACHMENT_DEFAULTS = { note: null } as const;

// ---- views (API-041) ------------------------------------------------------------------------------------------

const { externalRefKeys: _keys, deletedPreviousRank: _dpr, restrictedTo: _rt, ...viewFields } = projectFields;
void _keys; void _dpr; void _rt;
export const ProjectView = z.strictObject({
  id: PrjId,
  ...wire,
  ...viewFields,
  restrictedTo: projectFields.restrictedTo.optional(),
  deletedAt: WireTimestamp.nullable(),
});
export const AttachmentView = z.strictObject({ id: AttId, ...wire, ...attachmentFields });

/** The first Jira key of an old reference list, upper-cased, or null (OWN-D44): what undo and redo of older history read as the epic, and what migration 0019 stored. */
export function epicFromRefs(refs: unknown): string | null {
  if (!Array.isArray(refs)) return null;
  const jira = refs.find((ref): ref is { system: string; key: string } => typeof ref === 'object' && ref !== null && (ref as { system?: unknown }).system === 'jira' && typeof (ref as { key?: unknown }).key === 'string');
  const key = jira ? jira.key.trim().toUpperCase() : null;
  return key !== null && EPIC_SHAPE.test(key) ? key : null;
}

/**
 * OWN-D34 (2026-12-17) removed the project's own `notes`, OWN-D129 (2026-12-26) its `aliases`; undo and redo of older history drop the paths.
 */
export const LEGACY_PROJECT_KEYS = ['notes', 'aliases'] as const;

