// The database side of the backups (R4-BACKUP, OWN-D110; Part 8 OPS-310, OPS-330, OPS-340). deploy/backup/*.sh call these; nobody needs them by hand.
//   pp export-json                    the OPS-340 export on standard output (relaxed Extended JSON), read in one snapshot. It holds plan data and is never
//                                     written to disk here: pp-backup.sh pipes it into `age`.
//   pp backup:describe                counts per collection, migration ids, schema version: the database part of the manifest, on standard output.
//   pp backup:scratch --check|--drop  restore-drill.sh's scratch database: proves it is empty and writable, or drops it. The name must start `pp_drill_`.
// The connection comes from the environment only (as every `pp` command). Errors name the failure, never the connection string.
import { parseArgs } from 'node:util';
import { BSON } from 'mongodb';
import type { Db } from 'mongodb';
import { ALL_INDEXES, SECRET_PATHS } from '@pp/schema';
import { NoArguments, ScratchArguments, parseArguments } from './arguments.ts';
import { openFromEnv } from './open-db.ts';

export const USAGE = 'usage: pp export-json | pp backup:describe | pp backup:scratch --check|--drop';
export const EXPORT_FORMAT_VERSION = 1;
export const SCRATCH_NAME = /^pp_drill_[A-Za-z0-9_]{1,40}$/;

/** OPS-340: not exported (sessions, throttling, idempotency and system events are transient; `migrations` is re-created by running them). */
export const NOT_EXPORTED: readonly string[] = ['sessions', 'loginAttempts', 'idempotencyKeys', 'systemEvents', 'migrations'];
/** Collections MongoDB itself empties (TTL indexes): their count may fall between the manifest, the dump and the check of a restored copy. */
export const TTL_COLLECTIONS: ReadonlySet<string> = new Set(ALL_INDEXES.filter((index) => index.options.expireAfterSeconds !== undefined).map((index) => index.collection));

export interface Description {
  database: string;
  source: string;
  schemaVersion: number;
  migrations: string[];
  counts: Record<string, number>;
  latestAuditLogId: string | null;
}

export interface JsonExport {
  formatVersion: number;
  schemaVersion: number;
  exportedAt: string;
  /** NODE_ENV of the exporting application (OWN-D133). Absent in older exports: anything not known to be synthetic counts as production. */
  source?: string;
  collections: Record<string, Record<string, unknown>[]>;
}

export async function collectionNames(db: Db): Promise<string[]> {
  const infos = await db.listCollections({}, { nameOnly: true }).toArray();
  return infos.map((info) => info.name).filter((name) => !name.startsWith('system.')).sort();
}

export async function schemaVersionOf(db: Db): Promise<number> {
  const settings = await db.collection<{ _id: string; schemaVersion?: number }>('settings').findOne({ _id: 'settings' }, { projection: { schemaVersion: 1 } });
  if (typeof settings?.schemaVersion !== 'number') throw new Error('the database has no settings.schemaVersion (not a migrated Project Planner database)');
  return settings.schemaVersion;
}

export async function migrationIds(db: Db): Promise<string[]> {
  const records = await db.collection<{ _id: string }>('migrations').find({ _id: { $ne: '__lock' } }, { projection: { _id: 1 } }).sort({ _id: 1 }).toArray();
  return records.map((record) => record._id);
}

export async function countsOf(db: Db): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const name of await collectionNames(db)) counts[name] = await db.collection(name).countDocuments({});
  return counts;
}

const sourceOf = (env: NodeJS.ProcessEnv): string => (env.NODE_ENV === 'development' || env.NODE_ENV === 'test' || env.NODE_ENV === 'production' ? env.NODE_ENV : 'unknown');

export async function describeDatabase(db: Db, env: NodeJS.ProcessEnv): Promise<Description> {
  const latest = await db.collection<{ _id: string }>('auditLog').find({}, { projection: { _id: 1 } }).sort({ at: -1, _id: -1 }).limit(1).next();
  return {
    database: db.databaseName,
    source: sourceOf(env),
    schemaVersion: await schemaVersionOf(db),
    migrations: await migrationIds(db),
    counts: await countsOf(db),
    latestAuditLogId: latest?._id ?? null,
  };
}

/** Every exported collection as of one moment (a snapshot session; the database is a replica set), without the secret fields (SEC-117). */
export async function exportDatabase(db: Db, env: NodeJS.ProcessEnv = {}): Promise<JsonExport> {
  const names = (await collectionNames(db)).filter((name) => !NOT_EXPORTED.includes(name));
  const schemaVersion = await schemaVersionOf(db);
  const session = db.client.startSession({ snapshot: true });
  try {
    const collections: JsonExport['collections'] = {};
    for (const name of names) {
      // OPS-340 omits the whole member (`totp`), not only the secret inside it
      const omit = [...new Set((SECRET_PATHS[name] ?? []).map((path) => path.split('/')[1] as string))];
      const projection = Object.fromEntries(omit.map((field) => [field, 0]));
      collections[name] = await db.collection(name).find({}, { session, projection }).sort({ _id: 1 }).toArray();
    }
    return { formatVersion: EXPORT_FORMAT_VERSION, schemaVersion, exportedAt: new Date().toISOString(), source: sourceOf(env), collections };
  } finally {
    await session.endSession();
  }
}

export const stringifyExport = (value: JsonExport): string => BSON.EJSON.stringify(value, { relaxed: true });

export function parseExport(text: string): JsonExport {
  const value = BSON.EJSON.parse(text, { relaxed: true }) as JsonExport;
  if (value?.formatVersion !== EXPORT_FORMAT_VERSION || typeof value.collections !== 'object' || value.collections === null) throw new Error('not a Project Planner JSON export');
  return value;
}

async function scratch(db: Db, action: 'check' | 'drop'): Promise<string> {
  if (!SCRATCH_NAME.test(db.databaseName)) throw new Error('refused: a scratch database name must start pp_drill_');
  if (action === 'drop') {
    await db.dropDatabase();
    return 'scratch database dropped';
  }
  if ((await collectionNames(db)).length > 0) throw new Error('refused: the scratch database is not empty');
  await db.collection<{ _id: number }>('probe').insertOne({ _id: 1 }); // proves the rights before anything is decrypted
  await db.dropDatabase();
  return 'scratch database is empty and writable';
}

export interface BackupDeps {
  open?: (env: NodeJS.ProcessEnv) => Promise<{ db: Db; close: () => Promise<void> }>;
  /** Writes text to standard output and resolves when it is flushed. */
  write: (text: string) => Promise<void>;
  err: (line: string) => void;
}

/** Returns the exit code: 0 done, 1 refused or failed, 2 bad usage. */
export async function runBackup(command: string, argv: readonly string[], env: NodeJS.ProcessEnv, deps: BackupDeps): Promise<number> {
  let action: 'check' | 'drop' | undefined;
  try {
    const { values } = parseArgs({ args: [...argv], options: { check: { type: 'boolean' }, drop: { type: 'boolean' } }, allowPositionals: false, strict: true });
    if (command === 'backup:scratch') {
      action = parseArguments(ScratchArguments, values);
    } else if (!NoArguments.safeParse(values).success) throw new Error(`${command} takes no options`);
  } catch (error) {
    deps.err(`pp: ${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    return 2;
  }
  let handle: { db: Db; close: () => Promise<void> } | undefined;
  try {
    try {
      handle = await (deps.open ?? openFromEnv)(env);
      await handle.db.command({ ping: 1 });
    } catch (error) {
      deps.err(`pp: ${command} FAILED: could not connect to the database (${error instanceof Error ? error.name : 'error'})`); // the driver's message names the host
      return 1;
    }
    if (action) await deps.write(`${await scratch(handle.db, action)}\n`);
    else if (command === 'export-json') await deps.write(stringifyExport(await exportDatabase(handle.db, env)));
    else await deps.write(`${JSON.stringify(await describeDatabase(handle.db, env))}\n`);
    return 0;
  } catch (error) {
    const code = (error as { codeName?: unknown }).codeName;
    deps.err(`pp: ${command} FAILED: ${typeof code === 'string' ? `the database answered ${code}` : error instanceof Error ? error.message : 'error'}`);
    return 1;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
