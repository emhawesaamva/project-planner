// Stored shapes, create/patch shapes and view shapes of `milestones` (Part 3 section 7) and `tasks` (section 8), the
// plan children slice P4a builds. One list of fields per entity is the single definition (DM-002a); the create and patch
// shapes derive from it. The rules that read other documents (the project's kind, the milestone a task leads to, the
// numbering) are service rules in `apps/api` and the pure rules in the engine; the shapes carry only what one document
// can say about itself.
import { z } from 'zod';
import { idPattern } from './ids.ts';
import { DeadlineType, MilestoneKind, MilestoneStatus, TaskStatus } from './enums.ts';
import { Line, Md, Name, PlanDate, Timestamp, decimalPlaces, isRealPlanDate } from './primitives.ts';
import { ActorId, PrjId } from './entities.ts';
import { WireTimestamp } from './api.ts';
import { ExternalRefs } from './projects.ts';

export const MilId = z.string().regex(idPattern('mil'), 'not a mil id');
export const TskId = z.string().regex(idPattern('tsk'), 'not a tsk id');

const common = { version: z.int().min(1), createdAt: Timestamp, createdBy: ActorId, updatedAt: Timestamp, updatedBy: ActorId } as const;
const wire = { version: z.int().min(1), createdAt: WireTimestamp, createdBy: ActorId, updatedAt: WireTimestamp, updatedBy: ActorId } as const;

/** An empty optional text is stored as null (section 1.5). */
const nullIfEmpty = (value: unknown): unknown => (typeof value === 'string' && value.trim() === '' ? null : value);
const nullable = <T extends z.ZodType>(schema: T) => z.preprocess(nullIfEmpty, schema);

const PLAN_DATE_SHAPE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** A plan date whose impossible-day failure is reported as the Part 4 code `milestone.date_invalid` (BR-VALIDATE-3). */
const MilestoneDate = z
  .string()
  .regex(PLAN_DATE_SHAPE, 'plan date must be YYYY-MM-DD')
  .refine(isRealPlanDate, { error: 'not a real calendar day between 2000-01-01 and 2099-12-31', params: { code: 'milestone.date_invalid' } })
  .meta({ bsonType: 'string', pattern: PLAN_DATE_SHAPE.source });

// ---- milestones (section 7) -----------------------------------------------------------------------------------

export const milestoneFields = {
  projectId: PrjId,
  kind: MilestoneKind,
  number: z.int().min(1).nullable(),
  name: Name,
  doneWhen: Md.nullable(),
  date: MilestoneDate.nullable(),
  dateNote: Line.nullable(),
  deadlineType: DeadlineType.nullable(),
  status: MilestoneStatus,
  externalRefs: ExternalRefs,
  externalRefKeys: z.array(z.string().max(200)).max(20),
} as const;

export const MilestoneSchema = z.strictObject({ _id: MilId, ...common, ...milestoneFields });

/**
 * OWN-D37 (2026-12-20) removed `ownerId`, `dateConfirmed`, `actualDate` and `needsMoreResourcing` from milestones and deadlines. Undo and redo of older
 * history drop them.
 */
export const REMOVED_MILESTONE_KEYS_0018 = ['ownerId', 'dateConfirmed', 'actualDate', 'needsMoreResourcing'] as const;
/**
 * OWN-D14 (2026-12-15) removed `action` and `notes` from milestones; undo and redo of older history drop them.
 */
export const LEGACY_MILESTONE_KEYS = ['action', 'notes', ...REMOVED_MILESTONE_KEYS_0018] as const;

export const MILESTONE_DEFAULTS = {
  kind: 'milestone', number: null, doneWhen: null, date: null, dateNote: null, deadlineType: null, status: 'upcoming',
  externalRefs: [] as z.infer<typeof ExternalRefs>, externalRefKeys: [] as string[],
} as const;

/**
 * OWN-D85: the number a client asks for. Any JSON number passes the shape: whether it is whole and from 1 to N (the project's milestones after the change) is
 * the service's answer, which can name N. The document schema above keeps the stored form (a whole number from 1).
 */
const MilestoneNumberInput = z.number({ error: 'Enter a whole number.' }).meta({ type: 'integer', minimum: 1 }).nullable();
/**
 * What a client may send on create or update (API-029). `kind` and `projectId` are accepted on update only so that the service can refuse them with
 * `immutable_field` when they differ from the stored value (DM-304).
 */
const milestoneWritable = {
  name: milestoneFields.name,
  doneWhen: nullable(milestoneFields.doneWhen),
  date: milestoneFields.date,
  dateNote: nullable(milestoneFields.dateNote),
  deadlineType: milestoneFields.deadlineType,
  status: milestoneFields.status,
  externalRefs: milestoneFields.externalRefs,
} as const;

export const milestoneCreateShape = z
  .strictObject({ projectId: milestoneFields.projectId, kind: milestoneFields.kind, number: MilestoneNumberInput, ...milestoneWritable })
  .partial()
  .required({ projectId: true, name: true });
export const milestonePatchShape = z
  .strictObject({ projectId: milestoneFields.projectId, kind: milestoneFields.kind, number: MilestoneNumberInput, ...milestoneWritable })
  .partial();

// ---- tasks (section 8) ----------------------------------------------------------------------------------------

/** DM-332, DM-019 (Q19): a number from 0 to 1000 (`task.effort_invalid`) with at most 3 decimals (`value.precision_exceeded`, never rounded), or null. */
const EffortDays = z
  .number()
  .refine((value) => value >= 0 && value <= 1000, { error: 'days must be a number from 0 to 1000', params: { code: 'task.effort_invalid' } })
  .refine((value) => decimalPlaces(value) <= 3, { error: 'more than 3 decimals', params: { code: 'value.precision_exceeded' } })
  .meta({ bsonType: 'number', minimum: 0, maximum: 1000 });

export const taskFields = {
  projectId: PrjId,
  name: Name,
  description: Md.nullable(),
  effortDays: EffortDays.nullable(),
  milestoneId: MilId.nullable(),
  status: TaskStatus,
  actualFinish: PlanDate.nullable(),
  externalRefs: ExternalRefs,
  externalRefKeys: z.array(z.string().max(200)).max(20),
  sortOrder: z.int().min(0),
} as const;

/** OWN-D109 (2026-12-26) removed `basis` from tasks; migration 0026 deleted its text, the history included. Undo and redo drop the member. */
export const LEGACY_TASK_KEYS = ['basis'] as const;

export const TaskSchema = z.strictObject({ _id: TskId, ...common, ...taskFields });

export const TASK_DEFAULTS = {
  description: null, effortDays: null, milestoneId: null, status: 'not-started', actualFinish: null, externalRefs: [] as z.infer<typeof ExternalRefs>, externalRefKeys: [] as string[],
} as const;

const taskWritable = {
  name: taskFields.name,
  description: nullable(taskFields.description),
  // an empty days cell is stored as null (DM-332)
  effortDays: nullable(taskFields.effortDays),
  milestoneId: taskFields.milestoneId,
  status: taskFields.status,
  actualFinish: taskFields.actualFinish,
  externalRefs: taskFields.externalRefs,
} as const;

export const taskCreateShape = z.strictObject({ projectId: taskFields.projectId, ...taskWritable, sortOrder: taskFields.sortOrder }).partial().required({ projectId: true, name: true });
/** `projectId` is accepted so that a change of project can be refused as immutable; `sortOrder` is what `tasks.reorder` writes. */
export const taskPatchShape = z.strictObject({ projectId: taskFields.projectId, ...taskWritable, sortOrder: taskFields.sortOrder }).partial();

// ---- views (API-041) ------------------------------------------------------------------------------------------

const { externalRefKeys: _milKeys, ...milestoneViewFields } = milestoneFields;
const { externalRefKeys: _tskKeys, ...taskViewFields } = taskFields;
void _milKeys; void _tskKeys;
// OWN-D85: in a view `number` is the stored number, which is the milestone's place in the project's order.
const milestoneNumberField = milestoneFields.number.describe('Place of the milestone in its project\'s order, 1 to N whatever the dates; null for a deadline. It changes only when a milestone is added in front, deleted or given another number.');
export const MilestoneView = z.strictObject({ id: MilId, ...wire, ...milestoneViewFields, number: milestoneNumberField });
export const TaskView = z.strictObject({ id: TskId, ...wire, ...taskViewFields });

