// 0028 (OWN-D122, 2026-12-26): the person kind `external` becomes `consultant`, and a stakeholder has no capacity.
//  - schema(): re-applies the validator of `people` from the final set `VALIDATORS` (it accepts `consultant` and refuses `external`).
//  - up(): every person, soft-deleted ones too:
//      kind `external`     -> `consultant`; the capacity rows stay (a consultant counts as kind `team`, which is how `external` counted before);
//      kind `stakeholder`  the capacity rows are removed. Their assignments stay as they are and count for nothing from now on, so End dates and load can move: the log says how many.
//    No `version`, `updatedAt` or audit write (a schema migration, not a user change). Idempotent: every filter matches only what is still to change.
//  - Left alone: the history. `auditLog`, `changeSets` and `changeFeed` keep the word `external` and the old capacity rows as a record of what was written; undo and redo map the word
//      (`personKindFromLegacy`) and never put capacity rows back on a stakeholder. A stored answer (`idempotencyKeys`) expires within 24 hours.
import { VALIDATORS } from '@pp/schema';
import { applyValidators } from '../src/db/setup.ts';
import type { MigrationModule } from '../src/db/migrations.ts';

const migration: MigrationModule = {
  id: '0028-person-kinds',
  description: 'people: kind external becomes consultant, capacity rows of stakeholders removed; people validator re-applied (OWN-D122)',

  async schema({ db, log }) {
    const { people } = VALIDATORS;
    if (!people) throw new Error('0028: the people schema is missing from VALIDATORS');
    await applyValidators(db, { people });
    log('validators re-applied (OWN-D122): people');
  },

  async up({ db, session, log }) {
    const people = db.collection('people');
    const kinds = await people.updateMany({ kind: 'external' }, { $set: { kind: 'consultant' } }, { session });
    const capacity = await people.updateMany({ kind: 'stakeholder', 'capacity.0': { $exists: true } }, { $set: { capacity: [] } }, { session });
    const stakeholders = (await people.find({ kind: 'stakeholder' }, { session, projection: { _id: 1 } }).toArray()).map((person) => person._id);
    const allocated = await db.collection('assignments').countDocuments({ personId: { $in: stakeholders as never[] }, allocationPercent: { $gt: 0 } }, { session });
    // counts only: no name is logged
    log(`people: external -> consultant ${kinds.modifiedCount}, capacity removed from stakeholders ${capacity.modifiedCount}; allocations held by stakeholders that count for nothing now: ${allocated}`);
  },
};

export const { id, description, schema, up } = migration;
