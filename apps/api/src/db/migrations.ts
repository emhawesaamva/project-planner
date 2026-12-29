// OPS-250..253, OPS-270, DM-570: the migrations runner. Scripts live in `apps/api/migrations/NNNN-<slug>.ts`, each
// exporting `id`, `description`, `up(ctx)` and, as a P1a addition (spec issue P1a-SI-8), an optional `schema(ctx)` for the
// idempotent DDL (validators, indexes) that cannot run inside a transaction. The runner takes a lock document, checks
// checksums of applied scripts, applies the pending ones in order, each in one transaction together with its
// `migrations` record and `settings.schemaVersion`, and never runs a `down`.
//
// OWN-D58 (2026-12-21): the 21 scripts 0001..0021 were squashed into one, `0021-baseline`, which builds a fresh database at schema version 21. A database
// that ran the old scripts (live) holds their 21 records: the runner accepts those records without a file or a checksum (they are history), records
// `0021-baseline` as applied without running it, and runs only what comes after. A database that ran some but not all of them is refused: it must first be
// brought to version 21 by a build from before the squash (commit 8223e5c).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ClientSession, Db } from 'mongodb';
import { MigrationSchema } from '@pp/schema';
import { applyValidators } from './setup.ts';

export const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));
const LOCK_ID = '__lock';
const LOCK_TTL_MS = 15 * 60 * 1000;
const FILE_PATTERN = /^(\d{4})-([a-z0-9]+(?:-[a-z0-9]+)*)\.(?:ts|js)$/;

/** OWN-D58: the script that replaced the 21 old ones, and its number (the schema version it builds). */
export const BASELINE_MIGRATION_ID = '0021-baseline';
export const BASELINE_MIGRATION_NUMBER = 21;
/** OWN-D58: the 21 scripts squashed into `0021-baseline` (closed list; it never grows). Their records stay in the live database as history. */
export const SQUASHED_MIGRATION_IDS: readonly string[] = Object.freeze([
  '0001-baseline', '0002-reference-data', '0003-projects', '0004-milestones-tasks', '0005-assignments-dependencies', '0006-baselines', '0007-briefings',
  '0008-baselines-stored-schedule', '0009-drop-plan-brief-notes', '0010-plan-brief-single-text', '0011-drop-milestone-dependency-text', '0012-remove-key-dates',
  '0013-installation-name', '0014-rank-not-unique', '0015-waits', '0016-audit-log-waits', '0017-drop-internal-notes', '0018-drop-milestone-fields',
  '0019-epic-and-in-progress', '0020-project-type', '0021-size-from-tasks',
]);
/** The last build that still carries the 21 scripts: a database part-way through them is upgraded with it first. */
export const LAST_UNSQUASHED_COMMIT = '8223e5c';

export interface MigrationContext {
  db: Db;
  /** The transaction of `up`; absent in `schema`, which runs outside it. */
  session: ClientSession;
  log: (message: string) => void;
  now: Date;
}

export interface MigrationModule {
  id: string;
  description: string;
  /** Idempotent DDL: validators and indexes. Runs before the transaction; safe to repeat after a failed attempt. */
  schema?: (ctx: { db: Db; log: (message: string) => void }) => Promise<void>;
  up: (ctx: MigrationContext) => Promise<void>;
}

export interface MigrationFile {
  id: string;
  number: number;
  path: string;
  checksum: string;
}

export class MigrationError extends Error {
  readonly reason: 'locked' | 'checksum' | 'missing_file' | 'order' | 'failed' | 'invalid' | 'squashed';
  constructor(reason: MigrationError['reason'], message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'MigrationError';
    this.reason = reason;
  }
}

const fileCache = new Map<string, MigrationFile[]>();

/** The scripts of a directory in order, with the sha256 of each file (OPS-250). Cached per directory for the process. */
export function listMigrationFiles(dir: string = DEFAULT_MIGRATIONS_DIR): MigrationFile[] {
  const cached = fileCache.get(dir);
  if (cached) return cached;
  const files: MigrationFile[] = [];
  for (const name of readdirSync(dir).sort()) {
    const match = FILE_PATTERN.exec(name);
    if (!match) continue;
    const path = join(dir, name);
    files.push({ id: name.replace(/\.(?:ts|js)$/, ''), number: Number(match[1]), path, checksum: createHash('sha256').update(readFileSync(path)).digest('hex') });
  }
  // The numbers run without gaps or repeats from the first script: 0021 (the squashed baseline, OWN-D58) in the real directory, 0001 in a directory of test scripts
  const first = files[0]?.number ?? 1;
  if (first !== 1 && first !== BASELINE_MIGRATION_NUMBER) throw new MigrationError('invalid', `migration numbers start at 0001 or at the baseline ${BASELINE_MIGRATION_ID}; found ${files[0]?.id}`);
  files.forEach((file, index) => {
    if (file.number !== first + index) throw new MigrationError('invalid', `migration numbers must run without gaps or repeats; found ${file.id} at position ${index + 1}`);
  });
  fileCache.set(dir, files);
  return files;
}

/** The schema version the code expects: the highest migration number (DM-570). */
export function expectedSchemaVersion(dir: string = DEFAULT_MIGRATIONS_DIR): number {
  return listMigrationFiles(dir).at(-1)?.number ?? 0;
}

export interface RunOptions {
  dir?: string;
  appVersion?: string;
  holder?: string;
  now?: () => Date;
  log?: (message: string) => void;
}

export interface RunResult {
  applied: string[];
  alreadyApplied: string[];
}

interface AppliedRecord {
  _id: string;
  checksum: string;
  status: string;
}

async function acquireLock(db: Db, holder: string, now: Date): Promise<void> {
  const migrations = db.collection<{ _id: string; at: Date; holder: string; expiresAt: Date }>('migrations');
  const lock = { _id: LOCK_ID, at: now, holder, expiresAt: new Date(now.getTime() + LOCK_TTL_MS) };
  try {
    await migrations.insertOne(lock);
    return;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  // A held lock is respected until it expires; an expired one is taken over atomically (OPS-251 (1)).
  const taken = await migrations.findOneAndUpdate({ _id: LOCK_ID, expiresAt: { $lte: now } }, { $set: { at: lock.at, holder, expiresAt: lock.expiresAt } });
  if (!taken) throw new MigrationError('locked', 'another migration run holds the lock');
}

async function releaseLock(db: Db, holder: string): Promise<void> {
  await db.collection<{ _id: string; holder: string }>('migrations').deleteOne({ _id: LOCK_ID, holder });
}

export async function runMigrations(db: Db, options: RunOptions = {}): Promise<RunResult> {
  const dir = options.dir ?? DEFAULT_MIGRATIONS_DIR;
  const log = options.log ?? (() => undefined);
  const now = options.now ?? (() => new Date());
  const holder = options.holder ?? `${hostname()}:${process.pid}`.slice(0, 100);
  const files = listMigrationFiles(dir);

  // The `migrations` collection and its validator come first so the lock document is itself validated.
  await applyValidators(db, { migrations: MigrationSchema });
  await acquireLock(db, holder, now());
  try {
    let records = await db.collection<AppliedRecord>('migrations').find({ _id: { $ne: LOCK_ID } }).sort({ _id: 1 }).toArray();
    // OWN-D58: the records of the squashed scripts are history; a database that has all 21 counts as having run the baseline
    const squashedBase = files[0]?.id === BASELINE_MIGRATION_ID;
    if (squashedBase) {
      const squashed = records.filter((record) => SQUASHED_MIGRATION_IDS.includes(record._id));
      const baseline = files[0] as MigrationFile;
      if (squashed.length > 0 && !records.some((record) => record._id === BASELINE_MIGRATION_ID)) {
        const missing = SQUASHED_MIGRATION_IDS.filter((id) => !squashed.some((record) => record._id === id));
        if (missing.length > 0) {
          throw new MigrationError('squashed', `this database ran ${squashed.length} of the 21 migrations squashed into ${BASELINE_MIGRATION_ID} (missing ${missing.join(', ')}): bring it to schema version ${BASELINE_MIGRATION_NUMBER} with a build from commit ${LAST_UNSQUASHED_COMMIT} first`);
        }
        await db.collection<AppliedRecord & { appliedAt: Date; appVersion: string; durationMs: number }>('migrations').insertOne(
          { _id: BASELINE_MIGRATION_ID, appliedAt: now(), appVersion: options.appVersion ?? '0.0.0', checksum: baseline.checksum, durationMs: 0, status: 'applied' },
        );
        log(`recorded ${BASELINE_MIGRATION_ID} as applied: this database ran the 21 migrations it squashes`);
        records = await db.collection<AppliedRecord>('migrations').find({ _id: { $ne: LOCK_ID } }).sort({ _id: 1 }).toArray();
      }
    }
    const appliedIds = new Set(records.map((record) => record._id));
    for (const record of records) {
      if (squashedBase && SQUASHED_MIGRATION_IDS.includes(record._id)) continue; // history: no file, no checksum
      const file = files.find((candidate) => candidate.id === record._id);
      if (!file) throw new MigrationError('missing_file', `migration ${record._id} is recorded as applied but its script is missing`);
      if (record.checksum !== file.checksum) throw new MigrationError('checksum', `migration ${record._id} changed after it was applied (checksum differs); applied scripts are immutable`);
    }
    // Applied scripts are a prefix of the sequence: an unapplied script older than an applied one is refused.
    const firstPending = files.findIndex((file) => !appliedIds.has(file.id));
    if (firstPending !== -1 && files.slice(firstPending).some((file) => appliedIds.has(file.id))) {
      throw new MigrationError('order', 'a pending migration is older than an applied one');
    }
    const pending = files.filter((file) => !appliedIds.has(file.id));
    const applied: string[] = [];
    for (const file of pending) {
      // eslint-disable-next-line pp/no-http-client -- a file of the migrations folder, listed above, by its file: URL; never a package or a remote module
      const module = (await import(pathToFileURL(file.path).href)) as MigrationModule;
      if (module.id !== file.id || typeof module.up !== 'function') throw new MigrationError('invalid', `${file.id}: the script must export id "${file.id}" and up()`);
      const started = Date.now();
      if (module.schema) await module.schema({ db, log });
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => {
          const at = now();
          await module.up({ db, session, log, now: at });
          await db.collection<AppliedRecord & { appliedAt: Date; appVersion: string; durationMs: number }>('migrations').insertOne(
            { _id: file.id, appliedAt: at, appVersion: options.appVersion ?? '0.0.0', checksum: file.checksum, durationMs: Date.now() - started, status: 'applied' },
            { session },
          );
          await db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { schemaVersion: file.number } }, { session });
        });
      } catch (error) {
        if (error instanceof MigrationError) throw error;
        throw new MigrationError('failed', `migration ${file.id} failed and was rolled back`, { cause: error });
      } finally {
        await session.endSession();
      }
      log(`applied ${file.id}`);
      applied.push(file.id);
    }
    return { applied, alreadyApplied: records.map((record) => record._id) };
  } finally {
    await releaseLock(db, holder);
  }
}
