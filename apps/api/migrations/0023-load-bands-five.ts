// 0023 (OWN-D72, 2026-12-22): `settings.loadBands` holds five thresholds instead of four: the load table has six colour bands (BR-LOAD-9).
//  - schema(): re-applies the validators of `settings` (exactly five) and `baselines` (four or five in the settings copy of a snapshot) from the final set
//    `VALIDATORS`. Until up() has run, a settings document with four thresholds would be refused on its next write (both happen in the same deploy).
//  - up(): the old default [0.75, 1, 1.25, 1.5] becomes the new default [0.75, 0.9, 1.1, 1.3, 1.5]. A customised list keeps its four values and gets one more between
//    the first two, halfway with 2 decimals (the old band `full` is what was split), and a warning line is logged so that the owner can review it. When there is no value
//    between the first two (they are 0.01 apart), or the stored value is not a list of four or five numbers, the new default is written and logged. It never fails on the value.
//    No `version`, `updatedAt` or audit write (a schema migration, not a user change). Idempotent: a list of five is left alone.
//  - Left alone: `auditLog` and `changeSets` (history; undo and redo map old values), `baselines` (immutable; `upgradeBaselinePlan` serves five on read).
//  - The rule is a copy of `loadBandsFromLegacy` of @pp/schema on purpose: an applied script never changes.
import { VALIDATORS } from '@pp/schema';
import { applyValidators } from '../src/db/setup.ts';
import type { MigrationModule } from '../src/db/migrations.ts';

const OLD_DEFAULT = [0.75, 1, 1.25, 1.5];
const NEW_DEFAULT = [0.75, 0.9, 1.1, 1.3, 1.5];

function convert(stored: unknown): { bands: number[]; how: 'default' | 'split' | 'reset' } | null {
  const list = Array.isArray(stored) && stored.every((value) => typeof value === 'number') ? (stored as number[]) : [];
  if (list.length === 5) return null;
  if (list.length !== 4) return { bands: NEW_DEFAULT, how: 'reset' };
  if (list.every((value, index) => value === OLD_DEFAULT[index])) return { bands: NEW_DEFAULT, how: 'default' };
  const [t0, t1, t2, t3] = list as [number, number, number, number];
  const between = Math.floor((Math.round(t0 * 100) + Math.round(t1 * 100)) / 2) / 100;
  return between > t0 && between < t1 ? { bands: [t0, between, t1, t2, t3], how: 'split' } : { bands: NEW_DEFAULT, how: 'reset' };
}

const migration: MigrationModule = {
  id: '0023-load-bands-five',
  description: 'settings: loadBands has five thresholds (six load bands); settings and baselines validators re-applied (OWN-D72)',

  async schema({ db, log }) {
    const { settings, baselines } = VALIDATORS;
    if (!settings || !baselines) throw new Error('0023: the settings or baselines schema is missing from VALIDATORS');
    await applyValidators(db, { settings, baselines });
    log('validators re-applied (OWN-D72): settings, baselines');
  },

  async up({ db, session, log }) {
    const settings = db.collection<{ _id: string; loadBands?: unknown }>('settings');
    const doc = await settings.findOne({ _id: 'settings' }, { session, projection: { loadBands: 1 } });
    const change = doc ? convert(doc.loadBands) : null;
    if (!doc || !change) {
      log('settings: loadBands already has five thresholds, nothing changed');
      return;
    }
    await settings.updateOne({ _id: 'settings' }, { $set: { loadBands: change.bands } }, { session });
    const line = `loadBands ${JSON.stringify(doc.loadBands)} -> ${JSON.stringify(change.bands)}`;
    if (change.how === 'default') log(`settings: ${line} (the default)`);
    else if (change.how === 'split') log(`WARNING settings: customised ${line}: one threshold added between the first two; review it in the settings`);
    else log(`WARNING settings: ${line}: the old value could not be split, the new default was written; review it in the settings`);
  },
};

export const { id, description, schema, up } = migration;
