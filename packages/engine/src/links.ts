// BR-VALIDATE section 15.1 and 15.2 for assignments (DM-360, DM-361) and dependencies (DM-380..383), plus the
// project-level warnings that read the children and the cycle search. Pure: no I/O, no clock; the multi-document facts
// (the person's kind, the target project, the siblings) arrive as inputs the service looked up.
import { isRealDay } from './dates-check.ts';
import { decimalPlaces } from './validate.ts';
import type { Issue } from './validate.ts';
import type { IssueCode } from './codes.ts';

const make = (severity: 'error' | 'warning', code: IssueCode, entity: string, id: string | null, projectId: string | null, message: string, path: string, params?: Issue['params']): Issue => ({
  code, severity, message, entity, entityId: id, projectId, path, ...(params ? { params } : {}),
});

// ---- assignments ------------------------------------------------------------------------------------------------

export interface AssignmentLike {
  id: string | null;
  projectId: string;
  personId: string | null;
  allocationPercent: number | null;
}

export interface SpanProject {
  type: string; // OWN-D47
  startDate: string | null;
  finishDate: string | null;
}
/** BR-PERIOD-2 (OWN-D128): every person on a project counts for the whole project: from its start, and for an event to its finish; null is unbounded. */
export function calcSpan(project: SpanProject): { from: string | null; to: string | null } {
  return { from: project.startDate, to: project.type === 'event' ? project.finishDate : null };
}

export interface AssignmentExtras {
  /** The `kind` of the person; null when `personId` names nobody (or a deleted person). */
  personKind: string | null;
  /** The person's other assignments on this project, as the change leaves them. */
  siblings: readonly { id: string | null }[];
}

/** The hard errors and warnings of one assignment (BR-VALIDATE section 15.1, 15.2). */
export function validateAssignment(a: AssignmentLike, extras: AssignmentExtras): Issue[] {
  const out: Issue[] = [];
  const error = (code: IssueCode, message: string, path: string, params?: Issue['params']): void => void out.push(make('error', code, 'assignments', a.id, a.projectId, message, path, params));

  if (a.personId === null || extras.personKind === null) error('assignment.person_unknown', 'An assignment needs a known person.', '/personId');
  const pct = a.allocationPercent;
  if (pct !== null) {
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) error('assignment.allocation_invalid', 'An allocation is a number from 0 to 100.', '/allocationPercent');
    else if (decimalPlaces(pct) > 1) error('value.precision_exceeded', 'An allocation has at most one decimal.', '/allocationPercent');
  }
  // OWN-D128: without dates a second assignment of the person on the project says nothing the first does not (before: `assignment.period_overlap`)
  if (extras.siblings.length > 0) error('assignment.person_duplicate', 'This person already has an assignment on the project; change that one.', '/personId');

  // OWN-D151 (withdraws `assignment.person_stakeholder`; OWN-D122 withdrew `assignment.allocation_non_team`): assigning a stakeholder, with or without an
  // allocation, is expected and says nothing. The allocation still counts for nothing (`countsForNothing`). An assignment has no warning of its own.
  return out;
}

// ---- dependencies -----------------------------------------------------------------------------------------------

export interface DependencyLike {
  id: string | null;
  projectId: string;
  milestoneId: string | null;
  type: string;
  title: string;
  target: { projectId: string; milestoneId: string | null } | null;
  eventId: string | null;
  needBy: string | null;
  window: { start: string; finish: string } | null;
  status: string;
  resolvedOn: string | null;
}

export interface DependencyExtras {
  /** The milestone `milestoneId` names, or null when it does not exist. */
  milestone: { projectId: string; kind: string } | null;
  /** The target project: null when it does not exist at all. */
  targetProject: { deleted: boolean; inPlan: boolean; complete: boolean; restricted: boolean } | null;
  /** The target's milestone, or null when it does not exist. */
  targetMilestone: { projectId: string; kind: string } | null;
  /** `eventId` names a known event (an unknown one is an API `reference_unresolved`, reported by the service, not a Part 4 code). */
  eventKnown: boolean;
  /** The waiting project is restricted too (a normal project depending on a restricted one warns; BR-VALIDATE-5). */
  projectRestricted: boolean;
  /** Milestone ids this change set deletes with a refusal already reported (`milestone.delete_referenced` replaces the dangling-reference codes). */
  deletedMilestoneIds?: ReadonlySet<string>;
}

/** The hard errors and warnings of one dependency that read only the document and what the service looked up. */
export function validateDependency(d: DependencyLike, extras: DependencyExtras): Issue[] {
  const out: Issue[] = [];
  const error = (code: IssueCode, message: string, path: string, params?: Issue['params']): void => void out.push(make('error', code, 'dependencies', d.id, d.projectId, message, path, params));
  const warn = (code: IssueCode, message: string, path: string, params?: Issue['params']): void => void out.push(make('warning', code, 'dependencies', d.id, d.projectId, message, path, params));
  const gone = extras.deletedMilestoneIds ?? new Set<string>();

  if (d.title.trim() === '') error('dependency.title_required', 'A dependency needs a title.', '/title');
  for (const [field, value] of [['needBy', d.needBy], ['resolvedOn', d.resolvedOn]] as const) {
    if (value !== null && !isRealDay(value)) error('dependency.date_invalid', 'Not a real calendar day.', `/${field}`);
  }
  if (d.window !== null) {
    if (!isRealDay(d.window.start) || !isRealDay(d.window.finish)) error('dependency.date_invalid', 'Not a real calendar day.', '/window');
    else if (d.window.start > d.window.finish) error('dependency.window_invalid', 'The window starts after it finishes.', '/window');
    if (d.type !== 'event') error('dependency.window_invalid', 'Only an event dependency has a window.', '/window');
  }
  if (d.milestoneId !== null && !gone.has(d.milestoneId)) {
    if (extras.milestone === null || extras.milestone.projectId !== d.projectId) error('dependency.milestone_not_in_project', 'The milestone is not in this project.', '/milestoneId');
    else if (extras.milestone.kind !== 'milestone') error('milestone.key_date_not_referenceable', 'A deadline cannot be referenced.', '/milestoneId');
  }
  if (d.target !== null) {
    if (d.type !== 'project') error('dependency.target_type_mismatch', 'A target is only for project dependencies.', '/target');
    if (d.target.projectId === d.projectId) error('dependency.target_self', 'A project cannot depend on itself.', '/target/projectId');
    else if (extras.targetProject === null) error('dependency.target_not_found', 'The target project does not exist.', '/target/projectId');
    else if (!extras.targetProject.deleted && d.target.milestoneId !== null && !gone.has(d.target.milestoneId)) {
      if (extras.targetMilestone === null || extras.targetMilestone.projectId !== d.target.projectId) error('dependency.target_not_found', 'The target milestone is not in the target project.', '/target/milestoneId');
      else if (extras.targetMilestone.kind !== 'milestone') error('milestone.key_date_not_referenceable', 'A deadline cannot be referenced.', '/target/milestoneId');
    }
  }

  // warnings
  if (d.type === 'project' && (d.target === null || extras.targetProject?.deleted === true)) warn('dependency.target_unresolved', 'The dependency names no project in the plan.', '/target');
  else if (d.target !== null && extras.targetProject !== null && !extras.targetProject.deleted) {
    if (!extras.targetProject.inPlan && !extras.targetProject.complete) warn('dependency.target_not_in_plan', 'The target project is not in the plan.', '/target/projectId');
    if (extras.targetProject.restricted && !extras.projectRestricted) warn('dependency.target_restricted', 'The target project is restricted.', '/target/projectId');
  }
  if (d.status === 'resolved' && d.resolvedOn === null) warn('dependency.resolved_without_date', 'The dependency is resolved without a resolved-on date.', '/resolvedOn');
  return out;
}

/**
 * `dependency.cycle`: the ids of the project-type dependencies that lie on a cycle of projects (a dependency from A to B,
 * another from B to A). Strongly connected components of the project graph (Tarjan, iterative); a self loop is
 * `dependency.target_self` and is not a cycle here.
 */
export function dependencyCycleIds(edges: readonly { id: string; from: string; to: string }[]): Set<string> {
  const nodes = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.from === edge.to) continue;
    if (!nodes.has(edge.from)) nodes.set(edge.from, []);
    if (!nodes.has(edge.to)) nodes.set(edge.to, []);
    (nodes.get(edge.from) as string[]).push(edge.to);
  }
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const component = new Map<string, number>();
  let counter = 0;
  let components = 0;
  for (const root of nodes.keys()) {
    if (index.has(root)) continue;
    const work: { node: string; next: number }[] = [{ node: root, next: 0 }];
    index.set(root, counter); low.set(root, counter); counter += 1; stack.push(root); onStack.add(root);
    while (work.length > 0) {
      const frame = work[work.length - 1] as { node: string; next: number };
      const successors = nodes.get(frame.node) as string[];
      if (frame.next < successors.length) {
        const to = successors[frame.next] as string;
        frame.next += 1;
        if (!index.has(to)) {
          index.set(to, counter); low.set(to, counter); counter += 1; stack.push(to); onStack.add(to);
          work.push({ node: to, next: 0 });
        } else if (onStack.has(to)) low.set(frame.node, Math.min(low.get(frame.node) as number, index.get(to) as number));
      } else {
        if (low.get(frame.node) === index.get(frame.node)) {
          let member: string | undefined;
          do {
            member = stack.pop();
            if (member === undefined) break;
            onStack.delete(member);
            component.set(member, components);
          } while (member !== frame.node);
          components += 1;
        }
        work.pop();
        const parent = work[work.length - 1];
        if (parent) low.set(parent.node, Math.min(low.get(parent.node) as number, low.get(frame.node) as number));
      }
    }
  }
  const sizes = new Map<number, number>();
  for (const id of component.values()) sizes.set(id, (sizes.get(id) ?? 0) + 1);
  return new Set(edges.filter((edge) => edge.from !== edge.to && component.get(edge.from) === component.get(edge.to) && (sizes.get(component.get(edge.from) as number) ?? 0) > 1).map((edge) => edge.id));
}

// ---- project warnings that read the children (section 15.2) ------------------------------------------------------

export interface ChildSummary {
  /** In-plan project (BR-GEN-6). */
  inPlan: boolean;
  assignmentCount: number;
  lifecycle: string;
  sizeDays: number | null;
  tasks: readonly { effortDays: number | null; status: string }[];
  milestones: readonly { kind: string; status: string }[];
}

/** `project.no_assignments`, `project.closed_with_open_work` (OWN-D50 retired `project.size_ignored_tasks`: a project with sized tasks has no entered size). */
export function projectChildWarnings(projectId: string | null, c: ChildSummary): Issue[] {
  const out: Issue[] = [];
  const warn = (code: IssueCode, message: string, path: string, params?: Issue['params']): void => void out.push(make('warning', code, 'projects', projectId, projectId, message, path, params));
  if (c.inPlan && c.assignmentCount === 0) warn('project.no_assignments', 'The project has no assignments.', '');
  const closed = c.lifecycle === 'complete' || c.lifecycle === 'deferred' || c.lifecycle === 'cancelled';
  if (closed && (c.milestones.some((m) => m.kind === 'milestone' && m.status === 'upcoming') || c.tasks.some((t) => t.status !== 'done'))) warn('project.closed_with_open_work', 'The closed project still has open work.', '/lifecycle');
  return out;
}
