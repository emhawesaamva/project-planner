// BR-CODES-1..3: the code registry. P2 implements the reference-data slice of §26.1 (errors) and §26.2 (warnings); each
// later slice adds its own codes here. A code is never renamed or reused (BR-CODES-3).
export const CODE_FORMAT =
  /^(project|milestone|task|assignment|dependency|wait|capacity|event|goal|group|person|journal|settings|plan|value|text|finish|deadline|export)\.[a-z][a-z0-9_]*$/;

/** §26.1 codes this slice can return. */
export const VALIDATION_ERROR_CODES = [
  'capacity.percent_range',
  'capacity.from_invalid',
  'capacity.from_duplicate',
  'event.dates_invalid',
  'event.scope_projects_required',
  'goal.name_duplicate',
  'group.name_duplicate',
  'person.name_duplicate',
  'person.stakeholder_capacity', // OWN-D122
  'settings.invalid',
  'value.precision_exceeded',
] as const;

/** §26.2 codes this slice can return. */
export const VALIDATION_WARNING_CODES = ['text.placeholder'] as const; // OWN-D51 retired person.capacity_not_set and person.capacity_starts_late

/** P3: the `project.*` codes of §26.1 this slice can return (the child-dependent ones land with P4). */
export const PROJECT_ERROR_CODES = [
  'project.title_required',
  'project.plan_name_duplicate',
  'project.key_invalid',
  'project.key_duplicate',
  'project.rank_invalid',
  'project.date_invalid',
  'project.dates_inverted',
  'project.finish_not_enterable',
  'project.event_dates_required',
  'project.event_has_size',
  'project.remaining_exceeds_size',
  'project.size_from_tasks',
  'project.goal_unknown',
  'project.group_unknown',
  'project.restricted_to_invalid',
  'project.closure_kind_mismatch',
  'project.closure_date_required',
] as const;

/** P3: the project warnings that need no children (§15.2). */
export const PROJECT_WARNING_CODES = ['project.no_start', 'project.closure_date_future'] as const;

/** P4a: the `milestone.*` codes of §26.1 (milestones and deadlines; Y10, Y11; the two `key_date_*` codes keep their names and now apply to deadlines, OWN-D16). */
export const MILESTONE_ERROR_CODES = [
  'milestone.name_required',
  'milestone.date_required',
  'milestone.date_invalid',
  'milestone.number_required',
  'milestone.number_duplicate',
  'milestone.number_immutable',
  'milestone.key_date_number_forbidden',
  'milestone.key_date_not_referenceable',
  'milestone.deadline_type_on_non_deadline',
  'milestone.delete_referenced',
] as const;

/** P4a: the `task.*` codes of §26.1 (Y8). */
export const TASK_ERROR_CODES = [
  'task.name_required',
  'task.effort_invalid',
  'task.milestone_missing',
  'task.milestone_wrong_project',
  'task.actual_finish_requires_done',
  'task.actual_finish_future',
  'task.on_event_project',
] as const;

/** OWN-D25: the `wait.*` codes (wait tasks). */
export const WAIT_ERROR_CODES = [
  'wait.name_required',
  'wait.days_invalid',
  'wait.date_invalid',
  'wait.end_out_of_range',
  'wait.on_event_project',
] as const;

/** P4a: the milestone and task warnings of §15.2 that need nothing but the documents themselves. */
export const MILESTONE_WARNING_CODES = ['milestone.deadline_type_missing'] as const;
/** UC-09 (OWN-D63): warnings the write path adds because they read the project (BR-SIGNAL-7): a deadline before the start; a wait wholly before the start, wholly in the past, or over the start day. */
export const WRITE_WARNING_CODES = [
  'deadline.before_start', 'wait.before_start', 'wait.in_past', 'wait.covers_start',
  // lane J3: what a change leaves behind (UC-19, UC-20, UC-25)
  'project.has_dependents', 'milestone.all_tasks_done', 'milestone.done_with_open_tasks', 'assignment.person_inactive', 'person.inactive_assigned',
  'person.stakeholder_assigned', // OWN-D122; owner 2026-12-30 withdrew `person.capacity_removed`
] as const;
/** UC-21 (OWN-D63): refused by the write path (it reads the stored project). */
export const WRITE_ERROR_CODES = ['project.closure_before_start'] as const;
export const TASK_WARNING_CODES = ['task.name_duplicate', 'task.unsized'] as const;

/** P4b: the `assignment.*` and `dependency.*` codes of §26.1. */
export const ASSIGNMENT_ERROR_CODES = ['assignment.person_unknown', 'assignment.allocation_invalid', 'assignment.person_duplicate'] as const; // OWN-D128 withdrew `assignment.date_invalid`, `period_inverted` and `period_overlap`
export const DEPENDENCY_ERROR_CODES = [
  'dependency.title_required',
  'dependency.target_not_found',
  'dependency.target_self',
  'dependency.target_type_mismatch',
  'dependency.milestone_not_in_project',
  'dependency.window_invalid',
  'dependency.date_invalid',
] as const;

/** P4b: the §15.2 warnings that read the children: project-level, assignment, dependency. */
export const PROJECT_CHILD_WARNING_CODES = ['project.no_assignments', 'project.closed_with_open_work'] as const; // OWN-D50 retired project.size_ignored_tasks
export const ASSIGNMENT_WARNING_CODES = [] as const; // OWN-D151 withdrew `assignment.person_stakeholder`: an assignment has no warning of its own; OWN-D122 withdrew `assignment.allocation_non_team`; OWN-D40: `assignment.outside_project_dates` is withdrawn
export const DEPENDENCY_WARNING_CODES = ['dependency.target_unresolved', 'dependency.target_not_in_plan', 'dependency.target_restricted', 'dependency.cycle', 'dependency.resolved_without_date'] as const;

/** §26.3: the schedule-note codes (`ScheduleNote.code`). The four that health re-reports are reuses (BR-CODES-2) and stay in this family. */
export const SCHEDULE_NOTE_CODES = [
  'milestone.on_weekend', 'milestone.past_not_done', 'milestone.outside_project_dates', 'milestone.in_event_window',
  'finish.no_start', 'finish.no_size', 'finish.no_allocation', 'finish.work_done_not_closed', 'finish.held_by_wait', 'person.over_allocated',
  'milestone.before_task_end', 'finish.beyond_horizon', 'finish.in_event_window', 'project.start_passed_not_started', 'project.paused',
  'milestone.done_tasks_open', // OWN-D67
] as const;

/** §26.5: the health-only finding codes (5; OWN-D37 removed `milestone.owner_without_assignment` and `milestone.unconfirmed_date_near`, OWN-D51 four more). The eight that re-report another family's code are not repeated here (BR-CODES-2). */
export const HEALTH_ONLY_CODES = [
  'dependency.overdue', 'project.finished_not_closed', 'project.closure_missing', 'dependency.no_date',
  'event.past_not_closed', // UC-08 (OWN-D63)
  'dependency.tied_to_finished_work', // OWN-D51 retired dependency.no_owner, plan.horizon_empty, project.remaining_stale, project.no_external_ref
] as const;

/** §26.6: the finish-by helper cannot answer for this project (OWN-D145). `project.no_deadline` is reserved and never returned: the helper reads no deadline. */
export const OTHER_ENGINE_CODES = ['project.no_deadline', 'project.finish_by_unavailable'] as const;

export type ValidationErrorCode = (typeof VALIDATION_ERROR_CODES)[number] | (typeof PROJECT_ERROR_CODES)[number] | (typeof MILESTONE_ERROR_CODES)[number] | (typeof TASK_ERROR_CODES)[number] | (typeof ASSIGNMENT_ERROR_CODES)[number] | (typeof DEPENDENCY_ERROR_CODES)[number] | (typeof WAIT_ERROR_CODES)[number];
export type ValidationWarningCode = (typeof VALIDATION_WARNING_CODES)[number] | (typeof PROJECT_WARNING_CODES)[number] | (typeof MILESTONE_WARNING_CODES)[number] | (typeof TASK_WARNING_CODES)[number] | (typeof WRITE_WARNING_CODES)[number] | (typeof PROJECT_CHILD_WARNING_CODES)[number] | (typeof ASSIGNMENT_WARNING_CODES)[number] | (typeof DEPENDENCY_WARNING_CODES)[number];
export type IssueCode = ValidationErrorCode | ValidationWarningCode;

export const CODE_FAMILIES = {
  validationError: VALIDATION_ERROR_CODES as readonly string[],
  validationWarning: VALIDATION_WARNING_CODES as readonly string[],
  projectError: PROJECT_ERROR_CODES as readonly string[],
  projectWarning: PROJECT_WARNING_CODES as readonly string[],
  milestoneError: MILESTONE_ERROR_CODES as readonly string[],
  taskError: TASK_ERROR_CODES as readonly string[],
  milestoneWarning: MILESTONE_WARNING_CODES as readonly string[],
  taskWarning: TASK_WARNING_CODES as readonly string[],
  writeWarning: WRITE_WARNING_CODES as readonly string[],
  writeError: WRITE_ERROR_CODES as readonly string[],
  assignmentError: ASSIGNMENT_ERROR_CODES as readonly string[],
  dependencyError: DEPENDENCY_ERROR_CODES as readonly string[],
  waitError: WAIT_ERROR_CODES as readonly string[],
  projectChildWarning: PROJECT_CHILD_WARNING_CODES as readonly string[],
  assignmentWarning: ASSIGNMENT_WARNING_CODES as readonly string[],
  dependencyWarning: DEPENDENCY_WARNING_CODES as readonly string[],
  scheduleNote: SCHEDULE_NOTE_CODES as readonly string[],
  healthOnly: HEALTH_ONLY_CODES as readonly string[],
  deadlineHelperUnavailable: OTHER_ENGINE_CODES as readonly string[],
} as const;

export const ALL_CODES: readonly string[] = [
  ...VALIDATION_ERROR_CODES, ...VALIDATION_WARNING_CODES, ...PROJECT_ERROR_CODES, ...PROJECT_WARNING_CODES,
  ...MILESTONE_ERROR_CODES, ...TASK_ERROR_CODES, ...MILESTONE_WARNING_CODES, ...TASK_WARNING_CODES, ...WRITE_WARNING_CODES, ...WRITE_ERROR_CODES,
  ...ASSIGNMENT_ERROR_CODES, ...DEPENDENCY_ERROR_CODES, ...WAIT_ERROR_CODES, ...PROJECT_CHILD_WARNING_CODES, ...ASSIGNMENT_WARNING_CODES, ...DEPENDENCY_WARNING_CODES,
  ...SCHEDULE_NOTE_CODES, ...HEALTH_ONLY_CODES, ...OTHER_ENGINE_CODES,
];

/** §26.8 items 1, 3 and 4 over the registry; items 2 is the diff against the specification (the test). Returns the problems. */
export function lintRegistry(families: Readonly<Record<string, readonly string[]>> = CODE_FAMILIES, returned: readonly string[] = ALL_CODES): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const [family, codes] of Object.entries(families)) {
    for (const code of codes) {
      if (!CODE_FORMAT.test(code)) problems.push(`${code}: does not match BR-CODES-1`);
      const earlier = seen.get(code);
      if (earlier !== undefined) problems.push(`${code}: in ${earlier} and ${family} (BR-CODES-2)`);
      seen.set(code, family);
    }
  }
  for (const code of returned) if (!seen.has(code)) problems.push(`${code}: returned by the engine but not in the registry`);
  return problems;
}
