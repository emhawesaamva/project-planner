// 0022 (OWN-D59, 2026-12-21): people get `company`, a free-text single line (null when not set), shown on the Team page and set through the API or the connector.
//  - schema(): re-applies the `people` validator (only that collection) from the final set `VALIDATORS`; the strict validator now requires the member, so a database
//    whose people lack it would refuse every person write until up() has run (both happen in the same deploy).
//  - up(): sets `company: null` on every person that lacks the member, soft-deleted ones included. No `version`, `updatedAt` or audit write (a schema migration,
//    not a user change). Idempotent: the filter matches only documents without the member. On a fresh database (0021-baseline builds the current shapes, no person
//    exists yet) it changes nothing.
//  - Left alone: `auditLog` and `changeSets` (history), `baselines` (a snapshot keeps only a person's name, kind, active, colour and capacity).
import { VALIDATORS } from '@pp/schema';
import { applyValidators } from '../src/db/setup.ts';
import type { MigrationModule } from '../src/db/migrations.ts';

const migration: MigrationModule = {
  id: '0022-person-company',
  description: 'people: the member company (null) added to every person; people validator re-applied (OWN-D59)',

  async schema({ db, log }) {
    const people = VALIDATORS.people;
    if (!people) throw new Error('0022: the people schema is missing from VALIDATORS');
    await applyValidators(db, { people });
    log('validators re-applied (OWN-D59): people');
  },

  async up({ db, session, log }) {
    const result = await db.collection('people').updateMany({ company: { $exists: false } }, { $set: { company: null } }, { session });
    log(`people: company set to null on ${result.modifiedCount} document(s)`);
  },
};

export const { id, description, schema, up } = migration;
