// Stored shapes, create/patch shapes and view shapes of the reference-data collections P2 builds: `people` (§4),
// `goals` and `groups` (§5), `events` (§11), plus the settings view (§2). Construction follows DM-002a: one list of
// fields per entity is the single definition; the stored schema adds the common fields, refinements and `$jsonSchema`
// hints; the create and patch shapes derive from the same fields; the view shape is the wire form (API-041).
import { z } from 'zod';
import { idPattern } from './ids.ts';
import { CalendarWindowKind, EventScope, PersonKind } from './enums.ts';
import { Color, bareLine, Line, Md, Name, Timestamp, Title, isRealPlanDate, n } from './primitives.ts';
import { ActorId, PerId, PrjId, ranged, settingsFields } from './entities.ts';
import { WireTimestamp } from './api.ts';

export const GolId = z.string().regex(idPattern('gol'), 'not a gol id');
export const GrpId = z.string().regex(idPattern('grp'), 'not a grp id');
export const EvtId = z.string().regex(idPattern('evt'), 'not an evt id');

const common = { version: z.int().min(1), createdAt: Timestamp, createdBy: ActorId, updatedAt: Timestamp, updatedBy: ActorId } as const;
const PLAN_DATE_PATTERN = '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$';

/** A plan date whose failure is reported under a Part 4 code (`capacity.from_invalid`, `event.dates_invalid`). */
const codedDate = (code: string) =>
  z.string().refine(isRealPlanDate, { error: 'not a real calendar day between 2000-01-01 and 2099-12-31', params: { code } }).meta({ bsonType: 'string', pattern: PLAN_DATE_PATTERN });

// ---- people (§4, DM-140..142) ---------------------------------------------------------------------------------

export const CapacityRow = z.strictObject({
  from: codedDate('capacity.from_invalid').nullable(),
  // 0 <= percent <= 100 with one decimal (DM-019, Q19; OWN-D48: 0 is "not available", for a person who leaves, joins later or is on leave): the range
  // carries `capacity.percent_range`, the decimals `value.precision_exceeded`.
  percent: ranged(n(1), 'capacity.percent_range', { min: 0, max: 100 }).nullable(),
  note: Line.nullable(),
});
export type CapacityRowValue = z.infer<typeof CapacityRow>;

/** DM-140 / API-178: unique `from`, at most one null `from`; each violation points at its row. */
function capacityRules(rows: readonly { from: string | null }[], context: z.RefinementCtx): void {
  const seen = new Set<string | null>();
  rows.forEach((row, index) => {
    if (seen.has(row.from)) context.addIssue({ code: 'custom', message: 'two availability rows start on the same day', path: [index, 'from'], params: { code: 'capacity.from_duplicate' } });
    seen.add(row.from);
  });
}

const capacityArray = z.array(CapacityRow).max(200);
/** The history in DM-140 order: the null row first, then by `from`. The shaping stage sorts; the stored form must already be sorted. */
const sortedRows = (rows: readonly { from: string | null }[]): boolean => rows.every((row, index) => index === 0 || (rows[index - 1] as { from: string | null }).from === null || (row.from !== null && (rows[index - 1] as { from: string }).from <= row.from));

export const personFields = {
  name: Name,
  fullName: Name.nullable(),
  kind: PersonKind,
  active: z.boolean(),
  title: Name.nullable(),
  team: Name.nullable(),
  /** OWN-D59 (2026-12-21): the company the person works for, free text; set through the API or the connector, shown on the Team page. */
  company: Name.nullable(),
  email: bareLine().max(254).regex(/^[^\s@]+@[^\s@]+$/, 'not an e-mail address').nullable(),
  aliases: z.array(Name).max(20),
  color: Color.nullable(),
  wikiPage: bareLine().max(300).nullable(),
  capacity: capacityArray.superRefine(capacityRules),
} as const;

/** The stored form is already sorted (the shaping stage sorts, the service never stores an unsorted history). */
export const PersonSchema = z.strictObject({
  _id: PerId,
  ...common,
  ...personFields,
  capacity: personFields.capacity.refine(sortedRows, { error: 'availability rows must be sorted: the null row first, then by from', params: { code: 'capacity.from_duplicate' } }),
  deletedAt: Timestamp.nullable(),
});

/** OWN-D122 (migration 0028): the kind `external` is `consultant`. History written before it keeps the old word; undo and redo map it. */
export const personKindFromLegacy = (kind: unknown): unknown => (kind === 'external' ? 'consultant' : kind);

/**
 * OWN-D34 (2026-12-17) removed `notes` from people. Undo and redo of older history drop the member (`LEGACY_PERSON_KEYS`).
 */
export const LEGACY_PERSON_KEYS = ['notes'] as const;
export const LegacyPersonMembers = { notes: Md.nullable().optional() } as const;

export const PERSON_DEFAULTS = { fullName: null, active: true, title: null, team: null, company: null, email: null, aliases: [] as string[], color: null, wikiPage: null, capacity: [] as CapacityRowValue[] } as const;

// ---- goals and groups (§5, DM-160, DM-161) ---------------------------------------------------------------------

export const goalFields = { name: Name, outcome: Md, color: Color, sortOrder: z.int().min(0), archived: z.boolean() } as const;
export const GoalSchema = z.strictObject({ _id: GolId, ...common, ...goalFields });
export const GOAL_DEFAULTS = { outcome: '', archived: false } as const;

export const groupFields = { name: Name, description: Line.nullable(), archived: z.boolean() } as const;
export const GroupSchema = z.strictObject({ _id: GrpId, ...common, ...groupFields });
export const GROUP_DEFAULTS = { description: null, archived: false } as const;

// ---- events (§11, DM-410) --------------------------------------------------------------------------------------

export const eventFields = {
  name: Title,
  kind: CalendarWindowKind,
  start: codedDate('event.dates_invalid'),
  finish: codedDate('event.dates_invalid'),
  scope: EventScope,
  projectIds: z.array(PrjId).max(100),
  description: Md.nullable(),
  blocksMilestones: z.boolean(),
} as const;

/** DM-410 as a refinement of the stored document. The existence of the projects is checked by the service. */
function eventRules(event: { start: string; finish: string; scope: string; projectIds: readonly string[] }, context: z.RefinementCtx): void {
  if (isRealPlanDate(event.start) && isRealPlanDate(event.finish) && event.start > event.finish) {
    context.addIssue({ code: 'custom', message: 'start is after finish', path: ['start'], params: { code: 'event.dates_invalid' } });
  }
  if (event.scope === 'projects' && event.projectIds.length === 0) {
    context.addIssue({ code: 'custom', message: 'a window for selected projects needs at least one project', path: ['projectIds'], params: { code: 'event.scope_projects_required' } });
  }
  if (event.scope === 'all' && event.projectIds.length > 0) {
    context.addIssue({ code: 'custom', message: 'a window for all projects names no projects', path: ['projectIds'], params: { code: 'value.not_allowed' } });
  }
}
export const EventSchema = z.strictObject({ _id: EvtId, ...common, ...eventFields }).superRefine(eventRules);
export const EVENT_DEFAULTS = { description: null } as const;

/** DM-410 defaults by kind: a freeze blocks milestones, nothing else does (Part 3 section 11). */
export const blocksByDefault = (kind: string): boolean => kind === 'freeze';

// ---- views (API-041): the wire form -----------------------------------------------------------------------------

const wire = { version: z.int().min(1), createdAt: WireTimestamp, createdBy: ActorId, updatedAt: WireTimestamp, updatedBy: ActorId } as const;
const wireOf = <T extends z.ZodRawShape>(fields: T) => fields;

export const SettingsView = z.strictObject({ id: z.literal('settings'), ...wire, ...settingsFields, schemaVersion: z.int().min(1) });
export const PersonView = z.strictObject({
  id: PerId,
  ...wire,
  ...wireOf({ ...personFields, email: personFields.email.optional() }),
  deletedAt: WireTimestamp.nullable(),
});
export const GoalView = z.strictObject({ id: GolId, ...wire, ...goalFields });
export const GroupView = z.strictObject({ id: GrpId, ...wire, ...groupFields });
export const EventView = z.strictObject({ id: EvtId, ...wire, ...eventFields });

