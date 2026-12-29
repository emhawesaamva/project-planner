// 0027 (OWN-D120 and OWN-D121, 2026-12-26): the briefings and the baselines are removed from the product, and their collections are dropped.
//  - schema(): drops the collections `briefings` and `baselines` with their documents, validators and indexes (a drop cannot run inside the transaction of `up`), and re-applies the validator of `auditLog`
//      from the final set `VALIDATORS`: it keeps accepting both names as entity types that nothing writes any more.
//  - up(): nothing; the runner records the migration and the schema version.
//  - Left alone: the history. `auditLog` (with the text of briefings, and the whole snapshot of a baseline that was taken or deleted), `changeSets` and `changeFeed` stay as they are and can be read; undo and redo leave the operations on a
//      briefing out (`RETIRED_ENTITY_TYPES`). A stored answer (`idempotencyKeys`) expires within 24 hours.
//  - Idempotent: a collection that is not there is not dropped again.
import { VALIDATORS } from '@pp/schema';
import { applyValidators } from '../src/db/setup.ts';
import type { MigrationModule } from '../src/db/migrations.ts';

const DROPPED = ['briefings', 'baselines'] as const;

const migration: MigrationModule = {
  id: '0027-drop-briefings-and-baselines',
  description: 'briefings and baselines: collections dropped; auditLog validator re-applied (OWN-D120, OWN-D121)',

  async schema({ db, log }) {
    const { auditLog } = VALIDATORS;
    if (!auditLog) throw new Error('0027: the auditLog schema is missing from VALIDATORS');
    await applyValidators(db, { auditLog });
    log('validators re-applied (OWN-D120, OWN-D121): auditLog');
    for (const name of DROPPED) {
      if ((await db.listCollections({ name }, { nameOnly: true }).toArray()).length === 0) continue;
      const documents = await db.collection(name).countDocuments({});
      await db.collection(name).drop();
      log(`collection dropped: ${name} (${documents} documents)`); // a count only: the text is never logged
    }
  },

  async up() {
    // the drop is DDL and ran in `schema`
  },
};

export const { id, description, schema, up } = migration;
