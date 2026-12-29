// Operation entities of slice P2 (DM-100..103, DM-140..142, DM-160, DM-161, DM-410): how the change-set core creates,
// validates, deletes and cascades `settings`, `people`, `goals`, `groups` and `events`. Rules that read the database
// (uniqueness, references, in-use refusals) live in each entity's `check`; pure rules come from the engine.
import type { AccessContext } from '../services/context.ts';
import type { ClientSession, Db, Filter, Document } from 'mongodb';
import { z } from 'zod';
import { sortCapacity, personWarnings, placeholderWarnings, validateCapacity, validateEvent, validateSettings, foldName } from '@pp/engine/internal';
import type { Issue } from '@pp/engine/internal';
import {
  EVENT_DEFAULTS, GOAL_DEFAULTS, GROUP_DEFAULTS, PERSON_DEFAULTS, EventSchema, GoalSchema, GroupSchema, PersonSchema, SettingsSchema,
  blocksByDefault, eventFields, goalFields, groupFields, personFields, settingsPatchFields,
} from '@pp/schema';
import type { CheckArgs, EntityDef, RuleError, StoredDoc } from '../services/changes/entity-def.ts';
import type { OpWarning } from '../registry/types.ts';
import { allocationSpans, eventDeleteCascade } from './links.ts';
import { followEventDates } from './follow.ts';
import { docsAfter, holdersAfter } from './pending.ts';
import { RESTRICTED_NAME, seesProject } from './visible.ts';
import { ARCHIVED_NAME } from '../services/changes/archived.ts';
import type { WorkingSet } from '../services/changes/entity-def.ts';

const CI = { locale: 'en', strength: 2 } as const;
type Check = (args: CheckArgs) => Promise<{ errors: RuleError[]; warnings?: OpWarning[] }>;

const asError = (issue: Issue): RuleError => ({ kind: 'validation', code: issue.code, message: issue.message, path: issue.path, ...(issue.params ? { params: issue.params } : {}) });
const asWarning = (issue: Issue): OpWarning => ({ code: issue.code, severity: 'warning', message: issue.message, path: issue.path, ...(issue.params ? { params: issue.params } : {}) });
const read = (session: ClientSession) => ({ session });

/** Another document of `collection` already uses `value` for `field` (case-insensitive), judged on the state after this change set. */
async function clash(_access: AccessContext, db: Db, session: ClientSession, collection: string, field: 'name' | 'aliases', values: readonly string[], self: string, pending: ReadonlyMap<string, StoredDoc | null>): Promise<boolean> {
  if (values.length === 0) return false;
  const folded = new Set(values.map(foldName));
  for (const [id, doc] of pending) {
    if (id === self || doc === null) continue;
    const mine = field === 'name' ? [String(doc.name)] : [String(doc.name), ...((doc.aliases as string[] | undefined) ?? [])];
    if (mine.some((name) => folded.has(foldName(name)))) return true;
  }
  const other: Filter<Document> = { _id: { $nin: [...pending.keys()] as never[] } };
  const filter: Filter<Document> = field === 'name' ? { ...other, name: { $in: [...values] } } : { ...other, $or: [{ name: { $in: [...values] } }, { aliases: { $in: [...values] } }] };
  return (await db.collection(collection).findOne(filter, { collation: CI, projection: { _id: 1 }, ...read(session) })) !== null;
}

const MAX_REFERRERS = 20;
/** Up to 20 referrers of `id` as the change set leaves them (OWN-D175), and their total (API-061 `in_use`). */
async function referrers(args: Pick<CheckArgs, 'access' | 'db' | 'session' | 'pendingOf'>, id: string, sources: { collection: string; member: string; title: (doc: Document) => string }[]): Promise<{ references: NonNullable<RuleError['references']>; count: number }> {
  const references: NonNullable<RuleError['references']> = [];
  let count = 0;
  for (const source of sources) {
    const found = await holdersAfter(args, source.collection, source.member, id, MAX_REFERRERS);
    count += found.count;
    references.push(...found.docs.slice(0, MAX_REFERRERS - references.length).map((doc) => ({ entityType: source.collection, id: String(doc._id), title: source.title(doc) })));
  }
  return { references, count };
}

const inUse = (found: { references: NonNullable<RuleError['references']>; count: number }, message: string): RuleError[] =>
  found.count === 0 ? [] : [{ kind: 'in_use', code: 'in_use', message, references: found.references, referenceCount: found.count }];

/** OWN-D148: an archived project still holds its goal and group (so the delete is refused), and is not named. */
const projectTitle = (doc: Document): string => (doc.archived === true ? ARCHIVED_NAME : String(doc.key ?? doc.title ?? doc._id));

// ---- settings ---------------------------------------------------------------------------------------------------

const settingsCheck: Check = async (args) => {
  const { action, after } = args;
  if (action === 'delete' || after === null) return { errors: [{ kind: 'validation', code: 'value.not_allowed', message: 'The settings document is never deleted.' }] };
  const errors = validateSettings(after as never).map(asError);
  // DM-101: every id of `peopleOrder` names a person who is not deleted
  const order = (after.peopleOrder as string[] | undefined) ?? [];
  if (order.length > 0) {
    // OWN-D175: or whom this change set makes or restores, as the undo of a delete does. One it deletes still counts: `touchParent` takes them out of this order.
    const pending = args.pendingOf('people');
    const live = new Set((await args.db.collection('people').find({ _id: { $in: order as never[] }, deletedAt: null }, { ...read(args.session), projection: { _id: 1 } }).toArray()).map((doc) => String(doc._id)));
    for (const [id, doc] of pending) if (doc !== null && doc.deletedAt == null) live.add(id);
    if (!order.every((id) => live.has(id))) errors.push({ kind: 'validation', code: 'reference_unresolved', message: 'peopleOrder names a person who does not exist or is deleted.', path: '/peopleOrder' });
  }
  return { errors };
};

export const settingsDef: EntityDef = {
  entity: 'settings',
  collection: 'settings',
  idPrefix: null,
  createSchema: z.strictObject({}),
  patchSchema: z.strictObject(settingsPatchFields).partial(),
  stored: SettingsSchema,
  projectIdOf: () => null,
  label: () => 'Settings',
  check: settingsCheck,
};

// ---- people -----------------------------------------------------------------------------------------------------

/** Case-insensitive duplicates inside one document are dropped (DM-140 family: `uniqCI`). */
const uniqueAliases = (aliases: string[]): string[] => {
  const seen = new Set<string>();
  return aliases.filter((alias) => !seen.has(foldName(alias)) && seen.add(foldName(alias)));
};
const sorted = (rows: z.infer<typeof personFields.capacity>) => sortCapacity(rows);

/** OWN-D59: an empty or blank company is stored as null (section 1.5). */
const companyShaped = z.preprocess((value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value), personFields.company);
const personShaped = { ...personFields, company: companyShaped, aliases: personFields.aliases.transform(uniqueAliases), capacity: personFields.capacity.transform(sorted) };

/** OWN-D122: a person who becomes a stakeholder loses the capacity rows in the same update, so one undo puts both back. Rows sent for a stakeholder are refused by the check below. */
const preparePersonUpdate: NonNullable<EntityDef['prepareUpdate']> = ({ current, data }) => {
  const becomes = data.kind === 'stakeholder' && current.kind !== 'stakeholder' && data.capacity === undefined;
  return { next: { ...current, ...data, ...(becomes ? { capacity: [] } : {}) }, errors: [] };
};

const personCheck: Check = async ({ db, session, action, before, after, pending, pendingOf, access }) => {
  const errors: RuleError[] = [];
  if (after === null) return { errors };
  const id = after._id;
  if (action === 'delete') {
    const args = { access, db, session, pendingOf };
    const found = await referrers(args, id, [
      { collection: 'assignments', member: 'personId', title: (doc) => String(doc._id) },
      { collection: 'dependencies', member: 'ownerId', title: (doc) => String(doc.title ?? doc._id) },
      { collection: 'users', member: 'personId', title: (doc) => String(doc.name ?? doc._id) },
    ]);
    // UC-26 (OWN-D63): when only deleted projects hold the person, say which project to restore
    const assigned = (await holdersAfter(args, 'assignments', 'personId', id)).docs.map((row) => String(row.projectId));
    const holders = [...(await docsAfter(args, 'projects', assigned, { key: 1, deletedAt: 1, visibility: 1 })).values()];
    const onlyDeleted = found.count > 0 && found.count === assigned.length && holders.length > 0 && holders.every((holder) => holder.deletedAt != null);
    return { errors: inUse(found, onlyDeleted ? `The person is still assigned on the deleted project ${holders[0] && seesProject(access, holders[0]) ? String(holders[0].key) : 'that you may not see'}; restore that project first to remove the assignment, or set active to false instead.` : 'The person is still referenced; set active to false instead.') };
  }
  void before;
  if (await clash(access, db, session, 'people', 'name', [String(after.name)], id, pending)) errors.push({ kind: 'duplicate', code: 'person.name_duplicate', message: 'Another person already uses this name.', path: '/name' });
  const aliases = (after.aliases as string[]) ?? [];
  for (const [index, alias] of aliases.entries()) {
    if (await clash(access, db, session, 'people', 'aliases', [alias], id, pending)) errors.push({ kind: 'duplicate', code: 'unique_value', message: 'Another person already uses this alias.', path: `/aliases/${index}` });
  }
  // DM-141: a placeholder is never a user and has no e-mail
  if (after.kind === 'placeholder' && after.email !== null && after.email !== undefined) errors.push({ kind: 'validation', code: 'value.not_allowed', message: 'A placeholder has no e-mail address.', path: '/email' });
  const capacity = (after.capacity as { from: string | null; percent: number | null }[]) ?? [];
  errors.push(...validateCapacity(capacity, id).map(asError));
  if (after.kind === 'stakeholder' && capacity.length > 0) errors.push({ kind: 'validation', code: 'person.stakeholder_capacity', message: 'A stakeholder has no capacity.', path: '/capacity' }); // OWN-D122
  const warnings = [
    ...personWarnings({ id, capacity }, await allocationSpans({ access, db, session, pendingOf }, id)),
    ...placeholderWarnings('people', id, { '/name': String(after.name), '/title': after.title as string | null, '/team': after.team as string | null }),
  ].map(asWarning);
  // UC-25 (OWN-D63): a person made inactive is off every project (OWN-D48): name the plan projects that lose them
  const nowInactive = after.active === false && before !== null && before.active !== false;
  // OWN-D122: the same for a person made a stakeholder, who has no capacity
  const nowStakeholder = after.kind === 'stakeholder' && before !== null && before.kind !== 'stakeholder';
  if (nowStakeholder && ((before.capacity as unknown[] | undefined) ?? []).length > 0) {
    warnings.push({ code: 'person.capacity_removed', severity: 'warning', message: `${String(after.name)} is now a stakeholder and has no capacity: the capacity rows are removed.`, path: '/capacity', params: { rows: (before.capacity as unknown[]).length } });
  }
  if (nowInactive || nowStakeholder) {
    const args = { access, db, session, pendingOf };
    const assigned = (await holdersAfter(args, 'assignments', 'personId', id)).docs.filter((row) => Number(row.allocationPercent ?? 0) > 0).map((row) => String(row.projectId));
    const holders = [...(await docsAfter(args, 'projects', [...new Set(assigned)], { title: 1, planTitle: 1, visibility: 1, lifecycle: 1, deletedAt: 1, archived: 1 })).values()].filter((holder) => holder.deletedAt == null && holder.archived !== true && ['proposed', 'active', 'paused'].includes(String(holder.lifecycle)));
    if (holders.length > 0) {
      const list = holders.slice(0, 10).map((holder) => (seesProject(access, holder) ? String(holder.planTitle ?? holder.title) : RESTRICTED_NAME)).join(', ');
      warnings.push({ code: nowStakeholder ? 'person.stakeholder_assigned' : 'person.inactive_assigned', severity: 'warning', message: `${String(after.name)} is allocated on ${holders.length} plan ${holders.length === 1 ? 'project' : 'projects'} (${list}); those allocations now count for nothing, so the End dates may move.`, path: nowStakeholder ? '/kind' : '/active', params: { count: holders.length, projects: list } });
    }
  }
  return { errors, warnings };
};

export const peopleDef: EntityDef = {
  entity: 'people',
  collection: 'people',
  idPrefix: 'per',
  createSchema: z.strictObject({
    name: personShaped.name,
    kind: personShaped.kind,
    fullName: personShaped.fullName.default(PERSON_DEFAULTS.fullName),
    active: personShaped.active.default(PERSON_DEFAULTS.active),
    title: personShaped.title.default(PERSON_DEFAULTS.title),
    team: personShaped.team.default(PERSON_DEFAULTS.team),
    company: personShaped.company.default(PERSON_DEFAULTS.company),
    email: personShaped.email.default(PERSON_DEFAULTS.email),
    aliases: personShaped.aliases.default([]),
    color: personShaped.color.default(PERSON_DEFAULTS.color),
    wikiPage: personShaped.wikiPage.default(PERSON_DEFAULTS.wikiPage),
    capacity: personShaped.capacity.default([]),
  }),
  patchSchema: z.strictObject(personShaped).partial(),
  stored: PersonSchema,
  projectIdOf: () => null,
  label: (doc) => String(doc.name),
  softDelete: true,
  prepareCreate: async ({ data }) => ({ ...data, deletedAt: null }), // a live person has a null `deletedAt` (DM-020)
  prepareUpdate: preparePersonUpdate,
  tokenHiddenPaths: ['/email'],
  check: personCheck,
  // DM-101, DM-102: a soft-deleted person leaves `settings.peopleOrder` in the same transaction (a cascade record)
  touchParent: (doc, action) =>
    action === 'delete'
      ? { entity: 'settings', id: 'settings', field: 'peopleOrder', patch: (parent) => ({ peopleOrder: ((parent.peopleOrder as string[]) ?? []).filter((id) => id !== doc._id) }) }
      : null,
};

// ---- goals and groups -------------------------------------------------------------------------------------------

/**
 * UC-26 (OWN-D63): a goal or group that only deleted projects still use can be deleted. The deleted projects drop the reference in the same change
 * set (cascade records, so one undo puts it back), and a later restore of the project finds no dangling reference.
 */
const releaseFromDeletedProjects = (entity: 'goals' | 'groups') => async (ws: WorkingSet): Promise<{ errors: (RuleError & { slotId: string })[] }> => {
  if (ws.reversal || ws.channel === 'migration') return { errors: [] };
  for (const slot of ws.slotsOf(entity)) {
    if (!slot.before || slot.after !== null || slot.createdHere) continue;
    const filter = entity === 'goals' ? { goalIds: slot.id } : { groupId: slot.id };
    const rows = await ws.db.collection('projects').find({ ...filter, deletedAt: { $ne: null } }, { session: ws.session, projection: { _id: 1 } }).toArray();
    for (const row of rows) {
      const target = await ws.load('projects', String(row._id));
      const doc = target?.after as Record<string, unknown> | null | undefined;
      if (!target || !doc) continue;
      target.after = (entity === 'goals' ? { ...doc, goalIds: ((doc.goalIds as string[]) ?? []).filter((goalId) => goalId !== slot.id) } : { ...doc, groupId: null }) as unknown as StoredDoc;
    }
  }
  return { errors: [] };
};

const nameCheck = (collection: 'goals' | 'groups', code: 'goal.name_duplicate' | 'group.name_duplicate', member: 'goalIds' | 'groupId'): Check =>
  async ({ access, db, session, action, before, after, pending, pendingOf }) => {
    // a hard delete leaves no `after`: the referrers are looked up by the document that is going away
    if (action === 'delete' && before !== null) {
      // UC-26: a deleted project does not hold it (`releaseFromDeletedProjects` took it off). OWN-D175: an undo takes nothing off, so there one in the trash does.
      const noun = collection === 'goals' ? 'goal' : 'group';
      const found = await referrers({ access, db, session, pendingOf }, before._id, [{ collection: 'projects', member, title: projectTitle }]);
      const trashed = found.count === 1 && (await docsAfter({ access, db, session, pendingOf }, 'projects', found.references.map((one) => one.id), { deletedAt: 1 })).values().next().value?.deletedAt != null;
      return { errors: inUse(found, trashed ? `The ${noun} is still used by a project in the trash; restore that project first, or archive the ${noun} instead.` : `The ${noun} is still used by a project; archive it instead.`) };
    }
    if (after === null) return { errors: [] };
    const errors: RuleError[] = [];
    if (await clash(access, db, session, collection, 'name', [String(after.name)], after._id, pending)) errors.push({ kind: 'duplicate', code, message: 'This name is already used.', path: '/name' });
    const warnings = placeholderWarnings(collection, after._id, { '/name': String(after.name), '/outcome': after.outcome as string | undefined, '/description': after.description as string | null | undefined }).map(asWarning);
    return { errors, warnings };
  };

/** OWN-D175: goals made without a place go after every other one, those of the same change set that have one included, in the order of its operations. */
async function placeNewGoals(ws: WorkingSet): Promise<void> {
  const slots = ws.slotsOf('goals');
  const waiting = slots.filter((slot) => slot.createdHere && slot.after !== null && slot.state.sort === true).sort((a, b) => a.opIndex - b.opIndex);
  if (waiting.length === 0) return;
  const last = await ws.db.collection('goals').find({}, { ...read(ws.session), sort: { sortOrder: -1 }, limit: 1, projection: { sortOrder: 1 } }).toArray();
  const held = slots.flatMap((slot) => (slot.after !== null && slot.state.sort !== true ? [Number(slot.after.sortOrder)] : []));
  let next = Math.max(-1, ...last.map((goal) => Number(goal.sortOrder)), ...held) + 1;
  for (const slot of waiting) {
    slot.after = { ...(slot.after as StoredDoc), sortOrder: next };
    next += 1;
  }
}

export const goalsDef: EntityDef = {
  entity: 'goals',
  collection: 'goals',
  idPrefix: 'gol',
  createSchema: z.strictObject({ name: goalFields.name, color: goalFields.color, outcome: goalFields.outcome.default(GOAL_DEFAULTS.outcome), sortOrder: goalFields.sortOrder.optional(), archived: goalFields.archived.default(GOAL_DEFAULTS.archived) }),
  patchSchema: z.strictObject(goalFields).partial(),
  stored: GoalSchema,
  projectIdOf: () => null,
  label: (doc) => String(doc.name),
  // DM-160 / API-090: `sortOrder` defaults to last
  prepareCreate: async ({ data, state }) => {
    state.sort = data.sortOrder === undefined;
    return { ...data, sortOrder: data.sortOrder ?? 0 };
  },
  afterOperations: async (ws) => { await placeNewGoals(ws); return releaseFromDeletedProjects('goals')(ws); },
  check: nameCheck('goals', 'goal.name_duplicate', 'goalIds'),
};

export const groupsDef: EntityDef = {
  entity: 'groups',
  collection: 'groups',
  idPrefix: 'grp',
  createSchema: z.strictObject({ name: groupFields.name, description: groupFields.description.default(GROUP_DEFAULTS.description), archived: groupFields.archived.default(GROUP_DEFAULTS.archived) }),
  patchSchema: z.strictObject(groupFields).partial(),
  stored: GroupSchema,
  projectIdOf: () => null,
  label: (doc) => String(doc.name),
  afterOperations: releaseFromDeletedProjects('groups'),
  check: nameCheck('groups', 'group.name_duplicate', 'groupId'),
};

// ---- events -----------------------------------------------------------------------------------------------------

export const eventsDef: EntityDef = {
  entity: 'events',
  collection: 'events',
  idPrefix: 'evt',
  createSchema: z.strictObject({
    name: eventFields.name,
    kind: eventFields.kind,
    start: eventFields.start,
    finish: eventFields.finish,
    scope: eventFields.scope,
    projectIds: eventFields.projectIds.default([]),
    description: eventFields.description.default(EVENT_DEFAULTS.description),
    blocksMilestones: eventFields.blocksMilestones.optional(),
  }),
  patchSchema: z.strictObject(eventFields).partial(),
  stored: EventSchema as unknown as z.ZodType,
  projectIdOf: () => null,
  label: (doc) => String(doc.name),
  // Part 3 section 11: `blocksMilestones` defaults by kind
  afterOperations: async (ws) => { await followEventDates(ws); return eventDeleteCascade(ws); }, // UC-23: a dependency window that equalled the event's dates follows them
  prepareCreate: async ({ data }) => ({ ...data, blocksMilestones: typeof data.blocksMilestones === 'boolean' ? data.blocksMilestones : blocksByDefault(String(data.kind)) }),
  check: async (args) => {
    const { action, after } = args;
    if (after === null || action === 'delete') return { errors: [] };
    const ids = (after.projectIds as string[]) ?? [];
    const known = new Set((await docsAfter(args, 'projects', ids, { _id: 1 })).keys()); // OWN-D175: one that the same change set makes is known
    const errors = validateEvent({ start: String(after.start), finish: String(after.finish), scope: after.scope as 'all' | 'projects', projectIds: ids }, after._id, known).map(asError);
    const warnings = placeholderWarnings('events', after._id, { '/name': String(after.name), '/description': after.description as string | null }).map(asWarning);
    return { errors, warnings };
  },
};

export const REFERENCE_ENTITIES: readonly EntityDef[] = [settingsDef, peopleDef, goalsDef, groupsDef, eventsDef];
