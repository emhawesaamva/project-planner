// BR-ORDER (planOrder), the project rules of BR-VALIDATE section 15.1 and 15.2 that need no children, the lifecycle
// table (Part 3 section 21.1, API-091) (OWN-D24: the rank is a position inside a group; there is no plan-wide ranking step). Pure: no I/O, no clock;
// callers pass `today`.
import { isRealDay } from './dates-check.ts';
import type { Issue } from './validate.ts';
import type { IssueCode } from './codes.ts';
import { dayNumber } from './dates.ts';

export const PLAN_LIFECYCLES = ['proposed', 'active', 'paused'] as const;
export const CLOSED_LIFECYCLES = ['complete', 'deferred', 'cancelled'] as const;
const isPlanLifecycle = (value: string): boolean => (PLAN_LIFECYCLES as readonly string[]).includes(value);
export const isClosedLifecycle = (value: string): boolean => (CLOSED_LIFECYCLES as readonly string[]).includes(value);

// ---- plan order (BR-ORDER-1..4) ---------------------------------------------------------------------------------

export interface PlanOrderInput {
  id: string;
  key: string;
  /** OWN-D24: the position inside a group (a whole number from 1); no meaning outside a group, not unique plan-wide. */
  rank: number | null;
  groupId: string | null;
  lifecycle: string;
  /** The entered start date (`YYYY-MM-DD`), never the computed "today" stand-in of a project with no schedule. */
  startDate: string | null;
  deletedAt?: unknown;
}

/** BR-GEN-6 (OWN-D22): in the plan iff not deleted and in a plan lifecycle (proposed, active or paused); a rank is not required. */
export const inPlan = (project: Pick<PlanOrderInput, 'lifecycle' | 'deletedAt'>): boolean =>
  (project.deletedAt === null || project.deletedAt === undefined) && isPlanLifecycle(project.lifecycle);

const compareKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** Start dates ascending, a project with no start date after every dated one. */
const compareStart = (a: string | null | undefined, b: string | null | undefined): number => {
  const x = a ?? null;
  const y = b ?? null;
  if (x === y) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  return compareKey(x, y);
};

const rankPlanOrderInput = (projects: readonly PlanOrderInput[] | { projects: readonly PlanOrderInput[] }): PlanOrderInput[] =>
  (Array.isArray(projects) ? (projects as readonly PlanOrderInput[]) : (projects as { projects: readonly PlanOrderInput[] }).projects).filter(inPlan);

/**
 * BR-ORDER-1 (OWN-D24, the order of a listing that shows group headings): in-plan ids in this order.
 *  1. Groups first, by the earliest entered start date among the group's in-plan members; a group with no dated member after every
 *     dated group; ties by the smallest member key, then the group id. The members of a group are contiguous (BR-ORDER-2).
 *  2. Inside a group: by start date (no start date last), then key. The rank plays no part (OWN-D93, 2026-12-22).
 *  3. Projects with no group come after every group ("No group" last), by start date (no start date last), then key; their rank is ignored.
 * The rank is a position inside a group only: it is not unique and two groups may share a number.
 */
export function planOrder(projects: readonly PlanOrderInput[]): string[];
/** The `(snapshot, today)` form of BR-GEN-1a / BR-API-1; `today` is ignored by this rule. */
export function planOrder(snapshot: { projects: readonly PlanOrderInput[] }, today: string): string[];
export function planOrder(input: readonly PlanOrderInput[] | { projects: readonly PlanOrderInput[] }, today?: string): string[] {
  void today; // BR-GEN-1a: the uniform signature carries it; this rule does not read it
  const plan = rankPlanOrderInput(input);
  const earliest = new Map<string, string | null>();
  const bestKey = new Map<string, string>();
  for (const project of plan) {
    if (project.groupId === null) continue;
    const seen = earliest.get(project.groupId);
    if (seen === undefined || compareStart(project.startDate, seen) < 0) earliest.set(project.groupId, project.startDate ?? null);
    const key = bestKey.get(project.groupId);
    if (key === undefined || project.key < key) bestKey.set(project.groupId, project.key);
  }
  return [...plan]
    .sort((a, b) => {
      if (a.groupId === null || b.groupId === null) {
        if (a.groupId !== b.groupId) return a.groupId === null ? 1 : -1; // "No group" last
        return compareStart(a.startDate, b.startDate) || compareKey(a.key, b.key);
      }
      if (a.groupId !== b.groupId) {
        return (
          compareStart(earliest.get(a.groupId) ?? null, earliest.get(b.groupId) ?? null) ||
          compareKey(bestKey.get(a.groupId) as string, bestKey.get(b.groupId) as string) ||
          compareKey(a.groupId, b.groupId)
        );
      }
      // OWN-D93: inside a group the start date alone decides (then the key); the rank places nothing
      return compareStart(a.startDate, b.startDate) || compareKey(a.key, b.key);
    })
    .map((project) => project.id);
}

/**
 * OWN-D24: in-plan ids in the order of a listing that shows no group headings: the entered start date ascending (no start date
 * last), then the key. The rank plays no part.
 */
export function startDateOrder(projects: readonly PlanOrderInput[]): string[] {
  return projects
    .filter(inPlan)
    .sort((a, b) => compareStart(a.startDate, b.startDate) || compareKey(a.key, b.key))
    .map((project) => project.id);
}

/** The same rule as `startDateOrder` for any rows (closed or not): start date ascending, none last, then key. */
export const compareByStartThenKey = (a: { startDate: string | null; key: string }, b: { startDate: string | null; key: string }): number =>
  compareStart(a.startDate, b.startDate) || compareKey(a.key, b.key);

// ---- lifecycle (Part 3 section 21.1, API-091) -------------------------------------------------------------------

/** Every legal `from` per target lifecycle (DM-702). The closed states are left only by a reopen, except deferred to cancelled. */
export const ALLOWED_FROM: Readonly<Record<string, readonly string[]>> = {
  proposed: ['complete', 'deferred', 'cancelled'],
  active: ['proposed', 'paused', 'complete', 'deferred', 'cancelled'],
  paused: ['active', 'complete', 'deferred', 'cancelled'],
  complete: ['active', 'paused'],
  deferred: ['proposed', 'active', 'paused'],
  cancelled: ['proposed', 'active', 'paused', 'deferred'],
};

/** A transition from a state to itself is no transition; every other pair must be in the table. */
export const transitionAllowed = (from: string, to: string): boolean => from === to || (ALLOWED_FROM[to] ?? []).includes(from);

// ---- project rules (BR-VALIDATE section 15.1, 15.2) ------------------------------------------------------------

export interface ProjectLike {
  id: string | null;
  key: string;
  title: string;
  type: string; // OWN-D47
  lifecycle: string;
  rank: number | null;
  startDate: string | null;
  finishDate: string | null;
  sizeDays: number | null;
  remainingDays: number | null;
  goalIds: readonly string[];
  groupId: string | null;
  visibility: string;
  restrictedTo: readonly string[];
  brief: string | null;
  closure: { date?: string; kind?: string } | null;
  deletedAt?: unknown;
}

export interface ProjectExtras {
  today: string;
  knownGoalIds?: ReadonlySet<string>;
  knownGroupIds?: ReadonlySet<string>;
  /** Users that exist, with their role (`project.restricted_to_invalid`); absent skips the check. */
  users?: ReadonlyMap<string, string>;
  /** The lifecycle before the write (`project.closure_date_required` is a `B` rule); null for a create. */
  beforeLifecycle?: string | null;
  /**
   * P22 (OWN-D79): the document before a single write (null for a create). Given, a warning about a standing fact is returned only by a write that
   * touches the fact; absent (the whole-plan `validate`), it is returned whenever it holds.
   */
  before?: Pick<ProjectLike, 'type' | 'lifecycle' | 'startDate' | 'deletedAt'> & { closureDate: string | null } | null;
  /** `project.goal_unknown` for an archived goal newly added needs the goals' archived flag and the previous list. */
  archivedGoalIds?: ReadonlySet<string>;
  beforeGoalIds?: readonly string[];
}

const KEY_SHAPE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const RESERVED = ['new', 'ranks', 'compact-ranks', 'import', 'export', 'search', 'all'];

const issue = (severity: 'error' | 'warning', code: IssueCode, message: string, id: string | null, path: string, params?: Issue['params']): Issue => ({
  code, severity, message, entity: 'projects', entityId: id, path, ...(params ? { params } : {}),
});

/** The hard errors and warnings of one project document that need no other document. */
export function validateProject(project: ProjectLike, extras: ProjectExtras): Issue[] {
  const out: Issue[] = [];
  const error = (code: IssueCode, message: string, path: string, params?: Issue['params']): void => void out.push(issue('error', code, message, project.id, path, params));
  const warn = (code: IssueCode, message: string, path: string, params?: Issue['params']): void => void out.push(issue('warning', code, message, project.id, path, params));

  if (project.title.trim() === '') error('project.title_required', 'The title is required.', '/title');
  if (!KEY_SHAPE.test(project.key) || project.key.length < 3 || project.key.length > 64 || RESERVED.includes(project.key)) {
    error('project.key_invalid', 'The key is kebab-case, 3 to 64 characters, and not a reserved word.', '/key');
  }
  if (project.rank !== null && (!Number.isInteger(project.rank) || project.rank < 1)) error('project.rank_invalid', 'The rank is a whole number from 1.', '/rank');
  for (const field of ['startDate', 'finishDate'] as const) {
    const value = project[field];
    if (value !== null && !isRealDay(value)) error('project.date_invalid', 'Not a real calendar day.', `/${field}`);
  }
  if (project.type === 'work' && project.finishDate !== null) error('project.finish_not_enterable', 'A work project’s end date is calculated and cannot be entered.', '/finishDate');
  if (project.type === 'event') {
    if (project.startDate === null || project.finishDate === null) error('project.event_dates_required', 'An event needs a start and an end date.', project.startDate === null ? '/startDate' : '/finishDate');
    else if (isRealDay(project.startDate) && isRealDay(project.finishDate) && project.startDate > project.finishDate) error('project.dates_inverted', 'The start is after the end date.', '/startDate');
    if (project.sizeDays !== null || project.remainingDays !== null) error('project.event_has_size', 'An event carries no size or remaining days.', project.sizeDays !== null ? '/sizeDays' : '/remainingDays');
  }
  if (project.remainingDays !== null && (project.sizeDays === null || project.remainingDays > project.sizeDays)) {
    error('project.remaining_exceeds_size', 'Remaining days need a size and cannot exceed it.', '/remainingDays');
  }
  if (extras.knownGoalIds) {
    project.goalIds.forEach((goalId, index) => {
      if (!extras.knownGoalIds?.has(goalId)) error('project.goal_unknown', 'Unknown goal.', `/goalIds/${index}`);
      else if (extras.archivedGoalIds?.has(goalId) && extras.beforeGoalIds !== undefined && !extras.beforeGoalIds.includes(goalId)) error('project.goal_unknown', 'An archived goal cannot be added.', `/goalIds/${index}`);
    });
  }
  if (extras.knownGroupIds && project.groupId !== null && !extras.knownGroupIds.has(project.groupId)) error('project.group_unknown', 'Unknown group.', '/groupId');
  if (project.visibility === 'normal' && project.restrictedTo.length > 0) error('project.restricted_to_invalid', 'A normal project has no restricted-to list.', '/restrictedTo');
  if (extras.users) {
    project.restrictedTo.forEach((userId, index) => {
      const role = extras.users?.get(userId);
      if (role === undefined || role === 'viewer') error('project.restricted_to_invalid', 'Names a user who does not exist or cannot be listed.', `/restrictedTo/${index}`);
    });
  }
  const closed = isClosedLifecycle(project.lifecycle);
  if (project.closure !== null && project.closure.kind !== project.lifecycle) error('project.closure_kind_mismatch', 'The closure kind disagrees with the lifecycle.', '/closure/kind');
  if (closed && (project.closure === null || !project.closure.date) && (extras.beforeLifecycle === undefined || extras.beforeLifecycle === null || !isClosedLifecycle(extras.beforeLifecycle))) {
    error('project.closure_date_required', 'Closing a project needs a closure date.', '/closure/date');
  }

  // warnings that need no children (section 15.2)
  // OWN-D29: plan membership is OWN-D22's (not deleted, proposed / active / paused); rank plays no part
  const planned = (project.deletedAt === null || project.deletedAt === undefined) && isPlanLifecycle(project.lifecycle);
  // P22 (OWN-D79): once per cause, not on every write: a create, a restore, or a change of the start date, the type or the lifecycle
  const was = extras.before;
  const touches = (changed: (before: NonNullable<typeof was>) => boolean): boolean => was === undefined || was === null || changed(was);
  const startTouched = touches((b) => b.startDate !== project.startDate || b.type !== project.type || b.lifecycle !== project.lifecycle || (b.deletedAt ?? null) !== null);
  if (planned && project.type === 'work' && project.startDate === null && startTouched) warn('project.no_start', 'The project has no start date, so it cannot be scheduled.', '/startDate');
  const closureTouched = touches((b) => b.closureDate !== (project.closure?.date ?? null) || b.lifecycle !== project.lifecycle);
  if (closed && closureTouched && project.closure?.date && isRealDay(project.closure.date) && isRealDay(extras.today) && dayNumber(project.closure.date) > dayNumber(extras.today)) {
    warn('project.closure_date_future', 'The closure date is in the future.', '/closure/date', { date: project.closure.date });
  }
  return out;
}

/** `project.plan_name_duplicate` (DM-629): case-insensitive, whitespace collapsed, over in-plan projects. */
export const planName = (project: { title: string; planTitle?: string | null }): string => (project.planTitle ?? project.title).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
