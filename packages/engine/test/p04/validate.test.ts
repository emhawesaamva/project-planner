import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validate } from '../../src/index.ts';
import { ALL_CODES, CODE_FAMILIES, lintRegistry } from '../../src/internal.ts';
import type { PlanSnapshot, ValidationExtras, ValidationScope } from '../../src/index.ts';

const EXPECTED = JSON.parse(readFileSync(new URL('../validation-codes.expected.json', import.meta.url), 'utf8')) as { errors: string[]; warnings: string[]; legacyMessages: string[][] };
const TODAY = '2026-12-04';

type Snap = PlanSnapshot & ValidationExtras;
type Example = { snapshot: Snap; scope?: ValidationScope };

const brief = 'The platform upgrade.';
const project = (id: string, extra: Record<string, unknown> = {}) => ({
  id, key: id.replace('prj_', '') + '-key', title: `Title ${id}`, type: 'work', lifecycle: 'active', rank: 1, startDate: '2027-01-04', finishDate: null, sizeDays: null, remainingDays: null,
  goalIds: ['gol_a'], groupId: 'grp_a', visibility: 'normal', restrictedTo: [] as string[], brief, closure: null, nextMilestoneNumber: 2, ...extra,
});
const milestone = (id: string, projectId = 'prj_a', extra: Record<string, unknown> = {}) => ({
  id, projectId, kind: 'milestone', number: 1, name: `Milestone ${id}`, date: '2027-02-19', deadlineType: null, status: 'upcoming', ...extra,
});
const task = (id: string, extra: Record<string, unknown> = {}) => ({ id, projectId: 'prj_a', name: `Task ${id}`, effortDays: 3, milestoneId: 'mil_a', status: 'not-started', actualFinish: null, ...extra });
const assignment = (id: string, extra: Record<string, unknown> = {}) => ({ id, projectId: 'prj_a', personId: 'per_a', allocationPercent: 50, ...extra });
const dependency = (id: string, extra: Record<string, unknown> = {}) => ({
  id, projectId: 'prj_a', milestoneId: null, type: 'decision', title: `Dependency ${id}`, target: null, eventId: null, needBy: '2027-03-01', window: null, status: 'open', resolvedOn: null, ...extra,
});
const wait = (id: string, extra: Record<string, unknown> = {}) => ({ id, projectId: 'prj_a', name: `Wait ${id}`, startDate: '2027-02-08', days: 5, ...extra });
const person = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Person ${id}`, kind: 'team', capacity: [{ from: null, percent: 80 }], ...extra });
const SETTINGS = {
  windowMonths: 12, fiscalYearStartMonth: 10, hoursPerDay: 7.5, dependencySoonDays: 30, staleDaysDefault: 30,
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }],
  loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], horizonNotes: [], peopleOrder: [],
};
const clean = (): Snap =>
  ({
    projects: [project('prj_a')], milestones: [milestone('mil_a')], tasks: [task('tsk_a')], assignments: [assignment('asg_a')], dependencies: [dependency('dep_a')],
    waits: [wait('wat_a')], people: [person('per_a')], events: [{ id: 'evt_a', start: '2027-01-01', finish: '2027-01-04', scope: 'all', projectIds: [] }], goals: [{ id: 'gol_a', name: 'Goal' }], groups: [{ id: 'grp_a', name: 'Group' }],
    settings: SETTINGS, users: [{ id: 'usr_owner', role: 'owner', status: 'active' }],
  }) as unknown as Snap;
type Lists = Record<'projects' | 'people' | 'tasks' | 'milestones' | 'assignments' | 'dependencies' | 'waits' | 'events' | 'goals' | 'groups', object[]>;
const edit = (mutate: (s: Lists) => void, scope?: (before: Snap) => ValidationScope): Example => {
  const snapshot = clean();
  mutate(snapshot as unknown as Lists);
  return { snapshot, ...(scope ? { scope: scope(clean()) } : {}) };
};
const set = (list: unknown[], index: number, extra: Record<string, unknown>): void => void Object.assign(list[index] as object, extra);

/** One failing example per code of §26.1 and §26.2; the passing example is `clean()` (and it holds no code at all). */
const BAD: Record<string, Example> = {
  // §26.1 reference data
  'capacity.percent_range': edit((s) => set(s.people, 0, { capacity: [{ from: null, percent: 150 }] })),
  'capacity.from_invalid': edit((s) => set(s.people, 0, { capacity: [{ from: '2027-02-30', percent: 80 }] })),
  'capacity.from_duplicate': edit((s) => set(s.people, 0, { capacity: [{ from: '2027-01-01', percent: 80 }, { from: '2027-01-01', percent: 90 }] })),
  'event.dates_invalid': edit((s) => set(s.events, 0, { start: '2027-02-02', finish: '2027-02-01' })),
  'event.scope_projects_required': edit((s) => set(s.events, 0, { scope: 'projects', projectIds: [] })),
  'goal.name_duplicate': edit((s) => s.goals.push({ id: 'gol_b', name: 'goal' })),
  'group.name_duplicate': edit((s) => s.groups.push({ id: 'grp_b', name: 'GROUP' })),
  'person.stakeholder_capacity': edit((s) => set(s.people, 0, { kind: 'stakeholder' })), // OWN-D122
  'person.name_duplicate': edit((s) => s.people.push(person('per_b', { name: 'person per_a' }))),
  'settings.invalid': edit((s) => void ((s as unknown as { settings: object }).settings = { ...SETTINGS, windowMonths: 99 })),
  'value.precision_exceeded': edit((s) => set(s.projects, 0, { sizeDays: 1.2345 })),
  // §26.1 projects
  'project.title_required': edit((s) => set(s.projects, 0, { title: '' })),
  'project.plan_name_duplicate': edit((s) => s.projects.push(project('prj_b', { title: 'title prj_a', rank: 2 }))),
  'project.size_from_tasks': edit((s) => set(s.projects, 0, { sizeDays: 10 })), // OWN-D50: tsk_a carries 3 days
  'project.key_invalid': edit((s) => set(s.projects, 0, { key: 'Bad Key' })),
  'project.key_duplicate': edit((s) => s.projects.push(project('prj_b', { key: 'a-key', rank: null, title: 'Other' }))),
  'project.rank_invalid': edit((s) => set(s.projects, 0, { rank: -1 })),
  'project.date_invalid': edit((s) => set(s.projects, 0, { startDate: '2027-02-30' })),
  'project.dates_inverted': edit((s) => set(s.projects, 0, { type: 'event', startDate: '2027-02-02', finishDate: '2027-02-01' })),
  'project.finish_not_enterable': edit((s) => set(s.projects, 0, { finishDate: '2027-06-01' })),
  'project.event_dates_required': edit((s) => set(s.projects, 0, { type: 'event', startDate: null, finishDate: null })),
  'project.event_has_size': edit((s) => set(s.projects, 0, { type: 'event', startDate: '2027-05-01', finishDate: '2027-05-02', sizeDays: 5 })),
  'project.remaining_exceeds_size': edit((s) => set(s.projects, 0, { sizeDays: 5, remainingDays: 6 })),
  'project.goal_unknown': edit((s) => set(s.projects, 0, { goalIds: ['gol_zzz'] })),
  'project.group_unknown': edit((s) => set(s.projects, 0, { groupId: 'grp_zzz' })),
  'project.restricted_to_invalid': edit((s) => set(s.projects, 0, { visibility: 'restricted', restrictedTo: ['usr_zzz'] })),
  'project.closure_kind_mismatch': edit((s) => set(s.projects, 0, { lifecycle: 'complete', rank: null, closure: { date: '2026-11-30', kind: 'cancelled' } })),
  'project.closure_date_required': edit((s) => set(s.projects, 0, { lifecycle: 'complete', rank: null, closure: { kind: 'complete' } }), (before) => ({ touched: [{ entity: 'projects', id: 'prj_a', action: 'update' }], detached: [], before })),
  // §26.1 milestones
  'milestone.name_required': edit((s) => set(s.milestones, 0, { name: '' })),
  'milestone.date_required': edit((s) => set(s.milestones, 0, { kind: 'deadline', number: null, date: null, deadlineType: 'hard' })),
  'milestone.date_invalid': edit((s) => set(s.milestones, 0, { date: '2027-02-30' })),
  'milestone.number_required': edit((s) => set(s.milestones, 0, { number: null })),
  'milestone.number_duplicate': edit((s) => s.milestones.push(milestone('mil_b', 'prj_a', { number: 1 }))),
  'milestone.number_immutable': edit((s) => set(s.milestones, 0, { number: 2 }), (before) => ({ touched: [{ entity: 'milestones', id: 'mil_a', action: 'update' }], detached: [], before })),
  'milestone.key_date_number_forbidden': edit((s) => set(s.milestones, 0, { kind: 'deadline', number: 3 })),
  'milestone.key_date_not_referenceable': edit((s) => set(s.milestones, 0, { kind: 'deadline', number: null })),
  'milestone.deadline_type_on_non_deadline': edit((s) => set(s.milestones, 0, { deadlineType: 'hard' })),
  'milestone.delete_referenced': edit((s) => void (s.milestones = []), (before) => ({ touched: [{ entity: 'milestones', id: 'mil_a', action: 'delete' }], detached: [], before })),
  // §26.1 tasks
  'task.name_required': edit((s) => set(s.tasks, 0, { name: '' })),
  'task.effort_invalid': edit((s) => set(s.tasks, 0, { effortDays: -1 })),
  'task.milestone_missing': edit((s) => set(s.tasks, 0, { milestoneId: 'mil_zzz' })),
  'task.milestone_wrong_project': edit((s) => {
    s.projects.push(project('prj_b', { rank: 2 }));
    s.milestones.push(milestone('mil_b', 'prj_b'));
    set(s.tasks, 0, { milestoneId: 'mil_b' });
  }),
  'task.actual_finish_requires_done': edit((s) => set(s.tasks, 0, { actualFinish: '2026-11-01' })),
  'task.actual_finish_future': edit((s) => set(s.tasks, 0, { status: 'done', actualFinish: '2099-01-01' })),
  'task.on_event_project': edit((s) => set(s.projects, 0, { type: 'event', startDate: '2027-05-01', finishDate: '2027-05-02' })),
  // §26.1 waits (OWN-D25)
  'wait.name_required': edit((s) => set(s.waits, 0, { name: ' ' })),
  'wait.days_invalid': edit((s) => set(s.waits, 0, { days: 2.5 })),
  'wait.date_invalid': edit((s) => set(s.waits, 0, { startDate: '2027-02-30' })),
  'wait.end_out_of_range': edit((s) => set(s.waits, 0, { startDate: '2099-12-01', days: 100 })),
  'wait.on_event_project': edit((s) => set(s.projects, 0, { type: 'event', startDate: '2027-05-01', finishDate: '2027-05-02' })),
  // §26.1 assignments and dependencies
  'assignment.person_unknown': edit((s) => set(s.assignments, 0, { personId: 'per_zzz' })),
  'assignment.allocation_invalid': edit((s) => set(s.assignments, 0, { allocationPercent: 101 })),
  'assignment.person_duplicate': edit((s) => s.assignments.push(assignment('asg_b'))),
  'dependency.title_required': edit((s) => set(s.dependencies, 0, { title: '  ' })),
  'dependency.target_not_found': edit((s) => set(s.dependencies, 0, { type: 'project', target: { projectId: 'prj_zzz', milestoneId: null } })),
  'dependency.target_self': edit((s) => set(s.dependencies, 0, { type: 'project', target: { projectId: 'prj_a', milestoneId: null } })),
  'dependency.target_type_mismatch': edit((s) => {
    s.projects.push(project('prj_b', { rank: 2 }));
    set(s.dependencies, 0, { type: 'vendor', target: { projectId: 'prj_b', milestoneId: null } });
  }),
  'dependency.milestone_not_in_project': edit((s) => set(s.dependencies, 0, { milestoneId: 'mil_zzz' })),
  'dependency.window_invalid': edit((s) => set(s.dependencies, 0, { type: 'event', window: { start: '2027-05-02', finish: '2027-05-01' } })),
  'dependency.date_invalid': edit((s) => set(s.dependencies, 0, { needBy: '2027-02-30' })),
  // §26.2 warnings
  'text.placeholder': edit((s) => set(s.tasks, 0, { name: '__________' })),
  'project.no_start': edit((s) => set(s.projects, 0, { startDate: null })),
  'project.closure_date_future': edit((s) => set(s.projects, 0, { lifecycle: 'complete', rank: null, closure: { date: '2099-01-01', kind: 'complete' } })),
  'milestone.deadline_type_missing': edit((s) => set(s.milestones, 0, { kind: 'deadline', number: null, deadlineType: null })),
  'task.name_duplicate': edit((s) => s.tasks.push(task('tsk_b', { name: 'task tsk_a' }))),
  'task.unsized': edit((s) => set(s.tasks, 0, { effortDays: null })),
  'project.no_assignments': edit((s) => void (s.assignments = [])),
  'project.closed_with_open_work': edit((s) => set(s.projects, 0, { lifecycle: 'complete', rank: null, closure: { date: '2026-11-30', kind: 'complete' } })),
  'dependency.target_unresolved': edit((s) => set(s.dependencies, 0, { type: 'project', target: null })),
  'dependency.target_not_in_plan': edit((s) => {
    s.projects.push(project('prj_b', { rank: null, lifecycle: 'deferred' })); // OWN-D22: an unranked proposed project is in the plan, a deferred one is not
    set(s.dependencies, 0, { type: 'project', target: { projectId: 'prj_b', milestoneId: null } });
  }),
  'dependency.target_restricted': edit((s) => {
    s.projects.push(project('prj_b', { rank: 2, visibility: 'restricted' }));
    set(s.dependencies, 0, { type: 'project', target: { projectId: 'prj_b', milestoneId: null } });
  }),
  'dependency.cycle': edit((s) => {
    s.projects.push(project('prj_b', { rank: 2 }));
    s.assignments.push(assignment('asg_b', { projectId: 'prj_b' }));
    set(s.dependencies, 0, { type: 'project', target: { projectId: 'prj_b', milestoneId: null } });
    s.dependencies.push(dependency('dep_b', { projectId: 'prj_b', type: 'project', target: { projectId: 'prj_a', milestoneId: null } }));
  }),
  'dependency.resolved_without_date': edit((s) => set(s.dependencies, 0, { status: 'resolved' })),
};

const issuesOf = (example: Example) => {
  const result = validate(example.snapshot, TODAY, example.scope);
  return [...result.errors, ...result.warnings];
};

describe('validate (BR-VALIDATE, BR-CODES)', () => {
  it('P04-AC-06 [unit] every code of 26.1 and 26.2 has one failing and one passing example through validate; the registry lint of 26.8 items 1-3 passes; every legacy message of BR-VALIDATE-8 maps to a code or to none', () => {
    // the passing example holds no issue at all
    expect(issuesOf({ snapshot: clean() }).map((issue) => issue.code)).toEqual([]);

    // the set of examples equals the registry equals the tables of 26.1 and 26.2 (the codes the engine has implemented: every family it has)
    const errors = [...CODE_FAMILIES.validationError, ...CODE_FAMILIES.projectError, ...CODE_FAMILIES.milestoneError, ...CODE_FAMILIES.taskError, ...CODE_FAMILIES.assignmentError, ...CODE_FAMILIES.dependencyError, ...CODE_FAMILIES.waitError];
    const warnings = [...CODE_FAMILIES.validationWarning, ...CODE_FAMILIES.projectWarning, ...CODE_FAMILIES.milestoneWarning, ...CODE_FAMILIES.taskWarning, ...CODE_FAMILIES.projectChildWarning, ...CODE_FAMILIES.assignmentWarning, ...CODE_FAMILIES.dependencyWarning];
    expect(errors.length).toBe(60); // OWN-D128 replaces three assignment codes by one; OWN-D122 adds person.stakeholder_capacity; OWN-D24: project.rank_duplicate is gone; OWN-D37: milestone.owner_required and the two milestone.actual_date_* codes are gone; OWN-D50 adds project.size_from_tasks
    expect(warnings.length).toBe(13); // OWN-D151: assignment.person_stakeholder is gone; OWN-D24: project.rank_on_closed is gone; OWN-D29: project.no_brief is gone; OWN-D37: milestone.done_without_actual_date is gone; OWN-D40: assignment.outside_project_dates is gone; OWN-D50: project.size_ignored_tasks; OWN-D51: person.capacity_not_set, person.capacity_starts_late
    expect(Object.keys(BAD).sort()).toEqual([...errors, ...warnings].sort());
    const IMPLEMENTED = /^(capacity|event|goal|group|person|settings|value|text|project|milestone|task|assignment|dependency|wait)\./;
    const specErrors = EXPECTED.errors.filter((code) => IMPLEMENTED.test(code));
    const specWarnings = EXPECTED.warnings.filter((code) => IMPLEMENTED.test(code));
    expect([...errors].sort()).toEqual([...specErrors].sort());
    expect([...warnings].sort()).toEqual([...specWarnings].sort());

    // each bad example returns its code with the right severity; the others (a code's example may add a companion) are not asserted
    for (const code of errors) expect(issuesOf(BAD[code] as Example).filter((issue) => issue.severity === 'error').map((issue) => issue.code), code).toContain(code);
    for (const code of warnings) expect(issuesOf(BAD[code] as Example).filter((issue) => issue.severity === 'warning').map((issue) => issue.code), code).toContain(code);
    // and the passing example of each code is the clean snapshot, which returns none of them (checked above); a scoped run of it too
    const scoped = validate(clean(), TODAY, { touched: [{ entity: 'tasks', id: 'tsk_a', action: 'update' }], detached: [], before: clean() });
    expect([...scoped.errors, ...scoped.warnings]).toEqual([]);

    // §26.8 items 1 to 3 over the registry
    expect(lintRegistry()).toEqual([]);
    expect(new Set(ALL_CODES).size).toBe(ALL_CODES.length);

    // BR-VALIDATE-8: every row of the ledger names a registered code, or says "none" (with the reason)
    const rows = EXPECTED.legacyMessages;
    expect(rows.length).toBeGreaterThanOrEqual(35);
    const known = new Set<string>([...ALL_CODES, ...EXPECTED.errors, ...EXPECTED.warnings]);
    for (const [message, , mapped] of rows) {
      const named = [...(mapped as string).matchAll(/`([a-z]+\.[a-z0-9_]+)`/g)].map((m) => m[1] as string);
      const none = /^none\b/.test(mapped as string) || /\bnone\b/.test(mapped as string);
      expect(named.length > 0 || none, `${message} maps to nothing`).toBe(true);
      for (const code of named) expect(known.has(code), `${message}: ${code} is not a code of 26.1 or 26.2`).toBe(true);
    }
  });
});
