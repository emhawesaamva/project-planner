// BR-GEN-8: the structural subset of the plan the calculation rules read (extra fields are ignored, so a stored document and the
// validation snapshot of `snapshot.ts` both fit). Optional members are the ones a stored document may omit; the rules treat an
// absent member as null (or 0 for `sortOrder`). Types only: nothing here is exported from the package surface (BR-GEN-9).
import type { PlanDate } from './dates.ts';

export type Id = string;
export type Size = 'XS' | 'S' | 'M' | 'L' | 'XL';
export interface SizeBand { size: string; maxDays: number | null }

export interface CalcSettings {
  fiscalYearStartMonth: number;
  windowMonths: number;
  /** Exactly XS, S, M, L, XL in that order (DM-100). Required: the engine never invents bands. */
  sizeBands: readonly SizeBand[];
}
/** OWN-D48: `active: false` takes the person off every project: no work, no load. A missing `active` reads true. `kind` is read for `countsForNothing` and the project manager rule only. */
export interface CalcPerson { id: Id; name: string; capacity: readonly { from?: PlanDate | null; percent?: number | null }[]; active?: boolean; kind?: string }
export interface CalcProject {
  id: Id; key: string; title: string; planTitle?: string | null;
  type: string; lifecycle: string; rank: number | null; groupId: Id | null; // OWN-D47: `type` (work or event), was `kind`
  startDate: PlanDate | null; finishDate: PlanDate | null;
  sizeDays: number | null; remainingDays: number | null;
  closure?: { date?: PlanDate; kind?: string } | null;
  brief?: string | null;
  deletedAt?: unknown;
}
export interface CalcMilestone {
  id: Id; projectId: Id; kind: string; number: number | null; name: string; date: PlanDate | null;
  deadlineType: string | null; status: string;
  doneWhen?: string | null; dateNote?: string | null;
}
/** `milestoneId` (the milestone the task leads to) is read only by `milestoneTaskEnds` (OWN-D62) and `milestonePlannedDates` (OWN-D95); absent reads as none. */
export interface CalcTask { id: Id; projectId: Id; effortDays: number | null; status: string; actualFinish?: PlanDate | null; sortOrder?: number; milestoneId?: Id | null }
export interface CalcAssignment { id: Id | null; projectId: Id; personId: Id | null; allocationPercent: number | null; sortOrder?: number }
/** OWN-D25: a wait task (a pause in a work project). The end date is calculated (`waitSpan`), never stored. */
export interface CalcWait { id: Id | null; projectId: Id; startDate: PlanDate; days: number }
export interface CalcDependency {
  id: Id | null; projectId: Id; type: string; title: string; milestoneId?: Id | null;
  target: { projectId: Id; milestoneId: Id | null } | null; eventId: Id | null;
  needBy: PlanDate | null; window: { start: PlanDate; finish: PlanDate } | null;
  status: string; whenNote?: string | null; sortOrder?: number;
}
export interface CalcEvent { id: Id; name: string; start: PlanDate; finish: PlanDate; scope: string; projectIds: readonly Id[] }

/** BR-GEN-8 `PlanCalcSnapshot` as the calculation rules read it; there is no `today` member (BR-GEN-1a). */
export interface CalcSnapshot {
  settings: CalcSettings;
  people: readonly CalcPerson[];
  events: readonly CalcEvent[];
  projects: readonly CalcProject[];
  milestones: readonly CalcMilestone[];
  tasks: readonly CalcTask[];
  assignments: readonly CalcAssignment[];
  dependencies: readonly CalcDependency[];
  /** OWN-D25: absent reads as no waits. */
  waits?: readonly CalcWait[];
}

/** What `computeSchedules` reads: it needs no dependencies, events or goals. */
export type ScheduleInput = Pick<CalcSnapshot, 'settings' | 'people' | 'projects' | 'milestones' | 'tasks' | 'assignments' | 'waits'>;

export interface ProjectSchedule {
  start: PlanDate;
  finish: PlanDate | null;
  finishSource: 'calculated' | 'entered' | 'actual';
  state: 'scheduled' | 'unscheduled' | 'beyond-horizon';
  missing: ('start' | 'size' | 'allocation')[];
  /** OWN-D25: 'wait' when the end of the project's last wait is later than both the effort finish and the last dated milestone. */
  driver: 'effort' | 'milestone' | 'wait' | null;
  effortFinish: PlanDate | null;
  lastMilestoneDate: PlanDate | null;
  lastMilestoneId: Id | null;
  /** OWN-D25: the end date of the project's last wait (null: none). Reported whether or not it holds the End date. */
  lastWaitEnd: PlanDate | null;
  /** OWN-D25: working days of waiting the End date includes: the working days from the anchor to the finish that a wait covers, each counted once. */
  waitDays: number;
  anchor: PlanDate | null;
  sizeDays: number | null;
  sizeSource: 'tasks' | 'entered' | 'none';
  sizeBand: Size | null;
  remainingDays: number | null;
  doneDays: number | null;
  ratePerDay: number | null;
  durationWorkingDays: number | null;
  governingDeadline: { milestoneId: Id; date: PlanDate; type: 'hard' | 'soft' | null } | null;
}
export type ScheduleMap = Record<Id, ProjectSchedule>;

/** Total order ending in the id (BR-GEN-5). */
export const byOrderThenId = <T extends { id: string | null; sortOrder?: number }>(a: T, b: T): number =>
  (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || ((a.id ?? '') < (b.id ?? '') ? -1 : (a.id ?? '') > (b.id ?? '') ? 1 : 0);
export const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** OWN-D122: a stakeholder has no capacity: an assignment of one counts for nothing. */
export const isStakeholder = (person: Pick<CalcPerson, 'kind'> | undefined): boolean => person?.kind === 'stakeholder';
/** The one test of whether a person's assignments count for nothing (no work, no load, no End date): an inactive person (OWN-D48) or a stakeholder (OWN-D122). */
export const countsForNothing = (person: Pick<CalcPerson, 'kind' | 'active'> | undefined): boolean => person?.active === false || isStakeholder(person);
export const isLive = (doc: { deletedAt?: unknown }): boolean => doc.deletedAt === null || doc.deletedAt === undefined;

// ---- P5b: what load, tracker, notes, size and health read in addition (BR-GEN-8). Kept apart from `CalcSnapshot` so that
// `computeSchedules` and `validate` keep their narrower inputs. Members a stored document may omit are optional and read as null.
export interface PlanSettings extends CalcSettings {
  /** Fractions of 100 % allocated (default 0.75, 1.0, 1.25, 1.5 in the stored settings; the engine never invents them). */
  loadBands: readonly number[];
  dependencySoonDays: number;
  staleDaysDefault: number;
  peopleOrder: readonly Id[];
  horizonNotes?: readonly { month: string; note: string }[];
}
export type PlanPerson = CalcPerson;
export interface PlanProject extends CalcProject {
  remainingAsOf?: PlanDate | null;
  /** OWN-D44: the project's Jira epic key. */
  epic?: string | null;
  version?: number;
}
/** OWN-D37: a milestone carries no owner and no date confirmation; the alias stays for the readers that name it. */
export type PlanMilestone = CalcMilestone;
export interface PlanTask extends CalcTask { name?: string }
/** OWN-D25: a wait with the name the views show. */
export interface PlanWait extends CalcWait { name?: string; description?: string | null; version?: number }
export interface PlanDependency extends CalcDependency { ownerId?: Id | null; ownerText?: string | null }
export interface PlanCalcSnapshot {
  settings: PlanSettings;
  people: readonly PlanPerson[];
  events: readonly (CalcEvent & { blocksMilestones?: boolean })[];
  projects: readonly PlanProject[];
  milestones: readonly PlanMilestone[];
  tasks: readonly PlanTask[];
  assignments: readonly CalcAssignment[];
  dependencies: readonly PlanDependency[];
  /** OWN-D25: absent reads as no waits. */
  waits?: readonly PlanWait[];
}

/** The name used in every generated text (BR-GEN-6): `planTitle ?? title`. */
export const planName = (project: Pick<CalcProject, 'title' | 'planTitle'>): string => project.planTitle ?? project.title;
/** BR-GEN-11: the project ids a view keeps; `null` stands for "every project" in the display filter. */
export interface ViewLike { projectIds?: readonly Id[] | null; hiddenProjectIds?: readonly Id[] }
export function viewKeeper(view: ViewLike | undefined): { hidden: ReadonlySet<Id>; kept: (id: Id) => boolean; passesFilter: (id: Id) => boolean } {
  const hidden = new Set(view?.hiddenProjectIds ?? []);
  const only = view?.projectIds === undefined || view.projectIds === null ? null : new Set(view.projectIds);
  return { hidden, kept: (id) => !hidden.has(id) && (only === null || only.has(id)), passesFilter: (id) => only === null || only.has(id) };
}
