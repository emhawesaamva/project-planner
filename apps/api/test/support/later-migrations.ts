// What a migration test of an older script expects of the scripts written after it: they run too, and they set the schema version. `p01/migrations.test.ts` names every script.
import { listMigrationFiles } from '../../src/db/migrations.ts';

/** The ids of the scripts after `id`, in order. */
export function migrationsAfter(id: string): string[] {
  const ids = listMigrationFiles().map((file) => file.id);
  const at = ids.indexOf(id);
  if (at === -1) throw new Error(`no migration ${id}`);
  return ids.slice(at + 1);
}

/** The schema version after every script has run. */
export const latestSchemaVersion = (): number => listMigrationFiles().at(-1)?.number ?? 0;
