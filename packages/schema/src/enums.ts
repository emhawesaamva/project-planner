// DM-025: every enum is a Zod `z.enum` exported from this package; its UI and legacy labels sit in the sibling
// `LABELS` map and nothing else may hold them. The values are the table of Part 3 section 1.10; a test diffs the two.
import { z } from 'zod';
import { COLLECTION_NAMES } from './collections.ts';

export interface EnumLabel {
  /** The label the UI and exports print. Where the table gives none, the value itself. */
  ui: string;
  /** The label the legacy wiki used; `null` where the table says "-" (only the importer reads it). */
  legacy: string | null;
}

type LabelRow = readonly [ui: string, legacy?: string | null];

/** Builds one catalogue entry: the Zod enum, and its labels. */
function defineEnum<const T extends Record<string, LabelRow>>(rows: T) {
  const values = Object.keys(rows) as [keyof T & string, ...(keyof T & string)[]];
  const labels = Object.fromEntries(
    Object.entries(rows).map(([value, row]) => [value, { ui: row[0], legacy: row[1] ?? null }]),
  ) as Record<keyof T & string, EnumLabel>;
  return { schema: z.enum(values), labels };
}

const lifecycle = defineEnum({
  proposed: ['Proposed', 'Proposed'], active: ['Active', 'Active'], paused: ['Paused', 'Paused'],
  complete: ['Complete', 'Complete'], deferred: ['Deferred', 'Deferred'], cancelled: ['Cancelled', 'Cancelled'],
});
const health = defineEnum({
  'on-track': ['On track', 'Active'], 'at-risk': ['At risk', 'At risk'], 'off-track': ['Off track', 'At risk'],
});
const projectType = defineEnum({ work: ['Project'], event: ['Event'] }); // OWN-D47: the project's `type` (was `kind`)
const size = defineEnum({ XS: ['XS', 'XS'], S: ['S', 'S'], M: ['M', 'M'], L: ['L', 'L'], XL: ['XL', 'XL'] });
const deadlineType = defineEnum({ hard: ['Hard', 'Hard'], soft: ['Soft', 'Soft'] });
const visibility = defineEnum({ normal: ['Normal'], restricted: ['Restricted'] });
const closureKind = defineEnum({ complete: ['complete'], deferred: ['deferred'], cancelled: ['cancelled'] });
const personKind = defineEnum({
  team: ['Team member'], stakeholder: ['Stakeholder'], consultant: ['Consultant'], placeholder: ['Planned hire', 'New Hire'],
  'project-manager': ['Project manager'], // OWN-D73; OWN-D122: `consultant` was `external`
});
const userRole = defineEnum({ owner: ['Owner'], planner: ['Planner'], contributor: ['Contributor'], viewer: ['Viewer'] });
const userStatus = defineEnum({ active: ['Active'], disabled: ['Disabled'] });
const tokenScope = defineEnum({
  read: ['read'], propose: ['propose'], status: ['status'], 'plan:write': ['plan:write'], admin: ['admin'],
});
const unitDisplay = defineEnum({ days: ['Days'], hours: ['Hours'] });
const milestoneKind = defineEnum({
  milestone: ['Milestone', 'numbered row'], deadline: ['Deadline'],
});
const milestoneStatus = defineEnum({ upcoming: ['Upcoming', 'Upcoming'], done: ['Done', 'Done'] });
const taskStatus = defineEnum({
  'not-started': ['Not started', 'Not started'], 'in-progress': ['In progress', 'Under way'], done: ['Done', 'Done'],
});
const dependencyType = defineEnum({
  project: ['Project', 'Project'], decision: ['Decision', 'Decision'], stakeholder: ['Stakeholder', 'Stakeholder'],
  vendor: ['Vendor', 'Vendor'], staffing: ['Staffing', 'Staffing'], event: ['Event', 'Event'],
  blocker: ['Blocker', 'Blocker'], task: ['Task', 'Task'],
});
const dependencyStatus = defineEnum({
  open: ['Open', 'Open'], resolved: ['Resolved', 'Resolved'], conflict: ['Conflict to resolve', 'Conflict to resolve'],
  superseded: ['Superseded', 'Superseded'],
});
const calendarWindowKind = defineEnum({
  freeze: ['Change freeze'], holiday: ['Holiday'], cycle: ['Cycle'], other: ['Other'],
});
const eventScope = defineEnum({ all: ['All projects'], projects: ['Selected projects'] });
const sourceKind = defineEnum({
  owner: ['Owner'], email: ['email'], teams: ['teams'], meeting: ['meeting'], jira: ['jira'], document: ['document'],
  agent: ['agent'], migrated: ['migrated'],
});
const proposalSuggestion = defineEnum({ apply: ['Apply', 'new'], keep: ['Keep as is', 'keep'], unsure: ['Unsure', 'unsure'] });
const proposalStatus = defineEnum({
  open: ['Open'], accepted: ['Accepted'], rejected: ['Rejected'], withdrawn: ['Withdrawn'],
});
const origin = defineEnum({ ui: ['ui'], api: ['api'], mcp: ['mcp'], migration: ['migration'] });
const channel = defineEnum({ ui: ['ui'], api: ['api'], mcp: ['mcp'], migration: ['migration'], system: ['system'] });
const auditAction = defineEnum({ create: ['create'], update: ['update'], delete: ['delete'], restore: ['restore'] });
const attachmentKind = defineEnum({ link: ['Link'], jira: ['Jira'], sharepoint: ['SharePoint'], wiki: ['Wiki page'] });
const operationOp = defineEnum({ create: ['create'], update: ['update'], delete: ['delete'] });
const operationEntity = defineEnum({
  projects: ['projects'], milestones: ['milestones'], tasks: ['tasks'], assignments: ['assignments'],
  dependencies: ['dependencies'], waits: ['waits'], events: ['events'], people: ['people'], goals: ['goals'], groups: ['groups'],
  attachments: ['attachments'], settings: ['settings'],
});
const sessionPurpose = defineEnum({ session: ['signed-in session'], mfa: ['pending second factor'] });
const sessionAmr = defineEnum({ pwd: ['pwd'], totp: ['totp'], passkey: ['passkey'], oidc: ['oidc'] });
const idempotencyState = defineEnum({ 'in-progress': ['in-progress'], done: ['done'] });
const loginAttemptKind = defineEnum({ account: ['account'], ip: ['ip'] });
const systemEventLevel = defineEnum({ info: ['info'], warn: ['warn'], error: ['error'] });
const systemEventKind = defineEnum({
  error: ['error'], 'login-failed': ['login-failed'], 'login-throttled': ['login-throttled'],
  'rate-limited': ['rate-limited'], forbidden: ['forbidden'],
});
const migrationStatus = defineEnum({ applied: ['applied'] });

// audit.entityType (section 1.10): the plural collection names except the system collections that are never
// audited, plus exactly three event types without a document (section 18). Derived from the registry, not typed twice.
const AUDIT_EXCLUDED = ['auditLog', 'changeSets', 'changeFeed', 'counters', 'idempotencyKeys', 'loginAttempts', 'systemEvents', 'migrations'];
/**
 * OWN-D120, OWN-D121 (migration 0027): entity types that no longer exist but that kept audit records still name. Nothing writes them; without them the `auditLog` validator would refuse
 * the history of a restored backup.
 */
export const RETIRED_ENTITY_TYPES: readonly string[] = Object.freeze(['briefings', 'baselines']);
export const AUDIT_ENTITY_TYPES: [string, ...string[]] = [
  'settings',
  ...COLLECTION_NAMES.filter((name) => name !== 'settings' && !AUDIT_EXCLUDED.includes(name)),
  'export', 'backup', 'migration',
  ...RETIRED_ENTITY_TYPES,
];
const auditEntityType = {
  schema: z.enum(AUDIT_ENTITY_TYPES),
  labels: Object.fromEntries(AUDIT_ENTITY_TYPES.map((value) => [value, { ui: value, legacy: null }])) as Record<string, EnumLabel>,
};

// ---- exported Zod enums (one name per enum; ruling Q15 keeps the names unique) -------------------------------

export const Lifecycle = lifecycle.schema;
export const Health = health.schema;
export const ProjectType = projectType.schema;
export const Size = size.schema;
export const DeadlineType = deadlineType.schema;
export const Visibility = visibility.schema;
export const ClosureKind = closureKind.schema;
export const PersonKind = personKind.schema;
export const UserRole = userRole.schema;
export const UserStatus = userStatus.schema;
export const TokenScope = tokenScope.schema;
export const UnitDisplay = unitDisplay.schema;
export const MilestoneKind = milestoneKind.schema;
export const MilestoneStatus = milestoneStatus.schema;
export const TaskStatus = taskStatus.schema;
/** OWN-D45 (2026-12-20): the task status `under-way` is stored as `in-progress`; undo and redo of older change sets map the old value. */
export const LEGACY_TASK_STATUS = 'under-way' as const;
export const taskStatusFromLegacy = (value: unknown): unknown => (value === LEGACY_TASK_STATUS ? 'in-progress' : value);
export const DependencyType = dependencyType.schema;
export const DependencyStatus = dependencyStatus.schema;
export const CalendarWindowKind = calendarWindowKind.schema;
export const EventScope = eventScope.schema;
export const SourceKind = sourceKind.schema;
export const ProposalSuggestion = proposalSuggestion.schema;
export const ProposalStatus = proposalStatus.schema;
export const Origin = origin.schema;
export const Channel = channel.schema;
export const AuditAction = auditAction.schema;
export const AuditEntityType = auditEntityType.schema;
export const AttachmentKind = attachmentKind.schema;
export const OperationOp = operationOp.schema;
export const OperationEntity = operationEntity.schema;
export const SessionPurpose = sessionPurpose.schema;
export const SessionAmr = sessionAmr.schema;
export const IdempotencyState = idempotencyState.schema;
export const LoginAttemptKind = loginAttemptKind.schema;
export const SystemEventLevel = systemEventLevel.schema;
export const SystemEventKind = systemEventKind.schema;
export const MigrationStatus = migrationStatus.schema;

/** UI and legacy labels, one map per enum (DM-025). The UI and the exports read labels only from here. */
export const LABELS = {
  lifecycle: lifecycle.labels, health: health.labels, 'project.type': projectType.labels, size: size.labels,
  'milestone.deadlineType': deadlineType.labels, visibility: visibility.labels, 'closure.kind': closureKind.labels,
  'person.kind': personKind.labels, 'user.role': userRole.labels, 'user.status': userStatus.labels,
  'token.scopes': tokenScope.labels, 'settings.unitDisplay': unitDisplay.labels, 'milestone.kind': milestoneKind.labels,
  'milestone.status': milestoneStatus.labels, 'task.status': taskStatus.labels,
  'dependency.type': dependencyType.labels, 'dependency.status': dependencyStatus.labels,
  'event.kind': calendarWindowKind.labels, 'event.scope': eventScope.labels, 'source.kind': sourceKind.labels,
  'proposal.suggestion': proposalSuggestion.labels, 'proposal.status': proposalStatus.labels, origin: origin.labels,
  channel: channel.labels, 'audit.action': auditAction.labels, 'audit.entityType': auditEntityType.labels,
  'attachment.kind': attachmentKind.labels,
  'operation.op': operationOp.labels, 'operation.entity': operationEntity.labels, 'session.purpose': sessionPurpose.labels,
  'session.amr': sessionAmr.labels, 'idempotency.state': idempotencyState.labels,
  'loginAttempt.kind': loginAttemptKind.labels, 'systemEvent.level': systemEventLevel.labels,
  'systemEvent.kind': systemEventKind.labels, 'migration.status': migrationStatus.labels,
} as const;

/**
 * Assignment allocation basis: derived, never stored, so it has no Zod enum (section 1.10). Only its labels exist;
 * the legacy "Even split" and "No share set" are retired and are not values.
 */
export const ALLOCATION_BASIS_LABELS = {
  set: { ui: 'Set', legacy: null },
  'not-set': { ui: 'No allocation set', legacy: null },
} as const satisfies Record<string, EnumLabel>;

/**
 * The catalogue: catalogue key -> Zod enum, with `specRow`, the first cell of the section 1.10 row it comes from
 * (the diff test matches rows by that text).
 */
export const ENUM_CATALOGUE = {
  lifecycle: { schema: Lifecycle, specRow: '`lifecycle` (project)' },
  health: { schema: Health, specRow: '`health` (project)' },
  'project.type': { schema: ProjectType, specRow: '`project.type`' },
  size: { schema: Size, specRow: '`size` band' },
  'milestone.deadlineType': { schema: DeadlineType, specRow: '`milestone.deadlineType`' },
  visibility: { schema: Visibility, specRow: '`visibility` (project' },
  'closure.kind': { schema: ClosureKind, specRow: '`closure.kind`' },
  'person.kind': { schema: PersonKind, specRow: '`person.kind`' },
  'user.role': { schema: UserRole, specRow: '`user.role`' },
  'user.status': { schema: UserStatus, specRow: '`user.status`' },
  'token.scopes': { schema: TokenScope, specRow: 'token `scopes`' },
  'settings.unitDisplay': { schema: UnitDisplay, specRow: '`settings.unitDisplay`' },
  'milestone.kind': { schema: MilestoneKind, specRow: '`milestone.kind`' },
  'milestone.status': { schema: MilestoneStatus, specRow: '`milestone.status`' },
  'task.status': { schema: TaskStatus, specRow: '`task.status`' },
  'dependency.type': { schema: DependencyType, specRow: '`dependency.type`' },
  'dependency.status': { schema: DependencyStatus, specRow: '`dependency.status`' },
  'event.kind': { schema: CalendarWindowKind, specRow: '`event.kind`' },
  'event.scope': { schema: EventScope, specRow: '`event.scope`' },
  'source.kind': { schema: SourceKind, specRow: '`source.kind`' },
  'proposal.suggestion': { schema: ProposalSuggestion, specRow: '`proposal.suggestion`' },
  'proposal.status': { schema: ProposalStatus, specRow: '`proposal.status`' },
  origin: { schema: Origin, specRow: '`origin` (proposal)' },
  channel: { schema: Channel, specRow: '`origin` (proposal)' },
  'audit.action': { schema: AuditAction, specRow: '`audit.action`' },
  'audit.entityType': { schema: AuditEntityType, specRow: '`audit.entityType`' },
  'attachment.kind': { schema: AttachmentKind, specRow: '`attachment.kind`' },
  'operation.op': { schema: OperationOp, specRow: '`operation.op`' },
  'operation.entity': { schema: OperationEntity, specRow: '`operation.entity`' },
  'session.purpose': { schema: SessionPurpose, specRow: '`session.purpose`' },
  'session.amr': { schema: SessionAmr, specRow: '`session.amr[]`' },
  'idempotency.state': { schema: IdempotencyState, specRow: '`idempotency.state`' },
  'loginAttempt.kind': { schema: LoginAttemptKind, specRow: '`loginAttempt.kind`' },
  'systemEvent.level': { schema: SystemEventLevel, specRow: '`systemEvent.level`' },
  'systemEvent.kind': { schema: SystemEventKind, specRow: '`systemEvent.kind`' },
  'migration.status': { schema: MigrationStatus, specRow: '`migration.status`' },
} as const;

/** The channel a write came through (§1.10). */
export type Channel = z.infer<typeof Channel>;
