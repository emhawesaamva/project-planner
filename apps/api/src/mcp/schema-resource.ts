// MCP section 7: `pp://schema` (application/json): identifier prefixes, plan-date form, the enumerations, the entity schemas the
// write tools and `apply_changes` accept, the reference forms of section 3.1, the scopes each tool needs and the limits. Generated
// from `packages/schema` and the registry, so it is the same description as the OpenAPI document (MCP-212); the entity schemas are
// listed compactly (members and types; the service validates the rest).
import { RATE_DEFAULTS } from '../config/limits.ts';
import type { RateLimits } from '../config/limits.ts';
import { CalendarWindowKind, DeadlineType, DependencyStatus, DependencyType, Health, ID_PREFIXES, Lifecycle, MilestoneKind, MilestoneStatus, OperationEntity, OperationOp, PersonKind, ProjectType, Size, SourceKind, TaskStatus } from '@pp/schema';
import { API_VERSION } from '../api-version.ts';
import { jsonSchemaOf } from '../openapi/generate.ts';
import type { OperationDef } from '../registry/types.ts';
import { slimInput } from './tools.ts';
import { MAX_STRUCTURED_CHARS } from './tools.ts';

type Json = Record<string, unknown>;

/** The create operation whose body is the entity's create schema (Part 3), by `OperationEntity`. */
const CREATE_OPERATION: Readonly<Record<string, string>> = {
  projects: 'projects.create', milestones: 'milestones.create', tasks: 'tasks.create', waits: 'waits.create', assignments: 'assignments.upsert', dependencies: 'dependencies.create',
  people: 'people.create', goals: 'goals.create', groups: 'groups.create', events: 'events.create', attachments: 'attachments.create',
};

export function schemaDocument(operations: readonly OperationDef[], tools: ReadonlyArray<{ tool: string; operation: OperationDef }>, rate: RateLimits['token'] = RATE_DEFAULTS.token): Json {
  const entities: Json = {};
  for (const [entity, name] of Object.entries(CREATE_OPERATION)) {
    const body = operations.find((operation) => operation.name === name)?.input.body;
    if (!body) continue;
    const { properties = {} } = jsonSchemaOf(body) as { properties?: Json };
    const { reason: _reason, previewHash: _previewHash, ...members } = properties as Json;
    void _reason;
    void _previewHash;
    entities[entity] = { type: 'object', properties: Object.fromEntries(Object.entries(members).map(([key, value]) => [key, slimInput(value, 1)])) };
  }
  return {
    version: API_VERSION,
    idPrefixes: [...ID_PREFIXES],
    planDate: 'YYYY-MM-DD',
    enums: {
      lifecycle: Lifecycle.options, health: Health.options, projectType: ProjectType.options, size: Size.options, deadlineType: DeadlineType.options,
      personKind: PersonKind.options, milestoneKind: MilestoneKind.options, milestoneStatus: MilestoneStatus.options, taskStatus: TaskStatus.options,
      dependencyType: DependencyType.options, dependencyStatus: DependencyStatus.options, calendarWindowKind: CalendarWindowKind.options, sourceKind: SourceKind.options,
      operationOp: OperationOp.options, operationEntity: OperationEntity.options,
    },
    entities,
    references: {
      project: 'id | key | title | planTitle | retired key',
      person: 'id | name | fullName | alias',
      milestone: 'id | {projectId, name} | {system, key} | "<project>#<number>" (the milestone with that number right now; a write should name the id)',
      task: 'id | {projectId, name} | {system, key}',
      tempId: '"@<tempId>" inside operations[], declared by an earlier create without the @',
    },
    scopes: Object.fromEntries(tools.map(({ tool, operation }) => [tool, operation.authz.scopes])),
    // SEC-210, MCP-051: the token's rate classes; a dry run and `search`, `preview_changes`, `size_project`, `preview_finish_by` are heavy calls
    limits: { operationsPerCall: 50, toolResultCharacters: MAX_STRUCTURED_CHARS, externalRefsPerRecord: 20, callsPerMinute: { read: rate.read, write: rate.write, heavy: rate.heavy }, callsInFlight: rate.concurrency },
  };
}
