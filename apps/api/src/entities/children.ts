// Operation entities of slice P4a (DM-300..304, DM-330..332, DM-780..783): how the change-set core creates, updates and
// deletes `milestones` (kinds milestone and deadline; Y10, Y11) and `tasks` (Y8). The pure rules come from the
// engine (`validateMilestone`, `validateTask`); what reads other documents (the numbering, the project's kind, the
// milestone a task leads to, the references a delete would orphan) lives here.
import type { ClientSession, Document } from 'mongodb';
import { z } from 'zod';
import { PLAN_LIFECYCLES, deleteReferencedIssue, milestonePlannedDates, placeMilestones, taskNameKey, validateMilestone, validateTask } from '@pp/engine/internal';
import { INTERNAL_FIELDS, MILESTONE_DEFAULTS, MilestoneSchema, TASK_DEFAULTS, TaskSchema, externalRefKeysOf, milestoneCreateShape, milestonePatchShape, taskCreateShape, taskPatchShape } from '@pp/schema';
import type { CheckArgs, EntityDef, RuleError, StoredDoc, WorkingSet, WorkingSlot } from '../services/changes/entity-def.ts';
import { asError, asWarning, bad } from './projects.ts';
import { followMilestoneDates } from './follow.ts';
import { docAfter, storedOf } from './pending.ts';
import type { Check, Loose } from './projects.ts';
import { groupBy } from '../services/changes/stored.ts';

const read = (session: ClientSession) => ({ session });
const refsOf = (doc: Loose): { system: string; key: string }[] => (doc.externalRefs as { system: string; key: string }[] | undefined) ?? [];

/** The project a child belongs to as this change set leaves it: the pending document when the set touches it, else the stored one. */
export const projectOf = (args: CheckArgs, id: string): Promise<Loose | null> => docAfter(args, 'projects', id, projectsOf(args), { type: 1, deletedAt: 1, nextMilestoneNumber: 1, startDate: 1 });
/** The projects of all records of this entity in the change set. */
const projectsOf = (args: CheckArgs) => (): string[] => [...args.pending.values()].flatMap((doc) => (doc === null ? [] : [String((doc as Loose).projectId)]));

const projectGone = (): RuleError[] => [bad('reference_unresolved', 'The project does not exist or is deleted.', '/projectId')];

// ---- milestones -------------------------------------------------------------------------------------------------

function prepareMilestoneCreate({ data, state }: { data: Record<string, unknown>; state: Record<string, unknown> }): Promise<Record<string, unknown>> {
  const d = data as Loose;
  const doc: Loose = { ...structuredClone(MILESTONE_DEFAULTS), ...d };
  // OWN-D85: the number asked for is kept beside the document; `renumberMilestones` puts the milestone there (or at the end) and the others make room
  if (doc.kind === 'milestone') {
    if ('number' in d) state.wanted = d.number;
    doc.number = null;
  } else if (doc.number !== null) doc.number = 1; // a deadline has no number: the check refuses any (`milestone.key_date_number_forbidden`)
  doc.externalRefKeys = externalRefKeysOf(refsOf(doc));
  return Promise.resolve(doc);
}

function prepareMilestoneUpdate({ current, data, state }: { before: StoredDoc; current: StoredDoc; data: Record<string, unknown>; restore: boolean; today: string; channel: string; state: Record<string, unknown> }): { next: StoredDoc; errors: RuleError[] } {
  const errors: RuleError[] = [];
  const cur = current as Loose;
  const next: Loose = { ...cur };
  for (const [key, value] of Object.entries(data)) {
    if (key === 'kind' || key === 'projectId') {
      // DM-304, V17: the kind never changes; a milestone never moves to another project
      if (value !== cur[key]) errors.push(bad('immutable_field', key === 'kind' ? 'The kind of a milestone cannot change; delete it and create the other kind.' : 'A milestone cannot move to another project.', `/${key}`));
    } else if (key === 'number') {
      if (cur.kind === 'milestone') state.wanted = value; // OWN-D85: judged and written in `renumberMilestones`
      else if (value !== null) errors.push(bad('milestone.key_date_number_forbidden', 'A deadline has no number.', '/number'));
    } else {
      next[key] = value;
    }
  }
  // OWN-D37: there is no actual date and no date confirmation; an undated milestone marked done is dated in `stampDoneDates` (OWN-D80)
  next.externalRefKeys = externalRefKeysOf(refsOf(next));
  return { next: next as StoredDoc, errors };
}

/** The tasks and dependencies that reference a milestone, as the change set leaves them (DM-300 referential rules). */
async function referrersOf(ws: WorkingSet, milestoneId: string): Promise<{ tasks: Map<string, WorkingSlot | null>; dependencies: Map<string, WorkingSlot | null> }> {
  const found = { tasks: new Map<string, WorkingSlot | null>(), dependencies: new Map<string, WorkingSlot | null>() };
  const keep = (map: Map<string, WorkingSlot | null>, slots: WorkingSlot[], docs: Document[], holds: (doc: Loose) => boolean): void => {
    const bySlot = new Map(slots.map((slot) => [slot.id, slot]));
    // a document the change set holds is judged by its state after the operations before the delete (an earlier operation that deletes or re-points it clears the reference)
    for (const doc of docs) {
      const slot = bySlot.get(String(doc._id));
      if (!slot) map.set(String(doc._id), null);
      else if (slot.after && holds(slot.after)) map.set(slot.id, slot);
    }
    for (const slot of slots) if (slot.after && holds(slot.after)) map.set(slot.id, slot);
  };
  const tasks = await ws.db.collection('tasks').find({ milestoneId }, { ...read(ws.session), projection: { _id: 1 } }).toArray();
  keep(found.tasks, ws.slotsOf('tasks'), tasks, (doc) => doc.milestoneId === milestoneId);
  const dependencies = await ws.db.collection('dependencies').find({ $or: [{ milestoneId }, { 'target.milestoneId': milestoneId }] }, { ...read(ws.session), projection: { _id: 1 } }).toArray();
  keep(found.dependencies, ws.slotsOf('dependencies'), dependencies, (doc) => doc.milestoneId === milestoneId || (doc.target as Loose | null | undefined)?.milestoneId === milestoneId);
  return found;
}

/**
 * OWN-D80: a milestone of a work project that this change set marks done and leaves without a date is dated its planned (calculated) date, or today (the settings' time zone) when it has none (owner, 2026-12-22), so it stays where it was shown. The planned date is the forecast (OWN-D95). A date it has, or that the set sends, is kept. It is judged on the state after
 * every operation, so the order of the operations does not matter. One that was already done stays as it is, and so does everything during an
 * undo, a redo or the migration. The date is reported as a side effect of the caller's own document.
 */
/**
 * Owner request 2026-12-22: the planned (calculated) date of a milestone as this change set leaves the project (OWN-D95, `milestonePlannedDates`), or null
 * when it has none. The snapshot holds what that walk reads: the project, its milestones, tasks, waits and assignments, the people and the settings; the
 * set's pending documents win over the stored ones (as `projectFinishAfter` in links.ts).
 */
async function plannedDateAfter(ws: WorkingSet, projectId: string, milestoneId: string): Promise<string | null> {
  const merged = async (entity: string, filter: Record<string, unknown>, keep: (doc: Loose) => boolean): Promise<Loose[]> => {
    const slots = ws.slotsOf(entity);
    const stored = (await ws.db.collection(entity).find({ $and: [filter, { _id: { $nin: slots.map((slot) => slot.id) as never[] } }] }, read(ws.session)).toArray()) as Loose[];
    return [...stored, ...slots.map((slot) => slot.after as Loose | null).filter((doc): doc is Loose => doc !== null && keep(doc))].map((doc) => ({ ...doc, id: doc._id }));
  };
  const own = (doc: Loose): boolean => String(doc.projectId) === projectId;
  const [settings] = await merged('settings', {}, () => true);
  const [project] = await merged('projects', { _id: projectId }, (doc) => String(doc._id) === projectId);
  if (!settings || !project) return null;
  const snapshot = {
    settings, projects: [project], people: await merged('people', {}, () => true),
    milestones: await merged('milestones', { projectId }, own), tasks: await merged('tasks', { projectId }, own), waits: await merged('waits', { projectId }, own), assignments: await merged('assignments', { projectId }, own),
  };
  return milestonePlannedDates(snapshot as never, ws.today, projectId)[milestoneId] ?? null;
}

async function stampDoneDates(ws: WorkingSet): Promise<void> {
  if (ws.channel === 'migration' || ws.reversal) return;
  for (const slot of ws.slotsOf('milestones')) {
    const doc = slot.after as Loose | null;
    if (slot.state.cascadeOnly || doc === null || doc.kind !== 'milestone' || doc.status !== 'done' || (doc.date ?? null) !== null || (slot.before as Loose | null)?.status === 'done') continue;
    const held = ws.slotsOf('projects').find((other) => other.id === String(doc.projectId))?.after as Loose | null | undefined;
    const project = held ?? (await ws.db.collection('projects').findOne({ _id: doc.projectId as never }, { ...read(ws.session), projection: { type: 1 } })) as Loose | null;
    if (project?.type !== 'work') continue; // an event's milestone needs a date: the rule `milestone.date_required` answers
    slot.after = { ...doc, date: (await plannedDateAfter(ws, String(doc.projectId), slot.id)) ?? ws.today } as unknown as StoredDoc;
    slot.state.ownSideEffects = [...((slot.state.ownSideEffects as string[] | undefined) ?? []), '/date'];
  }
}

/** What is wrong with a requested number, or null. N is the number of milestones the project has after the change set. */
function wantedProblem(value: unknown, count: number): RuleError | null {
  const message = `Enter a whole number from 1 to ${count}.`;
  if (typeof value !== 'number') return bad('milestone.number_required', message, '/number');
  const code = !Number.isInteger(value) ? 'invalid_type' : value < 1 ? 'too_small' : value > count ? 'too_big' : null; // API-028: the spelling of a schema's own range errors
  return code === null ? null : bad(code, message, '/number', 'validation', { minimum: 1, maximum: count });
}

/**
 * OWN-D85: the milestones of a project are numbered 1 to N, no gaps, no duplicates, after every change set that adds or deletes one or names a number, an undo and a
 * redo included. A new one goes to the end unless a number is sent. A sent number is the one the milestone has AFTER the change set: it is put in there and the others
 * keep their order around it. Every other milestone whose number changes is written in the same change set as a side effect (its version rises). In an undo the
 * numbers of the milestones the original created, deleted or moved are what is put back (one that no longer fits goes to the end) and the rest is worked out again, so
 * milestones added since keep a place. The project's counter is always N + 1: its write also makes two changes to the same list wait for each other.
 */
async function renumberMilestones(ws: WorkingSet): Promise<(RuleError & { slotId: string })[]> {
  const errors: (RuleError & { slotId: string })[] = [];
  const slots = ws.slotsOf('milestones').filter((slot) => ((slot.after ?? slot.before) as Loose | null)?.kind === 'milestone');
  const numberOf = (doc: StoredDoc | null): number | null => ((doc as Loose | null)?.number as number | null | undefined) ?? null;
  const wantedOf = (slot: WorkingSlot): unknown => {
    if (!ws.reversal) return slot.state.wanted; // undefined: none was sent
    return !slot.state.cascadeOnly && (slot.createdHere || numberOf(slot.before) !== numberOf(slot.after)) ? numberOf(slot.after) : undefined;
  };
  const projectIds = new Set(slots.filter((slot) => slot.createdHere || slot.after === null || wantedOf(slot) !== undefined).map((slot) => String(((slot.after ?? slot.before) as Loose).projectId)));
  if (projectIds.size === 0) return errors;
  // owner 2026-12-30: the lists of all these projects in one read
  const lists = groupBy((await ws.db.collection('milestones').find({ projectId: { $in: [...projectIds] }, kind: 'milestone' }, { ...read(ws.session), projection: { projectId: 1, number: 1 }, sort: { _id: 1 } }).toArray()) as unknown as { _id: string; projectId: string; number: number | null }[], (row) => row.projectId);
  const slotsByProject = groupBy(slots, (slot) => String(((slot.after ?? slot.before) as Loose).projectId));
  const inSet = new Set(ws.slotsOf('projects').map((slot) => slot.id));
  await ws.prefetch('projects', [...projectIds].filter((id) => !inSet.has(id)));
  for (const projectId of projectIds) {
    const own = new Map((slotsByProject.get(projectId) ?? []).map((slot) => [slot.id, slot]));
    const stored = lists.get(projectId) ?? [];
    const added = [...own.values()].filter((slot) => slot.createdHere && slot.after !== null).sort((a, b) => a.opIndex - b.opIndex);
    const rows = [
      ...stored.filter((row) => own.get(row._id)?.after !== null).map((row) => ({ id: row._id, number: row.number })), // no slot: not in the change set, so it stays
      ...added.map((slot) => ({ id: slot.id, number: null })),
    ];
    const taken = new Set<unknown>();
    const placed = rows.map((row) => {
      const slot = own.get(row.id);
      const wanted = slot ? wantedOf(slot) : undefined;
      if (slot && wanted !== undefined && !ws.reversal) {
        const problem = wantedProblem(wanted, rows.length) ?? (taken.has(wanted) ? bad('milestone.number_duplicate', `Two milestones of this change ask for number ${String(wanted)}.`, '/number', 'validation', { number: wanted }) : null);
        if (problem) errors.push({ ...problem, slotId: slot.id });
        taken.add(wanted);
      }
      return { ...row, wanted: typeof wanted === 'number' ? wanted : null };
    });
    if (errors.length > 0) continue;
    for (const [index, id] of placeMilestones(placed).entries()) {
      const number = index + 1;
      const current = own.get(id);
      if ((current ? numberOf(current.after) : (stored.find((row) => row._id === id)?.number ?? null)) === number) continue;
      const slot = current ?? (await ws.load('milestones', id));
      if (!slot?.after) continue;
      slot.after = { ...slot.after, number };
      // shifted, not asked for, on a milestone the caller also edits: reported as a side effect of that edit
      if (!slot.state.cascadeOnly && !slot.createdHere && slot.state.wanted === undefined) slot.state.ownSideEffects = [...((slot.state.ownSideEffects as string[] | undefined) ?? []), '/number'];
    }
    const project = await ws.load('projects', projectId); // null: the check reports the missing project
    if (project?.after && project.after.nextMilestoneNumber !== rows.length + 1) project.after = { ...project.after, nextMilestoneNumber: rows.length + 1 };
  }
  return errors;
}

async function milestonesAfterOperations(ws: WorkingSet): Promise<{ errors: (RuleError & { slotId: string })[] }> {
  const errors: (RuleError & { slotId: string })[] = [];
  await stampDoneDates(ws);
  await followMilestoneDates(ws); // UC-23 (OWN-D63): a needed-by date that equalled the milestone's date follows it
  errors.push(...(await renumberMilestones(ws)));
  const slots = ws.slotsOf('milestones');

  // Part 3 section 7: a referenced milestone is refused unless `detach` nulls the references in this change set
  for (const slot of slots) {
    if (!slot.before || slot.after !== null || slot.createdHere) continue;
    const referrers = await referrersOf(ws, slot.id);
    const taskCount = referrers.tasks.size;
    const dependencyCount = referrers.dependencies.size;
    if (taskCount + dependencyCount === 0) continue;
    if (slot.state.detach !== true) {
      const issue = deleteReferencedIssue(slot.id, taskCount, dependencyCount);
      errors.push({ kind: 'validation', code: issue.code, message: issue.message, params: issue.params as Record<string, unknown>, slotId: slot.id });
      continue;
    }
    for (const [id, held] of referrers.tasks) {
      const target = held ?? (await ws.load('tasks', id));
      if (target?.after) target.after = { ...target.after, milestoneId: null };
    }
    for (const [id, held] of referrers.dependencies) {
      const target = held ?? (await ws.load('dependencies', id));
      if (!target?.after) continue;
      const after = { ...target.after } as Loose;
      if (after.milestoneId === slot.id) after.milestoneId = null;
      if ((after.target as Loose | null | undefined)?.milestoneId === slot.id) after.target = { ...(after.target as Loose), milestoneId: null };
      target.after = after as StoredDoc;
    }
  }
  return { errors };
}

const milestoneCheck: Check = async (args) => {
  const { db, session, action, before, after, pending, today } = args;
  if (action === 'delete' || after === null) return { errors: [] };
  const doc = after as Loose;
  const project = await projectOf(args, String(doc.projectId));
  if (!project || project.deletedAt != null) return { errors: projectGone() }; // DM-207: the children of a deleted project are read-only

  // the numbers the project's other milestones hold after the change (the set's own documents win over the stored ones)
  const siblingNumbers = new Set<number>();
  for (const [id, other] of pending) if (id !== doc._id && other && (other as Loose).projectId === doc.projectId && typeof other.number === 'number') siblingNumbers.add(other.number as number);
  const stored = await storedOf(args, 'milestones', 'projectId', String(doc.projectId), projectsOf(args), { number: 1 }, { number: { $gt: 0 } });
  for (const row of stored) siblingNumbers.add(Number(row.number));

  const errors: RuleError[] = [];
  const issues = validateMilestone(
    { id: doc._id, kind: doc.kind, number: doc.number ?? null, name: doc.name, date: doc.date ?? null, deadlineType: doc.deadlineType ?? null, status: doc.status },
    {
      today,
      projectKind: String(project.type),
      siblingNumbers,
      ...(action === 'update' && before ? { before: { nextMilestoneNumber: Number(project.nextMilestoneNumber) } } : {}),
    },
  );
  errors.push(...issues.filter((issue) => issue.severity === 'error').map(asError));
  const warnings = issues.filter((issue) => issue.severity === 'warning').map(asWarning);
  // OWN-D80: a done milestone keeps its date; reopening it in the same change (or before) lets it go. One done with no date before the rule may stay so.
  if (action === 'update' && doc.kind === 'milestone' && doc.status === 'done' && before?.status === 'done' && ((before.date as string | null | undefined) ?? null) !== null && (doc.date ?? null) === null) {
    errors.push(bad('milestone.date_required', 'A done milestone keeps its date. Set it back to upcoming to clear the date.', '/date'));
  }
  // UC-20 (OWN-D63): a milestone marked done while tasks that lead to it are open
  if (doc.kind === 'milestone' && doc.status === 'done' && (action === 'create' || before?.status !== 'done')) {
    const pendingTasks = args.pendingOf('tasks');
    const open = (await db.collection('tasks').countDocuments({ milestoneId: doc._id, status: { $ne: 'done' }, _id: { $nin: [...pendingTasks.keys()] as never[] } }, read(session)))
      + [...pendingTasks.values()].filter((task) => task !== null && (task as Loose).milestoneId === doc._id && (task as Loose).status !== 'done').length;
    if (open > 0) warnings.push({ code: 'milestone.done_with_open_tasks', severity: 'warning', message: `This milestone is marked done, and ${open} ${open === 1 ? 'task that leads to it is' : 'tasks that lead to it are'} not done.`, path: '/status', params: { openTasks: open } });
  }
  // UC-09 (OWN-D63): a deadline dated before the project starts
  if (doc.kind === 'deadline' && typeof doc.date === 'string' && typeof project.startDate === 'string' && doc.date < project.startDate) {
    warnings.push({ code: 'deadline.before_start', severity: 'warning', message: `This deadline (${doc.date}) is before the project's start date (${project.startDate}).`, path: '/date', params: { date: doc.date, projectStart: project.startDate } });
  }
  return { errors, warnings };
};

export const milestonesDef: EntityDef = {
  entity: 'milestones',
  collection: 'milestones',
  idPrefix: 'mil',
  createSchema: milestoneCreateShape as unknown as z.ZodObject<z.ZodRawShape>,
  patchSchema: milestonePatchShape as unknown as z.ZodObject<z.ZodRawShape>,
  stored: MilestoneSchema as unknown as z.ZodType,
  projectIdOf: (doc) => String(doc.projectId),
  // OWN-D7: the audit label is the name alone; a number in it would freeze a value that may change
  label: (doc) => String(doc.name),
  parkBeforeWrite: 'number',
  prepareCreate: (args) => prepareMilestoneCreate(args),
  prepareUpdate: (args) => prepareMilestoneUpdate(args),
  afterOperations: milestonesAfterOperations,
  check: milestoneCheck,
  derivedPaths: ['/externalRefKeys'],
  internalPaths: INTERNAL_FIELDS.milestones as readonly string[],
};

// ---- tasks ------------------------------------------------------------------------------------------------------

function prepareTaskCreate({ data, state }: { data: Record<string, unknown>; state: Record<string, unknown> }): Promise<Record<string, unknown>> {
  const d = data as Loose;
  const doc: Loose = { ...structuredClone(TASK_DEFAULTS), ...d };
  // Part 3 section 8: `sortOrder` defaults to the end of the project's list; the step after the operations numbers a batch in order
  state.sort = d.sortOrder === undefined;
  doc.sortOrder = d.sortOrder ?? 0;
  doc.externalRefKeys = externalRefKeysOf(refsOf(doc));
  return Promise.resolve(doc);
}

function prepareTaskUpdate({ current, data }: { before: StoredDoc; current: StoredDoc; data: Record<string, unknown>; restore: boolean; today: string; channel: string; state: Record<string, unknown> }): { next: StoredDoc; errors: RuleError[] } {
  const errors: RuleError[] = [];
  const cur = current as Loose;
  const next: Loose = { ...cur };
  for (const [key, value] of Object.entries(data)) {
    if (key === 'projectId') {
      if (value !== cur.projectId) errors.push(bad('immutable_field', 'A task cannot move to another project.', '/projectId'));
    } else {
      next[key] = value;
    }
  }
  // OWN-D86: the actual finish is written only when it is sent (but for the last open task, `finishOfLastTask`); leaving done clears it
  if (next.status !== 'done' && cur.status === 'done' && !('actualFinish' in data)) next.actualFinish = null;
  next.externalRefKeys = externalRefKeysOf(refsOf(next));
  return { next: next as StoredDoc, errors };
}

/**
 * Owner 2026-12-30: the last open task of a project is marked done and no finish day is sent: it finished today. With no finish day on any task the End date is the
 * planned finish (OWN-D87), which may be later than the day the work was over. Where one change set marks several done, the last of them gets the day. Not for a task that
 * is added as done (a copy keeps what it was), and not in a closed project, whose End date is its closure date. A reversal puts back what was there.
 */
async function finishOfLastTask(ws: WorkingSet): Promise<void> {
  if (ws.reversal) return;
  const held = ws.slotsOf('tasks');
  const statusOf = (doc: StoredDoc | null): unknown => (doc as Loose | null)?.status;
  const ended = held.filter((slot) => slot.before !== null && statusOf(slot.before) !== 'done' && statusOf(slot.after) === 'done');
  for (const projectId of new Set(ended.map((slot) => String((slot.after as Loose).projectId)))) {
    const last = ended.filter((slot) => String((slot.after as Loose).projectId) === projectId).sort((a, b) => a.opIndex - b.opIndex).at(-1);
    if (!last || ((last.after as Loose).actualFinish ?? null) !== null) continue;
    if (held.some((slot) => slot.after !== null && String((slot.after as Loose).projectId) === projectId && statusOf(slot.after) !== 'done')) continue;
    if ((await ws.db.collection('tasks').countDocuments({ projectId, status: { $ne: 'done' }, _id: { $nin: held.map((slot) => slot.id) as never[] } }, { ...read(ws.session), limit: 1 })) > 0) continue;
    const project = ws.slotsOf('projects').find((slot) => slot.id === projectId)?.after ?? (await ws.db.collection('projects').findOne({ _id: projectId as never }, { ...read(ws.session), projection: { lifecycle: 1 } }));
    if (!(PLAN_LIFECYCLES as readonly string[]).includes(String((project as Loose | null)?.lifecycle))) continue;
    last.after = { ...(last.after as StoredDoc), actualFinish: ws.today } as StoredDoc;
  }
}

async function tasksAfterOperations(ws: WorkingSet): Promise<{ errors: (RuleError & { slotId: string })[] }> {
  // `sortOrder` of a created task is the project's highest plus one, in operation order (Part 3 section 8)
  const waiting = ws.slotsOf('tasks').filter((slot) => slot.createdHere && slot.after && slot.state.sort === true).sort((a, b) => a.opIndex - b.opIndex);
  const next = new Map<string, number>();
  const tops = waiting.length === 0 ? new Map<string, number>() : new Map((await ws.db.collection('tasks').aggregate([{ $match: { projectId: { $in: [...new Set(waiting.map((slot) => String((slot.after as Loose).projectId)))] } } }, { $group: { _id: '$projectId', top: { $max: '$sortOrder' } } }], read(ws.session)).toArray()).map((row) => [String(row._id), Number(row.top ?? 0)]));
  for (const slot of waiting) {
    const projectId = String((slot.after as Loose).projectId);
    if (!next.has(projectId)) {
      const held = ws.slotsOf('tasks').flatMap((other) => (other.after && (other.after as Loose).projectId === projectId && other.state.sort !== true ? [Number((other.after as Loose).sortOrder)] : []));
      next.set(projectId, Math.max(tops.get(projectId) ?? 0, ...held, 0) + 1);
    }
    const order = next.get(projectId) as number;
    slot.after = { ...(slot.after as StoredDoc), sortOrder: order };
    next.set(projectId, order + 1);
  }

  await finishOfLastTask(ws);

  // OWN-D50: when the set leaves a project with a task that carries days, the project's own size, remaining days and their date are cleared in the same
  // change set (a cascade write on the project: audited, its version rises, reported as side effects). A size the same set writes on purpose is left
  // for the project rule to refuse (`project.size_from_tasks`), never cleared behind the caller's back.
  const touched = new Set(ws.slotsOf('tasks').flatMap((slot) => [slot.after, slot.before]).filter((doc): doc is StoredDoc => doc !== null).map((doc) => String((doc as Loose).projectId)));
  const held = ws.slotsOf('tasks');
  const sized = new Set(held.flatMap((slot) => (slot.after !== null && typeof (slot.after as Loose).effortDays === 'number' ? [String((slot.after as Loose).projectId)] : [])));
  const others = [...touched].filter((projectId) => !sized.has(projectId));
  if (others.length > 0) for (const projectId of await ws.db.collection('tasks').distinct('projectId', { projectId: { $in: others }, effortDays: { $type: 'number' }, _id: { $nin: held.map((slot) => slot.id) as never[] } }, read(ws.session))) sized.add(String(projectId));
  await ws.prefetch('projects', sized);
  for (const projectId of touched) {
    if (!sized.has(projectId)) continue;
    const project = ws.slotsOf('projects').find((slot) => slot.id === projectId) ?? (await ws.load('projects', projectId));
    if (!project?.after) continue;
    const doc = project.after as Loose;
    const before = project.before as Loose | null;
    const setHere = (key: string): boolean => before === null || before[key] !== doc[key];
    if (doc.sizeDays === null && doc.remainingDays === null && (doc.remainingAsOf ?? null) === null) continue;
    if ((doc.sizeDays !== null && setHere('sizeDays')) || (doc.remainingDays !== null && setHere('remainingDays'))) continue;
    project.after = { ...project.after, sizeDays: null, remainingDays: null, remainingAsOf: null } as StoredDoc;
  }
  return { errors: [] };
}

const taskCheck: Check = async (args) => {
  const { db, session, action, after, pending, pendingOf, today } = args;
  if (action === 'delete' || after === null) return { errors: [] };
  const doc = after as Loose;
  const project = await projectOf(args, String(doc.projectId));
  if (!project || project.deletedAt != null) return { errors: projectGone() };

  let milestone: { projectId: string; kind: string } | null = null;
  if (doc.milestoneId) {
    const milestones = pendingOf('milestones');
    const found = milestones.has(doc.milestoneId) ? (milestones.get(doc.milestoneId) as Loose | null) : ((await db.collection('milestones').findOne({ _id: doc.milestoneId as never }, { ...read(session), projection: { projectId: 1, kind: 1 } })) as Loose | null);
    milestone = found ? { projectId: String(found.projectId), kind: String(found.kind) } : null;
  }
  // the other tasks of the project after the change (the set's own documents win over the stored ones)
  const siblingNames = new Set<string>();
  for (const [id, other] of pending) if (id !== doc._id && other && (other as Loose).projectId === doc.projectId) siblingNames.add(taskNameKey(String((other as Loose).name)));
  const stored = await storedOf(args, 'tasks', 'projectId', String(doc.projectId), projectsOf(args), { name: 1 });
  for (const row of stored) siblingNames.add(taskNameKey(String(row.name)));

  const issues = validateTask(
    { id: doc._id, projectId: String(doc.projectId), name: doc.name, effortDays: doc.effortDays ?? null, milestoneId: doc.milestoneId ?? null, status: doc.status, actualFinish: doc.actualFinish ?? null },
    { today, projectKind: String(project.type), milestone, siblingNames },
  );
  const warnings = issues.filter((issue) => issue.severity === 'warning').map(asWarning);
  // UC-20 (OWN-D63): the last open task of a milestone is done, and the milestone is not
  if (doc.status === 'done' && doc.milestoneId && (action === 'create' || args.before?.status !== 'done')) {
    const milestones = pendingOf('milestones');
    const target = milestones.has(doc.milestoneId) ? (milestones.get(doc.milestoneId) as Loose | null) : ((await db.collection('milestones').findOne({ _id: doc.milestoneId as never }, { ...read(session), projection: { status: 1, name: 1, kind: 1 } })) as Loose | null);
    if (target && target.kind === 'milestone' && target.status !== 'done') {
      const open = (await db.collection('tasks').countDocuments({ milestoneId: doc.milestoneId, status: { $ne: 'done' }, _id: { $nin: [...pending.keys(), doc._id] as never[] } }, read(session)))
        + [...pending.entries()].filter(([id, other]) => id !== doc._id && other !== null && (other as Loose).milestoneId === doc.milestoneId && (other as Loose).status !== 'done').length;
      if (open === 0) warnings.push({ code: 'milestone.all_tasks_done', severity: 'warning', message: `Every task that leads to milestone "${String(target.name)}" is now done; the milestone is not marked done.`, path: '/status', params: { milestoneId: String(doc.milestoneId), milestoneName: String(target.name) } });
    }
  }
  return { errors: issues.filter((issue) => issue.severity === 'error').map(asError), warnings };
};

export const tasksDef: EntityDef = {
  entity: 'tasks',
  collection: 'tasks',
  idPrefix: 'tsk',
  createSchema: taskCreateShape as unknown as z.ZodObject<z.ZodRawShape>,
  patchSchema: taskPatchShape as unknown as z.ZodObject<z.ZodRawShape>,
  stored: TaskSchema as unknown as z.ZodType,
  projectIdOf: (doc) => String(doc.projectId),
  label: (doc) => String(doc.name),
  prepareCreate: (args) => prepareTaskCreate(args),
  prepareUpdate: (args) => prepareTaskUpdate(args),
  afterOperations: tasksAfterOperations,
  check: taskCheck,
  derivedPaths: ['/externalRefKeys'],
  internalPaths: INTERNAL_FIELDS.tasks as readonly string[],
};

export const CHILD_ENTITIES: readonly EntityDef[] = [milestonesDef, tasksDef];
