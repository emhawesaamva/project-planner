// OWN-D25 (2026-12-16): the `waits` collection. A wait is a pause inside a work project: a start date and a number of working days, during which the
// project's allocated people do no work. It is a child of exactly one project, stored apart from `tasks` (it has no status, owner, size or allocation).
// The end date is not stored: the engine calculates it (`waitSpan`), and a view carries it as `firstDay` and `endDate`.
import { z } from 'zod';
import { idPattern } from './ids.ts';
import { Md, Name, PlanDate, Timestamp } from './primitives.ts';
import { ActorId, PrjId } from './entities.ts';
import { WireTimestamp } from './api.ts';

export const WatId = z.string().regex(idPattern('wat'), 'not a wat id');

/** The most working days one wait may last (five years, the walk horizon of BR-FINISH-5); it keeps the calculated end inside the plan-date range. */
export const WAIT_MAX_DAYS = 1305;

/** OWN-D25: a whole number from 1 to 1305 (`wait.days_invalid`; a fraction is refused, never rounded). */
const WaitDays = z
  .number()
  .refine((value) => Number.isInteger(value) && value >= 1 && value <= WAIT_MAX_DAYS, { error: `days must be a whole number from 1 to ${WAIT_MAX_DAYS}`, params: { code: 'wait.days_invalid' } })
  .meta({ bsonType: 'number', minimum: 1, maximum: WAIT_MAX_DAYS, multipleOf: 1 });

const common = { version: z.int().min(1), createdAt: Timestamp, createdBy: ActorId, updatedAt: Timestamp, updatedBy: ActorId } as const;
const wire = { version: z.int().min(1), createdAt: WireTimestamp, createdBy: ActorId, updatedAt: WireTimestamp, updatedBy: ActorId } as const;

const nullIfEmpty = (value: unknown): unknown => (typeof value === 'string' && value.trim() === '' ? null : value);

export const waitFields = {
  projectId: PrjId,
  name: Name,
  description: Md.nullable(),
  startDate: PlanDate,
  days: WaitDays,
} as const;

export const WaitSchema = z.strictObject({ _id: WatId, ...common, ...waitFields });

export const WAIT_DEFAULTS = { description: null } as const;

const waitWritable = {
  name: waitFields.name,
  description: z.preprocess(nullIfEmpty, waitFields.description),
  startDate: waitFields.startDate,
  days: waitFields.days,
} as const;

export const waitCreateShape = z.strictObject({ projectId: waitFields.projectId, ...waitWritable }).partial().required({ projectId: true, name: true, startDate: true, days: true });
/** `projectId` is accepted so that a change of project can be refused as immutable. */
export const waitPatchShape = z.strictObject({ projectId: waitFields.projectId, ...waitWritable }).partial();

/** A view adds what the engine calculates: the first day the pause covers (the start, or the next working day when it falls on a weekend or a holiday) and the last. */
export const WaitView = z.strictObject({
  id: WatId, ...wire, ...waitFields,
  firstDay: PlanDate.describe('The first working day the wait covers: startDate, or the next working day when startDate is a weekend day or a holiday. Calculated.'),
  endDate: PlanDate.describe('The last working day the wait covers (`days` working days from firstDay, Monday to Friday, holidays skipped). Calculated, never stored.'),
});

