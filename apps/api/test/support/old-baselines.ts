// OWN-D121: the baselines are removed and migration 0027 drops their collection, but a restored older database still holds it, and the applied migrations 0023 to 0026 still go
// over it. The tests put such a collection back by hand: synthetic snapshots, the old indexes, and a validator that refuses what those migrations write until they relax it.
import type { Db } from 'mongodb';

export const OLD_BASELINE_TEXT = 'SENTINEL-baseline';
const id = (digit: number): string => `bas_01JD5K8Q2M7R4T9W3XAB6C0DE${digit}`;

export const oldBaseline = (digit = 0): Record<string, unknown> & { _id: string } => {
  const at = new Date('2026-12-01T09:00:00.000Z');
  return {
    _id: id(digit), version: 1, createdAt: at, createdBy: 'usr_owner', updatedAt: at, updatedBy: 'usr_owner', name: `${OLD_BASELINE_TEXT} ${digit}`, note: null, takenAt: at, takenBy: 'usr_owner', containsRestricted: false,
    plan: { schemaVersion: 1, takenOn: '2026-12-01', settings: { loadBands: [0.75, 1, 1.25, 1.5] }, projects: [{ _id: 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF', key: 'alpha', tasks: [{ _id: 'tsk_01JD5K8Q2M7R4T9W3XAB6C0DEF', name: 'One', basis: OLD_BASELINE_TEXT }] }] },
  };
};

/** Makes the old collection with two baselines; `basis` is required in a task of a snapshot, as every build before 0026 had it. */
export async function putOldBaselines(db: Db, options: { basis?: boolean } = {}): Promise<void> {
  const withBasis = options.basis ?? true;
  const task = { bsonType: 'object', required: withBasis ? ['_id', 'name', 'basis'] : ['_id', 'name'] };
  const project = { bsonType: 'object', required: ['_id', 'tasks'], properties: { tasks: { bsonType: 'array', items: task } } };
  const plan = { bsonType: 'object', required: ['projects'], properties: { projects: { bsonType: 'array', items: project } } };
  await db.createCollection('baselines', { validator: { $jsonSchema: { bsonType: 'object', required: ['_id', 'name', 'plan'], properties: { plan } } }, validationLevel: 'strict', validationAction: 'error' });
  await db.collection('baselines').createIndex({ name: 1 }, { name: 'baselines_name_unique_ci', unique: true, collation: { locale: 'en', strength: 2 } });
  await db.collection('baselines').createIndex({ takenAt: -1 }, { name: 'baselines_takenAt' });
  const docs = [oldBaseline(0), oldBaseline(1)];
  if (!withBasis) for (const doc of docs) for (const entry of (doc.plan as { projects: { tasks: Record<string, unknown>[] }[] }).projects) for (const row of entry.tasks) delete row.basis;
  await db.collection('baselines').insertMany(docs as never[]);
}

export const hasCollection = async (db: Db, name: string): Promise<boolean> => (await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;
