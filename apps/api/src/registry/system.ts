// API §3.1: the system operations built in P1a. `system.status` (G12) is R4-SECURITY (OWN-D158); `system.backupStatus` is R4-BACKUP (OWN-D133); `auth.*` is R1-ACCESS.
import { z } from 'zod';
import { WireTimestamp } from '@pp/schema';
import { API_VERSION } from '../api-version.ts';
import { BACKUP_MAX_AGE_HOURS, BACKUP_STATES, MAC_COPY_STATES } from '../services/backup-status.ts';
import { defineOperation } from './types.ts';

const HealthOk = z.strictObject({ status: z.literal('ok') });
const HealthFail = z.strictObject({ status: z.literal('fail') });

/** GET /healthz: the process is up; no database access (OPS-209, P00-AC-13). */
export const systemLive = defineOperation({
  name: 'system.live',
  area: 'system',
  summary: 'Check that the process is alive',
  description: 'Answers `{"status":"ok"}` while the process is up. It never touches the database, so it answers with the database stopped. Public and rate-limited per IP; the response is bare JSON, not an envelope.',
  input: {},
  output: HealthOk,
  outputKind: 'json',
  rest: { method: 'GET', path: '/healthz', base: 'root', successStatus: 200, public: true, bare: true },
  mcp: null,
  authz: { minRole: 'viewer', scopes: [], group: 'G00', restricted: 'n/a' },
  mutating: false,
  planWrite: false,
  concurrency: 'none',
  idempotency: 'natural',
  audit: 'none',
  rateLimit: 'read',
  audience: 'n/a',
  asOf: false,
  examples: [{ name: 'alive', response: { status: 'ok' } }],
  since: '1.0',
  handler: async () => ({ data: { status: 'ok' } }),
});

/** GET /readyz: the database answers, the schema version equals the code's, no migration pending (OPS-209, OPS-251). */
export const systemReady = defineOperation({
  name: 'system.ready',
  area: 'system',
  summary: 'Check that the service can serve requests',
  description: 'Answers `{"status":"ok"}` when the database answers on a primary, `settings.schemaVersion` equals the version the code expects and no migration is pending; otherwise 503 `{"status":"fail"}`. No detail is given. Public; the response is bare JSON.',
  input: {},
  output: HealthOk,
  outputKind: 'json',
  rest: { method: 'GET', path: '/readyz', base: 'root', successStatus: 200, public: true, bare: true },
  mcp: null,
  authz: { minRole: 'viewer', scopes: [], group: 'G00', restricted: 'n/a' },
  mutating: false,
  planWrite: false,
  concurrency: 'none',
  idempotency: 'natural',
  audit: 'none',
  rateLimit: 'read',
  audience: 'n/a',
  asOf: false,
  examples: [
    { name: 'ready', response: { status: 'ok' } },
    { name: 'not ready', status: 503, response: HealthFail.parse({ status: 'fail' }) },
  ],
  since: '1.0',
  problemStatuses: [503],
  handler: async (ctx) => {
    const ready = await ctx.services.ready();
    return ready ? { data: { status: 'ok' } } : { data: { status: 'fail' }, status: 503 };
  },
});

const VersionData = z.strictObject({
  installationName: z.string().nullable(),
  appVersion: z.string(),
  apiVersion: z.string().regex(/^1\.\d+$/),
  build: z.string(),
  serverTime: WireTimestamp,
});

/** GET /version: authenticated callers only (G03; it is not on the public allow-list, API-160). */
export const systemVersion = defineOperation({
  name: 'system.version',
  area: 'system',
  summary: 'Get the application and API version',
  description: 'Returns the installation name (`settings.installationName`, null when unset) and the application version, the API version (`1.<minor>`), the build identifier and the server time. Nothing else is disclosed. Requires a principal.',
  input: {},
  output: VersionData,
  outputKind: 'json',
  rest: { method: 'GET', path: '/version', successStatus: 200 },
  mcp: null,
  authz: { minRole: 'viewer', scopes: ['read'], group: 'G03', restricted: 'n/a' },
  mutating: false,
  planWrite: false,
  concurrency: 'none',
  idempotency: 'natural',
  audit: 'none',
  rateLimit: 'read',
  audience: 'n/a',
  asOf: false,
  examples: [
    {
      name: 'version',
      response: { data: { installationName: 'Example Team', appVersion: '0.0.0', apiVersion: API_VERSION, build: 'dev', serverTime: '2026-12-04T15:04:05.123Z' } },
    },
  ],
  since: '1.0',
  handler: async (ctx) => ({
    data: {
      installationName: await ctx.services.installationName(),
      appVersion: ctx.services.config.appVersion,
      apiVersion: API_VERSION,
      build: ctx.services.config.build,
      serverTime: ctx.services.clock.now().toISOString(),
    },
  }),
});

/** OWN-D149: what the owner's Mac last reported about its copy of the backups, after this server's own checks of that report. */
const MacCopyData = z.strictObject({
  state: z.enum(MAC_COPY_STATES),
  checkedAt: WireTimestamp.nullable(),
  newestSet: z.string().nullable(),
  sets: z.int().min(0).nullable(),
  holdsNewest: z.boolean().nullable(),
  silentDays: z.int().min(0).nullable(),
});

const BackupStatusData = z.strictObject({
  configured: z.boolean(),
  state: z.enum(BACKUP_STATES),
  lastSuccessAt: WireTimestamp.nullable(),
  backupName: z.string().nullable(),
  ageHours: z.int().min(0).nullable(),
  fresh: z.boolean(),
  maxAgeHours: z.int(),
  macCopy: MacCopyData,
});

/** GET /system/backup-status (OWN-D133): the backup line of Settings, General. Owner session only, as every G12 operation. */
export const systemBackupStatus = defineOperation({
  name: 'system.backupStatus',
  area: 'system',
  summary: 'Get the state of the nightly backup',
  description:
    'What the backup job of this server wrote about its last run. `state` is `success`, `failed`, `running`, `interrupted` (a run that began more than 3 hours ago and never ended), `unknown` (the status cannot be read) or `not_configured` (there is none; `configured` is then false). `lastSuccessAt`, `backupName` and `ageHours` (whole hours, rounded down) describe the last good backup, also when a later run failed; they are null when there is none. `fresh` is true while that backup is at most `maxAgeHours` old. `macCopy` (OWN-D149) is what the owner\'s Mac last reported about its own copy of the backups, a statement by the Mac and not a proof: `state` is `ok` (every set it holds matched its manifest), `quarantined` (a copy failed its check there), `pull_failed` (its last pull did not complete), `stale` (no report for more than 3 days), `never` (no report yet, or no backups on this server) or `unreadable` (the report is not one this server accepts); `checkedAt` is the time of the report and `silentDays` the whole days since; `newestSet` and `sets` are the newest set on the Mac and how many it holds, and `holdsNewest` says whether that set is this server\'s newest good backup; these three are null for `stale`, `never` and `unreadable`. No path, hash, size, host name or error text is returned. Owner only, from a browser session: the API token is 403 `session_required`. No MCP tool.',
  input: {},
  output: BackupStatusData,
  outputKind: 'json',
  rest: { method: 'GET', path: '/system/backup-status', successStatus: 200, sessionOnly: true },
  mcp: null,
  authz: { minRole: 'owner', scopes: [], group: 'G12', restricted: 'n/a' },
  mutating: false,
  planWrite: false,
  concurrency: 'none',
  idempotency: 'natural',
  audit: 'none',
  rateLimit: 'read',
  audience: 'n/a',
  asOf: false,
  examples: [
    { name: 'fresh', response: { data: { configured: true, state: 'success', lastSuccessAt: '2026-12-04T02:30:00.000Z', backupName: 'pp-20261204T023000Z-d', ageHours: 12, fresh: true, maxAgeHours: BACKUP_MAX_AGE_HOURS, macCopy: { state: 'ok', checkedAt: '2026-12-04T14:00:05.000Z', newestSet: 'pp-20261204T023000Z-d', sets: 21, holdsNewest: true, silentDays: 0 } } } },
    { name: 'no backups on this server', response: { data: { configured: false, state: 'not_configured', lastSuccessAt: null, backupName: null, ageHours: null, fresh: false, maxAgeHours: BACKUP_MAX_AGE_HOURS, macCopy: { state: 'never', checkedAt: null, newestSet: null, sets: null, holdsNewest: null, silentDays: null } } } },
  ],
  since: '1.0',
  problemStatuses: [403],
  handler: async (ctx) => ({ data: await ctx.services.backupStatus.get({ access: ctx.access, actor: ctx.actor }) }),
});

const ClassLimitsData = z.strictObject({ read: z.int().min(1), write: z.int().min(1), heavy: z.int().min(1) });

/** OPS-410 (OWN-D158): the state of this server. Every member is read locally; none is a secret, a host name, an address or a path. */
const SystemStatusData = z.strictObject({
  app: z.strictObject({
    version: z.string(),
    commit: z.string(),
    apiVersion: z.string().regex(/^1\.\d+$/),
    environment: z.enum(['development', 'test', 'production']),
    schemaVersion: z.int().min(0).nullable(),
    expectedSchemaVersion: z.int().min(0),
    pendingMigrations: z.array(z.string()),
    lastMigration: z.strictObject({ id: z.string(), appliedAt: WireTimestamp }).nullable(),
    startedAt: WireTimestamp,
    uptimeSeconds: z.int().min(0),
    logLevel: z.string(),
  }),
  runtime: z.strictObject({ node: z.string(), mongodb: z.string().nullable(), freeDiskBytes: z.number().min(0).nullable() }),
  database: z.strictObject({ reachable: z.boolean(), sizeBytes: z.int().min(0).nullable(), collections: z.array(z.strictObject({ name: z.string(), count: z.int().min(0) })) }),
  events: z.strictObject({
    last24h: z.strictObject({ since: WireTimestamp, failedLogins: z.int().min(0), throttledLogins: z.int().min(0), refusedTokens: z.int().min(0), rateLimitHits: z.int().min(0), forbidden: z.int().min(0), errors: z.int().min(0) }),
  }),
  auth: z.strictObject({ sessions: z.int().min(0).nullable() }),
  rateLimits: z.strictObject({
    enabled: z.boolean(),
    perAddress: z.int().min(1),
    session: ClassLimitsData,
    token: ClassLimitsData.extend({ inFlight: z.int().min(1) }),
    tokenInFlightNow: z.int().min(0),
  }),
  backup: z.strictObject({
    configured: z.boolean(),
    state: z.enum(BACKUP_STATES),
    lastSuccessAt: WireTimestamp.nullable(),
    ageHours: z.int().min(0).nullable(),
    fresh: z.boolean(),
    maxAgeHours: z.int(),
    macCopy: z.enum(MAC_COPY_STATES),
  }),
  switches: z.strictObject({
    mcpEnabled: z.boolean(),
    mcpReadOnly: z.boolean(),
    apiToken: z.boolean(),
    nonDefaultLimits: z.array(z.strictObject({ name: z.string(), value: z.int(), default: z.int() })),
  }),
  notices: z.array(z.string()),
});

const STATUS_EXAMPLE = {
  app: { version: '0.0.0', commit: 'dev', apiVersion: API_VERSION, environment: 'production', schemaVersion: 21, expectedSchemaVersion: 21, pendingMigrations: [], lastMigration: { id: '0021-baseline', appliedAt: '2026-12-01T08:00:00.000Z' }, startedAt: '2026-12-04T02:00:00.000Z', uptimeSeconds: 46800, logLevel: 'info' },
  runtime: { node: '24.18.1', mongodb: '8.0.4', freeDiskBytes: 21474836480 },
  database: { reachable: true, sizeBytes: 5242880, collections: [{ name: 'projects', count: 42 }, { name: 'tasks', count: 310 }] },
  events: { last24h: { since: '2026-12-04T02:00:00.000Z', failedLogins: 1, throttledLogins: 0, refusedTokens: 0, rateLimitHits: 0, forbidden: 0, errors: 0 } },
  auth: { sessions: 2 },
  rateLimits: { enabled: true, perAddress: 300, session: { read: 1200, write: 240, heavy: 40 }, token: { read: 240, write: 60, heavy: 20, inFlight: 8 }, tokenInFlightNow: 0 },
  backup: { configured: true, state: 'success', lastSuccessAt: '2026-12-04T02:30:00.000Z', ageHours: 12, fresh: true, maxAgeHours: BACKUP_MAX_AGE_HOURS, macCopy: 'ok' },
  switches: { mcpEnabled: true, mcpReadOnly: false, apiToken: true, nonDefaultLimits: [] },
  notices: [],
};

/** GET /system/status (OPS-410, OWN-D158): Settings, System. Owner session only, as every G12 operation; no MCP tool. */
export const systemStatus = defineOperation({
  name: 'system.status',
  area: 'system',
  summary: 'Get the state of this server',
  description:
    'The state of this server, read on it at the moment of the call; nothing is fetched from anywhere else. `app`: the application version, the commit it was built from (`dev` on a development checkout), the API version, the environment, the schema version of the database beside the one this code expects, the migrations not yet applied (must be none) and the last one applied, when the process started and for how long it has run, and the log level. `runtime`: the Node.js and MongoDB versions and the free space of the volume the application runs from. `database`: whether it answers, its size (data and indexes) and the estimated number of documents in each collection. `events.last24h`: how many sign-ins failed and were blocked, tokens were refused, requests were refused for a rate limit or as forbidden, and unexpected errors happened, counted in memory since `since` (the start of the process, or 24 hours ago). `auth.sessions`: browser sessions that have not expired; a session ended by a change of the password is counted until its row expires. `rateLimits`: the limits in force per minute for a browser session and for the API token, the limit per address, and the token\'s requests in flight now. `backup`: the one line of `system.backupStatus` (the last good backup, and the state the owner\'s Mac last reported for its copy). `switches`: the MCP switches, whether an API token is set, and every limit that is not at its default. `notices`: what the owner should look at, in words; empty when there is nothing. No password, token, key, connection string, host name, address or path is returned. Owner only, from a browser session: the API token is 403 `session_required`. No MCP tool.',
  input: {},
  output: SystemStatusData,
  outputKind: 'json',
  rest: { method: 'GET', path: '/system/status', successStatus: 200, sessionOnly: true },
  mcp: null,
  authz: { minRole: 'owner', scopes: [], group: 'G12', restricted: 'n/a' },
  mutating: false,
  planWrite: false,
  concurrency: 'none',
  idempotency: 'natural',
  audit: 'none',
  rateLimit: 'read',
  audience: 'n/a',
  asOf: false,
  examples: [{ name: 'healthy', response: { data: STATUS_EXAMPLE } }],
  since: '1.66',
  problemStatuses: [403],
  handler: async (ctx) => ({ data: await ctx.services.systemStatus.get({ access: ctx.access, actor: ctx.actor }) }),
});
