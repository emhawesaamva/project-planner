// OPS-410..412 (OWN-D158): `system.status`, the read behind Settings, System. Everything is read on this server at the
// moment of the call: the process itself, the database it is connected to, the backup job's status file and the limits in
// force. Nothing is fetched from anywhere else, and nothing that is a secret or says where the server is leaves it: no
// password, token, key or connection string, no host name or address, no path.
import { statfs } from 'node:fs/promises';
import type { Db } from 'mongodb';
import { COLLECTION_NAMES } from '@pp/schema';
import { API_VERSION } from '../api-version.ts';
import { RATE_DEFAULTS, RATE_TOKEN_VARS } from '../config/limits.ts';
import { DEFAULT_MIGRATIONS_DIR, expectedSchemaVersion, listMigrationFiles } from '../db/migrations.ts';
import { DomainError } from '../problem/problem.ts';
import type { AccessControl } from './auth/access-control.ts';
import { authorize } from './authorize.ts';
import type { BackupState, BackupStatusService, MacCopyState } from './backup-status.ts';
import type { Clock } from './clock.ts';
import type { AccessContext, Actor } from './context.ts';
import type { EventCounters, EventCounts } from './event-counters.ts';

export const GLOBAL_RATE_DEFAULT = 300;

export interface SystemStatus {
  app: {
    version: string;
    /** The commit the code was built from, or `dev`. */
    commit: string;
    apiVersion: string;
    environment: 'development' | 'test' | 'production';
    /** `settings.schemaVersion`; null when the database does not answer or holds none. */
    schemaVersion: number | null;
    /** The version this code expects: its highest migration. */
    expectedSchemaVersion: number;
    /** Migrations of this code the database has not applied; must be empty. */
    pendingMigrations: string[];
    lastMigration: { id: string; appliedAt: string } | null;
    startedAt: string;
    uptimeSeconds: number;
    logLevel: string;
  };
  runtime: { node: string; mongodb: string | null; freeDiskBytes: number | null };
  database: { reachable: boolean; sizeBytes: number | null; collections: { name: string; count: number }[] };
  events: { last24h: EventCounts };
  auth: { sessions: number | null };
  rateLimits: {
    enabled: boolean;
    perAddress: number;
    session: { read: number; write: number; heavy: number };
    token: { read: number; write: number; heavy: number; inFlight: number };
    tokenInFlightNow: number;
  };
  backup: { configured: boolean; state: BackupState; lastSuccessAt: string | null; ageHours: number | null; fresh: boolean; maxAgeHours: number; macCopy: MacCopyState };
  switches: { mcpEnabled: boolean; mcpReadOnly: boolean; apiToken: boolean; nonDefaultLimits: { name: string; value: number; default: number }[] };
  notices: string[];
}

export interface SystemStatusService {
  get(ctx: { access: AccessContext; actor: Actor }): Promise<SystemStatus>;
}

export interface SystemStatusDeps {
  db: Db;
  clock: Clock;
  access: AccessControl;
  backupStatus: BackupStatusService;
  events: EventCounters;
  config: { nodeEnv: 'development' | 'test' | 'production'; appVersion: string; build: string; migrationsDir?: string; logLevel?: string; mcpEnabled?: boolean; mcpReadonly?: boolean; apiToken?: boolean; globalPerMin?: number };
  /** The folder whose volume `freeDiskBytes` is read from; the working directory of the process when absent. Never returned. */
  diskOf?: string;
}

const MAC_NOTICE: Partial<Record<MacCopyState, string>> = {
  quarantined: 'A copy of the backups on the Mac failed its check there.',
  pull_failed: 'The last pull of the backups to the Mac did not complete.',
  stale: 'The Mac has not reported on its copy of the backups for more than 3 days.',
  never: 'The Mac has not reported on its copy of the backups yet.',
  unreadable: 'The report of the Mac on its copy of the backups cannot be read.',
};

/** The notices of the page, in the order they are shown; pure, so a test reads every rule. */
export function noticesOf(status: Omit<SystemStatus, 'notices'>): string[] {
  const out: string[] = [];
  const { app, database, backup, switches, rateLimits } = status;
  const counts = status.events.last24h;
  if (!database.reachable) out.push('The database does not answer.');
  else if (app.schemaVersion !== app.expectedSchemaVersion) out.push(`The database is at schema version ${app.schemaVersion ?? 'none'}; this version of the application expects ${app.expectedSchemaVersion}.`);
  if (app.pendingMigrations.length > 0) out.push(`${app.pendingMigrations.length} ${app.pendingMigrations.length === 1 ? 'migration has' : 'migrations have'} not been applied.`);
  if (!backup.configured) out.push('No backup is set up on this server.');
  else {
    if (backup.state === 'failed') out.push('The last backup run failed.');
    else if (backup.state === 'interrupted') out.push('The last backup run began and never ended.');
    else if (backup.state === 'unknown') out.push('The status of the backup cannot be read.');
    if (backup.lastSuccessAt === null) out.push('There is no good backup yet.');
    else if (!backup.fresh) out.push(`The last good backup is older than ${backup.maxAgeHours} hours.`);
    const mac = MAC_NOTICE[backup.macCopy];
    if (mac) out.push(mac);
  }
  // OWN-D166: the page marks these two lines, so they are named here too
  if (counts.throttledLogins > 0) out.push(`${counts.throttledLogins} ${counts.throttledLogins === 1 ? 'sign-in was' : 'sign-ins were'} blocked after too many tries in the last 24 hours.`);
  if (counts.errors > 0) out.push(`${counts.errors} unexpected ${counts.errors === 1 ? 'error' : 'errors'} in the last 24 hours.`);
  if (!switches.apiToken) out.push('No API token is set: the API and the connector accept no token.');
  if (!switches.mcpEnabled) out.push('The connector (MCP) is switched off.');
  else if (switches.mcpReadOnly) out.push('The connector (MCP) is read-only.');
  if (!rateLimits.enabled) out.push('The rate classes are switched off (a test process only).');
  for (const limit of switches.nonDefaultLimits) out.push(`${limit.name} is ${limit.value} (default ${limit.default}).`);
  if (app.logLevel !== 'info') out.push(`The log level is ${app.logLevel} (default info).`);
  return out;
}

export function createSystemStatusService(deps: SystemStatusDeps): SystemStatusService {
  const startedAt = deps.clock.now();
  const { db, config } = deps;
  const dir = config.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;

  async function database(access: AccessContext): Promise<Pick<SystemStatus, 'database' | 'auth'> & { schemaVersion: number | null; pending: string[]; last: SystemStatus['app']['lastMigration']; mongodb: string | null }> {
    void access;
    const down = { database: { reachable: false, sizeBytes: null, collections: [] }, auth: { sessions: null }, schemaVersion: null, pending: [], last: null, mongodb: null };
    try {
      await db.command({ ping: 1 });
    } catch {
      return down;
    }
    const quiet = async <T>(work: () => Promise<T>, otherwise: T): Promise<T> => {
      try {
        return await work();
      } catch {
        return otherwise;
      }
    };
    const existing = new Set(await quiet(async () => (await db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name), [] as string[]));
    const collections: { name: string; count: number }[] = [];
    for (const name of COLLECTION_NAMES) {
      if (existing.has(name)) collections.push({ name, count: await quiet(() => db.collection(name).estimatedDocumentCount(), 0) });
    }
    const stats = await quiet(async () => (await db.stats()) as { dataSize?: number; indexSize?: number }, null);
    const settings = await quiet(() => db.collection<{ _id: string; schemaVersion?: number }>('settings').findOne({ _id: 'settings' }, { projection: { schemaVersion: 1 } }), null);
    const applied = await quiet(() => db.collection<{ _id: string; status: string; appliedAt?: Date }>('migrations').find({ _id: { $ne: '__lock' }, status: 'applied' }, { projection: { _id: 1, appliedAt: 1 } }).toArray(), []);
    const appliedIds = new Set(applied.map((record) => record._id));
    const newest = applied.filter((record) => record.appliedAt instanceof Date).sort((a, b) => (a._id < b._id ? 1 : -1))[0];
    const now = deps.clock.now();
    const build = await quiet(async () => (await db.admin().command({ buildInfo: 1 })) as { version?: unknown }, null);
    return {
      database: { reachable: true, sizeBytes: stats && typeof stats.dataSize === 'number' ? Math.round(stats.dataSize + (stats.indexSize ?? 0)) : null, collections },
      // rows that have not expired; a session ended by a change of the password is counted until its row expires (the row cannot be told apart)
      auth: { sessions: await quiet(() => db.collection('sessions').countDocuments({ purpose: 'session', revokedAt: null, absoluteExpiresAt: { $gt: now } }), null) },
      schemaVersion: typeof settings?.schemaVersion === 'number' ? settings.schemaVersion : null,
      pending: listMigrationFiles(dir).map((file) => file.id).filter((id) => !appliedIds.has(id)),
      last: newest?.appliedAt ? { id: newest._id, appliedAt: newest.appliedAt.toISOString() } : null,
      mongodb: typeof build?.version === 'string' && /^[0-9][0-9A-Za-z.+-]{0,30}$/.test(build.version) ? build.version : null,
    };
  }

  return {
    async get(ctx) {
      authorize(ctx.actor, 'system.status');
      if (ctx.access.role !== 'owner') throw new DomainError('forbidden', { detail: 'Only the owner can see the system status.' });
      const now = deps.clock.now();
      const data = await database(ctx.access);
      const backup = await deps.backupStatus.get(ctx);
      const limits = deps.access.rateLimits;
      const nonDefaultLimits: SystemStatus['switches']['nonDefaultLimits'] = [];
      for (const { name, member } of RATE_TOKEN_VARS) {
        if (limits.token[member] !== RATE_DEFAULTS.token[member]) nonDefaultLimits.push({ name, value: limits.token[member], default: RATE_DEFAULTS.token[member] });
      }
      const perAddress = config.globalPerMin ?? GLOBAL_RATE_DEFAULT;
      if (perAddress !== GLOBAL_RATE_DEFAULT) nonDefaultLimits.push({ name: 'PP_RATE_GLOBAL_PER_MIN', value: perAddress, default: GLOBAL_RATE_DEFAULT });
      const freeDiskBytes = await statfs(deps.diskOf ?? process.cwd()).then((disk) => disk.bavail * disk.bsize, () => null);
      const status: Omit<SystemStatus, 'notices'> = {
        app: {
          version: config.appVersion,
          commit: config.build,
          apiVersion: API_VERSION,
          environment: config.nodeEnv,
          schemaVersion: data.schemaVersion,
          expectedSchemaVersion: expectedSchemaVersion(dir),
          pendingMigrations: data.pending,
          lastMigration: data.last,
          startedAt: startedAt.toISOString(),
          uptimeSeconds: Math.max(0, Math.floor((now.getTime() - startedAt.getTime()) / 1000)),
          logLevel: config.logLevel ?? 'info',
        },
        runtime: { node: process.versions.node, mongodb: data.mongodb, freeDiskBytes },
        database: data.database,
        events: { last24h: deps.events.last24h() },
        auth: data.auth,
        rateLimits: {
          enabled: limits.enabled,
          perAddress,
          session: { ...limits.session },
          token: { read: limits.token.read, write: limits.token.write, heavy: limits.token.heavy, inFlight: limits.token.concurrency },
          tokenInFlightNow: deps.access.rate.inFlight('token'),
        },
        backup: { configured: backup.configured, state: backup.state, lastSuccessAt: backup.lastSuccessAt, ageHours: backup.ageHours, fresh: backup.fresh, maxAgeHours: backup.maxAgeHours, macCopy: backup.macCopy.state },
        switches: { mcpEnabled: config.mcpEnabled ?? true, mcpReadOnly: config.mcpReadonly ?? false, apiToken: config.apiToken ?? false, nonDefaultLimits },
      };
      return { ...status, notices: noticesOf(status) };
    },
  };
}
