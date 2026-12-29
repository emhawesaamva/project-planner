import { describe, expect, it } from 'vitest';
import { ulidFor } from '@pp/schema';
import { PREDICATES } from '../../coverage-predicates.ts';
import { loadedFixture } from '../loaded.ts';

describe('fixture slice of P3', () => {
  it('P03-AC-25 [unit] fixture slice 3 loads the 11 projects through change sets in at most 3 s; FX-01..03, FX-06, FX-07, FX-30 and FX-36 pass', async () => {
    const { data, counts, loadMs } = await loadedFixture();
    expect(loadMs).toBeLessThan(3000);
    expect(counts).toMatchObject({ projects: 11, attachments: 5, events: 4, goals: 4, groups: 2 });

    // the 11 projects of QA-206 with deterministic ids and the ranks as given, including the unused 8
    const projects = data.projects ?? [];
    expect(projects).toHaveLength(11);
    const byKey = (key: string) => projects.find((project) => project.key === key) as Record<string, unknown>;
    expect(byKey('alpha-upgrade')._id).toBe(ulidFor('prj', 'alpha-upgrade', 0));
    expect(projects.filter((project) => project.rank !== null).map((project) => [project.key, project.rank]).sort((a, b) => Number(a[1]) - Number(b[1]))).toEqual([
      ['alpha-upgrade', 1], ['gamma-hand-over', 2], ['beta-migration', 3], ['restricted-delta', 4], ['epsilon-data-cleanse', 5], ['zeta-portal-refresh', 6], ['eta-reporting', 7], ['kappa-vendor-review', 9], ['restricted-sigma', 10],
    ]);
    // the two closed projects hold no rank (OWN-D24: closing no longer records or clears one, so none is written)
    expect(byKey('theta-legacy-retire')).toMatchObject({ lifecycle: 'complete', rank: null, closure: { date: '2026-10-30', kind: 'complete', previousRank: null } });
    expect(byKey('iota-chat-pilot')).toMatchObject({ lifecycle: 'deferred', rank: null, closure: { date: '2026-11-02', kind: 'deferred', previousRank: null } });
    // kinds, health, restricted flags, dates
    expect(byKey('eta-reporting')).toMatchObject({ type: 'event', lifecycle: 'paused', startDate: '2026-10-05', finishDate: '2027-09-30' });
    // OWN-D50: Beta's tasks carry days, so the loaded size 30 is cleared when they are written (the size is the task sum)
    expect(byKey('beta-migration')).toMatchObject({ health: 'at-risk', sizeDays: null, remainingDays: null, remainingAsOf: null });
    expect(byKey('restricted-delta')).toMatchObject({ visibility: 'restricted' });
    expect(String(byKey('restricted-delta').summary)).toContain('KESTREL');
    // attachments hang off projects; E2 and E4 name Alpha and Beta
    expect((data.attachments ?? []).every((attachment) => projects.some((project) => project._id === attachment.projectId))).toBe(true);
    const e2 = (data.events ?? []).find((event) => event.name === 'Monthly patch cycle');
    expect(e2?.projectIds).toEqual([byKey('alpha-upgrade')._id, byKey('beta-migration')._id]);
    // every write was a change set on the system channel by usr_system, except the staged re-plan (R1-BASE) by the owner user
    expect((data.changeSets ?? []).every((changeSet) => (changeSet.actor as { userId: string }).userId === (changeSet.reason === 'Re-plan after vendor slip' ? 'usr_owner' : 'usr_system') && changeSet.channel === 'system')).toBe(true);

    // the predicates of this slice pass on the stored data and fail when the feature is dropped
    for (const name of ['fx01', 'fx02', 'fx03', 'fx06', 'fx07', 'fx10', 'fx30', 'fx36']) expect(PREDICATES[name]?.(data), name).toBe(true);
    const without = (key: string) => ({ ...data, projects: projects.filter((project) => project.key !== key) });
    expect(PREDICATES.fx01?.(without('gamma-hand-over'))).toBe(false);
    expect(PREDICATES.fx02?.(without('eta-reporting'))).toBe(false);
    expect(PREDICATES.fx03?.(without('kappa-vendor-review'))).toBe(false);
    expect(PREDICATES.fx06?.(without('restricted-sigma'))).toBe(false);
    expect(PREDICATES.fx07?.(without('iota-chat-pilot'))).toBe(false);
    expect(PREDICATES.fx30?.({ ...data, projects: projects.map((project) => (project.key === 'kappa-vendor-review' ? { ...project, rank: 8 } : project)) })).toBe(false);
    expect(PREDICATES.fx36?.({ ...data, attachments: [] })).toBe(false);
    expect(PREDICATES.fx10?.({ ...data, events: (data.events ?? []).filter((event) => event.name !== 'Vendor audit window') })).toBe(false);
  }, 60_000);
});
