// Owner 2026-12-30: the stored documents of a change set are read together, not one by one. A change set of 500 projects made some 2,000 calls to the database, one
// after the other, and each of them waits for its turn on a busy server. Nothing is written before the last of these reads, and a transaction sees one state of the
// plan, so a document stays what it was when it was read. One reader per attempt: a transaction that is repeated reads again.
import type { ClientSession, Db } from 'mongodb';
import type { AccessContext } from '../context.ts';
import type { StoredDoc } from './entity-def.ts';

export interface StoredDocs {
  /** Reads the documents with these ids that were not read yet, in one call. */
  read(collection: string, ids: Iterable<string>): Promise<void>;
  /** One document, from what was read or else from the database; null when it does not exist. */
  get(collection: string, id: string): Promise<StoredDoc | null>;
}

/** `_access`: whose change set it is (SEC-101). The core reads every document that a change set names and refuses by its own rules, as it did one by one. */
export function storedDocs(_access: AccessContext, db: Db, session: ClientSession): StoredDocs {
  const known = new Map<string, Map<string, StoredDoc | null>>();
  const of = (collection: string): Map<string, StoredDoc | null> => {
    const docs = known.get(collection) ?? new Map<string, StoredDoc | null>();
    known.set(collection, docs);
    return docs;
  };
  const read = async (collection: string, ids: Iterable<string>): Promise<void> => {
    const docs = of(collection);
    const missing = [...new Set(ids)].filter((id) => !docs.has(id));
    if (missing.length === 0) return;
    const found = (await db.collection(collection).find({ _id: { $in: missing as never[] } }, { session }).toArray()) as unknown as StoredDoc[];
    for (const id of missing) docs.set(id, null);
    for (const doc of found) docs.set(doc._id, doc);
  };
  return {
    read,
    async get(collection, id) {
      await read(collection, [id]);
      return of(collection).get(id) ?? null;
    },
  };
}

/** The rows by the value `of` gives, each list in the order of the rows. */
export function groupBy<T, K>(rows: Iterable<T>, of: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const group = groups.get(of(row));
    if (group) group.push(row);
    else groups.set(of(row), [row]);
  }
  return groups;
}
