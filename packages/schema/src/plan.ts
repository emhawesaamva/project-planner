// The `plan.*` read-model shapes (API section 4, API-094..106, API-174, API-180, API-186). The calculated members carry exactly the
// engine's fields, unrenamed (Part 5 section 4); members the service adds are marked † in the specification. These schemas
// describe the responses for OpenAPI and the generated client; the handlers build them from the engine's results.
import { z } from 'zod';
import { PlanDate } from './primitives.ts';

const Id = z.string();
const num = z.number();
const NullNum = z.number().nullable();
const Date_ = PlanDate;
const NullDate = PlanDate.nullable();
const Size = z.enum(['XS', 'S', 'M', 'L', 'XL']);
const Missing = z.enum(['start', 'size', 'allocation']);
const Lifecycle = z.enum(['proposed', 'active', 'paused', 'complete', 'deferred', 'cancelled']);
const Health = z.enum(['on-track', 'at-risk', 'off-track']);

/** Part 4 BR-FINISH-10 / API-186: every member of a project item that is a work or event project. */
export const ProjectScheduleView = z.strictObject({
  start: Date_,
  finish: NullDate,
  finishSource: z.enum(['calculated', 'entered', 'actual']),
  state: z.enum(['scheduled', 'unscheduled', 'beyond-horizon']),
  missing: z.array(Missing),
  driver: z.enum(['effort', 'milestone', 'wait']).nullable(),
  effortFinish: NullDate,
  lastMilestoneDate: NullDate,
  lastMilestoneId: Id.nullable(),
  lastWaitEnd: NullDate,
  waitDays: z.int(),
  anchor: NullDate,
  sizeDays: NullNum,
  sizeSource: z.enum(['tasks', 'entered', 'none']),
  sizeBand: Size.nullable(),
  remainingDays: NullNum,
  doneDays: NullNum,
  ratePerDay: NullNum,
  durationWorkingDays: z.int().nullable(),
  governingDeadline: z.strictObject({ milestoneId: Id, date: Date_, type: z.enum(['hard', 'soft']).nullable() }).nullable(),
});

export const MonthInfo = z.strictObject({
  ym: z.string(), index: z.int(), label: z.string(), start: Date_, end: Date_, weekdays: z.int(), fiscalYear: z.int(), fiscalQuarter: z.int().min(1).max(4), fiscalLabel: z.string(),
});

/** API-094. */
export const PlanMeta = z.looseObject({
  today: Date_,
  asOf: NullDate,
  audience: z.enum(['internal', 'presentation']),
  generatedAt: z.string(),
  window: z.strictObject({ from: Date_, to: Date_, months: z.array(MonthInfo) }).optional(),
  variant: z.enum(['low', 'mid', 'high']).optional(),
  filters: z.looseObject({}).optional(),
  redacted: z.array(z.string()).optional(),
  labels: z.record(z.string(), z.string()).optional(),
  truncated: z.array(z.string()).optional(),
  defaulted: z.array(z.strictObject({ field: z.string(), value: z.unknown() })).optional(),
  engineVersion: z.string(),
});

const ProjectRef = z.strictObject({ projectId: Id, version: z.int(), key: z.string(), title: z.string() });
const Item = z.looseObject({}); // an engine item whose every member the engine defines (Part 4); carried through unrenamed
const TrackerCounts = z.strictObject({ rows: z.int(), open: z.int(), overdue: z.int(), soon: z.int(), later: z.int(), nodate: z.int(), done: z.int(), noOwner: z.int() });
const HealthCounts = z.strictObject({ warning: z.int(), info: z.int() });
const ScheduleNoteView = z.strictObject({ code: z.string(), projectId: Id.nullable(), personId: Id.nullable(), milestoneId: Id.nullable(), text: z.string(), params: z.record(z.string(), z.union([z.string(), z.number()])) });
export const PlanEventView = z.looseObject({
  type: z.enum(['deadline', 'milestone', 'window', 'ask', 'start', 'end']), level: z.enum(['day', 'month']), date: NullDate, end: NullDate, fromMonth: z.string().nullable(), toMonth: z.string().nullable(),
  projectId: Id.nullable(), projectIds: z.array(Id).optional(), refType: z.enum(['projects', 'milestones', 'dependencies', 'events']), refId: Id, label: z.string(), detail: z.string().nullable(), source: z.string(), refVersion: z.int().nullable(),
  /** OWN-D80: true when `date` is worked out from the tasks (a milestone with no entered date); absent otherwise. */
  calculated: z.boolean().optional(),
});
const HealthFindingView = z.strictObject({ code: z.string(), severity: z.enum(['warning', 'info']), projectId: Id.nullable(), entity: z.string().nullable(), entityId: Id.nullable(), message: z.string(), params: z.record(z.string(), z.unknown()) });
const HealthCheckView = z.strictObject({ id: z.string(), label: z.string(), status: z.enum(['pass', 'fail', 'info']), findings: z.array(HealthFindingView), findingCount: z.int().optional(), truncated: z.boolean().optional() });

// ---- plan.summary (API 4.2) -------------------------------------------------------------------------------------------
export const PlanSummaryView = z.strictObject({
  version: z.string(),
  counts: z.strictObject({
    projectsInPlan: z.int(),
    byLifecycle: z.strictObject({ proposed: z.int(), active: z.int(), paused: z.int() }),
    byHealth: z.strictObject({ 'on-track': z.int(), 'at-risk': z.int(), 'off-track': z.int() }),
    schedules: z.strictObject({ scheduled: z.int(), unscheduled: z.int(), beyondHorizon: z.int() }),
    notInPlan: z.strictObject({ complete: z.int(), deferred: z.int(), cancelled: z.int() }),
    people: z.strictObject({ team: z.int(), placeholder: z.int() }),
    milestones: z.strictObject({ total: z.int(), upcoming: z.int(), done: z.int(), deadlines: z.int(), withoutDate: z.int() }),
    tasks: z.strictObject({ total: z.int(), notStarted: z.int(), inProgress: z.int(), done: z.int(), unsized: z.int() }),
    assignments: z.strictObject({ total: z.int(), withAllocation: z.int(), noAllocation: z.int() }),
    datedItems: z.int(),
  }),
  order: z.array(z.strictObject({ rank: z.int().nullable(), projectId: Id, version: z.int(), key: z.string(), title: z.string(), type: z.enum(['work', 'event']), groupId: Id.nullable(), groupName: z.string().nullable(), schedule: ProjectScheduleView })),
  groups: z.array(z.strictObject({ groupId: Id, name: z.string(), projectCount: z.int() })),
  gaps: z.strictObject({ noOneAssigned: z.array(ProjectRef), noTasks: z.array(ProjectRef), noEpic: z.array(ProjectRef) }), // OWN-D44: was noExternalRef
  load: z.strictObject({
    months: z.array(z.string()),
    team: z.array(num),
    overAllocatedPeople: z.array(z.strictObject({ key: Id, name: z.string(), peak: num, months: z.array(z.strictObject({ ym: z.string(), allocated: num })) })),
    peakTeamWork: z.strictObject({ ym: z.string(), workDays: num }),
  }),
  dependencies: TrackerCounts.extend({
    soonDays: z.int(),
    soonUntil: Date_,
    overdueGroups: z.array(z.strictObject({ key: z.string(), name: z.string(), type: z.string(), need: NullDate, needCalculated: z.boolean(), owners: z.array(z.string()) })),
    soonGroups: z.array(z.strictObject({ key: z.string(), name: z.string(), type: z.string(), need: NullDate, needCalculated: z.boolean(), owners: z.array(z.string()) })),
  }),
  scheduleNotes: z.strictObject({ count: z.int(), byCode: z.record(z.string(), z.int()) }),
  health: z.strictObject({ ok: z.boolean(), counts: HealthCounts, checks: z.array(z.strictObject({ id: z.string(), label: z.string(), status: z.enum(['pass', 'fail', 'info']), findingCount: z.int() })) }),
  warnings: z.array(z.looseObject({})),
  needsDecision: z.strictObject({ openProposals: z.int() }).optional(),
  overdueMilestones: z.int(),
  overAllocated: z.strictObject({ people: z.int(), months: z.int() }),
  feedCursor: z.string(),
  window: z.strictObject({ from: z.string(), to: z.string(), firstMonthLabel: z.string(), lastMonthLabel: z.string() }),
});

// ---- plan.roadmap (API 4.3) ---------------------------------------------------------------------------------------------
const RoadmapMilestone = z.strictObject({
  milestoneId: Id, id: Id, version: z.int(), number: z.int(), name: z.string(), date: NullDate, plannedDate: NullDate, status: z.string(), statusLabel: z.string(), // OWN-D80: `x` and `state` are at `date`, else at `plannedDate`
  taskIds: z.array(Id), state: z.enum(['done', 'late', 'open']), x: NullNum,
});
const RoadmapDeadline = z.strictObject({ milestoneId: Id, id: Id, version: z.int(), name: z.string(), date: Date_, x: num, type: z.enum(['hard', 'soft']).nullable(), status: z.enum(['upcoming', 'done']), governing: z.boolean() });
const PersonOnProject = z.strictObject({ personId: Id, name: z.string(), kind: z.string(), assignmentId: Id, assignmentVersion: z.int(), allocationPercent: NullNum });
const EntityRef = z.strictObject({ type: z.enum(['milestones', 'projects', 'people']), id: Id, version: z.int() });
const NoteOfProject = z.strictObject({ key: z.string(), code: z.string(), milestoneId: Id.nullable(), text: z.string(), entity: EntityRef });
const RoadmapDependency = z.strictObject({
  id: Id, version: z.int(), type: z.string(), title: z.string(), status: z.string(), milestoneId: Id.nullable(),
  target: z.strictObject({ projectId: Id.nullable(), milestoneId: Id.nullable(), restricted: z.literal(true).optional(), archived: z.literal(true).optional() }).nullable(), // OWN-D148: `archived` for a target that is archived
  need: NullDate, state: z.string(), landsLate: z.boolean(), notes: z.array(z.string()), close: z.string(),
});
/** OWN-D25: one wait of the project as the Roadmap draws it: `left` and `width` are percentages of the window, as the bar's are. */
const RoadmapWait = z.strictObject({
  waitId: Id, id: Id, version: z.int(), name: z.string(), startDate: Date_, days: z.int(), firstDay: Date_, endDate: Date_, left: num, width: num, startsBeforeWindow: z.boolean(), endsAfterWindow: z.boolean(),
});
export const RoadmapProject = z.strictObject({
  projectId: Id, id: Id, version: z.int(), empty: z.boolean(), milestonesOutsideRange: z.int(), key: z.string(), title: z.string(), displayName: z.string(), rank: z.int().nullable(), groupId: Id.nullable(),
  type: z.enum(['work', 'event']), lifecycle: z.string(), health: z.string(), statusLabel: z.string(), goalIds: z.array(Id), schedule: ProjectScheduleView,
  geometry: z.strictObject({
    left: num, width: num, startsBeforeWindow: z.boolean(), endsAfterWindow: z.boolean(), openEnded: z.boolean(), outsideWindow: z.boolean(), unscheduled: z.boolean(), missing: z.array(Missing),
    deadlineMarks: z.array(z.strictObject({ milestoneId: Id, date: Date_, x: num, type: z.enum(['hard', 'soft']).nullable(), governing: z.boolean() })),
  }),
  people: z.array(PersonOnProject),
  waits: z.array(RoadmapWait),
  milestones: z.array(RoadmapMilestone),
  deadlines: z.array(RoadmapDeadline),
  dependencies: z.array(RoadmapDependency),
  notes: z.array(NoteOfProject),
  noteCount: z.int(),
  /** OWN-D44: the project's Jira epic key (was the `externalRefs` list). */
  epic: z.string().nullable(),
});
export const RoadmapView = z.strictObject({
  today: Date_,
  months: z.array(MonthInfo),
  rows: z.array(z.union([z.strictObject({ type: z.literal('group'), groupId: Id.nullable(), name: z.string(), projectCount: z.int() }), z.strictObject({ type: z.literal('project'), project: RoadmapProject })])),
  events: z.array(z.strictObject({ id: Id, version: z.int(), name: z.string(), kind: z.string(), start: Date_, finish: Date_, scope: z.string(), projectIds: z.array(Id), blocksMilestones: z.boolean() })),
  datedItems: z.array(PlanEventView).optional(),
});

// ---- plan.load (API 4.4) ----------------------------------------------------------------------------------------------------
const Quarter = z.strictObject({ index: z.int(), startMonth: z.int(), endMonth: z.int(), quarter: z.int().min(1).max(4), fiscalYear: z.int(), label: z.string(), range: z.string() });
/** BR-LOAD-9 (OWN-D72: `under` added): a colour range of the load table; over-allocation is `over`, never the band; a project manager's cells are all `light` (OWN-D73). */
const BandName = z.enum(['none', 'light', 'under', 'full', 'heavy', 'over', 'critical']);
export const LoadModelRow = z.strictObject({
  key: Id, personId: Id, personVersion: z.int(), name: z.string(), kind: z.string(),
  allocated: z.array(num), workDays: z.array(num), availableDays: z.array(num), availability: z.array(NullNum), assigned: z.array(z.boolean()), over: z.array(z.boolean()), band: z.array(BandName), cell: z.array(z.string()),
  allocatedAll: z.array(num).optional(), // with a project filter: the person's whole load, which `band` and `over` are of; `allocated` counts the kept projects only
  peakAllocated: num, overMonths: z.array(z.string()), qAllocated: z.array(num), qBand: z.array(BandName), qCell: z.array(z.string()), qOver: z.array(z.boolean()),
  // UC-16 (OWN-D63): capacity on today, and per month the capacity rows that start inside it
  availabilityToday: NullNum, availabilityChanges: z.array(z.array(z.strictObject({ from: PlanDate, percent: NullNum }))),
});
export const LoadCellContribution = z.strictObject({
  rowKey: Id, ym: z.string(), projectId: Id.nullable(), projectVersion: z.int().nullable(), projectKey: z.string().optional(), label: z.string(), restricted: z.boolean(),
  assignmentId: Id.nullable(), assignmentVersion: z.int().nullable(), allocationPercent: NullNum, activeDays: NullNum, weekdays: z.int(), availableWeekdays: z.int(), allocated: num, workDays: num, from: NullDate, to: NullDate,
  // owner 2026-12-30: `weekdays` are the month's working days, `availableWeekdays` those with the person's capacity above 0: `allocated` is divided by them
  noSchedule: z.boolean(), // the project has no End date: unscheduled adds no load (zeros, OWN-D97); beyond the horizon is counted with no end
});
export const LoadPause = z.strictObject({ rowKey: Id, ym: z.string(), projectId: Id, projectKey: z.string().optional(), label: z.string(), assignmentId: Id.nullable(), pausedDays: z.int(), doneDays: z.int().optional(), awayDays: z.int().optional() }); // awayDays: those of `pausedDays` on which the person is not available; doneDays: the others of them after the project's work is done
/**
 * Owner 2026-12-30: the difference between `plan.load` now and after a change, over the default window: only the cells whose lines or pauses differ. `lines` are those that are
 * new or have other figures and `gone` the assignments whose line is no longer there; `pauses` and `pausesGone` say the same of the pauses. Anything else is as in `plan.load`. Each project is named once.
 */
export const LoadAfter = z.strictObject({
  projects: z.array(z.strictObject({ projectId: Id.nullable(), projectKey: z.string().optional(), label: z.string() })), // null: the work of projects the reader may not see
  cells: z.array(z.strictObject({
    rowKey: Id, ym: z.string(), weekdays: z.int(), availableWeekdays: z.int(), allocated: num, workDays: num, availableDays: num, assigned: z.boolean(), over: z.boolean(),
    lines: z.array(z.strictObject({ assignmentId: Id.nullable(), projectId: Id.nullable(), allocationPercent: NullNum, activeDays: NullNum, allocated: num, workDays: num, noSchedule: z.boolean() })),
    pauses: z.array(z.strictObject({ assignmentId: Id.nullable(), projectId: Id, pausedDays: z.int(), doneDays: z.int().optional(), awayDays: z.int().optional() })),
    gone: z.array(Id.nullable()), pausesGone: z.array(Id.nullable()),
  })),
});
export const LoadView = z.strictObject({
  months: z.array(MonthInfo), variant: z.enum(['low', 'mid', 'high']), bands: z.array(num), rows: z.array(LoadModelRow), team: z.array(num), teamAvailableDays: z.array(num),
  overAllocated: z.array(Id), contributions: z.array(LoadCellContribution).optional(), pauses: z.array(LoadPause).optional(), quarters: z.array(Quarter), teamQ: z.array(num), unownedProjectIds: z.array(Id),
});

// ---- plan.quarters (API 4.5) ------------------------------------------------------------------------------------------------
export const QuartersView = z.strictObject({
  quarters: z.array(z.strictObject({
    quarter: Quarter, start: Date_, end: Date_, projectCount: z.int(),
    projects: z.array(z.strictObject({
      projectId: Id, version: z.int(), key: z.string(), title: z.string(), type: z.enum(['work', 'event']), groupId: Id.nullable(), goalIds: z.array(Id), schedule: ProjectScheduleView,
      status: z.string(), team: z.string(), sizeText: z.string(), items: z.array(PlanEventView),
    })),
  })),
  // P4 (OWN-D75): the projects with no start date, each once; they are in no quarter and carry no dates
  noStart: z.array(z.strictObject({
    projectId: Id, version: z.int(), key: z.string(), title: z.string(), type: z.enum(['work', 'event']), groupId: Id.nullable(), goalIds: z.array(Id),
    missing: z.array(Missing), team: z.string(), sizeText: z.string(), items: z.array(PlanEventView),
  })),
  tail: z.strictObject({ projectsContinuingPastLastQuarter: z.int() }),
});

// ---- plan.dependencyTracker (API 4.6), events (4.7), scheduleNotes (4.8), health (4.9) -------------------------------------------
export const DependencyTrackerView = z.strictObject({
  today: Date_,
  soonUntil: Date_,
  groups: z.array(z.strictObject({
    key: z.string(), name: z.string(), type: z.string(), state: z.enum(['overdue', 'soon', 'later', 'nodate', 'done']), need: NullDate, needCalculated: z.boolean(), firstDependencyId: Id.nullable(), owners: z.array(z.string()), ownerFrom: z.string(),
    rows: z.array(z.strictObject({
      dependencyId: Id, projectId: Id, milestoneId: Id.nullable(), need: NullDate, needFrom: z.string(), needCalculated: z.boolean(), owner: z.string(), ownerFrom: z.string(), notes: z.array(z.string()), close: z.string(), landsLate: z.boolean(),
      dependencyVersion: z.int(), projectKey: z.string(), projectTitle: z.string(), milestoneNumber: z.int().nullable(), windowFinish: NullDate, status: z.enum(['open', 'conflict']),
    })),
  })),
  counts: TrackerCounts,
});
export const PlanEventsView = z.array(PlanEventView);
export const ScheduleNotesView = z.strictObject({
  counts: z.strictObject({ total: z.int(), byCode: z.record(z.string(), z.int()) }),
  notes: z.array(ScheduleNoteView.extend({ key: z.string(), projectKey: z.string().nullable(), entity: EntityRef.extend({ name: z.string() }), date: NullDate, calculated: z.boolean() })), // OWN-D80: `date` is calculated, not entered
});
export const HealthView = z.strictObject({ today: Date_, window: z.strictObject({ from: Date_, to: Date_ }), checks: z.array(HealthCheckView), counts: HealthCounts, ok: z.boolean() });

// ---- plan.sizing (API 4.10) ----------------------------------------------------------------------------------------------------
export const SizingView = z.strictObject({
  projectId: Id, projectVersion: z.int(), type: z.enum(['work', 'event']), lifecycle: z.string(),
  closure: z.looseObject({}).nullable(),
  schedule: ProjectScheduleView.nullable(),
  referenceDay: NullDate, rateChangesOn: NullDate, enteredSizeDays: NullNum, enteredRemainingDays: NullNum, remainingAsOf: NullDate, taskSum: NullNum,
  tasks: z.array(z.strictObject({ taskId: Id, taskVersion: z.int(), name: z.string(), effortDays: NullNum, done: z.boolean(), counted: z.boolean() })),
  waits: z.array(z.strictObject({ waitId: Id, waitVersion: z.int(), name: z.string(), startDate: Date_, days: z.int(), firstDay: Date_, endDate: Date_ })),
  assignments: z.array(z.strictObject({
    assignmentId: Id, assignmentVersion: z.int(), personId: Id.nullable(), name: z.string(), kind: z.string(), allocationPercent: NullNum, availability: num, availabilitySet: z.boolean(), ratePerDay: num, activeOnAnchor: z.boolean(),
  })),
  missing: z.array(Missing),
  bands: z.array(z.strictObject({ size: Size, maxDays: NullNum })),
  /** OWN-D62: the project's milestones in number order with `taskEnd`, the working day the tasks that lead to each finish at the project's rate (null: it cannot be placed), and `plannedDate` (OWN-D95), the forecast a milestone with `date` null is read at. */
  milestones: z.array(z.strictObject({ milestoneId: Id, milestoneVersion: z.int(), number: z.int().nullable(), name: z.string(), date: NullDate, status: z.string(), taskEnd: NullDate, plannedDate: NullDate })),
});

// ---- plan.finishBy (API 4.11, OWN-D145) -------------------------------------------------------------------------------------
const NotPossible = z.strictObject({ possible: z.literal(false), reason: z.enum(['held', 'no_work_left', 'no_days', 'no_capacity', 'counts_from_today', 'before_today']) });
/** What would it take for one work project to finish by `date`? Three answers, each enough on its own; all three are null when it already does. */
export const FinishByView = z.strictObject({
  projectId: Id, projectVersion: z.int(), date: Date_, finish: NullDate, already: z.boolean(), startDate: Date_, anchor: Date_, remainingDays: num, sizeDays: num, sizeSource: z.enum(['tasks', 'entered']),
  heldBy: z.array(z.strictObject({ kind: z.enum(['milestone', 'wait']), id: Id, name: z.string(), date: Date_ })),
  morePeople: z.union([z.strictObject({ possible: z.literal(true), peopleNow: num, peopleNeeded: num, allocationNow: num, allocationNeeded: num, withinLimit: z.boolean(), finish: Date_, peopleFirstDay: num, overNow: z.array(z.strictObject({ personId: Id, name: z.string() })) }), NotPossible]).nullable(),
  lessScope: z.union([z.strictObject({ possible: z.literal(true), remainingDays: num, cutDays: num, sizeDays: num, finish: Date_ }), NotPossible]).nullable(),
  earlierStart: z.union([z.strictObject({ possible: z.literal(true), startDate: Date_, finish: Date_ }), NotPossible]).nullable(),
});

// ---- plan.goals, plan.projects, plan.project, plan.person (API 4.14) -------------------------------------------------------------------
const GoalProject = z.strictObject({ projectId: Id, version: z.int(), key: z.string(), title: z.string(), displayName: z.string(), rank: z.int().nullable(), groupId: Id.nullable(), type: z.enum(['work', 'event']), statusLabel: z.string(), schedule: ProjectScheduleView, summary: z.string().nullable(), brief: z.string().nullable() });
export const GoalsView = z.strictObject({
  goals: z.array(z.strictObject({
    goalId: Id, version: z.int(), name: z.string(), outcome: z.string().nullable(), color: z.string().nullable(), sortOrder: z.int(), archived: z.boolean(), projectCount: z.int(), sizeDays: num, atRisk: z.int(),
    nextMilestone: z.strictObject({ projectId: Id, milestoneId: Id, version: z.int(), number: z.int(), date: Date_, calculated: z.boolean(), name: z.string() }).nullable(), projects: z.array(GoalProject),
  })),
  noGoal: z.strictObject({ projectCount: z.int(), projects: z.array(GoalProject) }),
});
export const PlanProjectRow = z.strictObject({
  id: Id, version: z.int(), updatedAt: z.string(), key: z.string(), title: z.string(), planTitle: z.string().nullable(), displayName: z.string(), rank: z.int().nullable(), groupId: Id.nullable(), groupName: z.string().nullable(), groupHeading: z.boolean(),
  type: z.enum(['work', 'event']), lifecycle: Lifecycle, health: Health, statusLabel: z.string(), visibility: z.enum(['normal', 'restricted']), goalIds: z.array(Id),
  startDate: NullDate, finishDate: NullDate, sizeDays: NullNum, remainingDays: NullNum, remainingAsOf: NullDate, schedule: ProjectScheduleView, summary: z.string().nullable(), tags: z.array(z.string()), healthNote: z.string().nullable().optional(),
  /** OWN-D44: the project's Jira epic key (was the `externalRefs` list). */
  epic: z.string().nullable(),
  who: z.array(z.string()), people: z.array(PersonOnProject),
  counts: z.strictObject({ milestones: z.int(), deadlines: z.int(), tasks: z.int(), tasksDone: z.int(), dependenciesOpen: z.int() }),
  noteCount: z.int(), nextMilestone: z.strictObject({ id: Id, version: z.int(), number: z.int(), name: z.string(), date: Date_, calculated: z.boolean() }).nullable(),
});
export const PlanProjectsView = z.array(PlanProjectRow);
export const PlanProjectView = z.strictObject({
  project: z.looseObject({ id: Id, version: z.int() }),
  schedule: ProjectScheduleView.nullable(),
  people: z.array(z.strictObject({
    personId: Id, name: z.string(), kind: z.string(), assignmentId: Id, assignmentVersion: z.int(), allocationPercent: NullNum, availability: NullNum, role: z.string().nullable(),
    effectivePeriod: z.strictObject({ from: Date_, to: NullDate }).nullable(),
  })),
  /** OWN-D62: `taskEnd` is the working day on which the tasks that lead to the milestone finish at the project's rate; null when there is nothing to place it by. `plannedDate` (OWN-D95): the forecast a milestone with `date` null is read at: `taskEnd`, and a date too when its tasks are all done or it has none. */
  milestones: z.array(z.looseObject({ id: Id, version: z.int(), statusLabel: z.string(), taskIds: z.array(Id), taskEnd: NullDate, plannedDate: NullDate })),
  deadlines: z.array(RoadmapDeadline),
  tasks: z.array(z.looseObject({ id: Id, version: z.int(), milestoneId: Id.nullable() })),
  dependencies: z.array(Item),
  datedItems: z.array(PlanEventView),
  scheduleNotes: z.array(ScheduleNoteView.extend({ key: z.string(), entity: EntityRef.extend({ name: z.string() }) })),
});
export const PlanPersonView = z.strictObject({
  person: z.looseObject({ id: Id, version: z.int() }),
  capacity: z.array(z.looseObject({})).optional(),
  assignments: z.array(z.strictObject({ assignmentId: Id, assignmentVersion: z.int(), projectId: Id, projectKey: z.string(), title: z.string(), allocationPercent: NullNum, role: z.string().nullable(), effectivePeriod: z.strictObject({ from: Date_, to: NullDate }).nullable() })).optional(),
  load: LoadModelRow.extend({ contributions: z.array(LoadCellContribution), pauses: z.array(LoadPause).optional() }).optional(),
  dependenciesOwned: z.array(z.strictObject({ dependencyId: Id, dependencyVersion: z.int(), title: z.string(), need: NullDate, needCalculated: z.boolean(), state: z.string() })).optional(),
});

/** `meta.loadImpact` and `ChangePreviewImpact.load` (API-141, API-183). */
export const LoadImpact = z.strictObject({
  /** The months compared: from the month of today to the last one in which anyone has load, before or after the change; at least the default window (owner 2026-12-30). */
  months: z.array(z.string()),
  /**
   * `over*` (R3-WHATIF): the person is over-allocated in that month (`over[]` of `plan.load`: above 110 %, never a project manager). `availableDaysAfter`
   * (OWN-D150 h): the days the person has for project work in the month after the change, working days x capacity (`availableDays[]` of `plan.load`); 0 reads "not available".
   * A cell in which the person becomes or stops being over-allocated is listed also when its figure stays (owner 2026-12-30): someone who becomes a project manager.
   */
  changedCells: z.array(z.strictObject({ rowKey: Id, personId: Id, name: z.string(), ym: z.string(), before: num, after: num, delta: num, bandBefore: BandName, bandAfter: BandName, overBefore: z.boolean(), overAfter: z.boolean(), availableDaysAfter: num })),
  overAllocatedBefore: z.array(Id),
  overAllocatedAfter: z.array(Id),
});

const NoteRef = z.strictObject({ key: z.string(), code: z.string(), projectId: Id.nullable(), projectKey: z.string().nullable(), milestoneId: Id.nullable(), text: z.string() });
/** API-141 `ChangePreviewImpact`: the engine's before and after of a dry run. */
export const ChangePreviewImpact = z.strictObject({
  /**
   * OWN-D169: `hadSchedule` and `hasSchedule` say whether the project had a schedule before the change and has one after it. False: it lacks a start date, a
   * size or people who can work on it (or is not in the plan), and the date on that side only stands in for an End date (the start, the last dated milestone
   * or today): it is not an End date and must not be told as one. A project that gets or loses its schedule is listed also when `before` and `after` are the same day. A project whose work ends beyond the planning horizon has a schedule and a null date.
   */
  finishChanges: z.array(z.strictObject({ projectId: Id, projectKey: z.string(), before: NullDate, after: NullDate, hadSchedule: z.boolean(), hasSchedule: z.boolean() })),
  /**
   * OWN-D163: the projects whose work ends later because of the change while the End date (`endDate`) stays the same day, as a milestone or a wait holds it, so
   * that `finishChanges` does not list them. `before` and `after` are the day the work ends (`schedule.effortFinish`), `workingDaysLeft` the working days after it
   * up to the End date that no wait covers. Listed when at most 5 are left. `after` and `workingDaysLeft` are null, and the project is always listed, when the
   * work has no end any more (no start date, size or allocation).
   */
  workEndChanges: z.array(z.strictObject({ projectId: Id, projectKey: z.string(), before: Date_, after: NullDate, endDate: Date_, workingDaysLeft: z.int().nullable() })),
  scheduleNotes: z.strictObject({ before: z.int(), after: z.int(), added: z.array(NoteRef), removed: z.array(NoteRef) }),
  health: z.strictObject({ before: z.record(z.string(), z.int()), after: z.record(z.string(), z.int()), changed: z.array(z.string()) }),
  dependencyTracker: z.strictObject({ before: TrackerCounts, after: TrackerCounts }),
  load: LoadImpact,
  /** Owner 2026-12-30: with `expand=load` only: what the change makes of the lines of `plan.load`. */
  loadAfter: LoadAfter.optional(),
  projectWork: z.array(z.strictObject({ projectId: Id, key: z.string(), before: NullNum, after: NullNum })),
  sizeBandChanges: z.array(z.strictObject({ projectId: Id, projectKey: z.string(), before: Size.nullable(), after: Size.nullable() })),
  /**
   * UC-30 (OWN-D63): every milestone that is not done whose date, planned date (OWN-D80) or task end date (OWN-D62) the change moves. `calculated`: it has
   * no entered date after the change, so it reads `plannedDateAfter`. `beforeTaskEnd` is true when, after
   * the change, the milestone is dated earlier than its tasks can finish at the project's rate.
   */
  milestoneChanges: z.array(z.strictObject({
    projectId: Id, projectKey: z.string(), milestoneId: Id, name: z.string(), dateBefore: NullDate, dateAfter: NullDate, taskEndBefore: NullDate, taskEndAfter: NullDate, plannedDateBefore: NullDate, plannedDateAfter: NullDate, calculated: z.boolean(), beforeTaskEnd: z.boolean(),
  })),
  /**
   * OWN-D114: every wait whose first or last day the change moves, with its dates before and after: carried by a start-date move, or changed itself (a new
   * length moves the last day). `start*` is the wait's entered start date, `end*` its last working day. A wait the change adds has null before; one it
   * deletes is not listed, as for a milestone.
   */
  waitChanges: z.array(z.strictObject({
    projectId: Id, projectKey: z.string(), waitId: Id, name: z.string(), startBefore: NullDate, startAfter: NullDate, endBefore: NullDate, endAfter: NullDate,
  })),
  /**
   * OWN-D150 (b): the open dependencies that wait on a project of the plan, or on one of its milestones, and get it later because of the change: `projectName`
   * waits on `waitsOn` ("Alpha milestone 2", "Alpha"), which was delivered on `dateBefore` and is now delivered on `dateAfter` (a milestone's date, never before
   * its tasks can finish; a project's End date). `needBy` is the day the waiting project needs it, null when it has none. Only a later date is listed; a
   * dependency of a hidden project, or on one, is not (the rules of `plan.dependencyTracker`).
   */
  waitingChanges: z.array(z.strictObject({
    dependencyId: Id, projectId: Id, projectKey: z.string(), projectName: z.string(), title: z.string(), waitsOn: z.string(), dateBefore: Date_, dateAfter: Date_, needBy: NullDate,
  })),
});
