// Operation entities of slice P3 (DM-200..209, DM-520, DM-700..703): how the change-set core creates,
// updates, soft-deletes and restores `projects` and creates and edits `attachments`. The pure rules come from
// the engine (`validateProject`, the lifecycle table); what reads the database (key and plan-name
// uniqueness, goals, groups, users) lives here. OWN-D24: `rank` is a plain field (the position inside a group): nothing here renumbers
// it, clears it or restores it on a lifecycle change, a delete or a restore.
import { z } from 'zod';
import { waitSpan, ALLOWED_FROM, PLAN_LIFECYCLES, shiftWorkingDays, workingDayShift, isClosedLifecycle, planName, transitionAllowed, validateProject } from '@pp/engine/internal';
import type { Issue } from '@pp/engine/internal';
import { ATTACHMENT_DEFAULTS, AttachmentSchema, EMPTY_BRIEF, INTERNAL_FIELDS, PROJECT_DEFAULTS, ProjectSchema, attachmentFields, epicRefKeysOf, projectCreateShape, projectPatchShape } from '@pp/schema';
import type { CheckArgs, EntityDef, RuleError, StoredDoc, WorkingSet } from '../services/changes/entity-def.ts';
import type { OpWarning } from '../registry/types.ts';
import { followMilestoneDates } from './follow.ts';
import { docAfter, docsAfter, storedOf } from './pending.ts';
import { groupBy } from '../services/changes/stored.ts';
import { RESTRICTED_NAME, seesProject } from './visible.ts';
import { ARCHIVED_CODE, ARCHIVED_MESSAGE, IN_THE_APP } from '../services/changes/archived.ts';

export type Check = (args: CheckArgs) => Promise<{ errors: RuleError[]; warnings?: OpWarning[] }>;
export type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- stored documents are untyped JSON here; the stored schema validates them

export const asError = (issue: Issue): RuleError => ({ kind: 'validation', code: issue.code, message: issue.message, path: issue.path, ...(issue.params ? { params: issue.params } : {}) });
export const asWarning = (issue: Issue): OpWarning => ({ code: issue.code, severity: 'warning', message: issue.message, path: issue.path, ...(issue.params ? { params: issue.params } : {}) });
export const bad = (code: string, message: string, path: string, kind: RuleError['kind'] = 'validation', params?: Record<string, unknown>): RuleError => ({ kind, code, message, path, ...(params ? { params } : {}) });

const isPlanLifecycle = (lifecycle: string): boolean => (PLAN_LIFECYCLES as readonly string[]).includes(lifecycle);
/** In the plan means a plan lifecycle, not deleted (OWN-D22; the rank plays no part) and not archived (OWN-D148). */
const eligible = (doc: Loose): boolean => isPlanLifecycle(String(doc.lifecycle)) && (doc.deletedAt === null || doc.deletedAt === undefined) && doc.archived !== true;

// ---- create, update, delete -------------------------------------------------------------------------------------

async function prepareCreate({ data, today }: { data: Record<string, unknown>; today: string }): Promise<Record<string, unknown>> {
  const d = data as Loose;
  const lifecycle = String(d.lifecycle ?? PROJECT_DEFAULTS.lifecycle);
  const { brief, closure, rank, ...rest } = d;
  const closed = isClosedLifecycle(lifecycle);
  return {
    ...structuredClone(PROJECT_DEFAULTS),
    ...rest,
    brief: (brief as string | null | undefined) ?? EMPTY_BRIEF,
    rank: (rank as number | null | undefined) ?? null,
    externalRefKeys: epicRefKeysOf((d.epic as string | null | undefined) ?? null), // OWN-D44: the lookup key of the epic
    remainingAsOf: d.remainingDays === undefined || d.remainingDays === null ? null : today,
    // DM-203: a closure is built when the date is given; a closure sent with an open lifecycle carries a placeholder kind that the rule reports
    closure: closure && (closure as Loose).date ? { date: (closure as Loose).date, outcome: (closure as Loose).outcome ?? '', kind: closed ? lifecycle : 'complete', previousRank: null } : null,
  };
}

function prepareUpdate({ before, current, data, restore, today, state }: { before: StoredDoc; current: StoredDoc; data: Record<string, unknown>; restore: boolean; today: string; state: Record<string, unknown> }): { next: StoredDoc; errors: RuleError[] } {
  const errors: RuleError[] = [];
  const d = data as Loose;
  const cur = current as Loose;
  const next: Loose = { ...cur };

  if (restore) {
    // API-173, DM-207 (OWN-D24): clears `deletedAt`; the rank stays as it is (a `rank` in the request replaces it)
    next.deletedAt = null;
    next.deletedPreviousRank = null;
    if (d.rank !== undefined) next.rank = d.rank;
    return { next: next as StoredDoc, errors };
  }

  // OWN-D148: archive and unarchive are a change of their own (`{ archived }` and nothing else), and an archived project takes no other change
  if ('archived' in d) {
    if (Object.keys(d).length > 1) return { next: next as StoredDoc, errors: [bad('project.archive_alone', 'Archive or unarchive a project in a change of its own: send archived and no other field.', '/archived')] };
    next.archived = d.archived === true;
    return { next: next as StoredDoc, errors };
  }
  if (cur.archived === true) return { next: next as StoredDoc, errors: [bad(ARCHIVED_CODE, ARCHIVED_MESSAGE, '')] };

  for (const [key, value] of Object.entries(d)) {
    if (!['brief', 'closure', 'rank', 'key', 'deletedAt', 'carry'].includes(key)) next[key] = value;
  }
  if (d.carry !== undefined) state.carry = d.carry; // P5 (OWN-D76): read by `startMoveCascade` and `check`; never stored
  if (d.key !== undefined && d.key !== cur.key) {
    // DM-206: the old key is kept for redirects, until today
    next.previousKeys = [...((cur.previousKeys as { key: string; until: string }[]) ?? []), { key: cur.key, until: today }];
    next.key = d.key;
  }
  if (d.brief !== undefined) next.brief = d.brief; // OWN-D11: one text; null clears it
  if ('remainingDays' in d) next.remainingAsOf = d.remainingDays === null ? null : today; // DM-208
  // UC-18 (OWN-D63): the entered size changes and the remaining days were not sent: the work that was added (or cut) is work that remains, so the
  // remaining days change by the same amount (never below 0, never above the size). Listed in `sideEffects`.
  if (typeof d.sizeDays === 'number' && typeof cur.sizeDays === 'number' && d.sizeDays !== cur.sizeDays && !('remainingDays' in d) && typeof cur.remainingDays === 'number') {
    next.remainingDays = Math.round(Math.min(d.sizeDays, Math.max(0, cur.remainingDays + (d.sizeDays - cur.sizeDays))) * 1000) / 1000;
    next.remainingAsOf = today;
    state.ownSideEffects = [...((state.ownSideEffects as string[] | undefined) ?? []), '/remainingDays'];
  }
  if ('finishDate' in d) state.finishSent = true; // UC-24: the caller placed the finish itself
  next.externalRefKeys = epicRefKeysOf((next.epic as string | null | undefined) ?? null); // OWN-D44

  const from = String(cur.lifecycle);
  const to = String(next.lifecycle);
  if (to !== from) {
    if (!transitionAllowed(from, to)) {
      errors.push(bad('lifecycle_transition_invalid', `A project cannot go from ${from} to ${to}.`, '/lifecycle', 'lifecycle', { from, to, allowedFrom: [...(ALLOWED_FROM[to] ?? [])] }));
    } else if (isClosedLifecycle(to)) {
      // closing, or deferred to cancelled (DM-700); OWN-D24: the rank stays, `previousRank` is no longer written (an old value is carried on)
      const date = (d.closure as Loose | undefined)?.date;
      const previousRank = isClosedLifecycle(from) ? ((cur.closure as Loose | null)?.previousRank ?? null) : null;
      const outcome = (d.closure as Loose | undefined)?.outcome;
      next.closure = date ? { date, outcome: outcome ?? '', kind: to, previousRank } : null;
      // OWN-D178 (DM-203, section 21.1, API-091): deferred to cancelled needs its own closure date too; without one the stored closure was dropped without a word.
      // The rule set asks for the date only of a project that was open (a legacy closed project without a closure stays editable)
      if (!date && isClosedLifecycle(from)) errors.push(bad('project.closure_date_required', 'Closing a project needs a closure date.', '/closure/date'));
    } else {
      if (d.closure !== undefined && d.closure !== null) errors.push(bad('project.closure_kind_mismatch', 'A closure belongs to a closed project.', '/closure'));
      if (isClosedLifecycle(from)) next.closure = null; // reopen (DM-702): the closure goes
    }
  } else if (d.closure !== undefined) {
    // API-179: the closure of a project that stays closed is edited one level deep; `kind` and `previousRank` stay system-set
    if (!isClosedLifecycle(to) || d.closure === null) {
      if (!(d.closure === null && !isClosedLifecycle(to))) errors.push(bad('project.closure_kind_mismatch', 'A closure belongs to a closed project.', '/closure'));
      else next.closure = null;
    } else {
      const old = (cur.closure as Loose | null) ?? null;
      const date = d.closure.date ?? old?.date;
      if (!date) errors.push(bad('project.closure_date_required', 'A closure needs a date.', '/closure/date'));
      else next.closure = { date, outcome: d.closure.outcome === undefined ? (old?.outcome ?? '') : (d.closure.outcome ?? ''), kind: to, previousRank: old?.previousRank ?? null };
    }
  }

  if (d.rank !== undefined) next.rank = d.rank; // OWN-D24: a plain field
  void before;
  return { next: next as StoredDoc, errors };
}

// ---- the rules that read the database ---------------------------------------------------------------------------

/** OWN-D50: the total days of the project's tasks that carry days, as the change set leaves them; null when no task has days. */
async function sizedTaskDays(args: CheckArgs, projectId: string): Promise<number | null> {
  const stored = (await storedOf(args, 'tasks', 'projectId', projectId, () => args.pending.keys(), { effortDays: 1 })) as Loose[];
  const held = [...args.pendingOf('tasks').values()].filter((task): task is StoredDoc => task !== null && (task as Loose).projectId === projectId) as unknown as Loose[];
  const sized = [...stored, ...held].filter((task) => typeof task.effortDays === 'number');
  return sized.length === 0 ? null : Math.round(sized.reduce((sum, task) => sum + (task.effortDays as number), 0) * 1000) / 1000;
}

/** UC-19 (OWN-D63): the open dependencies of other live projects that wait on this project, as one warning; none when there is none. */
async function dependentsWarning(args: CheckArgs, id: string, what: string, path = '/lifecycle'): Promise<OpWarning[]> {
  // as the change set leaves them: one that is resolved together with the close (R3-FLUENT) waits no more
  const { access } = args;
  const held = [...args.pendingOf('dependencies').values()].filter((row): row is StoredDoc => row !== null && (row as Loose).target?.projectId === id && ['open', 'conflict'].includes(String((row as Loose).status)) && (row as Loose).projectId !== id) as unknown as Loose[];
  const stored = ((await storedOf(args, 'dependencies', 'target.projectId', id, () => args.pending.keys(), { projectId: 1, title: 1 }, { status: { $in: ['open', 'conflict'] } })) as Loose[]).filter((row) => row.projectId !== id);
  const rows = [...stored, ...held];
  if (rows.length === 0) return [];
  // OWN-D148: an archived dependent is not named. OWN-D175: the projects too as the change set leaves them
  const owners = [...(await docsAfter(args, 'projects', [...new Set(rows.map((row) => String(row.projectId)))], { title: 1, planTitle: 1, visibility: 1, deletedAt: 1, archived: 1 })).values()].filter((owner) => owner.deletedAt == null && owner.archived !== true) as Loose[];
  const nameOf = new Map(owners.map((owner) => [String(owner._id), seesProject(access, owner) ? String(owner.planTitle ?? owner.title) : null]));
  const live = rows.filter((row) => nameOf.has(String(row.projectId)));
  if (live.length === 0) return [];
  // a dependent the caller may not see is counted and named "Restricted project", without its dependency's title
  const list = live.slice(0, 10).map((row) => { const name = nameOf.get(String(row.projectId)); return name === null || name === undefined ? RESTRICTED_NAME : `${name} ("${String(row.title)}")`; }).join(', ');
  return [{ code: 'project.has_dependents', severity: 'warning', message: `${live.length} open ${live.length === 1 ? 'dependency waits' : 'dependencies wait'} on this project, which is now ${what}: ${list}.`, path, params: { count: live.length, dependents: list } }];
}

/** Every key a project holds: its own and the retired ones. */
const keysOf = (project: Loose | null): string[] => (project === null ? [] : [String(project.key), ...((project.previousKeys as { key: string }[] | undefined) ?? []).map((retired) => retired.key)]);
const planNameOf = (project: Loose): string => planName({ title: String(project.title), planTitle: (project.planTitle as string | null | undefined) ?? null });

/** Who holds each key that the projects of the change set have after it: those projects, and the stored ones the set does not hold (owner 2026-12-30: read once for all). */
const keyHolders = ({ db, session, pending, once }: CheckArgs): Promise<{ pending: Map<string, string[]>; stored: { keys: string[]; deleted: boolean }[] }> => once('keys', async () => {
  const held = [...pending].flatMap(([id, project]) => keysOf(project).map((key) => [key, id] as const));
  const keys = [...new Set(held.map(([key]) => key))];
  const rows = await db.collection('projects').find({ $or: [{ key: { $in: keys } }, { 'previousKeys.key': { $in: keys } }] }, { session, projection: { deletedAt: 1, key: 1, previousKeys: 1 } }).toArray();
  return {
    pending: new Map([...groupBy(held, ([key]) => key)].map(([key, pairs]) => [key, pairs.map(([, id]) => id)])),
    stored: rows.filter((row) => !pending.has(String(row._id))).map((row) => ({ keys: keysOf(row), deleted: row.deletedAt != null })),
  };
});

/** The plan names in use after the change set, by the projects it holds and by the others. */
const planNames = ({ db, session, pending, once }: CheckArgs): Promise<{ pending: Map<string, string[]>; stored: Set<string> }> => once('plan names', async () => {
  const held = [...pending].flatMap(([id, project]) => (project !== null && eligible(project) ? [[planNameOf(project), id] as const] : []));
  const others = await db.collection('projects').find({ lifecycle: { $in: ['proposed', 'active', 'paused'] }, ...IN_THE_APP }, { session, projection: { title: 1, planTitle: 1 } }).toArray();
  return { pending: new Map([...groupBy(held, ([name]) => name)].map(([name, pairs]) => [name, pairs.map(([, id]) => id)])), stored: new Set(others.filter((other) => !pending.has(String(other._id))).map(planNameOf)) };
});

const check: Check = async (args) => {
  const { db, session, action, before, after, pending, pendingOf, today, state, reversal } = args;
  if (action === 'delete' && after !== null && before !== null) return { errors: [], warnings: await dependentsWarning(args, String(after._id), 'deleted') }; // a soft delete is never refused by validation (DM-207)
  if (action === 'delete' || after === null) return { errors: [] };
  const doc = after as Loose;
  const errors: RuleError[] = [];
  const read = { session };

  const goalIds = (doc.goalIds as string[]) ?? [];
  // OWN-D175: as the change set leaves them: one that it makes, or that an undo brings back, is known; one that it deletes is not
  const everyProject = (): Loose[] => [...pending.values()].filter((other) => other !== null);
  const goals = new Map<string, Loose>();
  for (const id of goalIds) {
    const goal = await docAfter(args, 'goals', id, () => everyProject().flatMap((other) => (other.goalIds as string[] | undefined) ?? []), { archived: 1 });
    if (goal) goals.set(id, goal);
  }
  const group = doc.groupId ? await docAfter(args, 'groups', String(doc.groupId), () => everyProject().flatMap((other) => (other.groupId ? [String(other.groupId)] : [])), { _id: 1 }) : null;
  const restricted = (doc.restrictedTo as string[]) ?? [];
  const users = restricted.length > 0 ? await db.collection('users').find({ _id: { $in: restricted as never[] } }, { ...read, projection: { _id: 1, role: 1 } }).toArray() : [];

  const issues = validateProject(
    {
      id: doc._id, key: doc.key, title: doc.title, type: doc.type, lifecycle: doc.lifecycle, rank: doc.rank ?? null, startDate: doc.startDate ?? null, finishDate: doc.finishDate ?? null,
      sizeDays: doc.sizeDays ?? null, remainingDays: doc.remainingDays ?? null, goalIds, groupId: doc.groupId ?? null, visibility: doc.visibility, restrictedTo: restricted,
      brief: doc.brief ?? null, closure: doc.closure ?? null, deletedAt: doc.deletedAt ?? null,
    },
    {
      today,
      knownGoalIds: new Set(goals.keys()),
      archivedGoalIds: new Set(reversal ? [] : [...goals].filter(([, goal]) => goal.archived === true).map(([id]) => id)), // an undo puts a goal back, it does not add it (OWN-D175)
      beforeGoalIds: (before?.goalIds as string[] | undefined) ?? [],
      knownGroupIds: new Set(group ? [String(doc.groupId)] : []),
      ...(restricted.length > 0 ? { users: new Map(users.map((user) => [String(user._id), String(user.role)])) } : {}),
      beforeLifecycle: before ? String(before.lifecycle) : null,
      before: before ? { type: String(before.type), lifecycle: String(before.lifecycle), startDate: (before.startDate as string | null | undefined) ?? null, deletedAt: before.deletedAt ?? null, closureDate: ((before.closure as Loose | null | undefined)?.date as string | undefined) ?? null } : null, // P22 (OWN-D79)
    },
  );
  errors.push(...issues.filter((issue) => issue.severity === 'error').map(asError));
  const warnings = issues.filter((issue) => issue.severity === 'warning').map(asWarning);

  // OWN-D148: what an archive leaves behind: the open dependencies of other projects that wait on this one stay, pointing at a project the plan no longer has
  if (before !== null && before.archived !== true && doc.archived === true) return { errors, warnings: [...warnings, ...(await dependentsWarning(args, String(doc._id), 'archived', '/archived'))] };
  // an unarchived project is back in the plan: its plan name must still be free (DM-629, judged below with the other rules)

  // UC-19, UC-21 (OWN-D63): what a lifecycle change leaves behind
  const lifecycleChanged = before !== null && before.lifecycle !== doc.lifecycle;
  if (lifecycleChanged && (doc.lifecycle === 'cancelled' || doc.lifecycle === 'deferred')) warnings.push(...(await dependentsWarning(args, String(doc._id), String(doc.lifecycle))));
  if (lifecycleChanged && doc.lifecycle === 'complete') {
    const closureDate = typeof (doc.closure as Loose | null)?.date === 'string' ? String((doc.closure as Loose).date) : today;
    const held = (entity: string): Loose[] => [...pendingOf(entity).values()].filter((row): row is StoredDoc => row !== null && (row as Loose).projectId === doc._id) as unknown as Loose[];
    const stored = async (entity: string): Promise<Loose[]> => (await storedOf(args, entity, 'projectId', String(doc._id), () => pending.keys(), { status: 1, kind: 1, startDate: 1, days: 1 })) as Loose[];
    const tasks = [...(await stored('tasks')), ...held('tasks')].filter((task) => task.status !== 'done').length;
    const milestones = [...(await stored('milestones')), ...held('milestones')].filter((m) => m.kind === 'milestone' && m.status !== 'done').length;
    const waits = [...(await stored('waits')), ...held('waits')].filter((wait) => (waitSpan(String(wait.startDate), Number(wait.days))?.endDate ?? '') > closureDate).length;
    if (tasks + milestones + waits > 0) {
      const parts = [tasks > 0 ? `${tasks} ${tasks === 1 ? 'task' : 'tasks'} not done` : '', milestones > 0 ? `${milestones} ${milestones === 1 ? 'milestone' : 'milestones'} not done` : '', waits > 0 ? `${waits} ${waits === 1 ? 'wait' : 'waits'} ending after the closure date` : ''].filter((part) => part !== '');
      warnings.push({ code: 'project.closed_with_open_work', severity: 'warning', message: `The project is closed as complete with ${parts.join(', ')}.`, path: '/lifecycle', params: { tasks, milestones, waits } });
    }
  }
  // P5 (OWN-D76): a start moved without its waits can leave a wait that ends before it: the warning a write of the wait itself gives (UC-09)
  if (state.carry === false && before !== null && doc.type === 'work' && typeof doc.startDate === 'string' && before.startDate !== doc.startDate) {
    const start = doc.startDate;
    const waits = ((await storedOf(args, 'waits', 'projectId', String(doc._id), () => pending.keys(), { name: 1, startDate: 1, days: 1 })) as Loose[]).sort((a, b) => (`${String(a.startDate)} ${String(a._id)}` < `${String(b.startDate)} ${String(b._id)}` ? -1 : 1));
    for (const wait of waits) {
      const end = waitSpan(String(wait.startDate), Number(wait.days))?.endDate;
      if (end !== undefined && end < start) warnings.push({ code: 'wait.before_start', severity: 'warning', message: `The wait "${String(wait.name)}" ends on ${end}, before the project starts on ${start}; it pauses nothing.`, path: '/startDate', params: { endDate: end, projectStart: start } });
    }
  }
  // UC-21: a project cannot be complete before it started (a project cancelled or deferred before its start is fine)
  const closure = doc.closure as Loose | null;
  if (doc.lifecycle === 'complete' && closure && typeof closure.date === 'string' && typeof doc.startDate === 'string' && closure.date < doc.startDate && (action === 'create' || before === null || (before.closure as Loose | null)?.date !== closure.date || before.startDate !== doc.startDate)) {
    errors.push(bad('project.closure_before_start', `The closure date ${closure.date} is before the project's start date ${doc.startDate}.`, '/closure/date', 'validation', { date: closure.date, startDate: doc.startDate }));
  }

  // OWN-D50: once any task carries days the size is the task total; an entered size or remaining days is refused, never stored and ignored.
  // Only a write that sets one of them is judged, so an untouched project is never blocked; null clears them and is always allowed.
  const sizeSet = (key: 'sizeDays' | 'remainingDays'): boolean => doc[key] !== null && doc[key] !== undefined && (action === 'create' || before === null || before[key] !== doc[key]);
  if (sizeSet('sizeDays') || sizeSet('remainingDays')) {
    const total = await sizedTaskDays(args, String(doc._id));
    if (total !== null) errors.push(bad('project.size_from_tasks', `The size comes from the task days (${total} days); remove the days from every task to enter a size.`, sizeSet('sizeDays') ? '/sizeDays' : '/remainingDays', 'validation', { taskDays: total }));
  }

  // DM-330, ruling Q8: a project changed to an event must hold no task and no undated milestone or deadline (the documents
  // this change set touches are judged by their own rules, which read the project as it will be)
  if (doc.type === 'event' && action === 'update' && before !== null && before.type !== 'event') {
    const touchedTasks = [...pendingOf('tasks').keys()];
    const touchedMilestones = [...pendingOf('milestones').keys()];
    const taskCount = await db.collection('tasks').countDocuments({ projectId: doc._id, _id: { $nin: touchedTasks as never[] } }, read);
    if (taskCount > 0) errors.push(bad('task.on_event_project', 'An event has no tasks; this project still has some.', '/type', 'validation', { taskCount }));
    const touchedWaits = [...pendingOf('waits').keys()];
    const waitCount = await db.collection('waits').countDocuments({ projectId: doc._id, _id: { $nin: touchedWaits as never[] } }, read);
    if (waitCount > 0) errors.push(bad('wait.on_event_project', 'An event has no waits; this project still has some.', '/type', 'validation', { waitCount }));
    const undated = await db.collection('milestones').find({ projectId: doc._id, kind: { $in: ['milestone', 'deadline'] }, date: null, _id: { $nin: touchedMilestones as never[] } }, { ...read, sort: { number: 1, _id: 1 } }).toArray();
    for (const milestone of undated) {
      const number = (milestone.number as number | null) ?? null; // null for a deadline
      errors.push(bad('milestone.date_required', `Milestone ${number === null ? String(milestone.name) : String(number)} needs a date before the project can become an event.`, '/kind', 'validation', { milestoneId: String(milestone._id), number, name: String(milestone.name) }));
    }
  }

  // DM-008, DM-206: the key is unique among keys and retired keys, and soft-deleted projects keep theirs
  // OWN-D175: judged on every key this change set takes: the new one, and each that a second rename in the set only passed over (it is retired as well)
  const had = new Set(keysOf(before));
  const taken = keysOf(doc).filter((key, index) => !had.has(key) || (index === 0 && before?.key !== key));
  if (taken.length > 0) {
    const holders = await keyHolders(args);
    const others = new Set(taken.flatMap((key) => holders.pending.get(key) ?? []).filter((id) => id !== doc._id));
    for (let count = others.size; count > 0; count -= 1) errors.push(bad('project.key_duplicate', 'This key is already used.', '/key', 'duplicate'));
    const holder = holders.stored.find((project) => project.keys.some((key) => taken.includes(key)));
    const own = keysOf(doc).lastIndexOf(String(doc.key)) > 0; // a retired key is not reused, not even by its own project
    if (holder !== undefined || own) {
      // V3: a soft-deleted holder is not identified; the code is generic
      const hidden = holder?.deleted === true;
      errors.push(hidden ? bad('value_unavailable', 'That value is unavailable.', '/key', 'duplicate') : bad('project.key_duplicate', 'This key is already used.', '/key', 'duplicate'));
    }
  }

  // DM-629, owner ruling R16: no two plan projects share a plan name (OWN-D22: a plan project is not deleted and in a plan lifecycle, ranked or not)
  if (eligible(doc)) {
    const mine = planNameOf(doc);
    const names = await planNames(args);
    const clash = names.stored.has(mine) || (names.pending.get(mine) ?? []).some((id) => id !== doc._id);
    if (clash) errors.push(bad('project.plan_name_duplicate', 'Another plan project has the same plan name.', '/title'));
  }
  return { errors, warnings };
};

// ---- OWN-D62: a start-date move carries the project's dated items ------------------------------------------------------

/**
 * OWN-D62 (2026-12-21): when the start date of a work project moves from one day to another, its milestones that are not done and
 * its waits move with it by the same number of working days (`workingDayShift`), in the same change set, as cascade records (so one
 * undo puts everything back and a dry run lists them in `sideEffects`). Not moved: deadlines (outside commitments), done milestones,
 * undated milestones, and any milestone or wait the change set itself names (the caller placed it). A start
 * date set for the first time or cleared moves nothing. The migration channel and an undo are left alone.
 * P5 (OWN-D76): `carry: false` in the write saves the start alone: nothing is carried, an event's finish included.
 */
async function startMoveCascade(ws: WorkingSet): Promise<{ errors: (RuleError & { slotId: string })[] }> {
  if (ws.channel === 'migration' || ws.reversal) return { errors: [] }; // an undo restores exactly what the original wrote
  const moved = ws.slotsOf('projects').filter((slot) => {
    if (!slot.before || !slot.after || slot.createdHere || slot.state.cascadeOnly || slot.state.carry === false) return false;
    const [from, to] = [(slot.before as Loose).startDate, (slot.after as Loose).startDate];
    return typeof from === 'string' && typeof to === 'string' && from !== to && slot.after.deletedAt == null;
  });
  // owner 2026-12-30: the dated items of all of them in one read
  const rowsOf = async (entity: string, filter: Record<string, unknown>): Promise<Map<string, Loose[]>> => {
    if (moved.length === 0) return new Map<string, Loose[]>();
    const rows = (await ws.db.collection(entity).find({ projectId: { $in: moved.map((slot) => slot.id) }, ...filter }, { session: ws.session, projection: { projectId: 1, date: 1 } }).toArray()) as Loose[];
    await ws.prefetch(entity, rows.map((row) => String(row._id)));
    return groupBy(rows, (row) => String(row.projectId));
  };
  const milestones = await rowsOf('milestones', { kind: 'milestone', status: { $ne: 'done' }, date: { $type: 'string' } });
  const waits = await rowsOf('waits', {});
  for (const slot of moved) {
    const before = slot.before as Loose;
    const after = slot.after as Loose;
    if (after.type === 'event' && before.type === 'event') {
      // UC-24 (OWN-D64, owner: yes) as amended by OWN-D150 (a): an event keeps its length in working days and its milestones keep their place in it: the
      // finish and the milestones that are not done move by the same number of working days as the start (BR-MOVE-1: weekends and holidays skipped; a date
      // on one counts as the working day after it), unless the change set placed them itself. Deadlines stay. One rule with the Roadmap bar and Shift dates.
      const days = workingDayShift(before.startDate, after.startDate);
      if (!slot.state.finishSent && typeof after.finishDate === 'string' && after.finishDate === before.finishDate) {
        const finish = shiftWorkingDays(after.finishDate, days);
        if (finish !== after.finishDate) {
          slot.after = { ...after, finishDate: finish } as unknown as StoredDoc;
          slot.state.ownSideEffects = [...((slot.state.ownSideEffects as string[] | undefined) ?? []), '/finishDate'];
        }
      }
      const held = new Set(ws.slotsOf('milestones').map((other) => other.id));
      for (const row of milestones.get(slot.id) ?? []) {
        if (held.has(String(row._id)) || shiftWorkingDays(String(row.date), days) === row.date) continue; // named by the change set, or it stays where it is
        const target = await ws.load('milestones', String(row._id));
        const doc = target?.after as Loose | null | undefined;
        if (!target || !doc || typeof doc.date !== 'string') continue;
        const date = shiftWorkingDays(doc.date, days);
        if (date !== doc.date) target.after = { ...doc, date } as unknown as StoredDoc;
      }
      continue;
    }
    if (after.type !== 'work' || before.type !== 'work') continue;
    const shift = workingDayShift(before.startDate, after.startDate);
    if (shift === 0) continue;
    const move = async (entity: 'milestones' | 'waits', rows: readonly Loose[], field: 'date' | 'startDate'): Promise<void> => {
      const held = new Set(ws.slotsOf(entity).map((other) => other.id));
      for (const row of rows) {
        const id = String(row._id);
        if (held.has(id)) continue; // named by the change set itself: the caller's value stands
        const target = await ws.load(entity, id);
        const doc = target?.after as Loose | null | undefined;
        if (!target || !doc || typeof doc[field] !== 'string') continue;
        target.after = { ...doc, [field]: shiftWorkingDays(doc[field] as string, shift) } as unknown as StoredDoc;
      }
    };
    await move('milestones', milestones.get(slot.id) ?? [], 'date');
    await move('waits', waits.get(slot.id) ?? [], 'startDate');
  }
  await followMilestoneDates(ws); // UC-23: a needed-by date that equalled a moved milestone follows it
  return { errors: [] };
}

export const projectsDef: EntityDef = {
  entity: 'projects',
  collection: 'projects',
  idPrefix: 'prj',
  createSchema: projectCreateShape as unknown as z.ZodObject<z.ZodRawShape>,
  patchSchema: projectPatchShape as unknown as z.ZodObject<z.ZodRawShape>,
  stored: ProjectSchema as unknown as z.ZodType,
  projectIdOf: (doc) => doc._id,
  label: (doc) => String(doc.title),
  softDelete: true,
  prepareCreate: (args) => prepareCreate(args),
  prepareUpdate: (args) => prepareUpdate(args),
  softDeleteDoc: (current, now) => ({ ...current, deletedAt: now }), // OWN-D24: the rank stays
  afterOperations: startMoveCascade,
  check,
  derivedPaths: ['/externalRefKeys'],
  tokenHiddenPaths: ['/restrictedTo'],
  internalPaths: INTERNAL_FIELDS.projects as readonly string[],
};

// ---- attachments ------------------------------------------------------------------------------------------------

const attachmentCheck: Check = async ({ db, session, after, before, pendingOf }) => {
  const projectId = String((after ?? before)?.projectId);
  // a project created or changed in the same change set is read from the set, not from the database
  const pending = pendingOf('projects').get(projectId);
  const project = pending !== undefined ? pending : await db.collection('projects').findOne({ _id: projectId as never }, { session, projection: { deletedAt: 1 } });
  // DM-207: the children of a soft-deleted project are read-only
  if (!project || project.deletedAt != null) return { errors: [bad('reference_unresolved', 'The project does not exist or is deleted.', '/projectId')] };
  return { errors: [] };
};

export const attachmentsDef: EntityDef = {
  entity: 'attachments',
  collection: 'attachments',
  idPrefix: 'att',
  createSchema: z.strictObject({
    projectId: attachmentFields.projectId,
    title: attachmentFields.title,
    url: attachmentFields.url,
    kind: attachmentFields.kind,
    note: attachmentFields.note.default(ATTACHMENT_DEFAULTS.note),
  }),
  patchSchema: z.strictObject({ title: attachmentFields.title, url: attachmentFields.url, kind: attachmentFields.kind, note: attachmentFields.note }).partial(),
  stored: AttachmentSchema as unknown as z.ZodType,
  projectIdOf: (doc) => String(doc.projectId),
  label: (doc) => String(doc.title),
  check: attachmentCheck,
  internalPaths: INTERNAL_FIELDS.attachments as readonly string[],
};

export const PROJECT_ENTITIES: readonly EntityDef[] = [projectsDef, attachmentsDef];
