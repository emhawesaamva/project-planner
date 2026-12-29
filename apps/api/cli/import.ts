// `pp import-json <file>|-` (OPS-340, OPS-341; R4-BACKUP, OWN-D133): loads an export of `pp export-json` into an EMPTY database, the second way back besides the
// dump. `-` reads standard input, so `age -d ... | pp import-json -` puts no decrypted data on a disk. The connection comes from the environment only, and here
// it has no default: PP_MONGODB_URI and PP_MONGODB_DB must be set. In order:
//   1. the whole input is read and checked before the database is opened: a whole export of this format, made at the schema version of this build;
//   2. a database with a document in any collection is refused, and nothing is changed;
//   3. the migrations run, which makes the collections, validators, indexes and `migrations` records; the few documents they make are removed;
//   4. every document goes in as it was exported (ids, versions, dates), `settings` last, so that /readyz fails while a load is unfinished;
//   5. the database is exported again and compared with the input, document by document.
// A failure after step 2 removes what was made, so the command can be repeated.
// On a Mac only an export of synthetic data is accepted: a production copy is never kept there (OWN-D118, GR-16).
// Messages hold collection names, ids, counts and error codes: never document text, a value or the connection. JSON and duplicate-key errors quote the data, so
// their own words are not shown.
// Exit code: 0 loaded and equal; 1 refused or failed; 2 bad usage.
import { readFile } from 'node:fs/promises';
import type { Db, Document } from 'mongodb';
import { SECRET_PATHS, VALIDATORS, buildValidator } from '@pp/schema';
import { MigrationError, expectedSchemaVersion, runMigrations } from '../src/db/migrations.ts';
import { applyValidators, ensureIndexes } from '../src/db/setup.ts';
import { NOT_EXPORTED, collectionNames, exportDatabase, parseExport, stringifyExport } from './backup.ts';
import type { JsonExport } from './backup.ts';
import { ImportArguments, parseArguments } from './arguments.ts';
import { openFromEnv } from './open-db.ts';

export const USAGE = 'usage: pp import-json <file>|-';

/** What the export leaves out (SEC-117), as an account with no way to sign in has it. It replaces whatever the input says: an import never makes a credential. */
export const BLANK_SECRETS: Readonly<Record<string, Document>> = { users: { passwordHash: null, totp: null, recoveryCodes: [] } };

/** The collections every export of this build holds, empty ones included. */
export const EXPORTED: readonly string[] = Object.keys(VALIDATORS).filter((name) => !NOT_EXPORTED.includes(name));

const BATCH = 500;

export interface ImportDeps {
  open?: (env: NodeJS.ProcessEnv) => Promise<{ db: Db; close: () => Promise<void> }>;
  readStdin: () => Promise<string>;
  platform?: NodeJS.Platform;
  out: (line: string) => void;
  err: (line: string) => void;
}

/** A refusal or failure whose message is safe to show. */
class ImportError extends Error {}

/** The class of a database error; its message can quote a document. */
const codeOf = (error: unknown): string => {
  const { codeName, code } = error as { codeName?: unknown; code?: unknown };
  return typeof codeName === 'string' ? codeName : typeof code === 'number' ? `error ${code}` : error instanceof Error ? error.name : 'an error';
};

/** Throws unless `text` is a whole export that this build can load. */
export function readExport(text: string): JsonExport {
  let input: JsonExport;
  try {
    input = parseExport(text);
  } catch {
    throw new ImportError(text.trim() === '' ? 'refused: the input is empty (was it decrypted?)' : 'refused: the input is not a whole export of `pp export-json` in the format this build reads');
  }
  const expected = expectedSchemaVersion();
  if (input.schemaVersion !== expected) {
    const made = Number.isInteger(input.schemaVersion) ? String(input.schemaVersion) : 'unknown';
    throw new ImportError(`refused: the export has schema version ${made} and this build has ${expected}. Check out the release that made the backup (deploy/README.md, "Recovery"), import with it, and upgrade afterwards`);
  }
  const names = Object.keys(input.collections);
  for (const name of names) {
    if (NOT_EXPORTED.includes(name) || !/^[A-Za-z][A-Za-z0-9_]{0,99}$/.test(name) || name.startsWith('system')) throw new ImportError('refused: the export names a collection that an export never holds');
    const docs: unknown = input.collections[name];
    if (!Array.isArray(docs) || docs.some((doc) => typeof doc !== 'object' || doc === null || (doc as Document)._id === undefined)) throw new ImportError(`refused: the export is damaged: ${name} is not a list of documents with ids`);
    if (new Set(docs.map((doc) => stringifyExport((doc as Document)._id as never))).size !== docs.length) throw new ImportError(`refused: the export is damaged: ${name} holds an id twice`);
  }
  const missing = EXPORTED.filter((name) => !names.includes(name));
  if (missing.length > 0) throw new ImportError(`refused: the export is not whole: ${missing.join(', ')} missing`);
  if (input.collections.settings?.length !== 1) throw new ImportError('refused: the export does not hold the one settings document');
  return input;
}

async function assertEmpty(db: Db): Promise<void> {
  const held: string[] = [];
  for (const name of await collectionNames(db)) if (await db.collection(name).findOne({}, { projection: { _id: 1 } })) held.push(name);
  if (held.length > 0) throw new ImportError(`refused: the database ${db.databaseName} is not empty (documents in ${held.join(', ')}). An import goes into an empty database only; nothing was changed`);
}

async function load(db: Db, input: JsonExport, note: (line: string) => void): Promise<number> {
  await runMigrations(db);
  for (const name of await collectionNames(db)) if (name !== 'migrations') await db.collection(name).deleteMany({});

  let total = 0;
  const names = Object.keys(input.collections).sort((a, b) => Number(a === 'settings') - Number(b === 'settings') || a.localeCompare(b));
  for (const name of names) {
    const docs = (input.collections[name] ?? []).map((doc) => ({ ...doc, ...BLANK_SECRETS[name] }));
    if (!(name in VALIDATORS)) {
      note(`${name} is not a collection of this build; its ${docs.length} documents are loaded without a validator`);
      if (docs.length === 0) await db.createCollection(name);
    }
    try {
      // The data is put back as it was, also a document that an older release wrote and today's validator would refuse; those are named below. The validator is
      // off for the load and `applyValidators` sets it again: the migrations need that right (collMod) too, while bypassing it is a right of its own.
      if (name in VALIDATORS) await db.command({ collMod: name, validationLevel: 'off' });
      for (let at = 0; at < docs.length; at += BATCH) await db.collection(name).insertMany(docs.slice(at, at + BATCH));
    } catch (error) {
      throw new ImportError(`${name} could not be loaded: the database answered ${codeOf(error)}`);
    }
    total += docs.length;
  }
  await applyValidators(db);
  await ensureIndexes(db);

  for (const [name, schema] of Object.entries(VALIDATORS)) {
    const refused = await db.collection(name).find({ $nor: [buildValidator(schema)] }, { projection: { _id: 1 } }).limit(6).toArray();
    if (refused.length > 0) note(`${name} holds documents that today's validator would refuse (${refused.slice(0, 5).map((doc) => String(doc._id)).join(', ')}${refused.length > 5 ? ', ...' : ''}); they are loaded as they were`);
  }

  const { collections } = await exportDatabase(db);
  const sorted = (docs: Document[]): string[] => docs.map((doc) => stringifyExport(doc as never)).sort();
  for (const name of new Set([...names, ...Object.keys(collections)])) {
    // an input made by hand could hold a secret member; it is not loaded, so it is not compared either
    const secret = Object.keys(BLANK_SECRETS[name] ?? {});
    const given = (input.collections[name] ?? []).map((doc) => Object.fromEntries(Object.entries(doc).filter(([key]) => !secret.includes(key))));
    if (JSON.stringify(sorted(collections[name] ?? [])) !== JSON.stringify(sorted(given))) throw new ImportError(`${name} is not equal to the export after the load`);
  }
  return total;
}

/** Returns the exit code: 0 loaded and equal, 1 refused or failed, 2 bad usage. */
export async function runImport(argv: readonly string[], env: NodeJS.ProcessEnv, deps: ImportDeps): Promise<number> {
  const usage = (message: string): number => {
    deps.err(`pp: ${message}\n${USAGE}`);
    return 2;
  };
  // what was typed is not repeated: it could be a key or a connection string
  let source: string;
  try {
    source = parseArguments(ImportArguments, [...argv]);
  } catch (error) {
    return usage((error as Error).message);
  }
  if (!env.PP_MONGODB_URI || !env.PP_MONGODB_DB) return usage('import-json needs PP_MONGODB_URI and PP_MONGODB_DB in the environment: it has no default database');

  let handle: { db: Db; close: () => Promise<void> } | undefined;
  let started = false;
  try {
    let text: string;
    try {
      text = source === '-' ? await deps.readStdin() : await readFile(source, 'utf8');
    } catch {
      throw new ImportError('the input cannot be read');
    }
    const input = readExport(text);
    if ((deps.platform ?? process.platform) === 'darwin' && input.source !== 'test' && input.source !== 'development') {
      throw new ImportError(`refused: the export holds production data (source: ${input.source === 'production' ? 'production' : 'unknown'}), and on a Mac such a copy is never kept (OWN-D118). Import it on the server that is being rebuilt (deploy/README.md, "Recovery")`);
    }
    try {
      handle = await (deps.open ?? openFromEnv)(env);
      await handle.db.command({ ping: 1 });
    } catch (error) {
      throw new ImportError(`could not connect to the database (${error instanceof Error ? error.name : 'error'})`); // the driver's message names the host
    }
    const { db } = handle;
    await assertEmpty(db);
    started = true;
    const total = await load(db, input, (line) => deps.err(`pp: NOTE: ${line}`));
    deps.out(`pp import-json: PASS: ${total} documents in ${Object.keys(input.collections).length} collections are in ${db.databaseName}, each equal to the export of ${String(input.exportedAt)} (schema version ${input.schemaVersion})`);
    deps.out(`pp import-json: an export does not hold ${NOT_EXPORTED.join(', ')}, nor ${Object.entries(SECRET_PATHS).filter(([name]) => name in BLANK_SECRETS).flatMap(([name, paths]) => paths.map((path) => `${name}.${path.split('/')[1]}`)).join(', ')}: everybody signs in again, and the migrations were recorded anew`);
    return 0;
  } catch (error) {
    let after = '';
    if (started && handle) {
      const { db } = handle;
      try {
        for (const name of await collectionNames(db)) await db.collection(name).drop();
        after = '; what was loaded is removed, so the database is empty again';
      } catch {
        after = `; the database ${db.databaseName} is INCOMPLETE and could not be emptied: drop it before you try again, and do not start the application on it`;
      }
    }
    deps.err(`pp: import-json FAILED: ${error instanceof ImportError || error instanceof MigrationError ? error.message : `the database answered ${codeOf(error)}`}${after}`);
    return 1;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
