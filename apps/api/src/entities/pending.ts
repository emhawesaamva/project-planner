// OWN-D175: reads of the plan as the change set leaves it. A document the set holds counts as the set leaves it (a create, a restore, a delete, a link that is taken off);
// every other one as it is stored. An undo needs this most: it restores a record and what points at it in one change set.
import type { Document, Filter } from 'mongodb';
import type { CheckArgs } from '../services/changes/entity-def.ts';
import { groupBy } from '../services/changes/stored.ts';

type Args = Pick<CheckArgs, 'access' | 'db' | 'session' | 'pendingOf'>;
/** With `once` the reads are shared by the records of the change set (owner 2026-12-30): the first one that asks reads for `all` of them. */
type SharedArgs = Args & Pick<CheckArgs, 'once'>;

/** The documents of `entity` with these ids, by id; one that does not exist, or that the change set removes, is left out. */
export async function docsAfter(args: Args, entity: string, ids: readonly string[], projection: Record<string, 1>): Promise<Map<string, Document>> {
  const pending = args.pendingOf(entity);
  const found = new Map<string, Document>();
  const stored = ids.filter((id) => !pending.has(id));
  if (stored.length > 0) for (const doc of await args.db.collection(entity).find({ _id: { $in: stored as never[] } }, { session: args.session, projection }).toArray()) found.set(String(doc._id), doc);
  for (const id of ids) {
    const doc = pending.get(id);
    if (doc) found.set(id, doc as unknown as Document);
  }
  return found;
}

/** `docsAfter` for one of the ids that the records of the change set name (`all`), read together. */
export async function docAfter(args: SharedArgs, entity: string, id: string, all: () => Iterable<string>, projection: Record<string, 1>): Promise<Document | null> {
  const pending = args.pendingOf(entity);
  if (pending.has(id)) return (pending.get(id) as Document | null | undefined) ?? null;
  const read = async (ids: Set<string>) => ({ ids, docs: await docsAfter(args, entity, [...ids], projection) });
  const shared = await args.once(`${entity} ${Object.keys(projection).join(' ')}`, () => read(new Set([id, ...all()])));
  return (shared.ids.has(id) ? shared : await read(new Set([id]))).docs.get(id) ?? null;
}

/** The stored documents of `entity` whose `member` is `id`, without the ones the change set holds; read together for `all` ids that its records ask for. */
export async function storedOf(args: SharedArgs, entity: string, member: string, id: string, all: () => Iterable<string>, projection: Record<string, 1>, filter: Filter<Document> = {}): Promise<Document[]> {
  const read = async (ids: Set<string>) => {
    const pending = args.pendingOf(entity);
    const found = await args.db.collection(entity).find({ ...filter, [member]: { $in: [...ids] } }, { session: args.session, projection: { ...projection, [member]: 1 } }).toArray();
    const valueOf = (row: Document): unknown => member.split('.').reduce<unknown>((at, key) => (at as Document | null | undefined)?.[key], row);
    return { ids, rows: groupBy(found.filter((row) => !pending.has(String(row._id))), valueOf) };
  };
  const shared = await args.once(`${entity} by ${member} ${JSON.stringify([projection, filter])}`, () => read(new Set([id, ...all()])));
  return (shared.ids.has(id) ? shared : await read(new Set([id]))).rows.get(id) ?? [];
}

/** What refers to `id`: the documents of `entity` whose `member` holds it (alone or in a list), at most `limit` of them (0: all), and their number. */
export async function holdersAfter(args: Args, entity: string, member: string, id: string, limit = 0): Promise<{ docs: Document[]; count: number }> {
  const pending = args.pendingOf(entity);
  const held = [...pending.values()].filter((doc) => doc !== null && (Array.isArray(doc[member]) ? (doc[member] as unknown[]).includes(id) : doc[member] === id)) as unknown as Document[];
  const filter: Filter<Document> = { [member]: id, _id: { $nin: [...pending.keys()] as never[] } };
  const collection = args.db.collection(entity);
  const stored = await collection.find(filter, { session: args.session, limit }).toArray();
  return { docs: limit === 0 ? [...stored, ...held] : [...stored, ...held].slice(0, limit), count: held.length + (limit === 0 || stored.length < limit ? stored.length : await collection.countDocuments(filter, { session: args.session })) };
}
