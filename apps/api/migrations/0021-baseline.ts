// 0021: the baseline (OWN-D58, 2026-12-21). The 21 scripts 0001..0021 were squashed into this one. It builds a fresh database at schema version 21: every
// collection with the validator generated from its stored schema (`VALIDATORS`), every declared index (`ALL_INDEXES`, TTL ones included), the settings
// document with its defaults (DM-100), and the two reserved users `usr_system` (DM-112) and `usr_owner` (REL-115). Idempotent in every part, so a retry
// converges. A database that ran the 21 old scripts (live) never runs it: the runner records it as applied (see `SQUASHED_MIGRATION_IDS` in the runner).
import { ALL_INDEXES, SETTINGS_DEFAULTS } from '@pp/schema';
import { applyValidators, ensureIndexes } from '../src/db/setup.ts';
import type { MigrationModule } from '../src/db/migrations.ts';

const migration: MigrationModule = {
  id: '0021-baseline',
  description: 'collections, validators, indexes, settings defaults, usr_system and usr_owner at schema version 21 (the 21 earlier migrations, squashed)',

  async schema({ db, log }) {
    await applyValidators(db);
    await ensureIndexes(db, ALL_INDEXES);
    log('validators and indexes applied');
  },

  async up({ db, session, now }) {
    const stamp = { createdAt: now, createdBy: 'usr_system', updatedAt: now, updatedBy: 'usr_system', version: 1 } as const;
    await db.collection('settings').updateOne(
      { _id: 'settings' as never },
      // the runner sets `schemaVersion` to 21 in the same transaction
      { $setOnInsert: { ...stamp, ...SETTINGS_DEFAULTS, horizonNotes: [], sizeBands: SETTINGS_DEFAULTS.sizeBands.map((band) => ({ ...band })), loadBands: [...SETTINGS_DEFAULTS.loadBands], peopleOrder: [], schemaVersion: 21 } },
      { upsert: true, session },
    );
    const user = (id: string, email: string | null, name: string) => ({
      ...stamp,
      _id: id,
      email,
      name,
      role: 'owner',
      personId: null,
      passwordHash: null,
      mustChangePassword: false,
      totp: null,
      recoveryCodes: [],
      status: 'active',
      lastLoginAt: null,
      anonymisedAt: null,
      preferences: {},
    });
    for (const doc of [user('usr_system', 'system@pp.invalid', 'System'), user('usr_owner', null, 'Owner')]) {
      await db.collection('users').updateOne({ _id: doc._id as never }, { $setOnInsert: doc }, { upsert: true, session });
    }
  },
};

export const { id, description, schema, up } = migration;
