// API section 4: the thirteen Release 1 read models. Each builder takes the context of one snapshot and returns `{data, meta}`;
// the engine does every calculation (Part 4) and the builder only decorates (versions, names, ids), filters the output and applies
// the redaction of API-070. No rule lives here.
import {
  applyFollows, capacityAt, computeLoad, effectivePeriod, dependencyTracker, extractEvents, finishBy, ganttGeometry, ganttMilestoneRows, monthEnd, monthStart,
  planHealth, quarterView, scheduleNotes, sizeBreakdown, validate,
} from '@pp/engine';
import type { PlanEvent, ProjectSchedule, ScheduleNote } from '@pp/engine';
import { headingDue, inPlan, isLive, loadWindow, milestonePlannedDates, milestoneStatusLabel, milestoneTaskEnds, projectStatusLabel, quarterNoStart } from '@pp/engine/internal';
import { INTERNAL_FIELDS, PersonKind } from '@pp/schema';
import { DomainError, validationError } from '../../problem/problem.ts';
import { viewOf } from '../reference/views.ts';
import type { StoredDoc } from '../changes/entity-def.ts';
import type { PDoc } from './data.ts';
import {
  arr, baseMeta, filtersMeta, filtersOf, inPlanIds, list, monthInfo, resolveFilters, resolveProject, str, viewOfFilter, windowMeta, windowOf, ym,
  shownRate,
} from './context.ts';
import type { PlanContext } from './context.ts';

export interface Model { data: unknown; meta: Record<string, unknown>; page?: { limit: number; nextCursor: string | null; hasMore: boolean; total?: number } }
export type Query = Record<string, unknown>;

const byOrderThenId = (a: PDoc, b: PDoc): number => (Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0)) || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0);
const nullable = (value: unknown): unknown => (value === undefined ? null : value);
const version = (doc: PDoc | undefined): number | null => (doc ? doc.version : null);

/** The wire view of a stored document, internal members removed for a redacted audience (DM-017, DM-018). */
function wire(ctx: PlanContext, entity: string, doc: PDoc, hide: readonly string[] = []): Record<string, unknown> {
  const view = viewOf(doc as unknown as StoredDoc, { hide: ['externalRefKeys', ...hide] });
  if (!ctx.redacts) return view;
  for (const path of INTERNAL_FIELDS[entity] ?? []) {
    const segments = path.split('/').slice(1);
    let node: unknown = view;
    for (const segment of segments.slice(0, -1)) node = node && typeof node === 'object' ? (node as Record<string, unknown>)[segment] : undefined;
    const last = segments.at(-1);
    if (node && typeof node === 'object' && last !== undefined) delete (node as Record<string, unknown>)[last];
  }
  return view;
}

const project = (ctx: PlanContext, id: string): PDoc => ctx.projects.get(id) as PDoc;
export const nameOf = (doc: PDoc): string => str(doc.planTitle ?? doc.title);
const scheduleOf = (ctx: PlanContext, id: string): ProjectSchedule => {
  const schedule = ctx.schedules[id];
  return schedule === undefined ? (schedule as unknown as ProjectSchedule) : shownRate(schedule); // a project out of the plan has none
};
const label = (doc: PDoc): string => projectStatusLabel(str(doc.lifecycle), str(doc.health));
const peopleName = (ctx: PlanContext, id: unknown): string => str(ctx.people.get(str(id))?.name);
const kindOf = (ctx: PlanContext, id: unknown): string => str(ctx.people.get(str(id))?.kind);
const assignmentsOf = (ctx: PlanContext, id: string): PDoc[] => ctx.docs.assignments.filter((a) => a.projectId === id).sort(byOrderThenId);
const milestonesOf = (ctx: PlanContext, id: string): PDoc[] => ctx.docs.milestones.filter((m) => m.projectId === id);
const tasksOf = (ctx: PlanContext, id: string): PDoc[] => ctx.docs.tasks.filter((t) => t.projectId === id).sort(byOrderThenId);
const dependenciesOf = (ctx: PlanContext, id: string): PDoc[] => ctx.docs.dependencies.filter((d) => d.projectId === id).sort(byOrderThenId);

function peopleOnProject(ctx: PlanContext, id: string): Record<string, unknown>[] {
  return assignmentsOf(ctx, id).map((a) => ({
    personId: str(a.personId), name: peopleName(ctx, a.personId), kind: kindOf(ctx, a.personId), assignmentId: a._id, assignmentVersion: a.version,
    allocationPercent: nullable(a.allocationPercent),
  }));
}

const REF_COLLECTION: Record<string, 'projects' | 'milestones' | 'dependencies' | 'events'> = { projects: 'projects', milestones: 'milestones', dependencies: 'dependencies', events: 'events' };
function withRefVersion(ctx: PlanContext, event: PlanEvent): Record<string, unknown> {
  const maps = { projects: ctx.projects, milestones: ctx.milestones, dependencies: ctx.dependencies, events: ctx.events };
  const doc = maps[REF_COLLECTION[event.refType] ?? 'projects'].get(event.refId);
  // The deadline event carried the milestone's internal `notes` and a dependency window its internal `asWritten` as `detail` (API-072, SEC-122).
  // OWN-D14 removed both fields, so those events' `detail` is null now; the presentation redaction is kept as it was (access control is not loosened).
  const internalDetail = (event.type === 'deadline' && event.refType === 'milestones') || event.refType === 'dependencies';
  return { ...event, ...(ctx.redacts && internalDetail ? { detail: null } : {}), refVersion: version(doc) };
}

/** API-103: `<code>:<entityId>` plus `:<n>` for the nth note of one code on one entity. */
export function keyedNotes(ctx: PlanContext, notes: readonly ScheduleNote[]): Record<string, unknown>[] {
  const seen = new Map<string, number>();
  return notes.map((note) => {
    const milestone = note.milestoneId === null ? undefined : ctx.milestones.get(note.milestoneId);
    const proj = note.projectId === null ? undefined : ctx.projects.get(note.projectId);
    const person = note.personId === null ? undefined : ctx.people.get(note.personId);
    const entity = milestone
      ? { type: 'milestones', id: milestone._id, version: milestone.version, name: str(milestone.name) }
      : proj
        ? { type: 'projects', id: proj._id, version: proj.version, name: nameOf(proj) }
        : { type: 'people', id: str(note.personId), version: version(person) ?? 0, name: str(person?.name) };
    const base = `${note.code}:${entity.id}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const schedule = proj ? ctx.schedules[proj._id] : undefined;
    const shown = milestone ? ctx.shown(milestone) : null; // OWN-D80
    return { ...note, key: n === 1 ? base : `${base}:${n}`, projectKey: proj ? str(proj.key) : null, entity, date: shown ? shown.date : (schedule?.finish ?? null), calculated: shown?.calculated ?? false };
  });
}

const trackerRowsOf = (ctx: PlanContext, kept: string[] | null): ReturnType<typeof dependencyTracker> => dependencyTracker(ctx.snapshot, ctx.today, viewOfFilter(ctx, kept));

function trackerView(ctx: PlanContext, tracker: ReturnType<typeof dependencyTracker>): Record<string, unknown> {
  return {
    ...tracker,
    groups: tracker.groups.map((group) => ({
      ...group,
      rows: group.rows.map((row) => {
        const dep = ctx.dependencies.get(row.dependencyId);
        const proj = ctx.projects.get(row.projectId);
        const milestone = row.milestoneId === null ? undefined : ctx.milestones.get(row.milestoneId);
        const window = dep?.window as { finish?: string } | null | undefined;
        return {
          ...row, dependencyVersion: version(dep) ?? 0, projectKey: str(proj?.key), projectTitle: proj ? nameOf(proj) : '', milestoneNumber: milestone ? (milestone.number as number | null) : null,
          windowFinish: window?.finish ?? null, status: dep?.status === 'conflict' ? 'conflict' : 'open',
        };
      }),
    })),
  };
}

/** OWN-D62: the milestones of a project (kind milestone) in number order, each with its task end date and its planned date (OWN-D95: the two are equal while a task that leads to it is open); no date for a project outside the plan. */
function taskEndRows(ctx: PlanContext, id: string, planned: boolean): Record<string, unknown>[] {
  const ends = planned ? milestoneTaskEnds(ctx.snapshot, ctx.today, id) : {};
  const dates = planned ? milestonePlannedDates(ctx.snapshot, ctx.today, id) : {};
  return milestonesOf(ctx, id).filter((m) => m.kind === 'milestone').sort((a, b) => Number(a.number ?? 0) - Number(b.number ?? 0) || (a._id < b._id ? -1 : 1))
    .map((m) => ({ milestoneId: m._id, milestoneVersion: m.version, number: nullable(m.number), name: str(m.name), date: nullable(m.date), status: str(m.status), taskEnd: ends[m._id] ?? null, plannedDate: dates[m._id] ?? null }));
}

// ---- plan.sizing (API 4.10) ----------------------------------------------------------------------------------------------------

export function sizing(ctx: PlanContext, ref: string): Model {
  const proj = resolveProject(ctx, ref);
  const breakdown = sizeBreakdown(ctx.snapshot, ctx.today, proj._id);
  if (breakdown === null) throw new DomainError('not_found', { detail: 'No such resource.' });
  return {
    data: {
      ...breakdown,
      schedule: breakdown.schedule === null ? null : shownRate(breakdown.schedule),
      tasks: breakdown.tasks.map((task) => ({ ...task, taskVersion: version(ctx.tasks.get(task.taskId)) ?? 0 })),
      waits: breakdown.waits.map((wait) => ({ ...wait, waitVersion: version(ctx.waits.get(wait.waitId)) ?? 0 })),
      assignments: breakdown.assignments.map((a) => ({ ...shownRate(a), kind: kindOf(ctx, a.personId), assignmentVersion: version(ctx.assignments.get(a.assignmentId)) ?? 0, personId: a.personId === '' ? null : a.personId })),
      milestones: taskEndRows(ctx, proj._id, inPlan(proj as never)),
    },
    meta: baseMeta(ctx),
  };
}

// ---- plan.finishBy (API 4.11, BR-DEADLINEFIT, OWN-D145) ------------------------------------------------------------------------------

const MISSING_WORDS = { start: 'a start date', size: 'a size', allocation: 'people with an allocation' } as const;
/** Why the question cannot be asked of a project, in words (one stable code, `project.finish_by_unavailable`). */
function unavailableText(answer: { unavailable: 'event' | 'closed' | 'no_schedule'; missing: readonly (keyof typeof MISSING_WORDS)[] }): string {
  if (answer.unavailable === 'event') return 'The dates of an event are entered by hand, so there is no End date to work out.';
  if (answer.unavailable === 'closed') return 'This project is closed, so there is no End date to work out.';
  const words = answer.missing.map((item) => MISSING_WORDS[item]);
  return `This project has no End date yet: it needs ${words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`}.`;
}

export function finishByModel(ctx: PlanContext, ref: string, date: string): Model {
  const proj = resolveProject(ctx, ref);
  const answer = finishBy(ctx.snapshot, ctx.today, proj._id, date);
  if (answer === null) throw new DomainError('not_found', { detail: 'No such resource.' });
  if ('unavailable' in answer) {
    throw validationError([{ source: 'path', path: 'projectRef', code: 'project.finish_by_unavailable', message: unavailableText(answer), params: { reason: answer.unavailable, ...(answer.missing.length > 0 ? { missing: answer.missing } : {}) } }]);
  }
  return { data: answer, meta: baseMeta(ctx) };
}

// ---- plan.summary (API 4.2) ------------------------------------------------------------------------------------------------------

/** OWN-D9: the name of the heading before a run of ungrouped projects that follows a grouped one. */
export const NO_GROUP_NAME = 'No group';

const tally = <T>(items: readonly T[], test: (item: T) => boolean): number => items.filter(test).length;

/** The range of the health check on the load: the one that was asked for; with none, every month that has load (owner 2026-12-30, was the default window). */
const rangeAsked = (query: Query, window: ReturnType<typeof windowOf>): { fromMonth?: string; toMonth?: string } => (query.from === undefined && query.to === undefined ? {} : { fromMonth: ym(window.from), toMonth: ym(window.to) });

export function summary(ctx: PlanContext, query: Query, extra: { version: string; feedCursor: string; openProposals: number | null }): Model {
  const window = windowOf(ctx, query.from as string | undefined, query.to as string | undefined);
  const view = viewOfFilter(ctx, null);
  const inPlanVisible = inPlanIds(ctx);
  const live = ctx.docs.projects.filter((p) => isLive(p) && !ctx.hidden.has(p._id));
  const asked = rangeAsked(query, window);
  // owner 2026-12-30: with no range asked for, who is over-allocated is of every month that has load, as in the notes and the health (one load for all three); the team's months stay the window's
  const load = computeLoad(ctx.snapshot, ctx.today, { ...(asked.fromMonth === undefined ? { window: loadWindow(ctx.snapshot, ctx.today, ctx.schedules) } : asked), variant: (query.variant as 'low' | 'mid' | 'high' | undefined) ?? 'mid', view, schedules: ctx.schedules });
  const tracker = trackerRowsOf(ctx, null);
  const notes = scheduleNotes(ctx.snapshot, ctx.today, view, asked.fromMonth === undefined ? load : undefined);
  const health = planHealth(ctx.snapshot, ctx.today, { view, load });
  const events = extractEvents(ctx.snapshot, ctx.today, window, view);
  const own = (rows: PDoc[]): PDoc[] => rows.filter((row) => inPlanVisible.includes(str(row.projectId)));
  const milestones = own(ctx.docs.milestones);
  const tasks = own(ctx.docs.tasks);
  const assignments = own(ctx.docs.assignments);
  const people = ctx.docs.people.filter(isLive);
  const ref = (id: string): Record<string, unknown> => ({ projectId: id, version: project(ctx, id).version, key: str(project(ctx, id).key), title: nameOf(project(ctx, id)) });
  const workInPlan = inPlanVisible.filter((id) => project(ctx, id).type === 'work');
  const rowOf = (g: (typeof tracker.groups)[number]): Record<string, unknown> => ({ key: g.key, name: g.name, type: g.type, need: g.need, needCalculated: g.needCalculated, owners: g.owners });
  const overPeople = load.rows.filter((row) => row.over.some(Boolean));
  const overMonthsCount = load.rows.reduce((n, row) => n + tally(row.over, Boolean), 0);
  const team = load.team.slice(0, window.months.length); // both start with the same month
  const peakIndex = team.reduce((best, value, index) => (value > (team[best] ?? -1) ? index : best), 0);
  const monthKeys = load.months.map((month) => ym(month.start));
  const groupCounts = new Map<string, number>();
  for (const id of inPlanVisible) {
    const group = project(ctx, id).groupId;
    if (group) groupCounts.set(str(group), (groupCounts.get(str(group)) ?? 0) + 1);
  }
  const deletedProjects = new Set(ctx.docs.projects.filter((doc) => !isLive(doc)).map((doc) => doc._id));
  const warnings = validate(
    { ...ctx.snapshot, goals: ctx.docs.goals.map((g) => ({ ...g, id: g._id })), groups: ctx.docs.groups.map((g) => ({ ...g, id: g._id })) } as never,
    ctx.today,
  ).warnings.filter((issue) => issue.entity !== 'projects' || issue.entityId === null || inPlanVisible.includes(issue.entityId))
    // OWN-D154: nothing is said about what a deleted project holds (its tasks and milestones are 404 by id; before, a warning named them)
    .filter((issue) => typeof issue.projectId !== 'string' || !deletedProjects.has(issue.projectId));
  const data: Record<string, unknown> = {
    version: extra.version,
    counts: {
      projectsInPlan: inPlanVisible.length,
      byLifecycle: { proposed: tally(inPlanVisible, (id) => project(ctx, id).lifecycle === 'proposed'), active: tally(inPlanVisible, (id) => project(ctx, id).lifecycle === 'active'), paused: tally(inPlanVisible, (id) => project(ctx, id).lifecycle === 'paused') },
      byHealth: { 'on-track': tally(inPlanVisible, (id) => project(ctx, id).health === 'on-track'), 'at-risk': tally(inPlanVisible, (id) => project(ctx, id).health === 'at-risk'), 'off-track': tally(inPlanVisible, (id) => project(ctx, id).health === 'off-track') },
      schedules: {
        scheduled: tally(inPlanVisible, (id) => scheduleOf(ctx, id).state === 'scheduled'), unscheduled: tally(inPlanVisible, (id) => scheduleOf(ctx, id).state === 'unscheduled'),
        beyondHorizon: tally(inPlanVisible, (id) => scheduleOf(ctx, id).state === 'beyond-horizon')
      },
      notInPlan: {
        complete: tally(live, (p) => p.lifecycle === 'complete'), deferred: tally(live, (p) => p.lifecycle === 'deferred'), cancelled: tally(live, (p) => p.lifecycle === 'cancelled'),
      },
      people: { team: tally(people, (p) => p.kind === 'team' || p.kind === 'consultant') /* OWN-D122 */, placeholder: tally(people, (p) => p.kind === 'placeholder') },
      milestones: {
        total: milestones.length, upcoming: tally(milestones, (m) => m.status === 'upcoming'), done: tally(milestones, (m) => m.status === 'done'),
        deadlines: tally(milestones, (m) => m.kind === 'deadline'), withoutDate: tally(milestones, (m) => m.date === null || m.date === undefined),
      },
      tasks: { total: tasks.length, notStarted: tally(tasks, (t) => t.status === 'not-started'), inProgress: tally(tasks, (t) => t.status === 'in-progress'), done: tally(tasks, (t) => t.status === 'done'), unsized: tally(tasks, (t) => t.effortDays === null || t.effortDays === undefined) },
      assignments: { total: assignments.length, withAllocation: tally(assignments, (a) => a.allocationPercent !== null && a.allocationPercent !== undefined), noAllocation: tally(assignments, (a) => a.allocationPercent === null || a.allocationPercent === undefined) },
      datedItems: events.length,
    },
    order: inPlanVisible.map((id) => {
      const p = project(ctx, id);
      const g = p.groupId ? ctx.groups.get(str(p.groupId)) : undefined;
      return { rank: nullable(p.rank), projectId: id, version: p.version, key: str(p.key), title: nameOf(p), type: p.type, groupId: nullable(p.groupId), groupName: g ? str(g.name) : null, schedule: scheduleOf(ctx, id) };
    }),
    groups: [...groupCounts].map(([groupId, projectCount]) => ({ groupId, name: str(ctx.groups.get(groupId)?.name), projectCount })),
    gaps: {
      noOneAssigned: load.unownedProjectIds.filter((id) => !ctx.hidden.has(id)).map(ref),
      noTasks: workInPlan.filter((id) => tasksOf(ctx, id).length === 0).map(ref),
      noEpic: inPlanVisible.filter((id) => typeof project(ctx, id).epic !== 'string').map(ref), // OWN-D44
    },
    load: {
      months: monthKeys.slice(0, team.length), team,
      overAllocatedPeople: overPeople.map((row) => ({ key: row.key, name: row.name, peak: Math.max(...row.allocated), months: row.over.flatMap((over, index) => (over ? [{ ym: monthKeys[index] as string, allocated: row.allocated[index] as number }] : [])) })),
      peakTeamWork: { ym: monthKeys[peakIndex] ?? '', workDays: team[peakIndex] ?? 0 },
    },
    dependencies: {
      ...tracker.counts, soonDays: ctx.settings.dependencySoonDays, soonUntil: tracker.soonUntil,
      overdueGroups: tracker.groups.filter((g) => g.state === 'overdue').map(rowOf), soonGroups: tracker.groups.filter((g) => g.state === 'soon').map(rowOf),
    },
    scheduleNotes: { count: notes.length, byCode: byCode(notes.map((n) => n.code)) },
    health: { ok: health.ok, counts: health.counts, checks: health.checks.map((c) => ({ id: c.id, label: c.label, status: c.status, findingCount: c.findings.length })) },
    warnings,
    ...(extra.openProposals === null ? {} : { needsDecision: { openProposals: extra.openProposals } }),
    overdueMilestones: tally(milestones, (m) => m.kind === 'milestone' && m.status === 'upcoming' && (ctx.shown(m).date ?? ctx.today) < ctx.today),
    overAllocated: { people: overPeople.length, months: overMonthsCount },
    feedCursor: extra.feedCursor,
    window: { from: window.from, to: window.to, firstMonthLabel: (window.months[0] as { label: string }).label, lastMonthLabel: (window.months.at(-1) as { label: string }).label },
  };
  return { data, meta: baseMeta(ctx, { ...windowMeta(ctx, window), variant: load.variant }) };
}

const byCode = (codes: readonly string[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const code of [...codes].sort()) out[code] = (out[code] ?? 0) + 1;
  return out;
};

// ---- plan.roadmap (API 4.3) ------------------------------------------------------------------------------------------------------

const ROADMAP_INCLUDE = ['milestones', 'deadlines', 'events', 'notes', 'dependencies', 'people'] as const;
export const ROADMAP_FILTERS = ['goal', 'person', 'group', 'lifecycle', 'q', 'projectId'] as const;

export function roadmap(ctx: PlanContext, query: Query): Model {
  const window = windowOf(ctx, query.from as string | undefined, query.to as string | undefined);
  const filters = filtersOf(query, ROADMAP_FILTERS);
  const include = new Set(list(query.include) ?? ROADMAP_INCLUDE);
  for (const name of include) if (!(ROADMAP_INCLUDE as readonly string[]).includes(name)) throw validationError([{ source: 'query', path: 'include', code: 'invalid_value', message: `include accepts ${ROADMAP_INCLUDE.join(', ')}.` }]);
  const detail = list(query.detailProjects);
  if (detail && detail.length > 20) throw validationError([{ source: 'query', path: 'detailProjects', code: 'too_many', message: 'detailProjects takes at most 20 projects.' }]);
  if (filters.projectId && filters.projectId.length > 20) throw validationError([{ source: 'query', path: 'projectId', code: 'too_many', message: 'projectId takes at most 20 projects.' }]);
  const kept = resolveFilters(ctx, filters);
  const view = viewOfFilter(ctx, kept);
  // BR-ORDER, then BR-FOLLOWS (the roadmap only), then the display filter (API-098 (1))
  const ordered = applyFollows(ctx.snapshot, ctx.today, ctx.order).filter((id) => !ctx.hidden.has(id) && (kept === null || kept.includes(id)));
  const geometry = ganttGeometry(ctx.snapshot, ctx.today, window, ordered, ctx.schedules);
  const tracker = trackerRowsOf(ctx, kept);
  const notes = keyedNotes(ctx, scheduleNotes(ctx.snapshot, ctx.today, view));
  const events = extractEvents(ctx.snapshot, ctx.today, window, view);
  const detailIds = detail ? new Set(detail.map((ref) => ctx.docs.projects.find((p) => p._id === ref || p.key === ref)?._id ?? ref)) : null;
  const rows: Record<string, unknown>[] = [];
  const groupSizes = new Map<string, number>();
  for (const id of ordered) {
    const g = project(ctx, id).groupId;
    if (g) groupSizes.set(str(g), (groupSizes.get(str(g)) ?? 0) + 1);
  }
  for (const [at, geo] of geometry.rows.entries()) {
    const p = project(ctx, geo.projectId);
    const schedule = scheduleOf(ctx, geo.projectId);
    if (geo.headingBefore && p.groupId) {
      rows.push({ type: 'group', groupId: str(p.groupId), name: str(ctx.groups.get(str(p.groupId))?.name), projectCount: groupSizes.get(str(p.groupId)) ?? 0 });
    } else if (geo.headingBefore) {
      // OWN-D9: an ungrouped run that follows a grouped project is headed "No group"; it counts the rows of the run as drawn
      let run = 0;
      while (geometry.rows[at + run] && geometry.rows[at + run]?.groupId === null) run += 1;
      rows.push({ type: 'group', groupId: null, name: NO_GROUP_NAME, projectCount: run });
    }
    const gantt = ganttMilestoneRows(ctx.snapshot, ctx.today, geo.projectId, window, ctx.schedules);
    const detailed = detailIds === null || detailIds.has(geo.projectId);
    const tasksByMilestone = new Map<string, string[]>();
    for (const task of tasksOf(ctx, geo.projectId)) if (task.milestoneId) tasksByMilestone.set(str(task.milestoneId), [...(tasksByMilestone.get(str(task.milestoneId)) ?? []), task._id]);
    const outside = milestonesOf(ctx, geo.projectId).filter((m) => { const { date } = ctx.shown(m); return date !== null && (date < window.from || date > window.to); }).length;
    const milestoneDocs = (id: string): PDoc => ctx.milestones.get(id) as PDoc;
    const { projectId: _projectId, groupId: _groupId, headingBefore: _heading, waits: waitSpans, ...geometryPart } = geo;
    void _projectId; void _groupId; void _heading;
    const projectDeps = tracker.groups.flatMap((g) => g.rows.map((row) => ({ row, state: g.state }))).filter((entry) => entry.row.projectId === geo.projectId);
    rows.push({
      type: 'project',
      project: {
        projectId: geo.projectId, id: geo.projectId, version: p.version, empty: gantt.empty, milestonesOutsideRange: outside,
        key: str(p.key), title: nameOf(p), displayName: nameOf(p), rank: p.rank, groupId: nullable(p.groupId), type: p.type, lifecycle: p.lifecycle, health: p.health, statusLabel: label(p),
        goalIds: arr(p.goalIds), schedule,
        geometry: geometryPart,
        // OWN-D25: the waits that touch the window, at their own dates (clipped to the window, not to the bar)
        waits: waitSpans.map((span) => {
          const doc = ctx.waits.get(str(span.waitId)) as PDoc;
          return { waitId: doc._id, id: doc._id, version: doc.version, name: str(doc.name), startDate: str(doc.startDate), days: Number(doc.days), firstDay: span.firstDay, endDate: span.endDate, left: span.left, width: span.width, startsBeforeWindow: span.startsBeforeWindow, endsAfterWindow: span.endsAfterWindow };
        }),
        people: include.has('people') ? peopleOnProject(ctx, geo.projectId) : [],
        milestones: include.has('milestones') && detailed ? gantt.rows.map((row) => {
          const m = milestoneDocs(row.milestoneId);
          return {
            milestoneId: m._id, id: m._id, version: m.version, number: row.number, name: row.name, date: row.date, plannedDate: row.plannedDate, status: m.status,
            statusLabel: milestoneStatusLabel({ kind: str(m.kind), status: str(m.status) }),
            taskIds: tasksByMilestone.get(m._id) ?? [], state: row.state, x: row.x,
          };
        }) : [],
        deadlines: include.has('deadlines') && detailed ? gantt.deadlines.map((d) => ({ ...d, id: d.milestoneId, version: milestoneDocs(d.milestoneId).version })) : [],
        dependencies: include.has('dependencies') && detailed ? projectDeps.map(({ row, state }) => {
          const dep = ctx.dependencies.get(row.dependencyId) as PDoc;
          const target = dep.target as { projectId: string; milestoneId: string | null } | null;
          const restricted = target !== null && target !== undefined && ctx.hidden.has(target.projectId);
          const archived = ctx.archivedTargets.has(dep._id); // OWN-D148: `planOf` already replaced the title and dropped the target
          return {
            id: dep._id, version: dep.version, type: dep.type, title: restricted ? ctx.hiddenLabel : str(dep.title), status: dep.status, milestoneId: nullable(dep.milestoneId),
            target: archived ? { projectId: null, milestoneId: null, archived: true } : target ? (restricted ? { projectId: null, milestoneId: null, restricted: true } : { projectId: target.projectId, milestoneId: target.milestoneId }) : null,
            need: row.need, state, landsLate: row.landsLate, notes: row.notes, close: row.close,
          };
        }) : [],
        notes: include.has('notes') && detailed ? notes.filter((n) => n.projectId === geo.projectId).map((n) => ({ key: n.key, code: n.code, milestoneId: n.milestoneId, text: n.text, entity: { type: (n.entity as { type: string }).type === 'people' ? 'projects' : (n.entity as { type: string }).type, id: (n.entity as { id: string }).id, version: (n.entity as { version: number }).version } })) : [],
        noteCount: notes.filter((n) => n.projectId === geo.projectId).length,
        epic: typeof p.epic === 'string' ? p.epic : null, // OWN-D44
      },
    });
  }
  const data: Record<string, unknown> = {
    today: ctx.today, months: monthInfo(ctx, window), rows,
    events: include.has('events') ? ctx.docs.events.filter((e) => isLive(e) && (e.scope === 'all' || arr<string>(e.projectIds).some((id) => !ctx.hidden.has(id)))).map((e) => ({
      id: e._id, version: e.version, name: str(e.name), kind: str(e.kind), start: str(e.start), finish: str(e.finish), scope: str(e.scope), projectIds: arr<string>(e.projectIds).filter((id) => !ctx.hidden.has(id)), blocksMilestones: e.blocksMilestones === true,
    })) : [],
    ...(include.has('events') ? { datedItems: events.map((event) => withRefVersion(ctx, event)) } : {}),
  };
  return { data, meta: baseMeta(ctx, { ...windowMeta(ctx, window), ...filtersMeta(filters) }) };
}

// ---- plan.load (API 4.4) -----------------------------------------------------------------------------------------------------------

export const LOAD_FILTERS = ['goal', 'group', 'lifecycle', 'q'] as const;
const PERSON_KINDS = PersonKind.options; // OWN-D73: the enum of @pp/schema, so a new kind is never missed

export function loadModel(ctx: PlanContext, query: Query, options: { personId?: string } = {}): Model & { rows: Record<string, unknown>[] } {
  const window = windowOf(ctx, query.from as string | undefined, query.to as string | undefined);
  const variant = (query.variant as 'low' | 'mid' | 'high' | undefined) ?? 'mid';
  const filters = filtersOf(query, LOAD_FILTERS);
  const persons = list(query.person);
  const kinds = list(query.kinds);
  for (const kind of kinds ?? []) if (!(PERSON_KINDS as readonly string[]).includes(kind)) throw validationError([{ source: 'query', path: 'kinds', code: 'invalid_value', message: `kinds accepts ${PERSON_KINDS.join(', ')}.` }]);
  const kept = resolveFilters(ctx, filters);
  const loadOf = (projects: string[] | null) => computeLoad(ctx.snapshot, ctx.today, {
    fromMonth: ym(window.from), toMonth: ym(window.to), variant, view: viewOfFilter(ctx, projects), schedules: ctx.schedules,
    ...(kinds ? { personKinds: kinds as never } : {}),
  });
  const result = loadOf(kept);
  // Owner 2026-12-30: a filter that leaves projects out narrows the figures, never the colours or the over-allocation: those are of the person's whole load
  const whole = kept === null ? result : loadOf(null);
  const wholeRows = new Map(whole.rows.map((row) => [row.personId, row]));
  const monthKeys = result.months.map((month) => ym(month.start));
  const only = options.personId ? [options.personId] : persons ? persons.filter((id) => id !== 'none') : null;
  const detail = (query.detail as string | undefined) ?? 'cells';
  const rowsOut = result.rows.filter((row) => only === null || only.includes(row.personId)).map((row) => {
    const { cell, qCell, ...rest } = row;
    const all = wholeRows.get(row.personId) ?? row;
    return {
      ...rest, band: all.band, over: all.over, qBand: all.qBand, qOver: all.qOver, ...(kept === null ? {} : { allocatedAll: all.allocated }), personVersion: version(ctx.people.get(row.personId)) ?? 0, kind: str(ctx.people.get(row.personId)?.kind),
      ...(detail === 'matrix' ? {} : { cell, qCell }),
      peakAllocated: row.allocated.length === 0 ? 0 : Math.max(...row.allocated), overMonths: all.over.flatMap((over, index) => (over ? [monthKeys[index] as string] : [])),
    };
  });
  const restrictedLabel = ctx.hiddenLabel;
  const contributions = result.contributions.filter((c) => only === null || only.includes(c.key)).map((c) => {
    const proj = c.projectId === null ? undefined : ctx.projects.get(c.projectId);
    const assignment = c.assignmentId === null ? undefined : ctx.assignments.get(c.assignmentId);
    const period = proj && assignment ? effectivePeriod(proj as never, scheduleOf(ctx, proj._id)) : null;
    const { key, monthIndex, ...rest } = c;
    return {
      ...rest, rowKey: key, ym: ym(monthStart(monthIndex)), projectId: c.restricted ? null : c.projectId, projectVersion: c.restricted ? null : version(proj),
      ...(proj && !c.restricted ? { projectKey: str(proj.key) } : {}), label: c.restricted ? restrictedLabel : proj ? nameOf(proj) : '', restricted: c.restricted,
      assignmentId: c.restricted ? null : c.assignmentId, assignmentVersion: c.restricted ? null : version(assignment),
      from: c.restricted ? null : (period?.from ?? null), to: c.restricted ? null : (period?.to ?? null),
    };
  });
  // OWN-D25: the working days of a month on which a wait of the project pauses an assignment (the engine leaves hidden projects out)
  const pauses = result.pauses.filter((p) => only === null || only.includes(p.key)).map((p) => {
    const proj = ctx.projects.get(p.projectId);
    return { rowKey: p.key, ym: ym(monthStart(p.monthIndex)), projectId: p.projectId, ...(proj ? { projectKey: str(proj.key) } : {}), label: proj ? nameOf(proj) : '', assignmentId: p.assignmentId, pausedDays: p.pausedDays, ...(p.doneDays === undefined ? {} : { doneDays: p.doneDays }), ...(p.awayDays === undefined ? {} : { awayDays: p.awayDays }) };
  });
  const data: Record<string, unknown> = {
    months: monthInfo(ctx, window), variant: result.variant, bands: [...ctx.settings.loadBands], rows: rowsOut, team: result.team, teamAvailableDays: result.teamAvailableDays,
    overAllocated: whole.overAllocated, ...(detail === 'matrix' ? {} : { contributions, pauses }),
    quarters: result.quarters, teamQ: result.teamQ, unownedProjectIds: result.unownedProjectIds.filter((id) => !ctx.hidden.has(id)),
  };
  return { data, meta: baseMeta(ctx, { ...windowMeta(ctx, window), variant: result.variant, ...filtersMeta({ ...filters, ...(persons ? { person: persons } : {}) }) }), rows: rowsOut };
}

// ---- plan.quarters (API 4.5) -----------------------------------------------------------------------------------------------------------

export function quarters(ctx: PlanContext, query: Query): Model {
  const window = windowOf(ctx, query.from as string | undefined, query.to as string | undefined);
  const filters = filtersOf(query, ROADMAP_FILTERS.filter((f) => f !== 'projectId'));
  const kept = resolveFilters(ctx, filters);
  const view = viewOfFilter(ctx, kept);
  const result = quarterView(ctx.snapshot, ctx.today, window, view);
  let tail = 0;
  const seen = new Set<string>();
  const data = {
    quarters: result.map((q) => ({
      quarter: q.quarter, start: monthStart(q.quarter.startMonth), end: monthEnd(q.quarter.endMonth), projectCount: q.projectCount,
      projects: q.projects.map((row) => {
        const p = project(ctx, row.projectId);
        if (row.status === 'Continues past the window' && !seen.has(row.projectId)) { seen.add(row.projectId); tail += 1; }
        return { projectId: row.projectId, version: p.version, key: str(p.key), title: nameOf(p), type: p.type, groupId: nullable(p.groupId), goalIds: arr(p.goalIds), schedule: scheduleOf(ctx, row.projectId), status: row.status, team: row.team, sizeText: row.sizeText, items: row.items.map((item) => withRefVersion(ctx, item)) };
      }),
    })),
    // P4 (OWN-D75): no start date, so in no quarter and with no dates (the schedule's own `start` would be today, a stand-in)
    noStart: quarterNoStart(ctx.snapshot, ctx.today, window, view).map((row) => {
      const p = project(ctx, row.projectId);
      return { projectId: row.projectId, version: p.version, key: str(p.key), title: nameOf(p), type: p.type, groupId: nullable(p.groupId), goalIds: arr(p.goalIds), missing: row.missing, team: row.team, sizeText: row.sizeText, items: row.items.map((item) => withRefVersion(ctx, item)) };
    }),
    tail: { projectsContinuingPastLastQuarter: 0 },
  };
  data.tail.projectsContinuingPastLastQuarter = tail;
  return { data, meta: baseMeta(ctx, { ...windowMeta(ctx, window), ...filtersMeta(filters) }) };
}

// ---- plan.dependencyTracker (API 4.6) ---------------------------------------------------------------------------------------------------

export function dependencyTrackerModel(ctx: PlanContext, query: Query): Model {
  const filters = filtersOf(query, ['goal', 'person', 'projectId']);
  const types = list(query.type);
  const states = list(query.state);
  const kept = resolveFilters(ctx, filters, { memberOwners: true });
  const full = trackerRowsOf(ctx, kept);
  let groups = full.groups;
  if (types) groups = groups.filter((g) => types.includes(g.type));
  if (states) groups = groups.filter((g) => states.includes(g.state));
  const counts = { rows: groups.reduce((n, g) => n + g.rows.length, 0), open: 0, overdue: 0, soon: 0, later: 0, nodate: 0, done: 0, noOwner: 0 };
  for (const g of groups) {
    counts[g.state] += 1;
    if (g.state !== 'done') { counts.open += 1; if (g.owners.length === 0) counts.noOwner += 1; }
  }
  return { data: trackerView(ctx, { ...full, groups, counts }), meta: baseMeta(ctx, filtersMeta(filters)) };
}

// ---- plan.events (API 4.7) ----------------------------------------------------------------------------------------------------------------

const EVENT_TYPES = ['deadline', 'milestone', 'window', 'ask', 'start', 'end'];
export function events(ctx: PlanContext, query: Query): Model {
  const window = windowOf(ctx, query.from as string | undefined, query.to as string | undefined);
  const filters = filtersOf(query, ROADMAP_FILTERS.filter((f) => f !== 'projectId'));
  const types = list(query.types);
  for (const type of types ?? []) if (!EVENT_TYPES.includes(type)) throw validationError([{ source: 'query', path: 'types', code: 'invalid_value', message: `types accepts ${EVENT_TYPES.join(', ')}.` }]);
  const kept = resolveFilters(ctx, filters);
  const found = extractEvents(ctx.snapshot, ctx.today, window, viewOfFilter(ctx, kept)).filter((event) => types === undefined || types.includes(event.type));
  return { data: found.map((event) => withRefVersion(ctx, event)), meta: baseMeta(ctx, { ...windowMeta(ctx, window), ...filtersMeta(filters) }) };
}

// ---- plan.scheduleNotes (API 4.8) -----------------------------------------------------------------------------------------------------------

export function scheduleNotesModel(ctx: PlanContext, query: Query): Model {
  const filters = filtersOf(query, ['goal', 'person', 'group', 'projectId']);
  const codes = list(query.code);
  const kept = resolveFilters(ctx, filters);
  let notes = keyedNotes(ctx, scheduleNotes(ctx.snapshot, ctx.today, viewOfFilter(ctx, kept)));
  if (codes) notes = notes.filter((n) => codes.includes(String(n.code)));
  const counts = { total: notes.length, byCode: byCode(notes.map((n) => String(n.code))) };
  const limit = query.limit === undefined ? 200 : Number(query.limit);
  const offset = typeof query.cursor === 'string' ? Number(Buffer.from(query.cursor, 'base64url').toString('utf8')) : 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw validationError([{ source: 'query', path: 'limit', code: 'invalid_value', message: 'limit is 1 to 500.' }]);
  if (!Number.isInteger(offset) || offset < 0) throw validationError([{ source: 'query', path: 'cursor', code: 'invalid_cursor', message: 'The cursor is not valid.' }]);
  const slice = notes.slice(offset, offset + limit);
  const hasMore = offset + limit < notes.length;
  return {
    data: { counts, notes: slice }, meta: baseMeta(ctx, filtersMeta(filters)),
    page: { limit, hasMore, nextCursor: hasMore ? Buffer.from(String(offset + limit)).toString('base64url') : null },
  };
}

// ---- plan.health (API 4.9) ---------------------------------------------------------------------------------------------------------------------

export function health(ctx: PlanContext, query: Query): Model {
  const window = windowOf(ctx, query.from as string | undefined, query.to as string | undefined);
  const filters = filtersOf(query, ['projectId']);
  const checks = list(query.check);
  const kept = resolveFilters(ctx, filters);
  const report = planHealth(ctx.snapshot, ctx.today, { ...rangeAsked(query, window), view: viewOfFilter(ctx, kept) });
  const known = report.checks.map((c) => c.id as string);
  for (const id of checks ?? []) if (!known.includes(id)) throw validationError([{ source: 'query', path: 'check', code: 'invalid_value', message: `check accepts ${known.join(', ')}.` }]);
  const per = query.itemsPerCheck === undefined ? null : Number(query.itemsPerCheck);
  if (per !== null && (!Number.isInteger(per) || per < 1 || per > 200)) throw validationError([{ source: 'query', path: 'itemsPerCheck', code: 'invalid_value', message: 'itemsPerCheck is 1 to 200.' }]);
  const shown = report.checks.filter((c) => checks === undefined || checks.includes(c.id)).map((c) => (per !== null ? { ...c, findings: c.findings.slice(0, per), findingCount: c.findings.length, ...(c.findings.length > per ? { truncated: true } : {}) } : c));
  const all = shown.flatMap((c) => (per !== null ? report.checks.find((x) => x.id === c.id)?.findings ?? [] : c.findings));
  const counts = { warning: all.filter((f) => f.severity === 'warning').length, info: all.filter((f) => f.severity === 'info').length };
  return { data: { today: report.today, window: report.window, checks: shown, counts, ok: counts.warning === 0 }, meta: baseMeta(ctx, windowMeta(ctx, window)) };
}

// ---- plan.goals, plan.projects, plan.project, plan.person (API 4.14) ------------------------------------------------------------------

export const GOALS_FILTERS = ['person', 'group', 'lifecycle', 'q'] as const;

/** The earliest upcoming milestone that has a date, entered or calculated (OWN-D80). */
function nextMilestoneOf(ctx: PlanContext, id: string): { milestone: PDoc; date: string; calculated: boolean } | null {
  const candidates = milestonesOf(ctx, id).filter((m) => m.kind === 'milestone' && m.status === 'upcoming').flatMap((milestone) => { const { date, calculated } = ctx.shown(milestone); return date === null ? [] : [{ milestone, date, calculated }]; });
  candidates.sort((a, b) => a.date.localeCompare(b.date) || Number(a.milestone.number ?? 0) - Number(b.milestone.number ?? 0) || (a.milestone._id < b.milestone._id ? -1 : 1));
  return candidates[0] ?? null;
}

export function goals(ctx: PlanContext, query: Query): Model {
  const filters = filtersOf(query, GOALS_FILTERS);
  const kept = resolveFilters(ctx, filters);
  // OWN-D24: Goals shows no group headings, so its lists are in start-date order
  const orderIndex = new Map(ctx.flatOrder.map((id, index) => [id, index]));
  const ids = (kept ?? inPlanIds(ctx)).filter((id) => inPlan(project(ctx, id) as never)).sort((a, b) => (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0));
  const item = (id: string): Record<string, unknown> => {
    const p = project(ctx, id);
    return { projectId: id, version: p.version, key: str(p.key), title: nameOf(p), displayName: nameOf(p), rank: p.rank, groupId: nullable(p.groupId), type: p.type, statusLabel: label(p), schedule: scheduleOf(ctx, id), summary: nullable(p.summary), brief: nullable(p.brief) };
  };
  const goalDocs = ctx.docs.goals.filter(isLive).sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0) || (a._id < b._id ? -1 : 1));
  const data = {
    goals: goalDocs.map((goal) => {
      const mine = ids.filter((id) => arr<string>(project(ctx, id).goalIds).includes(goal._id));
      let next: { id: string; milestone: PDoc; date: string; calculated: boolean } | null = null;
      for (const id of mine) {
        const found = nextMilestoneOf(ctx, id);
        if (!found) continue;
        const current = next?.milestone;
        const better = !next || !current || found.date < next.date
          || (found.date === next.date && (Number(found.milestone.number ?? 0) < Number(current.number ?? 0) || (found.milestone.number === current.number && (orderIndex.get(id) ?? 0) < (orderIndex.get(next?.id ?? '') ?? 0))));
        if (better) next = { id, ...found };
      }
      return {
        goalId: goal._id, version: goal.version, name: str(goal.name), outcome: nullable(goal.outcome), color: nullable(goal.color), sortOrder: Number(goal.sortOrder ?? 0), archived: goal.archived === true,
        projectCount: mine.length, sizeDays: mine.reduce((sum, id) => sum + (scheduleOf(ctx, id).sizeDays ?? 0), 0),
        atRisk: tally(mine, (id) => project(ctx, id).health !== 'on-track'),
        nextMilestone: next ? { projectId: next.id, milestoneId: next.milestone._id, version: next.milestone.version, number: Number(next.milestone.number), date: next.date, calculated: next.calculated, name: str(next.milestone.name) } : null,
        projects: mine.map(item),
      };
    }),
    noGoal: { projectCount: ids.filter((id) => arr(project(ctx, id).goalIds).length === 0).length, projects: ids.filter((id) => arr(project(ctx, id).goalIds).length === 0).map(item) },
  };
  return { data, meta: baseMeta(ctx, filtersMeta(filters)) };
}

export function projects(ctx: PlanContext, query: Query): Model {
  const window = windowOf(ctx, query.from as string | undefined, query.to as string | undefined);
  const filters = filtersOf(query, ROADMAP_FILTERS.filter((f) => f !== 'projectId'));
  const kept = resolveFilters(ctx, filters);
  const ids = ctx.order.filter((id) => !ctx.hidden.has(id) && (kept === null || kept.includes(id)));
  const notes = keyedNotes(ctx, scheduleNotes(ctx.snapshot, ctx.today, viewOfFilter(ctx, kept)));
  const tracker = trackerRowsOf(ctx, kept);
  const seenGroups = new Set<string>();
  let lastGroup: string | null = null; // the group of the row above; null at the top of the list (headingDue)
  const rows = ids.map((id) => {
    const p = project(ctx, id);
    const group = p.groupId ? str(p.groupId) : null;
    const heading = headingDue(group, lastGroup);
    lastGroup = group;
    seenGroups.add(group ?? '');
    const brief = project(ctx, id);
    void brief;
    const ms = milestonesOf(ctx, id);
    const tasks = tasksOf(ctx, id);
    const next = nextMilestoneOf(ctx, id);
    const people = peopleOnProject(ctx, id);
    return {
      id, version: p.version, updatedAt: p.updatedAt instanceof Date ? p.updatedAt.toISOString() : str(p.updatedAt), key: str(p.key), title: str(p.title), planTitle: nullable(p.planTitle), displayName: nameOf(p),
      rank: p.rank, groupId: nullable(p.groupId), groupName: group ? str(ctx.groups.get(group)?.name) : null, groupHeading: heading, type: p.type, lifecycle: p.lifecycle, health: p.health, statusLabel: label(p),
      visibility: p.visibility === 'restricted' ? 'restricted' : 'normal', goalIds: arr(p.goalIds), startDate: nullable(p.startDate), finishDate: nullable(p.finishDate), sizeDays: nullable(p.sizeDays),
      remainingDays: nullable(p.remainingDays), remainingAsOf: nullable(p.remainingAsOf), schedule: scheduleOf(ctx, id), summary: nullable(p.summary), tags: arr(p.tags),
      ...(ctx.redacts ? {} : { healthNote: nullable(p.healthNote) }), epic: typeof p.epic === 'string' ? p.epic : null, // OWN-D44
      who: people.map((x) => str(x.name)), people,
      counts: {
        milestones: tally(ms, (m) => m.kind === 'milestone'), deadlines: tally(ms, (m) => m.kind === 'deadline'), tasks: tasks.length, tasksDone: tally(tasks, (t) => t.status === 'done'),
        dependenciesOpen: tally(dependenciesOf(ctx, id), (d) => d.status === 'open'),
      },
      noteCount: notes.filter((n) => n.projectId === id).length,
      nextMilestone: next ? { id: next.milestone._id, version: next.milestone.version, number: Number(next.milestone.number), name: str(next.milestone.name), date: next.date, calculated: next.calculated } : null,
    };
  });
  void tracker;
  return { data: rows, meta: baseMeta(ctx, { ...windowMeta(ctx, window), ...filtersMeta(filters) }) };
}

/** UI-927: date order. A dated item sorts by its day, else its first month, else last; the engine's emission order (BR-EVENTS-4, deterministic) breaks ties, so the sort is stable. */
export function sortDatedItems<T extends { date: string | null; fromMonth: string | null }>(items: readonly T[]): T[] {
  const when = (item: T): string => item.date ?? item.fromMonth ?? '9999';
  return items.map((item, index) => ({ item, index })).sort((x, y) => (when(x.item) < when(y.item) ? -1 : when(x.item) > when(y.item) ? 1 : x.index - y.index)).map(({ item }) => item);
}

export function projectModel(ctx: PlanContext, ref: string): Model {
  const p = resolveProject(ctx, ref);
  const id = p._id;
  const planned = inPlan(p as never);
  const schedule = ctx.schedules[id] === undefined ? null : scheduleOf(ctx, id);
  const breakdown = sizeBreakdown(ctx.snapshot, ctx.today, id);
  const window = windowOf(ctx);
  const view = viewOfFilter(ctx, [id]);
  const tracker = planned ? trackerView(ctx, trackerRowsOf(ctx, [id])) : { groups: [] };
  const gantt = ganttMilestoneRows(ctx.snapshot, ctx.today, id, window, ctx.schedules);
  const tasks = tasksOf(ctx, id);
  const tasksByMilestone = new Map<string, string[]>();
  for (const task of tasks) if (task.milestoneId) tasksByMilestone.set(str(task.milestoneId), [...(tasksByMilestone.get(str(task.milestoneId)) ?? []), task._id]);
  const at = (doc: PDoc): string => (planned ? ctx.shown(doc).date : (doc.date as string | null)) ?? '9999'; // OWN-D80
  const milestones = milestonesOf(ctx, id).sort((a, b) => at(a).localeCompare(at(b)) || Number(a.number ?? 0) - Number(b.number ?? 0) || (a._id < b._id ? -1 : 1));
  const m = (milestoneId: string): PDoc => ctx.milestones.get(milestoneId) as PDoc;
  const taskEnds = milestoneTaskEnds(ctx.snapshot, ctx.today, id);
  const plannedDates = milestonePlannedDates(ctx.snapshot, ctx.today, id);
  const data = {
    project: wire(ctx, 'projects', p, ctx.input.access.channel === 'api' || ctx.input.access.channel === 'mcp' ? ['deletedPreviousRank', 'restrictedTo'] : ['deletedPreviousRank']),
    schedule,
    people: assignmentsOf(ctx, id).map((a) => {
      const row = breakdown?.assignments.find((x) => x.assignmentId === a._id);
      return {
        personId: str(a.personId), name: peopleName(ctx, a.personId), kind: kindOf(ctx, a.personId), assignmentId: a._id, assignmentVersion: a.version, allocationPercent: nullable(a.allocationPercent), availability: row?.availabilitySet ? row.availability : null,
        role: nullable(a.role), effectivePeriod: schedule ? effectivePeriod(p as never, schedule) : null,
      };
    }),
    // OWN-D62: `taskEnd` is the day the milestone's tasks finish at the project's rate (null: nothing to place it by, or a deadline);
    // OWN-D95: `plannedDate` is the date a milestone with no entered date is read at: `taskEnd`, and a date too when its tasks are all done or it has none
    milestones: milestones.map((doc) => ({ ...wire(ctx, 'milestones', doc), statusLabel: milestoneStatusLabel({ kind: str(doc.kind), status: str(doc.status) }), taskIds: tasksByMilestone.get(doc._id) ?? [], taskEnd: planned ? (taskEnds[doc._id] ?? null) : null, plannedDate: planned ? (plannedDates[doc._id] ?? null) : null })),
    deadlines: gantt.deadlines.map((d) => ({ ...d, id: d.milestoneId, version: m(d.milestoneId).version })),
    tasks: tasks.map((task) => wire(ctx, 'tasks', task)),
    dependencies: tracker.groups ? (tracker.groups as { rows: Record<string, unknown>[] }[]).flatMap((g) => g.rows) : [],
    datedItems: planned ? sortDatedItems(extractEvents(ctx.snapshot, ctx.today, window, view)).map((event) => withRefVersion(ctx, event)) : [],
    // only this project's notes: person-level notes (projectId null) belong to plan.person and plan.scheduleNotes (R1PG-SI-1)
    scheduleNotes: planned ? keyedNotes(ctx, scheduleNotes(ctx.snapshot, ctx.today, view).filter((note) => note.projectId === id)).map(({ projectKey: _k, date: _d, ...note }) => { void _k; void _d; return note; }) : [],
  };
  return { data, meta: baseMeta(ctx) };
}

export function personModel(ctx: PlanContext, personId: string, query: Query): Model {
  const person = ctx.docs.people.find((doc) => doc._id === personId && isLive(doc));
  if (!person) throw new DomainError('not_found', { detail: 'No such resource.' });
  const include = new Set(list(query.include) ?? ['capacity', 'assignments', 'load']);
  for (const name of include) if (!['capacity', 'assignments', 'load'].includes(name)) throw validationError([{ source: 'query', path: 'include', code: 'invalid_value', message: 'include accepts capacity, assignments and load.' }]);
  const loaded = loadModel(ctx, query, { personId }); // owner 2026-12-30: the months `plan.load` reads for the same `from` and `to` (was six months), so the peak and the over months agree
  const loadData = loaded.data as { rows: Record<string, unknown>[]; contributions?: Record<string, unknown>[]; pauses?: Record<string, unknown>[] };
  const isToken = ctx.input.access.channel === 'api' || ctx.input.access.channel === 'mcp';
  const mine = ctx.docs.assignments.filter((a) => a.personId === personId && !ctx.hidden.has(str(a.projectId)) && isLive(project(ctx, str(a.projectId)) ?? { deletedAt: 1 })).sort(byOrderThenId);
  const data: Record<string, unknown> = {
    person: wire(ctx, 'people', person, isToken || ctx.redacts ? ['email'] : []),
    ...(include.has('capacity') ? { capacity: arr(person.capacity) } : {}),
    ...(include.has('assignments') ? {
      assignments: mine.map((a) => {
        const p = project(ctx, str(a.projectId));
        const schedule = ctx.schedules[p._id];
        return { assignmentId: a._id, assignmentVersion: a.version, projectId: p._id, projectKey: str(p.key), title: nameOf(p), allocationPercent: nullable(a.allocationPercent), role: nullable(a.role), effectivePeriod: schedule ? effectivePeriod(p as never, schedule) : null };
      }),
      // OWN-D37: a person owns no milestones (the member `milestones` is gone)
      dependenciesOwned: (trackerRowsOf(ctx, null).groups.flatMap((g) => g.rows.map((row) => ({ row, state: g.state })))).flatMap(({ row, state }) => {
        const dep = ctx.dependencies.get(row.dependencyId);
        return dep && dep.ownerId === personId ? [{ dependencyId: dep._id, dependencyVersion: dep.version, title: str(dep.title), need: row.need, needCalculated: row.needCalculated, state }] : [];
      }),
    } : {}),
    ...(include.has('load') ? { load: { ...(loadData.rows[0] ?? emptyRow(ctx, person)), contributions: loadData.contributions ?? [], pauses: loadData.pauses ?? [] } } : {}),
  };
  return { data, meta: loaded.meta };
}

/** UC-16: the capacity on today as a percentage (null: not set), as the engine's load row gives it. */
function capacityPercentToday(ctx: PlanContext, person: PDoc): number | null {
  const now = capacityAt({ capacity: (person.capacity ?? []) as never }, ctx.today);
  return now === null ? null : Math.round(now * 1000) / 10;
}
function emptyRow(ctx: PlanContext, person: PDoc): Record<string, unknown> {
  return { key: person._id, personId: person._id, personVersion: person.version, name: str(person.name), kind: str(person.kind), allocated: [], workDays: [], availableDays: [], availability: [], assigned: [], over: [], band: [], cell: [], peakAllocated: 0, overMonths: [], qAllocated: [], qBand: [], qCell: [], qOver: [], availabilityToday: capacityPercentToday(ctx, person), availabilityChanges: [] };
}
