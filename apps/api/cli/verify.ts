// `pp verify [--uri <uri>] [--manifest <file> ...]` (Part 8 OPS-700 (2), OPS-331): the read-only data-integrity command.
//   (4) every validator and every declared index (unique and TTL included) exists as generated from the schema package;
//   (5) referential checks: no milestone, task, assignment or dependency without an existing project, no task whose milestone
//       is missing or belongs to another project, every `version` an integer of at least 1, every `projects.key` unique, the milestones of
//       every project numbered 1 to N and its counter at N + 1 (OWN-D85);
//   (6) the plan read models run over the data without throwing and hold no NaN or infinite number.
// OPS-331 items 1-3 and 7-9 (R4-BACKUP) run only against a restored copy, that is with `--manifest`; without it they are printed as "not run (R4-BACKUP)".
//   --manifest <file>            the backup's manifest: items 2 and 3
//   --restore-exit <n> --restore-failed <n>   what mongorestore returned, and the documents it reported as failed: item 1
//   --export <file>              the same night's decrypted JSON export (a pipe is fine): item 7
//   --live-counts <file>         `pp backup:describe` of the live database, now: item 8
//   --started-at <epoch seconds> when the drill began: item 9
// deploy/backup/restore-drill.sh passes them. An item whose input is missing stays "not run" and says what it needs. The golden comparison of
// item 6 (seeded data equals the P5 worksheets) is asserted by the test suite on the synthetic fixture; it is not a runtime
// check, because a live database holds the owner's data, not the fixture.
//
// Read-only by construction: it issues find, aggregate, listCollections, listIndexes and the snapshot read of `loadPlanDocs`
// only (a test watches the command stream). It never runs a migration, `ensureIndexes` or `applyValidators`.
// Output: ids and counts only. No document text, no connection string, no credential is printed; the URI may carry one.
// `--uri` replaces PP_MONGODB_URI and the database name comes from PP_MONGODB_DB (default `pp_dev`, as the other commands).
// Exit code: 0 every check passed, 1 at least one failed (or the database could not be read), 2 bad usage.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { Db, IndexDescription } from 'mongodb';
import { ALL_INDEXES, VALIDATORS, buildValidator } from '@pp/schema';
import type { CollectionName } from '@pp/schema';
import type { ZodType } from 'zod';
import { VerifyArguments, parseArguments } from './arguments.ts';
import type { VerifyValues } from './arguments.ts';
import { indexMatchesDeclaration } from '../src/db/setup.ts';
import { createServices } from '../src/services/create-services.ts';
import type { Services } from '../src/services/services.ts';
import { systemPrincipal } from '../src/services/system-context.ts';
import { TTL_COLLECTIONS, countsOf, migrationIds, parseExport, schemaVersionOf } from './backup.ts';
import type { Description, JsonExport } from './backup.ts';
import { openFromEnv } from './open-db.ts';

export const USAGE = 'usage: pp verify [--uri <uri>] [--manifest <file> [--export <file>] [--live-counts <file>] [--restore-exit <n> --restore-failed <n>] [--started-at <epoch seconds>]]';

/** The inputs of the backup items; present only when a restored copy is being checked. */
export interface RestoreInput {
  manifest: Pick<Description, 'schemaVersion' | 'migrations' | 'counts'>;
  export?: JsonExport;
  live?: Pick<Description, 'counts'>;
  restore?: { exit: number; failed: number };
  startedAt?: number;
  now?: () => number;
}

export type CheckStatus = 'pass' | 'fail' | 'not-run';
export interface CheckResult {
  /** The OPS-331 item and what is checked, e.g. `(4) validators`. */
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface VerifyDeps {
  /** Opens the database. The default connects from the environment (the URI is never logged). */
  open?: (env: NodeJS.ProcessEnv, uri?: string) => Promise<{ db: Db; close: () => Promise<void> }>;
  /** Builds the services over the database; tests pass a fixed clock. */
  services?: (db: Db, env: NodeJS.ProcessEnv) => Services;
  out: (line: string) => void;
  err: (line: string) => void;
}

/** What waits for the backup slice: OPS-331 items 1-3 and 7-9. */
const BACKUP_ITEMS = [
  '(1) mongorestore exits 0 with no errors',
  '(2) migrations hold every manifest id and schemaVersion equals the manifest',
  '(3) collection counts against the manifest',
  '(7) every (collection, _id) of the same night\'s JSON export exists with version at least the exported one',
  '(8) counts per collection against the live database',
  '(9) elapsed time within the 240-minute budget',
] as const;

const sample = (ids: readonly unknown[], limit = 5): string => `${ids.slice(0, limit).map(String).join(', ')}${ids.length > limit ? ', ...' : ''}`;

/** Key-sorted JSON, so two documents compare equal whatever the member order the server returns. */
function canonical(value: unknown): string {
  const sort = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(sort);
    if (node !== null && typeof node === 'object') return Object.fromEntries(Object.entries(node as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, inner]) => [key, sort(inner)]));
    return node;
  };
  return JSON.stringify(sort(value));
}

/** Paths of every number in `value` that is NaN or infinite. Walks the object itself: JSON.stringify would turn NaN into null. */
export function nonFinitePaths(value: unknown, path = '$', seen = new Set<unknown>()): string[] {
  if (typeof value === 'number') return Number.isFinite(value) ? [] : [path];
  if (value === null || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);
  return Object.entries(value as Record<string, unknown>).flatMap(([key, inner]) => nonFinitePaths(inner, `${path}.${key}`, seen));
}

// ---- (4) validators and indexes -----------------------------------------------------------------------------------------

async function checkValidators(db: Db): Promise<CheckResult> {
  const infos = (await db.listCollections({}, { nameOnly: false }).toArray()) as { name: string; options?: { validator?: unknown; validationLevel?: string; validationAction?: string } }[];
  const byName = new Map(infos.map((info) => [info.name, info]));
  const problems: string[] = [];
  const entries = (Object.entries(VALIDATORS) as [CollectionName, ZodType | undefined][]).filter((entry): entry is [CollectionName, ZodType] => entry[1] !== undefined);
  for (const [name, schema] of entries) {
    const info = byName.get(name);
    if (!info) {
      problems.push(`${name}: collection missing`);
      continue;
    }
    const options = info.options ?? {};
    if (options.validator === undefined || Object.keys(options.validator as object).length === 0) problems.push(`${name}: no validator`);
    else if (canonical(options.validator) !== canonical(buildValidator(schema))) problems.push(`${name}: validator differs from the one generated from the schema`);
    if (options.validationLevel !== 'strict') problems.push(`${name}: validationLevel is ${String(options.validationLevel ?? 'unset')}, expected strict`);
    if (options.validationAction !== 'error') problems.push(`${name}: validationAction is ${String(options.validationAction ?? 'unset')}, expected error`);
  }
  return problems.length === 0
    ? { name: '(4) validators', status: 'pass', detail: `${entries.length} collections carry the generated validator (strict, error)` }
    : { name: '(4) validators', status: 'fail', detail: problems.join('; ') };
}

async function checkIndexes(db: Db): Promise<CheckResult> {
  const cache = new Map<string, IndexDescription[] | null>();
  const indexesOf = async (collection: string): Promise<IndexDescription[] | null> => {
    if (!cache.has(collection)) {
      const exists = (await db.listCollections({ name: collection }, { nameOnly: true }).toArray()).length > 0;
      cache.set(collection, exists ? ((await db.collection(collection).indexes()) as IndexDescription[]) : null);
    }
    return cache.get(collection) ?? null;
  };
  const problems: string[] = [];
  for (const declaration of ALL_INDEXES) {
    const label = `${declaration.collection}.${declaration.name}`;
    const found = (await indexesOf(declaration.collection))?.find((index) => index.name === declaration.name);
    if (!found) problems.push(`${label}: missing`);
    else if (!indexMatchesDeclaration(found, declaration)) problems.push(`${label}: definition differs from the declaration`);
    else if (found.expireAfterSeconds !== declaration.options.expireAfterSeconds) problems.push(`${label}: TTL is ${String(found.expireAfterSeconds ?? 'unset')}, expected ${String(declaration.options.expireAfterSeconds ?? 'unset')}`);
  }
  const ttl = ALL_INDEXES.filter((declaration) => declaration.options.expireAfterSeconds !== undefined).length;
  return problems.length === 0
    ? { name: '(4) indexes', status: 'pass', detail: `${ALL_INDEXES.length} declared indexes present, ${ALL_INDEXES.filter((d) => d.options.unique).length} unique and ${ttl} TTL included` }
    : { name: '(4) indexes', status: 'fail', detail: problems.join('; ') };
}

// ---- (5) referential checks ---------------------------------------------------------------------------------------------

const ID_CAP = 1000;

async function checkOrphans(db: Db): Promise<CheckResult> {
  const problems: string[] = [];
  for (const collection of ['milestones', 'tasks', 'assignments', 'dependencies', 'waits']) {
    // soft-deleted projects are still documents, so they count as existing
    const orphans = await db.collection(collection).aggregate<{ _id: string }>([
      { $lookup: { from: 'projects', localField: 'projectId', foreignField: '_id', as: 'project' } },
      { $match: { project: { $size: 0 } } },
      { $project: { _id: 1 } },
      { $limit: ID_CAP },
    ]).toArray();
    if (orphans.length > 0) problems.push(`${collection}: ${orphans.length}${orphans.length === ID_CAP ? '+' : ''} without an existing projectId (${sample(orphans.map((doc) => doc._id))})`);
  }
  return problems.length === 0
    ? { name: '(5) project references', status: 'pass', detail: 'no milestone, task, assignment or dependency lacks its project' }
    : { name: '(5) project references', status: 'fail', detail: problems.join('; ') };
}

async function checkTaskMilestones(db: Db): Promise<CheckResult> {
  const bad = await db.collection('tasks').aggregate<{ _id: string; missing: boolean }>([
    { $match: { milestoneId: { $type: 'string' } } },
    { $lookup: { from: 'milestones', localField: 'milestoneId', foreignField: '_id', as: 'milestone' } },
    { $addFields: { missing: { $eq: [{ $size: '$milestone' }, 0] } } },
    { $match: { $or: [{ missing: true }, { $expr: { $ne: [{ $arrayElemAt: ['$milestone.projectId', 0] }, '$projectId'] } }] } },
    { $project: { _id: 1, missing: 1 } },
    { $limit: ID_CAP },
  ]).toArray();
  if (bad.length === 0) return { name: '(5) task milestones', status: 'pass', detail: 'every task milestone exists in the task\'s own project' };
  const missing = bad.filter((doc) => doc.missing).length;
  return { name: '(5) task milestones', status: 'fail', detail: `${bad.length}${bad.length === ID_CAP ? '+' : ''} tasks (${missing} naming a missing milestone, ${bad.length - missing} naming another project's milestone): ${sample(bad.map((doc) => doc._id))}` };
}

/** Collections whose stored schema has a `version` member. */
const versioned = (): string[] =>
  (Object.entries(VALIDATORS) as [string, ZodType | undefined][])
    .filter(([, schema]) => schema !== undefined && typeof (schema as unknown as { shape?: Record<string, unknown> }).shape === 'object' && 'version' in ((schema as unknown as { shape: Record<string, unknown> }).shape))
    .map(([name]) => name);

async function checkVersions(db: Db): Promise<CheckResult> {
  const problems: string[] = [];
  const names = versioned();
  for (const collection of names) {
    // a number that is a whole value of at least 1 (int32, int64 or a whole double); a missing or other-typed version is a failure
    const bad = await db.collection(collection).aggregate<{ _id: string }>([
      { $match: { $expr: { $not: [{ $cond: [{ $isNumber: '$version' }, { $and: [{ $gte: ['$version', 1] }, { $eq: ['$version', { $trunc: ['$version', 0] }] }] }, false] }] } } },
      { $project: { _id: 1 } },
      { $limit: ID_CAP },
    ]).toArray();
    if (bad.length > 0) problems.push(`${collection}: ${bad.length}${bad.length === ID_CAP ? '+' : ''} with a version that is not an integer of at least 1 (${sample(bad.map((doc) => doc._id))})`);
  }
  return problems.length === 0
    ? { name: '(5) versions', status: 'pass', detail: `every version is an integer of at least 1 (${names.length} collections)` }
    : { name: '(5) versions', status: 'fail', detail: problems.join('; ') };
}

async function checkProjectKeys(db: Db): Promise<CheckResult> {
  const duplicated = await db.collection('projects').aggregate<{ _id: unknown; n: number }>([
    { $group: { _id: '$key', n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
    { $limit: ID_CAP },
  ]).toArray();
  return duplicated.length === 0
    ? { name: '(5) project keys', status: 'pass', detail: 'every projects.key is unique' }
    : { name: '(5) project keys', status: 'fail', detail: `${duplicated.length} keys are held by more than one project (${duplicated.reduce((sum, row) => sum + row.n, 0)} documents)` };
}

/** OWN-D85: 1 to N in each project, no gaps, no repeats, `nextMilestoneNumber` N + 1; a deadline has no number. Soft-deleted projects count: they can be restored. */
async function checkMilestoneNumbers(db: Db): Promise<CheckResult> {
  const numbers = new Map<string, unknown[]>();
  const bad = new Set<string>();
  for await (const row of db.collection('milestones').find({}, { projection: { projectId: 1, kind: 1, number: 1 } })) {
    const id = String(row.projectId);
    if (row.kind === 'milestone') numbers.set(id, [...(numbers.get(id) ?? []), row.number]);
    else if (row.number !== null) bad.add(id);
  }
  for await (const project of db.collection('projects').find({}, { projection: { nextMilestoneNumber: 1 } })) {
    const id = String(project._id);
    const held = new Set(numbers.get(id) ?? []);
    const count = numbers.get(id)?.length ?? 0;
    if (project.nextMilestoneNumber !== count + 1 || Array.from({ length: count }, (_, index) => index + 1).some((number) => !held.has(number))) bad.add(id);
  }
  return bad.size === 0
    ? { name: '(5) milestone numbers', status: 'pass', detail: 'the milestones of every project are numbered 1 to N' }
    : { name: '(5) milestone numbers', status: 'fail', detail: `${bad.size} project${bad.size === 1 ? '' : 's'} with milestones not numbered 1 to N, or a counter that is not N + 1 (${sample([...bad])})` };
}

// ---- (6) read models ----------------------------------------------------------------------------------------------------

const READ_MODELS = ['summary', 'load', 'dependencyTracker', 'scheduleNotes', 'health'] as const;

async function checkReadModels(db: Db, env: NodeJS.ProcessEnv, deps: VerifyDeps): Promise<CheckResult[]> {
  const services = (deps.services ?? ((handle) => createServices({ db: handle, config: { nodeEnv: 'production' } })))(db, env);
  const principal = systemPrincipal('cli');
  const today = await services.today();
  const ctx = { access: principal.access, actor: principal.actor, today, asOf: null, audience: 'internal' as const };
  const results: CheckResult[] = [];
  for (const model of READ_MODELS) {
    const name = `(6) plan.${model}`;
    try {
      const result = await services.plan[model](ctx, {});
      const bad = nonFinitePaths(result.data);
      results.push(bad.length === 0 ? { name, status: 'pass', detail: 'ran without throwing; no NaN or infinite number' } : { name, status: 'fail', detail: `${bad.length} non-finite numbers at ${sample(bad, 3)}` });
    } catch (error) {
      results.push({ name, status: 'fail', detail: `threw ${error instanceof Error ? error.name : 'an error'}${error instanceof Error && 'code' in error ? ` (${String((error as { code: unknown }).code)})` : ''}` });
    }
  }
  return results;
}

// ---- (1) to (3), (7) to (9): a restored copy against its backup ------------------------------------------------------------

const [ITEM_1, ITEM_2, ITEM_3, ITEM_7, ITEM_8, ITEM_9] = BACKUP_ITEMS;
/** OPS-331 (3): documents written between the manifest's count and the dump. */
const COUNT_SLACK = 50;
/** OPS-300, OPS-331 (9). */
const RTO_MINUTES = 240;
const PROVISIONING_MINUTES = 90;

function checkRestore({ exit, failed }: { exit: number; failed: number }): CheckResult {
  return { name: ITEM_1, status: exit === 0 && failed === 0 ? 'pass' : 'fail', detail: `exit ${exit}, ${failed} documents failed` };
}

async function checkManifestSchema(db: Db, manifest: RestoreInput['manifest']): Promise<CheckResult> {
  const held = new Set(await migrationIds(db));
  const missing = manifest.migrations.filter((id) => !held.has(id));
  const version = await schemaVersionOf(db);
  const ok = missing.length === 0 && manifest.migrations.length > 0 && version === manifest.schemaVersion;
  return { name: ITEM_2, status: ok ? 'pass' : 'fail', detail: `${manifest.migrations.length} ids in the manifest, ${missing.length} missing${missing.length > 0 ? ` (${sample(missing)})` : ''}; schemaVersion ${version}, manifest ${manifest.schemaVersion}` };
}

async function checkManifestCounts(db: Db, manifest: RestoreInput['manifest']): Promise<CheckResult> {
  const counts = await countsOf(db);
  const problems: string[] = [];
  for (const name of new Set([...Object.keys(manifest.counts), ...Object.keys(counts)])) {
    const expected = manifest.counts[name] ?? 0;
    const found = counts[name];
    if (found === undefined) problems.push(`${name}: collection missing`);
    // MongoDB deletes expired documents of a TTL collection by itself, so those have no lower bound
    else if ((found < expected && !TTL_COLLECTIONS.has(name)) || found > expected + COUNT_SLACK) problems.push(`${name}: ${found}, manifest ${expected}`);
  }
  return problems.length === 0
    ? { name: ITEM_3, status: 'pass', detail: `${Object.keys(manifest.counts).length} collections, each from the manifest count to ${COUNT_SLACK} more (no lower bound for the TTL collections)` }
    : { name: ITEM_3, status: 'fail', detail: problems.join('; ') };
}

async function checkExport(db: Db, exported: JsonExport): Promise<CheckResult> {
  const problems: string[] = [];
  let total = 0;
  let deleted = 0;
  for (const [name, docs] of Object.entries(exported.collections)) {
    const restored = new Map<unknown, unknown>();
    for await (const doc of db.collection(name).find({}, { projection: { version: 1 } })) restored.set(doc._id, doc.version);
    for (const doc of docs) {
      total += 1;
      if (!restored.has(doc._id)) {
        // deleted between the export and the dump: the restored audit log says so
        if (await db.collection('auditLog').findOne({ entityId: String(doc._id), action: 'delete' }, { projection: { _id: 1 } })) deleted += 1;
        else problems.push(`${name} ${String(doc._id)} missing`);
      } else if (typeof doc.version === 'number' && !(Number(restored.get(doc._id)) >= doc.version)) problems.push(`${name} ${String(doc._id)} older than exported`);
    }
  }
  return problems.length === 0 && total > 0
    ? { name: ITEM_7, status: 'pass', detail: `${total} exported documents checked, ${deleted} deleted since with an audit record` }
    : { name: ITEM_7, status: 'fail', detail: total === 0 ? 'the export holds no document' : `${problems.length} problems: ${sample(problems)}` };
}

async function checkLiveCounts(db: Db, live: Pick<Description, 'counts'>): Promise<CheckResult> {
  const counts = await countsOf(db);
  const differences = [...new Set([...Object.keys(counts), ...Object.keys(live.counts)])]
    .filter((name) => !TTL_COLLECTIONS.has(name) && counts[name] !== live.counts[name])
    .map((name) => `${name} ${counts[name] ?? 'absent'} restored, ${live.counts[name] ?? 'absent'} live`);
  // every change to the plan is audited, so a difference with no newer audit record is not explained by changes after the backup
  const explained = (live.counts.auditLog ?? 0) > (counts.auditLog ?? 0);
  if (differences.length === 0) return { name: ITEM_8, status: 'pass', detail: 'the same in every collection' };
  return { name: ITEM_8, status: explained ? 'pass' : 'fail', detail: `${differences.join('; ')}${explained ? ' (the live audit log is longer: changes after the backup)' : ' (the live audit log is not longer, so later changes do not explain this)'}` };
}

function checkElapsed(startedAt: number, now: number): CheckResult {
  const minutes = Math.ceil((now / 1000 - startedAt) / 60);
  return { name: ITEM_9, status: minutes >= 0 && minutes + PROVISIONING_MINUTES <= RTO_MINUTES ? 'pass' : 'fail', detail: `${minutes} min plus the ${PROVISIONING_MINUTES} min server allowance, limit ${RTO_MINUTES}` };
}

/** Runs every check; a check that cannot be read counts as a failure rather than aborting the report. */
export async function verifyDatabase(db: Db, env: NodeJS.ProcessEnv, deps: VerifyDeps, input?: RestoreInput): Promise<CheckResult[]> {
  const guard = async (name: string, run: () => Promise<CheckResult | CheckResult[]>): Promise<CheckResult[]> => {
    try {
      const result = await run();
      return Array.isArray(result) ? result : [result];
    } catch (error) {
      return [{ name, status: 'fail', detail: `could not be checked (${error instanceof Error ? error.name : 'error'})` }];
    }
  };
  const restoreChecks = async (given: RestoreInput): Promise<CheckResult[]> => {
    const notRun = (name: string, detail: string): CheckResult[] => [{ name, status: 'not-run', detail }];
    const { restore, export: exported, live, startedAt } = given;
    return [
      ...(restore ? [checkRestore(restore)] : notRun(ITEM_1, 'needs --restore-exit and --restore-failed')),
      ...(await guard(ITEM_2, () => checkManifestSchema(db, given.manifest))),
      ...(await guard(ITEM_3, () => checkManifestCounts(db, given.manifest))),
      ...(exported ? await guard(ITEM_7, () => checkExport(db, exported)) : notRun(ITEM_7, 'needs --export')),
      ...(live ? await guard(ITEM_8, () => checkLiveCounts(db, live)) : notRun(ITEM_8, 'needs --live-counts (only where the live database can be reached)')),
      ...(startedAt !== undefined ? [checkElapsed(startedAt, (given.now ?? Date.now)())] : notRun(ITEM_9, 'needs --started-at')),
    ];
  };
  return [
    ...(await guard('(4) validators', () => checkValidators(db))),
    ...(await guard('(4) indexes', () => checkIndexes(db))),
    ...(await guard('(5) project references', () => checkOrphans(db))),
    ...(await guard('(5) task milestones', () => checkTaskMilestones(db))),
    ...(await guard('(5) versions', () => checkVersions(db))),
    ...(await guard('(5) project keys', () => checkProjectKeys(db))),
    ...(await guard('(5) milestone numbers', () => checkMilestoneNumbers(db))),
    ...(await guard('(6) read models', () => checkReadModels(db, env, deps))),
    { name: '(6) golden parity', status: 'not-run', detail: 'the comparison with the P5 worksheets applies to the seeded fixture and is asserted by the test suite, not run on a live database' },
    ...(input ? await restoreChecks(input) : BACKUP_ITEMS.map((item): CheckResult => ({ name: item, status: 'not-run', detail: 'R4-BACKUP' }))),
  ];
}

/** Reads the inputs of the backup items; throws a message without file contents. */
function readRestoreInput(values: VerifyValues): RestoreInput | undefined {
  const others = (['export', 'live-counts', 'restore-exit', 'restore-failed', 'started-at'] as const).filter((name) => values[name] !== undefined);
  if (values.manifest === undefined) {
    if (others.length > 0) throw new Error(`--${others[0]} needs --manifest`);
    return undefined;
  }
  const read = <T>(name: 'manifest' | 'export' | 'live-counts', parse: (text: string) => T): T => {
    try {
      return parse(readFileSync(values[name] as string, 'utf8'));
    } catch {
      throw new Error(`the file given with --${name} cannot be read`);
    }
  };
  const isCounts = (value: unknown): boolean => typeof value === 'object' && value !== null && Object.values(value).every((count) => Number.isInteger(count));
  const manifest = read('manifest', JSON.parse) as RestoreInput['manifest'];
  if (!Number.isInteger(manifest?.schemaVersion) || !Array.isArray(manifest.migrations) || !isCounts(manifest.counts)) throw new Error('the file given with --manifest is not a backup manifest');
  const input: RestoreInput = { manifest };
  if (values.export !== undefined) input.export = read('export', parseExport);
  if (values['live-counts'] !== undefined) {
    const live = read('live-counts', JSON.parse) as Pick<Description, 'counts'>;
    if (!isCounts(live?.counts)) throw new Error('the file given with --live-counts holds no counts');
    input.live = live;
  }
  if ((values['restore-exit'] === undefined) !== (values['restore-failed'] === undefined)) throw new Error('--restore-exit and --restore-failed go together');
  if (values['restore-exit'] !== undefined) input.restore = { exit: values['restore-exit'], failed: values['restore-failed'] as number };
  if (values['started-at'] !== undefined) input.startedAt = values['started-at'];
  return input;
}

const LABEL: Record<CheckStatus, string> = { pass: 'PASS   ', fail: 'FAIL   ', 'not-run': 'NOT RUN' };

/** Returns the exit code: 0 every check passed, 1 a check failed or the database could not be read, 2 bad usage. */
export async function runVerify(argv: readonly string[], env: NodeJS.ProcessEnv, deps: VerifyDeps): Promise<number> {
  let uri: string | undefined;
  let input: RestoreInput | undefined;
  try {
    const text = { type: 'string' } as const;
    const { values: given } = parseArgs({ args: [...argv], options: { uri: text, manifest: text, export: text, 'live-counts': text, 'restore-exit': text, 'restore-failed': text, 'started-at': text }, allowPositionals: false, strict: true });
    const values = parseArguments(VerifyArguments, given);
    uri = values.uri;
    input = readRestoreInput(values);
  } catch (error) {
    deps.err(`pp: ${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    return 2;
  }

  const open = deps.open ?? openFromEnv;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(env, uri);
    await handle.db.command({ ping: 1 });
  } catch (error) {
    // the driver's message names the host; the class of the failure is enough here
    deps.err(`pp: verify FAILED: could not connect to the database (${error instanceof Error ? error.name : 'error'})`);
    await handle?.close().catch(() => undefined);
    return 1;
  }
  try {
    deps.out(`pp verify (read-only), database ${handle.db.databaseName}`);
    const results = await verifyDatabase(handle.db, env, deps, input);
    for (const result of results) deps.out(`${LABEL[result.status]} ${result.name}${result.status === 'not-run' && result.detail === 'R4-BACKUP' ? ' (R4-BACKUP)' : `: ${result.detail}`}`);
    const failed = results.filter((result) => result.status === 'fail').length;
    const passed = results.filter((result) => result.status === 'pass').length;
    const skipped = results.filter((result) => result.status === 'not-run').length;
    deps.out(`pp verify: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed, ${skipped} not run)`);
    return failed === 0 ? 0 : 1;
  } finally {
    await handle.close();
  }
}
