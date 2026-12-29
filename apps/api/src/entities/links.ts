// Operation entities of slice P4b (DM-360, DM-361, DM-380..383): how the change-set core creates, updates and deletes
// `assignments` and `dependencies`. The pure rules come from the engine (`validateAssignment`, `validateDependency`,
// `dependencyCycleIds`); what reads other documents (the person, the target project, the event, the person's other
// assignments on the project) lives here, always judged on the state this change set leaves.
import type { ClientSession, Db } from 'mongodb';
import { z } from 'zod';
import { calcSpan, dependencyCycleIds, inPlan, personWarnings, validateAssignment, validateDependency } from '@pp/engine/internal';
import type { Issue } from '@pp/engine/internal';
import { ASSIGNMENT_DEFAULTS, AssignmentSchema, DEPENDENCY_DEFAULTS, DependencySchema, INTERNAL_FIELDS, assignmentCreateShape, assignmentPatchShape, dependencyCreateShape, dependencyPatchShape } from '@pp/schema';
import type { CheckArgs, EntityDef, RuleError, StoredDoc, WorkingSet } from '../services/changes/entity-def.ts';
import type { OpWarning } from '../registry/types.ts';
import { asError, asWarning, bad } from './projects.ts';
import type { Check, Loose } from './projects.ts';

const read = (session: ClientSession) => ({ session });
const PROJECT_FIELDS = { type: 1, deletedAt: 1, archived: 1, rank: 1, lifecycle: 1, visibility: 1, startDate: 1, finishDate: 1 } as const;

type Pick3 = Pick<CheckArgs, 'access' | 'db' | 'session' | 'pendingOf'>;

/** A document of `collection` as this change set leaves it: the pending one when the set touches it, else the stored one. */
async function docOf(args: Pick3, entity: string, id: string, projection?: Record<string, 1>): Promise<Loose | null> {
  const pending = args.pendingOf(entity);
  if (pending.has(id)) return (pending.get(id) as Loose | null) ?? null;
  return (await args.db.collection(entity).findOne({ _id: id as never }, { ...read(args.session), ...(projection ? { projection } : {}) })) as Loose | null;
}

const projectGone = (): RuleError[] => [bad('reference_unresolved', 'The project does not exist or is deleted.', '/projectId')];

/** `sortOrder` of a created child is the project's highest plus one, in operation order (Part 3 sections 9 and 10). */
async function assignSortOrders(ws: WorkingSet, entity: string): Promise<void> {
  const waiting = ws.slotsOf(entity).filter((slot) => slot.createdHere && slot.after && slot.state.sort === true).sort((a, b) => a.opIndex - b.opIndex);
  const next = new Map<string, number>();
  for (const slot of waiting) {
    const projectId = String((slot.after as Loose).projectId);
    if (!next.has(projectId)) {
      const top = await ws.db.collection(entity).find({ projectId }, { ...read(ws.session), sort: { sortOrder: -1 }, limit: 1, projection: { sortOrder: 1 } }).toArray();
      const held = ws.slotsOf(entity).flatMap((other) => (other.after && (other.after as Loose).projectId === projectId && other.state.sort !== true ? [Number((other.after as Loose).sortOrder)] : []));
      next.set(projectId, Math.max(Number(top[0]?.sortOrder ?? 0), ...held, 0) + 1);
    }
    const order = next.get(projectId) as number;
    slot.after = { ...(slot.after as StoredDoc), sortOrder: order };
    next.set(projectId, order + 1);
  }
}

// ---- assignments ------------------------------------------------------------------------------------------------

function prepareAssignmentCreate({ data, state }: { data: Record<string, unknown>; state: Record<string, unknown> }): Promise<Record<string, unknown>> {
  const d = data as Loose;
  state.sort = d.sortOrder === undefined;
  return Promise.resolve({ ...structuredClone(ASSIGNMENT_DEFAULTS), ...d, sortOrder: d.sortOrder ?? 0 });
}

function prepareAssignmentUpdate({ current, data }: { before: StoredDoc; current: StoredDoc; data: Record<string, unknown> }): { next: StoredDoc; errors: RuleError[] } {
  const errors: RuleError[] = [];
  const next: Loose = { ...current };
  for (const [key, value] of Object.entries(data)) {
    if (key === 'projectId') {
      if (value !== current.projectId) errors.push(bad('immutable_field', 'An assignment cannot move to another project.', '/projectId'));
    } else next[key] = value;
  }
  return { next: next as StoredDoc, errors };
}

/** The allocation-bearing assignments of a person on in-plan projects, as the change set leaves them (for `person.capacity_*`, BR-VALIDATE section 15.2). */
export async function allocationSpans(args: Pick3, personId: string): Promise<{ from: string | null }[]> {
  const pending = args.pendingOf('assignments');
  const stored = (await args.db.collection('assignments').find({ personId, allocationPercent: { $ne: null }, _id: { $nin: [...pending.keys()] as never[] } }, read(args.session)).toArray()) as Loose[];
  const mine = [...stored, ...[...pending.values()].filter((doc): doc is StoredDoc => doc !== null && (doc as Loose).personId === personId && (doc as Loose).allocationPercent !== null)] as Loose[];
  const spans: { from: string | null }[] = [];
  for (const assignment of mine) {
    const project = await docOf(args, 'projects', String(assignment.projectId), PROJECT_FIELDS);
    if (project && project.deletedAt == null && project.archived !== true && inPlan({ lifecycle: String(project.lifecycle), deletedAt: project.deletedAt })) { // OWN-D148: an archived project is not in the plan
      spans.push({ from: calcSpan({ type: String(project.type), startDate: project.startDate ?? null, finishDate: project.finishDate ?? null }).from });
    }
  }
  return spans;
}

async function personIssues(args: Pick3, personId: string): Promise<Issue[]> {
  const person = await docOf(args, 'people', personId, { capacity: 1, deletedAt: 1 });
  if (!person || person.deletedAt != null) return [];
  return personWarnings({ id: personId, capacity: (person.capacity as { from: string | null; percent: number | null }[]) ?? [] }, await allocationSpans(args, personId));
}

const assignmentCheck: Check = async (args) => {
  const { db, session, action, after, pending } = args;
  if (action === 'delete' || after === null) return { errors: [] };
  const doc = after as Loose;
  const project = await docOf(args, 'projects', String(doc.projectId), PROJECT_FIELDS);
  if (!project || project.deletedAt != null) return { errors: projectGone() };
  const person = await docOf(args, 'people', String(doc.personId), { kind: 1, deletedAt: 1, active: 1, name: 1 });
  const personKind = person && person.deletedAt == null ? String(person.kind) : null;
  // the person's other assignments on this project after the change (the set's own documents win over the stored ones)
  const siblings: { id: string | null }[] = [];
  for (const [id, other] of pending) if (id !== doc._id && other && (other as Loose).projectId === doc.projectId && (other as Loose).personId === doc.personId) siblings.push({ id });
  const stored = (await db.collection('assignments').find({ projectId: doc.projectId, personId: doc.personId, _id: { $nin: [...pending.keys(), doc._id] as never[] } }, { ...read(session), projection: { _id: 1 } }).toArray()) as Loose[];
  for (const row of stored) siblings.push({ id: String(row._id) });

  // OWN-D128: an older plan may hold one person twice on a project (two periods, before the dates were removed). Such a pair can still be edited and deleted; a second one is never made.
  const placed = action === 'create' || args.before?.personId !== doc.personId;
  const issues = validateAssignment(
    { id: doc._id, projectId: String(doc.projectId), personId: doc.personId ?? null, allocationPercent: doc.allocationPercent ?? null },
    { personKind, siblings: placed ? siblings : [] },
  );
  const person$ = personKind === null ? [] : await personIssues(args, String(doc.personId));
  const warnings = [...issues.filter((issue) => issue.severity === 'warning'), ...person$].map(asWarning);
  // UC-25 (OWN-D63): an inactive person is off every project (OWN-D48), so this assignment adds nothing to the rate or the load
  if (person && person.deletedAt == null && person.active === false && placed) {
    warnings.push({ code: 'assignment.person_inactive', severity: 'warning', message: `${String(person.name)} is inactive; the assignment counts for nothing until they are active again.`, path: '/personId', params: { personId: String(doc.personId) } });
  }
  // OWN-D151: a stakeholder may be listed on a project, with or without an allocation, and that says nothing (before, OWN-D122: `assignment.person_stakeholder`)
  return { errors: issues.filter((issue) => issue.severity === 'error').map(asError), warnings };
};

export const assignmentsDef: EntityDef = {
  entity: 'assignments',
  collection: 'assignments',
  idPrefix: 'asg',
  createSchema: assignmentCreateShape as unknown as z.ZodObject<z.ZodRawShape>,
  patchSchema: assignmentPatchShape as unknown as z.ZodObject<z.ZodRawShape>,
  stored: AssignmentSchema as unknown as z.ZodType,
  projectIdOf: (doc) => String(doc.projectId),
  label: (doc) => String(doc.role ?? doc.personId),
  prepareCreate: (args) => prepareAssignmentCreate(args),
  prepareUpdate: (args) => prepareAssignmentUpdate(args),
  afterOperations: async (ws) => {
    await assignSortOrders(ws, 'assignments');
    return { errors: [] };
  },
  check: assignmentCheck,
  internalPaths: INTERNAL_FIELDS.assignments as readonly string[],
};

// ---- dependencies -----------------------------------------------------------------------------------------------

const normaliseTarget = (target: unknown): unknown => (target && typeof target === 'object' ? { projectId: (target as Loose).projectId, milestoneId: (target as Loose).milestoneId ?? null } : (target ?? null));

function prepareDependencyCreate({ data, state }: { data: Record<string, unknown>; state: Record<string, unknown> }): Promise<Record<string, unknown>> {
  const d = data as Loose;
  state.sort = d.sortOrder === undefined;
  const doc: Loose = { ...structuredClone(DEPENDENCY_DEFAULTS), ...d, sortOrder: d.sortOrder ?? 0 };
  doc.target = normaliseTarget(doc.target);
  return Promise.resolve(doc);
}

function prepareDependencyUpdate({ current, data, today }: { before: StoredDoc; current: StoredDoc; data: Record<string, unknown>; today: string }): { next: StoredDoc; errors: RuleError[] } {
  const errors: RuleError[] = [];
  const next: Loose = { ...current };
  for (const [key, value] of Object.entries(data)) {
    if (key === 'projectId') {
      if (value !== current.projectId) errors.push(bad('immutable_field', 'A dependency cannot move to another project.', '/projectId'));
    } else next[key] = key === 'target' ? normaliseTarget(value) : value;
  }
  // section 21.4: a move to resolved takes the given date or today; leaving resolved clears the date
  if (next.status === 'resolved') {
    if (current.status !== 'resolved' && !('resolvedOn' in data)) next.resolvedOn = today;
  } else if (current.status === 'resolved' && !('resolvedOn' in data)) next.resolvedOn = null;
  return { next: next as StoredDoc, errors };
}

const dependencyCheck: Check = async (args) => {
  const { db, session, action, before, after, pending, today } = args;
  if (action === 'delete' || after === null) return { errors: [] };
  const doc = after as Loose;
  const project = await docOf(args, 'projects', String(doc.projectId), PROJECT_FIELDS);
  if (!project || project.deletedAt != null) return { errors: projectGone() };

  const milestoneOf = async (id: string | null | undefined): Promise<{ projectId: string; kind: string } | null> => {
    if (!id) return null;
    const found = await docOf(args, 'milestones', id, { projectId: 1, kind: 1 });
    return found ? { projectId: String(found.projectId), kind: String(found.kind) } : null;
  };
  const target = doc.target as { projectId: string; milestoneId: string | null } | null;
  const targetDoc = target ? await docOf(args, 'projects', String(target.projectId), PROJECT_FIELDS) : null;
  const event = doc.eventId ? await docOf(args, 'events', String(doc.eventId), { _id: 1 }) : null;

  const issues = validateDependency(
    {
      id: doc._id, projectId: String(doc.projectId), milestoneId: doc.milestoneId ?? null, type: String(doc.type), title: String(doc.title), target,
      eventId: doc.eventId ?? null, needBy: doc.needBy ?? null, window: doc.window ?? null, status: String(doc.status), resolvedOn: doc.resolvedOn ?? null,
    },
    {
      milestone: await milestoneOf(doc.milestoneId),
      targetProject: targetDoc ? { deleted: targetDoc.deletedAt != null || targetDoc.archived === true /* OWN-D148: an archived target is treated as a deleted one */, inPlan: inPlan({ lifecycle: String(targetDoc.lifecycle), deletedAt: targetDoc.deletedAt }), complete: targetDoc.lifecycle === 'complete', restricted: targetDoc.visibility === 'restricted' } : null,
      targetMilestone: await milestoneOf(target?.milestoneId),
      eventKnown: doc.eventId == null || event !== null,
      projectRestricted: project.visibility === 'restricted',
    },
  );
  const errors = issues.filter((issue) => issue.severity === 'error').map(asError);
  // rules without a Part 4 code (DM-381, DM-382, DM-383): `value.not_allowed`, as P2-SI-6 does
  if (doc.eventId != null && doc.type !== 'event') errors.push(bad('value.not_allowed', 'Only an event dependency names an event.', '/eventId'));
  if (doc.ownerId != null && doc.ownerText != null) errors.push(bad('value.not_allowed', 'A dependency has an owner or an owner text, not both.', '/ownerText'));
  if (doc.resolvedOn != null && doc.status !== 'resolved') errors.push(bad('value.not_allowed', 'A resolved-on date needs the status resolved.', '/resolvedOn'));
  // as a task's finish day (OWN-D162); a date stored before this rule does not block a change of something else
  if (typeof doc.resolvedOn === 'string' && doc.resolvedOn > today && doc.resolvedOn !== ((before as Loose | null)?.resolvedOn ?? null)) errors.push(bad('value.not_allowed', 'The resolved-on date is in the future.', '/resolvedOn'));
  if (doc.eventId != null && event === null) errors.push(bad('reference_unresolved', 'The event is not a known calendar window.', '/eventId'));
  if (doc.ownerId) {
    const owner = await docOf(args, 'people', String(doc.ownerId), { deletedAt: 1 });
    if (!owner || owner.deletedAt != null) errors.push(bad('reference_unresolved', 'The owner is not a known person.', '/ownerId'));
  }

  const warnings: OpWarning[] = issues.filter((issue) => issue.severity === 'warning').map(asWarning);
  // dependency.cycle: the project-type dependencies as the change set leaves them
  if (doc.type === 'project' && target !== null) {
    const dependencies = pending;
    const stored = (await db.collection('dependencies').find({ type: 'project', target: { $ne: null }, _id: { $nin: [...dependencies.keys()] as never[] } }, { ...read(session), projection: { projectId: 1, 'target.projectId': 1 } }).toArray()) as Loose[];
    const edges = [
      ...stored.map((row) => ({ id: String(row._id), from: String(row.projectId), to: String(row.target.projectId) })),
      ...[...dependencies.values()].flatMap((other) => (other && (other as Loose).type === 'project' && (other as Loose).target ? [{ id: other._id, from: String((other as Loose).projectId), to: String(((other as Loose).target as Loose).projectId) }] : [])),
    ];
    if (dependencyCycleIds(edges).has(doc._id)) warnings.push({ code: 'dependency.cycle', severity: 'warning', message: 'Project dependencies form a cycle.', path: '/target' });
  }
  return { errors, warnings };
};

export const dependenciesDef: EntityDef = {
  entity: 'dependencies',
  collection: 'dependencies',
  idPrefix: 'dep',
  createSchema: dependencyCreateShape as unknown as z.ZodObject<z.ZodRawShape>,
  patchSchema: dependencyPatchShape as unknown as z.ZodObject<z.ZodRawShape>,
  stored: DependencySchema as unknown as z.ZodType,
  projectIdOf: (doc) => String(doc.projectId),
  label: (doc) => String(doc.title),
  prepareCreate: (args) => prepareDependencyCreate(args),
  prepareUpdate: (args) => prepareDependencyUpdate(args),
  afterOperations: async (ws) => {
    await assignSortOrders(ws, 'dependencies');
    return { errors: [] };
  },
  check: dependencyCheck,
  internalPaths: INTERNAL_FIELDS.dependencies as readonly string[],
};

export const LINK_ENTITIES: readonly EntityDef[] = [assignmentsDef, dependenciesDef];

/** Part 3 section 11: deleting an event sets the window of each mirroring dependency to the event's dates (when it had none) and clears `eventId`, in the same change set. */
export async function eventDeleteCascade(ws: WorkingSet): Promise<{ errors: (RuleError & { slotId: string })[] }> {
  for (const slot of ws.slotsOf('events')) {
    if (!slot.before || slot.after !== null || slot.createdHere) continue;
    const rows = await (ws.db as Db).collection('dependencies').find({ eventId: slot.id }, { ...read(ws.session), projection: { _id: 1 } }).toArray();
    const held = ws.slotsOf('dependencies');
    const ids = new Set([...rows.map((row) => String(row._id)), ...held.filter((other) => other.after && (other.after as Loose).eventId === slot.id).map((other) => other.id)]);
    for (const id of ids) {
      const target = held.find((other) => other.id === id) ?? (await ws.load('dependencies', id));
      if (!target?.after) continue;
      const after = target.after as Loose;
      target.after = { ...after, eventId: null, window: after.window ?? { start: String(slot.before.start), finish: String(slot.before.finish) } } as unknown as StoredDoc;
    }
  }
  return { errors: [] };
}
