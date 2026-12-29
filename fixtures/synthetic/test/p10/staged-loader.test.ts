import { describe, expect, it } from 'vitest';
import { PREDICATES } from '../../coverage-predicates.ts';
import { loadedFixture } from '../loaded.ts';

/** Members that legitimately differ between the staged and the merged load: version, timestamps and the actor stamps they carry. */
const STAMPS = new Set(['version', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy']);
const withoutStamps = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutStamps);
  if (value instanceof Date || value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !STAMPS.has(key)).map(([key, member]) => [key, withoutStamps(member)]));
};
const COMPARED = ['settings', 'users', 'people', 'goals', 'groups', 'events', 'projects', 'attachments', 'milestones', 'tasks', 'assignments', 'dependencies'];

describe('staged loader', () => {
  it('P10-AC-19 [unit] the staged loader writes the re-plan as one change set after stage 1 and FX-25 passes; the staged final state equals the merged state but for version, timestamps, audit and feed records (the rollbackMigration leg is removed with the importer, OWN-D58)', async () => {
    const staged = await loadedFixture('staged');
    const stored = (name: string) => staged.data[name] ?? [];
    expect(PREDICATES.fx25?.(staged.data)).toBe(true);
    const sets = [...stored('changeSets')].sort((a, b) => Number(a.seq) - Number(b.seq)) as { _id: string; at: Date; reason: string; seq: number; actor: { userId: string } }[];
    const replan = sets.at(-1); // the last thing the loader writes
    expect(replan).toMatchObject({ reason: 'Re-plan after vendor slip', actor: { userId: 'usr_owner' } });
    expect(sets.filter((set) => set.reason === 'Re-plan after vendor slip')).toHaveLength(1);
    // every other change set was written before it, at the clock of stage 1
    expect(sets.slice(0, -1).every((set) => set.at.getTime() < (replan as { at: Date }).at.getTime())).toBe(true);
    // what the re-plan changed, as it stood before (stage 1): Alpha size 8, milestone 1 on 2027-02-10, no Kappa, Iota active
    const changed = stored('auditLog').filter((record) => record.changeSetId === replan?._id) as { entityType: string; entityId: string; action: string; diff: { path: string; before: unknown; after: unknown }[] }[];
    const items = changed.flatMap((record) => record.diff.map((item) => ({ type: record.entityType, action: record.action, ...item })));
    expect(items).toContainEqual(expect.objectContaining({ type: 'projects', path: '/sizeDays', before: 8, after: 10 }));
    expect(items).toContainEqual(expect.objectContaining({ type: 'milestones', path: '/date', before: '2027-02-10', after: '2027-02-17' }));
    expect(items).toContainEqual(expect.objectContaining({ type: 'projects', path: '/lifecycle', before: 'active', after: 'deferred' }));
    expect(changed.filter((record) => record.entityType === 'projects' && record.action === 'create')).toHaveLength(1);

    // ---- merged: the final state in one pass equals the staged final state, member by member ----
    const merged = await loadedFixture('merged');
    expect(PREDICATES.fx25?.(merged.data)).toBe(false); // the predicate is not vacuous: the merged load has no re-plan
    expect(merged.data.changeSets?.some((set) => set.reason === 'Re-plan after vendor slip')).toBe(false);
    for (const name of COMPARED) {
      expect(withoutStamps(staged.data[name]), name).toEqual(withoutStamps(merged.data[name]));
    }
    expect(staged.counts).toEqual(merged.counts);
    // the final state is not the stage-1 state: Alpha was re-planned
    expect((staged.data.projects ?? []).find((project) => project.key === 'alpha-upgrade')?.sizeDays).toBe(10);
    expect((staged.data.projects ?? []).some((project) => project.key === 'kappa-vendor-review')).toBe(true);
  }, 120_000);
});
