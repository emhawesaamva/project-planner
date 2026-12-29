// OPS-209, OPS-251 (6): `/readyz` is ok when the database answers on a primary, `settings.schemaVersion` equals the version
// the code expects and no migration is pending. It never reports a detail; the caller answers `{"status":"fail"}`.
import type { Db } from 'mongodb';
import { DEFAULT_MIGRATIONS_DIR, expectedSchemaVersion, listMigrationFiles } from './migrations.ts';

export async function readiness(db: Db, dir: string = DEFAULT_MIGRATIONS_DIR): Promise<boolean> {
  try {
    const hello = await db.admin().command({ hello: 1 });
    if (hello.isWritablePrimary !== true) return false;
    const settings = await db.collection<{ _id: string; schemaVersion?: number }>('settings').findOne({ _id: 'settings' }, { projection: { schemaVersion: 1 } });
    // Behind and ahead both fail (OPS-251 (6)).
    if (settings?.schemaVersion !== expectedSchemaVersion(dir)) return false;
    const applied = new Set((await db.collection<{ _id: string; status: string }>('migrations').find({ _id: { $ne: '__lock' }, status: 'applied' }, { projection: { _id: 1 } }).toArray()).map((record) => record._id));
    return listMigrationFiles(dir).every((file) => applied.has(file.id));
  } catch {
    return false;
  }
}
