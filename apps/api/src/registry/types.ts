// API-002: one OperationDef per public capability. REST routes, OpenAPI path items and (from P12) MCP tools are all
// generated from these entries; nothing else may declare a route (API-001). Role, scope and group are recorded and
// unused in Releases 1-3 (REL-118): `authorize()` reads none of them until R4-ACCOUNTS.
import type { ClientSession } from 'mongodb';
import type { z } from 'zod';
import type { Channel } from '@pp/schema';
import type { Problem } from '../problem/problem.ts';
import type { Services } from '../services/services.ts';
import type { AccessContext, Actor, Credential } from '../services/context.ts';
import type { ListSpec } from '../http/list.ts';

export type Role = 'owner' | 'planner' | 'contributor' | 'viewer';
export type Scope = 'read' | 'propose' | 'status' | 'plan:write' | 'admin';
export type Area =
  | 'system' | 'auth' | 'users' | 'tokens' | 'settings' | 'people' | 'goals' | 'groups' | 'events' | 'projects'
  | 'milestones' | 'tasks' | 'assignments' | 'dependencies' | 'waits' | 'attachments' | 'externalRefs' | 'proposals' | 'changes'
  | 'savedViews' | 'trash' | 'audit' | 'search' | 'lookup' | 'guide' | 'exports' | 'plan';

/** API-021 groups. G07 is retired and holds nothing. */
export const AUTHZ_GROUPS = ['G00', 'G01', 'G02', 'G03', 'G04', 'G05', 'G06', 'G08', 'G09', 'G10', 'G11', 'G12', 'G13'] as const;
export type AuthzGroup = (typeof AUTHZ_GROUPS)[number];

export type ObjectSchema = z.ZodObject<z.ZodRawShape>;

export interface OpWarning {
  code: string;
  severity: 'warning';
  message: string;
  params?: Record<string, string | number | null>;
  entity?: string;
  entityId?: string | null;
  projectId?: string | null;
  path?: string;
  operationIndex?: number;
}

export interface PageInfo {
  limit: number;
  nextCursor: string | null;
  hasMore: boolean;
  total?: number;
}

export interface OpContext {
  access: AccessContext;
  actor: Actor;
  channel: Channel;
  requestId: string;
  /** The plan date "today" in `settings.timezone`; honours asOf from R1-ACCESS onward (API-084). */
  today: string;
  /** The `asOf` parameter of this request, echoed in `meta.asOf` (API-084); `today` already holds it. */
  asOf?: string | null;
  audience: 'internal' | 'presentation';
  idempotencyKey?: string;
  ifMatch?: number;
  changeSetId?: string;
  services: Services;
  /** How the caller authenticated (REL-111, REL-112); absent for anonymous and in-process callers. */
  credential?: Credential;
  /** The client address and User-Agent the adapter saw; sign-in throttling keys on the address (REL-116). */
  client?: { ip: string; userAgent: string | null };
  /** The transaction of a mutating operation; pass it to every database call so writes are atomic and reads see them (API-008). */
  session?: ClientSession;
}

export interface OpResult<T = unknown> {
  data: T;
  warnings?: OpWarning[];
  changeSetId?: string | null;
  meta?: Record<string, unknown>;
  page?: PageInfo;
  /** The written or read document's version: becomes the `ETag` header (API-040). */
  etag?: number;
  /** `Location` of a created resource (201). */
  location?: string;
  /** Extra response headers (`Set-Cookie` of sign-in and sign-out). */
  headers?: Record<string, string | string[]>;
  /** Overrides the success status; used by the two bare health operations (`system.ready` answers 503). */
  status?: number;
}

export interface OperationExample {
  name: string;
  /** HTTP status of the example; defaults to `rest.successStatus`. A problem example carries its 4xx here. */
  status?: number;
  request?: { path?: Record<string, unknown>; query?: Record<string, unknown>; body?: unknown };
  response: unknown;
}

export interface OperationDef {
  /** `<area>.<verb>` or `<area>.<sub>.<verb>`, lower camelCase segments (API-005). Never renamed (API-007). */
  name: string;
  area: Area;
  summary: string;
  description: string;
  input: { path?: ObjectSchema; query?: ObjectSchema; body?: ObjectSchema };
  /** Schema of the envelope's `data` member (API-040); for a bare operation, of the whole body. */
  output: z.ZodType;
  /** `none` is a 204 with no body (sign-in and sign-out). */
  outputKind: 'json' | 'binary' | 'none';
  rest: {
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    path: string;
    base?: 'api' | 'root';
    successStatus: 200 | 201 | 202 | 204;
    contentTypes?: string[];
    sessionOnly?: boolean;
    public?: boolean;
    bare?: boolean;
    /** Body limit in bytes when it is not the 1 MiB default (SEC-343). */
    bodyLimit?: number;
  };
  mcp: null | {
    toolName: string;
    title?: string;
    annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false };
  };
  authz: {
    minRole: Role;
    scopes: Scope[];
    group: AuthzGroup;
    ownership?: 'task_project_member' | 'proposal_author'; // OWN-D37: `milestone_owner` is gone with the milestone's owner; a milestone's status follows the task rule
    fieldAllowList?: string[];
    reauth?: boolean;
    restricted: 'n/a' | 'hide' | 'filter' | 'aggregate';
  };
  mutating: boolean;
  planWrite: boolean;
  naturallyIdempotent?: boolean;
  concurrency: 'none' | 'if_match' | 'expected_version';
  idempotency: 'natural' | 'key' | 'none';
  audit: 'none' | { entities: string[]; actions: ('create' | 'update' | 'delete' | 'restore')[] };
  rateLimit: 'read' | 'write' | 'heavy' | 'auth' | 'import';
  audience: 'redacts' | 'n/a';
  asOf: boolean;
  examples: OperationExample[];
  since: string;
  deprecated?: { since: string; sunset?: string; replacedBy?: string; note: string };
  /** Cursor-paginated list grammar (API-051..058); the adapter parses, the handler receives the parsed form. */
  list?: ListSpec;
  /** Statuses beyond the success status that the operation can answer, for the OpenAPI responses (API-111 (2)). */
  problemStatuses?: number[];
  handler: (ctx: OpContext, input: OperationInput) => Promise<OpResult>;
}

export interface OperationInput {
  path: Record<string, unknown>;
  query: Record<string, unknown>;
  body: Record<string, unknown>;
  /** The parsed list grammar when the operation declares one. */
  list?: import('../http/list.ts').ParsedList;
}

export type ProblemExample = Problem;

/** Identity helper: keeps the object literal checked against OperationDef. */
export function defineOperation(def: OperationDef): OperationDef {
  return def;
}
