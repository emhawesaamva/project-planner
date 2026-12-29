// OWN-D175: reads of the plan as the change set leaves it. A document the set holds counts as the set leaves it (a create, a restore, a delete, a link that is taken off);
// every other one as it is stored. An undo needs this most: it restores a record and what points at it in one change set.
import type { Document, Filter } from 'mongodb';
import type { CheckArgs } from '../services/changes/entity-def.ts';

type Args = Pick<CheckArgs, 'access' | 'db' | 'session' | 'pendingOf'>;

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

/** What refers to `id`: the documents of `entity` whose `member` holds it (alone or in a list), at most `limit` of them (0: all), and their number. */
export async function holdersAfter(args: Args, entity: string, member: string, id: string, limit = 0): Promise<{ docs: Document[]; count: number }> {
  const pending = args.pendingOf(entity);
  const held = [...pending.values()].filter((doc) => doc !== null && (Array.isArray(doc[member]) ? (doc[member] as unknown[]).includes(id) : doc[member] === id)) as unknown as Document[];
  const filter: Filter<Document> = { [member]: id, _id: { $nin: [...pending.keys()] as never[] } };
  const collection = args.db.collection(entity);
  const stored = await collection.find(filter, { session: args.session, limit }).toArray();
  return { docs: limit === 0 ? [...stored, ...held] : [...stored, ...held].slice(0, limit), count: held.length + (limit === 0 || stored.length < limit ? stored.length : await collection.countDocuments(filter, { session: args.session })) };
}
