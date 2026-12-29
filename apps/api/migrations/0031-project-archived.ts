// 0031 (OWN-D148, 2026-12-28): a project gets `archived`, a boolean. An archived project is out of the plan and of every screen but Settings, Projects.
//  - schema(): re-applies the validator of `projects` from the final set `VALIDATORS`; the strict validator now requires the member, so a database whose
//    projects lack it would refuse every project write until up() has run (both happen in the same deploy).
//  - up(): sets `archived: false` on every project that lacks the member, soft-deleted ones included. Nothing is archived by the migration, and nothing is
//    removed or deleted: it only adds the member. No `version`, `updatedAt` or audit write (a schema migration, not a user change). Idempotent: the filter
//    matches only documents without the member, so a second run changes nothing and a project archived meanwhile stays archived. On a fresh database
//    (0021-baseline builds the current shapes, no project exists yet) it changes nothing.
//  - Left alone: `auditLog`, `changeSets`, `changeFeed` and `idempotencyKeys` (history). A project is never removed from its collection (a delete is a soft
//    delete), so undo and redo never rebuild a project from an older whole-document image that lacks the member.
import { VALIDATORS } from '@pp/schema';
import { applyValidators } from '../src/db/setup.ts';
import type { MigrationModule } from '../src/db/migrations.ts';

const migration: MigrationModule = {
  id: '0031-project-archived',
  description: 'projects: the member archived (false) added to every project; projects validator re-applied (OWN-D148)',

  async schema({ db, log }) {
    const { projects } = VALIDATORS;
    if (!projects) throw new Error('0031: the projects schema is missing from VALIDATORS');
    await applyValidators(db, { projects });
    log('validators re-applied (OWN-D148): projects');
  },

  async up({ db, session, log }) {
    const result = await db.collection('projects').updateMany({ archived: { $exists: false } }, { $set: { archived: false } }, { session });
    log(`projects: archived set to false on ${result.modifiedCount} document(s)`);
  },
};

export const { id, description, schema, up } = migration;
