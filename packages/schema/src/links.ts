// Stored shapes, create/patch shapes and view shapes of `assignments` (Part 3 section 9) and `dependencies` (section 10),
// the plan children slice P4b builds, and the body of `externalRefs.apply` (section 24, API-130). Construction follows
// DM-002a: one list of fields per entity is the single definition. The rules that read other documents (the person, the
// target project, the event, the other assignments of the project) are service rules in `apps/api` over the pure rules of
// the engine; the shapes carry only what one document can say about itself, with Part 4 codes where Q19 asks for them.
import { z } from 'zod';
import { idPattern } from './ids.ts';
import { DependencyStatus, DependencyType } from './enums.ts';
import { Line, Name, Timestamp, Title, decimalPlaces, isRealPlanDate } from './primitives.ts';
import { ActorId, PerId, PrjId } from './entities.ts';
import { WireTimestamp } from './api.ts';
import { EvtId } from './reference.ts';
import { ExternalRef } from './projects.ts';
import { MilId } from './children.ts';

export const AsgId = z.string().regex(idPattern('asg'), 'not an asg id');
export const DepId = z.string().regex(idPattern('dep'), 'not a dep id');

const common = { version: z.int().min(1), createdAt: Timestamp, createdBy: ActorId, updatedAt: Timestamp, updatedBy: ActorId } as const;
const wire = { version: z.int().min(1), createdAt: WireTimestamp, createdBy: ActorId, updatedAt: WireTimestamp, updatedBy: ActorId } as const;

const PLAN_DATE_PATTERN = '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$';
/** A plan date whose failure is reported under a Part 4 code (Q19). */
const codedDate = (code: string) =>
  z.string().refine(isRealPlanDate, { error: 'not a real calendar day between 2000-01-01 and 2099-12-31', params: { code } }).meta({ bsonType: 'string', pattern: PLAN_DATE_PATTERN });

/** An empty optional text is stored as null (section 1.5). */
const nullIfEmpty = (value: unknown): unknown => (typeof value === 'string' && value.trim() === '' ? null : value);
const nullable = <T extends z.ZodType>(schema: T) => z.preprocess(nullIfEmpty, schema);

// ---- assignments (section 9) ----------------------------------------------------------------------------------

/** DM-019, Q19: 0 to 100 with at most 1 decimal; every violation reports `assignment.allocation_invalid` (a range such as `10-20` included). */
const AllocationPercent = z
  .number()
  .refine((value) => value >= 0 && value <= 100 && decimalPlaces(value) <= 1, { error: 'an allocation is a number from 0 to 100 with at most 1 decimal', params: { code: 'assignment.allocation_invalid' } })
  .meta({ bsonType: 'number', minimum: 0, maximum: 100 });
/** The wire form: a string (`"10-20"`, `"20%"`) is not a number, so it is mapped to a value the range check rejects under the same code. */
const AllocationInput = z.preprocess((value) => (typeof value === 'string' ? -1 : value), AllocationPercent);

export const assignmentFields = {
  projectId: PrjId,
  personId: PerId,
  allocationPercent: AllocationPercent.nullable(),
  role: Name.nullable(),
  sortOrder: z.int().min(0),
} as const;

export const AssignmentSchema = z.strictObject({ _id: AsgId, ...common, ...assignmentFields });

/**
 * OWN-D34 (2026-12-17) removed `notes` from assignments, OWN-D128 (2026-12-26) `from` and `to`; undo and redo of older history drop the paths.
 */
export const LEGACY_ASSIGNMENT_KEYS = ['notes', 'from', 'to'] as const;

export const ASSIGNMENT_DEFAULTS = { allocationPercent: null, role: null } as const;

const assignmentWritable = {
  personId: assignmentFields.personId,
  allocationPercent: AllocationInput.nullable(),
  role: nullable(assignmentFields.role),
} as const;

export const assignmentCreateShape = z.strictObject({ projectId: assignmentFields.projectId, ...assignmentWritable, sortOrder: assignmentFields.sortOrder }).partial().required({ projectId: true, personId: true });
/** `projectId` is accepted so that a move can be refused as immutable. */
export const assignmentPatchShape = z.strictObject({ projectId: assignmentFields.projectId, ...assignmentWritable, sortOrder: assignmentFields.sortOrder }).partial();

// ---- dependencies (section 10) --------------------------------------------------------------------------------

const Target = z.strictObject({ projectId: PrjId, milestoneId: MilId.nullable() });
const TargetInput = z.strictObject({ projectId: PrjId, milestoneId: MilId.nullable().optional() });
const Window = z.strictObject({ start: codedDate('dependency.date_invalid'), finish: codedDate('dependency.date_invalid') });
const windowOrdered = (value: { start: string; finish: string }): boolean => !isRealPlanDate(value.start) || !isRealPlanDate(value.finish) || value.start <= value.finish;
const WindowChecked = Window.refine(windowOrdered, { error: 'the window starts after it finishes', params: { code: 'dependency.window_invalid' } });

export const dependencyFields = {
  projectId: PrjId,
  milestoneId: MilId.nullable(),
  type: DependencyType,
  title: Title,
  target: Target.nullable(),
  eventId: EvtId.nullable(),
  ownerId: PerId.nullable(),
  ownerText: Line.nullable(),
  needBy: codedDate('dependency.date_invalid').nullable(),
  window: Window.nullable(),
  whenNote: Line.nullable(),
  status: DependencyStatus,
  resolvedOn: codedDate('dependency.date_invalid').nullable(),
  sortOrder: z.int().min(0),
} as const;

export const DependencySchema = z.strictObject({ _id: DepId, ...common, ...dependencyFields });

/**
 * OWN-D14 (2026-12-15) removed `notes` and `asWritten` from dependencies; undo and redo of older history drop them.
 */
export const LEGACY_DEPENDENCY_KEYS = ['asWritten', 'notes'] as const;

export const DEPENDENCY_DEFAULTS = {
  milestoneId: null, target: null, eventId: null, ownerId: null, ownerText: null, needBy: null, window: null, whenNote: null, status: 'open', resolvedOn: null,
} as const;

const dependencyWritable = {
  milestoneId: dependencyFields.milestoneId,
  type: dependencyFields.type,
  title: dependencyFields.title,
  target: TargetInput.nullable(),
  eventId: dependencyFields.eventId,
  ownerId: dependencyFields.ownerId,
  ownerText: nullable(dependencyFields.ownerText),
  needBy: dependencyFields.needBy,
  window: WindowChecked.nullable(),
  whenNote: nullable(dependencyFields.whenNote),
  status: dependencyFields.status,
  resolvedOn: dependencyFields.resolvedOn,
} as const;

export const dependencyCreateShape = z.strictObject({ projectId: dependencyFields.projectId, ...dependencyWritable, sortOrder: dependencyFields.sortOrder }).partial().required({ projectId: true, type: true, title: true });
export const dependencyPatchShape = z.strictObject({ projectId: dependencyFields.projectId, ...dependencyWritable, sortOrder: dependencyFields.sortOrder }).partial();

// ---- views (API-041) ------------------------------------------------------------------------------------------

export const AssignmentView = z.strictObject({ id: AsgId, ...wire, ...assignmentFields });
/** API-070: a restricted target the caller may not see is shown as `{ restricted: true }`. */
const RestrictedTarget = z.strictObject({ restricted: z.literal(true) });
/** OWN-D148: a target that is archived is shown as `{ archived: true }`: neither its id nor its name. */
const ArchivedTarget = z.strictObject({ archived: z.literal(true) });
export const DependencyView = z.strictObject({ id: DepId, ...wire, ...dependencyFields, target: z.union([Target, RestrictedTarget, ArchivedTarget]).nullable() });

// ---- external references (API-130, API-151) -------------------------------------------------------------------

export const ExternalRefEntityType = z.enum(['projects', 'milestones', 'tasks']);
export const ExternalRefMatch = z.strictObject({
  entityType: ExternalRefEntityType,
  id: z.string(),
  version: z.int().min(1),
  projectId: PrjId,
  projectKey: z.string(),
  title: z.string(),
  status: z.string().nullable(),
  refs: z.array(ExternalRef),
  ref: ExternalRef,
});

