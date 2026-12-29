// 0024 (OWN-D73, 2026-12-22): a person's `kind` gains the value `project-manager`.
//  - schema(): re-applies the validators of `people` and `baselines` (a snapshot keeps each person's kind) from the final set `VALIDATORS`. They accept one more value and
//    refuse nothing they accepted before. Until this has run, the database refuses a person of the new kind and a baseline that holds one.
//  - up(): changes no document. Nobody becomes a project manager here: the owner sets the kind through the API or the connector. The runner sets the schema version.
//  - Left alone: `auditLog` and `changeSets` (their validators hold no person kind), `settings`.
import { VALIDATORS } from '@pp/schema';
import { applyValidators } from '../src/db/setup.ts';
import type { MigrationModule } from '../src/db/migrations.ts';

const migration: MigrationModule = {
  id: '0024-person-kind-project-manager',
  description: 'people: kind accepts project-manager; people and baselines validators re-applied (OWN-D73)',

  async schema({ db, log }) {
    const { people, baselines } = VALIDATORS;
    if (!people || !baselines) throw new Error('0024: the people or baselines schema is missing from VALIDATORS');
    await applyValidators(db, { people, baselines });
    log('validators re-applied (OWN-D73): people, baselines');
  },

  async up({ log }) {
    log('people: no document changed (the new kind is set by the owner, not by this migration)');
  },
};

export const { id, description, schema, up } = migration;
