import { describe, expect, it } from 'vitest';
import { applyFollows, computeSchedules, deriveSize, planOrder, sizeBandFor } from '../../../../packages/engine/src/index.ts';
import { rateOn } from '../../../../packages/engine/src/finish.ts';
import { loadedFixture } from '../loaded.ts';
import { planCalc } from './calc-snapshot.ts';

const TODAY = '2026-12-04';

describe('P5a anchors on the stored plan fixture (QA-208)', () => {
  it('P05-AC-03 [unit] BR-FINISH size and rate goldens: the BR-FINISH-3 edge table, remaining work, unset availability and a null allocation in the rate, and the QA-208 rates and sizes', async () => {
    const { data } = await loadedFixture();
    const plan = planCalc(data);
    const bands = plan.settings.sizeBands;

    // BR-FINISH-3 edge table on the default bands
    const edge: [number | null, string | null][] = [[0, 'XS'], [5, 'XS'], [5.0005, 'S'], [12, 'S'], [15, 'S'], [30, 'M'], [60, 'L'], [60.001, 'XL'], [10000, 'XL'], [null, null]];
    for (const [days, band] of edge) expect(sizeBandFor(days, bands), String(days)).toBe(band);

    // BR-FINISH-1, -2 on the pure function
    expect(deriveSize({ type: 'work', sizeDays: 10, remainingDays: null }, [])).toEqual({ sizeSource: 'entered', sizeDays: 10, remainingDays: 10, doneDays: 0, taskSum: null });
    expect(deriveSize({ type: 'work', sizeDays: 10, remainingDays: 6 }, [])).toMatchObject({ remainingDays: 6, doneDays: 4 });
    expect(deriveSize({ type: 'work', sizeDays: 10, remainingDays: 12 }, [])).toMatchObject({ remainingDays: 10, doneDays: 0 }); // invalid data: the smaller is used
    expect(deriveSize({ type: 'work', sizeDays: null, remainingDays: null }, [])).toEqual({ sizeSource: 'none', sizeDays: null, remainingDays: null, doneDays: null, taskSum: null });
    expect(deriveSize({ type: 'event', sizeDays: 5, remainingDays: null }, [{ id: 't', effortDays: 3, status: 'not-started' }])).toMatchObject({ sizeSource: 'none', sizeDays: null });
    // every task unsized: the entered size counts; one sized task makes the tasks the source and the stored size is ignored
    expect(deriveSize({ type: 'work', sizeDays: 8, remainingDays: null }, [{ id: 't', effortDays: null, status: 'not-started' }])).toMatchObject({ sizeSource: 'entered', sizeDays: 8 });
    expect(deriveSize({ type: 'work', sizeDays: 8, remainingDays: null }, [{ id: 't', effortDays: 0, status: 'not-started' }])).toMatchObject({ sizeSource: 'tasks', sizeDays: 0, remainingDays: 0 });

    // QA-208: sizes and bands
    const schedules = computeSchedules(plan, TODAY);
    const at = (key: string) => {
      const schedule = schedules[plan.keyToId[key] as string];
      if (!schedule) throw new Error(`no schedule for ${key}`);
      return schedule;
    };
    const sizes: [string, number, string][] = [['alpha-upgrade', 10, 'S'], ['beta-migration', 28, 'M'], ['gamma-hand-over', 12, 'S'], ['restricted-delta', 5, 'XS'], ['epsilon-data-cleanse', 7, 'S'], ['zeta-portal-refresh', 40, 'L']];
    for (const [key, size, band] of sizes) expect(at(key), key).toMatchObject({ sizeDays: size, sizeBand: band });
    expect(at('beta-migration')).toMatchObject({ sizeSource: 'tasks', remainingDays: 26, doneDays: 2 });
    expect(at('gamma-hand-over')).toMatchObject({ sizeSource: 'tasks', remainingDays: 10, doneDays: 2 });
    expect(at('epsilon-data-cleanse')).toMatchObject({ sizeSource: 'entered', remainingDays: 7 }); // remainingDays null counts the whole size

    // QA-208: the rate on the anchor day (Devon's unset availability counts 100 %; Alpha's tester has no allocation and adds nothing)
    const rates: [string, number][] = [['alpha-upgrade', 0.56], ['beta-migration', 0.58], ['gamma-hand-over', 0.53], ['restricted-delta', 0.7], ['epsilon-data-cleanse', 0.25]];
    for (const [key, rate] of rates) expect(at(key).ratePerDay, key).toBeCloseTo(rate, 9);
    expect(at('alpha-upgrade').anchor).toBe('2027-02-01');
    // the same numbers from the rate function on an explicit day
    const projectOf = (key: string) => plan.projects.find((p) => p.key === key) as (typeof plan.projects)[number];
    const assignmentsOf = (key: string) => plan.assignments.filter((a) => a.projectId === plan.keyToId[key]);
    expect(rateOn(projectOf('beta-migration'), assignmentsOf('beta-migration'), plan.people, TODAY)).toBeCloseTo(0.58, 9);
    expect(rateOn(projectOf('alpha-upgrade'), assignmentsOf('alpha-upgrade'), plan.people, '2027-02-06')).toBe(0); // a Saturday has no rate
    expect(rateOn(projectOf('alpha-upgrade'), assignmentsOf('alpha-upgrade'), plan.people, '2027-01-29')).toBe(0); // before the span starts
    // QA-208 schedule rows that follow from the same rule (walk, milestone, duration; OWN-D99: holidays are not working days)
    expect(at('beta-migration')).toMatchObject({ effortFinish: '2027-02-09', finish: '2027-02-26', driver: 'milestone', durationWorkingDays: 78 });
    expect(at('gamma-hand-over')).toMatchObject({ effortFinish: '2026-12-31', finish: '2027-01-29', driver: 'milestone', durationWorkingDays: 54 });
    expect(at('restricted-delta')).toMatchObject({ effortFinish: '2026-12-15', finish: '2027-01-29', driver: 'milestone', durationWorkingDays: 59 });
    expect(at('epsilon-data-cleanse')).toMatchObject({ effortFinish: '2027-01-14', finish: '2027-05-08', driver: 'milestone', durationWorkingDays: 114 });
    expect(at('alpha-upgrade')).toMatchObject({ effortFinish: '2027-02-25', finish: '2027-02-25', driver: 'effort', durationWorkingDays: 18 });
    expect(at('zeta-portal-refresh')).toMatchObject({ state: 'unscheduled', missing: ['allocation'], start: '2027-04-01', finish: '2027-06-30' });
    expect(at('kappa-vendor-review')).toMatchObject({ state: 'unscheduled', missing: ['start', 'size', 'allocation'], start: '2026-12-04', finish: '2027-06-01' });
    expect(at('restricted-sigma')).toMatchObject({ state: 'unscheduled', missing: ['size', 'allocation'], start: '2027-01-11', finish: '2027-03-31' });
    expect(at('eta-reporting')).toMatchObject({ start: '2026-10-05', finish: '2027-09-30', finishSource: 'entered', durationWorkingDays: 247 });
    expect(at('theta-legacy-retire')).toMatchObject({ finish: '2026-10-30', finishSource: 'actual' });
    // iota (deferred) has no schedule; theta (complete with a closure date) has one; every other project has one
    expect(Object.keys(schedules)).toHaveLength(10);
    expect(schedules[plan.keyToId['iota-chat-pilot'] as string]).toBeUndefined();
  });

  it('P05-AC-06 [unit] BR-ORDER and BR-FOLLOWS on the plan fixture give eta, zeta, beta, alpha, delta, gamma, epsilon, sigma, kappa (groups by earliest start date, then the ungrouped by start date, OWN-D24); a permutation that never moves grouped projects', async () => {
    const { data } = await loadedFixture();
    const plan = planCalc(data);
    const keys = (ids: string[]) => ids.map((id) => plan.idToKey[id]);

    // BR-ORDER first (OWN-D24: Data services starts 2026-10-05 and Platform renewal 2026-11-02, so the groups go in that order; then the ungrouped by start date, no start date last),
    // then BR-FOLLOWS puts Epsilon directly after Gamma, where the start dates already put it
    const base = planOrder(plan, TODAY);
    expect(keys(base)).toEqual(['eta-reporting', 'zeta-portal-refresh', 'beta-migration', 'alpha-upgrade', 'restricted-delta', 'gamma-hand-over', 'epsilon-data-cleanse', 'restricted-sigma', 'kappa-vendor-review']);
    const followed = applyFollows(plan, TODAY, base);
    expect(keys(followed)).toEqual(['eta-reporting', 'zeta-portal-refresh', 'beta-migration', 'alpha-upgrade', 'restricted-delta', 'gamma-hand-over', 'epsilon-data-cleanse', 'restricted-sigma', 'kappa-vendor-review']);

    // always a permutation, and the grouped projects keep their order among themselves
    expect([...followed].sort()).toEqual([...base].sort());
    const groupOf = new Map(plan.projects.map((p) => [p.id, p.groupId]));
    const grouped = (list: string[]) => list.filter((id) => groupOf.get(id) !== null);
    expect(grouped(followed)).toEqual(grouped(base));

    // a filtered list (a viewer sees no delta and no sigma): Epsilon still follows Gamma
    const visible = base.filter((id) => !['restricted-delta', 'restricted-sigma'].includes(plan.idToKey[id] as string));
    expect(keys(applyFollows(plan, TODAY, visible))).toEqual(['eta-reporting', 'zeta-portal-refresh', 'beta-migration', 'alpha-upgrade', 'gamma-hand-over', 'epsilon-data-cleanse', 'kappa-vendor-review']);
    // the dependency on a milestone never moves a row: with Epsilon's resolved project dependency removed nothing changes order
    const withoutFollow = { ...plan, dependencies: plan.dependencies.filter((d) => !(d.type === 'project' && d.target !== null && d.target.milestoneId === null)) };
    expect(applyFollows(withoutFollow, TODAY, base)).toEqual(base);
  });
});
