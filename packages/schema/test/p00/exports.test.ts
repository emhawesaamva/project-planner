import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as schema from '../../src/index.ts';

// One valid example for every Zod schema `@pp/schema` exports (DM-002a acceptance: a derivation that throws at module
// load, or a schema without an example, fails the build). A schema exported later without an entry here fails too.
const ID = '01JD5K8Q2M7R4T9W3XAB6C0DEF';
const AT = '2026-12-04T15:04:05.123Z';
const HEX = 'a'.repeat(64);
const ACTOR = { userId: 'usr_owner', tokenId: null, name: 'Owner' };
const COMMON = { version: 1, createdAt: AT, createdBy: 'usr_system', updatedAt: AT, updatedBy: 'usr_system' };
const USER = {
  _id: 'usr_owner', ...COMMON, email: null, name: 'Owner', role: 'owner', personId: null, passwordHash: null, mustChangePassword: false,
  totp: null, recoveryCodes: [], status: 'active', lastLoginAt: null, anonymisedAt: null, preferences: {},
};
const SETTINGS = {
  _id: 'settings', ...COMMON, installationName: 'Example Team', timezone: 'America/New_York', fiscalYearStartMonth: 10, windowMonths: 12,
  hoursPerDay: 7.5, dependencySoonDays: 30, horizonNotes: [{ month: '2027-09', note: 'Not yet planned' }],
  sizeBands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
  loadBands: [0.75, 0.9, 1.1, 1.3, 1.5], peopleOrder: [], unitDisplay: 'days', staleDaysDefault: 30, jiraBaseUrl: null, schemaVersion: 1,
};
const OPERATION = { op: 'update', entity: 'projects', id: `prj_${ID}`, expectedVersion: 7, data: { sizeDays: 12 } };
const CHANGED = { entityType: 'projects', entityId: `prj_${ID}`, projectId: `prj_${ID}`, action: 'update', versionBefore: 7, versionAfter: 8 };
const FEED_ENTITY = { entityType: 'projects', entityId: `prj_${ID}`, projectId: `prj_${ID}`, projectKey: 'alpha-upgrade', action: 'update', version: 8, label: 'Alpha Upgrade', changedPaths: ['/sizeDays'], externalRefs: [] };
const P1A_EXAMPLES: Record<string, unknown> = {
  WireTimestamp: AT, RequestId: `req_${ID}`,
  ProblemErrorSchema: { source: 'body', path: '/title', code: 'too_big', message: 'Too big' },
  ProblemSchema: { type: 'urn:pp:problem:not_found', title: 'Not found', status: 404, detail: 'Not found.', instance: '/api/v1/x', code: 'not_found', requestId: `req_${ID}` },
  UsrId: `usr_${ID}`, TokId: `tok_${ID}`, PrjId: `prj_${ID}`, PerId: `per_${ID}`, PrpId: `prp_${ID}`, AudId: `aud_${ID}`, ChsId: `chs_${ID}`,
  ActorId: 'usr_system', Email: 'Avery@Example.test', UserShape: USER, UserSchema: USER,
  SizeBand: { size: 'XL', maxDays: null }, HorizonNote: { month: '2027-09', note: 'Not yet planned' }, SettingsShape: SETTINGS, SettingsSchema: SETTINGS, InstallationName: 'Example Team',
  SessionSchema: { _id: HEX, purpose: 'session', userId: 'usr_owner', createdAt: AT, lastSeenAt: AT, idleExpiresAt: AT, absoluteExpiresAt: AT, amr: ['pwd'], reauthAt: null, ua: null, ipPrefix: null, revokedAt: null },
  ActorSchema: ACTOR, DiffEntry: { path: '/sizeDays', before: 10, after: 12 }, StoredOperation: OPERATION, ChangedEntity: CHANGED,
  ChangeSetSchema: { _id: `chs_${ID}`, seq: 413, at: AT, actor: ACTOR, channel: 'ui', requestId: `req_${ID}`, reason: 'Scope grew', proposalId: null, operations: [OPERATION], idMap: {}, entities: [CHANGED], undoes: null, undoneBy: null, redoes: null, redoneBy: null, summary: '1 updated' },
  FeedEntity: FEED_ENTITY,
  ChangeFeedSchema: { _id: 413, at: AT, changeSetId: `chs_${ID}`, actor: ACTOR, channel: 'ui', reason: 'Scope grew', proposalId: null, undoes: null, redoes: null, projectIds: [`prj_${ID}`], entities: [FEED_ENTITY] },
  CounterSchema: { _id: 'changeSeq', value: 0 },
  IdempotencyKeySchema: { _id: HEX, principalId: 'usr_owner', key: 'hub-1', method: 'POST', pathTemplate: '/api/v1/x', requestHash: HEX, state: 'done', leaseUntil: null, status: 200, responseHeaders: { ETag: '"1"' }, responseBody: { data: {} }, responseBodyOmitted: false, changeSetId: null, entityType: null, entityId: null, createdAt: AT, expiresAt: AT },
  MigrationSchema: { _id: '0001-initial-schema', appliedAt: AT, appVersion: '0.0.0', checksum: HEX, durationMs: 12, status: 'applied' },
  AuditSchema: { _id: `aud_${ID}`, at: AT, actor: ACTOR, channel: 'ui', requestId: `req_${ID}`, tool: null, changeSetId: `chs_${ID}`, entityType: 'projects', entityId: `prj_${ID}`, projectId: `prj_${ID}`, action: 'update', diff: [{ path: '/sizeDays', before: 10, after: 12 }], detail: null, reason: 'Scope grew', proposalId: null, cascade: false, versionAfter: 8 },
};

const WIRE = { version: 1, createdAt: AT, createdBy: 'usr_system', updatedAt: AT, updatedBy: 'usr_system' };
const PERSON_FIELDS = { name: 'Avery', fullName: null, kind: 'team', active: true, title: null, team: null, company: null, email: null, aliases: [], color: null, wikiPage: null, capacity: [{ from: null, percent: 100, note: null }] };
const GOAL_FIELDS = { name: 'Reliability', outcome: '', color: '#aabbcc', sortOrder: 0, archived: false };
const GROUP_FIELDS = { name: 'Platform', description: null, archived: false };
const EVENT_FIELDS = { name: 'Year-end freeze', kind: 'freeze', start: '2026-12-21', finish: '2027-01-01', scope: 'all', projectIds: [], description: null, blocksMilestones: true };
const P2_EXAMPLES: Record<string, unknown> = {
  GolId: `gol_${ID}`, GrpId: `grp_${ID}`, EvtId: `evt_${ID}`, CapacityRow: { from: '2027-01-04', percent: 80, note: null },
  PersonSchema: { _id: `per_${ID}`, ...COMMON, ...PERSON_FIELDS, deletedAt: null }, PersonView: { id: `per_${ID}`, ...WIRE, ...PERSON_FIELDS, deletedAt: null },
  // OWN-D34: the stored shape up to migration 0016 still has the required `notes`
  
  GoalSchema: { _id: `gol_${ID}`, ...COMMON, ...GOAL_FIELDS }, GoalView: { id: `gol_${ID}`, ...WIRE, ...GOAL_FIELDS },
  GroupSchema: { _id: `grp_${ID}`, ...COMMON, ...GROUP_FIELDS }, GroupView: { id: `grp_${ID}`, ...WIRE, ...GROUP_FIELDS },
  EventSchema: { _id: `evt_${ID}`, ...COMMON, ...EVENT_FIELDS }, EventView: { id: `evt_${ID}`, ...WIRE, ...EVENT_FIELDS },
  SettingsView: (({ _id, ...rest }) => ({ id: _id, ...rest }))(SETTINGS),
};

const BRIEF = 'The Alpha platform upgrade.';
const PROJECT_FIELDS = {
  key: 'alpha-upgrade', previousKeys: [], title: 'Alpha Upgrade', planTitle: null, summary: null, tags: [], lifecycle: 'active', health: 'on-track',
  healthNote: null, rank: 1, goalIds: [], groupId: null, type: 'work', startDate: null, finishDate: null, sizeDays: null, remainingDays: null, remainingAsOf: null,
  brief: BRIEF, epic: 'KEY-12062', visibility: 'normal', nextMilestoneNumber: 1, closure: null, legacy: null, archived: false, // OWN-D148
};
const P3_EXAMPLES: Record<string, unknown> = {
  AttId: `att_${ID}`, ProjectKey: 'alpha-upgrade', ExternalRef: { system: 'jira', key: 'ABC-1', url: null, note: null },
  ExternalRefs: [{ system: 'jira', key: 'ABC-1', url: null, note: null }], Brief: BRIEF, Epic: 'KEY-12062',
  Closure: { date: '2027-01-04', outcome: '', kind: 'complete', previousRank: null }, ClosureInput: { date: '2027-01-04' },
  projectCreateShape: { key: 'alpha-upgrade', title: 'Alpha Upgrade' }, projectPatchShape: { title: 'Alpha Upgrade' },
  ProjectSchema: { _id: `prj_${ID}`, ...COMMON, ...PROJECT_FIELDS, externalRefKeys: [], restrictedTo: [], deletedPreviousRank: null, deletedAt: null },
  // OWN-D34: the stored shape up to migration 0016 still has the required `notes`
  // OWN-D44: the stored shapes up to migration 0018 hold the `externalRefs` list and no `epic`
  
  ProjectView: { id: `prj_${ID}`, ...WIRE, ...PROJECT_FIELDS, deletedAt: null },
  AttachmentSchema: { _id: `att_${ID}`, ...COMMON, projectId: `prj_${ID}`, title: 'Spec', url: 'https://example.test/spec', kind: 'link', note: null },
  AttachmentView: { id: `att_${ID}`, ...WIRE, projectId: `prj_${ID}`, title: 'Spec', url: 'https://example.test/spec', kind: 'link', note: null },
};

const MILESTONE_FIELDS = {
  projectId: `prj_${ID}`, kind: 'milestone', number: 1, name: 'Test environment upgraded', doneWhen: null, date: '2027-02-19', dateNote: null, deadlineType: null,
  status: 'upcoming', externalRefs: [],
};
const TASK_FIELDS = { projectId: `prj_${ID}`, name: 'Upgrade QA', description: null, effortDays: 3.5, milestoneId: `mil_${ID}`, status: 'not-started', actualFinish: null, externalRefs: [], sortOrder: 1 };
const P4A_EXAMPLES: Record<string, unknown> = {
  MilId: `mil_${ID}`, TskId: `tsk_${ID}`,
  milestoneCreateShape: { projectId: `prj_${ID}`, name: 'Test environment upgraded' }, milestonePatchShape: { name: 'Renamed' },
  MilestoneSchema: { _id: `mil_${ID}`, ...COMMON, ...MILESTONE_FIELDS, externalRefKeys: [] }, MilestoneView: { id: `mil_${ID}`, ...WIRE, ...MILESTONE_FIELDS },
  // OWN-D14: the transition schema of migrations 0004 to 0010 still takes the removed `action` and `notes`
  
  taskCreateShape: { projectId: `prj_${ID}`, name: 'Upgrade QA' }, taskPatchShape: { name: 'Renamed' },
  TaskSchema: { _id: `tsk_${ID}`, ...COMMON, ...TASK_FIELDS, status: 'in-progress', externalRefKeys: [] },
  // OWN-D45: the stored task up to migration 0018 may be `under-way`
  TaskView: { id: `tsk_${ID}`, ...WIRE, ...TASK_FIELDS },
};

const ASSIGNMENT_FIELDS = { projectId: `prj_${ID}`, personId: `per_${ID}`, allocationPercent: 50, role: 'Lead engineer', sortOrder: 1 };
const DEPENDENCY_FIELDS = {
  projectId: `prj_${ID}`, milestoneId: `mil_${ID}`, type: 'project', title: 'Platform release 12', target: { projectId: `prj_${ID}`, milestoneId: null }, eventId: null, ownerId: `per_${ID}`, ownerText: null,
  needBy: '2027-02-19', window: null, whenNote: null, status: 'open', resolvedOn: null, sortOrder: 1,
};
const P4B_EXAMPLES: Record<string, unknown> = {
  AsgId: `asg_${ID}`, DepId: `dep_${ID}`,
  assignmentCreateShape: { projectId: `prj_${ID}`, personId: `per_${ID}` }, assignmentPatchShape: { allocationPercent: 60 },
  AssignmentSchema: { _id: `asg_${ID}`, ...COMMON, ...ASSIGNMENT_FIELDS }, AssignmentView: { id: `asg_${ID}`, ...WIRE, ...ASSIGNMENT_FIELDS },
  dependencyCreateShape: { projectId: `prj_${ID}`, type: 'decision', title: 'Decide the vendor' }, dependencyPatchShape: { needBy: '2027-03-05' },
  DependencySchema: { _id: `dep_${ID}`, ...COMMON, ...DEPENDENCY_FIELDS },
  // OWN-D14: the transition schema of migrations 0005 to 0010 still takes the removed `asWritten` and `notes`
  DependencyView: { id: `dep_${ID}`, ...WIRE, ...DEPENDENCY_FIELDS },
  ExternalRefMatch: {
    entityType: 'tasks', id: `tsk_${ID}`, version: 2, projectId: `prj_${ID}`, projectKey: 'alpha-upgrade', title: 'Upgrade QA', status: 'not-started',
    refs: [{ system: 'jira', key: 'KEY-1001', url: null, note: null }], ref: { system: 'jira', key: 'KEY-1001', url: null, note: null },
  },
};

// OWN-D25: wait tasks
const WAIT_FIELDS = { projectId: `prj_${ID}`, name: 'Vendor approval', description: null, startDate: '2027-03-01', days: 10 };
const WAIT_EXAMPLES: Record<string, unknown> = {
  WatId: `wat_${ID}`, WaitSchema: { _id: `wat_${ID}`, ...COMMON, ...WAIT_FIELDS }, WaitView: { id: `wat_${ID}`, ...WIRE, ...WAIT_FIELDS, firstDay: '2027-03-01', endDate: '2027-03-12' },
  waitCreateShape: { projectId: `prj_${ID}`, name: 'Vendor approval', startDate: '2027-03-01', days: 10 }, waitPatchShape: { days: 12 },
  LoadPause: { rowKey: `per_${ID}`, ym: '2027-03', projectId: `prj_${ID}`, label: 'Alpha upgrade', assignmentId: null, pausedDays: 5 },
};
const EXAMPLES: Record<string, unknown> = {
  PlanDate: '2027-02-28', Timestamp: '2026-12-04T15:04:05.123Z', Key: 'alpha-upgrade', Name: 'Avery', Title: 'Alpha Upgrade',
  Line: 'one line', Md: '# heading\n\ntext', Reason: 'because', Url: 'https://example.test/x', Color: '#aabbcc',
  ...P1A_EXAMPLES,
  ...P2_EXAMPLES,
  ...P3_EXAMPLES,
  ...P4A_EXAMPLES,
  ...P4B_EXAMPLES,
  ...WAIT_EXAMPLES,
  Tag: 'billing',
};

describe('exported schemas (DM-002a)', () => {
  it('DM-002a parses one valid example through every Zod schema the package exports', () => {
    const exported = Object.entries(schema).filter(([, value]) => value instanceof z.ZodType) as [string, z.ZodType][];
    expect(exported.length).toBeGreaterThan(40); // primitives plus every enum of section 1.10
    for (const [name, zodSchema] of exported) {
      const example = name in EXAMPLES ? EXAMPLES[name] : zodSchema instanceof z.ZodEnum ? zodSchema.options[0] : undefined;
      expect(example, `${name} is exported without an example: add one to EXAMPLES`).toBeDefined();
      const result = zodSchema.safeParse(example);
      expect(result.success, `${name} rejects its own example`).toBe(true);
    }
    // the JSON side too: every enum schema converts to a $jsonSchema without throwing
    for (const [name, zodSchema] of exported) expect(() => schema.toMongoJsonSchema(zodSchema), name).not.toThrow();
  });
});
