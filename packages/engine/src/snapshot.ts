// BR-VALIDATE-1: `validate(snapshot, today, scope?)` over a whole plan, composing the pure rules of every slice. The API
// services call the single-document rules with what they looked up (CV-03); this function is the plan-wide form the
// migration dry run and the standing checks use, and the form the goldens of P04-AC-06 exercise. Pure: no I/O, no clock.
import { inPlan, planName, validateProject } from './projects.ts';
import type { ProjectLike } from './projects.ts';
import { taskNameKey, validateMilestone, validateTask, validateWait, deleteReferencedIssue } from './children.ts';
import type { MilestoneLike, TaskLike, WaitLike } from './children.ts';
import { calcSpan, dependencyCycleIds, projectChildWarnings, validateAssignment, validateDependency } from './links.ts';
import type { AssignmentLike, DependencyLike } from './links.ts';
import { decimalPlaces, foldName, personWarnings, placeholderWarnings, validateCapacity, validateEvent, validateSettings, validateUniqueName } from './validate.ts';
import type { CapacityInput, EventInput, Issue, SettingsLike } from './validate.ts';
import type { IssueCode } from './codes.ts';
import { isStakeholder } from './calc-types.ts';

export type SnapshotProject = ProjectLike & { id: string; planTitle?: string | null; nextMilestoneNumber?: number };
export type SnapshotMilestone = MilestoneLike & { projectId: string };
export type SnapshotTask = TaskLike;
export type SnapshotWait = WaitLike;
export type SnapshotAssignment = AssignmentLike & { id: string };
export type SnapshotDependency = DependencyLike & { id: string };
export interface SnapshotPerson { id: string; name: string; kind: string; capacity: readonly (CapacityInput & { from?: string | null })[]; deletedAt?: unknown }
export type SnapshotEvent = EventInput & { id: string };

export interface PlanSnapshot {
  projects: readonly SnapshotProject[];
  milestones: readonly SnapshotMilestone[];
  tasks: readonly SnapshotTask[];
  assignments: readonly SnapshotAssignment[];
  dependencies: readonly SnapshotDependency[];
  /** OWN-D25: absent reads as no waits. */
  waits?: readonly SnapshotWait[];
  people: readonly SnapshotPerson[];
  events: readonly SnapshotEvent[];
  goals: readonly { id: string; name: string; archived?: boolean }[];
  groups: readonly { id: string; name: string }[];
  settings?: SettingsLike;
}

export interface ValidationExtras {
  users?: readonly { id: string; role: string; status: string }[];
  /** The keys that may not be reused: retired keys of existing projects and keys of soft-deleted projects (DM-008). */
  redirects?: readonly string[];
}

export interface ValidationScope {
  touched: readonly { entity: string; id: string; action: 'create' | 'update' | 'delete' }[];
  /** Ids of deleted milestones whose delete carried `detach: true`; the service already nulled their references in the snapshot. */
  detached: readonly string[];
  before?: PlanSnapshot & ValidationExtras;
}

export interface ValidationResult { errors: Issue[]; warnings: Issue[] }

const live = (doc: { deletedAt?: unknown }): boolean => doc.deletedAt === null || doc.deletedAt === undefined;
const SORT_ENTITY = ['projects', 'milestones', 'tasks', 'assignments', 'dependencies', 'waits', 'events', 'goals', 'groups', 'people', 'settings'];

/** The rules that compare several documents (BR-VALIDATE-1): reported when at least one document they compare is touched. */
const CROSS_DOCUMENT = new Set<string>([
  'project.plan_name_duplicate', 'project.key_duplicate', 'project.size_from_tasks', 'milestone.number_duplicate', 'assignment.person_duplicate',
  'milestone.delete_referenced', 'task.on_event_project', 'wait.on_event_project', 'milestone.date_required', 'goal.name_duplicate', 'group.name_duplicate', 'person.name_duplicate',
]);

/** The whole-plan validation: errors for the touched documents only when a scope is given, warnings for every project that holds a touched document. */
export function validate(snapshot: PlanSnapshot & ValidationExtras, today: string, scope?: ValidationScope): ValidationResult {
  const all: Issue[] = [];
  const push = (issues: readonly Issue[]): void => void all.push(...issues);
  const projects = new Map(snapshot.projects.map((project) => [project.id, project]));
  const livePeople = new Map(snapshot.people.filter(live).map((person) => [person.id, person]));
  const milestoneById = new Map(snapshot.milestones.map((m) => [m.id, m]));
  const detached = new Set(scope?.detached ?? []);
  const before = scope?.before;
  const beforeProject = new Map((before?.projects ?? []).map((project) => [project.id, project]));
  const beforeMilestone = new Map((before?.milestones ?? []).map((m) => [m.id, m]));

  // ---- projects -------------------------------------------------------------------------------------------------
  const users = snapshot.users ? new Map(snapshot.users.map((user) => [user.id, user.role])) : undefined;
  const knownGoalIds = new Set(snapshot.goals.map((goal) => goal.id));
  const archivedGoalIds = new Set(snapshot.goals.filter((goal) => goal.archived === true).map((goal) => goal.id));
  const knownGroupIds = new Set(snapshot.groups.map((group) => group.id));
  const keyCount = new Map<string, number>();
  for (const project of snapshot.projects) keyCount.set(project.key, (keyCount.get(project.key) ?? 0) + 1);
  const nameCount = new Map<string, number>();
  for (const project of snapshot.projects.filter((p) => live(p) && inPlan(p))) nameCount.set(planName(project), (nameCount.get(planName(project)) ?? 0) + 1);
  for (const project of snapshot.projects) {
    const prior = beforeProject.get(project.id);
    const issues = validateProject(project, {
      today, knownGoalIds, knownGroupIds, archivedGoalIds,
      ...(users ? { users } : {}),
      ...(scope?.before ? { beforeLifecycle: prior ? prior.lifecycle : null, beforeGoalIds: prior?.goalIds ?? [] } : {}),
    }).map((issue) => ({ ...issue, projectId: project.id }));
    push(scope?.before ? issues : issues.filter((issue) => issue.code !== 'project.closure_date_required'));
    const extra = (code: IssueCode, message: string, path: string): void => void push([{ code, severity: 'error', message, entity: 'projects', entityId: project.id, projectId: project.id, path }]);
    if (snapshot.redirects?.includes(project.key) || (keyCount.get(project.key) ?? 0) > 1) extra('project.key_duplicate', 'The key is already used.', '/key');
    if (live(project) && inPlan(project) && (nameCount.get(planName(project)) ?? 0) > 1) extra('project.plan_name_duplicate', 'Another plan project has the same plan name.', '/title');
    // OWN-D50: once any task carries days the size is the task total; the project holds no size and no remaining days of its own
    if (project.sizeDays !== null || project.remainingDays !== null) {
      const taskDays = snapshot.tasks.filter((task) => task.projectId === project.id && task.effortDays !== null);
      if (taskDays.length > 0) {
        const total = Math.round(taskDays.reduce((sum, task) => sum + (task.effortDays as number), 0) * 1000) / 1000;
        extra('project.size_from_tasks', `The size comes from the task days (${total} days); remove the days from every task to enter a size.`, project.sizeDays !== null ? '/sizeDays' : '/remainingDays');
      }
    }
    const sizeFields: [string, number | null][] = [['/sizeDays', project.sizeDays], ['/remainingDays', project.remainingDays]];
    for (const [path, value] of sizeFields) if (value !== null && decimalPlaces(value) > 3) push([{ code: 'value.precision_exceeded', severity: 'error', message: 'Too many decimals.', entity: 'projects', entityId: project.id, projectId: project.id, path }]);
    push(placeholderWarnings('projects', project.id, { '/title': project.title, '/brief': project.brief }).map((issue) => ({ ...issue, projectId: project.id })));
  }

  // ---- milestones -----------------------------------------------------------------------------------------------
  const deletedMilestones = new Set((scope?.touched ?? []).filter((t) => t.entity === 'milestones' && t.action === 'delete' && !detached.has(t.id)).map((t) => t.id));
  for (const milestone of snapshot.milestones) {
    const project = projects.get(milestone.projectId);
    const siblingNumbers = new Set(snapshot.milestones.filter((m) => m.projectId === milestone.projectId && m.id !== milestone.id && m.number !== null).map((m) => m.number as number));
    const prior = beforeMilestone.get(milestone.id);
    push(
      validateMilestone(milestone, {
        today, projectKind: project?.type ?? 'work', siblingNumbers,
        ...(prior && project?.nextMilestoneNumber !== undefined ? { before: { nextMilestoneNumber: project.nextMilestoneNumber } } : {}),
      }).map((issue) => ({ ...issue, projectId: milestone.projectId })),
    );
    push(placeholderWarnings('milestones', milestone.id, { '/name': milestone.name }).map((issue) => ({ ...issue, projectId: milestone.projectId })));
  }
  for (const id of deletedMilestones) {
    const taskCount = snapshot.tasks.filter((t) => t.milestoneId === id).length;
    const dependencyCount = snapshot.dependencies.filter((d) => d.milestoneId === id || d.target?.milestoneId === id).length;
    if (taskCount + dependencyCount > 0) push([{ ...deleteReferencedIssue(id, taskCount, dependencyCount), projectId: beforeMilestone.get(id)?.projectId ?? null }]);
  }

  // ---- tasks ----------------------------------------------------------------------------------------------------
  const namesByProject = new Map<string, Map<string, number>>();
  for (const task of snapshot.tasks) {
    const names = namesByProject.get(task.projectId) ?? new Map<string, number>();
    names.set(taskNameKey(task.name), (names.get(taskNameKey(task.name)) ?? 0) + 1);
    namesByProject.set(task.projectId, names);
  }
  for (const task of snapshot.tasks) {
    const milestone = task.milestoneId !== null && !deletedMilestones.has(task.milestoneId) ? (milestoneById.get(task.milestoneId) ?? null) : null;
    const dangling = task.milestoneId !== null && deletedMilestones.has(task.milestoneId);
    const names = new Set<string>();
    if ((namesByProject.get(task.projectId)?.get(taskNameKey(task.name)) ?? 0) > 1) names.add(taskNameKey(task.name));
    const issues = validateTask(task, { today, projectKind: projects.get(task.projectId)?.type ?? 'work', milestone: milestone ? { projectId: milestone.projectId, kind: milestone.kind } : null, siblingNames: names })
      .filter((issue) => !(dangling && issue.code === 'task.milestone_missing'));
    push(issues.map((issue) => ({ ...issue, projectId: task.projectId })));
    push(placeholderWarnings('tasks', task.id, { '/name': task.name }).map((issue) => ({ ...issue, projectId: task.projectId })));
  }

  // ---- waits (OWN-D25) --------------------------------------------------------------------------------------------
  for (const wait of snapshot.waits ?? []) {
    push(validateWait(wait, { projectKind: projects.get(wait.projectId)?.type ?? 'work' }).map((issue) => ({ ...issue, projectId: wait.projectId })));
    push(placeholderWarnings('waits', wait.id, { '/name': wait.name }).map((issue) => ({ ...issue, projectId: wait.projectId })));
  }

  // ---- assignments ----------------------------------------------------------------------------------------------
  for (const assignment of snapshot.assignments) {
    const project = projects.get(assignment.projectId);
    if (!project) continue;
    const person = assignment.personId === null ? undefined : livePeople.get(assignment.personId);
    const siblings = snapshot.assignments.filter((other) => other.projectId === assignment.projectId && other.personId === assignment.personId && other.id !== assignment.id);
    push(validateAssignment(assignment, { personKind: person?.kind ?? null, siblings }));
  }

  // ---- dependencies ---------------------------------------------------------------------------------------------
  const events = new Set(snapshot.events.map((event) => event.id));
  const cycles = dependencyCycleIds(snapshot.dependencies.filter((d) => d.type === 'project' && d.target !== null).map((d) => ({ id: d.id, from: d.projectId, to: (d.target as { projectId: string }).projectId })));
  for (const dependency of snapshot.dependencies) {
    const project = projects.get(dependency.projectId);
    if (!project) continue;
    const target = dependency.target ? projects.get(dependency.target.projectId) : undefined;
    const targetMilestone = dependency.target?.milestoneId ? milestoneById.get(dependency.target.milestoneId) : undefined;
    const milestone = dependency.milestoneId ? milestoneById.get(dependency.milestoneId) : undefined;
    push(
      validateDependency(dependency, {
        milestone: milestone ? { projectId: milestone.projectId, kind: milestone.kind } : null,
        targetProject: target ? { deleted: !live(target), inPlan: inPlan(target), complete: target.lifecycle === 'complete', restricted: target.visibility === 'restricted' } : null,
        targetMilestone: targetMilestone ? { projectId: targetMilestone.projectId, kind: targetMilestone.kind } : null,
        eventKnown: dependency.eventId === null || events.has(dependency.eventId),
        projectRestricted: project.visibility === 'restricted',
        deletedMilestoneIds: deletedMilestones,
      }),
    );
    if (cycles.has(dependency.id)) push([{ code: 'dependency.cycle', severity: 'warning', message: 'Project dependencies form a cycle.', entity: 'dependencies', entityId: dependency.id, projectId: dependency.projectId, path: '/target' }]);
  }

  // ---- project warnings that read the children, people, events, names, settings --------------------------------
  for (const project of snapshot.projects) {
    push(
      projectChildWarnings(project.id, {
        inPlan: live(project) && inPlan(project),
        assignmentCount: snapshot.assignments.filter((a) => a.projectId === project.id).length,
        lifecycle: project.lifecycle,
        sizeDays: project.sizeDays,
        tasks: snapshot.tasks.filter((t) => t.projectId === project.id),
        milestones: snapshot.milestones.filter((m) => m.projectId === project.id),
      }),
    );
  }
  for (const person of snapshot.people.filter(live)) {
    push(validateCapacity(person.capacity, person.id).map((issue) => ({ ...issue, projectId: null })));
    if (isStakeholder(person) && person.capacity.length > 0) push([{ code: 'person.stakeholder_capacity', severity: 'error', message: 'A stakeholder has no capacity.', entity: 'people', entityId: person.id, projectId: null, path: '/capacity' }]); // OWN-D122
    const spans = snapshot.assignments
      .filter((a) => a.personId === person.id && a.allocationPercent !== null && projects.has(a.projectId) && inPlan(projects.get(a.projectId) as SnapshotProject))
      .map((a) => ({ from: calcSpan(projects.get(a.projectId) as SnapshotProject).from }));
    push(personWarnings({ id: person.id, capacity: person.capacity.map((row) => ({ from: row.from ?? null, percent: row.percent ?? null })) }, spans));
    if (snapshot.people.filter(live).filter((other) => foldName(other.name) === foldName(person.name)).length > 1) push(validateUniqueName('person', person.name, [person.name], person.id));
  }
  for (const event of snapshot.events) push(validateEvent(event, event.id, new Set(snapshot.projects.map((project) => project.id))));
  for (const [kind, list] of [['goal', snapshot.goals], ['group', snapshot.groups]] as const) {
    for (const item of list) if (list.filter((other) => foldName(other.name) === foldName(item.name)).length > 1) push(validateUniqueName(kind, item.name, [item.name], item.id));
  }
  if (snapshot.settings) push(validateSettings(snapshot.settings));

  // ---- scope (BR-VALIDATE-1), order (BR-VALIDATE-7) ---------------------------------------------------------------
  const touched = new Set((scope?.touched ?? []).map((t) => `${t.entity}:${t.id}`));
  const touchedProjects = new Set<string>();
  if (scope) {
    for (const t of scope.touched) {
      if (t.entity === 'projects') touchedProjects.add(t.id);
      const doc = [...snapshot.milestones, ...snapshot.tasks, ...snapshot.assignments, ...snapshot.dependencies, ...(snapshot.waits ?? [])].find((d) => d.id === t.id);
      if (doc) touchedProjects.add(doc.projectId);
    }
    for (const dependency of snapshot.dependencies) if (dependency.target && touchedProjects.has(dependency.target.projectId)) touchedProjects.add(dependency.projectId);
  }
  const errors = all.filter((issue) => issue.severity === 'error' && (!scope || touched.has(`${issue.entity}:${issue.entityId}`) || (CROSS_DOCUMENT.has(issue.code) && (touched.has(`${issue.entity}:${issue.entityId}`) || touchedProjects.has(issue.projectId ?? '') || issue.code === 'milestone.delete_referenced'))));
  const warnings = all.filter((issue) => issue.severity === 'warning' && (!scope || (issue.projectId !== null && issue.projectId !== undefined && touchedProjects.has(issue.projectId)) || touched.has(`${issue.entity}:${issue.entityId}`)));
  const order = new Map(snapshot.projects.map((project, index) => [project.id, index]));
  const sort = (list: Issue[]): Issue[] =>
    [...list].sort((a, b) => (order.get(a.projectId ?? '') ?? 1e9) - (order.get(b.projectId ?? '') ?? 1e9) || SORT_ENTITY.indexOf(a.entity) - SORT_ENTITY.indexOf(b.entity) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return { errors: sort(errors), warnings: sort(warnings) };
}
